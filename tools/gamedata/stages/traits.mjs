// Boss traits gated by difficulty (2026-12-05): the traits an endgame boss shows on the Team Lineup screen ("Mountainous Poise",
// "Indestructible", ...) are its SkillEXnn passives. GENERIC reading, for any monster: each ability of its character config's
// AbilityList is scanned for `PredicateTaskList` guarded by `ByCompareDynamicValue HardLevel <op> N` (in OnAdd or OnStart); the
// modifiers its SuccessTaskList adds are the trait's MARKERS (usually an empty modifier that the rest of the boss's or its summons'
// abilities test with ByIsContainModifier). The monster's HardLevel is its MonsterConfig CustomValues / DynamicValues `HardLevel`
// (the stage's difficulty tier); a marker is active when the gate holds for it.
//
// What a marker DOES is hand-decoded once per marker in TRAITS below (like data/stage-buffs/effects.json for Finality's Axioms):
// the in-game trait name, what the files do with it, and where the generator applies it (`applies`: an interaction field of
// interactions.mjs that reads the marker through a `{ trait, then, else }` value). A marker with no entry is still listed by
// `hardLevelTraits` (for the report), but nothing is written for it into the stage file.
import { readConfig } from './data.mjs'
import { abilityIndex } from './phases.mjs'
import { v } from '../lib.mjs'

const type = (x) => (typeof x?.$type === 'string' ? x.$type.replace('RPG.GameCore.', '') : undefined)
const named = (x) => (typeof x === 'string' ? x : x?.Value)
const fixedOf = (x) => (x && typeof x === 'object' && x.IsDynamic === false ? v(x.FixedValue) : undefined)

/** Every task object (with a `$type`) inside `node`, depth first. */
function* tasks(node) {
  if (Array.isArray(node)) { for (const x of node) yield* tasks(x); return }
  if (node === null || typeof node !== 'object') return
  if (typeof node.$type === 'string') yield node
  for (const val of Object.values(node)) yield* tasks(val)
}

const OPS = { GreaterEqual: (a, b) => a >= b, Greater: (a, b) => a > b, Equal: (a, b) => a === b, LessEqual: (a, b) => a <= b, Less: (a, b) => a < b }

/**
 * The HardLevel-gated traits of a monster (`enemyStats` of data.mjs): [{ ability, file, gate: { op, value }, active, markers }], in
 * the config's AbilityList order. `hardLevel` is undefined when the monster has none (then nothing is active).
 */
export function hardLevelTraits(e) {
  const hardLevel = e.customValues?.HardLevel ?? e.dynamicValues?.HardLevel
  const config = e.template?.JsonConfig ? readConfig(e.template.JsonConfig) : undefined
  const idx = abilityIndex()
  const out = []
  for (const name of config?.AbilityList ?? []) {
    const hit = idx.abilities.get(name)
    if (!hit) continue
    for (const t of tasks([hit.ability.OnAdd ?? [], hit.ability.OnStart ?? []])) {
      if (type(t) !== 'PredicateTaskList' || type(t.Predicate) !== 'ByCompareDynamicValue' || named(t.Predicate.DynamicKey) !== 'HardLevel') continue
      const op = t.Predicate.CompareType
      const value = fixedOf(t.Predicate.CompareValue)
      if (typeof value !== 'number' || !OPS[op]) continue
      const markers = [...tasks(t.SuccessTaskList ?? [])].filter((x) => type(x) === 'AddModifier').map((x) => named(x.ModifierName)).filter(Boolean)
      out.push({ ability: name, file: hit.file, gate: { op, value }, active: typeof hardLevel === 'number' && OPS[op](hardLevel, value), markers })
    }
  }
  return { hardLevel, traits: out }
}

const PAM_IF = 'Config/ConfigAbility/Monster/Monster_W5_Pam_00_Ability_IF.json'
const RANGER_IF = 'Config/ConfigAbility/Monster/Monster_W5_Ranger_00_Ability_IF.json'

/**
 * Decoded markers: in-game trait name (Team Lineup screen, framework/endgame/as-3022-boss-traits.md), what the files do with it, and
 * where the generator applies it. `applies` lists `interaction.field` paths whose value reads the marker; 'mode' = the game mode's
 * own rule (src/modes); 'not modelled' = decoded but not run (a run warning).
 */
export const TRAITS = {
  // The Long-Suffering Conductor (AS 3022/3023 node 1).
  MMonster_W5_Pam_00_IF_SkillEX01: {
    name: 'Steadfast Safeguard',
    decoded_from: `${PAM_IF}: Monster_W5_Pam_00_PassiveSkill01_Phase01_IF OnStart: with this marker adds MMonster_W2_Cocolia_00_IF_SuperArmorController (SkillEX01[0..2]) and MMonster_W2_Cocolia_00_IF_SoftFrenzyController (SkillEX05[0..3]: start delay, interval, max layers, DMG per layer)`,
    applies: ['mode: as.steadfast_safeguard (src/modes/apocalypticShadow.ts)', 'not modelled: SoftFrenzyController (the boss\'s DMG grows over time)'],
  },
  MMonster_W5_Pam_00_IF_SkillEX03: {
    name: 'Mountainous Poise',
    decoded_from: `${PAM_IF}: MMonster_W5_Pam_00_IF_SkillEX03 OnStack / OnListenCharacterCreate puts MMonster_W5_Pam_00_IF_SkillEX03_Mark on every W5_Ranger_IF (Daybreak Squadron); ${RANGER_IF}: Skill03_Phase02_IF / Skill03_Insert_Phase03_IF give MMonster_W5_Ranger_00_Shield_IF MDF_MaxCharge = Skill03[3] with the mark, Skill03[0] without`,
    applies: ['tally-state.count'],
  },
  MMonster_W5_Pam_00_IF_SkillEX04: {
    name: 'Indestructible',
    decoded_from: `${PAM_IF}: Monster_W5_Pam_00_IF_SkillEX04 adds MMonster_W5_Pam_00_IF_SkillEX04 (MDF_AllDamageReduce = SkillEX04[0]); its OnListenModifierAdd of MMonster_W5_Ranger_00_Shield_IF on a W5_Ranger_IF adds MMonster_W5_Ranger_00_AllDamageReduce_IF (StackProperty AllDamageReduce MDF_AllDamageReduce), removed with the Shield`,
    applies: ['tally-state.dmg_reduction'],
  },
}

/**
 * The trait lines a stage file carries for a monster: its active, decoded markers (TRAITS), with the gate. Undefined when it has
 * none (so stages whose bosses have no decoded marker are unchanged).
 */
export function traitLines(e) {
  const { hardLevel, traits } = hardLevelTraits(e)
  const out = []
  for (const t of traits) {
    for (const m of t.markers) {
      const known = TRAITS[m]
      if (!known) continue
      out.push({
        marker: m,
        name: known.name,
        gate: `HardLevel ${t.gate.op} ${t.gate.value} (this monster: ${hardLevel ?? 'none'})`,
        active: t.active,
        applies: known.applies,
        source: `${t.file}: ${t.ability}; ${known.decoded_from}`,
      })
    }
  }
  return out.length ? out : undefined
}

/** The active markers of a monster (decoded or not): for `{ trait }` values in interactions.mjs. */
export function activeMarkers(e) {
  return new Set(hardLevelTraits(e).traits.filter((t) => t.active).flatMap((t) => t.markers))
}
