// Energy for defeating an enemy (datamine audit 2026-12 B4), decoded for any stage: the stage file's `kill_energy`, which the
// engine runs as one generic rule (src/battle/battle.ts `killEnergy`).
//
// The game's mechanism, Config/ConfigAbility/Avatar/Avatar_Common_Ability.json: `Avatar_Common_PassiveSkill` (every character)
// adds the global modifier `Local_SPAdd` with `MDF_AddValue` 10 to the character; its `OnTriggerDeath` callback (the owner dealt a
// killing blow; ParamEntity = the enemy, Monster 9001013 excluded) runs `ModifySPNew AddValue MDF_AddValue` on the owner. `AddValue`
// (not `FixedAddValue`) is the Energy Regeneration Rate-scaled kind. Every memosprite config (Config/ConfigCharacter/Servant/
// Servant_*_Config.json `AbilityList`) runs `Avatar_Common_PassiveSkill` too, so a memosprite's kill gives the same amount; the
// engine credits it to the owner (src/battle/battle.ts `KillEnergy`, 2026-12-08: READING, a memosprite shares its owner's energy bar).
// A stage changes it through an ability of its battle event (StageConfig `_CreateBattleEvent` -> BattleEventConfig AbilityList)
// that adds `Local_SPAdd` again with another `MDF_AddValue` (Stacking Replace): Pure Fiction's BattleEvent 31001 binds
// `Local_SPAdd_Modify` (FantasticStoryHard_Scoring_Ability.json) = 5 to AllLightTeam, the rule text's "50% of normal"
// (TextMapEN 4152100066188604), and again to every ally a summon creates (`OnListenCharacterCreate`: memosprites too).
import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { EXTRA_DIR, readConfig } from './data.mjs'

export const AVATAR_COMMON = 'Config/ConfigAbility/Avatar/Avatar_Common_Ability.json'
const MODIFIER = 'Local_SPAdd'

/** Every task object (with a `$type`) inside `node`, depth first. */
function* tasks(node) {
  if (Array.isArray(node)) { for (const x of node) yield* tasks(x); return }
  if (node === null || typeof node !== 'object') return
  if (typeof node.$type === 'string') yield node
  for (const val of Object.values(node)) yield* tasks(val)
}
const named = (x) => (typeof x === 'string' ? x : x?.Value)
const fixed = (x) => (x && typeof x === 'object' && x.IsDynamic === false ? (typeof x.FixedValue === 'number' ? x.FixedValue : x.FixedValue?.Value) : undefined)

/** The MDF_AddValue of every `AddModifier Local_SPAdd` inside `node` (fixed values only). */
const addValues = (node) => [...tasks(node)]
  .filter((t) => t.$type.endsWith('.AddModifier') && named(t.ModifierName) === MODIFIER)
  .map((t) => fixed(t.DynamicValues?.MDF_AddValue))

/** Battle-event ability files (Config/ConfigAbility/*.json and BattleEvent/*.json): ability name -> { file, ability }. */
let index
export function battleEventAbilities() {
  if (index) return index
  index = new Map()
  for (const dir of ['Config/ConfigAbility', 'Config/ConfigAbility/BattleEvent']) {
    const abs = resolve(EXTRA_DIR, dir)
    if (!existsSync(abs)) continue
    for (const f of readdirSync(abs).filter((f) => f.endsWith('.json') && !f.endsWith('.layout.json'))) {
      const path = `${dir}/${f}`
      for (const a of readConfig(path).AbilityList ?? []) if (typeof a.Name === 'string' && !index.has(a.Name)) index.set(a.Name, { file: path, ability: a })
    }
  }
  return index
}

/** `{ value, scaled_by_err, source }` for a stage whose battle event (BattleEventConfig row, or undefined) is `event`. */
export function killEnergy(event) {
  const common = readConfig(AVATAR_COMMON)
  const passive = common.AbilityList?.find((a) => a.Name === 'Avatar_Common_PassiveSkill')
  const base = addValues(passive?.OnStart)
  const mod = common.GlobalModifiers?.[MODIFIER]
  const modify = [...tasks(mod?._CallbackList?.find((c) => c.Event === 'OnTriggerDeath'))].find((t) => t.$type.endsWith('.ModifySPNew'))
  if (base.length !== 1 || typeof base[0] !== 'number' || !modify) throw new Error(`${AVATAR_COMMON}: Avatar_Common_PassiveSkill / ${MODIFIER} not as decoded (kill-energy.mjs)`)
  const scaled = modify.AddValue !== undefined
  const out = {
    value: base[0],
    scaled_by_err: scaled,
    source: `${AVATAR_COMMON}: Avatar_Common_PassiveSkill AddModifier ${MODIFIER} MDF_AddValue ${base[0]}; ${MODIFIER} OnTriggerDeath ModifySPNew ${scaled ? 'AddValue (Energy Regeneration Rate applies)' : 'FixedAddValue'} on the character that landed the killing blow (a memosprite's kill: to its owner)`,
  }
  for (const name of event?.AbilityList ?? []) {
    const hit = battleEventAbilities().get(name)
    if (!hit) continue
    const values = addValues(hit.ability)
    if (values.length === 0) continue
    if (values.some((x) => typeof x !== 'number' || x !== values[0])) throw new Error(`${hit.file}: ${name} re-adds ${MODIFIER} with values ${JSON.stringify(values)} (kill-energy.mjs)`)
    out.value = values[0]
    out.source += `; this stage: BattleEvent ${event.BattleEventID} binds ${name} (${hit.file}), which re-adds ${MODIFIER} with MDF_AddValue ${values[0]} to every ally`
  }
  return out
}
