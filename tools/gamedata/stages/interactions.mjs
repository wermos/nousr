// Enemy-side mechanics that change how fast the player clears (2026-12-05), as the generic primitives of src/stage/interactions.ts.
// Hand-read STRUCTURE (like rotations.mjs: which primitive a monster's ability files implement, with the task-by-task reasoning in
// `why`), DATA numbers: every value is a reference ['SkillKey', index] to the monster's own MonsterSkillConfig parameters (after
// MonsterConfig.OverrideSkillParams), or a table value, resolved here per stage; so a harder or easier variant of the same template
// gets its own numbers. Dynamic-value names were matched to the configs' hashes with the game's 32-bit string hash
// (framework/endgame/data-report.md, "Enemy mechanics"). Keyed by MonsterTemplateID.
//
// An entry with `modelled: false` is decoded (or partly) but not run by the engine: it becomes a run warning with its text.
import { readFileSync } from 'node:fs'
import { EXTRA_DIR, readConfig } from './data.mjs'
import { datamineFile } from '../lib.mjs'

const P = (key, index) => ({ param: [key, index] })

// Hoolay's rage status by phase (Monster_W2_LycanKing_00_RageListener OnModifierAdd RageMarkV2): phase 1 without
// MainStoryPhase2Mark (story only) and without the tag MonsterType_W2_LycanKing_Phase01 -> RageStatus, else RageStatusPhase2.
// Its loop: the AI walked from the AIFlag the status's OnStack sets for this monster (HeiShengBei_PreAddBEModifier comes only from
// Activity_FateBoss_Ability, an event, so it is absent on a stage).
const hoolayRageWalk = (status) => ({ aiWalkFrom: { modifierSets: [LYCANKING, status, 'OnStack', 'AIFlag', ['HeiShengBei_PreAddBEModifier']] } })
const HOOLAY_PHASE01_TAG = { tag: 'MonsterType_W2_LycanKing_Phase01' }

/** The game's 32-bit string hash (framework/endgame/data-report.md "Enemy mechanics"): names behind DynamicHashes. */
export function gameHash(s) {
  let h1 = 5381
  let h2 = 5381
  for (let i = 0; i < s.length; i += 2) {
    h1 = (Math.imul(h1, 33) ^ s.charCodeAt(i)) | 0
    if (i + 1 < s.length) h2 = (Math.imul(h2, 33) ^ s.charCodeAt(i + 1)) | 0
  }
  return (h1 + Math.imul(h2, 1566083941)) | 0
}

/** Every task object (with a `$type`) inside `node`, depth first. */
function* tasks(node) {
  if (Array.isArray(node)) { for (const x of node) yield* tasks(x); return }
  if (node === null || typeof node !== 'object') return
  if (typeof node.$type === 'string') yield node
  for (const v of Object.values(node)) yield* tasks(v)
}

/** An ability (AbilityList, by Name) or a global modifier (by name) of an ability file. */
function abilityPart(file, name) {
  const j = readConfig(file)
  if (j === undefined) throw new Error(`${file} is not fetched (.gamedata-stages)`)
  return j.AbilityList?.find((a) => a.Name === name) ?? j.GlobalModifiers?.[name]
}

/** The WeakList of the StackWeakness a modifier's callback (`event`) runs, lower case; undefined when there is none. */
function weakListOf(file, modifier, event) {
  const cb = abilityPart(file, modifier)?._CallbackList?.find((c) => c.Event === event)
  const stack = [...tasks(cb)].find((t) => t.$type.endsWith('.StackWeakness'))
  return Array.isArray(stack?.WeakList) ? stack.WeakList.map((w) => w.toLowerCase()) : undefined
}

/** A modifier of an ability file by name: a global one, or one defined inside an ability's `Modifiers`. */
function findModifier(file, name) {
  const j = readConfig(file)
  if (j === undefined) throw new Error(`${file} is not fetched (.gamedata-stages)`)
  if (j.GlobalModifiers?.[name]) return j.GlobalModifiers[name]
  for (const a of j.AbilityList ?? []) if (a.Modifiers?.[name]) return a.Modifiers[name]
  return undefined
}

/** The first AddModifier task of `modifier` anywhere in an ability file. */
function addModifierTask(file, modifier) {
  const j = readConfig(file)
  if (j === undefined) throw new Error(`${file} is not fetched (.gamedata-stages)`)
  return [...tasks(j)].find((t) => t.$type.endsWith('.AddModifier') && (t.ModifierName?.Value ?? t.ModifierName) === modifier)
}

/** BattleEventConfig rows by id (ExcelOutput, .gamedata-stages). */
let events
export function battleEvent(id) {
  events ??= new Map(JSON.parse(readFileSync(datamineFile(`${EXTRA_DIR}/ExcelOutput/BattleEventConfig.json`, 'ExcelOutput/BattleEventConfig.json'), 'utf8').replace(/^﻿/, '')).map((e) => [e.BattleEventID, e]))
  return events.get(id)
}

/** HardLevelGroup ratio key (enemyStats().ratios.hardLevel) of each BattleEventConfig OverrideProperty the stages read. */
const EVENT_STAT_RATIO = { BaseSpeed: 'spd', BaseHP: 'hp', BaseAttack: 'atk' }

/**
 * A battle event's OverrideProperty `prop` (BaseSpeed, BaseHP, BaseAttack) on a stage: { value, from }, or undefined when the row has no
 * such override. A base stat: times the stage's HardLevelGroup ratio when the row sets `HardLevel`, like an enemy's base stats. The one
 * reader of these overrides (battleEventSpd and the `battleEventProperty` interaction use it; review N1F-R7).
 */
export function battleEventStat(ev, prop, ratios) {
  const key = EVENT_STAT_RATIO[prop]
  if (key === undefined) throw new Error(`battleEventStat: no HardLevel ratio known for ${prop}`)
  const base = ev?.OverrideProperty?.find((p) => p.PropertyType === prop)?.Value?.Value
  if (typeof base !== 'number') return undefined
  const scaled = ev.HardLevel === true
  return { value: scaled ? base * (ratios?.hardLevel?.[key] ?? 1) : base, from: `${prop} ${base}${scaled ? ` x HardLevel ${key.toUpperCase()}` : ''}` }
}

/**
 * A battle event's SPD (BattleEventConfig row `ev`; `ratios`: the stage's, enemyStats().ratios): { spd, from }.
 * - A `BaseSpeed` OverrideProperty wins and is scaled when `HardLevel` is set (battleEventStat). Datamine: 61015 / 61016 set BaseSpeed
 *   75.757576 = 100 / 1.32 next to Speed 100, so the BaseSpeed override is scaled (those events are used at levels 22-88; the ratio is
 *   1.32 only at 88). No stage uses a row with both fields.
 * - The `Speed` field (no BaseSpeed override) is NOT scaled, whatever `HardLevel` says. That rests on three creator clears of MoC 1036
 *   node 1 (framework/validation/showcases/archer-*.md; policy-study-moc1036-n1.md E1), not on the data: Hoolay's "Summon the Pack"
 *   (20008, Speed 105, HardLevel) took its second turn at 96 / ~97 / ~99 AV of wave 2 (10,000 / 105 = 95.2; scaled it would be 72.2),
 *   and its countdown read 39 at Hoolay's first turn (57 AV). IN-GAME CHECK ST3 (docs/in-game-checks.md).
 */
export function battleEventSpd(ev, ratios) {
  const base = battleEventStat(ev, 'BaseSpeed', ratios)
  if (base !== undefined) return { spd: base.value, from: base.from }
  const spd = ev?.Speed?.Value
  return typeof spd === 'number' ? { spd, from: `Speed ${spd} (not HardLevel scaled)` } : undefined
}

/** BattleEventSkillConfig rows by id (ExcelOutput, .gamedata-stages). */
let eventSkills
function battleEventSkill(id) {
  eventSkills ??= new Map(JSON.parse(readFileSync(datamineFile(`${EXTRA_DIR}/ExcelOutput/BattleEventSkillConfig.json`, 'ExcelOutput/BattleEventSkillConfig.json'), 'utf8').replace(/^﻿/, '')).map((e) => [e.SkillID, e]))
  return eventSkills.get(id)
}

/** The first task of type `kind` in an ability (by Name) of an ability file, depth first. */
function firstTask(file, ability, kind, test = () => true) {
  return [...tasks(abilityPart(file, ability))].find((t) => t.$type.endsWith(`.${kind}`) && test(t))
}

const fixedNum = (x) => (x && typeof x === 'object' && x.IsDynamic === false ? (typeof x.FixedValue === 'number' ? x.FixedValue : x.FixedValue?.Value) : undefined)
const GAME_ELEMENT = { Physical: 'physical', Fire: 'fire', Ice: 'ice', Thunder: 'lightning', Wind: 'wind', Quantum: 'quantum', Imaginary: 'imaginary' }

const FALLEN = 'Config/ConfigAbility/Monster/Monster_W5_Fallen_00_Ability.json'
const PAM_IF = 'Config/ConfigAbility/Monster/Monster_W5_Pam_00_Ability_IF.json'
const RANGER_IF = 'Config/ConfigAbility/Monster/Monster_W5_Ranger_00_Ability_IF.json'
const WITCH = 'Config/ConfigAbility/Monster/Monster_W5_Witch_00_Ability.json'
const SERPENT01 = 'Config/ConfigAbility/Monster/Monster_W4_Serpent_01_Ability.json'
const SERPENT00 = 'Config/ConfigAbility/Monster/Monster_W4_Serpent_00_Ability.json'
const POLLUX_IF = 'Config/ConfigAbility/Monster/Monster_W4_Pollux_00_Ability_IF.json'
const POLLUXPART = 'Config/ConfigAbility/Monster/Monster_W4_PolluxPart_00_Ability.json'
const PAM = 'Config/ConfigAbility/Monster/Monster_W5_Pam_00_Ability.json'
const PAMPART_AV = 'Config/ConfigAbility/Activity/Avatar/Avatar_AvatarChange_W5_PamPart_00_Ability.json'
const ARGENTI_IF = 'Config/ConfigAbility/Monster/Monster_W2_Argenti_00_Ability_IF.json'
const ARGENTI_IFEX = 'Config/ConfigAbility/Monster/Monster_W2_Argenti_00_Ability_IFEX.json'
const TOTEM_IF = 'Config/ConfigAbility/Monster/Monster_W2_ArgentiTotem_00_Ability_IF.json'
const LYCANKING = 'Config/ConfigAbility/Monster/Monster_W2_LycanKing_00_Ability.json'
const LYCAN = 'Config/ConfigAbility/Monster/Monster_W2_Lycan_00_Ability.json'
const HEARSE = 'Config/ConfigAbility/Monster/Monster_W4_Hearse_00_Ability.json'

const JOY = 'Config/ConfigAbility/Monster/Monster_XP_Elite02_03_Ability.json'
/**
 * A Joy Ascendant split (Monster_XP_Elite02_03_Deathrattle_<lv>): two SummonMonster of the CustomValues `child` (BeforeCaster, AfterCaster),
 * DelayRatio PassiveSkill01[before] / [after] when the caster is on the Left (else swapped), InitHP_<lv>: LoseHPByRatio MaxHP (1 -
 * PassiveSkill01[hp]) and ReduceStanceRatio (1 - PassiveSkill01[stance]) on the children, the Punchline task with PassiveSkill01[6].
 */
function joySplit(child, hp, before, after, stance, lv, cover) {
  return {
    kind: 'death-split',
    children: [
      { key: { customValueSummon: child }, place: 'before', delay: P('PassiveSkill01', before) },
      { key: { customValueSummon: child }, place: 'after', delay: P('PassiveSkill01', after) },
    ],
    swap_unless_left: true,
    hp_ratio: P('PassiveSkill01', hp),
    toughness_ratio: P('PassiveSkill01', stance),
    punchline: P('PassiveSkill01', 6),
    covers: [cover],
    source: `${JOY}: Modifier_Monster_XP_Elite02_03_Deathrattle OnDeathrattle (layer ${lv === 'LV1' ? 1 : 2}) TurnInsertAbility Monster_XP_Elite02_03_Deathrattle_${lv} then SetDieImmediately; Deathrattle_${lv}: RemoveEntityFromTeamFormation, SummonMonster MonsterIDFromCustomValue ${child} BeforeCaster / AfterCaster (DelayRatio PassiveSkill01[${before}] / [${after}] when ByIsTeamLocationIndexType Left, else swapped), AddModifier Monster_XP_Elite02_03_InitHP_${lv} on CasterSummonedMinions (LoseHPByRatio MaxHP 1 - PassiveSkill01[${hp}], ReduceStanceRatio 1 - PassiveSkill01[${stance}], AIFlag 7), the Punchline task (punchline.mjs) PassiveSkill01[6]`,
    why: 'Game text (Illwish Fission): "Upon receiving fatal damage, splits into 2 ... and grants targets a certain amount of Punchline."',
  }
}
/**
 * Jubilation's assist ("if there are other Joy Ascendants on the field, they will also use this ability simultaneously"): Skill02_Phase02
 * counts the family (CustomValueTag XP_Elite02_03_Mark) not under STAT_CTRL / DisableAction / Break; each other one runs Assist_01 and
 * Assist_03, each +1 to the caster's Skill02_AssistCount (MaxLayer 4); each of the 4 main hits then adds AssistCount mini hits
 * (Skill02_TaskTemplate_Assist_01_Damage: Skill02[0] x Skill02[2], SPHitRatio Skill02[2]) on random allies other than its target.
 */
const JOY_ASSIST = {
  kind: 'family-assist',
  attack: 'skill02',
  family: ['joy-ascendant-5023010', 'joy-ascendant-prelude-5023011', 'joy-ascendant-finale-5023012'],
  per_member: 2,
  max: 4,
  ratio: P('Skill02', 2),
  covers: [],
  source: `${JOY}: Monster_XP_Elite02_03_Skill02_Phase02 SameMonsterNum (tag XP_Elite02_03_Mark, not STAT_CTRL / DisableAction / Break) > 1 -> each other one Assist_01 and Assist_03 (+1 Skill02_AssistCount each, MaxLayer 4); Skill02_Phase03 each main hit + AssistCount x Skill02_TaskTemplate_Assist_01_Damage (DamagePercentage Skill02[0] x Skill02[2], SPHitRatio Skill02[2]) on random other allies`,
  why: 'Game text (Jubilation): "When this ability is used, if there are other Joy Ascendants on the field, they will also use this ability simultaneously."',
}

/**
 * Paramount Bliss (Modifier_Monster_XP_Elite02_03_ElationControl, MonsterStatusConfig 250230101, StatusType Other: a plain AddModifier, no
 * Chance against Effect RES): each Jubilation hit ByRandomChance Skill02[1]; Euphoric Spiral (Skill04_Phase02) on a holder ModifyTeamBoostPoint
 * -Skill04[2], ModifyActionDelay AddNormalizedValue Skill04[1], then removes it; the holder's Basic ATK (OnAfterSkillUse ByCurrentSkillType)
 * removes it, ByRandomChance Skill02[3] -> ModifyTeamBoostPoint +1.
 */
const JOY_BLISS = {
  kind: 'ally-mark',
  mark: 'paramount-bliss',
  apply: { attack: 'skill02', chance: P('Skill02', 1) },
  consume: { attack: 'skill04', sp_loss: P('Skill04', 2), delay: P('Skill04', 1) },
  on_basic: { sp: 1, chance: P('Skill02', 3) },
  covers: [],
  source: `${JOY}: Skill02_Phase03 each hit ByRandomChance Skill02[1] AddModifier Modifier_Monster_XP_Elite02_03_ElationControl (OnAfterSkillUse Basic ATK: ByRandomChance Skill02_P4_BuffChance = Skill02[3] ModifyTeamBoostPoint +1, then removed); Skill04_Phase02 on its holders ModifyTeamBoostPoint 0 - Skill04[2], ModifyActionDelay AddNormalizedValue Skill04[1], RemoveModifier`,
  why: 'Game text: Jubilation\'s hits may inflict "Paramount Bliss" (removed after the holder\'s Basic ATK, with a high chance of an extra Skill Point); Euphoric Spiral removes it, delays the holder and reduces Skill Points.',
}

/** A Weakness Break while Budding (AIFlag 5: Euphoric Spiral next) sets AIFlag 7 (its pattern's Skill02 step): Euphoric Spiral is cancelled. */
const JOY_BREAK = {
  kind: 'break-rotation',
  when: 'charging',
  charge: 'skill03',
  release: 'skill04',
  then: [],
  resume_at: 2,
  restart_one_more: false,
  covers: [],
  source: `${JOY}: Monster_XP_Elite02_03_PhaseControl OnBeingBreak: ByCompareDynamicValue AIFlag == 5 -> SetDynamicValue AIFlag 7; Monster_XP_Elite02_03_Charge removed OnBeingBreak (Monster_XP_Elite02_03_AI: 5 Skill04, 7 Skill02)`,
  why: 'A Weakness Break while it is Budding (after Blossoming Smile) cancels Euphoric Spiral: its next actions are Jubilation, then Blossoming Smile again.',
}

/**
 * Juvenile Sting's "Entomon Eulogy", read by hand for both its templates (8022012, MoC 1037; 8022010, PF 2028 Node 2: one ability file
 * Monster_SW_Minion01_00_Ability.json): the death blast plus its DMG-taken layers on the other enemies, which sit in the Failed branch of
 * a Divergent Universe floor check death-rattle.mjs does not evaluate (decode-n1.md 2h; it left them a "not run" note). Its params are
 * each template's own (8022010 PassiveSkill01 [0.5, 1, 0.1, 3, 10, 30]: 50% Max HP, 0.1 a layer, 3 turns, 10 layers, Toughness 30).
 * rec-0151 (PF 2028 Node 2, ledger 224): Concordant Truce hits +0.1 on a Heartbreaker after one Sting death, +0.4 on a Moonlit Pegasus
 * after four, to the unit.
 */
