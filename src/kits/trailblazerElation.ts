import { certain } from '../battle/battle'
import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Trailblazer (Elation), "EMC" (game id 8010, Stelle; Caelus 8009 runs this kit through data/character-aliases.json, characterAliases.ts),
 * on the Elation core (src/battle/elation.ts,
 * docs/elation.md). Elation, Lightning, 160 energy. Sources:
 * - the 4.7.0 in-game text: `node tools/gamedata/kit-text.mjs 8010` (data dir .gamedata-merged);
 * - the ability parameters in ExcelOutput/AvatarSkillConfig.json (801001-801029), AvatarSkillTreeConfig.json (PointB1 [1000, 200, 0.1,
 *   0.6], PointB2 [0.15, 1], PointB3 [2]) and AvatarRankConfig.json (E1 [2, 3], E2 [0.12, 2], E4 [0.1, 2], E6 [1, 3]);
 * - the ability config, decoded: Config/ConfigAbility/Avatar/Avatar_PlayerGirl_40_Ability.json with the dynamic values of
 *   Config/ConfigCharacter/Avatar/Avatar_PlayerGirl_40_Config.json (DimbreathBot/TurnBasedGameData @ 957e082, the local full datamine);
 * - Fribbels' `TrailblazerElation.ts` (vendor/hsr-optimizer/src/lib/conditionals/character/8000/TrailblazerElation.ts), which prices
 *   every hit: BASIC 0, SKILL 0 (ATK) and 1 (the Talent's Elation hit, `certifiedBanger` / `certifiedBangerStacks`), ELATION_SKILL 0.
 *
 * Toughness, from the config: every `StanceValue` is one of three engine names the avatars share (1659254037, 1182064154,
 * -1315627076), which are the skill's `ShowStanceList` [0] / [1] / [2] (checked on Sparxie's Elation Skill: bounces [0] = 5 and AoE
 * [1] = 20, as her kit has them). So: Basic ATK 30 (two half hits), Skill 60 on every enemy, the Talent's hit 0 (Skill [0]), the
 * Elation Skill's 8 bounces 0 (Skill04 [0]) and its final hit 60 on every enemy (Skill04 [1]; `EqualSplitInTargets` splits the damage:
 * read as not splitting the toughness, as Silver Wolf LV.999's split boxes; IN-GAME CHECK).
 *
 * Abilities (numbers at E6: Skill / Talent Lv12 by E3, Ultimate Lv12 and Basic ATK Lv7 by E5, Elation Skill Lv12 by E3 + E5)
 * - Basic ATK (Make Some Noise): +20 energy, +1 Skill Point, 100% ATK (110%) to one enemy, toughness 30. BASIC hit 0.
 * - Skill (Let the Storm Rage On): -1 Skill Point, +30 energy. In the config's order (`Skill02_Phase02`): the E1 counter +1; Aha, Sic
 *   'Em!'s pending +2 Certified Banger (B3, below); 60% ATK (66%) Lightning DMG to all enemies (toughness 60) [SKILL 0]; then, if she
 *   holds Certified Banger now (`ByContainBehaviorFlag ElationEchoPoint`), the Talent's 30% (33%) Lightning Elation DMG to all enemies,
 *   priced with the HIGHEST Certified Banger among all allies (`MAvatar_PlayerGirl_40_Passive` OnBeforeHitAll sets the hit's
 *   `ElationPointNum` to the max `ElationEchoPoint` of the team) [SKILL 1]; then she gains 20 Certified Banger (`Skill02[1]`, after the
 *   damage, so the Skill's own 20 never enables its own Talent hit).
 * - Ultimate (May the Trailblaze Fly You Starward), on one ally (the policy rule's `target`; herself allowed: the config has a branch
 *   for "target is the caster" and her Elation Skill tag): costs 160, +5 energy. In the config's order (`Skill03_Phase02`): dispels the
 *   target's Crowd Control (NOT MODELLED: allies are never controlled); the team gains 5 Punchline (`Skill03[5]`); the target's CRIT DMG
 *   +50% (54%) for 3 turns (`Skill03[0]`, `[1]`; a modifier on the target, its turns) [Fribbels `ultCdBuff`]; E2: the target's Elation
 *   +12% for 2 turns [`e2UltElation`]; then, if the target has an Elation Skill: it gains 10 Certified Banger (`Skill03[3]`, + the E1
 *   bonus) and uses its Elation Skill at once with a fixed 20 Punchline (`Skill03[4]`) as an inserted action
 *   (`Elation.useElationSkillNow`, a new core primitive: see that method); else its action advances 50% (`Skill03[2]`). Then (the
 *   trace Screw It, We Ball, `MAvatar_PlayerGirl_40_SkillTree02` OnAfterSkillUse Skill03) the team recovers 1 Skill Point. The insert runs
 *   after the Ultimate has resolved (it is a separate action in the game), so Elation Brimming With Blessings' buff (after the
 *   Ultimate) is already on the target when it acts.
 * - Talent (That Smile Hits Different): "After using an attack" (`MAvatar_PlayerGirl_40_Passive` OnAfterAttack): a fixed 10 energy and 3
 *   Punchline. After each of her Basic ATK, Skill and Elation Skill (all three attack; the Ultimate does not). Her Elation Skill counts:
 *   the showcase (framework/validation/showcases/elation-yabuli-eqjwj4MGFIU.md) shows the pool +3 at her skill in every Aha Instant, and
 *   the 10 energy is in the same callback (`ModifySPNew FixedAddValue = SkillP01[0]`, then the Punchline; review EMC-R5). The Skill's
 *   Elation hit: above.
 * - Elation Skill (I Said "Elation," Did I Stutter?), in every Aha Instant (Participant ID 120) and when an Ultimate inserts it: E6's
 *   CRIT DMG +100% for 3 turns and E4's "enemies take 10% more DMG" for 2 turns (a debuff on every enemy, their turns) come first
 *   (`ElationSkill_Phase02`), then 8 instances of 20% (22%) Lightning Elation DMG on random enemies (toughness 0) and a final 60% (66%)
 *   split evenly among the enemies still standing after the bounces (toughness 60 each; two attack calls of one action, review
 *   EMC-R4) [ELATION_SKILL 0, priced with `Elation.punchlineTakenIntoAccount()`; Fribbels gives one hit of (8 x 22% + 66%) / enemies, the parts state the text's shapes]. +5 energy.
 * - Technique (We Are So Back!): with her technique on, all allies' Elation +30% ("Hearty Laughter") or +20% ("Irrepressible
 *   Laughter") for 3 turns at battle start (`SkillMaze` [0.3, 0.1, 0.2, 0.1, 3]; modifiers on every ally, their turns). Which one is a
 *   roll in the overworld (`LocalPlayer_PlayerGirl_40_Ability.json`: an integer 0-100 >= 60 gives Hearty, with a pity after some misses
 *   whose count is not decoded), so the kit option `technique_roll` (schema/kit-options/8010.schema.json) is 'expected' (default: 20%
 *   + 10% x 0.4), 'hearty' or 'irrepressible'. Elation scales damage linearly, so the expected value prices the expected damage
 *   exactly. Fribbels has no switch for it: injected as ELATION. IN-GAME CHECK: the chance (about 40%).
 *
 * Traces (major 1 to 3 in tree order)
 * - On Cloud Nine (B1): Elation +10% per 200 ATK above 1,000, at most +60% (ATK without converted ATK). Fribbels' `atkToElation`.
 * - Screw It, We Ball (B2): CRIT Rate +15% (Fribbels, always: injected back out when the trace is locked); +1 Skill Point after her
 *   Ultimate.
 * - Aha, Sic 'Em! (B3): after any ally (herself included) uses an Elation Skill (`OnListenAfterSkillUse`, SkillType Elation, TeamLight:
 *   in an Aha Instant or inserted), a mark (`Stacking Replace`: one at most); her next Skill consumes it for 2 Certified Banger, granted
 *   at the Skill's start, before its damage.
 *
 * Eidolons (Fribbels' keys in brackets)
 * - E1: each Skill adds a stack (at most 3, `Rank01` [2, 3]); her next Ultimate on an ally WITH an Elation Skill adds 2 per stack to the
 *   10 Certified Banger it gives, and clears the stacks (an Ultimate on an ally without one keeps them).
 * - E2: the Ultimate's target's Elation +12% for 2 turns [`e2UltElation`].
 * - E3 / E5: ability levels (numbers above).
 * - E4: her Elation Skill makes every enemy take 10% more DMG for 2 turns [`e4Vulnerability`, per enemy].
 * - E6: her Elation Skill gives her CRIT DMG +100% for 3 turns [`e6CritDmg`].
 *
 * Certified Banger states: each grant is its own 2-turn state (the global template `AddElationEchoPoint` adds a new
 * `MBattleEvent_Elation_ElationEchoPointBuff` unless asked to merge, which no grant here does).
 *
 * Where game text, config and Fribbels differ, and which the kit follows:
 * - Fribbels prices the Elation Skill as one hit of (8 x 22% + 66%) / enemies on each; the kit deals 8 random bounces and a split final
 *   hit (same total on one enemy; the text's spread on several).
 * - Fribbels' toughness for the Skill's Talent hit is 0 and for the Elation Skill 20 (its units) on each enemy: the config agrees for
 *   the final hit and gives the 8 bounces none, as the kit does.
 * - The text does not order the Skill's parts; the config does (above): the Talent hit needs Certified Banger held before the Skill's
 *   own 20.
 * - Fribbels' Innate Trace (Faces of Elation / Plot Armor with Aeon Aha, 1511): NOT MODELLED (no kit for 1511).
 *
 * The inserted Elation Skill is not an Aha Instant (config, review EMC-R5): the shared modifier `MAvatar_Player_40_InsertElationSkillShow`
 * checks `ByIsInElationTime Inverse=True` around it, and the only Certified Banger grant for "the Punchline taken into account" is in
 * `StageAbility_Elation` OnListenElationTimeEnd. The showcase agrees for the pool: 63 -> 73 across "Ultimate + insert" (+5 Ultimate, +5
 * period), nothing consumed or refilled.
 *
 * IN-GAME CHECK notes (also docs/in-game-checks.md, "Trailblazer (Elation)"):
 * - The target's Certified Banger after the insert: only the Ultimate's 10 (+ E1), none for the 20 (portrait).
 * - The Elation Skill's final split hit removes 60 toughness from every enemy (not split).
 * - The Ultimate's CRIT DMG (3) and E2 (2) turns are the target's turns.
 * - The technique's chance of "Hearty Laughter": 40% is a floor (inclusive maximum: 40.6%; a pity whose count is not decoded raises the
 *   long-run rate). The roll is shown in the overworld before the fight, so a recorded run should set `technique_roll` to the roll seen
 *   (review EMC-R3).
 * - Open (review EMC-R7): an Ultimate a teammate uses right after hers may resolve before her inserted Elation Skill in game (the insert's
 *   priority is not decoded); NouSR runs the insert inside her Ultimate's `use`, before the window reads the next rule. It only matters if
 *   that Ultimate buffs the insert's user.
 *
 * NOT MODELLED:
 * - Crowd Control dispel (allies are never controlled). "If the enemy target is defeated before the Elation Skill is unleashed, ... a
 *   newly entering enemy target": the game saves the insert (`MAvatar_Player_40_Rank01_InsertActionSave` on her and `...SaveMark` on the
 *   target, `Avatar_PlayerBoy_40_Ability.json` GlobalModifiers, re-issued on OnWaveMonster / OnEnterBattle); NouSR drops it with an
 *   `elation-not-modelled` warning. In practice it cannot happen: the next wave enters when each action settles, and Ultimates are never
 *   used inside an Aha Instant (review EMC-R2).
 * - Aeon Aha (1511): the Ultimate on Aha and the Innate Trace ("Faces of Elation" / "Plot Armor").
 *
 * Levels (K15, K15a; local fork 2026-12-12, kit-levels-acc3; data/levels/8010.json, and 8009.json for Caelus, whose rows carry his own
 * ids 8009xx): every ability and the three major traces follow the member's levels (`levelsModelled`). Below an ability's maximum each
 * multiple is the eidolon's times the table's ratio: Basic ATK 801001 parameter 0; Skill 801002 parameter 0; the Talent's Elation hit
 * 801004 parameter 2; the Elation Skill's bounces and final hit 801020 parameters 1 and 2 (8 bounces, parameter 0, at every level). The
 * Ultimate's CRIT DMG on its target (801003 parameter 0), which Fribbels applies at the maximum (`ultCdBuff`), gets the difference
 * injected on the target's price (her own or a teammate's). The Ultimate's other parameters (the 50% advance, 10 Certified Banger, the
 * fixed 20 and the 5 Punchline) and the Talent's 10 energy / 3 Punchline are the same at every level. At level 1 every hit is half of
 * level 10 (Basic ATK 50% / 100% of level 6) and the CRIT DMG is 30% (50% at 10). Minor traces: the kernel drops a locked one's stat.
 */

