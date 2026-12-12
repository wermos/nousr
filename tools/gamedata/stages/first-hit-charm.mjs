// "When attacked for the first time, gains Punchline and uses <a skill> with one random effect" (the Autonomous Wand's "Magic of
// Smiles" and "Happiness Charm", PF 2028 Node 3), decoded for ANY monster from its own ability files (local fork, 2026-12-13; framework
// recording PF 2028 Node 3 Elation 2026-12-13, clip 0:36-0:39 and 1:12). Output: the stage file's `first-hit-charm` interaction
// (src/stage/interactions.ts; run in src/battle/enemyMechanics.ts).
//
// The game's mechanism (Monster_W3_TV_03_Ability.json):
// - a passive ability adds a modifier M to the Caster; M's `OnAfterBeingAttacked` runs when <flag> Equal 0 and the owner has none of
//   the ByContainBehaviorFlag Inverse flags (STAT_CTRL, Break, DisableAction): <flag> = 1, the Punchline-gain task (punchline.mjs:
//   `JDOLDFECMPL` mode `EGFCFCBHJJP`, value `AJHHCOHFIFA`) and a `TurnInsertAbility` of I with AbortBehaviorFlags; M's
//   `OnInsertAbilityAbort` for I sets <flag> back to 0 (an aborted insert lets the next attack set it off again);
// - I (or an ability it triggers) removes M and runs one `RandomConfig` (RandomUnique) with one odds value per branch:
//   - `AddModifier Caster MCommon_AttackRatioUp` (MDF_PropertyValue) -> `atk-up` (the common modifier is not in the fetched files:
//     read by its name, ATK +value, no LifeTime);
//   - `Retarget AllDarkTeam` with `ModifyActionDelay AddNormalizedValue` (0 - p: AAABAAMR, or p: AQAR) -> `advance-enemies` (-delay);
//   - `AddModifier AllTeammate` of a modifier with DisableAction in its BehaviorFlagList, a fixed LifeTime and an OnCreate
//     `ModifyActionDelay` of its own dynamic value -> `stun-teammates` {delay, turns}.
// Any other branch, or a structure that differs on the path, leaves the monster out with a note, never a guess.
import { readConfig } from './data.mjs'
import { abilityIndex } from './phases.mjs'
import { gameHash } from './interactions.mjs'
import { PUNCHLINE_MODE, PUNCHLINE_TASK } from './punchline.mjs'
import { v } from '../lib.mjs'

const type = (x) => (typeof x?.$type === 'string' ? x.$type.replace('RPG.GameCore.', '') : undefined)
const named = (x) => (typeof x === 'string' ? x : x?.Value ?? x?.Alias)
const fixed = (x) => (x?.IsDynamic === false ? v(x.FixedValue) : typeof x === 'number' ? x : undefined)

/** Every task under `list` (task lists of any kind, branches too), depth first. */
function* all(list, depth = 0) {
  if (!Array.isArray(list) || depth > 12) return
  for (const t of list) {
    if (!t || typeof t !== 'object') continue
    yield t
    for (const k of ['TaskList', 'SuccessTaskList', 'FailedTaskList']) if (Array.isArray(t[k])) yield* all(t[k], depth + 1)
  }
}

/** The predicates inside `p` (ByAnd opened up). */
const preds = (p) => (type(p) === 'ByAnd' ? (p.PredicateList ?? []).flatMap(preds) : p ? [p] : [])