const ENTOMON_EULOGY = {
  kind: 'death-blast',
  element: 'wind',
  hp_ratio: P('PassiveSkill01', 0),
  toughness: P('PassiveSkill01', 5),
  dmg_taken_up: { per_layer: P('PassiveSkill01', 2), max_layers: P('PassiveSkill01', 4), turns: P('PassiveSkill01', 3) },
  covers: [],
  source: 'Config/ConfigAbility/Monster/Monster_SW_Minion01_00_Ability.json: Monster_SW_Minion01_00_PassiveSkill_Insert_Phase01 (OnDeathrattle): Wind DamageByAttackProperty on AllTeammate ByMaxHP PassiveSkill01[0] (its own Max HP), StanceValue PassiveSkill01[5]; then a PredicateTaskList on ByIsContainModifier LevelEntity StageAbility_RogueDLC_Floor03_02_Modifier (a Divergent Universe floor), whose Failed branch (Pure Fiction, MoC) does AddModifier Monster_SW_Boss_00_DamageTakenUp (Config/ConfigAbility/Monster/Monster_SW_Boss_00_Ability.json) on AllTeammate with no Chance: LayerAddWhenStack 1, OnStack StackProperty AllDamageTypeTakenRatio = PassiveSkill01[2] x ModifierLayers, no attack-type filter (so a battle event\'s hit takes it too: the Concordant Truce, rec-0151, ledger 224), MaxLayer PassiveSkill01[4], LifeTime PassiveSkill01[3]',
  why: '"Entomon Eulogy" (PassiveSkill01): When receiving a killing blow, deals Wind DMG to all friendly units, with a high chance to slightly increase their DMG received.',
}

