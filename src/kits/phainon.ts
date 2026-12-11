import type { Battle, HitPart, Member } from '../battle/battle'
import type { TurnInfo, UnitId } from '../engine/events'
import { ACTION_GAUGE } from '../engine/timeline'
import type { GaugeChange } from '../engine/timeline'
import type { TickPhase } from '../engine/modifiers'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import { setDeparted, watchAllyAbilities } from './allyAbilities'
import { selectsAllies, skillSelection } from './skillTargets'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Phainon (1408), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1408`; dump in
 * `framework/kit-text-1408.txt`), Fribbels' `vendor/hsr-optimizer/src/lib/conditionals/character/1400/Phainon.ts`, and the
 * design notes `framework/phainon-design.md` (what the account's own in-game recording of 2026-12-04 settled; those override any
 * reading of the text). Destruction, Physical, no energy bar: his Ultimate runs on "Coreflame" (kept by this kit, `maxEnergy` 0).
 * Fribbels prices the abilities at the levels the eidolon gives (Basic ATK and Ultimate one level up at E3, Skill and Talent at E5:
 * `ULT_BASIC_3_SKILL_TALENT_5`).
 *
 * Levels (K15, K15a; local fork 2026-12-11, data/levels/1408.json): every ability and the three major traces follow the member's
 * levels (`levelsModelled`). Each ability's level covers Khaslana's ability of the same kind (the table's skill rows under it). Below
 * an ability's maximum the multiples are the ones below times the table's ratio: Basic ATK 140801 parameter 0 and Bloodthorn Ferry
 * 140808 parameters 0 / 1 (Basic ATK level); Let There Be Light 140802 parameters 0 / 1, the Counter 140809 parameters 0 (the AoE) / 3
 * (each bounce), Stardeath Verdict 140811 parameters 1 (each hit) / 0 (the 450% split part) (Skill level); the final hit 140803
 * parameter 0 (Ultimate level). The buffs Fribbels applies at the maximum get the difference injected on him: Pyric Corpus' CRIT DMG
 * (140804 parameter 0, `CRIT_DMG`, while `cdBuff` is on) and Divine Vessel's ATK +80% and Max HP +270% (140805 parameters 3 / 4,
 * `ATK_PERCENT` / `HP_PERCENT`, while transformed; the Max HP the transformation adds is read from the kernel, so it follows). The
 * rest of those rows (Coreflame 12, ratio 60%, 8 events, Scourge 4, 25% / 12.5% / 15% / 20%, Soulscorch's 75% and 20% per stack) is the
 * same at every level. Major traces (AvatarSkillTreeConfig 1408101..1408103, the text's order): B1 March to Oblivion (+1 Coreflame at
 * the start, +3 when the transformation ends), B2 Bide in Flames (the DMG +45% and the +1 Coreflame on a teammate's energy), B3 Shine
 * with Valor (the ATK +50% stacks: none when locked). Minor traces: the kernel drops a locked one's stat.
 *
 * Abilities (normal form)
 * - Basic ATK (Stride to Deliverance): +1 Skill Point, 100% ATK (110% at E3) to one enemy, toughness 30. Fribbels BASIC hit 0
 *   with `transformedState` off.
 * - Skill (Let There Be Light): -1 Skill Point, +2 Coreflame, 300% / 120% blast (330% / 132% at E5), toughness 60 / 30. Fribbels
 *   SKILL hit 0 (the adjacent part priced per 100% on the same hit).
 * - Ultimate (He Who Bears the World Must Burn): needs 12 Coreflame and spends 12 (the overflow stays). Transforms into Khaslana
 *   (below). E1: CRIT DMG +50% for 3 turns (Fribbels `e1Buffs`).
 * - Talent (Pyric Corpus): Coreflame, cap 12 plus 3 overflow points (no cap on overflow at E6), the overflow given back as
 *   Coreflame when the transformation ends. +1 Coreflame whenever he is targeted by an ability of another unit; when it is a
 *   teammate's, CRIT DMG +30% (33% at E5) for 3 turns (Fribbels `cdBuff`). Enemies: each enemy attack gives the chance that it has him
 *   among its targets (`allyHit.targeted`: a single-target attack's aggro share; a bounce's 1 - (1 - share)^hits; review PH-R17).
 * - Traces: March to Oblivion (A2, +1 Coreflame at battle start, +3 when the transformation ends), Bide in Flames (A4, DMG +45%
 *   for 4 turns on receiving a heal or a Shield from a teammate, at most once per turn; +1 Coreflame on receiving energy from a
 *   teammate's ability). The DMG +45% is injected (K15a, `DMG_PERCENT`, Fribbels' `StatKey.BOOST`, the stat its own switch uses) with
 *   `sustainDmgBuff` sent off: Fribbels adds its 0.45 only with Hyacine or an Abundance / Preservation teammate (`teamHasSustain`), so
 *   with Castorice's or Pearl's heals it priced x1.000 (framework review-phainon-1408-2026-12-08 PH-R11; fixed 2026-12-08), Shine with Valor (A6, ATK +50% when entering combat and when a transformation
 *   ends, 2 stacks, Fribbels `atkBuffStacks`).
 * - Technique (Beginning of the End), with techniques on: 25 energy to every teammate (fixed: `FixedAddValue`, not scaled by ERR;
 *   review PH-R10), 2 Scourge, 1 Skill Point.
 *
 * The transformation (Khaslana), as the recording settled it (design notes):
 * - One countdown at `ratio x BaseSpeed` SPD, ratio 60% (66% from E1). BaseSpeed is Phainon's `BaseSpeed` property
 *   (`Phainon_BaseSpeed` = `SetDynamicValueByProperty Value=BaseSpeed`, `PassiveSkill01` `OnStart`): his base SPD 94
 *   (`AvatarPromotionConfig` SpeedBase) plus any light cone `AbilityProperty BaseSpeed` (Thus Burns the Dawn: +12 at S1,
 *   `EquipmentSkillConfig` 23044), read from the member's `stats.baseSpd` (Fribbels' baseSPD: character + light cone base, no relic
 *   or trace SPD, no SPD buff). So 0.66 x 106 = 69.96 SPD, 142.9 AV at E1 with the light cone (157.2 AV at E0); 0.66 x 94, 161.2 AV
 *   without it. [D, user 2026-12-08] (framework review-phainon-1408-2026-12-08 PH-H; before: a fixed 94, read from a recording that
 *   only showed one cycle boundary crossed, which fits both; IN-GAME CHECK PH-H stays open to confirm). Its timing is decoded from
 *   the ability config (2026-12-06, `Avatar_Phainon_00_Skill03_Phase02` / `Avatar_Phainon_00_Skill03_BattleEvent`, datamine 957e082):
 *   the Ultimate creates `BE_Count` = `Skill03[3]` = 8 battle events at once, each with base SPD `BE_Speed` = ratio x Phainon's
 *   `BaseSpeed` and its own `SetActionDelay NormalizedValue = BE_Index / max(1, BE_Count - 1)` (the hash 696029444 in that
 *   expression is the string hash of "max", the function the 0x10 opcode calls, not a variable). So event k (0..7) acts at k / 7 of
 *   the countdown: the first AT ONCE, the last (the final hit) at the full countdown. Events 0 to 6 insert an action for Phainon
 *   (`TurnInsertAction`), event 7 the final hit. Here: one summon of this kit (`Battle.addSummon`, `khaslanaClockId`) with 7 times
 *   that SPD, advanced 100% when it appears, so its turns fall at 0/7, 1/7, ..., 7/7. Its turns 1 to 7 each give Phainon an extra
 *   turn (`Battle.grantExtraTurn`), where the policy picks one of Khaslana's abilities; at its 8th the final hit is launched (960%
 *   ATK, 1056% at E3, Ultimate DMG split evenly over all enemies, Fribbels ULT hit 0, toughness 60 / n each:
 *   see Toughness below) and the transformation ends.
 *   Before 2026-12-06 the turns were at 1/8, ..., 8/8 (first turn ~20 AV after the Ultimate at E1; ledger 61). IN-GAME CHECK PH-A
 *   (framework assumptions): the first extra turn comes before any enemy acts, and the gaps are 1/7 of the countdown (~23 AV at E1).
 *   Phainon is suspended (`Timeline.suspend`) for its length: "Khaslana does not enter his own turn". Advances on him go to the
 *   countdown event that acts next and delays are lost (`Timeline.setGaugeChangeHandler`, see `redirect`; review PH-R8, 2026-12-08):
 *   Eagle of Twilight Line's 25% on the Ultimate no longer reaches his frozen gauge.
 * - "Other teammates depart and cannot take action": every other member, their memosprites and the summons the game counts as their
 *   battle events (`Battle.summonsHeldBy`) are suspended (gauges kept), made untargetable for enemies and marked departed
 *   (`setDeparted`, for Arcadia of Woven Dreams). The data (`MAvatar_Phainon_00_Ultra_ActionBarManager`, decoded 2026-12-07, framework
 *   ledger 90): the sub-modifier `MAvatar_Phainon_00_Ultra_TeamStealth` (`AttachEntityDeparted`, `MuteEntityAction`) goes on
 *   `(AllTeammateWithUnselectable - Phainon_ActionableTeammember).WithBattleEvent` with `IncludeBattleEvent`: the teammates and THEIR
 *   battle events, not Phainon's own. Dan Heng PT's Souldragon is the Bondmate's battle event, so with Phainon as the Bondmate it stays
 *   on the field and keeps acting with its gauge running (seen in the user's recordings 2026.12.04 07.16.23.11 at 1:44 / 1:57 / 2:18
 *   and 12.05 06.42.19.30 at 3:22 / 3:39 / 4:10; its own `OnOwnerChanged` even removes `MAvatar_Phainon_00_Ultra_TeamStealth` when it
 *   moves to a Bondmate who has not departed); with another Bondmate (Sunday, Sparkle) it departs with that teammate. Its shields
 *   then reach Khaslana, and his attacks advance it (Sylvanity: trace param 15%, `AvatarSkillTreeConfig` 1414102). Teammates with
 *   `STAT_ForceActionable` (`Phainon_ActionableTeammember`) would stay too; no kit here has it. Enemies keep acting and can only
 *   target Khaslana. A teammate action during the transformation (other than a staying summon's, in its own turn) stops the run with
 *   an error naming the rule to guard (the policy must hold teammates' Ultimates with `{ "what": "<phainon>.transformed", "is": false }`).
 * - Khaslana keeps every buff (recording). Durations counted on Phainon's turns do not count down on Khaslana's extra turns
 *   (the kit adds back the turn the timeline takes; see IN-GAME CHECK): the recording shows E1's "3 turns" still at 3 during the
 *   transformation, and the text's "extended by 1 turn" when transforming in an ally's turn only makes sense if they otherwise
 *   would not tick.
 * - Fate: Divine Vessel: +4 Scourge on transforming. If that happens during an ally character's turn, every buff on that
 *   character lasts 1 turn longer and the turn ends (see below for how the turn ends). ATK +80% and Max HP +270% (88% / 297% at
 *   E5, Fribbels' `transformedState`; the party's Max HP is raised by what the kernel reports and lowered again at the end). After
 *   each attack (Bloodthorn Ferry, Stardeath Verdict, the Counter, the final hit) he restores 20% of his Max HP. A killing blow
 *   leaves him at 25% of his Max HP and launches the final hit as soon as the action that dealt it is over (an inserted action: right
 *   after the enemy attack, review PH-R16), its multiple 12.5% lower per Khaslana extra turn still to come (a knockdown guard), and
 *   no Counter follows it (the limbo's `LimboMark` blocks the Counter's insert). When the transformation ends, every ally's SPD +15% for 1 turn (their own turns, Fribbels' `spdBuff`).
 * - Creation: Bloodthorn Ferry (`bloodthorn_ferry`, Enhanced Basic): +2 Scourge, 250% / 75% ATK blast (275% / 82.5% at E3),
 *   toughness 90 / 60. Fribbels BASIC hit 0 with `transformedState`. No Skill Point (the text gives none).
 * - Calamity: Soulscorch Edict (`soulscorch_edict`, Enhanced Skill): +Scourge equal to the number of enemies, 1 Soulscorch stack
 *   (+4 at E4), and all enemies act at once: each is advanced 100% (the same reading as Sunday's "immediately take action").
 *   While Soulscorch is up he takes 75% less DMG (`Party.setDamageReduction`). Each enemy action while it is up adds a stack (the
 *   data: one per enemy attack on him, one per enemy action that does not attack him; a multi-action turn gives one per action;
 *   review PH-R14). After the last of the forced enemies' turns, the Counter (an extra turn of the countdown unit, so it comes right
 *   after them): 40% ATK to all enemies plus 4 random hits of 30% (44% / 33% at E5), every multiple x (1 + 20% x stacks), Skill and
 *   Follow-Up DMG (Fribbels FUA hit 0, whose own multiple is 40% + 4 x 30% with no stacks), toughness 15 to every enemy and 30
 *   per random hit (see Toughness below); then Soulscorch ends. If Soulscorch is still up when one of Khaslana's extra turns starts, the Counter
 *   is launched then.
 * - Foundation: Stardeath Verdict (`stardeath_verdict`, Enhanced Skill): consumes up to 4 Scourge; per Scourge 4 random hits of
 *   45% ATK (49.5% at E5), and with 4 consumed 450% (495%) more split evenly over all enemies. Fribbels SKILL hit 0 with
 *   `enhancedSkillType` FOUNDATION (whose multiple is the full 26 x 45% split over the enemies); toughness 10 per random hit and 60 / n
 *   to every enemy with the split part (see Toughness below). E2: Physical RES PEN +20% while transformed (Fribbels `e2ResPen`), and a use that
 *   consumes 4 Scourge gives an extra turn (not one of the 8; durations frozen like the others).
 * - Toughness of Khaslana's attacks, decoded from the ability config (2026-12-08, framework review-phainon-1408-2026-12-08 PH-F):
 *   each hit's `StanceValue` is `Stance_One` / `Stance_All` = the skill's `ShowStanceList` [0] / [1] (string hashes 1659254037 /
 *   1182064154), times its `HitSplitRatio`. The final hit (`Skill31_Phase2`, Ultimate [0, 60, 0]) and Stardeath's split part
 *   (`Skill22_v2_Phase02`, [10, 60, 0]) are `Stance_All` 60 with `HitSplitRatio` = 1 / `ADF_TargetCount`: 60 / n per enemy, 60 in all.
 *   The Counter (`Skill21_Insert_Phase02`, [30, 15, 0]): `Stance_All` 15 to every enemy, and each of its 4 bounces `Stance_One` 30 with
 *   no split. Stardeath's bounces `Stance_One` 10 each. That the ratio scales the toughness as well as the damage is the reading the kit
 *   already used for Bloodthorn Ferry (two hits of `Stance_One` 90 at 0.3 / 0.7, shown as 90); IN-GAME CHECK PH-F. (Before: the split
 *   parts 60 to every enemy, the Counter's bounces 30 in all.)
 * - E4: +4 Soulscorch stacks on the Edict. E6: no cap on overflow, +6 Coreflame at battle start, and Fribbels' `e6TrueDmg` on
 *   Stardeath Verdict (Fribbels adds the True DMG to the hit itself, so it is spread over the enemies the hits reach instead of
 *   going to the one with the highest HP: the same total).
 *
 * "Targeted by an ability" from a teammate, and A4's energy, are read with `watchAllyAbilities` (src/kits/allyAbilities.ts). A
 * character's Basic / Skill / Ultimate targets him by its selection in the game data (`data/skill-targets.json`, generated by
 * `tools/gamedata/skill-targets.mjs`; `targetedBy` below): `AllTeamMember` always, `FriendSelect` when he is the ally picked,
 * `AllEnemy` / `EnemySelect` / `Caster` never, even when it buffs or shields him (PH-SD). Any other ally action counts when, during
 * it, the acting unit's side gave him a buff, a Shield or a heal (IN-GAME CHECK PH-SD2). Energy from a teammate's ability counts as
 * targeting him (+1 Coreflame and the CRIT DMG) and gives A4's +1 more (kept reading). Coreflame is not energy: Phainon's party
 * energy cap is set to 1 so that `energyGained` fires for him and is reset to 0 at once (his `energy` quantity reads 0).
 *
 * Policy. Actions: `basic`, `skill`, `ultimate` (normal form only), `bloodthorn_ferry`, `soulscorch_edict`, `stardeath_verdict`
 * (transformed only; Stardeath needs at least 1 Scourge). Quantities: `coreflame`, `overflow`, `transformed`, `scourge`,
 * `soulscorch`, `khaslana_turn` (which of the 7 acting extra turns this is, 0 outside), `khaslana_turns_left` (acting extra turns
 * still to come after this one), `enemy_count`.
 *
 * When the Ultimate can be used. The battle's Ultimate window comes before and after every turn's action. Casting the Ultimate in
 * the window before an ally's action would leave that ally to act during the transformation (the battle reads its policy next), so
 * the kit holds the Ultimate until the turn's unit has acted (any action of it or its owner but an Ultimate), or until an enemy turn or a window
 * outside any turn. So "the current turn ends" happens naturally: the turn's action is done.
 *
 * IN-GAME CHECK notes (not yet copied to docs/in-game-checks.md; the local fork keeps them in framework/validation/assumptions.md):
 * - Khaslana's extra turns do not count down buffs held by Phainon (recording: E1's 3 turns unchanged; design notes).
 * - The 8th extra turn is the final hit only (Khaslana acts on 7). Decoded 2026-12-06: battle event 7 inserts only the final hit.
 * - PH-A (above): the first extra turn at once, then every 1/7. PH-B: teammates' gauges frozen while they depart (not in the data
 *   read; FiniteHSR lets time pass for them). Both seen in the user's recordings (framework ledger 90).
 * - PH-C: E1's 84% cap (the text's; the config's formula has none). PH-D: with Sunday or Sparkle as the Bondmate, the Souldragon is
 *   off the action bar during the transformation and comes back with its gauge (the data; the recordings all have Phainon as the
 *   Bondmate). PH-E: only a kill counts for E1, not an enemy leaving with its summoner (the data's valid-killer check).
 * - An all-ally ability (Sparkle's Ultimate, `AllTeamMember`) counts as targeting him; a summon's action (the Souldragon's) does
 *   not — VERIFIED IN GAME 2026-12-04 (recording 07.16.23.11: Sparkle Ult +1 at 0:44, Souldragon Shield +0 at 2:50). Dan Heng PT's
 *   Ultimate (`AllEnemy`, its Shield reaches him) does not: +0 at ~0:29-0:32 of the same recording (PH-SD, rechecked 2026-12-13).
 * - Enemy attacks give the chance they target him (at least one hit) in Coreflame, one per ability (data: `PassiveSkill01`).
 * - VERIFIED IN GAME (2026-12-04, account recording 07.16.23.11: 10 Coreflame before the Ult, exactly 3 after a transformation in
 *   which enemies hit Khaslana): no Coreflame is gained while transformed. At the end the overflow held from before the Ult is added
 *   back first, then A2's 3.
 * - Scourge left over after a transformation is kept (the text never clears it); the Technique's 2 Scourge carry into the first.
 * - Soulscorch: "takes action" read as a 100% advance; one stack per enemy action (an enemy skill inserted outside its turn
 *   counted as an action: `OnListenAfterAction` for inserts not verified); the multiple is base x (1 + 0.2 x stacks) with no cap,
 *   the Edict's own stack included.
 * - PH-F: the split hits' toughness 60 / n (`HitSplitRatio` read as splitting toughness too); the Counter's bounces 30 each; Stardeath's
 *   split part only with 4 Scourge.
 * - Bide in Flames' "once per turn" is per any unit's turn (data, 2026-12-09: `M_Phainon_00_Tree02_CD` is
 *   `MReference_Mark_RemoveOnTurnEnd` = `OnListenTurnEnd` RemoveSelfModifier, `GlobalModifier_Reference.json`: any unit's turn end;
 *   review PH-R21); outside turns (battle start) it always triggers.
 * - The Ultimate during an ally character's turn extends every buff on that character (any source, any clock) by 1 turn.
 * - After the transformation Phainon resumes with the gauge he had.
 * - PH-R8: an advance on him in the middle of the transformation moves the next countdown event (the redirect), not nothing: his own
 *   `LockActionDelayChange` (whitelist: himself, reason 46) could block a change from another source before the redirect; no
 *   modelled source advances him mid-transformation (teammates have departed). A change on him from the final hit on (Eagle's 25%
 *   after the final hit, if the game counts it as an Ultimate use: `MRelic_110_Main` `OnAfterSkillUse` `ByCurrentSkillType Ultra`)
 *   reaches his own gauge, as no countdown event is left ("cancelled when none is left"); his own lock lasts until the
 *   transformation's `OnDestroy`, so the game may drop it.
 *
 * NOT MODELLED:
 * - (E1's +1.5% per enemy defeated is modelled since 2026-12-04 for stage runs, `transformRatio`, and since 2026-12-07 also speeds up a
 *   running countdown; with an enemy profile nothing dies.)
 * - The Technique's damage at the start of each wave (200% ATK AoE): Fribbels has no hit for it, and pricing it on a Basic or
 *   Skill hit would give it the wrong DMG type.
 * - Stardeath Verdict's debuff dispel (nothing debuffs allies here); Khaslana's CC immunity (enemies apply no CC).
 * - Cyrene's Ode for Phainon (`cyreneSpecialEffect` stays off): the kit stops with an error when a Cyrene is in the team.
 * - The Ultimate cast before an ally has acted in its turn ("the current turn ends" without the action): held until after.
 */

export const KHASLANA_TURNS = 8
const COREFLAME_MAX = 12
const OVERFLOW_MAX = 3
const SKILL_COREFLAME = 2
const A2_START = 1
const A2_END = 3
const E6_START = 6
const ATK_STACKS_MAX = 2
const TRANSFORM_SCOURGE = 4
const FERRY_SCOURGE = 2
const STARDEATH_MAX = 4
const SOULSCORCH_PER_STACK = 0.2
const SOULSCORCH_DR = 0.75
const E4_SOULSCORCH = 4
const SELF_HEAL = 0.2
const KILLING_BLOW_HP = 0.25
const FINAL_HIT_STEP = 0.125
const SPD_BUFF = 0.15
const TALENT_CD_TURNS = 3
const E1_TURNS = 3
const BIDE_TURNS = 4
/** Bide in Flames' DMG +45% (`AvatarSkillTreeConfig` 1408102 B2 [0.45, 4 turns, 1 Coreflame]). */
const BIDE_DMG = 0.45
const TECHNIQUE_ENERGY = 25
const TECHNIQUE_SCOURGE = 2
/** "Khaslana's exclusive charge with an upper limit of 7" (TextMap 13202337680078364683; review 2026-12-04). */
const SCOURGE_MAX = 7
const EPSILON = 1e-9

const TOUGHNESS_BASIC = 30
/**
 * Bloodthorn Ferry (Khaslana's Basic ATK): 2 in-game hits on the target and on each adjacent enemy (Avatar_Phainon_00_Ability.json
 * Skill11_Phase02 HitSplitRatio 0.3, 0.7) (`HitPart.hitSplit`, the opt-in Monte Carlo crit draw only; NouSR DESIGN.md "One crit per in-game hit"). The 1 / N parts (final hit, 450%) are one hit per enemy: N is the enemy count.
 */
const FERRY_SPLIT: readonly number[] = [0.3, 0.7]
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_FERRY = 90
const TOUGHNESS_FERRY_ADJACENT = 60
const TOUGHNESS_COUNTER_AOE = 15
/** Per bounce (`Stance_One` of Skill21, no `HitSplitRatio`). */
const TOUGHNESS_COUNTER_BOUNCE = 30
const TOUGHNESS_VERDICT_HIT = 10
/** In all, split over the enemies (`Stance_All` 60 x `HitSplitRatio` 1 / `ADF_TargetCount`). */
const TOUGHNESS_SPLIT = 60

/** Fribbels' `PhainonEnhancedSkillType`. */
export const FOUNDATION = 0
export const CALAMITY = 1

export const TALENT_CD_MODIFIER = 'phainon.pyric_corpus_cd'
export const E1_MODIFIER = 'phainon.e1_cd'
export const BIDE_MODIFIER = 'phainon.bide_in_flames'
export const SPD_MODIFIER = 'phainon.spd'
const SOULSCORCH_REDUCTION = 'phainon.soulscorch'
export const khaslanaClockId = (me: string): UnitId => `${me}.khaslana`

/** E1: "For every enemy target defeated in one battle, additionally increases this ratio by 1.5%, up to a max of 84%." */
export const E1_RATIO_PER_KILL = 0.015
export const E1_RATIO_CAP = 0.84

/**
 * The base SPD inheritance ratio of the countdown: 60%, 66% from E1, plus 1.5% per enemy defeated so far at E1 (capped at 84%;
 * enemies die only in a stage run). A kill during the transformation speeds up the running countdown at once (decoded 2026-12-07,
 * framework ledger 90): E1's `M_Phainon_00_Rank01` on each kill sets `CDF_SpeedConvertRatio` = base + kills x 1.5% and writes
 * ratio x `BaseSpeed` into the `MAvatar_Phainon_00_Skill03_BattleEvent_BaseSpeed` modifier of every live countdown event
 * (`Phainon_UltraBE`), whose `OnDynamicValueChange` re-stacks the event's `BaseSpeed`; the gauges keep their distance, so every
 * remaining Khaslana turn and the final hit come sooner by the same factor (~1 AV per kill late in the countdown: the action bar
 * previews an advance of 1 on those entries when an enemy dies in the user's recordings). The 84% cap is the text's: the config's
 * formula has no cap (`MDF_MaxSpeedRatio` is set on a modifier that nothing in the config reads), IN-GAME CHECK PH-C.
 */
export const transformRatio = (eidolon: number, defeated = 0): number =>
  eidolon >= 1 ? Math.min(E1_RATIO_CAP, 0.66 + E1_RATIO_PER_KILL * defeated) : 0.6

/** Ability numbers by eidolon (the in-game Lv6 / Lv7 and Lv10 / Lv12 lines). */
export function phainonScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e3 ? 1.1 : 1.0,
    skill: e5 ? 3.3 : 3.0,
    skillAdjacent: e5 ? 1.32 : 1.2,
    ferry: e3 ? 2.75 : 2.5,
    ferryAdjacent: e3 ? 0.825 : 0.75,
    verdictHit: e5 ? 0.495 : 0.45,
    verdictSplit: e5 ? 4.95 : 4.5,
    counterAoe: e5 ? 0.44 : 0.4,
    counterBounce: e5 ? 0.33 : 0.3,
    counterBounces: 4,
    finalHit: e3 ? 10.56 : 9.6,
    talentCd: e5 ? 0.33 : 0.3,
  }
}

export const Phainon: Kit = {
  characterId: '1408',
  path: 'Destruction',
  element: 'Physical',
  maxEnergy: 0,
  abilityVersions: [0],
  // Ability levels and major traces (K15, K15a): every ability, and March to Oblivion (B1), Bide in Flames (B2), Shine with Valor (B3).
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const modifiers = timeline.modifiers
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = phainonScalings(e)
    // Below the maximum level the multiples scale by the table's ratio (1 at the maximum: nothing changes).
    const s = {
      ...base,
      basic: base.basic * lv.ratio('basic', '140801', 0),
      ferry: base.ferry * lv.ratio('basic', '140808', 0),
      ferryAdjacent: base.ferryAdjacent * lv.ratio('basic', '140808', 1),
      skill: base.skill * lv.ratio('skill', '140802', 0),
      skillAdjacent: base.skillAdjacent * lv.ratio('skill', '140802', 1),
      counterAoe: base.counterAoe * lv.ratio('skill', '140809', 0),
      counterBounce: base.counterBounce * lv.ratio('skill', '140809', 3),
      verdictHit: base.verdictHit * lv.ratio('skill', '140811', 1),
      verdictSplit: base.verdictSplit * lv.ratio('skill', '140811', 0),
      finalHit: base.finalHit * lv.ratio('ult', '140803', 0),
    }
    // The buffs Fribbels applies at the maximum level: the differences to inject (K15a; 0 at the maximum).
    const talentCdDelta = lv.delta('talent', '140804', 0)
    const vesselAtkDelta = lv.delta('talent', '140805', 3)
    const vesselHpDelta = lv.delta('talent', '140805', 4)
    const marchToOblivion = lv.major(1)
    const bideInFlames = lv.major(2)
    const shineWithValor = lv.major(3)
    const clock = khaslanaClockId(me)
    /** Phainon's `BaseSpeed` property: base SPD + any light cone `AbilityProperty BaseSpeed` (the countdown's speed; header). */
    const baseSpeed = self.stats.baseSpd
    /**
     * Enemies defeated so far in this battle (E1's ratio; only a stage run defeats enemies). E1's `M_Phainon_00_Rank01`
     * (`OnListenCharacterDie`) counts an enemy whose killer (`ParamEntity2`) is valid and not on the enemy side: a kill by a hit, not a
     * forced defeat (an enemy leaving with its summoner, a mode's rule) or HP lost without an attacker, which carry no `killer` here.
     */
    let defeated = 0
    timeline.bus.on('enemyDefeated', ({ killer }) => {
      if (killer !== undefined) defeated += 1
    })
    if (battle.members.some((m) => m.kernel.unit.characterId === '1415')) {
      throw new Error(`${me} (Phainon): Cyrene's Ode for Phainon is not modelled; a team with Cyrene cannot be run yet`)
    }

    let coreflame = 0
    let overflow = 0
    const overflowCap = e >= 6 ? Infinity : OVERFLOW_MAX
    let scourge = 0
    let atkStacks = 0
    let transformed = false
    /** Countdown turns taken this transformation (1 to 8). */
    let ticks = 0
    /** Acting extra turns started this transformation (1 to 7). */
    let khaslanaTurn = 0
    /** E2 extra turns granted and not yet taken (they are not one of the 8). */
    let bonusTurns = 0
    let soulscorch = 0
    /** Enemies the Edict made act, whose turn has not come yet. */
    const forced = new Set<UnitId>()
    /** Max HP added by the transformation (removed at its end). */
    let hpAdded = 0
    let earlyEnd = false
    /** Gauge (the countdown unit's units) taken from the next countdown event by an advance on Phainon, given back after its turn. */
    let owed = 0
    let bideTurn: number | undefined
    let away: { suspended: UnitId[], untargetable: UnitId[], departed: UnitId[] } = { suspended: [], untargetable: [], departed: [] }

    // Coreflame is not energy (see the header): an energy cap of 1 lets `energyGained` report a teammate's energy for A4.
    party.setMaxEnergy(me, 1)
    party.setEnergy(me, 0)

    const gainCoreflame = (n: number) => {
      if (!(n > 0)) return
      // No Coreflame is gained while transformed (verified in game 2026-12-04: the account's recording shows 3 right after a
      // transformation in which enemies hit Khaslana — only A2's +3, nothing from those hits; ledger row 9).
      if (transformed) return
      const total = coreflame + n
      coreflame = Math.min(COREFLAME_MAX, total)
      overflow = Math.min(overflowCap, overflow + Math.max(0, total - COREFLAME_MAX))
    }
    const downed = () => party.get(me).downed
    const isTeammateOwned = (unit: UnitId): boolean => {
      const owner = battle.ownerOf(unit)
      return owner !== undefined && owner !== me
    }

    /** What the kit adds to the kernel's price of his own hits: Bide in Flames, and below the maximum level the differences (K15a). */
    const injected = (): InjectedBuff[] => [
      ...(modifiers.has(me, BIDE_MODIFIER) ? [{ stat: 'DMG_PERCENT' as const, value: BIDE_DMG, target: 'self' as const, label: 'Phainon Bide in Flames' }] : []),
      ...(modifiers.has(me, TALENT_CD_MODIFIER) ? levelBuff('CRIT_DMG', talentCdDelta, 'self', 'Phainon Pyric Corpus CRIT DMG') : []),
      ...(transformed ? levelBuff('ATK_PERCENT', vesselAtkDelta, 'self', 'Khaslana ATK') : []),
      ...(transformed ? levelBuff('HP_PERCENT', vesselHpDelta, 'self', 'Khaslana Max HP') : []),
    ]

    // ---------------------------------------------------------------- targeted by abilities (Talent, A4), Bide in Flames

    /**
     * Whether a teammate's ability had Phainon among its targets. The data (`Avatar_Phainon_00_PassiveSkill01` OnListenBeforeSkillUse,
     * local fork 2026-12-13, framework job recheck-fixes, PH-SD): he is in the skill's `SkillTargetEntityList` or `SubTargetEntityList`,
     * i.e. its selection (`skillSelection`, the character config's TargetInfo). A character's Basic / Skill / Ultimate: `AllTeamMember`
     * targets him, `FriendSelect` when he is the ally picked (read from what the action gave him), `AllEnemy` / `EnemySelect` / `Caster`
     * never, whatever it buffs or shields (Dan Heng PT's Ultimate is `AllEnemy`: +0 in recording 2026.12.04 07.16.23.11, ~0:29-0:32).
     * Any other action (a memosprite's, a follow-up, an Elation Skill) keeps the reading by what it gave him (IN-GAME CHECK PH-SD2).
     */
    const targetedBy = (actor: UnitId, kind: string, targets: ReadonlySet<UnitId>): boolean => {
      const member = battle.members.find((m) => m.key === actor)
      if (member === undefined || (kind !== 'basic' && kind !== 'skill' && kind !== 'ultimate')) return targets.has(me)
      const pick = selectsAllies(skillSelection([member.kernel.unit.characterId, member.kit.characterId], kind))
      return pick === 'all' ? true : pick === 'picked' ? targets.has(me) : false
    }

    watchAllyAbilities(battle, ({ action, owner, targets, energized, summon }) => {
      // A summon's action (the Souldragon's all-ally Shield) gives no Coreflame (in game 2026-12-04, ledger row 14).
      if (owner === me || downed() || summon) return
      if (targetedBy(action.actor, action.kind, targets) || energized.has(me)) {
        gainCoreflame(1)
        modifiers.apply({ id: TALENT_CD_MODIFIER, target: me, source: me, duration: { turns: TALENT_CD_TURNS, tick: 'turnEnd' } })
      }
      if (bideInFlames && energized.has(me)) gainCoreflame(1)
    })
    timeline.bus.on('energyGained', ({ unit }) => {
      if (unit === me) party.setEnergy(me, 0)
    })
    // An enemy ability: +1 per ability that has him among its targets, i.e. the chance it hits him at least once (`allyHit.targeted`: for
    // a bounce 1 - (1 - share)^hits, not min(1, expected hits); review PH-R17, 2026-12-09).
    timeline.bus.on('allyHit', ({ unit, hits, targeted }) => {
      if (unit === me && hits > 0) gainCoreflame(targeted ?? Math.min(1, hits))
    })
    const bide = (unit: UnitId, source: UnitId) => {
      if (!bideInFlames || unit !== me || !isTeammateOwned(source) || downed()) return
      const turn = timeline.activeTurn?.serial
      if (turn !== undefined && turn === bideTurn) return
      bideTurn = turn
      modifiers.apply({ id: BIDE_MODIFIER, target: me, source: me, duration: { turns: BIDE_TURNS, tick: 'turnEnd' } })
    }
    timeline.bus.on('healed', ({ unit, source }) => bide(unit, source))
    timeline.bus.on('shieldGranted', ({ unit, source }) => bide(unit, source))

    // ---------------------------------------------------------------- when the Ultimate may be cast

    let turnOwner: string | undefined
    let turnActed = true
    timeline.bus.on('turnStart', (turn) => {
      turnOwner = battle.enemies.has(turn.unit) ? undefined : (battle.ownerOf(turn.unit) ?? turn.unit)
      turnActed = false
    }, { priority: 1000 })
    timeline.bus.on('turnEnd', () => {
      turnOwner = undefined
    })
    timeline.bus.on('actionUsed', (action) => {
      // An Ultimate in the window before the action is not the turn's action: Dan Heng PT's Ultimate at his Souldragon's turn start
      // would otherwise open the window, and the Souldragon would act after Phainon's Ultimate, while it has departed.
      if (action.kind === 'ultimate') return
      if (turnOwner !== undefined && (battle.ownerOf(action.owner ?? action.actor) ?? action.actor) === turnOwner) turnActed = true
    })
    // A turn whose body ran without an action (Dan Heng PT's shield-only Souldragon turn, DHPT re-review 2026-12-08 item 1) is over
    // too: the window after it opens (`turnActionsDone`, emitted before that window).
    timeline.bus.on('turnActionsDone', (turn) => {
      if (timeline.activeTurn?.serial === turn.serial) turnActed = true
    })
    const windowOpen = () => timeline.activeTurn === undefined || turnOwner === undefined || turnActed

    // A teammate acting while it has departed is a policy that does not hold its Ultimate.
    timeline.bus.on('actionUsed', (action) => {
      if (!transformed) return
      const owner = battle.ownerOf(action.owner ?? action.actor)
      if (owner === undefined || owner === me) return
      // A summon that stayed on the field acts in its own turn, as its owner in NouSR (Dan Heng PT's Souldragon with Phainon as the
      // Bondmate: see the transformation in the header). Its owner's Ultimate in the window around that turn is still refused.
      const turnUnit = timeline.activeTurn?.unit
      const stayed = turnUnit !== undefined && battle.isSummon(turnUnit) && battle.ownerOf(turnUnit) === owner && !away.suspended.includes(turnUnit)
      if (stayed && action.kind !== 'ultimate') return
      throw new Error(
        `${owner} used "${action.action}" while ${me} is transformed (Ruinous Irontomb: other teammates depart and cannot take action). ` +
          `Hold its rules with { "what": "${me}.transformed", "is": false }`,
      )
    })

    // ---------------------------------------------------------------- Khaslana's extra turns keep durations

    const everyTarget = (): Set<UnitId> =>
      new Set<UnitId>([
        ...battle.members.map((m) => m.key),
        ...battle.members.flatMap((m) => battle.memospritesOf(m.key)),
        ...battle.enemies.ids,
        ...timeline.units(),
      ])
    /** Adds back the turn the timeline is about to take from every duration counted on Phainon's turns at this phase. */
    const keepDurations = (turn: TurnInfo, phase: TickPhase) => {
      for (const target of everyTarget()) {
        for (const m of modifiers.on(target)) {
          const d = m.duration
          if (!d || d.clock !== me || d.tick !== phase || m.turnsLeft === undefined) continue
          if (m.appliedInTurn === turn.serial && !d.countApplicationTurn) continue
          m.turnsLeft += 1
        }
      }
    }
    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit !== me || !turn.extra || !transformed) return
      keepDurations(turn, 'turnStart')
      if (bonusTurns > 0) bonusTurns -= 1
      else khaslanaTurn += 1
      // "If Soulscorch is still active at the start of Khaslana's extra turn, immediately launches Counter."
      if (soulscorch > 0) counter()
    })
    timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit === me && turn.extra && transformed) keepDurations(turn, 'turnEnd')
    })

    // ---------------------------------------------------------------- Soulscorch: the forced enemy turns and the Counter

    // +1 stack per enemy action (review PH-R14, 2026-12-09). The data (`MAvatar_Phainon_00_Guard`): +1 per enemy attack on him
    // (`OnAfterBeingAttacked`, attacker on TeamDark) and +1 for an enemy action that did not attack him (`OnListenBeforeSkillUse` sets
    // `_haveNotGainCountFromEnemyAction`, `OnListenAfterAction` adds the stack if no attack cleared it). An engine action is one attack
    // or none, so each enemy action (`enemyAction`: every action of a OneMore chain or an extra action in its turn, a skill inserted
    // outside its turn) gives one; a skipped turn (Freeze) has no action and gives none.
    timeline.bus.on('enemyAction', () => {
      if (soulscorch > 0 && transformed) soulscorch += 1
    })
    timeline.bus.on('turnEnd', (turn) => {
      if (!battle.enemies.has(turn.unit)) return
      if (forced.delete(turn.unit) && forced.size === 0 && soulscorch > 0 && transformed) battle.grantExtraTurn(clock)
    })
    // A stage: a forced enemy defeated before its turn will not take it; the Counter comes once the others have acted.
    timeline.bus.on('enemyDefeated', ({ enemy }) => {
      if (forced.delete(enemy) && forced.size === 0 && soulscorch > 0 && transformed) battle.grantExtraTurn(clock)
    })

    // ---------------------------------------------------------------- attacks

    const heal = () => {
      if (!downed()) party.heal(me, SELF_HEAL * party.get(me).maxHp, me)
    }
    const n = () => battle.enemies.ids.length

    function counter(): void {
      if (soulscorch <= 0 || downed()) return
      const m = 1 + SOULSCORCH_PER_STACK * soulscorch
      battle.performAction(me, 'counter', 'followUp', () => {
        battle.attack({
          attacker: me,
          ability: 'FUA',
          parts: [
            { shape: 'aoe', scaling: s.counterAoe * m, hit: 0, toughness: TOUGHNESS_COUNTER_AOE, ignoresWeakness: true },
            {
              shape: 'bounce',
              scaling: s.counterBounce * m,
              hits: s.counterBounces,
              hit: 0,
              toughness: TOUGHNESS_COUNTER_BOUNCE,
              ignoresWeakness: true,
            },
          ],
        })
        heal()
      })
      soulscorch = 0
      forced.clear()
      party.setDamageReduction(me, SOULSCORCH_REDUCTION, undefined)
    }

    const finalHit = (factor: number) => {
      battle.performAction(me, 'final_hit', 'ultimate', () => {
        battle.attack({
          attacker: me,
          ability: 'ULT',
          parts: [{ shape: 'aoe', scaling: (s.finalHit * factor) / n(), hit: 0, toughness: TOUGHNESS_SPLIT / n(), ignoresWeakness: true }],
        })
        heal()
      })
    }

    // ---------------------------------------------------------------- the transformation

    const transform = () => {
      // "If this happens during an ally target's turn, the duration of all buffs on that target is extended by 1 turn."
      const active = timeline.activeTurn
      if (active !== undefined && battle.isCharacter(active.unit)) {
        for (const m of modifiers.on(active.unit)) if (!m.debuff && m.turnsLeft !== undefined) m.turnsLeft += 1
      }
      coreflame = Math.max(0, coreflame - COREFLAME_MAX)
      scourge = Math.min(SCOURGE_MAX, scourge + TRANSFORM_SCOURGE)
      ticks = 0
      khaslanaTurn = 0
      bonusTurns = 0
      earlyEnd = false

      // Other teammates depart: off the order with their gauges, out of enemies' reach.
      away = { suspended: [], untargetable: [], departed: [] }
      for (const member of battle.members) {
        if (member.key === me || party.get(member.key).downed) continue
        const memosprites = battle.memospritesOf(member.key)
        // The data's `(AllTeammateWithUnselectable - Phainon_ActionableTeammember).WithBattleEvent`: each teammate with the summons the
        // game counts as its battle events (`summonsHeldBy`), so not a teammate's summon held by Phainon himself.
        for (const unit of [member.key, ...memosprites, ...battle.summonsHeldBy(member.key)]) {
          if (timeline.has(unit) && !timeline.isSuspended(unit)) {
            timeline.suspend(unit)
            away.suspended.push(unit)
          }
        }
        for (const unit of [member.key, ...memosprites]) {
          setDeparted(battle, unit, true, `${me} is transformed (Ruinous Irontomb: other teammates depart and cannot take action). Hold its rules with { "what": "${me}.transformed", "is": false }`)
          away.departed.push(unit)
          if (party.has(unit) && party.get(unit).targetable) {
            party.setTargetable(unit, false)
            away.untargetable.push(unit)
          }
        }
      }
      if (timeline.has(me)) timeline.suspend(me)

      const before = battle.combatStats(me).HP
      transformed = true
      hpAdded = Math.max(0, battle.combatStats(me).HP - before)
      party.setStats(me, { maxHp: party.get(me).maxHp + hpAdded })

      // The 8 battle events, event k (0..7) at k / 7 of one gauge at ratio x BaseSpeed (see the header): one unit 7 times as fast, acting
      // at once. Its base SPD is live: E1's kills during the transformation speed up the running countdown (see `transformRatio`).
      const clockSpd = () => (KHASLANA_TURNS - 1) * transformRatio(e, defeated) * baseSpeed
      battle.addSummon({ id: clock, owner: me, baseSpd: clockSpd(), baseSpdFn: clockSpd, takeTurn: clockTurn })
      timeline.advance(clock, 1)
      owed = 0
      if (timeline.has(me)) timeline.setGaugeChangeHandler(me, redirect)
      if (e >= 1) modifiers.apply({ id: E1_MODIFIER, target: me, source: me, duration: { turns: E1_TURNS, tick: 'turnEnd' } })
    }

    const endTransformation = () => {
      if (!transformed) return
      if (soulscorch > 0) counter()
      transformed = false
      soulscorch = 0
      forced.clear()
      earlyEnd = false
      party.setDamageReduction(me, SOULSCORCH_REDUCTION, undefined)
      battle.removeSummon(clock)
      stopRedirect()

      for (const unit of away.untargetable) if (party.has(unit)) party.setTargetable(unit, true)
      for (const unit of away.departed) setDeparted(battle, unit, false)
      for (const unit of away.suspended) if (timeline.has(unit)) timeline.resume(unit)
      away = { suspended: [], untargetable: [], departed: [] }
      if (downed()) return
      if (timeline.has(me)) timeline.resume(me)

      party.setStats(me, { maxHp: Math.max(1, party.get(me).maxHp - hpAdded) })
      hpAdded = 0
      if (shineWithValor) atkStacks = Math.min(ATK_STACKS_MAX, atkStacks + 1)
      // "When the transformation ends, increases all allies' SPD by 15% for 1 turn."
      for (const member of battle.members) {
        if (party.get(member.key).downed) continue
        for (const unit of [member.key, ...battle.memospritesOf(member.key)]) {
          if (!timeline.has(unit)) continue
          modifiers.apply({ id: SPD_MODIFIER, target: unit, source: me, spdPct: SPD_BUFF, duration: { turns: 1, tick: 'turnEnd' } })
        }
      }
      const back = overflow
      overflow = 0
      gainCoreflame(back)
      if (marchToOblivion) gainCoreflame(A2_END)
    }

    /**
     * Advances and delays on Phainon while transformed (review PH-R8). `Skill03_Phase02`: `RedirectActionDelayChange From=Caster
     * To=Phainon_UltraBE.SortByActionOrder.Select1` (after an event dies, `Select2`, the next one; cancelled when none is left): an
     * advance on Phainon moves the countdown event that acts next, by that event's own gauge. Here the events are one unit 7 times as
     * fast, so x% of an event's gauge is 7x% of the unit's, at most what it has left, and only that event moves: the gauge taken is
     * given back as a delay after its turn, so the later events keep their times. Right after the Ultimate the next event is event
     * 0, already at 0, so the advance is lost (Eagle of Twilight Line's 25% on the Ultimate gives nothing). A delay is lost: each
     * event's `LockActionDelayChange` lets through only redirected decreases (`WhitelistRedirectChangeType Bit_Decrease`).
     */
    function redirect({ cause, fraction }: GaugeChange): void {
      if (cause === 'delay' || !timeline.has(clock)) return
      const taken = Math.min(timeline.gauge(clock), (KHASLANA_TURNS - 1) * fraction * ACTION_GAUGE)
      if (!(taken > 0)) return
      timeline.advance(clock, taken / ACTION_GAUGE)
      owed += taken
    }
    /** No countdown event left (the final hit, or the end): changes on Phainon reach his own frozen gauge again. */
    function stopRedirect(): void {
      owed = 0
      if (timeline.has(me)) timeline.setGaugeChangeHandler(me, undefined)
    }

    function clockTurn(turn: TurnInfo): void {
      if (!transformed) return
      if (turn.extra) {
        // Queued by the last forced enemy turn: the Counter.
        counter()
        return
      }
      ticks += 1
      if (owed > 0) {
        timeline.delay(clock, owed / ACTION_GAUGE)
        owed = 0
      }
      if (ticks < KHASLANA_TURNS) {
        battle.grantExtraTurn(me)
        return
      }
      if (soulscorch > 0) counter()
      stopRedirect()
      if (!downed()) finalHit(1)
      endTransformation()
    }

    // Divine Vessel: a killing blow during the transformation leaves him at 25% and launches the final hit. The data (`OnLimboWaitHeal`):
    // `TurnInsertAbility Skill31_SelectTarget_OnLimbo` at priority AvatarReviveSelf, so it comes as soon as the action that dealt the
    // blow is over: right after the enemy attack (`enemyAttackDone`, also between the actions of one enemy turn), after the outermost ally
    // action when the blow came inside one (an enemy's counter to his attack), else at the end of the turn (review PH-R16, 2026-12-09;
    // before: only at the end of an enemy turn).
    party.addKnockdownGuard(`${me}.divine_vessel`, ({ unit }) => {
      if (unit !== me || !transformed || earlyEnd) return undefined
      earlyEnd = true
      return KILLING_BLOW_HP * party.get(me).maxHp
    })
    /** Actions in progress (nested ones included): the killing blow's final hit waits for the outermost to end. */
    let actionDepth = 0
    timeline.bus.on('actionStarted', () => {
      actionDepth += 1
    })
    timeline.bus.on('actionUsed', () => {
      actionDepth = Math.max(0, actionDepth - 1)
      if (actionDepth === 0) killingBlowEnd()
    })
    timeline.bus.on('enemyAttackDone', () => {
      if (actionDepth === 0) killingBlowEnd()
    })
    timeline.bus.on('turnEnd', () => killingBlowEnd())
    function killingBlowEnd(): void {
      if (!earlyEnd || !transformed) return
      earlyEnd = false
      stopRedirect()
      // No Counter after a killing blow: the limbo adds `MAvatar_Phainon_00_Ultra_LimboMark`, and both the Counter's insert
      // (`ActivePredicate`) and the check that launches it require its absence (review PH-R16, 2026-12-09; before: Soulscorch's
      // Counter came after the final hit, from `endTransformation`).
      soulscorch = 0
      // Extra turns still to come: the 8 less the countdown turns already taken.
      finalHit(Math.max(0, 1 - FINAL_HIT_STEP * (KHASLANA_TURNS - ticks)))
      endTransformation()
    }

    // ---------------------------------------------------------------- the kit

    const blastParts = (main: number, adjacent: number, toughness: number, adjacentToughness: number, ignoresWeakness: boolean): HitPart[] => [
      { shape: 'blast', scaling: main, adjacent, hit: 0, toughness, adjacentToughness, ...(ignoresWeakness && { ignoresWeakness: true }) },
    ]

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => !transformed,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => !transformed && battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              gainCoreflame(SKILL_COREFLAME)
              battle.attack({ attacker: me, ability: 'SKILL', parts: blastParts(s.skill, s.skillAdjacent, TOUGHNESS_SKILL, TOUGHNESS_SKILL_ADJACENT, false) })
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => !transformed && !downed() && coreflame >= COREFLAME_MAX - EPSILON && windowOpen(),
          use: () => battle.performAction(me, 'ultimate', 'ultimate', transform),
        },
        bloodthorn_ferry: {
          kind: 'basic',
          canUse: () => transformed,
          use: () =>
            battle.performAction(me, 'bloodthorn_ferry', 'basic', () => {
              scourge = Math.min(SCOURGE_MAX, scourge + FERRY_SCOURGE)
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: blastParts(s.ferry, s.ferryAdjacent, TOUGHNESS_FERRY, TOUGHNESS_FERRY_ADJACENT, true).map((p) => ({ ...p, hitSplit: FERRY_SPLIT })),
              })
              heal()
            }),
        },
        soulscorch_edict: {
          kind: 'skill',
          canUse: () => transformed,
          use: () =>
            battle.performAction(me, 'soulscorch_edict', 'skill', () => {
              scourge = Math.min(SCOURGE_MAX, scourge + n())
              soulscorch = 1 + (e >= 4 ? E4_SOULSCORCH : 0)
              party.setDamageReduction(me, SOULSCORCH_REDUCTION, SOULSCORCH_DR)
              forced.clear()
              for (const enemy of battle.enemies.ids) {
                forced.add(enemy)
                timeline.advance(enemy, 1)
              }
            }),
        },
        stardeath_verdict: {
          kind: 'skill',
          canUse: () => transformed && scourge >= 1 - EPSILON,
          use: () => {
            const used = Math.min(STARDEATH_MAX, Math.floor(scourge + EPSILON))
            battle.performAction(me, 'stardeath_verdict', 'skill', () => {
              scourge -= used
              const parts: HitPart[] = [
                { shape: 'bounce', scaling: s.verdictHit, hits: 4 * used, hit: 0, toughness: TOUGHNESS_VERDICT_HIT, ignoresWeakness: true },
              ]
              if (used === STARDEATH_MAX) {
                parts.push({ shape: 'aoe', scaling: s.verdictSplit / n(), hit: 0, toughness: TOUGHNESS_SPLIT / n(), ignoresWeakness: true })
              }
              battle.attack({ attacker: me, ability: 'SKILL', parts })
              heal()
              if (e >= 2 && used === STARDEATH_MAX) {
                bonusTurns += 1
                battle.grantExtraTurn(me)
              }
            })
          },
        },
      },

      quantities: {
        coreflame: () => coreflame,
        overflow: () => overflow,
        transformed: () => transformed,
        scourge: () => scourge,
        soulscorch: () => soulscorch,
        khaslana_turn: () => (transformed ? khaslanaTurn : 0),
        khaslana_turns_left: () => (transformed ? Math.max(0, KHASLANA_TURNS - 1 - khaslanaTurn) : 0),
        enemy_count: () => n(),
      },

      attackerState: () => ({
        characterConditionals: {
          transformedState: transformed,
          enhancedSkillType: soulscorch > 0 ? CALAMITY : FOUNDATION,
          atkBuffStacks: atkStacks,
          cdBuff: modifiers.has(me, TALENT_CD_MODIFIER),
          // Bide in Flames is injected below: Fribbels' switch adds its 0.45 only with Hyacine or an Abundance / Preservation teammate.
          sustainDmgBuff: false,
          spdBuff: modifiers.has(me, SPD_MODIFIER),
          cyreneSpecialEffect: false,
          e1Buffs: e >= 1 && modifiers.has(me, E1_MODIFIER),
          e2ResPen: e >= 2,
          e6TrueDmg: e >= 6,
        },
        ...(injected().length > 0 && { injectedBuffs: injected() }),
      }),

      // The end-of-transformation SPD buff is Fribbels' team switch; nothing else of his reaches a teammate.
      teammateState: (attacker: Member): TeammateState => ({
        characterConditionals: { spdBuff: modifiers.has(attacker.key, SPD_MODIFIER) },
      }),

      onBattleStart: ({ techniques }) => {
        gainCoreflame((marchToOblivion ? A2_START : 0) + (e >= 6 ? E6_START : 0))
        atkStacks = shineWithValor ? 1 : 0
        if (!techniques) return
        battle.gainSkillPoints(1, me)
        scourge = Math.min(SCOURGE_MAX, scourge + TECHNIQUE_SCOURGE)
        for (const member of battle.members) if (member.key !== me && !party.get(member.key).downed) party.gainEnergy(member.key, TECHNIQUE_ENERGY, { fixed: true })
      },
    }
  },
}
