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
const POLLUX_IF = 'Config/ConfigAbility/Monster/Monster_W4_Pollux_00_Ability_IF.json'
const ARGENTI_IFEX = 'Config/ConfigAbility/Monster/Monster_W2_Argenti_00_Ability_IFEX.json'
const ENV = 'Config/ConfigAbility/BattleEvent/StrongChallengeEX_Environment_Ability.json'
const COCOLIA_IF_02 = 'Config/ConfigAbility/Monster/Monster_W1_CocoliaP1_00_IF_02_Ability.json'

/**
 * GlobalActionDelay units per action value: the timer the game listens to (OnListenGlobalActionDelayChanged ParamValue2) counts in
 * ActionDelay units, and ActionDelay x 10 is action value (the Pure Fiction timer's progress bar: ActionDelay x 10 = 100 at the start
 * of a SPD-100 timer; StrongChallenge_Scoring_Ability_0002 subtracts GlobalActionDelay x 10 from the timer). Datamine audit A1.
 * IN-GAME CHECK: the "Nightmare of Battlegrounds" icon appears ~400 AV into a phase.
 */
export const GAD_TO_AV = 10

/**
 * SoftFrenzy ("Nightmare of Battlegrounds", datamine audit A1), read from the AddModifier of the controller in the boss's own ability
 * file: its MDF_* values are the boss's SkillEX05 (through its character config's DynamicValues).
 */
const frenzy = (file) => ({
  kind: 'timed-vulnerability',
  first: { addModifierParam: [file, 'MMonster_W2_Cocolia_00_IF_SoftFrenzyController', 'MDF_FrenzyStartDelay'], scale: GAD_TO_AV },
  interval: { addModifierParam: [file, 'MMonster_W2_Cocolia_00_IF_SoftFrenzyController', 'MDF_FrenzyIntervalDelay'], scale: GAD_TO_AV },
  max_layers: { addModifierParam: [file, 'MMonster_W2_Cocolia_00_IF_SoftFrenzyController', 'MDF_MaxFrenzyLayer'] },
  per_layer: { addModifierParam: [file, 'MMonster_W2_Cocolia_00_IF_SoftFrenzyController', 'MDF_TokenDMGAddRatioPerLayer'] },
  source: `${file}: AddModifier MMonster_W2_Cocolia_00_IF_SoftFrenzyController (MDF_FrenzyStartDelay / _FrenzyIntervalDelay / _MaxFrenzyLayer / _TokenDMGAddRatioPerLayer = SkillEX05[0..3]); ${ENV}: the controller OnListenGlobalActionDelayChanged: at _StartActionDelay + MDF_FrenzyStartDelay, then every MDF_FrenzyIntervalDelay, _Layer +1 (max MDF_MaxFrenzyLayer) and MMonster_W2_Cocolia_00_IF_Frenzy (StackProperty AllDamageTypeTakenRatio = MDF_TokenDMGAddRatioPerLayer x _Layer) on AllDarkTeam + AllDarkTeamUnselectable, and on every TeamDark unit created (OnListenCharacterCreate); OnHPChange at 0 HP (phase change): _StartActionDelay = now, _Layer 0, Frenzy removed; GlobalActionDelay x ${GAD_TO_AV} = AV`,
  text: 'Game text (MonsterStatusConfig "Nightmare of Battlegrounds"): "Each stack increases DMG received by #1%."',
})

/**
 * Decoded markers: in-game trait name (Team Lineup screen, framework/endgame/as-3022-boss-traits.md), what the files do with it, and
 * where the generator applies it. `applies` lists `interaction.field` paths whose value reads the marker; 'mode' = the game mode's
 * own rule (src/modes); 'not modelled' = decoded but not run (a run warning). `interactions`: entries (the interactions.mjs form,
 * values resolved for this monster) the generator adds to the monster that holds the active marker.
 */
