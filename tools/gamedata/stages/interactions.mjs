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
      covers: ['state:fragrance-of-death'],
      source: `${POLLUX_IF}: SkillP01 (AllDamageReduce SkillP03[4], WeakControl, BloodPool); MMonster_W4_Pollux_00_IF_Status OnListenHPChange (TeamLight, HP change < 0, not Strengthen / BreakMark / broken): _EnergyValue += HP lost / Max HP x SkillP02[2] (max 1) -> at 1, after the turn / skill: Skill05 (Fragrance of Death; SetActionDelay Skill05[2]); MMonster_W4_Pollux_00_IF_Strengthen OnCreate removes AllDamageReduce + WeakControl, _Strengthen_Shield = SkillP03[0] x MaxHP lowered by the DMG of every hit on the Guide or its summons; each attack on them heals AllLightTeam HealByTargetMaxHP (energy bar before the attack - after) x MDF_ShieldAttack_HealRatio (#1633951709 = SkillP03[1] via the Guide config's #748314410); at 0 or on a break: _Strengthen_BreakMark (DamageStance = current Toughness, TriggerCountDown, at the attack's end) + Stun_Insert LoseHPByRatio SkillP03[3]; Status OnBeingBreak while BloodPool removes both protections; _Strengthen_Break OnDestroy (break ends): BloodPool again (gauge from 0); PassiveSkill_Insert (phase change) adds AllDamageReduce + WeakControl again`,
      why: 'Game text SkillP02 "Inky Fog of a Near-Death Dream": decreases DMG received and Toughness Protection; allies losing HP fill "Desperate Bubble"; full: "Fragrance of Death" removes both; when it is dispelled the unit takes DMG and is Weakness Broken. Recording 06.23.45.29: gauge full ~97 AV, FoD to 320 AV, HP 51 -> 34% at once, Weakness Broken.',
    },
    {
      kind: 'retaliation',
      on: 'linked-summons',
      while: 'charging',
      damage: P('SkillP04', 0),
      source: `${POLLUX_IF}: MMonster_W4_PolluxPart_00_IF_Reflex (MDF_ReflexDamageValue = SkillP04[0]) on CasterSummonedMinions: OnAfterBeingAttacked DamageByAttackProperty DamageValue {MDF_ReflexDamageValue} ByBaseDamage on the attacker; added by PassiveSkill_Insert / SkillP01_Insert01 / _Strengthen_Break OnDestroy (charging), removed by Skill05 (Fragrance of Death)`,
      why: 'Game text SkillP04 "Flesh-Corroding Retaliation": the Long Arms of Sorrow gain "Corrosive Retaliation".',
    },
    {
      kind: 'negative-hp',
      turns: P('SkillP01', 0),
      dmg_down: P('SkillP01', 1),
      break_down: P('SkillP01', 2),
      source: `${POLLUX_IF}: MMonster_W4_Pollux_00_IF_SkillP01_NegativeBlood_Controller (MDF_NegativeBlood_Target_DeathCountDown / _FatigueRatio / _StanceBreakDownRatio = SkillP01[0..2]) -> _NegativeBlood_Target on AllLightTeam: _LockHP EnableNegativeHP; _Display while NegativeHP != 0 (STAT_Fatigue): OnPhase1 countdown 0 -> DamageValue {NegativeHP} (fatal), else countdown -1`,
      why: 'Game text SkillP01 "Dying Struggle": all targets are "Overloadable"; targets in "Death Rattle" deal greatly reduced DMG and have greatly reduced Weakness Break Efficiency; after a certain number of turns in it they receive fatal damage. Recording 06.23.45.29 shows the "HP Overload" banner.',
    },
    { kind: 'note', modelled: false, text: 'not run: Skill06 being fatal to allies in it, Skill04 (restore a broken Arm) as its extra action in FoD, Skill02 of the Arms (blast + 8% Max HP Atrophy) in FoD, the Skill06 step of its second life in FoD (AIFlag 3), +SPD in FoD (Skill05[0] per turn)', source: `${POLLUX_IF}: _SkillP01_NegativeBlood_*, Monster_W4_Pollux_00_Strengthen_SpeedAdded, Monster_W4_Pollux_00_IF_AI Phase2_Strengthen` },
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
      summons: [0, 1, 2, 3].map((i) => ({ key: { summon }, delay: P(skill.replace('skill', 'Skill'), i) })),
      replace: false,
      covers: [`summon:${['the-honored-3021022', 'speartip-3021032', 'the-shield-3021042'][summon]}`],
      source: `${ARGENTI_IF}: Monster_W2_Argenti_00_${skill.replace('skill', 'Skill')}_IF_Phase02 -> GlobalTemplates Argenti_SummonAllMonsters: 4 x SummonMonster SummonMonsterID (SummonID0${summon + 1}) with DelayRatio01..04 = ${skill.replace('skill', 'Skill')}[0..3] (two orders of the same four, 50/50)`,
      why: `Game text "${text}."`,
    })),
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
    { kind: 'note', modelled: false, text: 'not run: Skill09 "Strength of Honor" (unselectable until its next turn or until no statue is left), The Shield\'s Taunt (Skill15: position k taunts ally k) and its Weakness change, the statues\' per-position Weakness (Physical + Imaginary / Fire + Ice, RES -20%), Wreath stacks for Undeniable Fate (+100% per stack), Regain Enhancement (+8% DMG per collected mark), PowerAdd on later Skill14s, the stance flip on a break (AIFlag 1, Lance <-> Shield), the Speartip assist hits inside Sweeping Lance', source: `${ARGENTI_IF}: Skill09_IF_BOSS_Modifier, ${TOTEM_IF} MCommon_CTRL_Taunt_ArgentiTotem_02_IF / _WeaknessChange0N, Argenti_AddWeaknessToAllSummons, Monster_W2_Argenti_00_IF_FlowerPower, MMonster_W2_Argenti_00_IF_AIController OnBeingBreak` },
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
  table = INTERACTIONS[templateId], configDynamic, skillOfAbility, tags,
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
          const name = named.get(m.MonsterID?.PostfixExpr?.DynamicHashes?.[0])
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
