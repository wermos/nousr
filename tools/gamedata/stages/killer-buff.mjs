// "When receiving a killing blow, increases the attacker's SPD and DMG dealt" (the Furiae Philosopher's "Living Eternal Flame", PF 2028
// Node 2), decoded for ANY monster from its own ability files (local fork, 2026-12-13; framework recording PF 2028 Node 2, ledger 164).
// Output: the stage file's `killer-buff` interaction (src/stage/interactions.ts; run in src/battle/enemyMechanics.ts).
//
// The game's mechanism (Monster_W4_Scholar_00_Ability.json):
// - a passive ability (character config AbilityList) adds a modifier L to the Caster with DynamicValues { <key>: <skill param> }
//   (the Philosopher: Monster_W4_Scholar_00_PassiveSkill02 adds MModifier_Monster_W4_Scholar_00_BookKillerListener with
//   MDF_SpeedUpRatio / MDF_DamageUpRatio / MDF_LifeTime = PassiveSkill02[0] / [1] / [2]);
// - L's `OnBeforeDying`: when the killer (`ParamEntity`) is on the player's team (`ByTargetTeam TeamLight`), `AddModifier` on it of a
//   modifier B with LifeTime and DynamicValues read from L's own keys (PostfixExpr AQAR of gameHash(<key>));
// - B (Stacking Replace) has OnStack `StackProperty` of known stats: SpeedAddedRatio (SPD as a share of base SPD) and
//   AllDamageTypeAddedRatio (DMG dealt).
// Another property, condition or structure leaves the monster out with a note, never a guess.
import { readConfig } from './data.mjs'
import { abilityIndex } from './phases.mjs'
import { gameHash } from './interactions.mjs'
import { v } from '../lib.mjs'

const type = (x) => (typeof x?.$type === 'string' ? x.$type.replace('RPG.GameCore.', '') : undefined)
const named = (x) => (typeof x === 'string' ? x : x?.Value ?? x?.Alias)
const fixed = (x) => (x?.IsDynamic === false ? v(x.FixedValue) : typeof x === 'number' ? x : undefined)
const oneHash = (x) => (x?.PostfixExpr?.OpCodes === 'AQAR' ? x.PostfixExpr.DynamicHashes?.[0] : undefined)
/** The game's properties a killer buff may stack, to the interaction's fields. */
const PROPERTY = { SpeedAddedRatio: 'spd_pct', AllDamageTypeAddedRatio: 'dmg' }

/** `killer-buff` interactions for a monster (`e`: enemyStats(), `skills`: enemySkills()). */
export function decodeKillerBuff({ e, skills }) {
  const file = e.template.JsonConfig
  const config = file ? readConfig(file) : undefined
  if (!config) return []
  const idx = abilityIndex()
  const floats = config.DynamicValues?.Floats ?? {}
  /** A value of the monster: fixed, or one of its skill parameters. */
  const param = (x) => {
    const f = fixed(x)
    if (typeof f === 'number') return { value: f, from: `${f}` }
    const info = floats[String(oneHash(x))]?.ReadInfo
    const val = info?.Type === 'SkillParam' ? skills.find((s) => !s.missing && s.key === info.TriggerKey)?.params?.[info.Index] : undefined
    return typeof val === 'number' ? { value: val, from: `${info.TriggerKey}[${info.Index}]` } : { value: undefined, from: 'not decoded' }
  }
  const out = []
  for (const name of config.AbilityList ?? []) {
    const hit = idx.abilities.get(name)
    if (!hit) continue
    for (const add of hit.ability.OnStart ?? []) {
      if (type(add) !== 'AddModifier' || named(add.TargetType) !== 'Caster') continue
      const lName = named(add.ModifierName)
      const l = hit.ability.Modifiers?.[lName] ?? idx.modifiers.get(lName)?.modifier
      const dying = (l?._CallbackList ?? []).filter((c) => c.Event === 'OnBeforeDying').flatMap((c) => c.CallbackConfig ?? [])
      for (const cb of dying) {
        if (type(cb) !== 'PredicateTaskList' || type(cb.Predicate) !== 'ByTargetTeam' || cb.Predicate.Team !== 'TeamLight' || named(cb.Predicate.TargetType) !== 'ParamEntity') continue
        const src = `${hit.file}: ${name} AddModifier ${lName} OnBeforeDying (killer on TeamLight)`
        const problems = []
        /** A value L reads from its own dynamic values (set by the passive's AddModifier). */
        const ownValue = (x, what) => {
          const h = oneHash(x)
          const key = Object.keys(add.DynamicValues ?? {}).find((k) => gameHash(k) === h)
          if (key === undefined) { problems.push(`${what}: not one of ${lName}'s values`); return { value: undefined } }
          const p = param(add.DynamicValues[key])
          if (p.value === undefined) problems.push(`${what}: ${key} not decoded`)
          return { value: p.value, from: `${key} = ${p.from}` }
        }
        const buffs = (cb.SuccessTaskList ?? []).filter((t) => type(t) === 'AddModifier' && named(t.TargetType) === 'ParamEntity')
        const others = [...(cb.SuccessTaskList ?? []), ...(cb.FailedTaskList ?? [])].filter((t) => !buffs.includes(t))
        if (buffs.length !== 1) problems.push(`${buffs.length} AddModifier on the killer (1 expected)`)
        if (others.length > 0) problems.push(`also ${others.map(type).join(', ')}`)
        const b = buffs[0]
        const bName = b && named(b.ModifierName)
        const bm = bName && (idx.modifiers.get(bName)?.modifier ?? hit.ability.Modifiers?.[bName])
        if (b && !bm) problems.push(`${bName} not found`)
        if (bm && bm.Stacking !== 'Replace') problems.push(`${bName}: Stacking ${bm.Stacking} (Replace expected)`)
        const turns = b ? ownValue(b.LifeTime, 'LifeTime') : { value: undefined }
        if (turns.value !== undefined && !(Number.isInteger(turns.value) && turns.value >= 1)) problems.push(`LifeTime ${turns.value} is not a whole number of turns`)
        const fields = {}
        const froms = []
        for (const t of (bm?._CallbackList ?? []).filter((c) => c.Event === 'OnStack').flatMap((c) => c.CallbackConfig ?? [])) {
          if (type(t) !== 'StackProperty') continue
          const field = PROPERTY[t.Property]
          if (field === undefined) { problems.push(`${bName}: StackProperty ${t.Property} not read`); continue }
          const key = Object.keys(b.DynamicValues ?? {}).find((k) => gameHash(k) === oneHash(t.PropertyValue))
          if (key === undefined) { problems.push(`${bName}: ${t.Property} not from its AddModifier's values`); continue }
          const x = ownValue(b.DynamicValues[key], `${bName} ${key}`)
          fields[field] = x.value
          froms.push(`${t.Property} ${x.from}`)
        }
        if (Object.keys(fields).length === 0) problems.push(`${bName ?? 'the buff'}: no StackProperty read`)
        if (problems.length > 0) { out.push({ kind: 'note', modelled: false, text: `killer buff not run: ${problems.join('; ')}`, source: src }); continue }
        out.push({
          kind: 'killer-buff',
          spd_pct: fields.spd_pct ?? 0,
          dmg: fields.dmg ?? 0,
          turns: turns.value,
          modifier: bName,
          source: `${src}: AddModifier ParamEntity ${bName} (Stacking Replace, LifeTime ${turns.from}; OnStack ${froms.join(', ')}) (tools/gamedata/stages/killer-buff.mjs)`,
        })
      }
    }
  }
  return out
}