const MAX_ENERGY = 160
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const ELATION_SKILL_ENERGY = 5
const TALENT_ENERGY = 10
const TALENT_PUNCHLINE = 3
const SKILL_CB = 20
const ULT_PUNCHLINE = 5
const ULT_CB = 10
const ULT_FIXED_PUNCHLINE = 20
const ULT_ADVANCE = 0.5
const ULT_TURNS = 3
const ELATION_BOUNCES = 8
const B2_CRIT_RATE = 0.15
const B2_SKILL_POINTS = 1
const B3_CB = 2
const E1_CB_PER_STACK = 2
const E1_MAX_STACKS = 3
const E2_ELATION_TURNS = 2
const E4_TURNS = 2
const E6_TURNS = 3
const TECHNIQUE_TURNS = 3
const TECHNIQUE_HEARTY = 0.3
const TECHNIQUE_IRREPRESSIBLE = 0.2
/** The chance of "Hearty Laughter": the overworld roll, an integer 0-100 at least 60 (read as 40%). IN-GAME CHECK. */
export const TECHNIQUE_HEARTY_CHANCE = 0.4

const TOUGHNESS_BASIC = 30
/** Basic ATK: 2 in-game hits (Avatar_PlayerGirl_40 / PlayerBoy_40 Skill01_Phase02 HitSplitRatio 0.5, 0.5) (`HitPart.hitSplit`, the opt-in Monte Carlo crit draw only; NouSR DESIGN.md "One crit per in-game hit"). */
const BASIC_SPLIT: readonly number[] = [0.5, 0.5]
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ELATION_BOUNCE = 0
const TOUGHNESS_ELATION_FINAL = 60

