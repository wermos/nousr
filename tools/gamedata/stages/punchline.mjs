// Enemy skills that give the PLAYER's team Punchline (2026-12-06, framework ledger row 56): "Deals Quantum DMG to all targets and grants
// the target team Punchline" (The Long-Suffering Conductor). GENERIC reading, for any monster: the abilities its character config lists
// for a skill (SkillAbilityList) are searched for the game's Punchline-gain task (obfuscated type `JDOLDFECMPL` with mode
// `FKCKKFALPBK: EGFCFCBHJJP`, value `AJHHCOHFIFA`), the same task the MoC 1036 period's "+5 Punchline when an ally uses an Ultimate"
// runs (BattleEventAbility_Challenge_Month_49, ledger row 55) and the Alloy Pommy's Basic ATK ("gains Punchline", Skill01[1] = 5). Its
// value must be a single dynamic value of the monster's character config that reads one of its own skill parameters (DynamicValues
// ReadInfo SkillParam); a fixed value is taken as it is. Tasks inside modifiers (not the skill's own ability) and tasks under a
// condition (PredicateTaskList, SwitchCase: e.g. the Rocking Rebel's, only in its "Frenzied Rendition" state) are not read.
import { readConfig } from './data.mjs'
import { abilityIndex } from './phases.mjs'

export const PUNCHLINE_TASK = 'JDOLDFECMPL'
export const PUNCHLINE_MODE = 'EGFCFCBHJJP'

/** Every task of a skill's own ability, depth first, with whether a condition guards it (inside a PredicateTaskList / switch). */
function* tasks(node, guarded = false) {
  if (Array.isArray(node)) { for (const x of node) yield* tasks(x, guarded); return }
  if (node === null || typeof node !== 'object') return
  if (typeof node.$type === 'string') yield { t: node, guarded }
  const branch = typeof node.$type === 'string' && /PredicateTaskList|SwitchCase/.test(node.$type)
  for (const [k, v] of Object.entries(node)) if (k !== 'Modifiers') yield* tasks(v, guarded || branch)
}

/**
 * Per lower-case skill key: { punchline, source } for each skill whose own abilities give the team Punchline, from the monster's
 * character config (`jsonConfig`) and its resolved skills (enemySkills).
 */
export function decodePunchline(jsonConfig, skills) {
  const config = jsonConfig ? readConfig(jsonConfig) : undefined
  if (!config) return {}
  const idx = abilityIndex()
  const floats = config.DynamicValues?.Floats ?? {}
  const out = {}
  for (const entry of config.SkillAbilityList ?? []) {
    const key = entry.Skill
    for (const name of entry.AbilityList ?? []) {
      // The skill's own ability (`..._Skill02_Phase02...`); a variant listed under it (`..._Skill042_Phase02`: the Rocking Rebel's form
      // in its "Frenzied Rendition" state, which the stage model does not run) is left out.
      if (!name.includes(`_${key}_`)) continue
      const hit = idx.abilities.get(name)
      if (!hit) continue
      for (const { t, guarded } of tasks(hit.ability)) {
        if (t.$type.replace('RPG.GameCore.', '') !== PUNCHLINE_TASK || t.FKCKKFALPBK !== PUNCHLINE_MODE) continue
        // Only an unconditional gain is read (a guarded one depends on a state the generator does not evaluate: left out).
        if (guarded) continue
        const v = t.AJHHCOHFIFA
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
        if (typeof value !== 'number') throw new Error(`${hit.file}: ${name}: a Punchline-gain task whose value is not decoded (${JSON.stringify(v).slice(0, 120)})`)
        if (value > 0) out[key.toLowerCase()] = { punchline: value, source: `${hit.file}: ${name} Punchline-gain task (JDOLDFECMPL EGFCFCBHJJP) value ${from}` }
      }
    }
  }
  return out
}