/** Per MonsterTemplateID: the interactions, each with its source and reading. */
export const INTERACTIONS = {
  // Borisin Warhead: Hoolay (MoC 1036 node 1): Moon Rage (framework ledger 74).
  2034010: [
    {
      kind: 'rage-state',
      trigger_attacks: P('SkillP01', 2),
      // By phase (the last for later phases): RageStatus (SkillP01[0]) in phase 1, RageStatusPhase2 (SkillP01[3]) after (HOOLAY_PHASE01_TAG).
      spd_pct: [{ if: HOOLAY_PHASE01_TAG, then: P('SkillP01', 3), else: P('SkillP01', 0) }, P('SkillP01', 3)],
      // Local fork 2026-12-13 (framework job recheck-fixes, MR3; recording 2026.12.10 01.38.28.12): RageStatus OnStack sets AIFlag 5
      // only for the tag MonsterType_W2_LycanKing_RLBoss (custom bool 1131341059) or HeiShengBei_PreAddBEModifier, else AIFlag 1, so
      // MoC Hoolay's phase-1 rage restarts his own loop (skill01 Fang, skill02, skill01, skill03: seen, Fang then Severed Iron);
      // RageStatusPhase2 OnStack sets AIFlag 5 always (skill04 Barrenness, skill02, skill01, skill02, skill01, skill03).
      pattern: [{ if: HOOLAY_PHASE01_TAG, then: hoolayRageWalk('MMonster_W2_LycanKing_00_RageStatusPhase2'), else: hoolayRageWalk('MMonster_W2_LycanKing_00_RageStatus') },
        hoolayRageWalk('MMonster_W2_LycanKing_00_RageStatusPhase2')],
      countdown_spd: { battleEventSpeed: 20009 },
      summon_timer_after_countdown: { afterCountdown: [LYCAN, 'BattleEventAbility_Monster_Lycan_Rage'] },
      summons_extra_actions: 1,
      counter: {
        start: P('SkillP02', 1), max: P('SkillP02', 0), per_enemy_attack: 1, per_own_attack: 1, per_ally_attack: 1, attack: 'skill05',
        at_zero: { toughness: P('SkillP02', 2), delay: P('SkillP02', 4), reset: P('SkillP02', 3) },
      },
      covers: ['moon-rage'],
      source: `${LYCAN}: MMonster_W2_Lycan_RageControllerV2 (added by Hoolay's PassiveSkillInitiate, MaxAttackCount = SkillP01[2]): OnListenAfterAttack of TeamDark ` +
        `while the level has no MMonster_W2_Lycan_RageStatus: Wolf_AttackCount +1; at Wolf_MaxAttackCount: 0, then (TurnInsertAbility at MonsterChangeState, ` +
        `right after that attack) the rank-4 Moon Rage unit if not STAT_CTRL / Break / DisableAction inserts ${LYCANKING} Skill07, else (no rank-3 unit) the level ` +
        `inserts BattleEventAbility_Monster_Lycan_RageStart on the attacker or a random Moon Rage unit; both: RageMarkV2 on every Moon Rage unit (no Break ` +
        `filter), CreateBattleEvent 20009, level RageStatus; Hoolay's RageListener OnModifierAdd RageMarkV2 (no Break check): SetActionDelay 0 ` +
        `(+ ModifyCurrentSkillDelayCost 0), MMonster_W2_LycanKing_00_RageStatus (SpeedAddedRatio SkillP01[0]; OnStack AIFlag 5 only with the tag MonsterType_W2_LycanKing_RLBoss or ` +
        `HeiShengBei_PreAddBEModifier, else AIFlag 1 = its own loop from the start), phase 2 (or the tag MonsterType_W2_LycanKing_Phase01) ` +
        `RageStatusPhase2 (SkillP01[3]; OnStack AIFlag 5 = the AI's 5-10 loop), BloodRage (Irate: OnStack SkillP02[1]; OnAfterAttack +1 and OnListenAfterAttack TeamDark +1, TeamLight -1 below the max; at ` +
        `WolfBoss_BloodRageMaxCount = SkillP02[0] TurnInsertAbility Skill05 at its aggro target if not STAT_CTRL / Break / DisableAction (AbortBehaviorFlags the same; else the count stays at the max and the next enemy attack asks again), which sets the count 0; from above 0 to 0: insert StanceDamage = ` +
        `ModifyActionDelay SkillP02[4], DamageStance SkillP02[2] forced, count SkillP02[3]); BattleEvent 20009 (Speed, not HardLevel scaled: battleEventSpd) BattleEventAbility_Monster_Lycan_Rage: OnAdd ` +
        `SetActionDelay 1 (first turn after a full gauge), then per rank-4 unit (Hoolay, LittleBoss) without custom bool 1131341059 (= the game's string hash of the tag ` +
        `MonsterType_W2_LycanKing_RLBoss; MoC Hoolay 2034010 has only MonsterType_W2_Lycan): Retarget LycanSummon (battle event 20008, ` +
        `BattleEventAbility_W2_LycanKing_00_Summon SetTargetUniqueName): SetDynamicValueByProperty P1_ActionDelay (#76339301) = the Caster's (the countdown's) ` +
        `ActionDelay, then SetActionDelay Value (not Normalized) = P1_ActionDelay + 0.1 (OpCodes AQAAAAIR): the Pack's next turn is SET to 0.1 AV after the ` +
        `countdown's first turn (framework ledger 128; before 2026-12-09 read as a 0.1 delay); OnPhase1 inserts RageFinish (RageMarkV2 and RageStatus removed); ` +
        `RageMarkV2 OnBeingBreak removes itself (its own part ends); Hoolay's RageListener OnListenCharacterCreate gives its wolftroopers RageStatusEnhance, whose rage ` +
        `modifier (MMonster_W2_Lycan_0x_RageStatusEnhance) adds OneMorePerTurn on OnStack, removes it on OnDestroy; PassiveSkill_Insert (phase change) ends it, Wolf_AttackCount 0`,
      why: 'Game text "Warhead Moon Rage": after a friendly unit attacks, Bloodlust; at a number of stacks it enters Moon Rage; a countdown in the Action Order ' +
        'dispels it. "Moonhowl Lupus": in Moon Rage, Irate +1 per friendly attack, +1 more for its own, -1 per attack of the player; at the threshold Lupine Chase ' +
        'Calls Bloody Gleam and Irate is removed; reduced to 0 by the player: its Toughness is reduced and Irate reset. Recording 2026.12.07 01.11.22.49 (ledger 74): ' +
        'it entered the Irate state after the 6th enemy attack of the wave and announced Lupine Chase.',
    },
    { kind: 'note', modelled: false, text: 'in Moon Rage the wolftroopers\' Massacre may inflict Bleed (MCommon_DOT_Tear) and Gnaw heals; Lupine Chase\'s Terror Grip / SP loss; Barrenness also delays and damages its own side', source: `${LYCAN}: Monster_W2_Lycan_00_Skill01_Phase02 (RageMarkV2: MCommon_DOT_Tear); ${LYCANKING} Skill05_Insert_Phase02 MCommon_FearPre, Skill04_Phase02 AllTeammate` },
  ],
  // Blood of the Fallen God: Yabuli (MoC 1036 node 2).
  5034010: [
    {
      kind: 'summon-timer',
      spd: { battleEventSpeed: 20041 },
      count: 2,
      acts_on_phase_change: true,
      covers: ['summon-timer:lysisgenesis'],
      source: `${FALLEN}: PassiveSkillInitiate CreateBattleEvent 20041 ("Lysisgenesis", BattleEventConfig BaseSpeed, HardLevel scaled); BattleEventAbility_Monster_W5_Fallen_00_Summon OnAdd SetActionDelay 0; _SummonMonster: 2 x SummonMonster (phase 1 and 2) while AllDarkTeam < 6; PassiveSkill_Insert SetActionDelay Monster_W5_Fallen_00_Summon_Self 0`,
      why: 'A battle event of its own acts at once and summons 2 Seed Germs per turn; it acts at once again on the phase change.',
    },
    {
      kind: 'summon-defeated',
      summons: 'all',
      hp_loss: P('PassiveSkill03', 3),
      source: `${WITCH}: Monster_W5_Witch_00_SpecialPassive OnBeforeDying -> LoseHPByRatio Monster_W5_Fallen_00_Self MaxHP x MDF_LoseHPRatio, ConsumeShield; MDF_LoseHPRatio = PassiveSkill03[3] (${FALLEN} _SummonMonster AddModifier)`,
      why: 'Game text: "When Frenzied Beast\'s Seed Germ is defeated, the HP of Blood of the Fallen God will decrease."',
    },
    ...[1, 2].map((phase) => {
      const k = phase === 1 ? 'PassiveSkill01' : 'PassiveSkill02'
      const idx = phase === 1
        ? { threshold: 1, floor: 6, shield: 2, reduction: 3, loss: 4, delay: undefined, spd: 9, base: 8, per: 7 }
        : { threshold: 0, floor: 6, shield: 1, reduction: 2, loss: 3, delay: 4, spd: 9, base: 8, per: 7 }
      return {
        kind: 'barrier',
        phase,
        threshold: P(k, idx.threshold),
        hp_floor: P(k, idx.floor),
        shield: P(k, idx.shield),
        reduction: P(k, idx.reduction),
        exempt: 'elation',
        covers: ['barrier:blood-brain'],
        break_hp_loss: P(k, idx.loss),
        break_delay: idx.delay === undefined ? 0 : P(k, idx.delay),
        timer: { spd: P(k, idx.spd), initial_gauge: { battleEventParam: [20062, 0] }, base: P(k, idx.base), per_charge: P(k, idx.per) },
        source: `${FALLEN}: ${phase === 1 ? 'Monster_W5_Fallen_00_Heal' : 'Monster_W5_Fallen_00_Phase2'} -> Monster_W5_Fallen_00_LockHP (MDF_LockHPValue = ${k}[${idx.threshold}]: OnHPChange at or below it inserts ${phase === 1 ? 'Skill05' : 'Skill07'} after the action; HardLockHP LockHP at ${k}[${idx.floor}]) -> Monster_W5_FallenPart_00_SpecialShield (SingleBlock = ${k}[${idx.shield}] x MaxHP; OnBeforeBeingHitAll not ElationDamage: Defender_AllDamageReduce ${k}[${idx.reduction}]; Monster_Common_WeakControl; OnDestroy LoseHPByRatio ${k}[${idx.loss}] x (1 - ChargeRatioSum) Floor 1${phase === 2 ? `, ModifyActionDelay ${k}[4]` : ''}); BattleEvent 20062 "Homeostatic Imbalance" (BaseSpeed + ${k}[9], first turn after ParamList[0] of a gauge; BrokenEffect removes ${k}[8] + ${k}[7] x (1 + an undecoded value, read as 0) x ChargeValue of the barrier, ChargeValue +1 per Seed Germ defeated)`,
        why: 'Game text "Blood-Brain Barrier": HP drops to a certain value -> barrier, Toughness cannot be reduced, DMG greatly reduced, Elation DMG far better at dispelling it; Homeostatic Imbalance deals DMG to it by Charge; when dispelled the unit takes a massive amount of DMG. Recording 21.56.14.24: the bar has a mark at 70%, the barrier came at 68% (phase 1) and 38% (phase 2, one action from 74%), and its end took phase 2 from 38% to 3% (35%).',
      }
    }),
    { kind: 'note', modelled: false, text: 'during the ceremony each attack on it advances every Seed Germ by PassiveSkill01[0] (8%); SPD +PassiveSkill02[5] while the second barrier stands (enemy turns only); the Seed Germs\' Corrosion / Phantom Illusion on allies', source: `${FALLEN}: Monster_W5_Fallen_00_Heal OnAfterBeingAttacked ModifyActionDelay -PassiveSkill01[0]; Skill07 SpeedUp` },
  ],
  // Ichor Memosprite: Judge of Oblivion (MoC 1036 node 3).
  // Ichor Memosprite: Winged Serpent (MoC 1036 node 3 wave 1), framework ledger 76: 13 Torque Counters in the J3 recording, no Vortex.
  4063010: [
    {
      kind: 'stack-counter',
      entered_by: { skillOf: 'Monster_W4_Serpent_00_Skill03_Phase02' },
      stacks: { addModifierField: [SERPENT00, 'MMonster_W4_Serpent_00_Charge', 'MaxLayer'] },
      counter: { skillOfInsert: [SERPENT00, 'MMonster_W4_Serpent_00_Charge', 'OnAfterBeingAttacked'] },
      release: { skillOf: 'Monster_W4_Serpent_00_Skill04_Phase02' },
      restarts_extra_actions: { callbackAdds: [SERPENT00, 'MMonster_W4_Serpent_00_Charge', 'OnDestroy', 'OneMorePerTurn'] },
      covers: ['counter:skill05-while-whirl', 'charge-cancel:whirl-stacks-5'],
      source: `${SERPENT00}: Skill03_Phase02 (Menacing Warning) adds MMonster_W4_Serpent_00_Charge with MaxLayer = LayerAddWhenStack = Skill03[0] ("Whirl"); Charge OnCreate removes OneMorePerTurn, OnDestroy adds it back (and sets AIFlag 4 from 3 / 1 from 6: past the Vortex step); OnAfterBeingAttacked by TeamLight, not STAT_CTRL / DisableAction / Break, MDF_Trigger 0 and the attacker without this Serpent's AvatarMark (ServantMark for a summon): mark the attacker, then TurnInsertAbility Skill05_Insert (Torque Counter, AoE Skill05[0], adds Charge with LayerAddWhenStack -1) while Layer > 1, else Skill05ToStb_Insert (the counter, then RemoveModifier Charge: the charge ends); OnListenTurnBegin clears MDF_Trigger and the marks; Skill05 sets MDF_Trigger 0 again, so the mark is what limits it (once per attacker per turn); OnBeingBreak RemoveSelfModifier (the charge ends); Skill04_Phase02 (Hemotort Vortex) removes Charge`,
      why: 'Talent "Corkscrew Charge": "After being hit by attacks from target units, if the Whirl stack is not 0, uses Torque Counter and loses 1 stack of Whirl. During any unit’s turn, each target unit can only trigger this effect once. When the Whirl stack reaches 0, the Charging state is dispelled." (quotes around Whirl / Torque Counter left out)',
    },
  ],
  4064010: [
    {
      kind: 'super-armor',
      dmg_reduction: P('PassiveSkillInitiate', 0),
      break_delay: P('PassiveSkillInitiate', 1),
      broken_dmg_taken: P('PassiveSkillInitiate', 2),
      break_self_damage: P('PassiveSkillInitiate', 3),
      covers: ['dmg-reduction-unbroken'],
      source: `${SERPENT01}: MMonster_W4_Serpent_01_Passive (MDF_AllDamageReduce / MDF_ActionDelay / MDF_AllDamageTypeTakenRatio / MDF_DamagePercentage = PassiveSkillInitiate[0..3]): _Sub StackProperty AllDamageReduce while not broken; OnBeingBreak ModifyActionDelay +MDF_ActionDelay, _Sub2 StackProperty AllDamageTypeTakenRatio and DamageByAttackProperty ByMaxHP x MDF_DamagePercentage on itself`,
      why: 'Game text "Expedite Verdict": reduces DMG received when not Weakness Broken; when broken its action is further delayed and it deals massive Imaginary DMG to itself; while broken it receives increased DMG.',
    },
    {
      kind: 'summon-defeated',
      summons: 'all',
      toughness: P('Skill02', 2),
      unless_broken: true,
      source: `${SERPENT01}: Skill02 adds MMonster_W4_Serpent_01_Summon_Deathrattle to its Pheasants; OnDeathrattle (summoner not Break) inserts Monster_W4_Serpent_01_SummonDeathrattle: DamageStance on itself Skill02[2] x the Pheasants defeated, TriggerCountDown; the phase change removes the modifier first`,
      why: 'Game text "Execution in Place": for every summon eliminated, reduces this unit\'s Toughness.',
    },
  ],
  // Guide of Withering and Decay (AS 3023 node 2), framework ledger rows 46-47. Its SkillP01 OnStart summons both Long Arms of Sorrow
  // (SummonID0 BeforeCaster, SummonID1 AfterCaster: MonsterConfig CustomValues), DefineHPSharedGroup MainTarget Caster SubTargets
  // CasterSummonedMinions, MCommon_Monster_AllDamageReduce = SkillP03[4], Monster_Common_WeakControl (Toughness Protection), BloodPool.
  4014036: [
    {
      kind: 'linked-summons',
      summons: { summonPlaces: [POLLUX_IF, 'Monster_W4_Pollux_00_IF_SkillP01'] },
      shared_hp: { hasTask: [POLLUX_IF, 'Monster_W4_Pollux_00_IF_SkillP01', 'DefineHPSharedGroup'] },
      covers: ['summon:the-long-arms-of-sorrow-401207604', 'summon:the-long-arms-of-sorrow-401207704'],
      source: `${POLLUX_IF}: Monster_W4_Pollux_00_IF_SkillP01 OnStart SummonMonster {SummonID0} BeforeCaster, SummonMonster {SummonID1} AfterCaster, DefineHPSharedGroup MainTarget=Caster SubTargets=CasterSummonedMinions; MMonster_W4_PolluxPart_00_IF_Status OnCreate LockHP (the Arms never die)`,
      why: 'Game text (SkillP05 "Brilliance-Devouring Abyss", the Arms\' "Death Blooms") and recording 2026.12.05 06.23.45.29: both Long Arms stand from the start and never die; hits on them take the Guide\'s HP (HP shared group).',
    },
    {
      kind: 'weakness-from-summons',
      own: { weakList: [POLLUX_IF, 'MMonster_W4_Pollux_00_IF_SkillP01_WeaknessControl', 'OnStack'] },
      lent: { SummonID0: [POLLUX_IF, 'MMonster_W4_Pollux_00_IF_SkillP01_Part01_Weakness'], SummonID1: [POLLUX_IF, 'MMonster_W4_Pollux_00_IF_SkillP01_Part02_Weakness'] },
      covers: ['weakness-from-summons'],
      source: `${POLLUX_IF}: MMonster_W4_Pollux_00_IF_SkillP01_WeaknessControl OnStack StackWeakness [] (no Weakness); OnListenBreak of the L / R Arm -> _Part01 / _Part02_Weakness (StackWeakness Attach) on the Guide and the other Arm; OnListenEndBreak removes it`,
      why: 'Game text SkillP05: "has no Weakness. When The Long Arms of Sorrow is in the Weakness Broken state, its initial Weakness will be added to all other enemy targets until it recovers from the Weakness Broken state."',
    },
    {
      kind: 'charge-state',
      dmg_reduction: P('SkillP03', 4),
      toughness_protection: { addsModifier: [POLLUX_IF, 'Monster_W4_Pollux_00_IF_SkillP01', 'Monster_Common_WeakControl'] },
      fill: P('SkillP02', 2),
      counter: P('SkillP03', 0),
      empty_hp_loss: P('SkillP03', 3),
      action_delay: P('Skill05', 2),
      enter_attack: 'skill05',
      counter_heal: P('SkillP03', 1),
      // Its turns in the state (local fork 2026-12-13), read from Config/ConfigAI/Monster_W4_Pollux_00_IF_AI.json and the ability file:
      // IF_Skill05_Phase02 sets AIFlag 3 in phase 2 (else 1) and in phase 2 removes OneMorePerTurn; _RemoveOneMore OnPhase2 (the end
      // of each of its turns) in phase 2 removes it when AIFlag is 3, else adds it back (OnBeingBreak too): no extra action in a Skill06
      // turn. The Phase2_Strengthen group: AIFlag 3 -> Skill06 (AIFlag 1), 1 -> Skill03 (2), 2 -> Skill02 (3); Phase1_Strengthen: 1 ->
      // Skill03 (2), 2 -> Skill02 (1). Both Strengthen groups' "UseSkill01" (holds OneMore): a Broken CasterSummonedMinion and
      // AIFlagSkill04 0 -> Skill04 (AIFlagSkill04 1), else Skill01 (AIFlagSkill04 0). _Strengthen adds _Strengthen_SpeedAdded
      // (SpeedAddedRatio = MDF_ShowValue1 = Skill05[0]); its OnPhase2 (each turn end) sets MDF_ShowValue1 += MDF_SpeedUpRatio (Skill05[0])
      // and adds it again. The Arms get _Link (sub-modifier _PolluxPart_00_IF_Shield: ExitBreakState, ResetStance) and use Skill02 while
      // holding _Shield (Monster_W4_PolluxPart_00 AI); _Strengthen_Break OnDestroy (the break's end) removes _Link.
      state_ai: {
        rotations: [
          { phase: 1, pattern: ['skill03', 'skill02'] },
          { phase: 2, pattern: ['skill06', 'skill03', 'skill02'], alone: ['skill06'] },
        ],
        restore_attack: 'skill04',
        summons_attack: 'skill02',
        spd: P('Skill05', 0),
        spd_per_turn: P('Skill05', 0),
      },
      covers: ['state:fragrance-of-death'],
      source: `${POLLUX_IF}: SkillP01 (AllDamageReduce SkillP03[4], WeakControl, BloodPool); MMonster_W4_Pollux_00_IF_Status OnListenHPChange (TeamLight, HP change < 0, not Strengthen / BreakMark / broken): _EnergyValue += HP lost / Max HP x SkillP02[2] (max 1) -> at 1, after the turn / skill: Skill05 (Fragrance of Death; SetActionDelay Skill05[2]); MMonster_W4_Pollux_00_IF_Strengthen OnCreate removes AllDamageReduce + WeakControl, _Strengthen_Shield = SkillP03[0] x MaxHP lowered by the DMG of every hit on the Guide or its summons; each attack on them heals AllLightTeam HealByTargetMaxHP (energy bar before the attack - after) x MDF_ShieldAttack_HealRatio (#1633951709 = SkillP03[1] via the Guide config's #748314410); at 0 or on a break: _Strengthen_BreakMark (DamageStance = current Toughness, TriggerCountDown, at the attack's end) + Stun_Insert LoseHPByRatio SkillP03[3]; Status OnBeingBreak while BloodPool removes both protections; _Strengthen_Break OnDestroy (break ends): BloodPool again (gauge from 0); PassiveSkill_Insert (phase change) adds AllDamageReduce + WeakControl again`,
      why: 'Game text SkillP02 "Inky Fog of a Near-Death Dream": decreases DMG received and Toughness Protection; allies losing HP fill "Desperate Bubble"; full: "Fragrance of Death" removes both; when it is dispelled the unit takes DMG and is Weakness Broken. Recording 06.23.45.29: gauge full ~97 AV, FoD to 320 AV, HP 51 -> 34% at once, Weakness Broken.',
    },
    {
      kind: 'retaliation',
      on: 'linked-summons',
      while: 'charging',
      damage: P('SkillP04', 0),
      // Atrophy DMG (ExtraEffectConfig 401403604 "Corrosive Retaliation": "minor Quantum Atrophy DMG"; 401403002: "a fixed amount of
      // DMG that cannot be offset by Shields"; _Reflex's DamageByAttackProperty ByBaseDamage + DamageBehavior 2): fixed (local fork
      // 2026-12-18, job as-n2-calib).
      fixed: true,
      source: `${POLLUX_IF}: MMonster_W4_PolluxPart_00_IF_Reflex (MDF_ReflexDamageValue = SkillP04[0]) on CasterSummonedMinions: OnAfterBeingAttacked DamageByAttackProperty DamageValue {MDF_ReflexDamageValue} ByBaseDamage on the attacker; added by PassiveSkill_Insert / SkillP01_Insert01 / _Strengthen_Break OnDestroy (charging), removed by Skill05 (Fragrance of Death)`,
      why: 'Game text SkillP04 "Flesh-Corroding Retaliation": the Long Arms of Sorrow gain "Corrosive Retaliation".',
    },
    {
      kind: 'negative-hp',
      turns: P('SkillP01', 0),
      dmg_down: P('SkillP01', 1),
      break_down: P('SkillP01', 2),
      fatal_attack: 'skill06',
      source: `${POLLUX_IF}: MMonster_W4_Pollux_00_IF_SkillP01_NegativeBlood_Controller (MDF_NegativeBlood_Target_DeathCountDown / _FatigueRatio / _StanceBreakDownRatio = SkillP01[0..2]) -> _NegativeBlood_Target on AllLightTeam: _LockHP EnableNegativeHP; _Display while NegativeHP != 0 (STAT_Fatigue): OnPhase1 countdown 0 -> DamageValue {NegativeHP} (fatal), else countdown -1; IF_Skill06_Phase02: for a target with _NegativeBlood_Target_Display, RemoveModifier _LockHP and DamageByAttackProperty Pursued DamageValue = its NegativeHP (fatal), the others 4 x 25% Skill06[0] Max HP`,
      why: 'Game text SkillP01 "Dying Struggle": all targets are "Overloadable"; targets in "Death Rattle" deal greatly reduced DMG and have greatly reduced Weakness Break Efficiency; after a certain number of turns in it they receive fatal damage. Recording 06.23.45.29 shows the "HP Overload" banner.',
    },
    { kind: 'note', modelled: false, text: 'not run: UltraReadyMark (a Fragrance of Death after its revival entered between the two actions of its own turn makes the second Skill01; the engine enters it after the turn), the extra action\'s place (the game: first in its turn; the engine: after its own action)', source: `${POLLUX_IF}: MMonster_W4_Pollux_00_IF_UltraReadyMark (OnListenTurnEnd RemoveSelfModifier)` },
  ],
  // The Long Arms of Sorrow (L: template 4012076, R: 4012077), summoned by the Guide. Their configs' DynamicValues name the values the
  // Guide's ability file reads from them (Config/ConfigCharacter/Monster/Monster_W4_PolluxPart_0{0,1}_Config_IF.json, fetched 2026-12-05):
  // #-451571518 = SkillP01[0], #175956013 = SkillP01[1], #-1443370927 = SkillEX01[0], #1832842276 = SkillEX01[1].
  ...Object.fromEntries([4012076, 4012077].map((t) => [t, [
    {
      kind: 'part-broken',
      toughness: P('SkillP01', 0),
      hp_loss: P('SkillP01', 1),
      state_heal: P('SkillP01', 2),
      state_heal_overloaded: P('SkillP01', 3),
      source: `${POLLUX_IF}: MMonster_W4_PolluxPart_00_IF_Reflex / _Link OnBeingBreak (not while MinionsSuperArmorBreak) -> TurnInsertAbility Monster_W4_PolluxPart_00_IF_SkillP01_Insert01 / 02_Phase02: WeakControl lifted, DamageStance on CasterSummoner #-451571518 (SkillP01[0]), LoseHPByRatio #175956013 (SkillP01[1]) Floor 1; _Link (added by Skill05_Phase02, Fragrance of Death) runs _Insert02_Phase02, which first heals AllLightTeam HealByTargetMaxHP #-1192650092 (SkillP01[3]) for an ally with _NegativeBlood_Target_Display (HP Overload), else #-696162367 (SkillP01[2]) (Monster_W4_PolluxPart_0${t === 4012076 ? 0 : 1}_Config_IF DynamicValues)`,
      why: 'Game text "Death Blooms": "When Breaking The Long Arms of Sorrow, reduces Guide of Withering and Decay\'s Toughness and HP."',
    },
    {
      kind: 'super-armor',
      dmg_reduction: P('SkillEX01', 0),
      break_delay: 0,
      broken_dmg_taken: P('SkillEX01', 1),
      break_self_damage: 0,
      follows_summoner: true,
      source: `${POLLUX_IF}: Monster_W4_PolluxPart_00_IF(_L)_PassiveSkill_Initiate MMonster_W4_PolluxPart_00_IF_MinionsSuperArmorController (MDF_MinionsSuperArmor_AllDamageReduce #-1443370927 = SkillEX01[0], _AllDamageTypeTakenRatio #1832842276 = SkillEX01[1]): MinionsSuperArmor StackProperty AllDamageReduce; OnListenBreak of the Guide (NegativeBlood_Controller): MinionsSuperArmorBreak (DamageStance current Toughness, AllDamageTypeTakenRatio) until the Guide's OnListenEndBreak (ExitBreakState)`,
      why: 'In-game boss trait (recording 06.23.45.29, 0:01): "Boss Mirage and its summons take 50% less DMG. After its Weakness is broken ... the DMG it receives increases by 100%."',
    },
  ]])),
  // The Long-Suffering Conductor (AS 3022/3023 node 1), framework ledger row 49. Its summons are its SummonIDList in order: the battle
  // event's _SummonID01.._04 (Blazeweaver CurrentRanger 1, Cinderborne 3, Azurewing 0, Dawnlance 2).
  5014024: [
    {
      kind: 'phase-summons',
      phases: [
        { phase: 1, summons: [{ key: { summon: 0 }, delay: P('PassiveSkill03', 2) }, { key: { summon: 1 }, delay: P('PassiveSkill03', 4) }] },
        {
          phase: 2,
          summons: [
            { key: { summon: 0 }, delay: P('PassiveSkill03', 2) }, { key: { summon: 1 }, delay: P('PassiveSkill03', 3) },
            { key: { summon: 2 }, delay: P('PassiveSkill03', 4) }, { key: { summon: 3 }, delay: P('PassiveSkill03', 5) },
          ],
        },
      ],
      replace: true,
      enter_state: true,
      covers: ['summon:daybreak-squadron-blazeweaver-5013052', 'summon:daybreak-squadron-cinderborne-5013072', 'summon:daybreak-squadron-azurewing-5013042', 'summon:daybreak-squadron-dawnlance-5013062'],
      source: `${PAM_IF}: Monster_W5_Pam_00_PassiveSkill02_Phase01_IF OnStart CreateBattleEvent 20057 (_SummonID01..04, PassiveSkill03_P3..P6_DelayRatio = PassiveSkill03[2..5]) + Modifier_BattleEventAbility_SummonMonster_IF (OnStack: TurnInsertAbility at once) -> BattleEventAbility_W5_Pam_SummonMonster_IF: SummonMonster _SummonID01 (DelayRatio P3) and _SummonID02 (P5) while AllDarkTeam < 4, then TurnInsertAbility Monster_W5_Ranger_00_Skill03_Insert_Phase01_IF on the CurrentRanger 1 member (Daybreak Will on the whole squad, ${RANGER_IF} Skill03_Insert_Phase03_IF); Monster_W5_Pam_PassiveSkill_PhaseChange_Insert_IF: ForceKill + SetDieImmediately of every W5_Ranger_IF, then CreateBattleEvent 20057 + Modifier_BattleEventAbility_SummonMonster_Phase02_IF -> BattleEventAbility_W5_Pam_SummonMonster_Phase02_IF: _SummonID01 (P3), _02 (P4), _03 (P5), _04 (P6), the same insert`,
      why: 'Talent "Scrubber\'s Mutiny": "At the start of each phase, the Venue Protocol Enforcer summons reinforcements"; trait "Peak Friendship": "When Daybreak Squadron is summoned, it immediately uses Daybreak Will to enter the Daybreak Forcefield state."',
    },
    {
      kind: 'immunity-from-summons',
      toughness_protection: true,
      covers: ['immunity:daybreak-forcefield'],
      source: `${RANGER_IF}: Skill03_Phase02_IF / Skill03_Insert_Phase03_IF add MMonster_W5_Ranger_00_Resistance_<Type>_IF_ForPam to the Pam_MainBoss (by CurrentRanger: 0 Quantum, 1 Fire, 2 Imaginary, 3 Physical): OnBeforeBeingHitAll of that Type ModifyDamageData ConstFinalDamage 0; OnStack (not broken) MMonster_W5_Ranger_00_Protect_Weakness_IF_ForPam (MuteBreak, StackWeakness Protected all Types; off while broken, back OnEndBreak); removed by the member's MMonster_W5_Ranger_00_Shield_IF OnDestroy, its DeathRattle, or its death (RemoveWhenCasterDead)`,
      why: 'Trait "Peak Friendship" / talent "Innovative Bleach": "While Daybreak Squadron is in the Daybreak Forcefield state, the Boss Mirage gains a Damage Immunity effect of the same Type as that Daybreak Squadron member, and gains the Weakness Protected effect."',
    },
    {
      kind: 'layered-reduction',
      entered_by: 'skill03',
      on_phase_change: { hasTask: [PAM_IF, 'Monster_W5_Pam_PassiveSkill_PhaseChange_Insert_IF', 'TriggerAbility'] },
      phases: [{ phase: 1, layers: P('Skill03', 1), per_layer: P('Skill03', 2) }, { phase: 2, layers: P('Skill03', 4), per_layer: P('Skill03', 5) }],
      dmg_dealt: P('Skill03', 0),
      empty_true_dmg: P('Skill03', 3),
      covers: ['state:steam-wash-lasting-antibac'],
      source: `${PAM_IF}: Monster_W5_Pam_00_Skill03_Phase02_IF (High-Temp Sterilization Mode): Modifier_Monster_W5_Pam_00_Rage (AllDamageTypeAddedRatio MDF_PropertyValue = Skill03[0]); ByCompareMonsterPhase 1: Modifier_Monster_W5_Pam_00_DefenceUp MaxLayer = LayerAddWhenStack = Skill03[1], MDF_PropertyValue Skill03[2]; else Skill03[4] / Skill03[5]; ${PAM}: Modifier_Monster_W5_Pam_00_DefenceUp OnStack StackProperty AllDamageReduce = MDF_Layer x MDF_PropertyValue, LayerAddWhenStack -1 (each re-add removes a layer); Monster_W5_Pam_00_summon_zangshui_monitor (${PAM_IF}) re-adds it on Modifier_Monster_W5_Pam_00_DefenceUp_Remove_02, which only the Alloy Pommy's Enhanced Basic ATK gives (Avatar_W5_PamPart_Skill02_Phase02_IF); _DefenceUp_Boom at 0 layers: DamageByAttackProperty TrueDamage ByMaxHP Skill03[3] on itself, Rage removed; Monster_W5_Pam_PassiveSkill_PhaseChange_Insert_IF: TriggerAbility Monster_W5_Pam_00_Skill03_Phase01_IF for every template but 5014021 (this one is 5014024)`,
      why: 'Game text Skill03 "High-Temp Sterilization Mode": "Enters the Steam Wash state, increasing DMG dealt by this unit, and gains a set number of Lasting Antibac stacks, reducing the DMG this unit receives. When all stacks of Lasting Antibac are removed, exits the Steam Wash state and receives massive DMG."; status "Lasting Antibac": "Each stack decreases DMG taken by #1%".',
    },
    {
      kind: 'ally-helper',
      name: 'Alloy Pommy',
      spd: { battleEventProperty: [20058, 'BaseSpeed'] },
      max_hp: { battleEventProperty: [20058, 'BaseHP'] },
      initial_gauge: P('PassiveSkill03', 4),
      element: 'quantum',
      threshold: { battleEventSkillParam: [2005803, 0] },
      per_punchline: 1,
      on_summon_defeated: { battleEventSkillParam: [2005802, 1] },
      basic: { hp_multiplier: { battleEventSkillParam: [2005801, 0] }, toughness: { battleEventSkillParam: [2005801, 2] }, punchline: { battleEventSkillParam: [2005801, 1] } },
      enhanced: { hp_multiplier: { battleEventSkillParam: [2005802, 2] }, true_dmg_max_hp: { battleEventSkillParam: [2005802, 0] }, toughness: { battleEventSkillParam: [2005802, 3] }, forced: true },
      covers: ['ally-summon:alloy-pommy'],
      source: `${PAM_IF}: BattleEventAbility_W5_Pam_SummonMonster_IF (and _Phase02_IF) CreateBattleEvent 20058 Team TeamLight when none exists (else it only moves), OnBattleEventCreate ModifyActionDelay InitModify PassiveSkill03_P5_DelayRatio (= PassiveSkill03[4]); ExcelOutput/BattleEventConfig 20058 (TeamNeutral DummyCharacter, BaseHP 90 / BaseSpeed 110, HardLevel scaled, ParamList [80]); BattleEventData 20058 -> Config/ConfigCharacter/Activity/Avatar/Avatar_AvatarChange_W5_PamPart_00_Config_IF.json (DynamicValues: Skill01[0..2], Skill11[0..3]); BattleEventSkillConfig 2005801 Housecleaning [4, 5, 30], 2005802 Dirt Water Slinging [0.015, 80, 3, 300], 2005803 Extremeflash Charge [80]; ${PAMPART_AV}: MAvatar_W5_PamPart_PassiveSkill OnElationPointChange (delta > 0) _CurrentEnergyBarLayer += delta; OnDynamicValueChange at >= Skill11[1] with MDF_InsertMark 1: TurnInsertAction (extra turn) with Skill11 mapped onto its Basic ATK; OnListenModifierOnStack MAvatar_W5_PamPart_ExtraAction_Mark: += Skill11[1] (${RANGER_IF} MMonster_W5_Ranger_00_DeathRattle_IF: killer TeamLight -> the mark on battle event 20058); Avatar_W5_PamPart_Skill01_Phase02: 5 hits ByMaxHP Skill01[0] (splits 0.2), Toughness Skill01[2], Punchline gain Skill01[1] (task JDOLDFECMPL EGFCFCBHJJP); Avatar_W5_PamPart_Skill02_Phase02_IF: splits 0.2 + 0.1 + 0.1 + 0.1 + 0.5 of True DMG Skill11[0] x the target's Max HP, Quantum ByMaxHP Skill11[2], DamageStance Skill11[3] (ForceStanceDamage + IgnoreMuteBreak on the Conductor: custom bool 1898157109), Modifier_Monster_W5_Pam_00_DefenceUp_Remove on the target, _CurrentEnergyBarLayer -= Skill11[1], MDF_InsertMark 1`,
      why: 'Battle event text 20058: "Each time allies gain 1 Punchline, accumulates 1 point of Charge. When the Charge reaches 80 points, immediately gains 1 extra turn and Enhanced Basic ATK. ... Enhanced Basic ATK consumes 80 points of Charge, dealing Quantum DMG to one designated enemy target and True DMG equal to a certain percentage of the target\'s Max HP, and removes 1 stack of the Lasting Antibac effect from the target."',
    },
  ],
  // Alloy Mechatron: King Pom-Pom (MoC 1037 "Echo of Darkness" node 3 boss, template 5014020; framework job reset-moc-1037, 2026-12-14):
  // the MoC original of the Conductor above, read from its own (non-IF) files. Its Venue Protocol Enforcer (battle event 20033) is the
  // summon timer summon-events.mjs decodes (2 enemy Alloy Pommies per turn, first turn after PassiveSkill01[1] of a gauge).
  5014020: [
    {
      kind: 'layered-reduction',
      entered_by: 'skill03',
      on_phase_change: { hasTask: [PAM, 'Monster_W5_Pam_PassiveSkill_PhaseChange_Insert', 'TriggerAbility'] },
      phases: [{ phase: 1, layers: P('Skill03', 1), per_layer: P('Skill03', 2) }, { phase: 2, layers: P('Skill03', 4), per_layer: P('Skill03', 5) }],
      dmg_dealt: P('Skill03', 0),
      empty_true_dmg: P('Skill03', 3),
      covers: ['state:steam-wash-lasting-antibac'],
      source: `${PAM}: Monster_W5_Pam_00_Skill03_Phase02 (High-Temp Sterilization Mode): Modifier_Monster_W5_Pam_00_Rage (DMG dealt Skill03[0]); ByCompareMonsterPhase 1: Modifier_Monster_W5_Pam_00_DefenceUp (Skill03[1] layers x Skill03[2]), else Skill03[4] x Skill03[5]; Modifier_Monster_W5_Pam_00_DefenceUp (AllDamageReduce = layers x value; each re-add removes a layer), re-added by Monster_W5_Pam_00_summon_zangshui_monitor (PassiveSkill01_Phase01) only on the ally Alloy Pommy's Enhanced Basic ATK; _DefenceUp_Boom at 0 layers: TrueDamage ByMaxHP Skill03[3] on itself; Monster_W5_Pam_PassiveSkill_PhaseChange_Insert: TriggerAbility Monster_W5_Pam_00_Skill03_Phase01 for every template but 5014021 (this one is 5014020)`,
      why: 'Game text Skill03 "High-Temp Sterilization Mode": "Enters the Steam Wash state, increasing DMG dealt by this unit, and gains a set number of Lasting Antibac stacks, reduces the DMG this unit receives. When all stacks of Lasting Antibac are removed, exits the Steam Wash state and receives massive DMG."',
    },
    {
      kind: 'ally-helper',
      name: 'Alloy Pommy',
      spd: { battleEventProperty: [20032, 'BaseSpeed'] },
      max_hp: { battleEventProperty: [20032, 'BaseHP'] },
      // Created by the Enforcer's summoning ability at its first turn (MDF_BEAlive 0), no InitModify: a full gauge from then.
      with_timer: true,
      initial_gauge: 1,
      element: 'quantum',
      threshold: { battleEventSkillParam: [2003203, 0] },
      per_punchline: 1,
      // MAvatar_W5_PamPart_ExtraAction_Mark is given only by the AS Daybreak Squadron's death rattle (Monster_W5_Ranger_00_Ability_IF); this
      // stage has none.
      on_summon_defeated: 0,
      basic: { hp_multiplier: { battleEventSkillParam: [2003201, 0] }, toughness: { battleEventSkillParam: [2003201, 2] }, punchline: { battleEventSkillParam: [2003201, 1] } },
      enhanced: { hp_multiplier: { battleEventSkillParam: [2003202, 2] }, true_dmg_max_hp: { battleEventSkillParam: [2003202, 0] }, toughness: { battleEventSkillParam: [2003202, 3] }, forced: false },
      covers: ['ally-summon:alloy-pommy'],
      source: `${PAM}: BattleEventAbility_W5_Pam_SummonMonster (the Enforcer 20033's turn insert): while MDF_BEAlive is 0, CreateBattleEvent 20032 Team TeamLight (no InitModify; the Caster lacks custom bool #1557799697, so no PassiveSkill01_P6_SpeedRatio) and MDF_BEAlive 1; later turns only move it; ExcelOutput/BattleEventConfig 20032 (TeamNeutral DummyCharacter, BaseHP 90 / BaseSpeed 110, HardLevel scaled, ParamList [20]); BattleEventSkillConfig 2003201 Housecleaning [4, 5, 30], 2003202 Dirt Water Slinging [0.015, 20, 3, 60], 2003203 [20]; ${PAMPART_AV}: Avatar_W5_PamPart_Skill02_Phase02 (the MoC Enhanced Basic ATK) deals its damage by DamageByAttackProperty with no forced DamageStance (only the _IF version has ForceStanceDamage), so its Toughness needs a Quantum Weakness (King Pom-Pom has none)`,
      why: 'Talent "Scrubber\'s Mutiny": "Each time allies gain 1 Punchline, the ally Alloy Pommy accumulates 1 Charge. Upon reaching 20 Charge, it can use an Enhanced Basic ATK to remove 1 stack of Lasting Antibac from Alloy Mechatron: King Pom-Pom. A maximum of 1 ally Alloy Pommy can exist, and it cannot be targeted by either side."',
    },
  ],
  // The Giver, Master of Legions, Lance of Fury (MoC 1037 node 2, wave 2), framework job reset-moc-1037 "Build Node 2 first" (decode:
  // .work/runs-out/reset-moc-1037/decode-giver.md). Its summons: #0 the Savage God (4014012), #1 Conquer or Be Conquered (4012060).
  4014020: [
    {
      kind: 'untargetable',
      covers: [],
      source: `${HEARSE}: Monster_W4_Hearse_00_Passive01 AddModifier MMonster_Fuyan_00_Unselectable (AttachEntityUnselectable, ImmuneDebuff; nothing removes it), Monster_W4_Hearse_00_LeaveTeam RemoveEntityFromTeamFormation (no slot); no StanceBase (no Toughness)`,
      why: 'The Giver stands behind the Savage God for the whole fight: it cannot be targeted, takes no slot in the line and is not one of the enemies standing; its HP falls only through the Savage God (their shared HP) and Conquer or Be Conquered.',
    },
    {
      kind: 'linked-summons',
      summons: { summonPlaces: [HEARSE, 'Monster_W4_Hearse_00_Passive01'] },
      shared_hp: { hasTask: [HEARSE, 'Monster_W4_Hearse_00_Passive01', 'DefineHPSharedGroup'] },
      follows_phase: { hasTask: [HEARSE, 'Monster_W4_Hearse_00_PassiveSkill_Insert', 'SetupActionDelayLink'] },
      covers: ['summon:savage-god-mad-king-incarnation-of-strife-4014012'],
      source: `${HEARSE}: Monster_W4_Hearse_00_Passive01 OnAdd SummonMonster {SummonID0} AfterCaster (template != 4014022), OnListenCharacterCreate DefineHPSharedGroup MainTarget=Caster SubTargets=the Savage God; Monster_W4_Nikadory_00_Passive01 LockHPNikadory (it cannot die alone in phase 1); Monster_W4_Hearse_00_PhaseController OnLimboWaitHeal -> Monster_W4_Hearse_00_PassiveSkill_Insert: for the Savage God ExitBreak, ResetStance, SetHP ratio 1, SetMonsterPhase Inc, AIFlag 1, SetActionDelay 0, Monster_W4_Nikadory_00_AddShield (War Armor full), LockHPNikadory removed`,
      why: 'Game text: the Savage God is summoned with The Giver and they share one HP; when The Giver changes phase the Savage God changes phase with it (HP, Toughness and War Armor full, it acts at once).',
    },
    {
      kind: 'turn-link',
      leader: { summon: 0 },
      // MDF_TurnCount toggles 0 -> 1 -> 0 at each Savage God turn (OnListenTurnPhase2Begin): every 2nd turn in phase 1; nothing switches
      // the action state off before its first turn (read: after the first Savage God turn, I/U). Phase 2: Monster_W4_Hearse_00_Action
      // re-enables it after each Skill03 turn, so it acts after every Savage God turn.
      phases: [{ phase: 1, every: 2, first: 1 }, { phase: 2, every: 1, first: 1 }],
      covers: [],
      source: `${HEARSE}: Monster_W4_Hearse_00_SetSpeed (BaseSpeed += 0 x SG Speed - BaseSpeed: 0); Monster_W4_Hearse_00_Passive01 SetupActionDelayLink LinkOwner=the Savage God Follower=Caster OrderInLink 1; its named action state W4_Hearse_00 switched off OnPhase2 and on in OnListenTurnPhase2Begin of every 2nd Savage God turn (MDF_TurnCount), and by Monster_W4_Hearse_00_Action after a phase-2 turn with AIFlag 1`,
      why: 'The Giver has no SPD of its own: it acts right after the Savage God, after every 2nd Savage God turn in phase 1 (the first after its first turn: inferred, IN-GAME CHECK G37-2) and after every Savage God turn in phase 2.',
    },
    {
      kind: 'paired-summons',
      skill: 'skill01',
      // (`summon_key`, not `summon`: a top-level `summon` field reads as the summon resolver.)
      summon_key: { summon: 1 },
      delay: 0,
      // Skill01_Phase02 adds Monster_W4_HearsePart_00_Phase2HP (HPAddedRatio = Skill01[4] - 1 of the Conquer) in its phase 2.
      hp_ratio_by_phase: [{ phase: 2, ratio: { summonParam: [1, 'Skill01', 4] } }],
      pair_dmg_taken: { summonParam: [1, 'Skill01', 0] },
      mark: { skill: 'skill02', dmg_taken: P('Skill02', 0), until: 'skill03' },
      // Conquered (Monster_W4_HearsePart_00_BlackBlood, StackProperty DirtyHPRatio): Skill01[0] on every character at the summon; each hit on the
      // paired Conquer (OnAfterBeingHitAll) resets it to SoulHPRatio (= Skill01[0]) x the Conquer's HP ratio, not re-added at 0 HP; Skill03
      // removes it with Fear (decode-giver.md section 4).
      unrestorable: P('Skill01', 0),
      covers: ['summon:conquer-or-be-conquered-4012060'],
      source: `${HEARSE}: Monster_W4_Hearse_00_Skill01_Phase02: earlier Conquers MDF_KillByHearse 1 + ForceKill; ByCompareCharacterNumber AllLightTeam.RemoveServant 4/3/2/1 -> that many SummonMonster {SummonID1} DelayRatio 0; Monster_W4_HearsePart_00_Passive OnCreate pairs each with the leftmost character without Monster_W4_Hearse_00_AlreadyAdd (LeftToRightLightTeamTarget.RemoveServant), whose Monster_W4_HearsePart_00_Soul gives Defender_AllDamageTypeTakenRatio + Skill01[0] for that character and its servant; Skill02_Phase02 Monster_W4_Hearse_00_Sign (AllDamageTypeTakenRatio Skill02[0]) on AllLightTeam.RemoveServant, removed by its Conquer's kill (KillByHearse 0) and by Skill03; Skill03's MCommon_Confine on alias Monster_W4_Hearse_00_Skill03_Target (Sign holders)`,
      why: 'Game text: "Conquer or Be Conquered" is summoned for each character and takes more DMG from its paired character and their memosprite; Strife-Granted Fear increases a character\'s DMG taken until their Conquer is defeated; Fury Falls, and All Bows to Strife Imprisons the characters still in Fear.',
    },
    {
      kind: 'summon-defeated',
      summons: [{ summon: 1 }],
      // Phase 1 reads Skill01[2], phase 2 Skill01[3] of the Conquer: both 0.135 on this stage (one value used).
      hp_loss: { summonParam: [1, 'Skill01', 2] },
      covers: [],
      source: 'Config/ConfigAbility/Monster/Monster_W4_HearsePart_00_Ability.json: Monster_W4_HearsePart_00_Passive OnBeforeDying, MDF_KillByHearse 0 (a kill by the players): LoseHPByRatio RatioType MaxHP on Monster_W4_Hearse_00_Self, Ratio Skill01[2] (phase 1) / Skill01[3] (phase 2) of the Conquer',
      why: 'Game text: when the players defeat Conquer or Be Conquered, The Giver loses HP. Read: the HP loss can take the shared pool to 0 and start its phase change (IN-GAME CHECK G37-4).',
    },
    {
      kind: 'absorb-summons',
      skill: 'skill04',
      summons: [{ summon: 1 }],
      attack: 'skill03',
      max_hp_by_count: { absorbTable: { base: P('Skill03', 0), per: P('Skill03', 3), full: P('Skill03', 4), size: 4 } },
      recover_linked: true,
      covers: [],
      source: `${HEARSE}: Monster_W4_Hearse_00_Skill04_Phase02: every Conquer (CasterSummonedMinions) KillByHearse 1, Skill04Count += 1, SetDieImmediately; the Savage God: dispel STAT_CTRL, if broken ExitBreakState + ResetStance, Monster_W4_Nikadory_00_EnduranceLockWeakness (Weakness Protected on all Types) until Skill03; Skill03_Phase02: Skill03Damage = Skill03[0] - Skill03[3] x (4 - Skill03Count) (+ Skill03[4] when Skill03Count = 4, not Mainline), DamageValue = target MaxHP x Skill03Damage on AllLightTeam.RemoveServant, Skill03_Prepare Defender DEF delta -DEF`,
      why: 'Game text: The Fallen Feeds My Might absorbs every Conquer or Be Conquered; Fury Falls, and All Bows to Strife deals more DMG the more were absorbed; the Savage God recovers from Weakness Break and cannot have its Toughness reduced until then.',
    },
    {
      kind: 'clear-summons',
      on_skills: [],
      on_break: false,
      on_phase_change: true,
      summons: [{ summon: 1 }],
      covers: [],
      source: `${HEARSE}: Monster_W4_Hearse_00_PhaseController OnLimboWaitHeal: every Conquer MDF_KillByHearse 1 + ForceKill (no HP loss), before the phase-change insert`,
      why: 'The Giver\'s phase change sends the Conquers away without the HP loss.',
    },
  ],
  // Furiae Praetor (MoC 1037 node 2, wave 1): Drowned in the Crimson Sea absorbs its Furiae Warriors (its summon #0).
  4013010: [
    {
      kind: 'absorb-summons',
      skill: 'skill04',
      summons: [{ summon: 0 }],
      max: 2,
      per_absorbed: P('Skill04', 2),
      covers: [],
      source: 'Config/ConfigAbility/Monster/Monster_W4_Claymore_00_Ability.json: Monster_W4_Claymore_00_Skill04_Phase02 MaxSummonCount 2 (4 only for template 4013013), RetargetList CasterSummonedMinions ByRandom MaxNumber 2 -> SummonCount, ForceKill; DamagePercentage (Skill04[0] + Skill04[2] x SummonCount) / TargetCount',
      why: 'Game text: Drowned in the Crimson Sea absorbs "Furiae Warrior"; the more absorbed, the higher the DMG dealt.',
    },
    {
      kind: 'break-rotation',
      when: 'charging',
      charge: 'skill03',
      release: 'skill04',
      then: [],
      resume_at: 0,
      restart_one_more: true,
      covers: [],
      source: 'Config/ConfigAbility/Monster/Monster_W4_Claymore_00_Ability.json: MModifier_Monster_W4_Claymore_00_Skill03_Aim (added by Skill03, removed by Skill04) OnBeingBreak: SetDynamicValue AIFlag 1, AddModifier OneMorePerTurn, RemoveSelfModifier',
      why: 'A Weakness Break while it charges (Skill03) cancels Drowned in the Crimson Sea (Skill04): its turns start over (AIFlag 1) and it acts twice a turn again.',
    },
  ],
  // Dark Sun Gryphon (MoC 1037 node 1, wave 1): every Weakness Break starts its turns over.
  4033030: [
    {
      kind: 'break-rotation',
      when: 'always',
      then: [],
      resume_at: 0,
      restart_one_more: true,
      covers: [],
      source: 'Config/ConfigAbility/Monster/Monster_W4_Griffin_01_Ability.json: MMonster_W4_Griffin_01_AI OnBeingBreak DefineDynamicValue AIFlag 1 (OneMorePerTurn refreshed when held); MMonster_W4_Griffin_01_Skill03_Enhance (the charge, from Skill03) OnBeingBreak AIFlag <= 2 ? 1 : 3, AddModifier OneMorePerTurn, RemoveSelfModifier: AIFlag ends at 1 in either order',
      why: 'A Weakness Break starts its turns over (AIFlag 1): a charged Carol of Heat Death (Skill04) is cancelled and it acts twice a turn again.',
    },
    {
      kind: 'owner-attack-insert',
      // (stage field summon_key: a field named `summon` would read as a summon reference to the resolver)
      summon_key: { summon: 0 },
      after: ['skill01', 'skill04'],
      attack: 'skill01',
      recover: true,
      // Generator only (build-stages.mjs): ShadowControl OnStack AttackDelta / HPDelta on the Archer itself, x Skill02[1] / Skill02[0].
      summon_hp_ratio: P('Skill02', 0),
      summon_atk_ratio: P('Skill02', 1),
      covers: ['summons-attack-after-owner'],
      source: 'Config/ConfigAbility/Monster/Monster_W4_Griffin_01_Ability.json: MMonster_W4_Griffin_01_Skill02_ShadowControl (on CasterSummonedMinions after Icon of Evernight; MuteSpeed, LockActionDelayChange, SetEntityActionState Shadow; OnStack AttackDelta Attack x (Skill02[1] - 1), HPDelta MaxHP x (Skill02[0] - 1)) OnListenAfterAttack (attacker = its summoner): ByIsTargetAbleToAction ? TurnInsertAbility Monster_W4_Shooter_01_Skill01_Phase01_Insert (MonsterInsertAttackOthers, AbortBehaviorFlags DisableAction / STAT_CTRL / Break) : Monster_W4_Shooter_01_Skill01_Abort (DispelStatus STAT_CTRL, ExitBreakState); Config/ConfigAbility/Monster/Monster_W4_Shooter_01_Ability.json: Skill01_Phase02_Insert ModifySPNew AllEnemy 10, one Physical hit Skill01[0]; decode: .work/runs-out/moc1037-gaps/decode-n1.md section 1a',
      why: 'Game text (Icon of Evernight / Archers of the Dark Sun): "will not actively take action. After this unit attacks, all summoned Archers of the Dark Sun will perform one attack."',
    },
    {
      kind: 'ally-corrosion',
      apply: ['skill01'],
      transfer: P('Skill01', 1),
      heal: P('Skill01', 2),
      dmg_bonus: P('Skill01', 4),
      detonate: { attack: 'skill04', ratio: P('Skill04', 1) },
      covers: ['corrosion-hp-conversion'],
      source: 'Config/ConfigAbility/Monster/Monster_W4_Griffin_01_Ability.json: Skill01_Phase02 AddModifier MMonster_AML_Minion02_01_RallyHP_Controller_V2 on GriffinTarget_0n.WithServant before the hit (MDF_RallyTransferRatio Skill01[1], MDF_Rally_HealPercentage Skill01[2], MDF_Rally_Strongth_AllDamageTypeAddedRatio Skill01[4]); Skill04_Phase02 per target DamageValue = max(0, line - HP) x MaxHP x Skill04[1] on the first hit, then RemoveModifier Controller_V2 / RallyHP_V2 on AllLightTeam; Config/ConfigAbility/Monster/Monster_AML_Minion02_01_Ability.json: MMonster_AML_Minion02_01_RallyHP_Controller_V2 OnBefore/AfterBeingHitAll (line RallyHP: (1 - T) x after + T x before; with Corrosion: old line - (1 - T) x (before - after)), RallyHP_V2 OnAfterHit HealCount +1 per distinct enemy (HealMark), OnAfterAttack HealHP HealCount x MDF_Rally_HealPercentage x (line - HP), OnHPChange at the line -> RallyHP_V2_Strongth (Attacker_AllDamageTypeAddedRatio for the next attack); decode: .work/runs-out/moc1037-gaps/decode-n1.md section 1b',
      why: 'Game text: Corrosion "converts part of the HP lost into recoverable HP; attacking restores it"; Carol of Heat Death "deals additional DMG equal to the HP under Corrosion and removes it".',
    },
  ],
  // Archer of the Dark Sun (template 4032050; the Gryphon's summon): Fated End, its insert's Corrosion.
  4032050: [
    {
      kind: 'ally-corrosion',
      apply: ['skill01'],
      transfer: P('SkillP01', 0),
      heal: P('SkillP01', 1),
      dmg_bonus: P('SkillP01', 3),
      covers: ['passive-not-decoded:Fated End (SkillP01)'],
      source: 'Config/ConfigAbility/Monster/Monster_W4_Shooter_01_Ability.json: Monster_W4_Shooter_01_Skill01_Phase02_Insert AddModifier MMonster_AML_Minion02_01_RallyHP_Controller_V2 on AllEnemy before its hit with SkillP01 [0.5, 0.2, 0, 0.5] (hashes -147244550 / 1794976316 / -2028083939 / -1089063255 = SkillP01[0..3]); Config/ConfigAbility/Monster/Monster_AML_Minion02_01_Ability.json: MMonster_AML_Minion02_01_RallyHP_Controller_V2 OnBefore/AfterBeingHitAll (line RallyHP: (1 - T) x after + T x before; with Corrosion: old line - (1 - T) x (before - after)), RallyHP_V2 OnAfterHit HealCount +1 per distinct enemy (HealMark), OnAfterAttack HealHP HealCount x MDF_Rally_HealPercentage x (line - HP), OnHPChange at the line -> RallyHP_V2_Strongth (Attacker_AllDamageTypeAddedRatio for the next attack); decode: .work/runs-out/moc1037-gaps/decode-n1.md section 1b',
      why: 'Talent "Fated End": its attacks inflict Corrosion.',
    },
  ],
  // Harbinger of Death: Swarm Nightmare (MoC 1037 node 1, wave 2): Gene Duplication (local fork 2026-12-14, framework job moc1037-gaps;
  // decode: .work/runs-out/moc1037-gaps/decode-n1.md section 2). Its Skill04 summons behind a ByAnd [phase 1 AND (template 3024031 /
  // 3024032 / custom bool #1563013071)] whose Failed branch holds the last two: false for 3024030 (neither template, no such bool), so
  // 4 Stings at PassiveSkill03[2] + k x PassiveSkill03[3] (read by hand: summons.mjs does not evaluate the ByAnd).
  // Present Inebriated in Revelry (template 3003050; MoC 1037 node 3, wave 1): the Carousals and their detonation, read by hand
  // (decode-n3.md section 2a).
  3003050: [
    {
      kind: 'ally-dots',
      dots: [
        { key: 'carousal-of-wantonness', multiplier: P('Skill01', 2), layers: 1, max_layers: P('Skill01', 3), turns: P('Skill01', 1) },
        { key: 'carousal-of-revelry', multiplier: P('Skill01', 2), layers: 1, max_layers: P('Skill01', 4), turns: P('Skill01', 1) },
      ],
      attacks: [
        { attack: 'skill01', target: 'single', pick: 'one-of' },
        { attack: 'skill02', target: 'all', pick: 'one-of' },
        { attack: 'skill04', target: 'all', pick: 'each' },
      ],
      chance: P('Skill01', 0),
      effect_hit_rate: { effectHitLevel: true },
      detonate: { attack: 'skill05', ratio: P('Skill05', 0), dispel: true },
      covers: ['dot:carousal', 'dot-detonate'],
      source: 'Config/ConfigAbility/Monster/Monster_W3_Figure_01_Ability.json: Skill01_Phase02 AddModifier on the skill target with RandomConfig 50 / 50 ' +
        'MMonster_W3_Figure_01_Poison (Carousal of Wantonness, Wind) or MMonster_W3_Figure_01_Electric (Carousal of Revelry, Lightning), Skill02_Phase02 the same ' +
        'per ally of AllLightTeam, Skill04_Phase02 both on every ally (two AddModifiers, no RandomConfig); Chance Skill0n[0] = 1, LifeTime [1] = 2, DMG% [2] = 1.2 ' +
        '(the same in Skill01 / 02 / 04), MaxLayer Skill01[3] / [4] = 3, Stacking ReplaceByCaster, LayerAddWhenStack 1, StatusType Debuff (the HardLevelGroup ' +
        'StatusProbability 0.36 as Effect Hit Rate); the tick OnPhase1: DamagePercentage x PoisonLayer of the snapshot ATK (UseSnapshotEntity), no damage of the ' +
        'skills themselves; Skill05_Phase02: TriggerModifierCustomEvent DOT_TriggerRatio = Skill05[0] on every ally with STAT_DOT (each Carousal deals ' +
        'DOT_TriggerRatio x DMG% x layers), then RemoveModifierByBehaviorFlag STAT_DOT on all allies; Skill05 has no DamageByAttackProperty',
      why: 'Game text: Carousal of Wantonness / Revelry (stackable DoTs); "Wash Away All Sins For You": every DoT deals its damage once at once and is dispelled.',
    },
    {
      kind: 'break-rotation',
      when: 'always',
      then: ['skill02', 'skill01'],
      resume_at: 0,
      source: 'Config/ConfigAbility/Monster/Monster_W3_Figure_01_Ability.json: Monster_W3_Figure_01_Passive OnBeingBreak removes the DotMarks and the ' +
        'DotMarkListener and sets AIFlag 7; Monster_W3_Figure_01_AI_Solo: AIFlag 7 Skill02 -> 6 Skill01 -> 1 (Skill02, its pattern start)',
      why: 'A Weakness Break skips a pending "Wash Away All Sins For You": Skill02, Skill01, then its turns from the start.',
    },
  ],
  // God-Devourer Offspring (template 5023020; MoC 1037 node 2, wave 1): Devour, read by hand (decode-n2-other.md section 3, decode-n3.md
  // section 3).
  5023020: [
    {
      kind: 'devour',
      skill: 'skill02',
      instead: 'skill04',
      atk_loss: { ratio: P('Skill02', 1), max: P('Skill02', 2) },
      unrestorable: P('Skill02', 0),
      count: P('Skill02', 3),
      self_atk: P('Skill02', 4),
      reward: { ratio: P('Skill03', 0), turns: P('Skill03', 1) },
      covers: ['passive-not-decoded:Sacred Regurgitation (PassiveSkill01)'],
      source: 'Config/ConfigAbility/Monster/Monster_W5_Eater_00_Ability.json: Skill02_Phase02 on one character (EnemySelect AllowEnemyServant Forbidden; AI ' +
        'SelectAISkillTarget AIModifierNameSelector(MMonster_W5_Eater_00_Skill02_Ate, Inverse), no SortConfig): MMonster_W5_Eater_00_Skill02_Ate OnStack ' +
        'MDF_LoseAttack = min(BaseAttack x Skill02[1], Skill02[2]); _Skill02_LoseAttack AttackAddedRatio = -LoseAttack / BaseAttack; _Skill02_BlackBlood ' +
        'DirtyHPRatio Skill02[0]; MMonster_W5_Eater_00_Skill02_Eater on itself: AttackAddedRatio Skill02[4], CurrentCount Skill02[3]; OnAfterBeingAttacked ' +
        '(TeamLight): count -1, DirtyHPRatio and ATK loss x count / Skill02[3], HealByTargetMaxHP Skill02[0] / Skill02[3]; count 0: TurnInsertAbility ' +
        'Skill03_Phase01 on the 6th attacker (aborted by Break); OnBeingBreak and OnDeathrattle (killer on AllLightTeam: ByTargetListIntersects): ' +
        'Skill03_Phase03; Skill03: AttackConvert = LoseAttack x Skill03[0] for Skill03[1] turns (Stacking Multiple); OnDestroy heals the share left; ' +
        'Monster_W5_Eater_00_AI AIFlag 2: holding Eater -> Skill04, else Skill02; PassiveSkill01 (Sacred Regurgitation) has no params of its own: ' +
        'its text is the Eater modifier above',
      why: 'Game text: Feast of the Living Offering devours a character (ATK down, Max Restorable HP down) and raises its own ATK; Sacred Regurgitation: each attack on it gives back part of both and heals; Rite of Expiation: whoever ends it gains ATK.',
    },
  ],
  // Rocking Rebel (template 5013010; MoC 1037 node 1, wave 1): its Aha Instant reactions, read by hand (decode-n1.md section 3).
  5013010: [
    {
      kind: 'aha-reaction',
      // AIFlag 2 = Sweep the Right, its pattern's step 3 ([skill01, skill03, skill04, skill02, skill05]).
      charge: { attack: 'skill03', release: 'skill04', punchline: P('Skill03', 1), dmg_taken: P('Skill03', 2), turns: P('Skill03', 3), then: [], resume_at: 3, restart_one_more: true },
      hype: {
        attack: 'skill05', spd_pct: P('Skill05', 0), spd_turns: P('Skill05', 4),
        frenzied: { hp_ratio: P('Skill05', 5), element: 'imaginary', toughness: P('Skill05', 6), punchline: P('Skill05', 7) },
      },
      covers: ['charge-cancel:aha-instant', 'buff-allies:spd', 'passive-not-decoded:Music Madness (PassiveSkill01)'],
      source: 'Config/ConfigAbility/Monster/Monster_W4_Claymore_02_Ability.json: Skill03_Phase02 adds Skill03_Eff / Skill03_Aim; Aim OnListenElationTimeStart: ' +
        'MDF_Trigger 1, TurnInsertAbility Skill042_Phase01 (MonsterBuffSelf; aborted by Break / DisableAction / STAT_CTRL); Skill042_Phase02 removes Eff and Aim, ' +
        'Punchline +Skill03[1] (the Punchline-gain task), Skill03_AllDamageTypeTaken AllDamageTypeTakenRatio Skill03[2] LifeTime Skill03[3] (Replace); Aim ' +
        'OnBeingBreak removes the charge (the bonus only with MDF_Trigger 1); Aim OnDestroy: AIFlag 2, OneMorePerTurn back. Skill05_Phase02 (no Frenzied ' +
        'Rendition): Skill05_Speed on AllTeammate SpeedAddedRatio Skill05[0] LifeTime Skill05[4]; Skill052_Phase02 (Frenzied Rendition): DamageByAttackProperty ' +
        'AllTeammate Imaginary ByMaxHP Skill05[5], StanceValue Skill05[6], then Skill05_Status (Revelry), Punchline +Skill05[7], the Rendition removed. ' +
        'PassiveSkill01 (Music Madness): MModifier_Monster_W4_Claymore_02_Status OnListenElationTimeStart adds the Rendition (no LifeTime)',
      why: 'Game text: an Aha Instant cancels Performance Rehearsal (Punchline, it takes more DMG; Time to Rock! is skipped); Get Hyped! speeds up the other enemies, or in Frenzied Rendition (Music Madness) damages them and gives Punchline.',
    },
    {
      kind: 'note',
      modelled: false,
      text: 'not run: Revelry (Get Hyped! in Frenzied Rendition: Skill05_Status on up to Skill05[2] = 2 random other enemies of rank 3 or less, base chance Skill05[1] = 50%, 1 turn: DisableAction, the holder loses its turn and the Rebel inserts a sweep at that turn start; on an Archer it is dispelled by the Archer\'s Abort). A chance-based crowd control on enemies: the expected-value run has no partial lost turn and the drawn runs do not draw it yet',
      source: 'Config/ConfigAbility/Monster/Monster_W4_Claymore_02_Ability.json: Skill052_Phase02 AddModifier Skill05_Status (Chance Skill05[1], LifeTime Skill05[3]); Skill05_Status_Phase1 OnPhase1 inserts Skill01 / Skill02 (50 / 50)',
    },
  ],
  // Furiae Warrior (template 4012010; MoC 1037 node 2, wave 1, the Praetor's summon): its Reverberation on itself at 0 War Armor.
  4012010: [
    {
      kind: 'self-reverberation',
      attack: 'skill01',
      turns: P('Skill01', 2),
      delay: P('Skill01', 3),
      covers: ['self-reverberation:at-0-war-armor'],
      source: 'Config/ConfigAbility/Monster/Monster_W4_Strongman_00_Ability.json: Skill01_Phase02 with no War Armor layer (MMonster_Heaven_StoneShield): if the Caster ' +
        'holds neither MCommon_Unstable_Monster nor MCommon_Shake_Monster, AddModifier MCommon_Unstable_Monster on the Caster (no Chance), LifeTime Skill01[2], ' +
        'MDF_Shake_ActionDelayRatio Skill01[3]; attacked while holding it: MCommon_Shake_Monster (DisableAction, STAT_CTRL, 1 turn, the action delay)',
      why: 'Game text: at 0 War Armor, Collision of the Third Orbit Reverberates the Warrior itself; the next attack on it makes it lose its next action.',
    },
  ],
  3024030: [    {
      kind: 'skill-summons',
      skill: 'skill04',
      summons: [0, 1, 2, 3].map((k) => ({ key: { summon: 0 }, delay: { sum: [P('PassiveSkill03', 2), { times: [P('PassiveSkill03', 3), k] }] } })),
      replace: false,
      covers: ['summon:juvenile-sting-8022012'],
      source: 'Config/ConfigAbility/Monster/Monster_W3_Sam_01_Ability.json: Monster_W3_Sam_01_Skill04_Phase02 SummonMonster _SummonID01 (SummonIDList[0] 8022012) BeforeCaster MinionDelay = PassiveSkill03[2], AfterCaster +PassiveSkill03[3], then ByAnd (CurrentPhase 1, ByCompareMonsterTemplateID 3024031 / 3024032 or custom bool #1563013071) Failed: First, Last (+PassiveSkill03[3] each); MCommon_Servant, Skill04UnselectableMark, Skill04Unselectable on the summons',
      why: 'Skill04 "Rend, Putrefy, Engorge": summons Juvenile Stings and enters Gene Duplication.',
    },
    {
      kind: 'swarm-state',
      skill: 'skill04',
      summon_key: { summon: 0 },
      spd_pct: P('Skill04', 0),
      // The player's pick (BattleEvent 20029 Skill03: TargetType LightSelect, servants merged to their owner; AutoLockType
      // HighWEDO_DamageCarry): its id, by which a scenario team names the Nemesis holder (`teams[].picks.nemesis`; job nemesis-pick).
      pick: 'nemesis',
      nemesis: { break_effect: P('Skill04', 3) },
      counter: { start: P('PassiveSkill03', 0), max: P('PassiveSkill03', 1), attack: 'skill05' },
      extra_hits: [
        { attack: 'skill01', multiplier: P('Skill01', 1), adjacent: 0 },
        { attack: 'skill01pre', multiplier: P('Skill01', 1), adjacent: 0 },
        { attack: 'skill02', multiplier: P('Skill02', 2), adjacent: P('Skill02', 2) },
        { attack: 'skill03', multiplier: P('Skill03', 1), adjacent: 0 },
        { attack: 'skill05', multiplier: P('Skill05', 1), adjacent: 0 },
      ],
      summon_spd: { attack: 'skill06', flat: P('Skill06', 0), turns: P('Skill06', 1) },
      end: { dmg_taken: P('Skill04', 1), delay: P('Skill04', 2) },
      carapace: { per_attack: P('PassiveSkill01', 0), cap: P('PassiveSkill01', 2), heal_on: 'skill05', heal_cap: P('PassiveSkill01', 1) },
      covers: ['passive-not-decoded:Whirling Carapace (PassiveSkill01)', 'passive-not-decoded:Symbiosis, Swarm, Gnaw (PassiveSkill02)', 'passive-not-decoded:Universal Blight, Howl of the Life Eater (PassiveSkill03)'],
      source: 'Config/ConfigAbility/Monster/Monster_W3_Sam_01_Ability.json: Skill04_Phase02 MMonster_W3_Sam_01_Enhance (Gene Duplication: SpeedAddedRatio Skill04[0]; OnStack ChargeCount PassiveSkill03[0], max PassiveSkill03[1]; OnListenAfterAttack of its summon +1, at max SetActionDelay 0, AIFlag 7 = Skill05, RemoveModifier OneMorePerTurn), TurnInsertAction ControlSkill03 on BattleEvent 20029 (SelectAvatar, AutoLockType HighWEDO_DamageCarry): MMonster_W3_Sam_01_Skill04Target (BreakDamageAddedRatioBase Skill04[3]) + SetActionDelay 0 on the pick; MMonster_W3_Sam_01_EnhanceEffectMinion (the Stings lose Skill04Unselectable only during the holder\'s actions); Skill04Command (Sam01Command: summons -> Nemesis holders; Sam01CommandCaster: it -> characters without Nemesis); Skill01 / Skill01Pre / Skill02 / Skill03 / Skill05 LoopExecuteTaskList x alive CasterSummonedMinions: Skill01[1] / Skill01[1] / Skill02[2] (+ adjacent) / Skill03[1] / Skill05[1]; Skill06 MCommon_SpeedUp SpeedDelta Skill06[0] LifeTime Skill06[1] on CasterSummonedMinions; PassiveSkill02: Passive OnListenCharacterLimbo with no summon left -> Skill07: RemoveModifier Enhance, MMonster_W3_Sam_01_TakenDamage (AllDamageTypeTakenRatio Skill04[1], removed OnEndBreak), TriggerStanceCountDown IgnoreMuteBreak when not broken, ModifyActionDelay Skill04[2], AIFlag 1; MMonster_W3_Sam_01_Shield (Whirling Carapace: RallyHP up to PassiveSkill01[0] x MaxHP per attack, line at most PassiveSkill01[2] x MaxHP above HP; ShieldRecoverMark at Skill05: heal min(it, PassiveSkill01[1] x MaxHP); cleared when Enhance ends)',
      why: 'Skill04 "Rend, Putrefy, Engorge" / Gene Duplication: SPD up, the player picks a character for Nemesis (Break Effect up, acts at once; only that character can attack the Stings); Mortal Instinct: Primordial Tide after enough Sting attacks; Primal Hunger: Stings SPD up; when every Sting is defeated, its DMG taken rises until its break ends, it is Weakness Broken and its action delayed; Whirling Carapace.',
    },
  ],
  // Juvenile Sting (template 8022010; PF 2028 Node 2, wave 2): Entomon Eulogy read by hand (`ENTOMON_EULOGY`); its Meiotic Division is
  // decoded (skill-summons, Skill02).
  8022010: [ENTOMON_EULOGY],
  // Juvenile Sting (template 8022012; the Harbinger's summon, config Monster_SW_Minion01_00_Config_SamMinion): Entomon Eulogy read by
  // hand (`ENTOMON_EULOGY`).
  8022012: [
    ENTOMON_EULOGY,
    { kind: 'note', modelled: false, text: 'not run: Meiotic Division (Monster_SW_Minion01_00_Split: at a turn with Modifier_TurnCount 0, if ByCompareCharacterNumber AllDarkTeam < 5, it inserts Skill02: one more Sting BeforeCaster at DelayRatio 0.5, then every 2 turns). Unresolved from the data: whether AllDarkTeam counts the Stings while they are Unselectable (at their own turns they are): read A (not counted) every Sting splits at its first turn and every 2 turns; read B (counted) only after a Sting dies. IN-GAME CHECK H37-5', source: 'Config/ConfigAbility/Monster/Monster_SW_Minion01_00_Ability.json: Monster_SW_Minion01_00_Split (added without custom bool #2121242265), Skill02' },
  ],
  // Savage God, Mad King, Incarnation of Strife (MoC 1037 node 2, The Giver's summon): Calamity Eternal's after-effects.
  4014012: [
    {
      kind: 'stack-shield',
      skill: 'skill05',
      layers: P('Skill05', 1),
      dmg_reduction: P('Skill05', 2),
      buff: {
        name: 'Glory',
        start: 1,
        max: P('PassiveSkill02', 1),
        dmg_per_stack: P('PassiveSkill02', 0),
        err_per_stack: P('PassiveSkill02', 2),
        gain_on_skill: true,
        gain_on_ultimate: true,
        removed_by: 'skill06',
      },
      break_delay: P('PassiveSkill01', 1),
      energy_ratio: P('Skill05', 3),
      self_damage: P('PassiveSkill01', 2),
      element: 'imaginary',
      charge: {
        attack: 'skill06',
        dmg_dealt: P('PassiveSkill02', 3),
        imprison: { chance: P('PassiveSkill02', 4), effect_hit_rate: { effectHitLevel: true }, delay: P('PassiveSkill02', 5) },
      },
      covers: ['passive-not-decoded:Valorous Death Before Glorious Return (PassiveSkill02)', 'war-armor-variants'],
      source: 'Config/ConfigAbility/Monster/Monster_W4_Nikadory_00_Ability.json: Monster_W4_Nikadory_00_Skill05_Phase02 AddModifier Monster_W4_Nikadory_00_EnhanceShield (Titanic Corpus, layers Skill05[1], AllDamageReduce Skill05[2]; StoneShield removed meanwhile), Monster_W4_Nikadory_00_Brave on AllTeammate characters (Glory: 1 layer, MaxLayer PassiveSkill02[1], MDF_DamageUpRatio_PerLayer PassiveSkill02[0] (AllDamageTypeAddedRatio) and MDF_EnergyAddRatio PassiveSkill02[2] (SPRatioBase) per layer; OnBeforeSkillUse / OnUltraSkillPrepare +1 layer; removed by Skill06), Monster_W4_Nikadory_00_Charge (AllDamageTypeAddedRatio PassiveSkill02[3]); EnhanceShield OnAfterBeingAttacked: layers -= the attacker\'s Brave layers; at 0: ModifyActionDelay PassiveSkill01[1], AllTeammate ModifySPNew MaxSP x Skill05[3], DamageByAttackProperty Imaginary MaxHP x PassiveSkill01[2], RemoveModifier Charge, StoneShield re-added (LayerAddWhenStack 0); Skill06 with Charge: Imprisonment Chance PassiveSkill02[4] (effect hit rate = HardLevelGroup StatusProbability), ActionDelay PassiveSkill02[5]; decode: .work/runs-out/reset-moc-1037/decode-n2-other.md',
      why: 'Calamity Eternal (Skill05): "gains Titanic Corpus ... all characters gain Glory"; Titanic Corpus: "DMG taken reduced ... a character with Glory removes layers equal to their Glory stacks ... at 0 layers: action delayed, all characters regenerate Energy, takes Imaginary DMG"; Glory: "Increases DMG dealt and Energy Regeneration Rate per stack"; Charge: "Increases DMG dealt; the next Skill06 may Imprison".',
    },
  ],
  // The enemy Alloy Pommy (King Pom-Pom's summon, MoC 1037 node 3): Circuit Malfunction. Its passive reaches the death rattle through a
  // TriggerAbility (PassiveSkill01_Phase01 -> _Phase02), which death-rattle.mjs does not follow: read by hand.
  5012120: [
    {
      kind: 'death-punchline',
      tiers: [{ punchline: P('PassiveSkill01', 0) }],
      covers: ['passive-not-decoded:Circuit Malfunction (PassiveSkill01)'],
      source: 'Config/ConfigAbility/Monster/Monster_W5_PamPart_00_Ability.json: Monster_W5_PamPart_00_PassiveSkill01_Phase01 OnStart TriggerAbility Monster_W5_PamPart_00_PassiveSkill01_Phase02 -> AddModifier Modifier_Monster_W5_PamPart_00_DeathRattle (Deathrattle, KeepOnDeathrattle): OnDeathrattle the Punchline-gain task (JDOLDFECMPL mode EGFCFCBHJJP, punchline.mjs) of #1609675909 = PassiveSkill01[0]',
      why: 'Talent "Circuit Malfunction": "When a target receives a killing blow, they gain Punchline." (params [5]).',
    },
  ],
  // Joy Ascendant's family (MoC 1037 node 3, wave 1): Illwish Fission (local fork 2026-12-14, framework job moc1037-gaps; decode:
  // .work/runs-out/moc1037-gaps/decode-n3.md section 1). The parent splits into 2 Preludes (SummonID1), each Prelude into 2 Finales
  // (SummonID2); the Finale does not split (its Deathrattle modifier is at layer 3, neither branch runs).
  5023010: [joySplit('SummonID1', 0, 1, 2, 7, 'LV1', 'summon:joy-ascendant-prelude-5023011'), JOY_ASSIST, JOY_BLISS, JOY_BREAK],
  5023011: [joySplit('SummonID2', 3, 4, 5, 8, 'LV2', 'summon:joy-ascendant-finale-5023012'), JOY_ASSIST, JOY_BLISS, JOY_BREAK],
  5023012: [
    JOY_ASSIST,
    JOY_BLISS,
    JOY_BREAK,
    {
      kind: 'death-split',
      children: [],
      hp_ratio: 1,
      toughness_ratio: 1,
      punchline: 0,
      covers: [],
      source: `${JOY}: Modifier_Monster_XP_Elite02_03_Deathrattle (LayerAddWhenStack 1, MaxLayer 3) is added once by PassiveSkill01_Phase02 and twice more by Monster_XP_Elite02_03_Config_Small's PassiveSkill03_Phase01_LV2: layer 3; OnDeathrattle inserts Deathrattle_LV1 only at layer 1 and _LV2 only at layer 2`,
      why: 'Game text (Illwish Fission): "Joy Ascendant: Finale" will not split further.',
    },
  ],
  // Daybreak Squadron: Blazeweaver 5013052, Cinderborne 5013072, Azurewing 5013042, Dawnlance 5013062 (summoned by the Conductor).
  ...Object.fromEntries([5013052, 5013072, 5013042, 5013062].map((t) => [t, [
    {
      kind: 'tally-state',
      immune: { switchCaseDamageType: [RANGER_IF, 'MMonster_W5_Ranger_00_Shield_IF', 'OnBeforeBeingHitAll', 'CurrentRanger'] },
      toughness_protection: { protectsAll: [RANGER_IF, 'MMonster_W5_Ranger_00_Shield_IF', 'OnStack'] },
      dmg_reduction: { if: { trait: 'MMonster_W5_Pam_00_IF_SkillEX04' }, then: { summonerParam: ['SkillEX04', 0] }, else: 0 },
      count: { if: { trait: 'MMonster_W5_Pam_00_IF_SkillEX03' }, then: P('Skill03', 3), else: P('Skill03', 0) },
      per_attack: P('Skill03', 1),
      per_elation_attack: P('Skill03', 2),
      entered_by: 'skill03',
      enter_scope: { if: { customValue: ['CurrentRanger', 1] }, then: 'all', else: 'self' },
      // The full tally inserts Skill05_Insert_Phase01_IF (Skill05): its abilities re-add OneMorePerTurn (framework ledger 77).
      exited_by: { skillOfInsert: [RANGER_IF, 'MMonster_W5_Ranger_00_Shield_IF', 'OnAfterBeingAttackedEnd'] },
      exit_hp_loss: P('Skill05', 3),
      exit_action_gauge: { setActionDelay: [RANGER_IF, 'Monster_W5_Ranger_00_Skill05_Insert_Phase02_IF'] },
      debuff_turns: P('Skill05', 2),
      debuff_dmg_taken: P('Skill05', 0),
      debuff_res_down: P('Skill05', 1),
      state_pattern: { aiWalkFrom: { setsDynamic: [RANGER_IF, 'Monster_W5_Ranger_00_Skill03_Insert_Phase03_IF', 'AIFlag'] } },
      exit_rotation: { aiWalkFrom: { setsDynamic: [RANGER_IF, 'Monster_W5_Ranger_00_Skill05_Insert_Phase02_IF', 'AIFlag'] }, until: 'skill03' },
      covers: ['state:daybreak-forcefield'],
      source: `${RANGER_IF}: MMonster_W5_Ranger_00_Shield_IF (Daybreak Forcefield; flags MuteBreak, Endurance, MechanicShield): OnStack StackWeakness Protected AllType; OnBeforeBeingHitAll SwitchCaseByDynamicValue CurrentRanger -> own Type ConstFinalDamage 0, else AllDamageReduce while MMonster_W5_Ranger_00_AllDamageReduce_IF (Indestructible); OnBeforeBeingHit marks "attacked", OnAfterBeingAttackedEnd: CurrentChargeValue += MDF_HitCharge (Skill03[1]) or MDF_HitCharge_ElationDamage (Skill03[2]) when the attack had ElationDamage; at MaxChargeValue (Skill03[3] with MMonster_W5_Pam_00_IF_SkillEX03_Mark, else Skill03[0]) TurnInsertAbility Skill05_Insert_Phase01_IF (MonsterChangeState). Skill05_Insert_Phase02_IF (Daybreak Dispersal): RemoveModifier Shield, MMonster_W5_Ranger_00_Debuff_<Type>_IF LifeTime Skill05[2] (AllDamageTypeTakenRatio Skill05[0], <Type>ResistanceDelta -Skill05[1]; removed when the Shield comes back), LoseHPByRatio MaxHP x Skill05[3] Floor 1, SetActionDelay 1, AIFlag 1. Skill03_Phase01_IF: CurrentRanger 1 with teammates -> Skill03_Phase01_IF_CoopTrigger + Phase03 (Forcefield on every squad member not in it, not broken or controlled), else Phase02 (itself); Config/ConfigAI/Monster_W5_Ranger_00_AI_IF.json (AIFlag 5: Skill04 every turn; 1 -> Skill01, Skill02, Skill02, Skill03)`,
      why: 'Skill03 "Daybreak Will": "immune to DMG of its own Type ... its Toughness cannot be reduced ... uses Daybreak Dispersal after being attacked a certain number of times. If an attack deals Elation DMG, that attack instead increases the tally by 2."; Skill05 "Daybreak Dispersal"; traits "Mountainous Poise" (more attacks needed) and "Indestructible" (DMG taken greatly reduced in the Forcefield).',
    },
  ]])),
  // Silver Knight of Virtuous Gallantry (AS 3022/3023 node 3, template 3024013), framework ledger row 56. Its summons (MonsterConfig
  // CustomValues SummonID01..03, = its SummonIDList in order): The Honored, Speartip, The Shield.
  3024013: [
    ...[['skill11', 1, 'Lance\'s Summon": "Summons 4 statues of Speartips'], ['skill12', 2, 'Shield\'s Summon": "Summons 4 statues of The Shield'], ['skill13', 0, 'Honored Multitudes": "Summon 4 statues of The Honored']].map(([skill, summon, text]) => ({
      kind: 'skill-summons',
      skill,
      // Per-position Weakness (local fork 2026-12-18, framework job as-n3-calib), Skill11 and Skill13 only (Skill12's Shields keep
      // their own empty list until a taunt changes it). By parameter index i (the delay Skill1x[i]), order A of the RandomConfig:
      // i = 0 -> DelayRatio04 -> the 3rd summon call -> rightmost (Summon04, Sword04: Fire + Ice); i = 1 -> DelayRatio03 -> 4th call ->
      // leftmost (Summon01, Sword01: Physical + Imaginary); i = 2 -> DelayRatio01 -> 1st call -> right of the Knight (Summon03, Sword03:
      // Physical + Imaginary); i = 3 -> DelayRatio02 -> 2nd call -> left of the Knight (Summon02, Sword02: Fire + Ice). Order B (the other
      // 50%) swaps them ([P+I, F+I, F+I, P+I]): Read, the line [s4, s2, Knight, s1, s3] (each call First if the Knight stands in the left
      // half, else Last; seen centred in recording rec-0023); the mark Types Min / Pos2 / Right / Max read as leftmost / 2nd / right of
      // centre / rightmost (inferred; IN-GAME CHECK AS3-W).
      summons: [0, 1, 2, 3].map((i) => ({
        key: { summon },
        delay: P(skill.replace('skill', 'Skill'), i),
        ...(skill !== 'skill12' && { weaknesses: [0, 3].includes(i) ? ['fire', 'ice'] : ['physical', 'imaginary'], res_down: 0.2 }),
        slot: [4, 1, 3, 2][i],
      })),
      replace: false,
      covers: [`summon:${['the-honored-3021022', 'speartip-3021032', 'the-shield-3021042'][summon]}`],
      source: `${ARGENTI_IF}: Monster_W2_Argenti_00_${skill.replace('skill', 'Skill')}_IF_Phase02 -> GlobalTemplates Argenti_SummonAllMonsters: 4 x SummonMonster SummonMonsterID (SummonID0${summon + 1}) with DelayRatio01, 02, 04, 03 in call order (each LocationType First when the caster is ByIsTeamLocationIndexType Left, else Last); RandomConfig 50/50: DelayRatio01..04 = ${skill.replace('skill', 'Skill')}[2, 3, 1, 0] or [3, 2, 0, 1]; then Summon01 (Min) / Summon02 (Pos2) / Summon03 (Right, not Max) / Summon04 (Max) marks by place in the line` +
        (skill === 'skill12' ? '' : `; Monster_W2_Argenti_00_${skill.replace('skill', 'Skill')}_IF_Phase02 -> Argenti_AddWeaknessToAllSummons: Summon0N gets IF_SwordBase (clears its Weaknesses) + IF_Sword0N (Sword01 / 03: StackWeakness Physical, Imaginary; Sword02 / 04: Fire, Ice; StackWeakResistance Delta -0.2 on both)`),
      why: `Game text "${text}."${skill === 'skill12' ? '' : ' Recording rec-0023: two Weakness icons per statue.'}`,
    })),
    {
      // The Shield's Taunt (local fork 2026-12-18, framework job as-n3-calib): line mark k (the skill-summons `slot` above, order A) taunts
      // the character at party position k (their own Shields: the Shield's self-shield below).
      kind: 'taunt-summons',
      skill: 'skill15',
      summon_key: { summon: 2 },
      res_down: 0.2,
      covers: ['taunt:the-shield'],
      source: `${ARGENTI_IF}: Monster_W2_Argenti_00_Skill15_IF_Phase02: Taunt01..04_MarkModifier on the character at ByIsTeamLocationIndexType TeamLight (Min) / Pos2 / Pos3 / Max (AllLightTeamIgnoreServant), then each Shield's AssistSkill01_Phase02; ${TOTEM_IF}: Monster_W2_ArgentiTotem_02_IF_AssistSkill01_Phase02: the Shield with Monster_W2_Argenti_00_IF_Summon0k adds MCommon_CTRL_Taunt_ArgentiTotem_02_IF (LifeTime -1; TargetSelectRestrict Caster, EnemySelect; RemoveWhenCasterDead / Unstage) to the character with Taunt0k_MarkModifier; its OnStack: ByCharacterDamageType -> MMonster_W2_ArgentiTotem_02_IF_WeaknessChange01..07 on the Shield (ClearWeakness all Types, StackWeakness that Type, StackWeakResistance Delta -0.2)`,
      why: 'Skill15 "Shield\'s Retribution" taunts; recording rec-0023: "Taunted, cannot select this target" at 643 / 661 AV, Phainon\'s Skill at 661 hit a Shield.',
    },
    {
      kind: 'skill-state',
      states: [
        { by: 'skill11', name: 'Chivalric Wrath', dmg_reduction: { stackPropertyParam: [ARGENTI_IFEX, 'MMonster_W2_Argenti_IF_EX02_DefendState', 'AllDamageReduce'] } },
        { by: 'skill12', name: 'Golden Harvest', dmg_dealt: { stackPropertyParam: [ARGENTI_IFEX, 'MMonster_W2_Argenti_IF_EX02_AttackState', 'AllDamageTypeAddedRatio'] }, spd_pct: { stackPropertyParam: [ARGENTI_IFEX, 'MMonster_W2_Argenti_IF_EX02_AttackState', 'SpeedAddedRatio'] } },
        { by: 'skill13', name: 'Medal of Elegance' },
      ],
      ends_on: ['skill16'],
      ends_on_break: true,
      when_trait: 'MMonster_W2_Argenti_IF_EX02_StateController',
      covers: ['stances:lance-shield'],
      source: `${ARGENTI_IFEX}: Monster_W2_Argenti_IF_EX02_PassiveSkill (HardLevel >= 1) MMonster_W2_Argenti_IF_EX02_StateController OnBeforeSkillUse: Skill11 -> _DefendState (StackProperty AllDamageReduce SkillEX02[2]), Skill12 -> _AttackState (AllDamageTypeAddedRatio SkillEX02[1], SpeedAddedRatio SkillEX02[0]), Skill13 -> _UltraState; each removes the others, Skill16 removes all; each state OnBeingBreak RemoveSelfModifier (the 3-turn counter is display only)`,
      why: 'Trait "Reversal of Fortune" / Combat Stance: "Chivalric Wrath: ... decreases all DMG taken by this unit"; "Golden Harvest: ... increases all DMG dealt by this unit"; statuses Chivalric Wrath "DMG taken decreases by #1%", Golden Harvest "Increases DMG dealt by #1% and increases SPD by #2%".',
    },
    {
      kind: 'count-protection',
      entered_by: 'skill11',
      field_at_least: 5,
      covers: ['protection:four-speartips'],
      source: `${ARGENTI_IF}: Monster_W2_Argenti_00_Skill11_IF_Phase02 adds MMonster_W2_Argenti_00_IF_Protect: while AllDarkTeam alive = 5 (the boss and 4 statues) MMonster__W2_Argenti_00_IF_NoWeakness (MuteBreak, StackWeakness Protected all Types); the first time the count drops below 5 both are removed until the next Skill11`,
      why: 'Combat Stance text: "Chivalric Wrath: Summons Speartip statues ... When 4 statues are on the field, this unit enters the Toughness Protection state."',
    },
    {
      kind: 'marked-summons',
      marks: { skill11: 1, skill12: 1, skill13: -1 },
      phase_marks: [{ phase: 2, count: { if: { trait: 'MMonster_W2_Argenti_IF_EX_ExtraEnhanceController' }, then: -1, else: 1 } }],
      team_dmg_per_kill: { addModifierParam: [ARGENTI_IFEX, 'MMonster_W2_Argenti_00_IF_Power', 'MDF_LightPowerUp'] },
      marked_dmg_dealt: { addModifierParam: [ARGENTI_IFEX, 'MMonster_W2_Argenti_00_IF_Power', 'MDF_DamageAddedRatio'] },
      collected_by: ['skill16'],
      when_trait: 'MMonster_W2_Argenti_IF_EX_PowerController',
      covers: ['soulfreed'],
      source: `${ARGENTI_IFEX}: MMonster_W2_Argenti_IF_EX_PowerController (EX02, HardLevel >= 1): MDF_IF_BOSS_AllPowerFlag = 1 at the start, +3 in phase 2 with MMonster_W2_Argenti_IF_EX_ExtraEnhanceController (EX03, "Turn Back the Tide": all 4); on MMonster_W2_Argenti_IF_EX_PowerAdd (Skill11, Skill12; also later Skill14s: not modelled) AllPowerFlag times the summon without it, highest ActionDelay first, gets MMonster_W2_Argenti_00_IF_Power (MDF_LightPowerUp / MDF_DamageAddedRatio = Skill17[0] / [1]); PowerAddMax (Skill13): every summon; _Power OnBeingLimbo / Power_Trigger at 0 HP: MMonster_W2_Argenti_IF_EX_PowerUpLight on AllLightTeam (+1 layer, AllDamageTypeAddedRatio MDF_LightPowerUp x layers, RemoveWhenCasterDead); ${ARGENTI_IF} Skill16 Collect_Power takes the marks back (PowerUpDark on the boss: +Skill16[0] DMG per mark for its turn: not modelled)`,
      why: 'Trait "Reversal of Fortune": "When characters defeat statues in the Soulfreed state, DMG dealt by the team in this battle will be increased."; "Turn Back the Tide": "When Boss Mirage uses Soulfreed in Phase II, it will target all statues."; status Soul Enhancement "Each stack increases DMG dealt by #1%".',
    },
    {
      kind: 'clear-summons',
      on_skills: ['skill16'],
      on_break: true,
      on_phase_change: true,
      covers: ['summon-statues'],
      source: `${ARGENTI_IF}: Monster_W2_Argenti_00_Skill16_IF_Phase02 (Soul Regained) ends with Argenti_KillAllMonsters; MMonster_W2_Argenti_00_IF_Boss_Enhance: at the end of the attack that breaks it Argenti_KillAllMonsters; Monster_W2_Argenti_00_IF_Passive02 OnLimboWaitHeal (phase change) Argenti_KillAllMonsters first (statues dispelled, Soulfreed removed, ForceKill: no death rattles, no rewards)`,
      why: 'Skill16 "Soul Regained": "Regains Soulfreed from all statues ..."; decoded: the statues leave with it, at its break and at its phase change.',
    },
    { kind: 'note', modelled: false, text: 'not run: Skill09 "Strength of Honor" (unselectable until its next turn or until no statue is left), The Shields\' death Shield on the characters (SkillP01_Insert: a stackable Shield on AllLightTeam), Wreath stacks for Undeniable Fate (+100% per stack), Regain Enhancement (+8% DMG per collected mark), PowerAdd on later Skill14s, the stance flip on a break (AIFlag 1, Lance <-> Shield), the Speartip assist hits inside Sweeping Lance', source: `${ARGENTI_IF}: Skill09_IF_BOSS_Modifier, ${TOTEM_IF} Monster_W2_ArgentiTotem_02_IF_SkillP01_Insert, Monster_W2_Argenti_00_IF_FlowerPower, MMonster_W2_Argenti_00_IF_AIController OnBeingBreak` },
  ],
  // Speartip (template 3021032), summoned by the Silver Knight.
  3021032: [
    {
      kind: 'death-blast',
      element: 'physical',
      hp_ratio: P('SkillP01', 0),
      toughness: P('SkillP01', 1),
      marked_hp_ratio: P('SkillP01', 2),
      marked_toughness: P('SkillP01', 3),
      source: `${TOTEM_IF}: Monster_W2_ArgentiTotem_00_IF_PassiveSkillInitiate OnDeathrattle (killed by damage) -> Monster_W2_ArgentiTotem_00_IF_SkillP01_Insert: Physical DMG to AllTeammate (its own side) FormulaType ByMaxHP SkillP01[0] with StanceValue SkillP01[1]; with Soulfreed SkillP01[2] / SkillP01[3] (Monster_W2_ArgentiTotem_00_IF_Power_SkillP01_Insert)`,
      why: 'Rotation notes: "Speartip (AoE, explodes on the enemy side when killed)". Read: the share is of the Speartip\'s own Max HP (IN-GAME CHECK).',
    },
  ],
  // The Shield (template 3021042), summoned by the Silver Knight: its own Shield (local fork 2026-12-18, framework job as-n3-calib).
  3021042: [
    {
      kind: 'self-shield',
      on_attacks: ['skill01'],
      on_summoner_attacks: ['skill15'],
      ratio: P('Skill01', 0),
      marked_ratio: P('Skill01', 1),
      covers: ['shield:the-shield'],
      source: `${TOTEM_IF}: Monster_W2_ArgentiTotem_02_Skill01_IF_Phase02 (Diadem of the Stale) and Monster_W2_ArgentiTotem_02_IF_AssistSkill01_Phase02 (run by the Knight's Skill15): AddModifier Monster_W2_ArgentiTotem_02_IF_Shield_Modifier (Stacking Replace; OnCreate InitShield MDF_ShowValue) with MDF_ShowValue = _MaxHP x Skill01[1] with MMonster_W2_Argenti_00_IF_Power (Soulfreed), else x Skill01[0]. Not run: its OnStack SetResilience (read as no Toughness effect; IN-GAME CHECK AS3-S)`,
      why: 'Skill01 "Diadem of the Stale": "Applies a Shield to this unit. The Shield Effect increases when under the \\"Soulfreed\\" state."; recording rec-0023: enemy Shields of 237,525 (= 950,302 Max HP x 25%, within the HUD) at 300-357 AV.',
    },
  ],
  // The Honored (template 3021022): on its own turn it gives the boss Wreath and leaves (ForceKill itself, no death rattle).
  3021022: [
    {
      kind: 'leaves-on-turn',
      source: `${TOTEM_IF}: Monster_W2_ArgentiTotem_01_IF_Skill01_Phase02: the summoner gains MMonster_W2_Argenti_IF_EX_PowerUpDark and Monster_W2_Argenti_00_IF_FlowerPower (Wreath +1, max 4), then RemoveModifier Power + ForceKill on itself`,
      why: 'Status "Wreath": "Every stack additionally adds one instance of DMG dealt for Undeniable Fate." The Honored gives it on its turn and is gone.',
    },
  ],
}

