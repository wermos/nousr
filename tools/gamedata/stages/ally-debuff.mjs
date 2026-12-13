// Enemy skills that put a stat debuff on the allies they hit ("with a high chance to reduce their DEF": the Illumination Dragonfish's
// Nightly Luminosity; "increase the DMG taken by the attacked target": the Assistant Graffiti: Slacker's Go On, Delay More!; both PF 2028
// Node 1), decoded for ANY monster (local fork, 2026-12-13; framework job pf-dmg, audit-boss-mechanics-2026-12-10 item 8). Output: the
// attack's `ally_debuff` {stat, value, turns, chance, modifier} (src/stage/stage.ts; the engine puts it on each ally the attack hits).
// GENERIC reading, like ally-delay.mjs: the skill's own abilities (character config SkillAbilityList, `..._SkillNN_...`) are searched for
// an unguarded `AddModifier` of one of the common debuffs below on the attack's targets (AbilityTargetEntity, or ParamEntity: each target
// of a per-target loop) whose Chance, LifeTime and MDF_PropertyValue are fixed or read one of the monster's own skill parameters. Not
// read: a task under a condition, inside a modifier, on another target, another modifier (DoTs: the `dot` field), or a skill with two
// different such debuffs (the same one twice, once per hit path, is one).
import { readConfig } from './data.mjs'
import { abilityIndex } from './phases.mjs'

/** The common debuff modifiers read, and the engine stat each one changes. */
export const ALLY_DEBUFFS = {
  MCommon_DefenceRatioDown: 'def',
  MCommon_AllDamageTypeTakenRatio: 'dmg-taken',
}

/** An AddModifier's identity (what it adds, to whom, with which numbers). */
const sig = (t) => JSON.stringify([t.ModifierName, t.TargetType, t.Chance, t.LifeTime, t.DynamicValues])
const addsIn = (node) => {
  const out = new Set()
  for (const { t } of tasks(node)) if (t.$type.replace('RPG.GameCore.', '') === 'AddModifier') out.add(sig(t))
  return out
}
/**
 * Every task of a skill's own ability, depth first, with whether a condition guards it (inside a PredicateTaskList / switch). A task of
 * a PredicateTaskList that the other branch has too (the Dragonfish: "more than 2 enemies alive" picks a hit layout, both branches add
 * the same DEF reduction) is not guarded.
 */
function* tasks(node, guarded = false) {
  if (Array.isArray(node)) { for (const x of node) yield* tasks(x, guarded); return }
  if (node === null || typeof node !== 'object') return
  const type = typeof node.$type === 'string' ? node.$type : ''
  if (type) yield { t: node, guarded }
  if (/PredicateTaskList/.test(type)) {
    const ok = addsIn(node.SuccessTaskList)
    const failed = addsIn(node.FailedTaskList)
    for (const [list, other] of [[node.SuccessTaskList, failed], [node.FailedTaskList, ok]]) {
      for (const x of tasks(list, guarded)) yield { t: x.t, guarded: x.guarded || !(x.t.$type.replace('RPG.GameCore.', '') === 'AddModifier' && other.has(sig(x.t))) }
    }
    return
  }
  const branch = /SwitchCase/.test(type)
  for (const [k, v] of Object.entries(node)) if (k !== 'Modifiers') yield* tasks(v, guarded || branch)
}
const named = (x) => (typeof x === 'string' ? x : x?.Value ?? x?.Alias)

/** Per lower-case skill key: { ally_debuff, source } for each skill whose own ability debuffs the targets it hits. */
export function decodeAllyDebuff(jsonConfig, skills) {
  const config = jsonConfig ? readConfig(jsonConfig) : undefined
  if (!config) return {}
  const idx = abilityIndex()
  const floats = config.DynamicValues?.Floats ?? {}
  const read = (v) => {
    if (v?.IsDynamic === false) return { value: typeof v.FixedValue === 'number' ? v.FixedValue : v.FixedValue?.Value, from: 'fixed' }
    if (v?.PostfixExpr?.OpCodes !== 'AQAR') return undefined
    const info = floats[String(v.PostfixExpr.DynamicHashes[0])]?.ReadInfo
    if (info?.Type !== 'SkillParam') return undefined
    return { value: skills.find((s) => !s.missing && s.key === info.TriggerKey)?.params?.[info.Index], from: `${info.TriggerKey}[${info.Index}]` }
  }
  const out = {}
  for (const entry of config.SkillAbilityList ?? []) {
    const key = entry.Skill
    if (!/^Skill\d+$/.test(key)) continue
    const found = new Map()
    for (const name of entry.AbilityList ?? []) {
      if (!name.includes(`_${key}_`)) continue
      const hit = idx.abilities.get(name)
      if (!hit) continue
      for (const { t, guarded } of tasks(hit.ability)) {
        if (t.$type.replace('RPG.GameCore.', '') !== 'AddModifier' || guarded) continue
        const modifier = named(t.ModifierName)
        const stat = ALLY_DEBUFFS[modifier]
        if (stat === undefined || !['AbilityTargetEntity', 'ParamEntity'].includes(named(t.TargetType))) continue
        const chance = read(t.Chance)
        const turns = read(t.LifeTime)
        const value = read(t.DynamicValues?.MDF_PropertyValue)
        if (![chance, turns, value].every((x) => typeof x?.value === 'number' && x.value > 0)) continue
        const d = { stat, value: value.value, turns: turns.value, chance: chance.value, modifier }
        found.set(JSON.stringify(d), {
          d, source: `${hit.file}: ${name} AddModifier ${modifier} ${named(t.TargetType)} Chance ${chance.from}, LifeTime ${turns.from}, MDF_PropertyValue ${value.from}`,
        })
      }
    }
    if (found.size === 1) {
      const [{ d, source }] = found.values()
      out[key.toLowerCase()] = { ally_debuff: d, source }
    }
  }
  return out
}