export const ULT_CRIT_DMG_MODIFIER = 'emc.ult_crit_dmg'
export const E2_ELATION_MODIFIER = 'emc.e2_elation'
export const E4_DEBUFF = 'emc.e4_vulnerability'
export const E6_MODIFIER = 'emc.e6_crit_dmg'
export const TECHNIQUE_MODIFIER = 'emc.technique_elation'

export type TechniqueRoll = 'expected' | 'hearty' | 'irrepressible'

/** The technique's Elation for all allies, by roll. */
export function techniqueElation(roll: TechniqueRoll): number {
  if (roll === 'hearty') return TECHNIQUE_HEARTY
  if (roll === 'irrepressible') return TECHNIQUE_IRREPRESSIBLE
  return TECHNIQUE_IRREPRESSIBLE + (TECHNIQUE_HEARTY - TECHNIQUE_IRREPRESSIBLE) * TECHNIQUE_HEARTY_CHANCE
}

/** Ability numbers by eidolon (AvatarSkillConfig: Basic Lv6 / Lv7, the rest Lv10 / Lv11 / Lv12). */
export function trailblazerElationScalings(eidolon: number) {
  const e3 = eidolon >= 3 // Skill +2, Talent +2, Elation Skill +1
  const e5 = eidolon >= 5 // Ultimate +2, Basic ATK +1, Elation Skill +1
  const elationLevels = (e3 ? 1 : 0) + (e5 ? 1 : 0)
  return {
    basic: e5 ? 1.1 : 1.0,
    skill: e3 ? 0.66 : 0.6,
    talent: e3 ? 0.33 : 0.3,
    ultCritDmg: e5 ? 0.54 : 0.5,
    elationBounce: [0.2, 0.21, 0.22][elationLevels]!,
    elationFinal: [0.6, 0.63, 0.66][elationLevels]!,
  }
}

