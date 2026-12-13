// Enemy skills that delay the allies they hit ("Deals Ice DMG to a single target and delays their action": the Everwinter Shadewalker's
// Frost Crush, PF 2028 Node 2), decoded for ANY monster (local fork, 2026-12-13; framework job pf-dmg, audit-boss-mechanics-2026-12-10
// item 3). Output: the attack's `ally_delay` (src/stage/stage.ts; the engine delays each ally the attack hits by that share of a full
// gauge, at the chance it was hit). GENERIC reading, like punchline.mjs: the skill's own abilities (character config SkillAbilityList,
// `..._SkillNN_...`) are searched for `ModifyActionDelay` on `AbilityTargetEntity` (the attack's targets) with a positive
// `AddNormalizedValue`, fixed or one dynamic value reading one of the monster's own skill parameters. Not read: a task under a condition
// (PredicateTaskList / SwitchCase), inside a modifier, on another target (the caster, a teammate), a negative value (an advance), or
// a skill with more than one such task; an attack that already has `ally_delay` (rotations.mjs attack_overrides) keeps it.
import { readConfig } from './data.mjs'
import { abilityIndex } from './phases.mjs'

/** Every task of a skill's own ability, depth first, with whether a condition guards it (inside a PredicateTaskList / switch). */
function* tasks(node, guarded = false) {
  if (Array.isArray(node)) { for (const x of node) yield* tasks(x, guarded); return }
  if (node === null || typeof node !== 'object') return
  if (typeof node.$type === 'string') yield { t: node, guarded }
  const branch = typeof node.$type === 'string' && /PredicateTaskList|SwitchCase/.test(node.$type)
  for (const [k, v] of Object.entries(node)) if (k !== 'Modifiers') yield* tasks(v, guarded || branch)
}
const named = (x) => (typeof x === 'string' ? x : x?.Value ?? x?.Alias)

/** Per lower-case skill key: { ally_delay, source } for each skill whose own ability delays the targets it hits. */
export function decodeAllyDelay(jsonConfig, skills) {
  const config = jsonConfig ? readConfig(jsonConfig) : undefined
  if (!config) return {}
  const idx = abilityIndex()
  const floats = config.DynamicValues?.Floats ?? {}
  const out = {}
  for (const entry of config.SkillAbilityList ?? []) {
    const key = entry.Skill
    if (!/^Skill\d+$/.test(key)) continue
    const found = []
    for (const name of entry.AbilityList ?? []) {
      if (!name.includes(`_${key}_`)) continue
      const hit = idx.abilities.get(name)
      if (!hit) continue
      for (const { t, guarded } of tasks(hit.ability)) {
        if (t.$type.replace('RPG.GameCore.', '') !== 'ModifyActionDelay' || guarded || named(t.TargetType) !== 'AbilityTargetEntity') continue
        const v = t.AddNormalizedValue
        let value
        let from
        if (v?.IsDynamic === false) {
          value = typeof v.FixedValue === 'number' ? v.FixedValue : v.FixedValue?.Value
          from = 'fixed'
        } else if (v?.PostfixExpr?.OpCodes === 'AQAR') {
          const info = floats[String(v.PostfixExpr.DynamicHashes[0])]?.ReadInfo
          if (info?.Type === 'SkillParam') {
            value = skills.find((s) => !s.missing && s.key === info.TriggerKey)?.params?.[info.Index]
            from = `${info.TriggerKey}[${info.Index}]`
          }
        }
        if (typeof value === 'number' && value > 0) found.push({ value, source: `${hit.file}: ${name} ModifyActionDelay AbilityTargetEntity AddNormalizedValue ${from}` })
      }
    }
    if (found.length === 1) out[key.toLowerCase()] = { ally_delay: found[0].value, source: found[0].source }
  }
  return out
}
