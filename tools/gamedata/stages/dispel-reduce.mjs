// A dispellable "DMG dealt up, DMG taken down" state (the Aggressive Reading Material's "Book-Smart", PF 2028 Nodes 1 and 3), decoded for
// ANY monster from its own ability files (local fork, 2026-12-13; framework job pf-dmg, audit-boss-mechanics-2026-12-10 item 2). Output:
// the stage file's `dmg-taken-reduction` interaction with `attack_types: "all"`, `dmg_dealt` and `dispel` (src/stage/interactions.ts;
// run by src/battle/reductionDispel.ts through src/battle/enemyMechanics.ts).
//
// The game's mechanism (Monster_W5_JK_00_Ability.json, Monster_W5_JK_00_SkillP01):
// - a passive (character config AbilityList / a non-SkillNN SkillAbilityList entry) adds a modifier P to the Caster with DynamicValues
//   { MDF_AllDamageReduce, MDF_AllDamageTypeAddedRatio, ... } read from its skill parameters; P's OnStack runs `StackProperty
//   AllDamageReduce` (every hit) and `StackProperty AllDamageTypeAddedRatio` (its DMG dealt) from those values (by game hash);
// - removal through an inserted ability X that runs `RemoveModifier P`:
//   * Elation path: P's OnCreate adds a modifier to its owner whose OnAfterBeingHitAll, behind `ByAttackType [ElationDamage]`, queues
//     `TurnInsertAbility X` -> `elation_dmg: true`;
//   * Punchline path: the passive also adds a modifier L to the LevelEntity with `MDF_ThresholdValue` (a skill parameter); L's
//     `OnElationPointChange` ranges queue X (or remove P) -> `punchline: <threshold>`.
// Anything else on the path (another property, a value not traced, no removal found) leaves the monster out with a note, never a guess.
import { readConfig } from './data.mjs'
import { abilityIndex } from './phases.mjs'
import { gameHash } from './interactions.mjs'
import { v } from '../lib.mjs'

const type = (x) => (typeof x?.$type === 'string' ? x.$type.replace('RPG.GameCore.', '') : undefined)
const named = (x) => (typeof x === 'string' ? x : x?.Value ?? x?.Alias)
const fixed = (x) => (x?.IsDynamic === false ? v(x.FixedValue) : typeof x === 'number' ? x : undefined)
const oneHash = (x) => (x?.PostfixExpr?.OpCodes === 'AQAR' ? x.PostfixExpr.DynamicHashes?.[0] : undefined)

/** Every task object under `node` (depth first), with the predicates guarding it. */
function* walk(node, guards = []) {
  if (Array.isArray(node)) { for (const x of node) yield* walk(x, guards); return }
  if (node === null || typeof node !== 'object') return
  if (typeof node.$type === 'string') yield { t: node, guards }
  const g = type(node) === 'PredicateTaskList' ? [...guards, node.Predicate] : guards
  for (const [k, x] of Object.entries(node)) if (k !== 'Predicate') yield* walk(x, g)
}