export const TRAITS = {
  // The Long-Suffering Conductor (AS 3022/3023 node 1).
  MMonster_W5_Pam_00_IF_SkillEX01: {
    name: 'Steadfast Safeguard',
    decoded_from: `${PAM_IF}: Monster_W5_Pam_00_PassiveSkill01_Phase01_IF OnStart: with this marker adds MMonster_W2_Cocolia_00_IF_SuperArmorController (SkillEX01[0..2]) and MMonster_W2_Cocolia_00_IF_SoftFrenzyController (SkillEX05[0..3]: start delay, interval, max layers, DMG taken per layer)`,
    applies: ['mode: as.steadfast_safeguard (src/modes/apocalypticShadow.ts)', 'interactions: timed-vulnerability (SoftFrenzy: every enemy takes more DMG over a phase)'],
    interactions: [frenzy(PAM_IF)],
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
  // Guide of Withering and Decay (AS 3022/3023 node 2).
  MMonster_W4_Pollux_00_IF_SkillEX01: {
    name: 'Steadfast Safeguard',
    decoded_from: `${POLLUX_IF}: Monster_W4_Pollux_00_IF_SkillP01 OnStart: with this marker adds MMonster_W2_Cocolia_00_IF_SuperArmorController (SkillEX01[0..2]) and MMonster_W2_Cocolia_00_IF_SoftFrenzyController (SkillEX05[0..3])`,
    applies: ['mode: as.steadfast_safeguard (src/modes/apocalypticShadow.ts)', 'interactions: timed-vulnerability (SoftFrenzy)'],
    interactions: [frenzy(POLLUX_IF)],
  },
  MMonster_W4_Pollux_00_IF_SkillEX02: {
    name: 'Withered Verdure',
    decoded_from: `${POLLUX_IF}: an empty marker no file tests; the trait ("HP will not drop below 1 ... HP Overload") is SkillP01's NegativeBlood (MMonster_W4_Pollux_00_IF_SkillP01_NegativeBlood_Controller), present at every difficulty`,
    applies: ['interactions: negative-hp (interactions.mjs, template 4014036)'],
  },
  MMonster_W4_Pollux_00_IF_SkillEX03: {
    name: 'Tender the Rigid',
    decoded_from: `${POLLUX_IF}: an empty marker no file tests; the trait ("The Long Arms of Sorrow's Max Toughness increases") is in MonsterConfig: the difficulty 1-2 Arms (401207601/02, 401207701/02) carry StanceModifyValue -60, the difficulty 3-4 ones none (datamine audit A2, data.mjs enemyStats)`,
    applies: ['data: MonsterConfig StanceModifyValue (enemyStats)'],
  },
  MMonster_W4_Pollux_00_IF_SkillEX04: {
    name: 'Tenacious Resolve',
    decoded_from: `${POLLUX_IF}: Monster_W4_Pollux_00_IF_SkillP01 OnStart: with this marker AddModifier MMonster_W2_Cocolia_00_IF_WeaknessCount on "Caster + CasterSummonedMinions" (MDF_TokenDamageReduceRatio = SkillEX04[0], MDF_TokenDamageAddRatioPerlayer = SkillEX04[1]); ${COCOLIA_IF_02}: _WeaknessCount (OnStack / OnModifierAdd / OnModifierRemove) counts ByHasStanceWeak over the 7 Types, _TotalRatioCount = MDF_TokenDamageReduceRatio - MDF_TokenDamageAddRatioPerlayer x count; > 0: _Sub01 StackProperty AllDamageReduce; < 0: _Sub02 AllDamageTypeTakenRatio = -_TotalRatioCount`,
    applies: ['interactions: weakness-count-dmg'],
    interactions: [{
      kind: 'weakness-count-dmg',
      base: { addModifierParam: [POLLUX_IF, 'MMonster_W2_Cocolia_00_IF_WeaknessCount', 'MDF_TokenDamageReduceRatio'] },
      per_weakness: { addModifierParam: [POLLUX_IF, 'MMonster_W2_Cocolia_00_IF_WeaknessCount', 'MDF_TokenDamageAddRatioPerlayer'] },
      summons: { if: { addModifierTargetIs: [POLLUX_IF, 'MMonster_W2_Cocolia_00_IF_WeaknessCount', 'Caster + CasterSummonedMinions'] }, then: true, else: false },
      source: `${POLLUX_IF}: Monster_W4_Pollux_00_IF_SkillP01 (EX04 marker) AddModifier MMonster_W2_Cocolia_00_IF_WeaknessCount; ${COCOLIA_IF_02}: _WeaknessCount, _Sub01 (AllDamageReduce), _Sub02 (AllDamageTypeTakenRatio)`,
      text: 'Trait "Tenacious Resolve": "Reduces DMG received by all enemies, but every Weakness Type they have increases DMG received."',
    }],
  },
  // Silver Knight of Virtuous Gallantry (AS 3022/3023 node 3): its IFEX passives add the shared controllers directly.
  MMonster_W2_Cocolia_00_IF_SuperArmorController: {
    name: 'Steadfast Safeguard',
    decoded_from: `${ARGENTI_IFEX}: Monster_W2_Argenti_IF_EX01_PassiveSkill OnStart (HardLevel >= 1) AddModifier MMonster_W2_Cocolia_00_IF_SuperArmorController (SkillEX01[0..2])`,
    applies: ['mode: as.steadfast_safeguard (src/modes/apocalypticShadow.ts)'],
  },
  MMonster_W2_Cocolia_00_IF_SoftFrenzyController: {
    name: 'Nightmare of Battlegrounds (SoftFrenzy)',
    decoded_from: `${ARGENTI_IFEX}: Monster_W2_Argenti_IF_EX01_PassiveSkill OnStart (HardLevel >= 1) AddModifier MMonster_W2_Cocolia_00_IF_SoftFrenzyController (SkillEX05[0..3])`,
    applies: ['interactions: timed-vulnerability (SoftFrenzy)'],
    interactions: [frenzy(ARGENTI_IFEX)],
  },
  Monster_W2_Argenti_IF_EX01_PassiveSkill_Boss: {
    name: 'Steadfast Safeguard (summons of rank >= 4)',
    decoded_from: `${ARGENTI_IFEX}: OnListenCharacterCreate TeamDark with ByCompareMonsterRank >= 4: SuperArmorController; its statues are Minions, so it never applies`,
    applies: ['none: no summon of rank >= 4'],
  },
  MMonster_W2_Argenti_IF_EX02_StateController: {
    name: 'Reversal of Fortune (Combat Stance)',
    decoded_from: `${ARGENTI_IFEX}: OnBeforeSkillUse Skill11 / 12 / 13 / 16 -> _DefendState / _AttackState / _UltraState`,
    applies: ['interactions: skill-state (interactions.mjs, template 3024013)'],
  },
  MMonster_W2_Argenti_IF_EX_PowerController: {
    name: 'Reversal of Fortune (Soulfreed)',
    decoded_from: `${ARGENTI_IFEX}: MDF_IF_BOSS_AllPowerFlag; PowerAdd / PowerAddMax -> MMonster_W2_Argenti_00_IF_Power`,
    applies: ['interactions: marked-summons (interactions.mjs, template 3024013)'],
  },
  MMonster_W2_Argenti_IF_EX_ExtraEnhanceController: {
    name: 'Turn Back the Tide',
    decoded_from: `${ARGENTI_IFEX}: the PowerController's OnHPChange branches with this marker: in phase 2 AllPowerFlag + 3 (every statue)`,
    applies: ['interactions: marked-summons.phase_marks'],
  },
  MMonster_W2_Argenti_IF_EX_EnemyCount: {
    name: 'Stellar Aegis',
    decoded_from: `${ARGENTI_IFEX}: Monster_W2_Argenti_IF_EX04_PassiveSkill (HardLevel >= 4) AddModifier MMonster_W2_Argenti_IF_EX_EnemyCount (MDF_ShowValue1 = SkillEX04[0], MDF_ShowValue2 = SkillEX04[1]); its EnemyCount_AddModifier (OnStack, OnListenCharacterDie / Create of TeamDark): _TeamNumber = alive AllTeammate (the boss left out), MMonster_W2_Argenti_IF_EX_EnemyCount_Sub with Layer _TeamNumber (MaxLayer 5) on AllDarkTeamWithAllDarkTeamUnselectable: AllDamageTypeAddedRatio MDF_DamageAddRatio (= MDF_ShowValue2) x Layer, AllDamageReduce MDF_TokenDMGRduceRatio (= MDF_ShowValue1) x Layer`,
    applies: ['interactions: enemy-count-aura'],
    interactions: [{
      kind: 'enemy-count-aura',
      dmg_reduction: { addModifierParam: [ARGENTI_IFEX, 'MMonster_W2_Argenti_IF_EX_EnemyCount', 'MDF_ShowValue1'] },
      dmg_dealt: { addModifierParam: [ARGENTI_IFEX, 'MMonster_W2_Argenti_IF_EX_EnemyCount', 'MDF_ShowValue2'] },
      max_layers: { modifierField: [ARGENTI_IFEX, 'MMonster_W2_Argenti_IF_EX_EnemyCount_Sub', 'MaxLayer'] },
      source: `${ARGENTI_IFEX}: MMonster_W2_Argenti_IF_EX_EnemyCount / _EnemyCount_Sub`,
      text: 'Trait "Stellar Aegis": "For every unit on the enemy\'s side of the field aside from Boss Mirage, all enemies receive less DMG and deal more DMG."',
    }],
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

/** The interactions the active, decoded markers of a monster add (`TRAITS[marker].interactions`), in AbilityList order. */
export function traitInteractions(e) {
  const out = []
  for (const t of hardLevelTraits(e).traits) {
    if (!t.active) continue
    for (const m of t.markers) for (const x of TRAITS[m]?.interactions ?? []) out.push({ ...x, covers: [`trait:${m}`] })
  }
  return out
}

/** The active markers of a monster (decoded or not): for `{ trait }` values in interactions.mjs. */
export function activeMarkers(e) {
  return new Set(hardLevelTraits(e).traits.filter((t) => t.active).flatMap((t) => t.markers))
}
