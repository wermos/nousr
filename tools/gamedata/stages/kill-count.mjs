// "After a certain number of friendly units are defeated, ... increases the DMG taken by all friendly units" (the Illwish
// Archlotus' "Laughter's End", PF 2028 Node 3), decoded for ANY monster from its own ability files (local fork, 2026-12-13; framework
// recording PF 2028 Node 3 Elation 2026-12-13: the miss opens in cycle 3, after the wave-3 adds have been dying for two cycles).
// Output: the stage file's `kill-count-vulnerability` interaction (src/stage/interactions.ts; run in src/battle/enemyMechanics.ts).
//
// The game's mechanism (Monster_W5_Ripper_00_Ability.json):
// - a passive ability of the monster adds a modifier M to itself with DynamicValues { <count key>: <skill param> } (the Archlotus:
//   `Monster_W5_Ripper_00_Passive`, MDF_TriggerSummonCount = PassiveSkill01[0]);
// - M's `OnListenCharacterDie`: for a death on its own side (`ByTargetTeam TeamDark`) `SetDynamicValue <counter> = <counter> + 1`
//   (OpCodes AQAAAAIR, fixed 1); when `<counter> Equal <count key>` (and its insert flag is 0) a `TurnInsertAbility` of ability I;
// - I's OnStart: `SetModifierDynamicValue` M <counter> 0 (the count restarts: it repeats) and `AddModifier AllDarkTeam` of D with
//   LifeTime, MaxLayer, LayerAddWhenStack 1 and DynamicValues { <per-layer key> }, each a skill parameter of the monster;
// - D (Stacking Replace) has OnStack `StackProperty AllDamageTypeTakenRatio` = <per-layer key> x ModifierLayers (OpCodes AQABAQQR).
// Anything else I does (the Archlotus removes its own "Wicked Grin", an enemy-side DMG buff) becomes a `modelled: false` note; a
// structure that differs on the path leaves the monster out with a note, never a guess.
import { readConfig } from './data.mjs'
import { abilityIndex } from './phases.mjs'
import { gameHash } from './interactions.mjs'
import { v } from '../lib.mjs'

const type = (x) => (typeof x?.$type === 'string' ? x.$type.replace('RPG.GameCore.', '') : undefined)
const named = (x) => (typeof x === 'string' ? x : x?.Value ?? x?.Alias)
const fixed = (x) => (x?.IsDynamic === false ? v(x.FixedValue) : typeof x === 'number' ? x : undefined)
const oneHash = (x) => (x?.PostfixExpr?.OpCodes === 'AQAR' ? x.PostfixExpr.DynamicHashes?.[0] : undefined)

/** Every task under `list` (PredicateTaskList branches and nested task lists), with the predicates it sits behind. */
function tasks(list, guards = [], out = [], depth = 0) {
  if (!Array.isArray(list) || depth > 12) return out
  for (const t of list) {
    if (!t || typeof t !== 'object') continue
    if (type(t) === 'PredicateTaskList') {
      tasks(t.SuccessTaskList, [...guards, { p: t.Predicate, ok: true }], out, depth + 1)
      tasks(t.FailedTaskList, [...guards, { p: t.Predicate, ok: false }], out, depth + 1)
      continue
    }
    out.push({ task: t, guards })
    for (const k of ['TaskList', 'SuccessTaskList', 'FailedTaskList']) if (Array.isArray(t[k])) tasks(t[k], guards, out, depth + 1)
  }
  return out
}

/** The predicates inside `p` (ByAnd opened up). */
const preds = (p) => (type(p) === 'ByAnd' ? (p.PredicateList ?? []).flatMap(preds) : p ? [p] : [])

