import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Castorice (1407), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1407`). Fribbels prices every ability at the level
 * the eidolon gives (its ability helper uses the same eidolons): Basic ATK Lv7, Ultimate Lv12 and the Memosprite Talent Lv7 from E3;
 * Skill Lv12, Talent Lv12 and the Memosprite Skill Lv7 from E5. Memory path, Quantum, no energy. Everything she and Netherwing deal
 * scales on her Max HP.
 *
 * Levels (K15, K15a; local fork 2026-12-12, kit-levels-acc3, data/levels/1407.json): every ability and the three major traces follow the
 * member's levels (`levelsModelled`). Below an ability's maximum each multiple is the one below times the table's ratio: Basic ATK
 * 140701 parameter 0; the Skill 140702 parameters 1 (target) and 2 (adjacent); Boneclaw 140709 parameters 1 (her part) and 2
 * (Netherwing's part), both on the Skill's level; Claw Splits the Veil 1140701 parameter 0 and the three Breath steps 1140702
 * parameters 1 / 2 / 3, on the Memosprite Skill's level; a Wings Sweep bounce 1140706 parameter 0 and its heal (parameter 2, the share
 * of her Max HP, and 3, the flat part), on the Memosprite Talent's level (1140712, the same Wings Sweep as Netherwing's skill, has the
 * same rows). The buffs Fribbels applies at the maximum get the difference injected (`levelBuff`): the Territory's RES PEN (Ultimate
 * 140703 parameter 3, `RES_PEN` on every ally's price while Netherwing is on the field, as `memospriteActive`) and the Talent's DMG per
 * stack (140704 parameter 1, `DMG_PERCENT` on her and Netherwing, times the stacks). The HP costs (140702 / 140709 parameter 0, 1140702
 * parameter 0), Netherwing's SPD 165 and 3 turns, Roar Rumbles the Realm's 10% (1140705) and Mooncocoon's 500% (1140703) are the same
 * at every level. Major traces (AvatarSkillTreeConfig 1407101..1407103, the text's order): B1 Contained Dark Tide (no healing becomes
 * Newbud or Netherwing's HP when locked), B2 Inverted Torch (no SPD +40%, `spdBuff` off, and no SPD +100% after a wave cleared by a
 * Breath), B3 Where the West Wind Dwells (`memoDmgStacks` 0). Minor traces: the kernel drops a locked one's stat.
 *
 * Abilities
 * - Basic ATK (Lament, Nethersea's Ripple): +1 Skill Point, 50% (E3: 55%) of her Max HP Quantum to one enemy, toughness 30.
 * - Skill (Silence, Wraithfly's Caress): no Skill Point (the text gives none and Fribbels' `skillPointsUsed` is 0). Consumes 30% of every
 *   ally's current HP, 50% (E5: 55%) of her Max HP to one enemy and 30% (33%) to adjacent ones, toughness 60 / 30. With Netherwing on
 *   the field it is Boneclaw, Doomdrake's Embrace instead: consumes 40% of every ally's current HP except Netherwing's, then a Joint
 *   ATK on all enemies, 30% (33%) from her and 50% (55%) from Netherwing, toughness 60 on every enemy, 30 from each part (StanceValue
 *   0.5 x 60 in Avatar Skill21_Phase02 and Servant Together_Phase01; Fribbels' SKILL hits 0 and 1).
 * - Ultimate (Doomshriek, Dawn's Chime): needs max Newbud, costs it, summons Netherwing (advanced 100%) and deploys the Territory
 *   Lost Netherland (all enemies' All-Type RES -20%, E3: -22%), until Netherwing disappears. Netherwing: SPD 165, Max HP 100% of max
 *   Newbud, aggro 100, untargetable (`UNTARGETABLE_MEMOSPRITES`).
 * - Talent (Desolation Across Palms): Newbud. Every point of HP lost by an ally (a character or a memosprite) is a point of Newbud
 *   (`Party`'s `hpLost`), up to the maximum. When allies lose HP, her and Netherwing's DMG +20% (E5: 22%), 3 stacks, 3 turns. While
 *   Netherwing is on the field no Newbud is gained, and the HP any ally except Netherwing loses is given to Netherwing as HP.
 * - Contained Dark Tide (trace): after an ally (not Netherwing) is healed, 100% of the healed amount (overheal included) becomes Newbud (Netherwing's HP
 *   while it is on the field), each ally at most 12% of max Newbud, the tally of every ally resetting after any unit takes action.
 * - Inverted Torch (trace): SPD +40% while her HP is at 50% of her Max HP or more (a timeline modifier, Fribbels' `spdBuff`). Second
 *   part: after a Breath that leaves no enemy that can be damaged (all dealt fatal damage or held by an HP lock), on a Netherwing turn
 *   before its last, the turn ends and Netherwing gets SPD +100% for 1 turn (below, "A wave cleared during the Breath loop").
 * - Where the West Wind Dwells (trace): each Breath Netherwing launches gives its DMG +30%, 6 stacks, until the end of the turn.
 * - Netherwing's talents: Mooncocoon Shrouds the Form (backup, `Party.addBackup`, multiplier 5, covering the characters only: the
 *   game's `MServant_CastoriceServant_HitDamageSplit` halo is on AllLightTeam...RemoveServant, no memosprite), Roar Rumbles the Realm
 *   (all allies +10% DMG for 3 turns when it is summoned) and Wings Sweep the Ruins (when it disappears: 6 bounces, E6: 9, of 40% (E3:
 *   44%) of her Max HP on random enemies, toughness 15 each, and all allies healed 6% (E3: 6.6%) of her Max HP + 800 (880)). Wings Sweep
 *   (Servant Skill23_Phase02 / PassiveInsertAbility_Phase02) puts GoDie on Netherwing first, heals, and only then removes the Territory
 *   and kills it: Contained Dark Tide's listener converts nothing while Netherwing holds GoDie, so its heal gives no Newbud.
 * - Technique (Wail, Death's Herald): the scenario's `techniques` setting: Netherwing is summoned at the start with 50% of max Newbud
 *   as HP and 40% of every other ally's current HP is consumed (the HP goes to Netherwing like any HP lost). Without it (`techniques`
 *   false) she starts with 30% of max Newbud: the passive's `OnEnterBattle` (priority -80) gives it at wave 1 whenever the Technique's
 *   summon flag is unset, so with no Technique at all too (data over the text, which puts it under the Technique).
 * - E1: against an enemy at 80% HP or lower her Boneclaw, Netherwing's Breath and its Wings Sweep deal 120% (140% at 50%); E2: at the
 *   summoning (Ultimate or Technique) she is advanced 100% and Netherwing is set to act right after her (`SetActionDelayNearTarget`
 *   After), and she has 2 Ardent Will (each pays for one Breath's HP, no advance) and the next Boneclaw gives 30% of max Newbud;
 *   E4: healing received +20%; E6: Quantum RES PEN +20%, Netherwing breaks toughness whatever the weakness (its own hits: Breath, Claw,
 *   Wings Sweep and its Boneclaw part, not hers) and Wings Sweep bounces +3.
 *
 * Netherwing's turn and the Breath loop. A Breath consumes 25% of its Max HP for 24% of her Max HP on all enemies (E5: 26.4%); "in one
 * attack, Breath can be launched repeatedly" with the multiple going to 28% and then 34% and staying there until Netherwing is gone
 * (E5: 30.8%, 37.4%). The data (Servant Skill02/21/22_Phase02 and `Servant_CastoriceServant_BP_OneMore_SkillChange`): every Breath
 * first pays its cost (LoseHP 25% of Max HP, floor 1; at E2 an Ardent Will instead while there is one), then deals its 10 hits; after
 * it, a Breath at 25% HP or less is armed as the finisher (BPCost_3), and the next one is offered as a "one more" of the same attack.
 * So Netherwing launches Breath again and again while its HP is above 25%; at 25% or less with no Ardent Will left the launch is the
 * finisher (BP_Explode): its cost takes Netherwing down to 1 HP BEFORE its damage, then Wings Sweep's effect (the bounces and the heal)
 * follows as the next one-more, and Netherwing is gone (one Wings Sweep in all). With an Ardent Will left at 25% or less the launch is
 * a normal Breath paid by the Ardent Will. That gives 4 Breaths from full HP, 6 with the two Ardent Will, which is the 4 Memosprite
 * Skills before the Memosprite Talent of Fribbels' own combo and the 6 stacks of the trace. After 3 turns of its own Netherwing
 * disappears and Wings Sweep triggers; at 0 HP (the backup bearing too much) it does too.
 *
 * A wave cleared during the Breath loop (BP_OneMore_SkillChange; review row 3). After each Breath, if no enemy can be damaged
 * (`ByCheckTargetHPCanBeDamage` on AllDarkTeam.RemoveUnselectable: here `enemies.ids` empty, every enemy dealt fatal damage or held at
 * an HP lock until the action settles) and it is not Netherwing's last turn (`MServant_CastoriceServant_TiggerKiller` absent), the
 * turn ends: no further Breath, Netherwing gets SPD +100% for 1 turn (Inverted Torch, `MServant_Castorice_SpeedRatio` lifetime 1, up
 * for its next turn) and keeps its HP, its Breath step, the Territory and the backup into the next wave. If that Breath was the
 * finisher, Netherwing stays at 1 HP with the finisher armed and its next action is Wings Sweep (ControlSkill02 = Skill23, Claw
 * disabled). On its last turn the data offers the next Breath whatever the field holds, so the loop goes on to the finisher (on an
 * empty field: the engine settles the wave after the whole action; IN-GAME CHECK IG-3 covers when the next wave comes in).
 *
 * Burn or hold (Smitty, 2026-11-15: model both, selectable per scenario; the option is `finishOnTurn`). The game's auto-battle burns:
 * everything on the first turn, as above (finishOnTurn 1, the default). Hold (finishOnTurn 2 or 3): on the turns before the finishing
 * one, Netherwing launches Breath only while the next launch is not the finisher (HP above 25%, or an Ardent Will left) and stops
 * there. IN-GAME CHECK IG-4: how a held turn ends in game (Claw appears to be selectable after a Breath on a non-final turn: Claw's
 * Skill01_Phase02 starts with BP_OneMore_Clean, and Claw is disabled only on the last turn or once the finisher is armed; the kit just
 * stops after its last Breath above 25%). A turn that starts with only the finisher left uses Claw Splits the Veil (40%, E5: 44%,
 * of her Max HP to all enemies, toughness 30, no HP cost, E1 applies by the text). The HP refilled between its turns (allies' HP loss
 * and healing, Contained Dark Tide) pays for more Breaths, and the Territory and backup stay up longer; the Breath multiple's step is
 * kept across turns by the text, West Wind is not. On the finishing turn it burns. With finishOnTurn at most 3 the 3-turn exit without
 * a finishing Breath is never reached; the code path stays for safety. Claw is priced on Fribbels' MEMO_SKILL hit (the Breath's) at its
 * own multiple: the price is per 100% (K11), and the only other Breath-specific switch, `memoDmgStacks`, is 0 on a Claw turn.
 *
 * Newbud. Her maximum is not in the text ("related to the levels of all characters on the battlefield"): it is NEWBUD_MAX, 34,000. The
 * data settles it for Equilibrium Level 5 and up (`Castorice_RefreshMaxSpecialSP`: 5.3125 x 80^2 = 34,000 whatever the team's levels;
 * below Equilibrium 5, 5.3125 x (highest ally level)^2, never below 2,000), equal to Fribbels' `memoBaseHpFlat`. The Ultimate needs it,
 * and it is emptied by the summon. What overflows the maximum is clipped (the data keeps it in `CurExtraSpecialSP` and returns it at
 * the Ultimate times a value set at run time, read as 0 without Cyrene; review row 14). Cyrene's Ode to Life and Death on her (`Battle.cyreneEffect`) lets Newbud overflow to 200%; the Ultimate then
 * consumes the overflow and each 1% of it adds 0.24% (Cyrene E3: 0.26%) to the multiple of every Wings Sweep bounce of that Netherwing,
 * plus 0.48% (0.53%) with 2 enemies or fewer on the field at the summoning (the same numbers Fribbels' `cyreneSpecialEffect` prices,
 * but with the live overflow in place of its fixed 30% assumption: the kit asks for the multiple, the kernel prices per 100%).
 *
 * Pricing. Fribbels' abilities: BASIC hit 0, SKILL (hit 0 normal; hits 0 and 1 while Netherwing is on the field), MEMO_SKILL hit 0 (Breath)
 * and MEMO_TALENT hit 0 (the bounces, one combined hit). Every switch is live: `memospriteActive` (Netherwing on the field: it picks the
 * Skill's form and gives every ally the Territory's RES PEN), `talentDmgStacks`, `spdBuff`, `memoSkillEnhances` (the Breath's multiple
 * step), `memoDmgStacks` (the West Wind stacks of the turn), `memoTalentHits`, `teamDmgBoost` (the holder's own 3-turn modifier), `cyreneSpecialEffect`,
 * `e1EnemyHp50` and `e6Buffs`. Fribbels' E1 is a Final DMG boost on Netherwing's hits only (+20%, +40% with the switch), with no
 * threshold, while the text gives 120% / 140% below 80% / 50% for Boneclaw (both parts), Breath and Wings Sweep: the kit asks for the
 * multiple times the text's factor over Fribbels' own, per enemy, so a hit against an enemy above 80% is not boosted.
 *
 * Settled by the game data (review-castorice-1407-2026-12, framework; the ability configs `Avatar_Castorice_00_Ability.json` and
 * `Servant_CastoriceServant_00_Ability.json`), each still with an in-game confirmation proposed:
 * - Maximum Newbud: 34,000 at Equilibrium 5 and up (above). Newbud is emptied by the Ultimate.
 * - The Breath loop (above): the cost before the hits for every Breath, the finisher included; Ardent Will before the finisher.
 * - A wave cleared during the Breath loop (above). IN-GAME CHECK IG-3: in a multi-wave MoC stage, a Netherwing turn whose first Breath
 *   kills the last enemy of a wave: does the turn end at once, Netherwing keep its HP and stay into the next wave, and act sooner
 *   (SPD +100%)? Also on its last turn: does the loop go on (and when does the next wave come in)?
 * - Wings Sweep's heal gives no Newbud (above). IN-GAME CHECK IG-1: Netherwing finishes (Wings Sweep) with every ally at full HP and
 *   no other HP change before the next action; read the Newbud bar right after the heal numbers. Data: 0%. Before this fix: ~12-15%.
 * - No Technique: 30% of max Newbud at the start (above). IN-GAME CHECK IG-2: enter a fight without her Technique; read the Newbud bar
 *   before anyone acts. Data: 30%.
 * - E2: the advance at the summoning, her first, Netherwing right after (no in-game check possible on an E0 account).
 * - E2: Ardent Will and the +30% Newbud are given at each summoning (the technique's too: SkillMazeInLevel sets the count and
 *   `MAvatar_Castorice_00_Rank02_Check` as the Ultimate does); a Boneclaw that never comes loses the Newbud.
 * - Boneclaw: 30 toughness from each part; at E6 only Netherwing's part ignores weakness.
 * - The backup covers characters only.
 *
 * IN-GAME CHECK notes mark the readings the data does not settle:
 * - The Talent's stacks: one per ally that loses HP, per HP loss (Netherwing's own Breath cost too: "allies lose HP"; the data's
 *   `MDF_Castorice_AttackFlag` is never set, so every loss counts), refreshing the 3 turns, counted on her own turns; the stack is
 *   already there for the hit that follows the HP she consumes. The data gives her and Netherwing each their own modifier (lifetime 3,
 *   counted on each one's turns; the Ultimate copies hers onto Netherwing); the kit keeps one set, counted on her turns and read for
 *   Netherwing's hits too (review row 9: refreshed by almost every action, so rarely visible). The expected-value engine gives every
 *   enemy attack a loss to each ally it hits, each one a stack.
 * - Skill / Boneclaw HP costs take 30% / 40% of the current HP of memosprites too (Robin's Songbirds): "all allies". The cost never
 *   asks for more than the ally has (30% / 40% of current HP), so the "down to 1" clause and Netherwing bearing a shortfall at 500% do
 *   not arise; the kit asks for at most (current HP - 1).
 * - West Wind: the stack a Breath gives is already there for that Breath (Breath k has min(k, 6) stacks; the data adds the layer
 *   before the hit loop).
 * - Roar Rumbles the Realm: the +10% DMG is given to every ally and every memosprite on the field, Netherwing included, each counting
 *   its own turns (3); a memosprite that arrives later does not have it.
 * - E4's +20% healing received is added to her Outgoing Healing Boost for HER Wings Sweep heal only; the Wings Sweep heal has no Fribbels
 *   hit, so it is (6% of her Max HP + 800) x (1 + Outgoing Healing Boost + 20% at E4), her Max HP being the kernel's in-combat HP.
 *   IN-GAME CHECK IG-5 (review row 13): the heal is cast by Netherwing (`HealByBaseValue` on its summoner's Max HP); whether HER Outgoing
 *   Healing Boost applies is not in the data.
 * - Territory: a marker modifier on every enemy while Netherwing is on the field (not a debuff for the debuff counts); the RES PEN
 *   itself reaches allies' prices through `memospriteActive`.
 * - The Netherwing HP given from allies' HP loss and from healing is not a heal (`Party.gainHp`, no `healed` event), so effects that
 *   react to healing (Robin Summeretto's Vibes, Gentle Rain, Contained Dark Tide itself) do not see it.
 * - Contained Dark Tide converts the whole heal, overheal included (`amount + overheal` of the `healed` event), at most 12% of max Newbud
 *   per ally per action. Settled by Smitty in game, 2026-11-15 (Newbud 47% to 63% from Hyacine's Ultimate on 3 full-HP allies).
 * - Hold mode (IG-4 above): the kit ends a held turn after its last Breath that is not the finisher, and uses Claw Splits the Veil on a
 *   held turn that starts with only the finisher left.
 *
 * In-game hits (`HitPart.hitSplit`, read only by the opt-in Monte Carlo crit draw; local fork 2026-12-11, review row 12, NouSR DESIGN.md
 * "One crit per in-game hit"): Basic ATK 2 hits of 20% / 80% (Avatar Skill01_Phase02, HitSplitRatio 0.2 and 0.8); each Breath 10 hits
 * of 10% on every enemy (Servant Skill02 / 21 / 22_Phase02: `LoopExecuteTaskListWithInterval` MaxLoopCount `CastoriceBPLoopMax`, set
 * to 10 just before, HitSplitRatio 1 / CastoriceBPLoopMax). One hit each: Skill (main and adjacent), both Boneclaw parts (Avatar
 * Skill21_Phase02, Servant Together_Phase01), Claw (Servant Skill01_Phase02) and each Wings Sweep bounce (Skill23_Phase02 /
 * PassiveInsertAbility_Phase02: one `Bounce_SelectTarget` per loop, no split).
 *
 * NOT MODELLED:
 * - E4 +20% healing received for heals other kits give (`Party.heal` has no incoming-healing hook).
 * - The Netherveil state (overworld).
 * - The Quantum Weakness Break effect at E6 beyond what `Battle.attack` does for any Quantum break.
 * - An enemy held at an HP floor while staying on the field (a barrier's floor) does not end the Breath loop as "HP cannot be reduced
 *   further"; only enemies off the field (fatal damage, an HP lock at a phase change) do.
 * - The account-wide passive "Sanctuary of Mooncocoon" (an engine primitive elsewhere); the backup runs first: it holds a covered ally
 *   at 1 HP inside the one HP-loss path, so no hit downs a character while Netherwing is up.
 */

/** Settled by the data at Equilibrium 5+ (`Castorice_RefreshMaxSpecialSP`, see the header); Fribbels' `memoBaseHpFlat` too. */
export const NEWBUD_MAX = 34000

const NETHERWING_SPD = 165
/** 100 aggro in the game data, over 25 per point. */
const NETHERWING_AGGRO = 4
const NETHERWING_TURNS = 3
const BREATH_COST_SHARE = 0.25
const CONVERSION_CAP = 0.12
const TALENT_MAX_STACKS = 3
const TALENT_TURNS = 3
const WEST_WIND_MAX = 6
const WEST_WIND_DMG = 0.3
const TEAM_DMG_TURNS = 3
const SPD_BONUS = 0.4
const SKILL_HP_SHARE = 0.3
const BONECLAW_HP_SHARE = 0.4
const TECHNIQUE_HP_SHARE = 0.4
const TECHNIQUE_NETHERWING_HP = 0.5
/** Technique 140707 param 3: Newbud at the first wave's entry when the Technique did not summon Netherwing (passive `OnEnterBattle`). */
const NO_SUMMON_NEWBUD = 0.3
/** Inverted Torch (B2) param 3: Netherwing's SPD +100% for 1 turn after a Breath that leaves no enemy to damage. */
const WAVE_CLEAR_SPD = 1
const E2_NEWBUD = 0.3
const ARDENT_WILL = 2
const MAX_BREATHS = 50
const EPSILON = 1e-9

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
/** Each of Boneclaw's two parts: StanceValue 0.5 x the pair's 60 (Avatar Skill21_Phase02, Servant Together_Phase01). */
const TOUGHNESS_BONECLAW_PART = 30
const TOUGHNESS_BREATH = 30
const TOUGHNESS_BOUNCE = 15

/** The Basic ATK's 2 in-game hits (Avatar Skill01_Phase02 HitSplitRatio 0.2, 0.8): the crit draw only (header "In-game hits"). */
export const BASIC_SPLIT: readonly number[] = [0.2, 0.8]
/** A Breath's 10 in-game hits on each enemy (Servant Skill02 / 21 / 22_Phase02, 1 / CastoriceBPLoopMax = 1 / 10 each). */
export const BREATH_SPLIT: readonly number[] = Array.from({ length: 10 }, () => 0.1)

export const TALENT_MODIFIER = 'castorice.talent_dmg'
export const TEAM_DMG_MODIFIER = 'castorice.team_dmg'
export const TERRITORY_MODIFIER = 'castorice.territory'
export const SPD_MODIFIER = 'castorice.inverted_torch'
/** Inverted Torch's second part, on Netherwing (the game's `MServant_Castorice_SpeedRatio`). */
export const NETHERWING_SPD_MODIFIER = 'castorice.netherwing_spd'
export const netherwingId = (me: string): UnitId => `${me}.netherwing`

/** Ability numbers by eidolon (the in-game Lv6 / Lv7 and Lv10 / Lv12 lines). */
export function castoriceScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e3 ? 0.55 : 0.5,
    /** Skill: the target, and the adjacent enemies. */
    skill: e5 ? 0.55 : 0.5,
    skillAdjacent: e5 ? 0.33 : 0.3,
    /** Boneclaw: Castorice's part and Netherwing's part. */
    boneclawCastorice: e5 ? 0.33 : 0.3,
    boneclawNetherwing: e5 ? 0.55 : 0.5,
    talentDmg: e5 ? 0.22 : 0.2,
    /** Claw Splits the Veil: Netherwing's other Memosprite Skill, all enemies. */
    claw: e5 ? 0.44 : 0.4,
    /** Breath: the first launch, the second, the third and after. */
    breath: e5 ? ([0.264, 0.308, 0.374] as const) : ([0.24, 0.28, 0.34] as const),
    /** One bounce of Wings Sweep. */
    wings: e3 ? 0.44 : 0.4,
    bounces: eidolon >= 6 ? 9 : 6,
    healShare: e3 ? 0.066 : 0.06,
    healFlat: e3 ? 880 : 800,
  }
}

/** Cyrene's Ode to Life and Death: the multiple each 1% of overflow adds to a Wings Sweep bounce, by Cyrene's eidolon, and with 2 enemies or fewer. */
export const cyreneBounceRate = (upgraded: boolean, fewEnemies: boolean): number =>
  // The game data's values (skill 1141517, Lv6 / Lv7); the kit text prints them rounded to 0.26% and 0.53%.
  (upgraded ? 0.00264 : 0.0024) + (fewEnemies ? (upgraded ? 0.00528 : 0.0048) : 0)

export interface CastoriceOptions {
  /**
   * The Netherwing turn (1 to 3, its own turns counted from the summoning) on which it launches Breath down into the finisher. 1 (the
   * default) is "burn": everything on its first turn, as the game's auto-battle and Fribbels' combo do. 2 or 3 is "hold": on the turns
   * before it, Netherwing launches Breath only while its HP is above 25% and stops there, using Claw Splits the Veil on a turn that
   * starts at 25% or less, so that HP refilled between its turns (allies' HP loss, healing) pays for more Breaths and the Territory
   * stays up longer. Netherwing still leaves early if its HP runs out.
   */
  finishOnTurn?: 1 | 2 | 3
}

export function makeCastorice(options: CastoriceOptions = {}): Kit {
  const finishOnTurn = options.finishOnTurn ?? 1
  if (![1, 2, 3].includes(finishOnTurn)) throw new Error(`Castorice: finishOnTurn must be 1, 2 or 3 (got ${finishOnTurn})`)
  return {
    characterId: '1407',
    path: 'Remembrance',
    element: 'Quantum',
    maxEnergy: 0,
    // Fribbels has no buffed version of her: only the original kit (K13).
    abilityVersions: [0],
    // Ability levels and major traces (K15, K15a): every ability, and Contained Dark Tide (B1), Inverted Torch (B2), Where the West
    // Wind Dwells (B3).
    levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent', 'memo_skill', 'memo_talent'], majorTraces: [1, 2, 3] },

    create(battle: Battle, self: Member): KitInstance {
      const { timeline, party } = battle
      const me = self.key
      const e = self.eidolon
      const lv = levelsOf(self)
      const base = castoriceScalings(e)
      const breathRatio = (param: 1 | 2 | 3) => lv.ratio('memo_skill', '1140702', param)
      // Below the maximum level the multiples scale by the table's ratio (1 at the maximum: nothing changes).
      const s = {
        ...base,
        basic: base.basic * lv.ratio('basic', '140701', 0),
        skill: base.skill * lv.ratio('skill', '140702', 1),
        skillAdjacent: base.skillAdjacent * lv.ratio('skill', '140702', 2),
        boneclawCastorice: base.boneclawCastorice * lv.ratio('skill', '140709', 1),
        boneclawNetherwing: base.boneclawNetherwing * lv.ratio('skill', '140709', 2),
        claw: base.claw * lv.ratio('memo_skill', '1140701', 0),
        breath: [base.breath[0] * breathRatio(1), base.breath[1] * breathRatio(2), base.breath[2] * breathRatio(3)] as const,
        wings: base.wings * lv.ratio('memo_talent', '1140706', 0),
        healShare: base.healShare * lv.ratio('memo_talent', '1140706', 2),
        healFlat: base.healFlat * lv.ratio('memo_talent', '1140706', 3),
      }
      // The buffs Fribbels applies at the maximum level: the differences to inject (K15a; 0 at the maximum).
      const territoryDelta = lv.delta('ult', '140703', 3)
      const talentDelta = lv.delta('talent', '140704', 1)
      const darkTide = lv.major(1)
      const invertedTorch = lv.major(2)
      const westWindTrace = lv.major(3)
      const nw = netherwingId(me)
      const modifiers = timeline.modifiers

      let newbud = 0
      let present = false
      let nwTurns = 0
      /** Breath launches since Netherwing came: the multiple's step (1 to 3) stays. */
      let launches = 0
      /** West Wind stacks of the Netherwing turn in progress. */
      let westWind = 0
      let ardent = 0
      let e2Pending = false
      /** Extra multiple on each Wings Sweep bounce from Cyrene's overflow, set at the summoning. */
      let cyreneBonus = 0
      let disappearing = false
      /**
       * The finisher was launched and Netherwing stays at 1 HP (the game's `MServant_CastoriceServant_BP_Explode` kept): a finisher
       * that left no enemy to damage on a turn before its last. Its next action is Wings Sweep (ControlSkill02 = Skill23).
       */
      let armed = false
      /** Wings Sweep in progress (the game's `MServant_CastoriceServant_GoDie`): a heal now converts to nothing. */
      let goDie = false
      /** Per ally, the HP converted to Newbud so far (Contained Dark Tide's 12% cap). */
      const converted = new Map<UnitId, number>()

      const newbudCap = () => (battle.cyreneEffect(me).active ? 2 : 1) * NEWBUD_MAX
      const gainNewbud = (amount: number) => {
        if (amount > 0) newbud = Math.min(newbudCap(), newbud + amount)
      }
      const talentStacks = () => modifiers.get(me, TALENT_MODIFIER)?.stacks ?? 0
      const allies = (): UnitId[] => party.alive().filter((id) => id !== nw)
      /** Inverted Torch (B2): her SPD +40% at 50% HP or more. */
      const spdUp = () => {
        if (!invertedTorch) return false
        const her = party.get(me)
        return !her.downed && her.hp >= 0.5 * her.maxHp - EPSILON
      }
      const syncSpd = () => {
        if (!timeline.has(me)) return
        if (spdUp()) modifiers.apply({ id: SPD_MODIFIER, target: me, source: me, spdPct: SPD_BONUS })
        else modifiers.remove(me, SPD_MODIFIER)
      }
      const tier = () => Math.min(3, Math.max(1, launches))

      /** Whether the 3-turn DMG buff is on the unit whose turn is being taken for `owner` (a memosprite counts its own turns). */
      const holds = (owner: string): boolean => {
        const acting = timeline.activeTurn?.unit
        const unit = acting !== undefined && battle.isMemosprite(acting) && battle.ownerOf(acting) === owner ? acting : owner
        return modifiers.has(unit, TEAM_DMG_MODIFIER)
      }

      /** The text's E1 factor over what Fribbels applies, for a hit against `enemy` (see the header). */
      const e1Scale = (enemy: UnitId, netherwingHit: boolean): number => {
        if (e < 1) return 1
        const { current, max } = battle.enemyHp(enemy)
        const ratio = current / max
        const text = ratio <= 0.5 + EPSILON ? 1.4 : ratio <= 0.8 + EPSILON ? 1.2 : 1
        const fribbels = netherwingHit ? (ratio <= 0.5 + EPSILON ? 1.4 : 1.2) : 1
        return text / fribbels
      }

      // ---------------------------------------------------------------- HP loss, healing, Newbud

      timeline.bus.on('hpLost', ({ unit, amount }) => {
        if (unit === me) syncSpd()
        if (!battle.isAlly(unit) || !(amount > 0)) return
        // "When allies lose HP": one stack per loss, 3 turns from the latest.
        modifiers.apply({
          id: TALENT_MODIFIER,
          target: me,
          source: me,
          stacks: Math.min(TALENT_MAX_STACKS, talentStacks() + 1),
          duration: { turns: TALENT_TURNS, tick: 'turnEnd' },
        })
        if (unit === nw) return
        if (present) party.gainHp(nw, amount)
        else gainNewbud(amount)
      })

      timeline.bus.on('healed', ({ unit, amount, overheal }) => {
        if (unit === me) syncSpd()
        // The whole heal counts, overheal included (settled by Smitty in game, 2026-11-15), up to the per-ally cap.
        const healed = amount + overheal
        // While Netherwing carries GoDie (its Wings Sweep) the trace's listener converts nothing: no Netherwing HP and no Newbud
        // (`MAvatar_Castorice_00_PointB1_HealTaxesListen`: Netherwing alive with its passive, GoDie present -> no branch).
        // Contained Dark Tide is a trace (B1): locked, no heal converts.
        if (!darkTide || goDie || unit === nw || !battle.isAlly(unit) || !(healed > 0)) return
        const take = Math.min(healed, CONVERSION_CAP * NEWBUD_MAX - (converted.get(unit) ?? 0))
        if (!(take > 0)) return
        converted.set(unit, (converted.get(unit) ?? 0) + take)
        if (present) party.gainHp(nw, take)
        else gainNewbud(take)
      })
      timeline.bus.on('turnEnd', () => converted.clear())
      timeline.bus.on('actionUsed', () => converted.clear())

      // ---------------------------------------------------------------- attacks

      /** One part per enemy (an AoE whose multiple depends on the enemy), so the E1 threshold is read per enemy. */
      const perEnemy = (
        hit: number,
        base: number,
        netherwingHit: boolean,
        options: { toughness?: number, hitSplit?: readonly number[] } = {},
      ): HitPart[] =>
        battle.enemies.ids.map((id) => ({
          shape: 'single' as const,
          target: id,
          scaling: base * e1Scale(id, netherwingHit),
          hit,
          ...(options.toughness !== undefined && { toughness: options.toughness }),
          ...(e >= 6 && netherwingHit && options.toughness !== undefined && { ignoresWeakness: true }),
          ...(options.hitSplit !== undefined && { hitSplit: options.hitSplit }),
        }))

      const launchBreath = () => {
        launches += 1
        westWind = Math.min(WEST_WIND_MAX, westWind + 1)
        const base = s.breath[tier() - 1]!
        battle.attack({ attacker: me, ability: 'MEMO_SKILL', parts: perEnemy(0, base, true, { toughness: TOUGHNESS_BREATH, hitSplit: BREATH_SPLIT }) })
      }

      /**
       * Wings Sweep (Servant Skill23_Phase02 / PassiveInsertAbility_Phase02): GoDie first, the bounces, the heal to every ally (while
       * Netherwing still holds GoDie, so it converts to nothing), then the Territory goes and Netherwing is gone.
       */
      const wingsSweep = () => {
        goDie = true
        const ids = battle.enemies.ids
        const n = s.bounces
        const bounce = s.wings + cyreneBonus
        battle.attack({
          attacker: me,
          ability: 'MEMO_TALENT',
          parts: ids.map((id) => ({
            shape: 'single' as const,
            target: id,
            scaling: ((bounce * n) / ids.length) * e1Scale(id, true),
            hit: 0,
            toughness: (TOUGHNESS_BOUNCE * n) / ids.length,
            ...(e >= 6 && { ignoresWeakness: true }),
            random: { hits: n, chance: 1 / ids.length, group: 'wings' },
          })),
        })
        if (!party.get(me).downed) {
          const stats = battle.combatStats(me)
          const heal = (s.healShare * stats.HP + s.healFlat) * (1 + stats.OHB + (e >= 4 ? 0.2 : 0))
          for (const id of allies()) party.heal(id, heal, me)
        }
        endField()
      }

      /** Netherwing leaves the field: its rules, the Territory and what it gave. Safe to call twice. */
      function endField(): void {
        goDie = false
        armed = false
        if (!present) return
        present = false
        party.removeBackup(`${me}.backup`)
        for (const enemy of battle.enemies.ids) modifiers.remove(enemy, TERRITORY_MODIFIER)
        ardent = 0
        e2Pending = false
        westWind = 0
        cyreneBonus = 0
      }

      /** Netherwing disappears: Wings Sweep's talent triggers (unless the owner was downed), then it is taken off the field. */
      const disappear = (inAction: boolean) => {
        if (!present || disappearing) return
        disappearing = true
        try {
          if (party.get(me).downed) endField()
          else if (inAction) wingsSweep()
          else battle.performAction(nw, 'wings_sweep', 'followUp', wingsSweep)
          endField()
          battle.removeMemosprite(nw, 'removed')
        } finally {
          disappearing = false
        }
      }

      // The Territory (`MAvatar_Castorice_00_Skill03_Field`) is a halo on all enemies: a new wave's enemies are inside it too.
      timeline.bus.on('waveStarted', ({ enemies }) => {
        if (!present) return
        for (const enemy of enemies) modifiers.apply({ id: TERRITORY_MODIFIER, target: enemy, source: me })
      })

      timeline.bus.on('memospriteRemoved', ({ unit, reason }) => {
        if (unit !== nw || disappearing || !present) return
        // Removed by the battle: its HP ran out (Wings Sweep triggers) or its owner was downed.
        disappearing = true
        try {
          if (reason === 'hp' && !party.get(me).downed) battle.performAction(nw, 'wings_sweep', 'followUp', wingsSweep)
          endField()
        } finally {
          disappearing = false
        }
      })

      // ---------------------------------------------------------------- Netherwing

      const summon = (hpShare: number, overflowPct: number) => {
        const enemies = battle.enemies.ids
        const cyrene = battle.cyreneEffect(me)
        cyreneBonus = cyrene.active ? overflowPct * cyreneBounceRate(cyrene.upgraded, enemies.length <= 2) : 0
        battle.addMemosprite({
          id: nw,
          owner: me,
          name: 'netherwing',
          maxHp: NEWBUD_MAX,
          hp: NEWBUD_MAX * hpShare,
          baseAggro: NETHERWING_AGGRO,
          baseSpd: NETHERWING_SPD,
          takeTurn: netherwingTurn,
        })
        present = true
        nwTurns = 0
        launches = 0
        westWind = 0
        armed = false
        goDie = false
        if (e >= 2 && !party.get(me).downed && timeline.has(me)) {
          // E2 (Skill03_Phase02 / SkillMazeInLevel, ByRankActivated): she is advanced 100% and Netherwing is set right AFTER her
          // (`SetActionDelayNearTarget ... NearType After`). Its advance below is a later ability than hers (timeline tie rule).
          timeline.advance(me, 1)
          timeline.newAdvanceGroup()
        }
        timeline.advance(nw, 1)
        // Mooncocoon Shrouds the Form: `MServant_CastoriceServant_HitDamageSplit` is a halo on
        // AllLightTeamWithAllLightTeamUnselectable.RemoveBattleEvent.RemoveServant: characters only, no memosprite (review row 10).
        party.addBackup({ id: `${me}.backup`, by: nw, multiplier: 5, covers: (id) => battle.isCharacter(id), active: () => present })
        for (const enemy of enemies) modifiers.apply({ id: TERRITORY_MODIFIER, target: enemy, source: me })
        // Roar Rumbles the Realm: every ally and memosprite on the field, each counting its own turns.
        for (const member of battle.members) {
          if (party.get(member.key).downed) continue
          for (const unit of [member.key, ...battle.memospritesOf(member.key)]) {
            modifiers.apply({ id: TEAM_DMG_MODIFIER, target: unit, source: me, duration: { turns: TEAM_DMG_TURNS, tick: 'turnEnd' } })
          }
        }
        if (e >= 2) {
          ardent = ARDENT_WILL
          e2Pending = true
        }
      }

      /** No enemy left that can be damaged: all dealt fatal damage or held by an HP lock (both leave `enemies.ids` until settled). */
      const fieldCleared = () => battle.enemies.ids.length === 0

      /** Inverted Torch's second part: Netherwing's SPD +100% for 1 turn (lifetime 1, applied in its own turn: up for its next one). */
      const waveClearedSpd = () => {
        if (invertedTorch) modifiers.apply({ id: NETHERWING_SPD_MODIFIER, target: nw, source: me, spdPct: WAVE_CLEAR_SPD, duration: { turns: 1, tick: 'turnEnd' } })
      }

      function netherwingTurn(): void {
        if (!present) return
        nwTurns += 1
        westWind = 0
        // Its last turn: LifeTime destroyed at the turn start, TiggerKiller added (Claw disabled, Breath repeats to the finisher).
        const final = nwTurns >= NETHERWING_TURNS
        if (armed) {
          // The finisher already went off on an earlier turn that left no enemy (see the header): Wings Sweep is the action.
          battle.performAction(nw, 'wings_sweep', 'skill', () => disappear(true))
          return
        }
        const holding = nwTurns < finishOnTurn
        const atFloor = () => party.get(nw).hp <= BREATH_COST_SHARE * party.get(nw).maxHp + EPSILON
        // The Breath becomes the finisher (BP_Explode) at 25% HP or less only with no Ardent Will left (`Castorice_Rank02_Count` <= 0).
        const finisherNext = () => atFloor() && ardent <= 0
        if (holding && finisherNext()) {
          // Holding with no launch left above the finisher: Claw Splits the Veil instead (no HP cost; E1 applies by the text).
          battle.performAction(nw, 'claw', 'skill', () => {
            battle.attack({ attacker: me, ability: 'MEMO_SKILL', parts: perEnemy(0, s.claw, true, { toughness: TOUGHNESS_BREATH }) })
          })
          if (present && final) disappear(false)
          return
        }
        battle.performAction(nw, 'breath', 'skill', () => {
          for (let i = 0; ; i++) {
            if (i >= MAX_BREATHS) throw new Error(`${me}'s Netherwing launched ${MAX_BREATHS} Breaths in one turn: the loop does not stop`)
            if (finisherNext()) {
              // Holding: stop above the finisher and keep the HP for a later turn.
              if (holding) return
              // The finisher: its cost first (LoseHP before the hit loop, floor 1: down to 1 HP), then its damage.
              party.consumeHp(nw, party.get(nw).hp - 1, me)
              launchBreath()
              if (!final && fieldCleared()) {
                // BP_OneMore_SkillChange: no enemy to damage and not the last turn: the turn ends, BP_Explode stays (Wings Sweep next).
                armed = true
                waveClearedSpd()
                return
              }
              // Wings Sweep as the one-more of the same attack, and it is gone.
              disappear(true)
              return
            }
            // E2: an Ardent Will pays instead of HP (no advance here: she was advanced at the summoning).
            if (ardent > 0) ardent -= 1
            else party.consumeHp(nw, BREATH_COST_SHARE * party.get(nw).maxHp, me)
            launchBreath()
            if (!final && fieldCleared()) {
              // The turn ends; Netherwing keeps its HP, Breath step, Territory and backup into the next wave.
              waveClearedSpd()
              return
            }
          }
        })
        if (present && final) disappear(false)
        westWind = 0
      }

      /** HP an ability takes: a share of each ally's current HP, never below 1 HP (see the header). */
      const consumeShare = (share: number, ids: readonly UnitId[]) => {
        for (const id of ids) {
          const hp = party.get(id).hp
          party.consumeHp(id, Math.min(share * hp, Math.max(0, hp - 1)), me)
        }
      }

      /** Below the maximum level (K15a): the Territory's RES PEN while Netherwing is on the field, on every ally's price. */
      const territoryBuffs = (): InjectedBuff[] => (present ? levelBuff('RES_PEN', territoryDelta, 'team', 'Castorice Lost Netherland') : [])

      return {
        actions: {
          basic: {
            kind: 'basic',
            canUse: () => true,
            use: () =>
              battle.performAction(me, 'basic', 'basic', () => {
                battle.gainSkillPoints(1)
                battle.attack({
                  attacker: me,
                  ability: 'BASIC',
                  parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC, hitSplit: BASIC_SPLIT }],
                })
              }),
          },
          skill: {
            kind: 'skill',
            canUse: () => true,
            use: () => {
              const enhanced = present
              battle.performAction(me, 'skill', 'skill', () => {
                if (!enhanced) {
                  consumeShare(SKILL_HP_SHARE, allies())
                  battle.attack({
                    attacker: me,
                    ability: 'SKILL',
                    parts: [
                      {
                        shape: 'blast',
                        scaling: s.skill,
                        adjacent: s.skillAdjacent,
                        hit: 0,
                        toughness: TOUGHNESS_SKILL,
                        adjacentToughness: TOUGHNESS_SKILL_ADJACENT,
                      },
                    ],
                  })
                  return
                }
                consumeShare(BONECLAW_HP_SHARE, allies())
                if (e2Pending) {
                  e2Pending = false
                  gainNewbud(E2_NEWBUD * NEWBUD_MAX)
                }
                battle.attack({
                  attacker: me,
                  ability: 'SKILL',
                  // Each part 30 toughness (60 in all); at E6 only Netherwing's part ignores weakness (ForceStanceDamage is added to
                  // Netherwing in Together_Phase01). E1 applies to both parts by the text; Fribbels prices Netherwing's part only.
                  parts: [
                    ...perEnemy(0, s.boneclawCastorice, false, { toughness: TOUGHNESS_BONECLAW_PART }),
                    ...perEnemy(1, s.boneclawNetherwing, true, { toughness: TOUGHNESS_BONECLAW_PART }),
                  ],
                })
              })
            },
          },
          ultimate: {
            kind: 'ultimate',
            canUse: () => !present && !party.get(me).downed && newbud >= NEWBUD_MAX - EPSILON,
            use: () =>
              battle.performAction(me, 'ultimate', 'ultimate', () => {
                const overflowPct = (Math.max(0, newbud - NEWBUD_MAX) / NEWBUD_MAX) * 100
                newbud = 0
                summon(1, overflowPct)
              }),
          },
        },

        quantities: {
          newbud: () => newbud,
          newbud_max: () => NEWBUD_MAX,
          newbud_full: () => newbud >= NEWBUD_MAX - EPSILON,
          netherwing: () => present,
          netherwing_hp: () => (present ? party.get(nw).hp : 0),
          netherwing_turns: () => (present ? nwTurns : 0),
          ardent_will: () => ardent,
          talent_stacks: () => talentStacks(),
        },

        attackerState: (enemy: UnitId) => {
          const { current, max } = battle.enemyHp(enemy)
          const buffs: InjectedBuff[] = [
            ...territoryBuffs(),
            ...levelBuff('DMG_PERCENT', talentStacks() * talentDelta, 'selfAndMemosprite', 'Castorice Talent DMG'),
          ]
          return {
            ...(buffs.length > 0 && { injectedBuffs: buffs }),
            characterConditionals: {
              memospriteActive: present,
              spdBuff: spdUp(),
              talentDmgStacks: talentStacks(),
              memoSkillEnhances: tier(),
              memoTalentHits: s.bounces,
              teamDmgBoost: holds(me),
              // Where the West Wind Dwells (B3): no stacks when locked.
              memoDmgStacks: westWindTrace ? Math.min(WEST_WIND_MAX, westWind) : 0,
              cyreneSpecialEffect: battle.cyreneEffect(me).active,
              e1EnemyHp50: e >= 1 && current / max <= 0.5 + EPSILON,
              e6Buffs: e >= 6,
            },
          }
        },

        // The Territory's RES PEN and Roar Rumbles the Realm's DMG reach every ally's price.
        teammateState: (attacker: Member): TeammateState => {
          const buffs = territoryBuffs()
          return {
            ...(buffs.length > 0 && { injectedBuffs: buffs }),
            characterConditionals: { memospriteActive: present, teamDmgBoost: holds(attacker.key) },
          }
        },

        onBattleStart: ({ techniques }) => {
          syncSpd()
          if (!techniques) {
            // Passive `OnEnterBattle` (priority -80): Technique's summon flag unset and wave 1 -> Newbud + 30% of max (param 3 of 140707).
            gainNewbud(NO_SUMMON_NEWBUD * NEWBUD_MAX)
            return
          }
          // Wail, Death's Herald: Netherwing with half of max Newbud as HP, then 40% of every other ally's current HP is consumed.
          summon(TECHNIQUE_NETHERWING_HP, 0)
          consumeShare(TECHNIQUE_HP_SHARE, allies())
        },
      }
    },
  }
}

export const Castorice: Kit = makeCastorice()