/** `first-hit-charm` interactions for a monster (`e`: enemyStats(), `skills`: enemySkills()). */
export function decodeFirstHitCharm({ e, skills }) {
  const file = e.template.JsonConfig
  const config = file ? readConfig(file) : undefined
  if (!config) return []
  const idx = abilityIndex()
  const floats = config.DynamicValues?.Floats ?? {}
  /** A monster value: fixed, one of its skill parameters (AQAR), or 0 minus one (AAABAAMR with fixed 0). */
  const param = (x, what, problems) => {
    const f = fixed(x)
    if (typeof f === 'number') return { value: f, from: `${what} ${f}` }
    const expr = x?.PostfixExpr
    const neg = expr?.OpCodes === 'AAABAAMR' && v(expr.FixedValues?.[0]) === 0
    if (expr?.OpCodes !== 'AQAR' && !neg) { problems.push(`${what}: expression ${expr?.OpCodes} not read`); return { value: undefined } }
    const info = floats[String(expr.DynamicHashes?.[0])]?.ReadInfo
    const val = info?.Type === 'SkillParam' ? skills.find((s) => !s.missing && s.key === info.TriggerKey)?.params?.[info.Index] : undefined
    if (typeof val !== 'number') { problems.push(`${what}: not a skill parameter of this monster`); return { value: undefined } }
    return { value: neg ? -val : val, from: `${what} = ${neg ? '0 - ' : ''}${info.TriggerKey}[${info.Index}]` }
  }
  const out = []
  for (const name of config.AbilityList ?? []) {
    const hit = idx.abilities.get(name)
    if (!hit) continue
    for (const add of hit.ability.OnStart ?? []) {
      if (type(add) !== 'AddModifier' || named(add.TargetType) !== 'Caster') continue
      const mName = named(add.ModifierName)
      const m = hit.ability.Modifiers?.[mName] ?? idx.modifiers.get(mName)?.modifier
      const after = (m?._CallbackList ?? []).filter((c) => c.Event === 'OnAfterBeingAttacked').flatMap((c) => c.CallbackConfig ?? [])
      for (const cb of after) {
        if (type(cb) !== 'PredicateTaskList') continue
        const ps = preds(cb.Predicate)
        const flagEq0 = ps.find((q) => type(q) === 'ByCompareDynamicValue' && q.CompareType === 'Equal' && fixed(q.CompareValue) === 0)
        const success = cb.SuccessTaskList ?? []
        const ins = success.find((t) => type(t) === 'TurnInsertAbility')
        const gain = success.find((t) => type(t) === PUNCHLINE_TASK && t.FKCKKFALPBK === PUNCHLINE_MODE)
        if (!flagEq0 || !ins) continue
        const flag = named(flagEq0.DynamicKey)
        const src = `${hit.file}: ${name} AddModifier ${mName} OnAfterBeingAttacked`
        const problems = []
        if (!success.some((t) => type(t) === 'SetDynamicValue' && named(t.DynamicKey) === flag && fixed(t.Value) === 1)) problems.push(`${flag} is not set to 1 by it`)
        const unless = ps.filter((q) => type(q) === 'ByContainBehaviorFlag' && q.Inverse === true).map((q) => q.Flag).sort()
        const aborts = [...(ins.AbortBehaviorFlags ?? [])].sort()
        if (unless.join() !== aborts.join()) problems.push(`its guard flags (${unless}) and the insert's abort flags (${aborts}) differ`)
        const insertName = named(ins.AbilityName)
        const retries = (m._CallbackList ?? []).filter((c) => c.Event === 'OnInsertAbilityAbort').flatMap((c) => c.CallbackConfig ?? [])
          .some((c) => type(c) === 'PredicateTaskList' && named(c.Predicate?.CompareValue) === insertName &&
            (c.SuccessTaskList ?? []).some((t) => type(t) === 'SetDynamicValue' && named(t.DynamicKey) === flag && fixed(t.Value) === 0))
        const punch = gain ? param(gain.AJHHCOHFIFA, 'Punchline', problems) : { value: 0, from: 'no Punchline' }
        // The insert and what it triggers: one RandomConfig.
        const insert = idx.abilities.get(insertName)
        if (!insert) { out.push({ kind: 'note', modelled: false, text: `a first-hit insert ${insertName} is in no fetched ability file: not run`, source: src }); continue }
        const bodies = [insert, ...[...all(insert.ability.OnStart ?? [])].filter((t) => type(t) === 'TriggerAbility').map((t) => idx.abilities.get(named(t.AbilityName))).filter(Boolean)]
        const randoms = bodies.flatMap((b) => [...all(b.ability.OnStart ?? [])].filter((t) => type(t) === 'RandomConfig').map((t) => ({ t, b })))
        const removes = bodies.some((b) => [...all(b.ability.OnStart ?? [])].some((t) => type(t) === 'RemoveModifier' && named(t.TargetType) === 'Caster' && named(t.ModifierName) === mName))
        if (!removes) problems.push(`the insert does not remove ${mName} (a second charm would need its own reading)`)
        if (randoms.length !== 1 || randoms[0].t.RandomUnique !== true) problems.push(`${randoms.length} RandomConfig in the insert (one RandomUnique expected)`)
        const effects = []
        const r = randoms[0]?.t
        const odds = (r?.OddsList ?? []).map((o, i) => param(o, `odds ${i + 1}`, problems))
        if (r && odds.length !== (r.TaskList ?? []).length) problems.push(`${odds.length} odds for ${(r.TaskList ?? []).length} branches`)
        ;(r?.TaskList ?? []).forEach((branch, i) => {
          const ts = [...all(type(branch) === 'SequenceConfig' ? branch.TaskList : [branch])]
          const chance = odds[i]?.value
          const atk = ts.find((t) => type(t) === 'AddModifier' && named(t.TargetType) === 'Caster' && named(t.ModifierName) === 'MCommon_AttackRatioUp')
          const re = ts.find((t) => type(t) === 'Retarget' && named(t.TargetType) === 'AllDarkTeam')
          const stun = ts.find((t) => type(t) === 'AddModifier' && named(t.TargetType) === 'AllTeammate')
          if (atk) {
            const x = param(atk.DynamicValues?.MDF_PropertyValue, 'ATK', problems)
            effects.push({ effect: 'atk-up', chance, value: x.value, from: `${odds[i]?.from}: AddModifier Caster MCommon_AttackRatioUp (${x.from}; read by name)` })
          } else if (re) {
            const delays = [...all(re.TaskList ?? [])].filter((t) => type(t) === 'ModifyActionDelay' && named(t.TargetType) === 'ParamEntity')
            const xs = delays.map((t) => param(t.AddNormalizedValue, 'delay', problems))
            if (delays.length === 0 || xs.some((x) => x.value !== xs[0].value)) problems.push('Retarget AllDarkTeam: no single ModifyActionDelay value')
            else if (!(xs[0].value < 0)) problems.push(`Retarget AllDarkTeam: a delay of ${xs[0].value} (an advance expected)`)
            else effects.push({ effect: 'advance-enemies', chance, value: -xs[0].value, from: `${odds[i]?.from}: Retarget AllDarkTeam ModifyActionDelay (${xs[0].from})` })
          } else if (stun) {
            const sName = named(stun.ModifierName)
            const s = idx.modifiers.get(sName)?.modifier ?? randoms[0].b.ability.Modifiers?.[sName]
            const flags = s?.BehaviorFlagList ?? []
            const turns = fixed(stun.LifeTime)
            const created = (s?._CallbackList ?? []).filter((c) => c.Event === 'OnCreate').flatMap((c) => c.CallbackConfig ?? [])
            const own = [...all(created)].filter((t) => type(t) === 'ModifyActionDelay' && named(t.TargetType) === 'ModifierOwnerEntity')
            const key = Object.keys(stun.DynamicValues ?? {}).find((k) => own.some((t) => t.AddNormalizedValue?.PostfixExpr?.DynamicHashes?.[0] === gameHash(k)))
            const d = key ? param(stun.DynamicValues[key], key, problems) : { value: undefined }
            if (!flags.includes('DisableAction')) problems.push(`${sName}: no DisableAction`)
            if (typeof turns !== 'number' || !Number.isInteger(turns) || turns < 1) problems.push(`${sName}: LifeTime not a fixed whole number`)
            if (!key) problems.push(`${sName}: OnCreate delay not read`)
            effects.push({ effect: 'stun-teammates', chance, delay: d.value, turns, from: `${odds[i]?.from}: AddModifier AllTeammate ${sName} (${flags.join(' ')}; LifeTime ${turns}; OnCreate ModifyActionDelay ${d.from})` })
          } else problems.push(`branch ${i + 1}: not read (${ts.map(type).join(', ')})`)
        })
        for (const x of effects) if (typeof x.chance !== 'number' || Object.values(x).some((y) => y === undefined)) problems.push(`branch ${x.effect}: a value not decoded`)
        if (problems.length > 0) { out.push({ kind: 'note', modelled: false, text: `first-hit charm not run: ${problems.join('; ')}`, source: src }); continue }
        out.push({
          kind: 'first-hit-charm',
          punchline: punch.value,
          unless: unless,
          retries_on_abort: retries,
          effects: effects.map(({ from, ...x }) => x),
          source: `${src}: ${flag} Equal 0, not ${unless.join(' / ')}: ${flag} = 1, Punchline (${punch.from}), TurnInsertAbility ${insertName}` +
            ` (abort on ${aborts.join(' / ')}${retries ? `, ${flag} back to 0` : ''}); ${randoms[0].b.ability.Name} removes ${mName}, RandomConfig RandomUnique: ` +
            `${effects.map((x) => x.from).join('; ')} (tools/gamedata/stages/first-hit-charm.mjs)`,
        })
      }
    }
  }
  return out
}
