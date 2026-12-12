import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Saber (1014), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1014 ../../tools/nousr/.gamedata-merged`, dump
 * `docs/kit-text/1014.txt`; the collab characters live in the merged tables only) and her ability config
 * (`.gamedata-full/Config/ConfigAbility/Avatar/Avatar_Saber_00_Ability.json`, dynamic-value names from the character config's
 * `DynamicValues` (`ConfigCharacter/Avatar/Avatar_Saber_00_Config.json`: SkillParam / SkillTreeParam / SkillRank indexes) and the game's
 * string hash). Destruction, Wind, 360 energy, ability version 0. Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/character/
 * 1000/Saber.ts`. Ability levels and the three major traces follow the member's levels (K15, K15a; level table `data/levels/1014.json`,
 * written by `node tools/gamedata/level-tables.mjs 1014 --data ../../tools/nousr/.gamedata-merged`).
 *
 * Core Resonance ("CR", the config's `DV_SurgePoint`, at most 99: `DV_SurgePointMax`) is the kit's resource. "Can be fully regenerated"
 * is the config's test (`Skill02_Phase02` and the template `TAvatar_Saber_00_SurgeCheck`): CR > 0 and Max Energy <= current Energy +
 * 8 x CR + 30 x (1 + Energy Regeneration Rate), i.e. her energy now, the 8 fixed Energy per CR (`SkillP01[4]`) and the Skill's own 30
 * Energy at her Energy Regeneration Rate. Overflow energy is not in "current Energy" (it is a separate value of the config).
 *
 * Abilities
 * - Basic ATK (Invisible Air): +20 energy, +1 Skill Point, 100% (E3: 110%) ATK to one enemy, toughness 30. Fribbels BASIC hit 0.
 * - Skill (Strike Air): -1 Skill Point, +30 energy, blast 150% / 75% (E5: 165% / 82.5%), toughness 60 / 30. Fribbels SKILL hit 0 (the
 *   kit gives both parts' multiples; Fribbels prices one target). "Charged" when the test above holds BEFORE the Skill's own energy:
 *   each CR adds 14% (E5: 15.4%; E2: +7% more) to BOTH multiples (config: `DV_ExtraDmgRatio` is added to `Skill02[0]` and to
 *   `Skill02[1]`), then after the hits all CR is consumed for 8 fixed Energy each. Not charged: +3 CR before the hits.
 * - Ultimate (Excalibur): costs 360, +5 energy, 280% (E3: 308%) ATK to all enemies, toughness 120 each, then 10 hits of 110% (121%) on
 *   random enemies still standing, toughness 6 each (`Stance_One` 60 x 1/10). Fribbels ULT hit 0 for both parts. Afterwards her next
 *   Basic ATK is "Release, the Golden Scepter" and her Skill is disabled until she has used it (`MAvatar_Saber_00_Wind_Skill03_buff`).
 * - Enhanced Basic ATK (Release, the Golden Scepter; policy name `basic`, which plays it while it is due): +30 energy, +1 Skill Point,
 *   +2 CR at the start, 150% (E3: 165%) ATK to all enemies, toughness 60 each; with 2 enemies on the field (alive, counted at the start)
 *   another 150% (165%) to all, with 1 another 220% (242%) (config `Skill11` [2] / [3]: 2 for "Greater 1 and not Greater 2", else 1),
 *   no toughness. Fribbels BASIC hit 0 (`enhancedBasic` off: the kit gives the multiples). Fribbels adds the 1-enemy extra only and
 *   leaves out the 2-enemy one; the kit follows the text and the config.
 * - Talent (Dragon Reactor Core): +1 CR when entering combat (wave 1 only, config `ByCompareWaveCount Equal 1`). When any ally (an ally
 *   unit, memosprites included; not battle events) uses an Ultimate (`actionStarted`, before its hits, Saber's own included: the
 *   config's `OnListenBeforeSkillUse`), her DMG +60% (E5: 66%) for 2 of her turns (Fribbels `talentDmgBuff`) and +3 CR.
 * - Technique (Behold, the King of Knights): techniques on: at battle start ATK +35% for 2 of her turns (injected ATK%; Fribbels has no
 *   switch) and +2 CR.
 * - Knight of the Dragon (B1): CRIT Rate +20% (Fribbels `crBuff`). "Mana Burst" at battle start (once, not per wave) and at the start
 *   of each Enhanced Basic ATK. Whenever CR, her energy or her actions change (the config runs the check on every CR change, every
 *   energy change and after each of her skills), if she holds Mana Burst and the test above holds: Mana Burst is consumed, the team
 *   gains 1 Skill Point and she acts at once (`SetActionDelay 0`, and in her own turn the action's delay cost set to 0: built as a 100%
 *   advance, which during her turn lands on the gauge after it was refilled, so her next turn comes right after this one).
 * - Blessing of the Lake (B2): energy that does not fit under 360 (after Energy Regeneration Rate: the config's raw change) is stored,
 *   up to 120 (E6: 200), from any source (the engine's `energyOverflow`); after an Ultimate resolves the store is added as fixed energy
 *   and cleared. At battle start (wave 1) energy below 60% is raised to 60% (216).
 * - Crown of the Star (B3): on a Skill, CRIT DMG +50% for 2 of her turns (Fribbels `cdBuff`); CRIT DMG +4% for each CR gained this
 *   battle, at most 8 (injected CRIT DMG; Fribbels' `coreResonanceCdBuff` is all 8 or none, so it is given false).
 * - E1: Ultimate DMG +60% (Fribbels `e1DmgBuff`); after a Basic ATK (either) or a Skill, +1 CR. E2: each CR gained ignores 1% DEF, at
 *   most 15 (Fribbels `e2Buffs` is all 15: the difference is injected), and a charged Skill +7% per CR (in the kit's multiple). E4: Wind
 *   RES PEN +8%, and +4% after each Ultimate, at most 3 (Fribbels `e4ResPen` is all three: the difference is injected). E6: Ultimate
 *   Wind RES PEN +20% (`e6ResPen`); the store holds 200; +300 fixed energy after her 1st, 4th, 7th, ... Ultimate (IN-GAME CHECK SB-E6).
 *
 * Pricing switches, all live: `talentDmgBuff`, `crBuff`, `cdBuff`, `e1DmgBuff`, `e2Buffs`, `e4ResPen`, `e6ResPen`; `enhancedBasic`,
 * `enhancedSkill` false and `coreResonanceStacks` 0 (the multiples are the kit's; a kernel hit is priced per 100%), `coreResonanceCdBuff`
 * false (injected per CR), `gilgameshFuaBuff` false (Fribbels gives the Joint ATK's factor on every Ultimate, at Gilgamesh's maximum
 * Talent level; his kit injects it on the one Ultimate it covers, at his level). Injected: CRIT DMG 4% per B3 layer, ATK +35%
 * (Technique), the Talent's level difference (K15a), E2's and E4's missing layers. Nothing for teammates.
 *
 * With Gilgamesh (1509, `src/kits/gilgamesh.ts`; all the shared logic is in HIS ability config, Saber's has none): her attacks raise his
 * attack tally; his Joint ATK has her deal her half (600% of her ATK, Wind, no toughness, a Follow-Up ATK priced on her Fribbels UNIQUE
 * hit 0 with her own conditionals), gives her a fixed 120 energy (overflow goes to her Blessing of the Lake store and the Mana Burst
 * check runs, through `energyOverflow` / `energyGained`) and the modifier `GILGAMESH_SABER_ULT_MODIFIER`: her next Ultimate's DMG x 200%
 * (his kit's teammate state; quantity `gilgamesh_ult_factor`).
 *
 * Order inside her actions (config, and readings where it is silent):
 * - Skill: Skill Point, then (B3) the CRIT DMG buff, then the charged test on the energy before the Skill's 30, then (not charged) +3
 *   CR, the hits, CR consumed for energy, the Skill's 30 energy, E1's CR. Basic ATK: hit, 20 energy, +1 Skill Point, E1's CR. Enhanced
 *   Basic: Mana Burst, +2 CR, hits, 30 energy, +1 Skill Point, E1's CR. IN-GAME CHECK SB-1: the Skill's and Basic ATKs' own energy
 *   comes after the hits (the config's charged test adds the Skill's 30 itself, so it is not in "current Energy" at the Skill's start).
 *   It matters only for a Mana Burst check inside the action.
 * - Ultimate: the 360 are paid before the Ultimate starts, so "when using Ultimate" effects (A Thankless Coronation's 36 energy) land
 *   on an empty bar (IN-GAME CHECK SB-2; the other order would store them as overflow and give them back after the Ultimate, the same
 *   result unless the store is near its cap or B2 is locked); the Talent and the light cone fire at `actionStarted`; +5 energy; hits;
 *   the store; E4; E6.
 *
 * IN-GAME CHECK notes (also in docs/in-game-checks.md):
 * - SB-1, SB-2 above.
 * - SB-3: the Talent counts her own Ultimate ("any ally target"; config `OnListenBeforeSkillUse` with every light-team unit): her own
 *   Ultimate gets +60% DMG and +3 CR. Fribbels' default has `talentDmgBuff` on for the Ultimate too.
 * - SB-4: 2-turn effects she gets during her own turn (B3's CRIT DMG) count from her next turn (the engine's rule).
 * - SB-5: Mana Burst's "acts at once" as a 100% advance: with other units also at 0, she goes first among those advanced by the same
 *   ability and after units already at 0 (the engine's tie rule).
 * - SB-E6: E6's "can trigger 1 time after every 3 Ultimate uses": the config counts down a value set to 3 with an `Add` of no stated
 *   value; read as -1 (the text), so the 1st, 4th, 7th ... Ultimates give 300.
 *
 * Expected value: the charged test and the Mana Burst test are thresholds on expected energy (enemy hits give energy by aggro share):
 * the documented approximation (DESIGN.md "Known approximations").
 *
 * NOT MODELLED:
 * - The Talent's own "energy +10" (`SkillP01` SPBase): the Talent is never used as an action.
 * - The Technique's overworld part; its battle part is modelled.
 */

const MAX_ENERGY = 360
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ENHANCED_ENERGY = 30
const ULT_ENERGY = 5
const ENERGY_PER_CR = 8
const CR_MAX = 99
const CR_ENTRY = 1
const CR_SKILL = 3
const CR_ENHANCED = 2
const CR_TALENT = 3
const CR_TECHNIQUE = 2
const CR_E1 = 1
const TALENT_TURNS = 2
const TECHNIQUE_TURNS = 2
const TECHNIQUE_ATK = 0.35
const STORE_MAX = 120
const STORE_MAX_E6 = 200
const START_ENERGY_SHARE = 0.6
const B3_TURNS = 2
const B3_CD_PER_CR = 0.04
const B3_MAX_LAYERS = 8
const E2_DEF_PER_CR = 0.01
const E2_MAX_LAYERS = 15
const E2_SKILL_PER_CR = 0.07
const E4_RES_PER_ULT = 0.04
const E4_MAX_STACKS = 3
const E6_ENERGY = 300
const E6_EVERY = 3

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT = 120
const TOUGHNESS_ULT_HIT = 6
const TOUGHNESS_ENHANCED = 60
/**
 * In-game hits (`HitPart.hitSplit`: the opt-in Monte Carlo crit draw only; review fixes 2026-12-11, from the ability data's HitSplitRatio):
 * the Skill (`Skill02_Phase02`) 0.1 / 0.1 / 0.1 / 0.7 on the target and on each adjacent enemy; the Enhanced Basic ATK (`Skill11_Phase02`)
 * 0.5 / 0.5 on every enemy (its two extra damage tasks, the kit's extra part, one hit each). The Ultimate's AoE is one hit.
 */
const SKILL_SPLIT = [0.1, 0.1, 0.1, 0.7] as const
const ENHANCED_SPLIT = [0.5, 0.5] as const
const ULT_HITS = 10

export const SABER_ID = '1014'
export const TALENT_MODIFIER = 'saber.talent_dmg'
export const B3_MODIFIER = 'saber.crown_crit_dmg'
export const TECHNIQUE_MODIFIER = 'saber.technique_atk'
/**
 * Gilgamesh's Joint ATK factor on her next Ultimate (`Avatar_Gilgamesh_00_SaberUltraBuff`): put on her by his kit (`src/kits/gilgamesh.ts`),
 * priced and removed there. Defined here so the two kits do not import each other.
 */
export const GILGAMESH_SABER_ULT_MODIFIER = 'gilgamesh.saber_ult_factor'

/** Skill ids in the level table (data/levels/1014.json). */
const ID = { basic: '101401', skill: '101402', ult: '101403', talent: '101404', enhanced: '101408' }

/** Ability numbers at the maximum level her eidolon allows (the in-game Lv6 / Lv7 and Lv10 / Lv12 lines). */
export function saberScalings(eidolon: number) {
  const e3 = eidolon >= 3 // Ultimate +2, Basic ATK +1
  const e5 = eidolon >= 5 // Skill +2, Talent +2
  return {
    basic: e3 ? 1.1 : 1.0,
    enhanced: e3 ? 1.65 : 1.5,
    enhancedTwo: e3 ? 1.65 : 1.5,
    enhancedOne: e3 ? 2.42 : 2.2,
    skill: e5 ? 1.65 : 1.5,
    skillAdjacent: e5 ? 0.825 : 0.75,
    skillPerCr: e5 ? 0.154 : 0.14,
    ult: e3 ? 3.08 : 2.8,
    ultHit: e3 ? 1.21 : 1.1,
    talentDmg: e5 ? 0.66 : 0.6,
  }
}

export const Saber: Kit = {
  characterId: SABER_ID,
  path: 'Destruction',
  element: 'Wind',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  // Every ability's numbers and the three major traces (K15, K15a).
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const s = saberScalings(e)
    // Multiples at the member's level: the maximum's times the table's ratio (1 without a table).
    const m = {
      basic: s.basic * lv.ratio('basic', ID.basic, 0),
      enhanced: s.enhanced * lv.ratio('basic', ID.enhanced, 0),
      enhancedTwo: s.enhancedTwo * lv.ratio('basic', ID.enhanced, 2),
      enhancedOne: s.enhancedOne * lv.ratio('basic', ID.enhanced, 3),
      skill: s.skill * lv.ratio('skill', ID.skill, 0),
      skillAdjacent: s.skillAdjacent * lv.ratio('skill', ID.skill, 1),
      skillPerCr: s.skillPerCr * lv.ratio('skill', ID.skill, 3) + (e >= 2 ? E2_SKILL_PER_CR : 0),
      ult: s.ult * lv.ratio('ult', ID.ult, 0),
      ultHit: s.ultHit * lv.ratio('ult', ID.ult, 1),
    }
    const talentDmgDelta = lv.delta('talent', ID.talent, 2)
    const b1 = lv.major(1)
    const b2 = lv.major(2)
    const b3 = lv.major(3)
    const storeMax = e >= 6 ? STORE_MAX_E6 : STORE_MAX

    let cr = 0
    /** Overflow energy (B2). */
    let store = 0
    let manaBurst = b1
    /** After an Ultimate, until the Enhanced Basic ATK is used. */
    let enhancedDue = false
    /** B3 CRIT DMG layers and E2 DEF-ignore layers: CR gained this battle, capped. */
    let b3Layers = 0
    let e2Layers = 0
    let e4Stacks = 0
    let ultimates = 0
    /** E6's countdown (the config's `MAvatar_Saber_00_Rank06_Count`, starting at 1). */
    let e6Count = 1

    const alive = () => !party.get(me).downed
    const energy = () => party.get(me).energy
    /** The config's "Energy can be fully regenerated by the Skill and consuming CR" test. */
    const canFill = () => cr > 0 && MAX_ENERGY <= energy() + ENERGY_PER_CR * cr + SKILL_ENERGY * (1 + party.get(me).energyRegen) + 1e-9

    const surgeCheck = () => {
      if (!manaBurst || !alive() || !timeline.has(me) || !canFill()) return
      manaBurst = false
      battle.gainSkillPoints(1, me)
      timeline.advance(me, 1)
    }
    const gainCr = (n: number) => {
      cr = Math.min(CR_MAX, cr + n)
      if (b3) b3Layers = Math.min(B3_MAX_LAYERS, b3Layers + n)
      if (e >= 2) e2Layers = Math.min(E2_MAX_LAYERS, e2Layers + n)
      surgeCheck()
    }
    const ownTurns = (turns: number) => ({ turns, tick: 'turnEnd' as const })

    // B2: energy that did not fit.
    timeline.bus.on('energyOverflow', ({ unit, amount }) => {
      if (unit !== me || !b2) return
      store = Math.min(storeMax, store + amount)
    })
    timeline.bus.on('energyGained', ({ unit }) => {
      if (unit === me) surgeCheck()
    })
    // Talent: any ally's Ultimate, before its hits (her own included: IN-GAME CHECK SB-3).
    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (kind !== 'ultimate' || !battle.isAlly(actor) || !alive()) return
      modifiers.apply({ id: TALENT_MODIFIER, target: me, source: me, duration: ownTurns(TALENT_TURNS) })
      gainCr(CR_TALENT)
    })
    timeline.bus.on('actionUsed', ({ actor }) => {
      if (actor === me) surgeCheck()
    })

    const e1Cr = () => {
      if (e >= 1) gainCr(CR_E1)
    }

    const basicAttack = () =>
      battle.performAction(me, 'basic', 'basic', () => {
        battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: m.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
        party.gainEnergy(me, BASIC_ENERGY)
        battle.gainSkillPoints(1)
        e1Cr()
      })

    const enhancedBasic = () =>
      battle.performAction(me, 'enhanced_basic', 'basic', () => {
        if (b1) manaBurst = true
        gainCr(CR_ENHANCED)
        // Alive enemies when it starts (config `SetDynamicValueByCharacterCount AliveOnly`).
        const count = battle.enemies.ids.length
        const extra = count === 1 ? m.enhancedOne : count === 2 ? m.enhancedTwo : 0
        const parts: HitPart[] = [{ shape: 'aoe', scaling: m.enhanced, hit: 0, toughness: TOUGHNESS_ENHANCED, hitSplit: ENHANCED_SPLIT }]
        if (extra > 0) parts.push({ shape: 'aoe', scaling: extra, hit: 0 })
        battle.attack({ attacker: me, ability: 'BASIC', parts })
        enhancedDue = false
        party.gainEnergy(me, ENHANCED_ENERGY)
        battle.gainSkillPoints(1)
        e1Cr()
      })

    const skill = () =>
      battle.performAction(me, 'skill', 'skill', () => {
        battle.spendSkillPoints(1)
        if (b3) modifiers.apply({ id: B3_MODIFIER, target: me, source: me, duration: ownTurns(B3_TURNS) })
        const charged = canFill()
        const used = charged ? cr : 0
        if (!charged) gainCr(CR_SKILL)
        const bonus = used * m.skillPerCr
        battle.attack({
          attacker: me,
          ability: 'SKILL',
          parts: [{
            shape: 'blast',
            scaling: m.skill + bonus,
            adjacent: m.skillAdjacent + bonus,
            hit: 0,
            toughness: TOUGHNESS_SKILL,
            adjacentToughness: TOUGHNESS_SKILL_ADJACENT,
            hitSplit: SKILL_SPLIT,
          }],
        })
        if (used > 0) {
          cr -= used
          party.gainEnergy(me, ENERGY_PER_CR * used, { fixed: true })
        }
        party.gainEnergy(me, SKILL_ENERGY)
        e1Cr()
      })

    const ultimate = () => {
      // Paid before the Ultimate starts (IN-GAME CHECK SB-2).
      party.setEnergy(me, 0)
      battle.performAction(me, 'ultimate', 'ultimate', () => {
        party.gainEnergy(me, ULT_ENERGY)
        battle.attack({
          attacker: me,
          ability: 'ULT',
          parts: [
            { shape: 'aoe', scaling: m.ult, hit: 0, toughness: TOUGHNESS_ULT },
            { shape: 'bounce', scaling: m.ultHit, hits: ULT_HITS, hit: 0, toughness: TOUGHNESS_ULT_HIT },
          ],
        })
        enhancedDue = true
        ultimates += 1
        // B2 (OnAfterSkillUse): the store comes back as fixed energy.
        if (store > 0) {
          const back = store
          store = 0
          party.gainEnergy(me, back, { fixed: true })
        }
        if (e >= 4) e4Stacks = Math.min(E4_MAX_STACKS, e4Stacks + 1)
        if (e >= 6) {
          if (e6Count > 1) e6Count -= 1
          else {
            e6Count = E6_EVERY
            party.gainEnergy(me, E6_ENERGY, { fixed: true })
          }
        }
      })
    }

    const injected = (): InjectedBuff[] => {
      const buffs: InjectedBuff[] = []
      if (b3Layers > 0) buffs.push({ stat: 'CRIT_DMG', value: B3_CD_PER_CR * b3Layers, target: 'self', label: 'Saber Crown of the Star (CR gained)' })
      if (modifiers.has(me, TECHNIQUE_MODIFIER)) buffs.push({ stat: 'ATK_PERCENT', value: TECHNIQUE_ATK, target: 'self', label: 'Saber Technique' })
      if (modifiers.has(me, TALENT_MODIFIER)) buffs.push(...levelBuff('DMG_PERCENT', talentDmgDelta, 'self', 'Saber Talent DMG'))
      // Fribbels gives all 15 (E2) and all 3 (E4) layers: take away the ones not gained yet.
      if (e >= 2 && e2Layers < E2_MAX_LAYERS) buffs.push({ stat: 'DEF_PEN', value: -E2_DEF_PER_CR * (E2_MAX_LAYERS - e2Layers), target: 'self', label: 'Saber E2 layers not gained' })
      if (e >= 4 && e4Stacks < E4_MAX_STACKS) buffs.push({ stat: 'RES_PEN', value: -E4_RES_PER_ULT * (E4_MAX_STACKS - e4Stacks), target: 'self', label: 'Saber E4 stacks not gained' })
      return buffs
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => (enhancedDue ? enhancedBasic() : basicAttack()),
        },
        skill: {
          kind: 'skill',
          canUse: () => !enhancedDue && battle.skillPoints >= 1 - 1e-9,
          use: () => {
            if (enhancedDue) throw new Error(`${me}: her Skill is disabled until she uses the Enhanced Basic ATK her Ultimate gave`)
            skill()
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => energy() >= MAX_ENERGY - 1e-9,
          use: () => ultimate(),
        },
      },

      quantities: {
        core_resonance: () => cr,
        /** Whether a Skill used now would be charged (consume CR for multiple and energy). */
        skill_charged: () => canFill(),
        /** Her next Basic ATK is the Enhanced one (after an Ultimate); her Skill is disabled until then. */
        enhanced_basic: () => enhancedDue,
        mana_burst: () => manaBurst,
        overflow_energy: () => store,
        crown_layers: () => b3Layers,
        talent_dmg: () => modifiers.has(me, TALENT_MODIFIER),
        /** Gilgamesh's Joint ATK has set her next Ultimate's DMG factor (his kit). */
        gilgamesh_ult_factor: () => modifiers.has(me, GILGAMESH_SABER_ULT_MODIFIER),
      },

      attackerState: () => {
        const buffs = injected()
        return {
          ...(buffs.length > 0 && { injectedBuffs: buffs }),
          characterConditionals: {
            enhancedBasic: false,
            enhancedSkill: false,
            coreResonanceStacks: 0,
            coreResonanceCdBuff: false,
            talentDmgBuff: modifiers.has(me, TALENT_MODIFIER),
            crBuff: b1,
            cdBuff: modifiers.has(me, B3_MODIFIER),
            gilgameshFuaBuff: false,
            e1DmgBuff: e >= 1,
            e2Buffs: e >= 2,
            e4ResPen: e >= 4,
            e6ResPen: e >= 6,
          },
        }
      },

      teammateState: (_attacker: Member, _enemy: UnitId): TeammateState => ({}),

      onBattleStart: ({ techniques }) => {
        // B2: energy below 60% is raised to 60% (wave 1 entry).
        if (b2 && energy() < START_ENERGY_SHARE * MAX_ENERGY) party.setEnergy(me, START_ENERGY_SHARE * MAX_ENERGY)
        gainCr(CR_ENTRY)
        if (techniques) {
          modifiers.apply({ id: TECHNIQUE_MODIFIER, target: me, source: me, duration: ownTurns(TECHNIQUE_TURNS) })
          gainCr(CR_TECHNIQUE)
        }
      },
    }
  },
}