/** A monster value: fixed, or one of its skill parameters through the config's DynamicValues. */
function paramOf(expr, what, config, skills) {
  const f = fixed(expr)
  if (typeof f === 'number') return { value: f, from: `${what} ${f}` }
  const h = oneHash(expr)
  const info = config.DynamicValues?.Floats?.[String(h)]?.ReadInfo
  if (info?.Type !== 'SkillParam') return { value: undefined, from: `${what}: #${h} is not a skill parameter` }
  const val = skills.find((s) => !s.missing && s.key === info.TriggerKey)?.params?.[info.Index]
  return typeof val === 'number' ? { value: val, from: `${what} = ${info.TriggerKey}[${info.Index}]` } : { value: undefined, from: `${what}: ${info.TriggerKey}[${info.Index}] not found` }
}

/** `kill-count-vulnerability` interactions for a monster (`e`: enemyStats(), `skills`: enemySkills()). */
export function decodeKillCount({ e, skills }) {
  const file = e.template.JsonConfig
  const config = file ? readConfig(file) : undefined
  if (!config) return []
  const idx = abilityIndex()
  const passives = [...(config.AbilityList ?? []), ...(config.SkillAbilityList ?? []).filter((s) => !/^Skill\d+$/.test(s.Skill)).flatMap((s) => s.AbilityList ?? [])]
  const out = []
  for (const name of passives) {
    const hit = idx.abilities.get(name)
    if (!hit) continue
    for (const add of [...(hit.ability.OnStart ?? []), ...(hit.ability.OnAdd ?? [])]) {
      if (type(add) !== 'AddModifier' || (add.TargetType !== undefined && named(add.TargetType) !== 'Caster')) continue
      const mName = named(add.ModifierName)
      const m = hit.ability.Modifiers?.[mName] ?? idx.modifiers.get(mName)?.modifier
      const die = (m?._CallbackList ?? []).filter((c) => c.Event === 'OnListenCharacterDie').flatMap((c) => c.CallbackConfig ?? [])
      if (die.length === 0) continue
      const src = `${hit.file}: ${name} AddModifier ${mName}`
      const problems = []
      const all = tasks(die)
      // The counter: +1 per death on its own side.
      const inc = all.find(({ task, guards }) => type(task) === 'SetDynamicValue' && task.Value?.PostfixExpr?.OpCodes === 'AQAAAAIR' &&
        v(task.Value.PostfixExpr.FixedValues?.[0]) === 1 && task.Value.PostfixExpr.DynamicHashes?.[0] === gameHash(named(task.DynamicKey)) &&
        guards.some(({ p, ok }) => ok && preds(p).some((q) => type(q) === 'ByTargetTeam' && q.Team === 'TeamDark')))
      if (!inc) continue
      const counter = named(inc.task.DynamicKey)
      // The insert at `counter Equal <count key>`.
      const ins = all.filter(({ task }) => type(task) === 'TurnInsertAbility')
      const at = ins.map(({ task, guards }) => ({ task, eq: guards.filter((g) => g.ok).flatMap((g) => preds(g.p)).find((q) => type(q) === 'ByCompareDynamicValue' && named(q.DynamicKey) === counter && q.CompareType === 'Equal') }))
        .filter((x) => x.eq !== undefined)
      if (at.length !== 1) { out.push({ kind: 'note', modelled: false, text: `a defeat count (${counter}) with ${at.length} inserts at its threshold: not run`, source: src }); continue }
      const countKeyHash = oneHash(at[0].eq.CompareValue)
      const countEntry = Object.entries(add.DynamicValues ?? {}).find(([k]) => gameHash(k) === countKeyHash)
      const count = countEntry ? paramOf(countEntry[1], countEntry[0], config, skills) : { value: undefined, from: `threshold #${countKeyHash} not set by the AddModifier` }
      const insertName = named(at[0].task.AbilityName)
      const insert = idx.abilities.get(insertName)
      if (!insert) { out.push({ kind: 'note', modelled: false, text: `a defeat count inserts ${insertName}, which is in no fetched ability file: not run`, source: src }); continue }
      const body = tasks(insert.ability.OnStart ?? [])
      const repeats = body.some(({ task }) => type(task) === 'SetModifierDynamicValue' && named(task.ModifierName) === mName && named(task.DynamicKey) === counter && fixed(task.NewValue) === 0)
      const spread = body.filter(({ task }) => type(task) === 'AddModifier' && named(task.TargetType) === 'AllDarkTeam')
      if (spread.length !== 1) problems.push(`${insertName}: ${spread.length} AddModifier on AllDarkTeam (1 expected)`)
      const s = spread[0]?.task
      const dName = s && named(s.ModifierName)
      const d = dName && (idx.modifiers.get(dName)?.modifier ?? insert.ability.Modifiers?.[dName])
      const stack = (d?._CallbackList ?? []).filter((c) => c.Event === 'OnStack').flatMap((c) => c.CallbackConfig ?? []).find((x) => type(x) === 'StackProperty')
      const expr = stack?.PropertyValue?.PostfixExpr
      if (stack?.Property !== 'AllDamageTypeTakenRatio' || expr?.OpCodes !== 'AQABAQQR' || !(expr.DynamicHashes ?? []).includes(gameHash('ModifierLayers'))) {
        problems.push(`${dName}: OnStack is not StackProperty AllDamageTypeTakenRatio = <per layer> x ModifierLayers`)
      }
      if (s && fixed(s.LayerAddWhenStack) !== 1) problems.push(`${insertName}: AddModifier ${dName} LayerAddWhenStack is not 1`)
      if (d && d.Stacking !== 'Replace') problems.push(`${dName}: not Stacking Replace`)
      const perKey = s && Object.keys(s.DynamicValues ?? {}).find((k) => (expr?.DynamicHashes ?? []).includes(gameHash(k)))
      const per = perKey ? paramOf(s.DynamicValues[perKey], perKey, config, skills) : { value: undefined, from: 'per-layer value not set' }
      const layers = s ? paramOf(s.MaxLayer, 'MaxLayer', config, skills) : { value: undefined, from: 'no MaxLayer' }
      const turns = s ? paramOf(s.LifeTime, 'LifeTime', config, skills) : { value: undefined, from: 'no LifeTime' }
      const parts = [count, per, layers, turns]
      for (const p of parts) if (typeof p.value !== 'number') problems.push(p.from)
      if (problems.length > 0) { out.push({ kind: 'note', modelled: false, text: `defeat-count DMG taken not run: ${problems.join('; ')}`, source: src }); continue }
      const chain = `${src} (${count.from}); ${mName} OnListenCharacterDie TeamDark ${counter} + 1, at ${counter} = ${countEntry[0]} TurnInsertAbility ${insertName}: ` +
        `${repeats ? `${counter} back to 0, ` : ''}AddModifier AllDarkTeam ${dName} (${turns.from}, ${layers.from}, LayerAddWhenStack 1, ${per.from}); ${dName} ` +
        'OnStack StackProperty AllDamageTypeTakenRatio = per layer x ModifierLayers (tools/gamedata/stages/kill-count.mjs)'
      out.push({ kind: 'kill-count-vulnerability', count: count.value, per_layer: per.value, max_layers: layers.value, turns: turns.value, repeats, source: chain })
      // What else the insert does (its own buffs removed, other modifiers): not run, said so.
      const other = body.filter(({ task }) => task !== s && ['AddModifier', 'RemoveModifier', 'DamageByAttackProperty', 'ModifyActionDelay', 'HealHP'].includes(type(task)))
      if (other.length > 0) {
        out.push({ kind: 'note', modelled: false, text: `${insertName} also: ${other.map(({ task }) => `${type(task)} ${named(task.ModifierName) ?? ''} on ${named(task.TargetType) ?? '?'}`.replace(/ {2}/g, ' ')).join('; ')} (not run)`, source: `${insert.file}: ${insertName}` })
      }
    }
  }
  return out
}
