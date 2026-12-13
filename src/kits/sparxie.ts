import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Sparxie (game id 1501), the first kit on the Elation core (src/battle/elation.ts, docs/elation.md). From the 4.7.0 in-game text
 * (`node tools/gamedata/kit-text.mjs 1501 .gamedata-merged`), the ability parameters in AvatarSkillConfig (150102: [20, 28, 3, 7, 4])
 * and Fribbels' `Sparxie.ts` (vendor/hsr-optimizer/src/lib/conditionals/character/1500/Sparxie.ts). Elation, Fire, 160 energy.
 *
 * Abilities
 * - Basic ATK (Cat Got Your Flametongue?): +20 energy, +1 Skill Point, 100% ATK (110% at E3) to one enemy, toughness 30. BASIC hit 0.
 * - Skill (Boom! Sparxicle's Poppin'), policy action `skill`: -1 Skill Point (Thrill first, below), no energy. Starts the livestream:
 *   the Basic ATK becomes "Bloom! Winner Takes All" and "Engagement Farming" triggers once. The turn goes on (`continuesTurn`) until
 *   the Bloom ends it. "Not considered as using a Skill": the Skill and each Engagement Farming are not logged as actions (no
 *   `actionUsed`); their Skill Points are consumed with `by` Sparxie, so Skill Point listeners see them.
 * - Engagement Farming, policy action `engagement`: while livestreaming, at most 20 per livestream (the Skill's own included), each
 *   -1 Skill Point (Thrill first): the Bloom's multiple +20% on the target and +10% on the adjacent (22% / 11% at E3), and one random
 *   gift: "Straight Fire" (2 Punchline and 2 Skill Points) or "Unreal Banger" (1 Punchline). See "The gifts" below.
 * - Bloom! Winner Takes All (the Basic ATK while livestreaming, policy action `basic`): +40 energy, +1 Skill Point, Fire DMG of
 *   (100% + 20% per Engagement Farming) ATK to the target and (50% + 10% per) to the adjacent (110% / 55% base at E3), toughness 30 /
 *   15. Ends the livestream and the turn. BASIC hit 0 with Fribbels' `enhancedBasic` and `engagementFarmingStacks`.
 * - Ultimate (Party's Wildin' and Camera's Rollin'): costs 160, +5 energy. Gains 2 Punchline, then Fire DMG of (0.6 x Elation + 50%)
 *   ATK (54% at E5) to all enemies, toughness 60. ULT hit 0 (an ATK hit with an Elation term: the part states 0.5 + 0.6 x her live
 *   Elation, from `Battle.combatStats`).
 * - Talent (Sleight of Sparx Hand), while she holds Certified Banger (`Elation.holdsCertifiedBanger`): the Bloom also deals 40%
 *   Fire Elation DMG to the target (toughness 15) and 20% to the adjacent, plus 1 instance of 20% to 1 random attacked enemy (the target
 *   or an adjacent) per Engagement Farming triggered; the Ultimate also deals 48% Fire Elation DMG to all. (44% / 22% / 52.8% at E5.)
 *   Priced with her Certified Banger as the Punchline count (Fribbels' `certifiedBangerStacks`): BASIC hit 1, ULT hit 1.
 * - Elation Skill (Signal Overflow: The Great Encore!), used in every Aha Instant: 50% Fire Elation DMG to all enemies (toughness 20)
 *   and 20 instances of 25% to one random enemy each (toughness 5 each); 55% / 27.5% at E5 (Fribbels: Lv11 52.5% / 26.25% at E3).
 *   Grants 2 Thrill; +5 energy. ELATION_SKILL hit 0, priced with `Elation.punchlineTakenIntoAccount()` as `punchlineStacks`.
 * - Thrill: "can be used to offset Sparxie's Skill Point consumption. Consuming Thrill is considered as consuming Skill Points." Her
 *   Skill and Engagement Farming spend Thrill first when she has any (IN-GAME CHECK: Thrill before the team's Skill Points), through
 *   `Battle.consumeSkillPointOffset`, so it counts as consumed Skill Points (Tengoku@Livestream, Sparkle's Figment). No cap is stated.
 * - Technique (Content Monetization): with her technique on, the team recovers 2 Skill Points at battle start, and her 50% ATK Fire
 *   hit on all enemies (`MAvatar_Sparxie_00_Maze_Damage`: OnEnterBattle, first wave only, no Toughness) is dealt at battle entry
 *   outside any action (`Battle.techniqueAttack`), priced per ATK multiple on her plain Basic ATK request (Fribbels has no Technique
 *   hit; Basic ATK DMG bonuses would wrongly apply). Order at battle entry: the queue of inserted actions (party order), not the
 *   game's OnEnterBattle-before-inserted-abilities (no number of hers depends on it).
 *
 * Traces
 * - Sweet! Punchline Signing (A2): Elation +5% per 100 ATK above 2,000, up to +80%. Fribbels' `atkToElation` converts it itself.
 * - Dazzling! Persona Kaleidoscope (A4): her Ultimate additionally gains 2 / 4 / 8 Punchline and 1 / 1 / 4 Thrill with 1 / 2 / 3 or more
 *   Elation characters on the field (`Elation.elationCount`, herself included).
 * - Frenzy! Palette of Truth and Lies (A6): all allies' CRIT DMG +8% per Punchline currently owned, up to +80%. Fribbels'
 *   `punchlineCritDmg` with `punchlineStacks` = the live pool, for her and as a teammate. During an extra Aha turn her `punchlineStacks`
 *   is the fixed amount (her Elation Skill's hit needs it), so the difference between the pool's and the fixed amount's CRIT DMG is
 *   injected for her own price (and E1's RES PEN likewise).
 *
 * Eidolons (Fribbels' keys in brackets)
 * - E1: when an Aha Instant ends, +5 Punchline; all allies' All-Type RES PEN +1.5% per Punchline owned, up to 15% [`e1PunchlineResPen`].
 * - E2: when an Aha Instant ends, she gains 1 extra turn and 2 Thrill; per Thrill consumed, her CRIT DMG +10% for 2 turns, up to 4
 *   stacks (one modifier; a consumption adds a stack and renews the duration: IN-GAME CHECK) [`e2ThrillStacks`].
 * - E3 / E5: ability levels (the numbers above).
 * - E4: her Ultimate additionally gains 5 Punchline and her Elation +36% for 3 turns [`e4UltElation`].
 * - E6: All-Type RES PEN +20%; the Elation Skill's random instances +1 per Punchline taken into account, up to 40 in all [`e6ResPen`].
 *
 * The gifts (expected value). The text says only "randomly gains one of the following gifts". The ability's own parameters are
 * [20, 28, 3, 7, 4] (20 is the cap the text prints; the rest are not in the text). Read, as FiniteHSR's research does (a pool of 28
 * gifts holding 3 "Straight Fire", drawn without replacement, a fresh pool for every livestream, and a "Straight Fire" forced on the 7th
 * draw after the last one, the count carried across livestreams; the 4 is not explained), the kit keeps the exact distribution of
 * (Straight Fire left, Unreal Banger left, draws since the last Straight Fire) and gives each Engagement Farming the expected gift:
 * 1 + p Punchline and 2p Skill Points, p the chance this draw is a Straight Fire (3/28 = 0.107 on a fresh pool with no pity, rising with
 * pity). Skill Points are therefore fractional; the 5-point cap on an expected value is a threshold approximation (DESIGN.md, "Known
 * approximations"). IN-GAME CHECK: the whole gift law. The literal alternative, an even chance, gives 1.5 Punchline and 1 Skill Point
 * per Engagement Farming (`GIFT_LAW.evenChance` would be the switch; not offered).
 *
 * Where game text and Fribbels differ, and which the kit follows:
 * - Fribbels prices the Bloom's adjacent targets nowhere (one hit per primary) and spreads the Talent's random instances over all
 *   enemies (`/ enemyCount`); the kit follows the text: blast parts for the adjacent, and the random instances over the attacked enemies.
 * - Fribbels counts the Elation Skill's bounces over every enemy; so does the text ("one random enemy").
 * - Fribbels' Innate Trace multiplier (Faces of Elation, Aeon Aha's ascension) is off unless Aeon Aha (1511) is in the team, which no
 *   NouSR team can be (no kit): NOT MODELLED.
 *
 * IN-GAME CHECK notes:
 * - The Skill's own Engagement Farming is included in the Skill's 1 Skill Point (Fribbels: `skillPointsUsed` = Engagement Farming
 *   count), and in the 20.
 * - The Ultimate's Punchline (2, Dazzling, E4) is gained before its damage, so Frenzy's CRIT DMG already counts it.
 * - Thrill is spent before the team's Skill Points.
 * - The Talent's random instances land on the Bloom's attacked enemies (target and adjacent) with equal chance.
 * - E2's extra turn: whatever the policy does on it (the livestream may start again).
 *
 * NOT MODELLED:
 * - Aeon Aha's ascension (above). Ability levels below the maximum (no level table for 1501 yet): the kit runs at its eidolon's maximum.
 * - "Block" (out of combat).
 */

const MAX_ENERGY = 160
const BASIC_ENERGY = 20
const BLOOM_ENERGY = 40
const ULT_ENERGY = 5
const ELATION_SKILL_ENERGY = 5
const ULT_PUNCHLINE = 2
const MAX_ENGAGEMENT = 20
const ELATION_SKILL_THRILL = 2
const ELATION_SKILL_INSTANCES = 20
const ELATION_SKILL_MAX_INSTANCES = 40
const TECHNIQUE_SKILL_POINTS = 2
const TECHNIQUE_ATK = 0.5

const FRENZY_PER_PUNCHLINE = 0.08
const FRENZY_MAX = 0.8
const E1_INSTANT_PUNCHLINE = 5
const E1_RES_PEN_PER_PUNCHLINE = 0.015
const E1_RES_PEN_MAX = 0.15
const E2_THRILL = 2
const E2_MAX_STACKS = 4
const E2_TURNS = 2
const E4_PUNCHLINE = 5
const E4_TURNS = 3

const TOUGHNESS_BASIC = 30
const TOUGHNESS_BLOOM = 30
const TOUGHNESS_BLOOM_ADJACENT = 15
const TOUGHNESS_ULT = 60
const TOUGHNESS_TALENT = 15
const TOUGHNESS_ELATION_AOE = 20
const TOUGHNESS_ELATION_INSTANCE = 5

/** The gift law read from the Skill's parameters [20, 28, 3, 7, 4] (see the header). IN-GAME CHECK. */
export const GIFT_LAW = { pool: 28, straightFire: 3, pityDraw: 7 } as const
const STRAIGHT_FIRE_PUNCHLINE = 2
const STRAIGHT_FIRE_SKILL_POINTS = 2
const UNREAL_BANGER_PUNCHLINE = 1

export const E2_MODIFIER = 'sparxie.e2_crit_dmg'
export const E4_MODIFIER = 'sparxie.e4_elation'

/** Ability numbers by eidolon: the in-game Lv6/Lv7 (Basic ATK), Lv10/Lv12 lines, and Fribbels' Lv11 for the Elation Skill at E3. */
export function sparxieScalings(eidolon: number) {
  const e3 = eidolon >= 3 // Skill +2, Basic ATK +1, Elation Skill +1
  const e5 = eidolon >= 5 // Ultimate +2, Talent +2, Elation Skill +1
  const elationSkill = e5 ? (e3 ? 0.55 : 0.525) : e3 ? 0.525 : 0.5
  return {
    basic: e3 ? 1.1 : 1.0,
    bloom: e3 ? 1.1 : 1.0,
    bloomAdjacent: e3 ? 0.55 : 0.5,
    engagement: e3 ? 0.22 : 0.2,
    engagementAdjacent: e3 ? 0.11 : 0.1,
    ult: e5 ? 0.54 : 0.5,
    ultElation: 0.6,
    talentMain: e5 ? 0.44 : 0.4,
    talentAdjacent: e5 ? 0.22 : 0.2,
    talentInstance: e5 ? 0.22 : 0.2,
    talentUlt: e5 ? 0.528 : 0.48,
    elationAoe: elationSkill,
    elationInstance: elationSkill / 2,
  }
}

/** Dazzling! Persona Kaleidoscope: [Punchline, Thrill] by Elation characters on the field. */
export function dazzling(elationCharacters: number): [number, number] {
  if (elationCharacters >= 3) return [8, 4]
  if (elationCharacters === 2) return [4, 1]
  if (elationCharacters === 1) return [2, 1]
  return [0, 0]
}

/**
 * The exact distribution of the gift draws (see the header): states (Straight Fire left, Unreal Banger left, draws since the last
 * Straight Fire) with their probabilities. `startLivestream` fills a fresh pool keeping the pity count's distribution; `draw` returns
 * the chance that this draw is a Straight Fire and moves the distribution on.
 */
export class GiftOdds {
  private dist = new Map<string, number>()
  private pity = new Map<number, number>([[0, 1]])

  startLivestream(): void {
    this.dist = new Map()
    for (const [p, w] of this.pity) this.add(this.dist, GIFT_LAW.straightFire, GIFT_LAW.pool - GIFT_LAW.straightFire, p, w)
  }

  draw(): number {
    const next = new Map<string, number>()
    let chance = 0
    for (const [key, w] of this.dist) {
      const [g, m, p] = key.split(',').map(Number) as [number, number, number]
      const forced = p >= GIFT_LAW.pityDraw - 1 && g > 0
      const sf = g + m === 0 ? 0 : forced ? 1 : g / (g + m)
      chance += w * sf
      if (sf > 0) this.add(next, g - 1, m, 0, w * sf)
      if (sf < 1) this.add(next, g, m - 1, p + 1, w * (1 - sf))
    }
    this.dist = next
    this.pity = new Map()
    for (const [key, w] of this.dist) {
      const p = Number(key.split(',')[2])
      this.pity.set(p, (this.pity.get(p) ?? 0) + w)
    }
    return chance
  }

  private add(map: Map<string, number>, g: number, m: number, p: number, w: number): void {
    if (!(w > 0)) return
    const key = `${g},${m},${p}`
    map.set(key, (map.get(key) ?? 0) + w)
  }
}

export const Sparxie: Kit = {
  characterId: '1501',
  path: 'Elation',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, elation } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const s = sparxieScalings(e)
    const lv = levelsOf(self)
    const sweet = lv.major(1)
    const dazzlingOn = lv.major(2)
    const frenzy = lv.major(3)

    let thrill = 0
    let livestream = false
    let engagements = 0
    const gifts = new GiftOdds()

    const alive = () => !party.get(me).downed
    const holdsCb = () => elation.holdsCertifiedBanger(me)

    /** Pays one Skill Point for the Skill or an Engagement Farming: Thrill first. */
    const pay = () => {
      if (thrill >= 1) {
        thrill -= 1
        battle.consumeSkillPointOffset(1, me, 'thrill')
        onThrillConsumed(1)
      } else battle.spendSkillPoints(1, me)
    }
    const canPay = () => thrill >= 1 || battle.skillPoints >= 1 - 1e-9

    const onThrillConsumed = (n: number) => {
      if (e < 2) return
      const stacks = Math.min(E2_MAX_STACKS, (modifiers.get(me, E2_MODIFIER)?.stacks ?? 0) + n)
      modifiers.apply({ id: E2_MODIFIER, target: me, source: me, stacks, duration: { turns: E2_TURNS, tick: 'turnEnd' } })
    }

    const engagementFarming = () => {
      engagements += 1
      const p = gifts.draw()
      elation.gainPunchline(p * STRAIGHT_FIRE_PUNCHLINE + (1 - p) * UNREAL_BANGER_PUNCHLINE, me)
      if (p > 0) battle.gainSkillPoints(p * STRAIGHT_FIRE_SKILL_POINTS, me)
    }

    /** The enemies the Bloom attacks: the primary and its neighbours. */
    const attacked = (): UnitId[] => [battle.primary, ...battle.adjacentEnemies(battle.primary)]

    const bloom = () => {
      const n = engagements
      battle.performAction(me, 'bloom', 'basic', () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BLOOM_ENERGY)
        const parts: HitPart[] = [{
          shape: 'blast',
          scaling: s.bloom + s.engagement * n,
          adjacent: s.bloomAdjacent + s.engagementAdjacent * n,
          hit: 0,
          toughness: TOUGHNESS_BLOOM,
          adjacentToughness: TOUGHNESS_BLOOM_ADJACENT,
        }]
        if (holdsCb()) {
          parts.push({ shape: 'blast', scaling: s.talentMain, adjacent: s.talentAdjacent, hit: 1, toughness: TOUGHNESS_TALENT })
          if (n > 0) {
            const targets = attacked()
            for (const target of targets) {
              parts.push({
                shape: 'single',
                target,
                scaling: (s.talentInstance * n) / targets.length,
                hit: 1,
                random: { hits: n, chance: 1 / targets.length, group: 'sparxie.talent' },
              })
            }
          }
        }
        battle.attack({ attacker: me, ability: 'BASIC', parts })
      })
      livestream = false
      engagements = 0
    }

    // ---------------------------------------------------------------- Elation Skill
    elation.registerElationSkill(me, {
      name: 'signal_overflow',
      use: () => {
        const taken = elation.punchlineTakenIntoAccount()
        const instances = e >= 6 ? Math.min(ELATION_SKILL_MAX_INSTANCES, ELATION_SKILL_INSTANCES + taken) : ELATION_SKILL_INSTANCES
        party.gainEnergy(me, ELATION_SKILL_ENERGY)
        battle.attack({
          attacker: me,
          ability: 'ELATION_SKILL',
          parts: [
            { shape: 'aoe', scaling: s.elationAoe, hit: 0, toughness: TOUGHNESS_ELATION_AOE },
            { shape: 'bounce', scaling: s.elationInstance, hits: instances, hit: 0, toughness: TOUGHNESS_ELATION_INSTANCE },
          ],
        })
        thrill += ELATION_SKILL_THRILL
      },
    })

    timeline.bus.on('ahaInstantEnded', () => {
      if (!alive()) return
      if (e >= 1) elation.gainPunchline(E1_INSTANT_PUNCHLINE, me)
      if (e >= 2) {
        thrill += E2_THRILL
        battle.grantExtraTurn(me)
      }
    })

    // ---------------------------------------------------------------- pricing
    const frenzyCd = (punchline: number) => (frenzy ? Math.min(FRENZY_MAX, punchline * FRENZY_PER_PUNCHLINE) : 0)
    const e1ResPen = (punchline: number) => (e >= 1 ? Math.min(E1_RES_PEN_MAX, punchline * E1_RES_PEN_PER_PUNCHLINE) : 0)

    /**
     * During an extra Aha turn her `punchlineStacks` is the fixed amount (for her Elation Skill), while Frenzy and E1 read the pool:
     * the difference is injected for her own price.
     */
    const fixedTurnCorrection = (): InjectedBuff[] => {
      const taken = elation.punchlineTakenIntoAccount()
      const pool = elation.punchline
      if (taken === pool) return []
      const buffs: InjectedBuff[] = []
      const cd = frenzyCd(pool) - frenzyCd(taken)
      if (cd !== 0) buffs.push({ stat: 'CRIT_DMG', value: cd, target: 'self', label: 'Sparxie Frenzy: pool, not the fixed amount' })
      const pen = e1ResPen(pool) - e1ResPen(taken)
      if (pen !== 0) buffs.push({ stat: 'RES_PEN', value: pen, target: 'self', label: 'Sparxie E1: pool, not the fixed amount' })
      return buffs
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => {
            if (livestream) {
              bloom()
              return
            }
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            })
          },
        },

        skill: {
          kind: 'skill',
          canUse: () => !livestream && canPay(),
          use: () => {
            pay()
            livestream = true
            engagements = 0
            gifts.startLivestream()
            engagementFarming()
          },
        },

        engagement: {
          kind: 'skill',
          canUse: () => livestream && engagements < MAX_ENGAGEMENT && canPay(),
          use: () => {
            pay()
            engagementFarming()
          },
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              const [extraPunchline, extraThrill] = dazzlingOn ? dazzling(elation.elationCount()) : [0, 0]
              elation.gainPunchline(ULT_PUNCHLINE + extraPunchline + (e >= 4 ? E4_PUNCHLINE : 0), me)
              thrill += extraThrill
              if (e >= 4) modifiers.apply({ id: E4_MODIFIER, target: me, source: me, duration: { turns: E4_TURNS, tick: 'turnEnd' } })
              // "(0.6 x Elation + 50%) of ATK": her Elation now, as the kernel prices this hit with it.
              const ultMultiple = s.ult + s.ultElation * (battle.combatStats(me).elation ?? 0)
              const parts: HitPart[] = [{ shape: 'aoe', scaling: ultMultiple, hit: 0, toughness: TOUGHNESS_ULT }]
              if (holdsCb()) parts.push({ shape: 'aoe', scaling: s.talentUlt, hit: 1 })
              battle.attack({ attacker: me, ability: 'ULT', parts })
            }),
        },
      },

      quantities: {
        thrill: () => thrill,
        livestream: () => livestream,
        engagement_farming: () => engagements,
        engagement_left: () => (livestream ? MAX_ENGAGEMENT - engagements : 0),
        e2_stacks: () => modifiers.get(me, E2_MODIFIER)?.stacks ?? 0,
      },

      continuesTurn: () => livestream,

      attackerState: () => {
        const buffs = fixedTurnCorrection()
        return {
          ...(buffs.length > 0 && { injectedBuffs: buffs }),
          characterConditionals: {
            enhancedBasic: livestream,
            punchlineStacks: elation.punchlineTakenIntoAccount(),
            certifiedBangerStacks: elation.certifiedBanger(me),
            engagementFarmingStacks: livestream ? engagements : 0,
            certifiedBanger: holdsCb(),
            atkToElation: sweet,
            punchlineCritDmg: frenzy,
            e1PunchlineResPen: e >= 1,
            e2ThrillStacks: e >= 2 ? (modifiers.get(me, E2_MODIFIER)?.stacks ?? 0) : 0,
            e4UltElation: e >= 4 && modifiers.has(me, E4_MODIFIER),
            e6ResPen: e >= 6,
          },
        }
      },

      teammateState: (_attacker: Member): TeammateState => ({
        characterConditionals: {
          punchlineStacks: elation.punchline,
          punchlineCritDmg: frenzy && alive(),
          e1PunchlineResPen: e >= 1 && alive(),
        },
      }),

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        battle.gainSkillPoints(TECHNIQUE_SKILL_POINTS, me)
        // The Technique's hit (`MAvatar_Sparxie_00_Maze_Damage`: OnEnterBattle, first wave only): 50% ATK Fire to all enemies, AttackType
        // Maze, no Toughness, outside any action. Fribbels has no Technique hit, so it is priced per ATK multiple on her plain Basic ATK
        // request (hit 0, `enhancedBasic` off at battle entry), as the Trailblazer (Remembrance)'s Technique hit. Queued at battle entry
        // so every battle-start effect is in place; it is an attack of its own (War Armor loses a layer: I1, ledger 178).
        battle.insertAtBattleStart(() => {
          battle.techniqueAttack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: TECHNIQUE_ATK, hit: 0, toughness: 0 }] }, 1)
        })
      },
    }
  },
}
