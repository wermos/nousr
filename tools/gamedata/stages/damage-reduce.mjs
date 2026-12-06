// Standing DMG-taken reductions gated by the attack's type, decoded for ANY monster from its own ability files (2026-12-07; framework
// J1 per-hit evidence: the Decaying Shadow's "Fleeting Veil" cuts the DMG it takes by 10%, Additional DMG included). Output: the stage
// file's `dmg-taken-reduction` interaction (src/stage/interactions.ts; the engine prices it in src/battle/enemyMechanics.ts).
//
// The game's mechanism: one of the monster's passive abilities (character config AbilityList / a non-SkillNN SkillAbilityList entry)
// adds a modifier to itself (`AddModifier` on Caster, `DynamicValues { MDF_x: <value> }`) whose `OnBeforeBeingHitAll` callback runs
// `ModifyDamageData Defender_AllDamageReduce = MDF_x` behind exactly one `ByAttackType AttackTypes [...]` on the hit (ParamEntity).
// `MDF_x` is named in the modifier by its game hash (interactions.mjs gameHash); its value is the AddModifier's, a fixed number or a
// skill parameter of the monster (config DynamicValues ReadInfo SkillParam). Anything else on the path (another predicate, a value not
// traced) leaves the modifier out with a note, never a guess. The engine reads `attack_types` (the game's AttackType names) to decide
// which hits it skips (src/stage/interactions.ts DMG_TAKEN_ATTACK_TYPES).
import { readConfig } from './data.mjs'
import { abilityIndex } from './phases.mjs'
import { gameHash } from './interactions.mjs'
import { v } from '../lib.mjs'

const type = (x) => (typeof x?.$type === 'string' ? x.$type.replace('RPG.GameCore.', '') : undefined)
const named = (x) => (typeof x === 'string' ? x : x?.Value)
const fixed = (x) => (x?.IsDynamic === false ? v(x.FixedValue) : typeof x === 'number' ? x : undefined)

/** `{ attackTypes, hash }` per ModifyDamageData Defender_AllDamageReduce reached through ONE ByAttackType guard, plus notes. */
function reductionsIn(list, guards = [], out = { found: [], notes: [] }, depth = 0) {
  if (!Array.isArray(list) || depth > 10) return out
  for (const t of list) {
    if (!t || typeof t !== 'object') continue
    if (type(t) === 'PredicateTaskList') {
      reductionsIn(t.SuccessTaskList, [...guards, t.Predicate], out, depth + 1)
      reductionsIn(t.FailedTaskList, [...guards, { Inverse: true, ...t.Predicate }], out, depth + 1)
      continue
    }
    if (type(t) === 'ModifyDamageData' && t.Defender_AllDamageReduce !== undefined) {
      const byType = guards.filter((g) => type(g) === 'ByAttackType' && g.Inverse !== true)
      const expr = t.Defender_AllDamageReduce
      const hash = expr?.PostfixExpr?.OpCodes === 'AQAR' ? expr.PostfixExpr.DynamicHashes?.[0] : undefined
      if (guards.length !== 1 || byType.length !== 1) out.notes.push(`a Defender_AllDamageReduce behind ${guards.map(type).join(' / ') || 'no guard'} (not one ByAttackType)`)
      else if (hash === undefined && fixed(expr) === undefined) out.notes.push('a Defender_AllDamageReduce of an expression not traced')
      else out.found.push({ attackTypes: byType[0].AttackTypes ?? [], hash, value: fixed(expr) })
    }
    for (const k of ['TaskList', 'SuccessTaskList', 'FailedTaskList']) if (Array.isArray(t[k]) && type(t) !== 'PredicateTaskList') reductionsIn(t[k], guards, out, depth + 1)
  }
  return out
}

/** A value of an AddModifier's DynamicValues entry: fixed, or a skill parameter of the monster. */
function valueOf(expr, config, skills) {
  const f = fixed(expr)
  if (typeof f === 'number') return { value: f, from: 'fixed' }
  const h = expr?.PostfixExpr?.OpCodes === 'AQAR' ? expr.PostfixExpr.DynamicHashes?.[0] : undefined
  const info = config.DynamicValues?.Floats?.[String(h)]?.ReadInfo
  if (info?.Type !== 'SkillParam') return { value: undefined, from: `value #${h} is not a skill parameter` }
  const val = skills.find((s) => !s.missing && s.key === info.TriggerKey)?.params?.[info.Index]
  return typeof val === 'number' ? { value: val, from: `${info.TriggerKey}[${info.Index}]` } : { value: undefined, from: `${info.TriggerKey}[${info.Index}] not found` }
}

/** `dmg-taken-reduction` interactions for a monster (`e`: enemyStats(), `skills`: enemySkills()); notes become modelled: false. */
export function decodeDamageReduce({ e, skills }) {
  const file = e.template.JsonConfig
  const config = file ? readConfig(file) : undefined
  if (!config) return []
  const idx = abilityIndex()
  const passives = [...(config.AbilityList ?? []), ...(config.SkillAbilityList ?? []).filter((s) => !/^Skill\d+$/.test(s.Skill)).flatMap((s) => s.AbilityList ?? [])]
  const out = []
  for (const name of passives) {
    const hit = idx.abilities.get(name)
    if (!hit) continue
    for (const t of [...(hit.ability.OnStart ?? []), ...(hit.ability.OnAdd ?? [])]) {
      if (type(t) !== 'AddModifier' || (t.TargetType !== undefined && t.TargetType?.Alias !== 'Caster')) continue
      const modifier = named(t.ModifierName)
      const m = idx.modifiers.get(modifier)?.modifier
      const cb = (m?._CallbackList ?? []).filter((c) => c.Event === 'OnBeforeBeingHitAll').flatMap((c) => c.CallbackConfig ?? [])
      const { found, notes } = reductionsIn(cb)
      const src = `${hit.file}: ${name} AddModifier ${modifier}; OnBeforeBeingHitAll`
      for (const r of found) {
        let val = r.value !== undefined ? { value: r.value, from: 'fixed' } : undefined
        if (val === undefined) {
          const key = Object.keys(t.DynamicValues ?? {}).find((k) => gameHash(k) === r.hash)
          val = key === undefined ? { value: undefined, from: `#${r.hash} is no DynamicValues key of the AddModifier` } : valueOf(t.DynamicValues[key], config, skills)
          if (key !== undefined) val.from = `${key} = ${val.from}`
        }
        if (typeof val.value !== 'number') { notes.push(`its value is not decoded (${val.from})`); continue }
        out.push({
          kind: 'dmg-taken-reduction',
          reduction: val.value,
          attack_types: r.attackTypes,
          source: `${src} ByAttackType [${r.attackTypes.join(', ')}] -> ModifyDamageData Defender_AllDamageReduce ${val.from} (tools/gamedata/stages/damage-reduce.mjs)`,
        })
      }
      if (notes.length) out.push({ kind: 'note', modelled: false, text: `${modifier}: DMG-taken reduction not run: ${[...new Set(notes)].join('; ')}`, source: `${src} (tools/gamedata/stages/damage-reduce.mjs)` })
    }
  }
  return out
}