export interface TrailblazerElationOptions {
  /** The technique's roll (kit option `technique_roll`). Default 'expected'. */
  techniqueRoll?: TechniqueRoll
}

export function makeTrailblazerElation(options: TrailblazerElationOptions = {}): Kit {
  const roll = options.techniqueRoll ?? 'expected'
  return {
    characterId: '8010',
    path: 'Elation',
    element: 'Lightning',
    maxEnergy: MAX_ENERGY,
    abilityVersions: [0],
    // Ability levels and major traces (K15, K15a): every ability, and On Cloud Nine (B1), Screw It, We Ball (B2), Aha, Sic 'Em! (B3).
    levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent', 'elation'], majorTraces: [1, 2, 3] },

    create(battle: Battle, self: Member): KitInstance {
      const { timeline, party, elation } = battle
      const { modifiers } = timeline
      const me = self.key
      const e = self.eidolon
      const lv = levelsOf(self)
      // Her own skill ids (8010xx, or Caelus' 8009xx: each table carries its character's ids).
      const own = (n: string) => `${lv.table?.character ?? '8010'}${n}`
      const base = trailblazerElationScalings(e)
      // Below the maximum level the multiples scale by the table's ratio (1 at the maximum: nothing changes).
      const s = {
        ...base,
        basic: base.basic * lv.ratio('basic', own('01'), 0),
        skill: base.skill * lv.ratio('skill', own('02'), 0),
        talent: base.talent * lv.ratio('talent', own('04'), 2),
        elationBounce: base.elationBounce * lv.ratio('elation', own('20'), 1),
        elationFinal: base.elationFinal * lv.ratio('elation', own('20'), 2),
      }
      /** The Ultimate's CRIT DMG at her level minus Fribbels' (the maximum's): injected on its target (K15a; 0 at the maximum). */
      const ultCdDelta = lv.delta('ult', own('03'), 0)
      const onCloudNine = lv.major(1)
      const screwIt = lv.major(2)
      const sicEm = lv.major(3)

      let e1Stacks = 0
      let sicEmMark = false
      const techniqueValue = techniqueElation(roll)

      const alive = () => !party.get(me).downed
      const holdsCb = () => elation.holdsCertifiedBanger(me)
      /** The highest Certified Banger among the allies on the field (the Talent hit's Punchline count). */
      const highestCb = () => {
        let best = 0
        for (const m of battle.members) {
          if (!timeline.has(m.key) || party.get(m.key).downed) continue
          best = Math.max(best, elation.certifiedBanger(m.key))
        }
        return best
      }

      /** The Talent: after each of her attacks, a fixed 10 energy and 3 Punchline. */
      const afterAttack = () => {
        party.gainEnergy(me, TALENT_ENERGY, { fixed: true })
        elation.gainPunchline(TALENT_PUNCHLINE, me)
      }

      // B3: after any ally's Elation Skill (Instant or inserted), one pending +2 for her next Skill.
      timeline.bus.on('actionUsed', (action) => {
        if (sicEm && action.kind === 'elationSkill' && battle.isCharacter(action.owner ?? action.actor)) sicEmMark = true
      })

      // ---------------------------------------------------------------- Elation Skill
      elation.registerElationSkill(me, {
        name: 'did_i_stutter',
        use: () => {
          if (e >= 6) modifiers.apply({ id: E6_MODIFIER, target: me, source: me, duration: { turns: E6_TURNS, tick: 'turnEnd' } })
          if (e >= 4) {
            for (const enemy of battle.enemies.ids) {
              battle.applyDebuff({ id: E4_DEBUFF, target: enemy, source: me, duration: { turns: E4_TURNS, tick: 'turnEnd' } })
            }
          }
          party.gainEnergy(me, ELATION_SKILL_ENERGY)
          if (battle.enemies.ids.length > 0) {
            battle.attack({
              attacker: me,
              ability: 'ELATION_SKILL',
              parts: [{ shape: 'bounce', scaling: s.elationBounce, hits: ELATION_BOUNCES, hit: 0, toughness: TOUGHNESS_ELATION_BOUNCE }],
            })
          }
          // The final hit is split over the enemies still standing after the bounces (`ByHaveEnemyAlive`, then `AllEnemy.GetAliveOnly`
          // `EqualSplitInTargets`; review EMC-R4): a second attack call of the same action, with the count read after the first (an
          // enemy the bounces defeated has already left `enemies.ids`, limbo). Silver Wolf LV.999's Enhanced Basic ATK has the same pattern
          // (its Final Hit is its own attack after the bounce segments and boxes, split over the enemies standing then).
          const n = battle.enemies.ids.length
          if (n > 0) {
            battle.attack({
              attacker: me,
              ability: 'ELATION_SKILL',
              parts: [{ shape: 'aoe', scaling: s.elationFinal / n, hit: 0, toughness: TOUGHNESS_ELATION_FINAL }],
            })
          }
          afterAttack()
        },
      })

      // ---------------------------------------------------------------- pricing
      const traceCorrection = (): InjectedBuff[] =>
        screwIt ? [] : [{ stat: 'CRIT_RATE', value: -B2_CRIT_RATE, target: 'self', label: 'Trailblazer (Elation) Screw It, We Ball locked' }]
      const techniqueOn = (unit: string) => techniqueValue > 0 && modifiers.has(unit, TECHNIQUE_MODIFIER)
      const e4On = (enemy: UnitId) => e >= 4 && certain(battle.presence(enemy, E4_DEBUFF))

      const checkTarget = (target: string | undefined): string => {
        if (target === undefined) throw new Error(`${me}'s Ultimate needs a target: an ally character (the policy rule's "target")`)
        if (!battle.isCharacter(target)) throw new Error(`${me}'s Ultimate target "${target}" is not an ally character`)
        if (party.get(target).downed) throw new Error(`${me}'s Ultimate target "${target}" is downed`)
        return target
      }

      return {
        actions: {
          basic: {
            kind: 'basic',
            canUse: () => true,
            use: () =>
              battle.performAction(me, 'basic', 'basic', () => {
                battle.gainSkillPoints(1)
                party.gainEnergy(me, BASIC_ENERGY)
                battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC, hitSplit: BASIC_SPLIT }] })
                afterAttack()
              }),
          },

          skill: {
            kind: 'skill',
            canUse: () => battle.skillPoints >= 1 - 1e-9,
            use: () =>
              battle.performAction(me, 'skill', 'skill', () => {
                battle.spendSkillPoints(1, me)
                party.gainEnergy(me, SKILL_ENERGY)
                if (e >= 1) e1Stacks = Math.min(E1_MAX_STACKS, e1Stacks + 1)
                if (sicEmMark) {
                  sicEmMark = false
                  elation.grantCertifiedBanger(me, B3_CB)
                }
                const parts: HitPart[] = [{ shape: 'aoe', scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL }]
                if (holdsCb()) parts.push({ shape: 'aoe', scaling: s.talent, hit: 1 })
                battle.attack({ attacker: me, ability: 'SKILL', parts })
                elation.grantCertifiedBanger(me, SKILL_CB)
                afterAttack()
              }),
          },

          ultimate: {
            kind: 'ultimate',
            canUse: () => alive() && party.get(me).energy >= MAX_ENERGY,
            use: (target?: string) => {
              const ally = checkTarget(target)
              let insert = false
              battle.performAction(me, 'ultimate', 'ultimate', () => {
                party.setEnergy(me, 0)
                party.gainEnergy(me, ULT_ENERGY)
                battle.targetAlly(me, ally)
                elation.gainPunchline(ULT_PUNCHLINE, me)
                modifiers.apply({ id: ULT_CRIT_DMG_MODIFIER, target: ally, source: me, duration: { turns: ULT_TURNS, tick: 'turnEnd' } })
                if (e >= 2) {
                  modifiers.apply({ id: E2_ELATION_MODIFIER, target: ally, source: me, duration: { turns: E2_ELATION_TURNS, tick: 'turnEnd' } })
                }
                if (elation.hasElationSkill(ally)) {
                  elation.grantCertifiedBanger(ally, ULT_CB + E1_CB_PER_STACK * e1Stacks, { source: me })
                  e1Stacks = 0
                  insert = true
                } else if (timeline.has(ally)) {
                  timeline.advance(ally, ULT_ADVANCE)
                }
                if (screwIt) battle.gainSkillPoints(B2_SKILL_POINTS, me)
              })
              // The inserted Elation Skill: its own action, after the Ultimate (and its after-use effects) resolved.
              if (insert) {
                const used = battle.enemies.ids.length > 0 && elation.useElationSkillNow(ally, { fixedPunchline: ULT_FIXED_PUNCHLINE, source: me })
                if (!used) {
                  // The game saves it (`MAvatar_Player_40_Rank01_InsertActionSave` on her, `...SaveMark` on the target, re-issued on
                  // OnWaveMonster / OnEnterBattle) for a newly entering enemy; NouSR drops it, visibly (review EMC-R2).
                  battle.warn({
                    severity: 'warning',
                    code: 'elation-not-modelled',
                    member: me,
                    message:
                      `${me}'s Ultimate on ${ally}: the inserted Elation Skill (fixed 20 Punchline) could not run now ` +
                      `(${battle.enemies.ids.length === 0 ? 'no enemy standing' : 'refused: downed, or inside an Aha Instant'}). In game it is saved for a newly entering enemy; here it is dropped.`,
                  })
                }
              }
            },
          },
        },

        quantities: {
          e1_stacks: () => e1Stacks,
          sic_em_pending: () => sicEmMark,
          highest_certified_banger: () => highestCb(),
        },

        attackerState: (enemy: UnitId) => {
          const buffs = traceCorrection()
          if (techniqueOn(me)) buffs.push({ stat: 'ELATION', value: techniqueValue, target: 'self', label: 'Trailblazer (Elation) technique' })
          if (modifiers.has(me, ULT_CRIT_DMG_MODIFIER)) buffs.push(...levelBuff('CRIT_DMG', ultCdDelta, 'self', 'Trailblazer (Elation) Ultimate CRIT DMG'))
          return {
            ...(buffs.length > 0 && { injectedBuffs: buffs }),
            characterConditionals: {
              certifiedBanger: holdsCb(),
              certifiedBangerStacks: highestCb(),
              punchlineStacks: elation.punchlineTakenIntoAccount(),
              highestAllyPartyTrick: 0,
              ultCdBuff: modifiers.has(me, ULT_CRIT_DMG_MODIFIER),
              atkToElation: onCloudNine,
              e2UltElation: e >= 2 && modifiers.has(me, E2_ELATION_MODIFIER),
              e4Vulnerability: e4On(enemy),
              e6CritDmg: e >= 6 && modifiers.has(me, E6_MODIFIER),
            },
          }
        },

        teammateState: (attacker: Member, enemy: UnitId): TeammateState => {
          const buffs: InjectedBuff[] = []
          if (techniqueOn(attacker.key)) buffs.push({ stat: 'ELATION', value: techniqueValue, target: 'team', label: 'Trailblazer (Elation) technique' })
          // A teammate's buffs reach the request only as 'team' (Battle): the attacker priced, the Ultimate's target.
          if (modifiers.has(attacker.key, ULT_CRIT_DMG_MODIFIER)) buffs.push(...levelBuff('CRIT_DMG', ultCdDelta, 'team', 'Trailblazer (Elation) Ultimate CRIT DMG'))
          return {
            ...(buffs.length > 0 && { injectedBuffs: buffs }),
            characterConditionals: {
              ultCdBuff: modifiers.has(attacker.key, ULT_CRIT_DMG_MODIFIER),
              e2UltElation: e >= 2 && modifiers.has(attacker.key, E2_ELATION_MODIFIER),
              e4Vulnerability: e4On(enemy),
            },
          }
        },

        onBattleStart: ({ techniques }) => {
          if (!techniques) return
          for (const m of battle.members) {
            if (!timeline.has(m.key) || party.get(m.key).downed) continue
            modifiers.apply({ id: TECHNIQUE_MODIFIER, target: m.key, source: me, duration: { turns: TECHNIQUE_TURNS, tick: 'turnEnd' } })
          }
        },
      }
    },
  }
}

export const TrailblazerElation: Kit = makeTrailblazerElation()
