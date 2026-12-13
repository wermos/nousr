import type { Battle, HitPart, Member } from '../battle/battle'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Silver Wolf LV.999 (game id 1506), on the Elation core (src/battle/elation.ts, docs/elation.md). NOT the original Silver Wolf
 * (1006, src/kits/silverWolf.ts). From the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1506 .gamedata-merged`, dump in
 * framework/kit-text-1506.txt) and Fribbels' `SilverWolfLv999.ts`
 * (vendor/hsr-optimizer/src/lib/conditionals/character/1500/SilverWolfLv999.ts). Elation, Imaginary.
 *
 * Her Ultimate is charged by "Hidden MMR", not energy (every ability gives +0 energy; the Talent: "After Hidden MMR reaches 60, can
 * activate Ultimate"). The kit has no energy bar (`maxEnergy` 0) and keeps Hidden MMR itself: max 60, overflowing by 240, so at most 300
 * (Fribbels' cap with no Aeon Aha). IN-GAME CHECK: the 50% energy a Memory of Chaos fight starts with gives her no Hidden MMR, and ERR,
 * hits taken and allies' energy do not fill it.
 *
 * Abilities (Fribbels' hit indexes in brackets)
 * - Basic ATK (One Punch!): +1 Skill Point, 100% ATK to one enemy (110% at E3), toughness 30 [BASIC 0].
 * - Skill (Trigger Happy): -1 Skill Point, gains 5 Punchline, then 160% ATK to all enemies (176% at E3), toughness 30 each [SKILL 0].
 * - Talent (I Carry, We Win):
 *   - Hidden MMR: "When gaining Punchline, Silver Wolf LV.999 gains an equal amount": every team Punchline gain (`punchlineChanged`
 *     reason 'gain', any source: Aha's refill, the battle start's, Pearl's Archetype's 60 included; IN-GAME CHECK). Each point is +0.4%
 *     CRIT Rate, past 100% +0.8% CRIT DMG instead (0.44% / 0.88% at E5): Fribbels' `hiddenMmr` switch does that conversion itself.
 *   - While she holds Certified Banger, Basic ATK and Skill also deal 40% Imaginary Elation DMG (44% at E5) to the attacked enemies,
 *     priced with her Certified Banger as the Punchline count [BASIC 1, SKILL 1 with `certifiedBanger`, `certifiedBangerStacks`].
 *   - Godmode Player (below): cannot use the Ultimate; Enhanced Basic ATK and Enhanced Elation Skill; after 3 Enhanced Basic ATKs she
 *     exits and Hidden MMR is cleared (E1: 20% kept).
 * - Ultimate (God Mode: ON!), needs Hidden MMR >= 60, not in Godmode: enters "Godmode Player" and advances her action by 100%. It spends
 *   60 Hidden MMR, the overflow kept (`Skill03_Phase02`: SPNeed 60; the overflow is saved, zeroed and re-added through
 *   `SilverWolf999_00_ModifySP`, framework review-sw999-1506-2026-12-08 item 3); the rest is cleared on exit. IN-GAME CHECK. It deploys the Zone:
 *   while she holds Certified Banger, every Skill Point an ally consumes (`skillPointsChanged` delta < 0, Sparxie's Thrill offsets
 *   included) has a chance to trigger one "Top Loot Box". The chance starts at 100% and after each trigger becomes 20% of what it was;
 *   the Enhanced Elation Skill resets it. The kit carries the exact distribution of the number of triggers since the last reset
 *   (`LootBoxOdds`) and deals each consumption's expected box.
 * - Top Loot Box: 90% Imaginary Elation DMG (99% at E5) split evenly among all enemies, priced with her Certified Banger [UNIQUE 0,
 *   whose multiple Fribbels gives per enemy as 90% / enemies], toughness 30 each (the box abilities' 0/30/0); with one of three effects:
 *   "Big Flipping Sword", True DMG of 20% of this box's damage to the enemy with the highest HP after the damage (`Battle.highestHpAmong`,
 *   `dealFlatDamage`); "Kaboom Eggsplosion", 2 Skill Points, and "Funky Munch Bean", 3 Punchline (so 3 Hidden MMR), both given before the
 *   box's damage (the configs' task order). Not an action of hers:
 *   the damage is booked where it happens. Which effect (`LootBoxDraw`, framework ledger 73): the template
 *   `SilverWolf999_00_RollItemIndex` (`Avatar_SilverWolf999_00_Ability.json`; run by Zone boxes via `Avatar_SilverWolf999_00_Item_Insert`
 *   and by the Enhanced Basic ATK's boxes via `SilverWolf999_00_Skill11_TriggerNextItemReady`) keeps battle-long weights `Item1Chance`
 *   (Sword), `Item2Chance` (Kaboom), `Item3Chance` (Bean) (`Avatar_SilverWolf999_00_Config.json`, no initial value). Each roll multiplies
 *   Kaboom's by 10 at Skill Points <= 1, 0.0009999999 at the cap, 0.1 at 4 or more (else 1), and Bean's by 10 at Hidden MMR < 60,
 *   0.0009999999 at >= MaxSpecialSP + MaxExtraSpecialSP (300), 0.1 at >= 120 (else 1); draws with chance weight / sum (`RandomConfig`);
 *   then the drawn item's weight x0.01 and the other two are set to 1. In game (I1 video, 36 boxes): no item twice in a row, no Kaboom at
 *   full Skill Points, Kaboom 3 of 4 at 1 Skill Point. The kit carries the exact distribution of the three weights over the boxes so far
 *   (a box that triggered with chance p updates it with weight p) and deals each box's expected effect. Skill Points and Hidden MMR
 *   are the expected values at the box. With the Monte Carlo option (`Battle.random`, local fork 2026-12-09) the effect is drawn per
 *   box instead (`LootBoxDraw.drawWith`: the item from its chance given a trigger; the trigger itself stays expected value).
 *   Nothing sets the weights before the battle's first roll (the full datamine at 957e082: only this template reads or writes them; the
 *   config declares them with ReadInfo None, i.e. 0; no OnStart / OnBattleStart / passive OnCreate / global template / Technique task
 *   touches them), so that roll draws with all three at 0. It is read as uniform, 1/3 each (the user's reading: one Sword and one
 *   probable Bean seen as first boxes); after it the item drawn has weight 0 x 0.01 = 0 and cannot come next.
 *   IN-GAME CHECK: the first rolled box of a battle is uniform over Sword / Kaboom / Bean (seen: 1 Sword, 1 probable Bean).
 * - Enhanced Basic ATK (Bonus Stage: alpha-Wolf Instant), in Godmode, policy action `basic`: no Skill Point. 240% ATK (264% at E3) in 100
 *   bounces on random enemies (toughness 30 in all, spread like the damage), 3 Top Loot Boxes, then a Final Hit of 100% (110% at E3)
 *   split evenly among all enemies (toughness 30 each). Its DMG is Elation DMG at the same multiples (Talent), and +15% per 60 Hidden
 *   MMR held, at most +30%. Fribbels prices bounces and Final Hit as one Elation hit of (240% + 100%) / enemies x that factor, with
 *   Certified Banger as Punchline [BASIC 0 with `godmodePlayer`, `hiddenMmr`]; the parts here are the text's shapes priced from it
 *   (the price per 100%, without the factor).
 *   The Hidden MMR factor (SW4, framework ledger 98): on EVERY hit she deals during the use, not only the bounces and the Final Hit:
 *   the 3 boxes too, and the hits other kits make her deal in it (Yao Guang's Great Boon, Pearl's proc). Config:
 *   `_M_SilverWolf999_00_IsDuringSkill11`, on her from `Skill11_Entry` to the end of `Skill11_End_Phase02` (after a kill-all, until
 *   her turn ends: `MAvatar_SilverWolf999_00_Ultra` OnPhase2 / OnInsertActionFinish), `OnBeforeHitAll` (every hit its owner deals) ->
 *   `ModifyDamageData` `Attacker_BaseDamageMultiRatio` = 1 + 0.15 x min(2, floor(CurScore / 60)) when CurScore >= 60. The Great Boon
 *   (`G_MAvatar_YaoGuang_00_Passive_ToMember`, OnAfterAttack) and Pearl's proc (`MAvatar_Pearl_00_Skill04_Buff`, OnAfterAttack) are dealt
 *   with the attacking ally as attacker, so in her Enhanced Basic ATK they are her hits. KC3 recording (2026-12-07): box = 0.900 x the
 *   Final Hit at x1.3 (two uses); the Great Boon 1.42 x Fribbels' price = x1.3 with the members' 1.09; the Sword's True DMG is 20% of
 *   the box with the factor (True DMG not scaled again). Here: `Battle.scaleActionDamage` for the action (its body and its `actionUsed`
 *   reactions), read at each attack. Sparxie and Aha deal no hits as her (Sparxie's config has no damage task on allies' modifiers;
 *   an Aha Instant is a turn of its own).
 *   No Talent 40% hit by default (see the config note below); with the kit option `enhanced_basic_talent_hit` it reaches every enemy
 *   (all are attacked) [BASIC 1], once per completed use, with the Final Hit (and takes the factor: a hit of hers in the use).
 *   Order (`Avatar_SilverWolf999_00_Skill11_*`, template `SilverWolf999_00_Skill11_Shoot`): bounce segments of ceil(bounce total / box
 *   total) while more than one box is left, else every bounce left, each followed by a box: 34 / box / 34 / box / 32 / box, then the
 *   Final Hit (`Skill11_End_Phase02`, which also spends the use: UltraAttackCount - 1). Each segment and each box is its own attack.
 *   CONFIG vs TEXT / FRIBBELS: the Enhanced Basic ATK's config deals no Talent 40% hit at all (its only damage tasks: the bounces in
 *   `SilverWolf999_00_Skill11_SingleShoot`, the boxes, the Final Hit; the Talent multiplier is used only in Skill01 / Skill02, and no
 *   passive or listener adds it: framework review-sw-kill-turn.md SWK-R1). The text's second sentence ("the Enhanced Basic ATK's
 *   ability DMG changes to Elation DMG") is the `ElationEchoPoint` switch on those tasks. Fribbels adds the Talent hit to BASIC whenever
 *   Certified Banger is held (one generic hit list). The kit follows the config: kit option `enhanced_basic_talent_hit`
 *   (schema/kit-options/1506.schema.json), default false; true is Fribbels' reading. The user decides after IN-GAME CHECK KC3.
 *   The Hidden MMR factor is read at each attack: segment, box, Final Hit, Great Boon (`OnBeforeHitAll` reads it per hit).
 * - Kill continuation (Enhanced Basic ATK text: "When dealing fatal damage to all enemies on the field, this ability ends. After attackable
 *   enemy targets appear, gains 1 extra turn and uses this ability again based on the remaining number of bounces and Top Loot Box
 *   triggers. The first time this effect triggers in each turn, extends the duration of all buffs on this unit by 1 turn."). Decoded:
 *   - The check (`SilverWolf999_00_Skill11_DamagePerformFinishOnKillAll`) runs after every bounce segment and after every box: no enemy
 *     left that is not held by the HP lock of a phase change (`MCommon_LockHPThresholdReached_Mark`). Here: the field is empty (the
 *     engine's limbo covers deaths and phase changes). Bounces stop when no enemy is alive (`ByHaveEnemyAlive`): the unfired ones stay
 *     (`Battle.bouncesLeft`). An enemy held by its HP lock is alive and still a bounce target (`Bounce_SelectTarget`: HP > 0; the
 *     engine keeps it among a bounce's targets, its hits wasted), so the segment's bounces go on and are spent.
 *   - The ability then ends (`SilverWolf999_00_Skill11_QuitOnKillAll`): no further box, no Final Hit, no use spent; the bounces and
 *     boxes left are kept (`Skill11_Shoot_LeftCount` / `Skill11_Item_LeftCount`). Godmode cannot end while it waits
 *     (`TAvatar_SilverWolf999_CheckUltraEnd`). The turn in progress ends with it (seen in I1: Pearl's +60 Punchline left at the wipe).
 *   - Buff extension: every buff on her with turns left (> 0) gets +1 (`Remodifier` StatusTypeMask Buff, LifeTime > 0: + 1), once per
 *     turn of hers (`_M_SilverWolf999_00_Skill11_AddBuffLifetime_CD`, removed OnPhase1).
 *   - The extra turn (`_M_SilverWolf999_00_IsStackingSkill11Succession`): an inserted action (`TurnInsertAction`, Character_ChainSkill)
 *     as soon as an attackable enemy stands: on a new wave (OnWaveMonster), the HP lock's removal (the phase change done), another
 *     unit's inserted ability finishing (Pure Fiction's reinforcement insert, a phase change's insert), a custom event. Lost if a turn
 *     is allowed first (OnListenAllowAction). Here: the engine's `fieldSettled` after the action (the next wave, the reinforcements, a
 *     boss's next phase and its entry actions are on the field), the extra turn queued before any other turn; a kill-all still waiting
 *     at the next turn start is dropped and the use in progress is forgotten (the next Enhanced Basic ATK is a fresh one). Her extra
 *     turns already queued come first (IN-GAME CHECK: the insert priority against them is not decoded); downed, the continuation is
 *     gone. E2's extra turn waits while a kill-all waits (`SilverWolf999_00_Rank02InsertRetarget`) and comes after the continuation.
 *   - The continuation (`_M_SilverWolf999_00_IsSkill11Succession`, `Skill11_Entry`): the Enhanced Basic ATK again (Godmode turns use it:
 *     `_M_SilverWolf999_00_AutoSkill11`; her Skill is not usable in it), with the totals set to what was left (so its segments are
 *     ceil(left / boxes left)); with no box left, only the Final Hit. Action name `alpha_wolf_instant_continued`. It can end early again.
 * - Elation Skill (Pro-Gamer Move), outside Godmode: gains 15 Hidden MMR. No damage.
 * - Enhanced Elation Skill (Honkai-DMG Demo), in Godmode: 6 instances of 90% Imaginary Elation DMG (94.5% / 99% with E3 / E3+E5) on
 *   random enemies, toughness 30 each, priced with the Punchline taken into account [ELATION_SKILL 0, `punchlineStacks`]; then the
 *   Top Loot Box chance goes back to 100%.
 * - Technique (This? Absolute Meta!): with her technique on, one Top Loot Box at the start of each wave ("1 instance of "Top Loot Box"
 *   from "Funky Munch Bean" is triggered at the start of each wave"), with a fixed 99 Certified Banger. It is
 *   always a Funky Munch Bean, with no roll (`Avatar_SilverWolf999_00_MazeSkill_Insert` -> the box damage + `SilverWolf999_00_Item3_AfterBox`;
 *   the I1 video: +3 Punchline, no Sword), so it leaves the roll's weights alone. Its damage is the Zone box's [UNIQUE 0, split over
 *   the enemies, Toughness 30] priced with that fixed 99 Certified Banger, dealt outside any action as an attack of its own
 *   (`Battle.techniqueAttack`; battle start: queued at battle entry; I1: entry total 71,831 in game vs 75,984 in the sim with
 *   Sparxie's Technique hit, ledger 178). Every wave, every mode (local fork, 2026-12-09, user decision): `Avatar_SilverWolf999_00_SkillMazeInLevel` adds
 *   `StageAbility_Maze_Silwolf_Modifier`, which nothing removes, and its `OnEnterBattle` callback (run at every wave entry, DESIGN.md
 *   "Techniques at later waves") inserts the box with no wave predicate. Seen in Pure Fiction (I1: boxes at the wave-2 and wave-3
 *   entries, +3 Punchline at 2:49). Memory of Chaos waves get it too (the data; IN-GAME CHECK SW999-T1 for MoC); Apocalyptic Shadow
 *   stages have one wave. Battle start: given in `onBattleStart`; a later wave: at its entry (`waveStarted`), or, when the wave
 *   starts inside an Aha Instant, right after it (the box is an inserted ability; I1's wave-2 box came after Instant A2), so that
 *   Instant neither takes it into account nor consumes it. Not while she is downed.
 *
 * Traces (B1 to B3 in the text's order)
 * - False Ending Speedrun (B1): Elation +50% at 160 SPD, +2% per SPD above, up to 100 above. Fribbels' `spdToElation` converts it.
 * - True Ending Unlocked (B2): when she uses an Elation Skill (either) with 20 or more Punchline taken into account, +20 Hidden MMR
 *   (+40 at 40 or more). Read as the skill begins.
 * - Secret Level Maxed (B3): after entering Godmode, +20 Hidden MMR.
 *
 * Eidolons (Fribbels' keys in brackets)
 * - E1: enemies in the Zone take +20% DMG [`e1Vulnerability`, for the whole team while she is in Godmode]; on exiting Godmode 20% of
 *   Hidden MMR is kept (the config's rounding: MMR - ceil(0.8 x MMR)).
 * - E2: after entering Godmode, every buff on her lasts 1 more turn (each modifier on her that is not a debuff and has turns left > 0); in
 *   the current Godmode, every 120 Hidden MMR gained (the amount held on entering included) gives her 1 extra turn and 1 more Enhanced
 *   Basic ATK use. IN-GAME CHECK: a use regained while none has been spent yet still adds one.
 * - E3 / E5: ability levels (the numbers above).
 * - E4: Honkai-DMG Demo takes 5 times more Punchline into account [`e4PunchlineBoost`; Fribbels multiplies it].
 * - E6: Elation DMG during Enhanced Basic ATK merrymakes +50% [`e6Merrymake`]; Absolute Weakness: all enemies' All-Type RES to 0
 *   [`e6ResPen`, whole team]. Its All-Type Weakness (toughness against every element) is NOT MODELLED: use `weaknesses: 'all'`.
 *
 * Where game text and Fribbels differ, and which the kit follows:
 * - "+15% of the original DMG per 60 Hidden MMR" is "DMG dealt during Enhanced Basic ATK": Fribbels applies it to the bounce + Final
 *   Hit only, not to the boxes during it, nor to the Great Boon (nor to the optional Talent hit). The kit follows the config and the
 *   KC3 recording: every hit she deals during it (SW4, above).
 * - Fribbels makes the Enhanced Basic ATK Elation DMG whether or not she holds Certified Banger; the text's sentence follows "While
 *   holding Certified Banger". The kit follows Fribbels (it has no price for the non-Elation form). IN-GAME CHECK.
 * - Fribbels prices the Talent hit of the Enhanced Basic ATK on one enemy; with `enhanced_basic_talent_hit` the kit deals it to all
 *   (the text's "attacked enemy targets").
 *
 * IN-GAME CHECK notes (also framework/validation/assumptions.md):
 * - The Ultimate spends 60 Hidden MMR (read it just before and just after); the MoC 50% energy start gives none.
 * - Every Punchline gain counts for Hidden MMR, including Aha's refill and Pearl's Archetype's 60 (which is removed after).
 *  * - A new Ultimate (a new Zone) starts the Top Loot Box chance at 100% again; only Honkai-DMG Demo resets it inside one Zone.
 * - The 3 boxes of the Enhanced Basic ATK always trigger (no chance, no Certified Banger needed) and do not lower the Zone's chance.
 * - "Kaboom Eggsplosion" recovers its 2 Skill Points during the Enhanced Basic ATK too ("cannot recover Skill Points" read as its own +1).
 * - The Enhanced Basic ATK's 3 boxes come after each bounce segment (34 / 34 / 32), from the config; settled.
 * - SW4: Pearl's proc dealt after her Enhanced Basic ATK takes the Hidden MMR factor (config: her hit while the modifier is on her; KC3
 *   showed it for the Boxes and the Great Boon only). Break / Super Break DMG her Enhanced Basic ATK triggers does not (the engine's
 *   Break DMG is not an `attack`; whether `OnBeforeHitAll` sees Break DMG is not decoded).
 * - Kill continuation: an enemy held by its phase change's HP lock takes the rest of the segment's bounces (they are spent; decoded);
 *   a barrier's HP floor and a Voracity revive keep the enemy on the field, so they end nothing (KC4). The buff extension was not
 *   visible on the hourglass buff in I1 (KC2). The Zone box held for a new target waits until the next turn starts at most. A summon
 *   that leaves with its summoner leaves at `settle`, so a wipe whose last kill is the summoner is seen only if its summons are down
 *   too (KC6: whether the game's check counts them is not decoded).
 *
 * KNOWN APPROXIMATIONS (DESIGN.md, "Known approximations"): Punchline is an expected value (Sparxie's gifts, the boxes), so Hidden MMR
 * is one too, and its thresholds (60 for the Ultimate, 60 / 120 for the Enhanced Basic ATK's bonus, 20 / 40 for True Ending, 120 for
 * E2) are taken on the expected value.
 *
 * - Zone Top Loot Box "If the target is defeated before it triggers, it will instead trigger on a newly entering enemy target" (the box is an
 *   inserted ability, `Avatar_SilverWolf999_00_Item_Insert`; on abort `_M_SilverWolf999_00_ItemInsertCheck` inserts it again on
 *   OnWaveMonster etc.): a box that finds no enemy standing (the triggering action already took the whole field) is held and dealt
 *   when attackable enemies appear (`fieldSettled`); dropped at the next turn start or outside Godmode. Other boxes are dealt at the
 *   Skill Point's consumption, not after the action as the game's insert is (KNOWN APPROXIMATION).
 *
 * NOT MODELLED:
 * - Crowd Control immunity in Godmode (allies are never crowd-controlled in NouSR).
 * - Aeon Aha's "Faces of Elation" ascension (Hidden MMR cap 360 / 999, +40% CRIT DMG): no kit for 1511.
 * - Ability levels below the maximum (no level table for 1506): the kit runs at its eidolon's maximum levels.
 */

const MMR_FOR_ULT = 60
const MMR_CAP = 300
const SKILL_PUNCHLINE = 5
const PRO_GAMER_MMR = 15
const TRUE_ENDING_STEP = 20
const SECRET_LEVEL_MMR = 20
const ENHANCED_USES = 3
const ENHANCED_BOUNCES = 100
const ENHANCED_LOOT_BOXES = 3
const MMR_DMG_PER = 60
/** The Hidden MMR step of the box roll's Bean factor (`SilverWolf999_00_RollItemIndex`; Skill11 param 5). */
const BEAN_MMR_STEP = 60
const MMR_DMG_STEP = 0.15
const MMR_DMG_MAX_STACKS = 2
const HONKAI_INSTANCES = 6

/** After a Top Loot Box triggers, the next chance is this share of the current one. */
export const LOOT_BOX_NEXT_CHANCE = 0.2
const SWORD_SHARE = 0.2
const KABOOM_SKILL_POINTS = 2
const FUNKY_PUNCHLINE = 3
/** The Technique's Top Loot Box is dealt "with a fixed 99 Certified Banger" (kit text 150607). */
const TECHNIQUE_BOX_CB = 99

const E1_RETAIN = 0.2
const E2_MMR_STEP = 120

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 30
const TOUGHNESS_ENHANCED_BOUNCES = 30
const TOUGHNESS_ENHANCED_FINAL = 30
const TOUGHNESS_HONKAI_INSTANCE = 30
const TOUGHNESS_LOOT_BOX = 30

/** Ability numbers by eidolon: the in-game Lv6/Lv7 (Basic ATK), Lv10/Lv12 lines, and Fribbels' Lv11 for the Elation Skill. */
export function silverWolfLv999Scalings(eidolon: number) {
  const e3 = eidolon >= 3 // Skill +2, Basic ATK +1, Elation Skill +1
  const e5 = eidolon >= 5 // Ultimate +2, Talent +2, Elation Skill +1
  return {
    basic: e3 ? 1.1 : 1.0,
    enhancedBounces: e3 ? 2.64 : 2.4,
    enhancedFinal: e3 ? 1.1 : 1.0,
    skill: e3 ? 1.76 : 1.6,
    lootBox: e5 ? 0.99 : 0.9,
    talent: e5 ? 0.44 : 0.4,
    honkai: e3 && e5 ? 0.99 : e3 || e5 ? 0.945 : 0.9,
  }
}

/** The Enhanced Basic ATK's factor for Hidden MMR held: +15% per 60, at most 2 times (as Fribbels computes it). */
export const mmrDamageFactor = (mmr: number): number => 1 + MMR_DMG_STEP * Math.min(MMR_DMG_MAX_STACKS, Math.floor(mmr / MMR_DMG_PER))

/** True Ending Unlocked: Hidden MMR for the Punchline taken into account by an Elation Skill. */
export const trueEndingMmr = (punchline: number): number => (punchline >= 2 * TRUE_ENDING_STEP ? 40 : punchline >= TRUE_ENDING_STEP ? 20 : 0)

/**
 * The Zone's Top Loot Box chance in expected value: the exact distribution of k, the number of triggers since the last reset (the chance
 * is then 0.2^k). `draw` is one Skill Point consumed (or a fraction `weight` of one): it returns the chance that it triggered a box.
 */
export class LootBoxOdds {
  private dist = new Map<number, number>([[0, 1]])

  reset(): void {
    this.dist = new Map([[0, 1]])
  }

  /** The chance the next Skill Point consumed triggers a box. */
  get chance(): number {
    let p = 0
    for (const [k, w] of this.dist) p += w * LOOT_BOX_NEXT_CHANCE ** k
    return p
  }

  draw(weight = 1): number {
    if (!(weight >= 0 && weight <= 1)) throw new Error(`LootBoxOdds.draw needs a weight in [0, 1], got ${weight}`)
    const next = new Map<number, number>()
    const add = (k: number, w: number) => {
      if (w > 1e-15) next.set(k, (next.get(k) ?? 0) + w)
    }
    let p = 0
    for (const [k, w] of this.dist) {
      const c = LOOT_BOX_NEXT_CHANCE ** k
      p += w * c
      add(k + 1, w * c * weight)
      add(k, w * (1 - c * weight))
    }
    this.dist = next
    return p * weight
  }
}

/** The Top Loot Box effects, in `RandomConfig`'s `OddsList` order (Item1Chance, Item2Chance, Item3Chance). */
export type LootBoxShares = { sword: number, kaboom: number, bean: number }

/** `SilverWolf999_00_RollItemIndex`'s factor on Kaboom's weight at `sp` Skill Points (cap `cap`). */
export function kaboomFactor(sp: number, cap: number): number {
  if (sp <= 1 + 1e-9) return 10
  if (sp >= cap - 1e-9) return 0.0009999999
  return sp >= 4 - 1e-9 ? 0.1 : 1
}

/** Its factor on Funky Munch Bean's weight at `mmr` Hidden MMR (60 = Skill11 param 5; 300 = MaxSpecialSP + MaxExtraSpecialSP). */
export function beanFactor(mmr: number): number {
  if (mmr < BEAN_MMR_STEP - 1e-9) return 10
  if (mmr >= MMR_CAP - 1e-9) return 0.0009999999
  return mmr >= 2 * BEAN_MMR_STEP - 1e-9 ? 0.1 : 1
}

/** `LootBoxDraw`'s merge key of a weight triple. */
const weightKey = (w: readonly [number, number, number]): string => `${w[0].toPrecision(12)},${w[1].toPrecision(12)},${w[2].toPrecision(12)}`

/**
 * The Top Loot Box roll in expected value: the exact distribution of the three persistent weights (Sword, Kaboom, Bean), which start at
 * 0. `draw(p, sp, cap, mmr)` is one box that triggered with chance `p`: it returns each effect's chance (times p) and updates the
 * distribution (unchanged with chance 1 - p).
 */
export class LootBoxDraw {
  // `key`: the weights to 12 significant digits, the identity two states merge on (kept with the state, so a state carried over
  // unchanged is not keyed again: perf-2026-12.md).
  private states: { w: [number, number, number], p: number, key: string }[] = [{ w: [0, 0, 0], p: 1, key: weightKey([0, 0, 0]) }]

  draw(p: number, sp: number, cap: number, mmr: number): LootBoxShares {
    if (!(p >= 0 && p <= 1 + 1e-12)) throw new Error(`LootBoxDraw.draw needs a chance in [0, 1], got ${p}`)
    const next = new Map<string, { w: [number, number, number], p: number, key: string }>()
    const add = (w: [number, number, number], q: number, known?: string) => {
      if (!(q > 1e-15)) return
      const key = known ?? weightKey(w)
      const at = next.get(key)
      if (at === undefined) next.set(key, { w, p: q, key })
      else at.p += q
    }
    const out = [0, 0, 0]
    const kf = kaboomFactor(sp, cap)
    const bf = beanFactor(mmr)
    for (const state of this.states) {
      add(state.w, state.p * (1 - p), state.key)
      const w: [number, number, number] = [state.w[0], state.w[1] * kf, state.w[2] * bf]
      const sum = w[0] + w[1] + w[2]
      // All weights 0 (the battle's first roll: nothing sets them before it): read as uniform, 1/3 each (IN-GAME CHECK in the header).
      const chances = sum > 0 ? w.map((x) => x / sum) : [1 / 3, 1 / 3, 1 / 3]
      for (let i = 0; i < 3; i++) {
        const c = chances[i]!
        if (!(c > 0)) continue
        out[i]! += state.p * p * c
        add(w.map((x, j) => (j === i ? x * 0.01 : 1)) as [number, number, number], state.p * p * c)
      }
    }
    this.states = [...next.values()]
    return { sword: out[0]!, kaboom: out[1]!, bean: out[2]! }
  }

  /**
   * The Monte Carlo option (local fork, 2026-12-09; DESIGN.md "Random targets on crowds"): the same box with its effect DRAWN by the
   * uniform number `u` in [0, 1) (`Battle.random`). Whether the box triggered stays expected value (chance `p`, as the Zone's odds do).
   * The item, if it did, is drawn from its chance given a trigger (each weight state's chances, weighted by the state's probability:
   * `draw`'s shares / p); the distribution then becomes "unchanged with 1 - p" plus "item i rolled with p", each state's share of the
   * latter weighted by its own chance of i. Returns `p` on the drawn item and 0 on the others. Averaged over `u`, its shares and the
   * distribution it leaves are `draw`'s (test: the mean over a grid of draws).
   */
  drawWith(p: number, sp: number, cap: number, mmr: number, u: number): LootBoxShares {
    if (!(p >= 0 && p <= 1 + 1e-12)) throw new Error(`LootBoxDraw.drawWith needs a chance in [0, 1], got ${p}`)
    if (!(u >= 0 && u < 1)) throw new Error(`LootBoxDraw.drawWith needs a uniform number in [0, 1), got ${u}`)
    const kf = kaboomFactor(sp, cap)
    const bf = beanFactor(mmr)
    const rolled = this.states.map((state) => {
      const w: [number, number, number] = [state.w[0], state.w[1] * kf, state.w[2] * bf]
      const sum = w[0] + w[1] + w[2]
      return { state, w, chances: sum > 0 ? w.map((x) => x / sum) : [1 / 3, 1 / 3, 1 / 3] }
    })
    // The item's chance given a trigger, over the states; the item i with u in its slice (the last one with a chance takes any rounding).
    const marginal = [0, 1, 2].map((i) => rolled.reduce((a, r) => a + r.state.p * r.chances[i]!, 0))
    const total = marginal[0]! + marginal[1]! + marginal[2]!
    let item = -1
    let acc = 0
    for (let i = 0; i < 3; i++) {
      if (!(marginal[i]! > 0)) continue
      item = i
      acc += marginal[i]! / total
      if (u < acc) break
    }
    if (item < 0) throw new Error('LootBoxDraw.drawWith: no item has a chance')
    const next = new Map<string, { w: [number, number, number], p: number, key: string }>()
    const add = (w: [number, number, number], q: number, known?: string) => {
      if (!(q > 1e-15)) return
      const key = known ?? weightKey(w)
      const at = next.get(key)
      if (at === undefined) next.set(key, { w, p: q, key })
      else at.p += q
    }
    for (const { state, w, chances } of rolled) {
      add(state.w, state.p * (1 - p), state.key)
      const c = chances[item]!
      if (c > 0) add(w.map((x, j) => (j === item ? x * 0.01 : 1)) as [number, number, number], (p * state.p * c) / marginal[item]!)
    }
    this.states = [...next.values()]
    return { sword: item === 0 ? p : 0, kaboom: item === 1 ? p : 0, bean: item === 2 ? p : 0 }
  }
}

/** Hidden MMR is kept rounded to 1e-9, so that a sum of expected values that should be 120 is 120 for the thresholds. */
const tidy = (x: number): number => Math.round(x * 1e9) / 1e9

/** Kit options (schema/kit-options/1506.schema.json). */
export interface SilverWolfLv999Options {
  /**
   * Whether the Enhanced Basic ATK also deals the Talent's 40% Elation DMG to every enemy (once per completed use, with the Final Hit).
   * Default false: the ability config has no such hit (framework review-sw-kill-turn.md SWK-R1; docs/in-game-checks.md KC3). True is
   * Fribbels' reading (its BASIC hit 1 whenever Certified Banger is held). The user decides after the in-game check.
   */
  enhancedBasicTalentHit?: boolean
}

export const SilverWolfLv999: Kit = makeSilverWolfLv999()

export function makeSilverWolfLv999(options: SilverWolfLv999Options = {}): Kit {
  const enhancedBasicTalentHit = options.enhancedBasicTalentHit ?? false
  return {
    characterId: '1506',
    path: 'Elation',
    element: 'Imaginary',
    maxEnergy: 0,
    abilityVersions: [0],
    levelsModelled: { abilities: [], majorTraces: [1, 2, 3] },

    create(battle: Battle, self: Member): KitInstance {
      const { timeline, party, elation } = battle
      const { modifiers } = timeline
      const me = self.key
      const e = self.eidolon
      const s = silverWolfLv999Scalings(e)
      const lv = levelsOf(self)
      const speedrun = lv.major(1)
      const trueEnding = lv.major(2)
      const secretLevel = lv.major(3)

      let mmr = 0
      let godmode = false
      let enhancedLeft = 0
      /** E2: Hidden MMR gained in the current Godmode (the amount held on entering included), and the extra turns given for it. */
      let e2Gained = 0
      let e2Given = 0
      const odds = new LootBoxOdds()
      const roll = new LootBoxDraw()
      /**
       * The Enhanced Basic ATK use in progress, kept when "fatal damage to all enemies" ended it early (`Skill11_Shoot_LeftCount` /
       * `Skill11_Item_LeftCount`): the bounces and Top Loot Boxes left for the continuation. Undefined between uses.
       */
      let progress: { shots: number, boxes: number } | undefined
      /** A kill-all is waiting for attackable enemies to appear (`_M_SilverWolf999_00_IsStackingSkill11Succession`). */
      let continuationWaiting = false
      /** The continuation was granted as an extra turn: how many of her extra turns queued before it come first. */
      let continuationQueued: { ahead: number } | undefined
      /** Her turn in progress is the continuation (`_M_SilverWolf999_00_IsSkill11Succession`). */
      let inContinuation = false
      /** The buff extension has been given in her turn in progress (`_M_SilverWolf999_00_Skill11_AddBuffLifetime_CD`). */
      let extendedThisTurn = false
      /** Kill-alls so far (each one a continuation asked for). */
      let kills = 0
      /** Zone Top Loot Boxes that found no enemy standing, each with its chance: dealt when attackable enemies appear. */
      const heldBoxes: number[] = []

      const alive = () => !party.get(me).downed
      const holdsCb = () => elation.holdsCertifiedBanger(me)

      const e2Check = () => {
        // `SilverWolf999_00_Rank02InsertRetarget` does not insert while a kill-all waits (`_M_SilverWolf999_00_IsStackingSkill11Succession`);
        // it retries after it (OnListenAfterAction / OnWaveMonster): here right after the continuation is granted (`fieldSettled`).
        if (e < 2 || !godmode || continuationWaiting) return
        const due = Math.floor(e2Gained / E2_MMR_STEP)
        while (e2Given < due) {
          e2Given += 1
          enhancedLeft += 1
          battle.grantExtraTurn(me)
        }
      }

      const gainMmr = (n: number) => {
        if (!(n > 0) || !alive()) return
        const before = mmr
        mmr = tidy(Math.min(MMR_CAP, mmr + n))
        if (godmode) {
          e2Gained = tidy(e2Gained + (mmr - before))
          e2Check()
        }
      }

      // Talent: Hidden MMR for every Punchline the team gains.
      timeline.bus.on('punchlineChanged', (ev) => {
        if (ev.reason === 'gain') gainMmr(ev.delta)
      })

      /**
       * One Top Loot Box at `p` (its chance of having triggered): its damage, then the expected random effect. A Zone box is an attack of
       * its own with chance p (`AttackSpec.chance` / `standalone`: a tally state counts it as p of one attack, apart from the action that
       * spent the Skill Point; coordinator T2, K3); the Enhanced Basic's boxes are part of that attack (`standalone` false).
       */
      /** The Certified Banger the Technique's box is priced with while it is dealt (`TECHNIQUE_BOX_CB`); undefined otherwise. */
      let techniqueBoxCb: number | undefined
      const lootBox = (p: number, standalone: boolean) => {
        if (!(p > 1e-15)) return
        // Which effect, in expected value (header: `LootBoxDraw`); the shares already carry the box's chance p. The roll comes first
        // (the item is chosen before the box's phase), and Kaboom Eggsplosion's 2 Skill Points and Funky Munch Bean's 3 Punchline are
        // given BEFORE the box's damage (`Item2_Phase02` / `Skill11_Item2_Phase02`: `ModifyTeamBoostPoint` before the damage tasks;
        // `SilverWolf999_00_Item3_AfterBox` / `Skill11_Item3_Phase02`: the +3 Punchline task before them; framework
        // review-sw999-1506-2026-12-08 item 2), so a Bean box's own hit already has the +3 Hidden MMR (CRIT, the Enhanced Basic factor).
        // With the Monte Carlo option the effect is drawn (`LootBoxDraw.drawWith`); the trigger odds stay expected value.
        const share = battle.random === undefined
          ? roll.draw(p, battle.skillPoints, battle.skillPointCap, mmr)
          : roll.drawWith(p, battle.skillPoints, battle.skillPointCap, mmr, battle.random.uniform())
        if (share.kaboom > 0) battle.gainSkillPoints(KABOOM_SKILL_POINTS * share.kaboom, me)
        // `share.bean` is the chance a Bean box happened (the trigger's chance x the item's), so the gain is that share of one event.
        if (share.bean > 0) elation.gainPunchline(FUNKY_PUNCHLINE * share.bean, me, share.bean)
        const ids = battle.enemies.ids
        const dealt = battle.attack({
          attacker: me,
          ability: 'UNIQUE',
          parts: [{ shape: 'aoe', scaling: (s.lootBox / ids.length) * p, hit: 0, toughness: TOUGHNESS_LOOT_BOX * p }],
          ...(p < 1 && { chance: p }),
          ...(standalone && { standalone: true }),
        })
        // Big Flipping Sword: 20% of this box's damage as True DMG to the enemy with the highest HP (`dealt` is already x p).
        const sword = (dealt * SWORD_SHARE * share.sword) / p
        // On a stage the box itself can defeat the last enemies; with nobody standing the sword has no target.
        if (sword > 0 && ids.length > 0) {
          const target = battle.highestHpAmong(ids, { attacker: me, ability: 'UNIQUE', hit: 0 })
          battle.dealFlatDamage({ attacker: me, enemy: target, amount: sword, kind: 'TRUE', label: 'BIG_FLIPPING_SWORD' })
        }
      }

      // The Zone: every Skill Point an ally consumes, while she is in Godmode and holds Certified Banger.
      timeline.bus.on('skillPointsChanged', (ev) => {
        if (!(ev.delta < 0) || !godmode || !alive() || !holdsCb()) return
        let left = -ev.delta
        while (left > 1e-9) {
          const weight = Math.min(1, left)
          left -= weight
          const p = odds.draw(weight)
          // "If the target is defeated before it triggers, it will instead trigger on a newly entering enemy target": the box is an
          // inserted ability; on abort `_M_SilverWolf999_00_ItemInsertCheck` inserts it again when enemies appear.
          if (battle.enemies.mortal && battle.enemies.ids.length === 0) heldBoxes.push(p)
          else lootBox(p, true)
        }
      })

      // Attackable enemies appeared (the next wave, a reinforcement, a boss's next phase): the continuation's extra turn
      // (`InsertRetarget` on OnWaveMonster / the HP lock's removal / another unit's insert ability finishing), and the held boxes.
      timeline.bus.on('fieldSettled', ({ standing }) => {
        if (!(standing > 0) || !alive()) return
        if (continuationWaiting) {
          continuationWaiting = false
          continuationQueued = { ahead: timeline.pendingExtraTurns().filter((u) => u === me).length }
          battle.grantExtraTurn(me)
          e2Check()
        }
        if (heldBoxes.length > 0) {
          const held = heldBoxes.splice(0)
          // A box that defeats enemies is resolved at once; `Enemies.settle` emits its event after this one (not nested).
          if (godmode) {
            for (const p of held) lootBox(p, true)
            battle.enemies.settle()
          }
        }
      })

      timeline.bus.on('turnStart', (turn) => {
        // OnListenAllowAction: a kill-all still waiting when the next turn begins is lost, and so are the held boxes; the use in
        // progress is forgotten (the next Enhanced Basic ATK starts afresh: `Skill11_Phase02` without the succession mark).
        if (continuationWaiting) {
          continuationWaiting = false
          progress = undefined
        }
        heldBoxes.length = 0
        if (turn.unit !== me) return
        extendedThisTurn = false
        if (turn.extra === true && continuationQueued !== undefined) {
          if (continuationQueued.ahead > 0) continuationQueued.ahead -= 1
          else {
            continuationQueued = undefined
            inContinuation = true
          }
        }
      })
      timeline.bus.on('turnEnd', (turn) => {
        if (turn.unit === me) inContinuation = false
      })
      // Downed: her queued extra turns are gone (`Timeline.cancelExtraTurns`), and with them the continuation.
      timeline.bus.on('unitDowned', ({ unit }) => {
        if (unit !== me) return
        continuationWaiting = false
        continuationQueued = undefined
        progress = undefined
      })

      const exitGodmode = () => {
        godmode = false
        progress = undefined
        continuationQueued = undefined
        enhancedLeft = 0
        e2Gained = 0
        e2Given = 0
        // E1 keeps CurScore - ceil(CurScore x (1 - 0.2)) (`UltraEnd_Insert`, Rank01: ModifySP(0 - ceil(CurScore x 0.8)); framework
        // review-sw999-1506-2026-12-08 item 4): floor(20%) for whole Hidden MMR. Applied to the expected value (KNOWN APPROXIMATIONS).
        mmr = e >= 1 ? tidy(Math.max(0, mmr - Math.ceil(mmr * (1 - E1_RETAIN) - 1e-9))) : 0
      }

      /**
       * "When dealing fatal damage to all enemies on the field, this ability ends" (`SilverWolf999_00_Skill11_DamagePerformFinishOnKillAll`,
       * checked after every bounce segment and every box): every enemy on the field took fatal damage (defeated, or held by the HP lock
       * of its phase change). The use stays in progress (no use spent, no Final Hit); the first time in her turn, every buff on her lasts
       * 1 more turn; the extra turn comes when attackable enemies appear (`fieldSettled`).
       */
      const wiped = () => battle.enemies.mortal && battle.enemies.ids.length === 0
      /** Every buff on her with turns left lasts 1 turn more (`Remodifier` StatusTypeMask Buff, LifeTime > 0: + 1). Also E2's. */
      const extendBuffs = () => {
        for (const m of modifiers.on(me)) if (!m.debuff && m.turnsLeft !== undefined && m.turnsLeft > 0) m.turnsLeft += 1
      }
      const killAll = () => {
        kills += 1
        continuationWaiting = true
        if (!extendedThisTurn) {
          extendedThisTurn = true
          extendBuffs()
        }
      }

      /**
       * The Enhanced Basic ATK (`Avatar_SilverWolf999_00_Skill11_*`). A fresh use: 100 bounces and 3 boxes; a continuation: what is left.
       * Segments (`SilverWolf999_00_Skill11_Shoot`): while more than one box is left, ceil(bounce total / box total) bounces, else every
       * bounce left, then a box (34 / box / 34 / box / 32 / box for a fresh use; a continuation's totals are what was left). Bounces stop
       * when no enemy stands (`ByHaveEnemyAlive`) and the rest stay for the continuation; with an enemy held by its phase change's HP
       * lock the segment's bounces go on (on the held enemy) and are spent. After the last box, the Final Hit, and the use is spent
       * (`Skill11_End_Phase02`: UltraAttackCount - 1).
       */
      const enhancedBasic = () => {
        const continuing = inContinuation && progress !== undefined
        battle.performAction(me, continuing ? 'alpha_wolf_instant_continued' : 'alpha_wolf_instant', 'basic', () => {
          // SW4 (framework ledger 98, KC3 recording): the Hidden MMR factor is on every hit she deals during the use: bounces, the
          // boxes, the Final Hit, and the hits other kits make her deal in it (Yao Guang's Great Boon, Pearl's proc). The config's
          // `_M_SilverWolf999_00_IsDuringSkill11` (on her from `Skill11_Entry` to the end of `Skill11_End_Phase02`), `OnBeforeHitAll` ->
          // `Attacker_BaseDamageMultiRatio`. Read at each attack: a box's Funky Munch Bean counts from that box's own hit on.
          battle.scaleActionDamage(() => mmrDamageFactor(mmr))
          if (!continuing) progress = { shots: ENHANCED_BOUNCES, boxes: ENHANCED_LOOT_BOXES }
          const use = progress!
          const shotTotal = use.shots
          const boxTotal = use.boxes
          while (use.boxes > 0) {
            let segment = use.boxes > 1 ? Math.ceil(shotTotal / boxTotal - 1e-9) : Math.max(0, use.shots)
            if (use.boxes > 1 && segment <= 0 && use.shots > 0) segment = 1
            if (segment > 0 && !wiped()) {
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [{
                  shape: 'bounce',
                  scaling: s.enhancedBounces / ENHANCED_BOUNCES,
                  hits: segment,
                  hit: 0,
                  toughness: TOUGHNESS_ENHANCED_BOUNCES / ENHANCED_BOUNCES,
                }],
              })
              // Bounces that found nobody (`Battle.bouncesLeft`): an enemy held by its phase change's HP lock still takes bounces
              // (`Bounce_SelectTarget`: HP > 0), so with one held the segment is spent.
              use.shots -= segment - (battle.bouncesLeft[0] ?? 0)
            }
            if (wiped()) {
              killAll()
              return
            }
            use.boxes -= 1
            lootBox(1, false)
            if (wiped()) {
              killAll()
              return
            }
          }
          const n = battle.enemies.ids.length
          const parts: HitPart[] = [{ shape: 'aoe', scaling: s.enhancedFinal / Math.max(1, n), hit: 0, toughness: TOUGHNESS_ENHANCED_FINAL }]
          // The Talent's 40% (kit option, default off: not in the config; KC3). With it on, the factor reaches it too (her hit in the use).
          if (enhancedBasicTalentHit && holdsCb()) parts.push({ shape: 'aoe', scaling: s.talent, hit: 1 })
          battle.attack({ attacker: me, ability: 'BASIC', parts })
          progress = undefined
        })
        if (progress !== undefined) return
        enhancedLeft -= 1
        if (enhancedLeft <= 0) exitGodmode()
      }

      // ---------------------------------------------------------------- Elation Skill
      elation.registerElationSkill(me, {
        get name() {
          return godmode ? 'honkai_dmg_demo' : 'pro_gamer_move'
        },
        use: () => {
          const taken = elation.punchlineTakenIntoAccount()
          if (godmode) {
            battle.attack({
              attacker: me,
              ability: 'ELATION_SKILL',
              parts: [{ shape: 'bounce', scaling: s.honkai, hits: HONKAI_INSTANCES, hit: 0, toughness: TOUGHNESS_HONKAI_INSTANCE }],
            })
            odds.reset()
          } else {
            gainMmr(PRO_GAMER_MMR)
          }
          if (trueEnding) gainMmr(trueEndingMmr(taken))
        },
      })

      return {
        actions: {
          basic: {
            kind: 'basic',
            canUse: () => true,
            use: () => {
              if (godmode) {
                enhancedBasic()
                return
              }
              battle.performAction(me, 'basic', 'basic', () => {
                battle.gainSkillPoints(1)
                const parts: HitPart[] = [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }]
                if (holdsCb()) parts.push({ shape: 'single', scaling: s.talent, hit: 1 })
                battle.attack({ attacker: me, ability: 'BASIC', parts })
              })
            },
          },

          skill: {
            kind: 'skill',
            // Not in Godmode (framework review-sw999-1506-2026-12-08 item 1, SW999-G1): Skill02's `UsableConditions` / `VisibleCondition`
            // in `Avatar_SilverWolf999_00_Config.json` = `ByIsContainModifier` Caster `MAvatar_SilverWolf999_00_Ultra` Inverse, and Godmode
            // turns use Skill11 (`_M_SilverWolf999_00_AutoSkill11`); the continuation is one of those turns. User, 2026-12-08: the kit
            // must not offer a move the game does not allow.
            canUse: () => !godmode && battle.skillPoints >= 1 - 1e-9,
            use: () =>
              battle.performAction(me, 'skill', 'skill', () => {
                if (godmode) throw new Error('silverWolfLv999: her Skill cannot be used in Godmode (Skill02 UsableConditions)')
                battle.spendSkillPoints(Math.min(1, battle.skillPoints), me)
                elation.gainPunchline(SKILL_PUNCHLINE, me)
                const parts: HitPart[] = [{ shape: 'aoe', scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL }]
                if (holdsCb()) parts.push({ shape: 'aoe', scaling: s.talent, hit: 1 })
                battle.attack({ attacker: me, ability: 'SKILL', parts })
              }),
          },

          ultimate: {
            kind: 'ultimate',
            canUse: () => !godmode && mmr >= MMR_FOR_ULT - 1e-9 && alive(),
            use: () =>
              battle.performAction(me, 'ultimate', 'ultimate', () => {
                // The Ultimate costs 60 Hidden MMR, the overflow is kept (independent review 2026-12-04: AvatarConfig 1506
                // SPNeed 60 and the Ultimate's "costs 60 energy", the energy-bar pattern of the Talent's "after reaching its
                // maximum limit, it can overflow"; Acheron 1308 has the same SPNeed/"costs 9 energy" and does spend 9).
                // IN-GAME CHECK: read Hidden MMR just before and just after the Ultimate.
                mmr = Math.max(0, mmr - MMR_FOR_ULT)
                godmode = true
                enhancedLeft = ENHANCED_USES
                odds.reset()
                e2Gained = mmr
                e2Given = 0
                if (e >= 2) {
                  extendBuffs()
                }
                if (secretLevel) gainMmr(SECRET_LEVEL_MMR)
                e2Check()
                timeline.advance(me, 1)
              }),
          },
        },

        quantities: {
          hidden_mmr: () => mmr,
          godmode: () => godmode,
          enhanced_basic_left: () => enhancedLeft,
          kill_continuations: () => kills,
          loot_box_chance: () => (godmode ? odds.chance : 0),
        },

        attackerState: () => ({
          characterConditionals: {
            godmodePlayer: godmode,
            certifiedBanger: holdsCb(),
            punchlineStacks: elation.punchlineTakenIntoAccount(),
            certifiedBangerStacks: techniqueBoxCb ?? elation.certifiedBanger(me),
            hiddenMmr: mmr,
            spdToElation: speedrun,
            e1Vulnerability: e >= 1 && godmode,
            e4PunchlineBoost: e >= 4,
            // E6: "Elation DMG dealt during Enhanced Basic ATK merrymakes by 50%" — Godmode's Enhanced Basic only (review 2026-12-04).
            // NOT MODELLED: the 3 boxes inside the Enhanced Basic (ability UNIQUE) don't get it.
            e6Merrymake: e >= 6 && godmode,
            e6ResPen: e >= 6,
          },
        }),

        teammateState: (_attacker: Member): TeammateState => ({
          characterConditionals: {
            e1Vulnerability: e >= 1 && godmode && alive(),
            e6ResPen: e >= 6,
          },
        }),

        onBattleStart: ({ techniques }) => {
          if (!techniques) return
          // The Technique triggers the Top Loot Box "corresponding to Funky Munch Bean" (TextMap 17838810875921160486; review
          // 2026-12-04): 3 Punchline, no Skill Points, then the box's damage (`Avatar_SilverWolf999_00_MazeSkill_Insert` ->
          // `SilverWolf999_00_Item3_AfterBox`: the +3 Punchline task before the damage tasks, as a Zone Bean box). The damage is the
          // Zone box's (`SilverWolf999_00_Item_Damage`, UNIQUE hit 0, split over the enemies, Toughness 30) with a fixed 99 Certified
          // Banger, an inserted ability: an attack of its own outside any action (`Battle.techniqueAttack`; I1: War Armor loses a
          // layer at battle entry, 525,546 at the wave-2 box, ledger 178).
          const techniqueBoxHit = (wave: number) => {
            const ids = battle.enemies.ids
            if (ids.length === 0) return
            techniqueBoxCb = TECHNIQUE_BOX_CB
            try {
              battle.techniqueAttack({
                attacker: me,
                ability: 'UNIQUE',
                parts: [{ shape: 'aoe', scaling: s.lootBox / ids.length, hit: 0, toughness: TOUGHNESS_LOOT_BOX }],
              }, wave)
            } finally {
              techniqueBoxCb = undefined
            }
          }
          const techniqueBox = (wave: number) => {
            if (!alive()) return
            elation.gainPunchline(FUNKY_PUNCHLINE, me)
            techniqueBoxHit(wave)
          }
          // Battle start: the Punchline here (before the other members' battle-start effects read the pool, as before), the damage
          // once every battle-start effect is in place (an action inserted at battle entry).
          if (alive()) {
            elation.gainPunchline(FUNKY_PUNCHLINE, me)
            battle.insertAtBattleStart(() => {
              if (alive()) techniqueBoxHit(1)
            })
          }
          // "... is triggered at the start of each wave" (kit text 150607): `StageAbility_Maze_Silwolf_Modifier` stays on her for the
          // whole battle and its `OnEnterBattle` callback has no wave predicate (no ByCompareWaveCount, no
          // ByIsMazeSkillAffectCurrentWave), so every later wave in every mode gets a box (PF 2028 n1 recording I1: waves 2 and 3,
          // framework ledger row "sw-technique"). Not `Battle.techniqueAffectsWave`, which answers only for that predicate. The box is
          // an inserted ability (`TurnInsertAbility`), so a wave that starts inside an Aha Instant gets it after the Instant (I1: the
          // wave-2 box at 1:50 after Instant A2), and the Instant's consumption does not take it.
          const heldTechniqueBoxes: number[] = []
          timeline.bus.on('waveStarted', ({ wave }) => {
            const instant = elation.instant
            if (instant !== undefined && instant.kind !== 'insert') heldTechniqueBoxes.push(wave)
            else techniqueBox(wave)
          })
          timeline.bus.on('ahaInstantEnded', () => {
            for (const wave of heldTechniqueBoxes.splice(0)) techniqueBox(wave)
          })
        },
      }
    },
  }
}