/** `dmg-taken-reduction` interactions with a dispel for a monster (`e`: enemyStats(), `skills`: enemySkills()). */
export function decodeDispelReduce({ e, skills }) {
  const file = e.template.JsonConfig
  const config = file ? readConfig(file) : undefined
  if (!config) return []
  const idx = abilityIndex()
  const floats = config.DynamicValues?.Floats ?? {}
  const param = (x) => {
    const f = fixed(x)
    if (typeof f === 'number') return { value: f, from: `${f}` }
    const info = floats[String(oneHash(x))]?.ReadInfo
    const val = info?.Type === 'SkillParam' ? skills.find((s) => !s.missing && s.key === info.TriggerKey)?.params?.[info.Index] : undefined
    return typeof val === 'number' ? { value: val, from: `${info.TriggerKey}[${info.Index}]` } : { value: undefined, from: 'not decoded' }
  }
  const passives = [...(config.AbilityList ?? []), ...(config.SkillAbilityList ?? []).filter((s) => !/^Skill\d+$/.test(s.Skill)).flatMap((s) => s.AbilityList ?? [])]
  const out = []
  for (const name of passives) {
    const hit = idx.abilities.get(name)
    if (!hit) continue
    const starts = hit.ability.OnStart ?? []
    for (const add of starts) {
      if (type(add) !== 'AddModifier' || named(add.TargetType) !== 'Caster') continue
      const pName = named(add.ModifierName)
      const p = idx.modifiers.get(pName)?.modifier
      const stacks = (p?._CallbackList ?? []).filter((c) => c.Event === 'OnStack').flatMap((c) => c.CallbackConfig ?? []).filter((t) => type(t) === 'StackProperty')
      const reduce = stacks.find((t) => t.Property === 'AllDamageReduce')
      if (!reduce) continue
      // The passive's own value for one of P's properties (by game hash of the AddModifier's key).
      const valueOf = (t) => {
        const key = Object.keys(add.DynamicValues ?? {}).find((k) => gameHash(k) === oneHash(t.PropertyValue))
        if (key === undefined) return { value: undefined, from: `${t.Property}: not one of ${pName}'s values` }
        const x = param(add.DynamicValues[key])
        return { value: x.value, from: `${key} = ${x.from}` }
      }
      const src = `${hit.file}: ${name} AddModifier ${pName}`
      const problems = []
      const red = valueOf(reduce)
      if (red.value === undefined) problems.push(red.from)
      const dealtTask = stacks.find((t) => t.Property === 'AllDamageTypeAddedRatio')
      const dealt = dealtTask ? valueOf(dealtTask) : { value: undefined }
      if (dealtTask && dealt.value === undefined) problems.push(dealt.from)
      const others = stacks.filter((t) => t !== reduce && t !== dealtTask)
      if (others.length) problems.push(`also StackProperty ${others.map((t) => t.Property).join(', ')}`)
      // Abilities that remove P (the dispel insert).
      const removers = new Set([...idx.abilities].filter(([, a]) => [...walk(a.ability.OnStart ?? [])].some(({ t }) => type(t) === 'RemoveModifier' && named(t.ModifierName) === pName)).map(([n]) => n))
      const removes = (node) => [...walk(node)].some(({ t }) => (type(t) === 'TurnInsertAbility' && removers.has(named(t.AbilityName))) || (type(t) === 'RemoveModifier' && named(t.ModifierName) === pName))
      // Elation path: a modifier P adds to its owner at creation, OnAfterBeingHitAll behind ByAttackType [ElationDamage].
      let elation = false
      const elationFrom = []
      for (const t of (p._CallbackList ?? []).filter((c) => c.Event === 'OnCreate').flatMap((c) => c.CallbackConfig ?? [])) {
        if (type(t) !== 'AddModifier' || named(t.TargetType) !== 'ModifierOwnerEntity') continue
        const l2 = named(t.ModifierName)
        const m = idx.modifiers.get(l2)?.modifier
        for (const cb of (m?._CallbackList ?? []).filter((c) => c.Event === 'OnAfterBeingHitAll').flatMap((c) => c.CallbackConfig ?? [])) {
          if (type(cb) !== 'PredicateTaskList' || type(cb.Predicate) !== 'ByAttackType' || cb.Predicate.Inverse === true) continue
          if (JSON.stringify(cb.Predicate.AttackTypes) !== JSON.stringify(['ElationDamage'])) continue
          if (removes(cb.SuccessTaskList ?? [])) { elation = true; elationFrom.push(`${l2} OnAfterBeingHitAll ByAttackType [ElationDamage] -> TurnInsertAbility ${[...removers].join(' / ')} (RemoveModifier ${pName})`) }
        }
      }
      // Punchline path: the passive's AddModifier on the LevelEntity with a threshold, OnElationPointChange -> the remover.
      let punchline
      let punchlineFrom
      for (const t of starts) {
        if (type(t) !== 'AddModifier' || named(t.TargetType) !== 'LevelEntity') continue
        const lName = named(t.ModifierName)
        const l = idx.modifiers.get(lName)?.modifier
        if (!Array.isArray(l?.OnElationPointChange) || !removes([l.OnElationPointChange, l.TaskListTemplate ?? []])) continue
        const key = Object.keys(t.DynamicValues ?? {}).find((k) => /Threshold/.test(k))
        const x = key !== undefined ? param(t.DynamicValues[key]) : { value: undefined, from: 'no threshold value' }
        if (!(x.value > 0)) { problems.push(`${lName}: Punchline threshold not decoded (${x.from})`); continue }
        punchline = x.value
        punchlineFrom = `${lName} (LevelEntity) OnElationPointChange [0, ${key}] exit up / [${key}, 9999] rise -> PowerOut insert; ${key} = ${x.from}`
      }
      // No removal path: not a dispellable state (a standing reduction is another decoder's or a hand entry's, e.g. the Judge's super
      // armor); the named-passive check (build-stages.mjs `undecodedPassives`) still reports a passive nothing decoded.
      if (!elation && punchline === undefined) continue
      if (problems.length) { out.push({ kind: 'note', modelled: false, text: `${pName}: dispellable DMG-taken reduction not run: ${problems.join('; ')}`, source: `${src} (tools/gamedata/stages/dispel-reduce.mjs)` }); continue }
      out.push({
        kind: 'dmg-taken-reduction',
        reduction: red.value,
        attack_types: 'all',
        ...(dealt.value !== undefined && dealt.value > 0 && { dmg_dealt: dealt.value }),
        dispel: { modifier: pName, ...(elation && { elation_dmg: true }), ...(punchline !== undefined && { punchline }) },
        source: `${src}: OnStack StackProperty AllDamageReduce ${red.from}${dealtTask ? `, AllDamageTypeAddedRatio ${dealt.from}` : ''}; removal: ${[...elationFrom, punchlineFrom].filter(Boolean).join('; ')} (tools/gamedata/stages/dispel-reduce.mjs)`,
      })
    }
  }
  return out
}