/**
 * The interactions of one stage enemy, resolved: `skills` (enemySkills), `summons` (its summons' stage keys), `ratios` (the stage's
 * scaling, for a HardLevel battle event's SPD). Returns { interactions, covers } or undefined.
 */
export function resolveInteractions({
  templateId, skills, summons, summonIds, customValues, weaknessesOf, ratios, traits, summonerSkills, configCustomValues, aiWalk, damageTypes,
  table = INTERACTIONS[templateId], configDynamic, skillOfAbility, tags, summonSkills, effectHitLevel,
}) {
  /** Whether the monster holds a MonsterConfig CustomValueTag (ByCheckCustomValueBool keys are the tags' game hashes). */
  const tagHashes = new Set((tags ?? []).map(gameHash))
  /** The skill key (lower case) whose abilities (character config SkillAbilityList) include `ability`. */
  const skillOf = (ability, what) => {
    const k = skillOfAbility?.(ability)
    if (k === undefined) problems.push(`${what}: ${ability} is in no skill of its character config`)
    return k
  }
  if (!table) return undefined
  const problems = []
  /** A dynamic value of the monster's ability file, as a hash, to its own skill parameter (config DynamicValues ReadInfo SkillParam). */
  const hashParam = (hash, what) => {
    const info = configDynamic?.[String(hash)]?.ReadInfo
    if (info?.Type !== 'SkillParam') {
      problems.push(`${what}: hash ${hash} is not a SkillParam of its character config`)
      return undefined
    }
    const val = skills.find((k) => !k.missing && k.key === info.TriggerKey)?.params?.[info.Index]
    if (typeof val !== 'number') problems.push(`${what}: ${info.TriggerKey}[${info.Index}] not found`)
    return val
  }
  /** A single-hash expression ("AQAR") to its hash. */
  const oneHash = (expr, what) => {
    if (expr?.PostfixExpr?.OpCodes !== 'AQAR') {
      const f = fixedNum(expr)
      if (typeof f === 'number') return { fixed: f }
      problems.push(`${what}: not a single dynamic value (${JSON.stringify(expr)?.slice(0, 80)})`)
      return undefined
    }
    return { hash: expr.PostfixExpr.DynamicHashes[0] }
  }
  /** A condition of an `{ if, then, else }` value: an active HardLevel trait marker (its own or its summoner's), or a custom value. */
  const holds = (c, what) => {
    if (c?.trait !== undefined) return traits?.has(c.trait) === true
    if (Array.isArray(c?.addModifierTargetIs)) {
      const [file, modifier, alias] = c.addModifierTargetIs
      return addModifierTask(file, modifier)?.TargetType?.Alias === alias
    }
    if (Array.isArray(c?.customValue)) {
      const [k, want] = c.customValue
      return (customValues?.[k] ?? configCustomValues?.[k] ?? 0) === want
    }
    if (typeof c?.tag === 'string') return tagHashes.has(gameHash(c.tag))
    problems.push(`${what}: unknown condition ${JSON.stringify(c)}`)
    return false
  }
  const value = (x, what) => {
    if (typeof x === 'number' || typeof x === 'string' || typeof x === 'boolean') return x
    if (x?.if !== undefined) return value(holds(x.if, what) ? x.then : x.else, what)
    if (x?.summon !== undefined) {
      const key = summons?.[x.summon]
      if (key === undefined) problems.push(`${what}: it has no summon #${x.summon}`)
      return key
    }
    if (x?.effectHitLevel === true) {
      // The monster's effect hit rate (HardLevelGroup StatusProbability), as for rotations' Imprisonment.
      if (typeof effectHitLevel !== 'number') problems.push(`${what}: needs the level's StatusProbability`)
      return effectHitLevel
    }
    // Sums and products of resolved values (a delay of PassiveSkill03[2] + k x PassiveSkill03[3]).
    if (Array.isArray(x?.sum)) return x.sum.map((y, i) => value(y, `${what}.sum[${i}]`)).reduce((a, b) => a + b, 0)
    if (Array.isArray(x?.times)) return x.times.map((y, i) => value(y, `${what}.times[${i}]`)).reduce((a, b) => a * b, 1)
    if (x?.customValueSummon !== undefined) {
      // A summon named by a MonsterConfig CustomValues entry (a SummonMonster's MonsterIDFromCustomValue): its stage key.
      const i = (summonIds ?? []).indexOf(customValues?.[x.customValueSummon])
      if (i < 0) problems.push(`${what}: CustomValues ${x.customValueSummon} is not one of its summons`)
      return summons?.[i]
    }
    if (x?.summonerParam) {
      const [key, i] = x.summonerParam
      const val = summonerSkills?.find((k) => !k.missing && k.key === key)?.params?.[i]
      if (typeof val !== 'number') problems.push(`${what}: summoner's ${key}[${i}] not found`)
      return val
    }
    if (x?.addModifierParam) {
      // An AddModifier's DynamicValues entry (a dynamic value of this monster) -> its own skill parameter, times `scale`.
      const [file, modifier, key] = x.addModifierParam
      const t = addModifierTask(file, modifier)
      const h = oneHash(t?.DynamicValues?.[key], `${what} (${modifier}.${key})`)
      const val = h === undefined ? undefined : h.fixed ?? hashParam(h.hash, `${what} (${modifier}.${key})`)
      return typeof val === 'number' ? val * (x.scale ?? 1) : val
    }
    if (x?.addModifierTarget) {
      const [file, modifier] = x.addModifierTarget
      const alias = addModifierTask(file, modifier)?.TargetType?.Alias
      if (typeof alias !== 'string') problems.push(`${what}: no AddModifier of ${modifier} in ${file}`)
      return alias
    }
    if (x?.stackPropertyParam) {
      // A modifier's StackProperty of `property` (a dynamic value of this monster) -> its own skill parameter.
      const [file, modifier, property] = x.stackPropertyParam
      const t = [...tasks(findModifier(file, modifier) ?? {})].find((y) => y.$type.endsWith('.StackProperty') && y.Property === property)
      const h = oneHash(t?.PropertyValue, `${what} (${modifier} ${property})`)
      return h === undefined ? undefined : h.fixed ?? hashParam(h.hash, `${what} (${modifier} ${property})`)
    }
    if (x?.modifierField) {
      const [file, modifier, field] = x.modifierField
      const m = findModifier(file, modifier)
      const val = fixedNum(m?.[field]) ?? m?.[field]
      if (typeof val !== 'number') problems.push(`${what}: ${modifier}.${field} is not a fixed number`)
      return val
    }
    if (x?.battleEventProperty) {
      // A battle event's OverrideProperty (BaseSpeed, BaseHP), scaled by the stage's HardLevelGroup ratio when HardLevel is set.
      const [id, prop] = x.battleEventProperty
      const stat = battleEventStat(battleEvent(id), prop, ratios)
      if (stat === undefined) problems.push(`${what}: BattleEventConfig ${id} ${prop} not found`)
      return stat?.value
    }
    if (x?.battleEventSkillParam) {
      const [id, i] = x.battleEventSkillParam
      const p = battleEventSkill(id)?.ParamList?.[i]?.Value
      if (typeof p !== 'number') problems.push(`${what}: BattleEventSkillConfig ${id} ParamList[${i}] not found`)
      return p
    }
    if (x?.switchCaseDamageType) {
      // The Type a SwitchCaseByDynamicValue on a custom value picks for this monster (its MonsterConfig value, else its config's).
      const [file, modifier, event, key] = x.switchCaseDamageType
      const cb = abilityPart(file, modifier)?._CallbackList?.find((c) => c.Event === event)
      const sw = [...tasks(cb)].find((t) => t.$type.endsWith('.SwitchCaseByDynamicValue'))
      const mine = customValues?.[key] ?? configCustomValues?.[key] ?? 0
      const hit = sw?.CaseTaskList?.find((c) => fixedNum(c.Case) === mine)
      const type = [...tasks(hit?.TaskList ?? [])].find((t) => t.$type.endsWith('.ByIsDamageType'))?.DamageTypeList?.[0]
      const el = GAME_ELEMENT[type]
      if (el === undefined) problems.push(`${what}: no damage Type for ${key} = ${mine} in ${modifier} ${event}`)
      else if (damageTypes !== undefined && !damageTypes.includes(el)) problems.push(`${what}: ${key} = ${mine} picks ${el}, but its attacks deal ${damageTypes.join(' / ')}`)
      return el === undefined ? [] : [el]
    }
    if (x?.protectsAll) {
      const [file, modifier, event] = x.protectsAll
      const cb = abilityPart(file, modifier)?._CallbackList?.find((c) => c.Event === event)
      const st = [...tasks(cb)].find((t) => t.$type.endsWith('.StackWeakness') && t.OPType === 'Protected')
      const list = st?.WeakList ?? []
      return list.includes('AllType') || Object.keys(GAME_ELEMENT).every((e) => list.includes(e))
    }
    if (x?.skillOf !== undefined) return skillOf(x.skillOf, what)
    if (x?.skillOfInsert) {
      // The skill whose ability a modifier's callback inserts (TurnInsertAbility; the first one when it branches).
      const [file, modifier, event] = x.skillOfInsert
      const cb = findModifier(file, modifier)?._CallbackList?.find((c) => c.Event === event)
      const t = [...tasks(cb ?? {})].find((y) => y.$type.endsWith('.TurnInsertAbility'))
      const name = t?.AbilityName?.Value ?? t?.AbilityName
      if (typeof name !== 'string') { problems.push(`${what}: no TurnInsertAbility in ${modifier} ${event}`); return undefined }
      return skillOf(name, what)
    }
    if (x?.addModifierField) {
      // A field of the AddModifier of `modifier` (MaxLayer, LayerAddWhenStack): fixed, or a dynamic value -> its own skill parameter.
      const [file, modifier, field] = x.addModifierField
      const t = addModifierTask(file, modifier)
      const h = oneHash(t?.[field], `${what} (${modifier}.${field})`)
      return h === undefined ? undefined : h.fixed ?? hashParam(h.hash, `${what} (${modifier}.${field})`)
    }
    if (x?.callbackAdds) {
      const [file, modifier, event, added] = x.callbackAdds
      const cb = findModifier(file, modifier)?._CallbackList?.find((c) => c.Event === event)
      return [...tasks(cb ?? {})].some((y) => y.$type.endsWith('.AddModifier') && (y.ModifierName?.Value ?? y.ModifierName) === added)
    }
    if (x?.setActionDelay) {
      const [file, ability] = x.setActionDelay
      const t = firstTask(file, ability, 'SetActionDelay', (s) => s.TargetType?.Alias === 'Caster' || s.TargetType === undefined)
      const n = fixedNum(t?.NormalizedValue)
      if (typeof n !== 'number') problems.push(`${what}: no fixed SetActionDelay in ${ability}`)
      return n
    }
    if (x?.afterCountdown) {
      // A rage countdown's OnAdd moves the summon event: SetDynamicValueByProperty P1_ActionDelay = the Caster's ActionDelay, then
      // SetActionDelay Value = P1_ActionDelay + c (OpCodes AQAAAAIR: dynamic 0, fixed 0, add). Returns c, the AV after the countdown's turn.
      const [file, ability] = x.afterCountdown
      const key = gameHash('P1_ActionDelay')
      const read = firstTask(file, ability, 'SetDynamicValueByProperty', (s) => s.DynamicKey === 'P1_ActionDelay' && s.Value === 'ActionDelay' && s.ReadTargetType?.Alias === 'Caster')
      const set = firstTask(file, ability, 'SetActionDelay', (s) => s.Value?.PostfixExpr?.OpCodes === 'AQAAAAIR' && s.Value.PostfixExpr.DynamicHashes?.[0] === key)
      const c = set?.Value?.PostfixExpr?.FixedValues?.[0]?.Value
      if (read === undefined || typeof c !== 'number') problems.push(`${what}: ${ability} does not set a unit's ActionDelay to its own ActionDelay + a fixed value`)
      return c
    }
    if (x?.setsDynamic) {
      const [file, ability, key] = x.setsDynamic
      const t = firstTask(file, ability, 'SetDynamicValue', (s) => (s.DynamicKey?.Value ?? s.DynamicKey) === key)
      const n = fixedNum(t?.Value)
      if (typeof n !== 'number') problems.push(`${what}: ${ability} sets no fixed ${key}`)
      return n
    }
    if (x?.modifierSets) {
      // The fixed value a modifier's callback (`event`) leaves in the dynamic value `key` for THIS monster: its SetDynamicValue tasks in
      // order, the last one wins, with PredicateTaskList branches evaluated (local fork 2026-12-13, framework job recheck-fixes, MR3):
      // ByCheckCustomValueBool = the monster holds the MonsterConfig CustomValueTag of that hash; ByIsContainModifier = false for a
      // modifier listed in `absent` (one the stage never gives it); ByAnd / ByAny; Inverse. Any other predicate is a problem (D2).
      const [file, modifier, event, key, absent = []] = x.modifierSets
      const cb = findModifier(file, modifier)?._CallbackList?.find((c) => c.Event === event)
      if (cb === undefined) { problems.push(`${what}: ${modifier} has no ${event} callback`); return undefined }
      const pred = (p) => {
        const type = p?.$type?.split('.').pop()
        let r
        if (type === 'ByCheckCustomValueBool') r = tagHashes.has(p.Key?.Hash)
        else if (type === 'ByIsContainModifier' && absent.includes(p.ModifierName?.Value)) r = false
        else if (type === 'ByAnd') r = (p.PredicateList ?? []).every(pred)
        else if (type === 'ByAny') r = (p.PredicateList ?? []).some(pred)
        else { problems.push(`${what}: ${modifier} ${event}: predicate ${type} ${JSON.stringify(p?.ModifierName ?? p?.Key ?? '')} not decoded`); r = false }
        return p.Inverse === true ? !r : r
      }
      let out
      const run = (list) => {
        for (const t of list ?? []) {
          const type = t?.$type?.split('.').pop()
          if (type === 'SetDynamicValue' && (t.DynamicKey?.Value ?? t.DynamicKey) === key) {
            const n = fixedNum(t.Value)
            if (typeof n !== 'number') problems.push(`${what}: ${modifier} ${event} sets ${key} to a non-fixed value`)
            out = n
          } else if (type === 'PredicateTaskList') run(pred(t.Predicate) ? t.SuccessTaskList : t.FailedTaskList)
        }
      }
      run(cb.CallbackConfig)
      if (out === undefined) problems.push(`${what}: ${modifier} ${event} sets no ${key} for this monster`)
      return out
    }
    if (x?.aiWalkFrom !== undefined) {
      // Its AI walked from a flag value: the turns up to and including `until` (once), or its repeating pattern.
      const start = value(x.aiWalkFrom, what)
      const w = aiWalk?.(start)
      if (w === undefined) {
        problems.push(`${what}: its AI cannot be walked from ${start}`)
        return []
      }
      const all = [...w.opening, ...w.pattern]
      if (x.until === undefined) return w.pattern
      const i = all.indexOf(x.until)
      if (i < 0) problems.push(`${what}: the AI walk from ${start} never uses ${x.until}`)
      return all.slice(0, i + 1)
    }
    if (x?.param) {
      const [key, i] = x.param
      const s = skills.find((k) => !k.missing && k.key === key)
      const val = s?.params?.[i]
      if (typeof val !== 'number') problems.push(`${what}: ${key}[${i}] not found`)
      return val
    }
    if (x?.summonParam) {
      // A skill parameter of its summon number n (its SummonIDList order): the Conquer's Skill01 values the Giver's abilities read.
      const [n, key, i] = x.summonParam
      const val = summonSkills?.(n)?.find((k) => !k.missing && k.key === key)?.params?.[i]
      if (typeof val !== 'number') problems.push(`${what}: summon #${n}'s ${key}[${i}] not found`)
      return val
    }
    if (x?.absorbTable) {
      // The Giver's Skill03Damage by the absorbed count n = 0..size: base - per x (size - n), + full only at n = size (Skill03_Phase02).
      const { base, per, full, size } = x.absorbTable
      const [b, p, f] = [value(base, `${what}.base`), value(per, `${what}.per`), value(full, `${what}.full`)]
      if (![b, p, f].every((y) => typeof y === 'number') || !Number.isInteger(size) || size < 1) { problems.push(`${what}: absorbTable needs numbers and a whole size`); return undefined }
      return Array.from({ length: size + 1 }, (_, n) => Math.round((b - p * (size - n) + (n === size ? f : 0)) * 1e6) / 1e6)
    }
    if (x?.battleEventSpeed !== undefined) {
      const s = battleEventSpd(battleEvent(x.battleEventSpeed), ratios)
      if (s === undefined) problems.push(`${what}: BattleEventConfig ${x.battleEventSpeed} BaseSpeed / Speed not found`)
      return s?.spd
    }
    if (x?.battleEventParam) {
      const [id, i] = x.battleEventParam
      const p = battleEvent(id)?.ParamList?.[i]?.Value
      if (typeof p !== 'number') problems.push(`${what}: BattleEventConfig ${id} ParamList[${i}] not found`)
      return p
    }
    if (x?.summonPlaces) {
      // SummonMonster tasks of the ability, in order: MonsterID = a dynamic hash of a CustomValues name (SummonID0, ...), LocationType.
      const [file, ability] = x.summonPlaces
      const named = new Map(Object.keys(customValues ?? {}).map((k) => [gameHash(k), k]))
      const out = []
      for (const t of tasks(abilityPart(file, ability))) {
        if (!t.$type.endsWith('.SummonMonster')) continue
        for (const m of t.SummonMonsterDataList ?? []) {
          // The id from a CustomValues name: a dynamic hash in MonsterID, or MonsterIDFromCustomValue.Hash (the Giver's Passive01).
          const name = named.get(m.MonsterID?.PostfixExpr?.DynamicHashes?.[0] ?? m.MonsterIDFromCustomValue?.Hash)
          const monsterId = name === undefined ? m.MonsterID?.Value : customValues[name]
          const i = (summonIds ?? []).indexOf(monsterId)
          const place = m.LocationType === 'BeforeCaster' ? 'before' : m.LocationType === 'AfterCaster' ? 'after' : undefined
          if (i < 0 || place === undefined) problems.push(`${what}: summon ${name ?? monsterId} (${m.LocationType}) is not one of its summons placed before / after it`)
          else out.push({ key: summons[i], place })
        }
      }
      if (out.length === 0) problems.push(`${what}: no SummonMonster in ${ability}`)
      return out
    }
    if (x?.hasTask) {
      const [file, ability, type] = x.hasTask
      return [...tasks(abilityPart(file, ability))].some((t) => t.$type.endsWith(`.${type}`))
    }
    if (x?.addsModifier) {
      const [file, ability, modifier] = x.addsModifier
      return [...tasks(abilityPart(file, ability))].some((t) => t.$type.endsWith('.AddModifier') && t.ModifierName?.Value === modifier)
    }
    if (x?.weakList) {
      const [file, modifier, event] = x.weakList
      const list = weakListOf(file, modifier, event)
      if (list === undefined) problems.push(`${what}: no StackWeakness in ${modifier} ${event}`)
      return list ?? []
    }
    if (Array.isArray(x)) return x.map((y, i) => value(y, `${what}[${i}]`))
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, value(v, `${what}.${k}`)]))
    return x
  }
  const out = []
  const covers = []
  for (const entry of table) {
    // An entry gated by a HardLevel trait marker (traits.mjs) is left out when the marker is not active for this monster.
    if (entry.when_trait !== undefined && traits?.has(entry.when_trait) !== true) continue
    const { why, covers: c, when_trait: _gate, ...rest } = entry
    covers.push(...(c ?? []))
    const { lent, ...kept } = rest
    const resolved = value(kept, entry.kind)
    if (resolved.summons === 'all') resolved.summons = summons ?? []
    // Check: the Weakness each summon lends (its modifier's WeakList) is that summon's own listed Weakness (what the engine lends).
    for (const [name, [file, modifier]] of Object.entries(lent ?? {})) {
      const listed = (weaknessesOf?.(customValues?.[name]) ?? []).slice().sort()
      const lends = (weakListOf(file, modifier, 'OnStack') ?? []).slice().sort()
      if (lends.join() !== listed.join()) problems.push(`${entry.kind}: ${name} lends [${lends}] (${modifier}) but its listed Weakness is [${listed}]`)
    }
    if (resolved.kind === 'note') { out.push(resolved); continue }
    if (why) resolved.text = why
    out.push(resolved)
  }
  if (problems.length) throw new Error(`interactions of template ${templateId}: ${problems.join('; ')}`)
  return { interactions: out, covers }
}
