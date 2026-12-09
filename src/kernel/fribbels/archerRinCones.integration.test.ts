import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { FlickeringStars } from '../../equipment/flickeringStars'
import { GeniusOfBrilliantStars } from '../../equipment/geniusOfBrilliantStars'
import { TengokuLivestream } from '../../equipment/tengokuLivestream'
import { TheHellWhereIdealsBurn } from '../../equipment/theHellWhereIdealsBurn'
import { Archer } from '../../kits/archer'
import { RinTohsaka } from '../../kits/rinTohsaka'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * The Hell Where Ideals Burn (23046) on Archer and Flickering Stars (23061) on Rin Tohsaka, through the real kernel. What these pin:
 * - Fribbels' switches carry the text's numbers: the limit ATK is 4 Skill stacks' worth (40% / 10%), S5's is twice S1's (80% / 40%),
 *   4 stacks are 4 x 1 stack; Radiant Crown's DEF ignore gives the DEF multiplier the text's 20% (36% at S5) predicts on a teammate's
 *   hit, and its Skill DMG boost is S5 / S1 = 120 / 72 of the extra it adds to her Skill (her Basic ATK gets only the DEF part).
 * - A whole Circuit Connection turn at E1 with Rin E0 from 7 Skill Points: each of Archer's five Skills, his half of the Joint ATK and his
 *   follow-up equal a request written from the text: Hell's limit ATK on (cap 5 + 2 + 2 = 9), its stacks 0, 1, 2, 3, 4 (one after each
 *   Skill; the Joint and the follow-up after Skill 2 have 2), Radiant Crown off for Skill 1 and on from Skill 2 (2 + 2 Skill Points
 *   consumed by Archer in his turn), and Rin's half of the Joint ATK with Radiant Crown as the attacker.
 * - Rin's own Enhanced Skill in her turn: from 6 Skill Points it consumes 4 and every hit of it has Radiant Crown (Skill DMG +72% and the
 *   DEF ignore); from 5 it consumes 3 and has none (review-lc-23061 item 17). Priced per 100% of each hit's multiple (the bounce count
 *   does not change that price).
 */

/** Genius of Brilliant Stars 2 + Musketeer 2 (no DEF ignore of its own, so the DEF check sees only the cone's), Tengoku. */
const build: KernelBuild = {
  relicSet1: Sets.GeniusOfBrilliantStars,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.TengokuLivestream,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Quantum_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 12, [Stats.CD]: 10 },
}
const profile = loadEnemyProfile('generic-moc')
const ENEMY = { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false }
const BIG = 1e9

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const archerUnit = (superimposition = 1) => ({ characterId: '1015', lightConeId: '23046', eidolon: 1, superimposition })
const rinUnit = (superimposition = 1) => ({ characterId: '1508', lightConeId: '23061', eidolon: 0, superimposition })
const sets = [{ module: TengokuLivestream, pieces: 2 as const }]

const archer = (): MemberSetup => ({
  key: 'archer',
  kit: Archer,
  eidolon: 1,
  affinitiveEidolon: false,
  stats: { maxHp: BIG, def: 1000, baseSpd: 200 },
  kernel: { unit: archerUnit(), build },
  equipment: { lightCone: TheHellWhereIdealsBurn, sets },
})
const rin = (): MemberSetup => ({
  key: 'rin',
  kit: RinTohsaka,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: BIG, def: 1000, baseSpd: 50 },
  kernel: { unit: rinUnit(), build },
  equipment: { lightCone: FlickeringStars, sets },
})

interface ArcherState {
  cdBuff?: boolean
  skillEnhances?: number
  limit?: boolean
  hellStacks?: number
  crown?: boolean
  rinCd?: boolean
  tengoku?: boolean
  s?: number
  rinS?: number
}
/** Archer's request, from the text's switches. */
const archerRequest = (st: ArcherState): DamageRequest => ({
  attacker: {
    ...archerUnit(st.s ?? 1),
    characterConditionals: { cdBuff: st.cdBuff ?? false, skillEnhances: st.skillEnhances ?? 0, e2QuantumResPen: false, e4UltDmg: false, e6Buffs: false },
    lightConeConditionals: { spAtkBuff: st.limit ?? true, atkBuffStacks: st.hellStacks ?? 0 },
  },
  teammates: [{
    ...rinUnit(st.rinS ?? 1),
    characterConditionals: { elegantConduct: true, talentCdBuff: st.rinCd ?? false, ultDmgTakenDebuff: false, e2Buffs: false },
    lightConeConditionals: { radiantCrown: st.crown ?? false },
  }],
  build,
  setConditionals: { 'Genius of Brilliant Stars': false, 'Tengoku@Livestream': st.tengoku ?? false },
  enemy: ENEMY,
})

interface RinState {
  crown?: boolean
  s?: number
  talentCd?: boolean
  poise?: boolean
  tengoku?: boolean
  enhanced?: boolean
  spConsumed?: number
}
/** Rin's request, from the text's switches (plain Skill / Basic ATK / Joint). */
const rinRequest = (st: RinState): DamageRequest => ({
  attacker: {
    ...rinUnit(st.s ?? 1),
    characterConditionals: {
      enhancedSkill: st.enhanced ?? false, skillBounces: 0, enhancedSkillSpConsumed: st.spConsumed ?? 0, talentCdBuff: st.talentCd ?? false, elegantConduct: true,
      ladylikePoise: st.poise ?? true, ultDmgTakenDebuff: false, e2Buffs: false, e4TalentCdStacks: false, e6ResPen: false,
    },
    lightConeConditionals: { radiantCrown: st.crown ?? false },
  },
  teammates: [{ ...archerUnit(), characterConditionals: { e2QuantumResPen: false } }],
  build,
  setConditionals: { 'Genius of Brilliant Stars': false, 'Tengoku@Livestream': st.tengoku ?? false },
  enemy: ENEMY,
})
const perUnit = (r: DamageRequest, ability: string) => {
  const h = kernel.actionDamage(r).hits[ability]![0]!
  return h.damage / h.scaling!
}
const atk = (r: DamageRequest) => kernel.actionDamage(r).stats.ATK
const near = (a: number, b: number) => expect(a / b).toBeCloseTo(1, 9)

describe("Fribbels' switches carry the text's numbers", () => {
  it('Hell: limit ATK = 4 stacks (40% vs 10% per stack); S5 limit = 2 x S1 (80% vs 40%); 4 stacks = 4 x 1', () => {
    const off = atk(archerRequest({ limit: false }))
    const oneStack = atk(archerRequest({ limit: false, hellStacks: 1 })) - off
    expect(oneStack).toBeGreaterThan(0)
    near(atk(archerRequest({ limit: true })) - off, 4 * oneStack)
    near(atk(archerRequest({ limit: false, hellStacks: 4 })) - off, 4 * oneStack)
    const offS5 = atk(archerRequest({ limit: false, s: 5 }))
    near(atk(archerRequest({ limit: true, s: 5 })) - offS5, 2 * (atk(archerRequest({ limit: true })) - off))
  })

  it("Flickering Stars on a teammate's hit: the DEF multiplier of a 20% (S5: 36%) DEF ignore", () => {
    // DEF multiplier = (80 + 20) / ((L + 20) x (1 - ignore) + 80 + 20), attacker level 80, enemy level L; no other DEF ignore here.
    const L = profile.level
    const mult = (ignore: number) => 100 / ((L + 20) * (1 - ignore) + 100)
    const base = perUnit(archerRequest({ crown: false }), 'SKILL')
    near(perUnit(archerRequest({ crown: true }), 'SKILL') / base, mult(0.2) / mult(0))
    near(perUnit(archerRequest({ crown: true, rinS: 5 }), 'SKILL') / base, mult(0.36) / mult(0))
  })

  it("Flickering Stars on the wearer: her Basic ATK gets the DEF part only; her Skill's extra is 72% (S5 120%) of DMG boost", () => {
    const L = profile.level
    const mult = (ignore: number) => 100 / ((L + 20) * (1 - ignore) + 100)
    near(perUnit(rinRequest({ crown: true }), 'BASIC') / perUnit(rinRequest({ crown: false }), 'BASIC'), mult(0.2) / mult(0))
    // Skill: x (DEF part) x (1 + B + boost) / (1 + B). The boost's share over the DEF part, S5 vs S1, is 1.20 / 0.72 whatever B is.
    const extra = (s: number, ignore: number) => perUnit(rinRequest({ crown: true, s }), 'SKILL') / perUnit(rinRequest({ crown: false, s }), 'SKILL') / (mult(ignore) / mult(0)) - 1
    expect(extra(1, 0.2)).toBeGreaterThan(0)
    expect(extra(5, 0.36) / extra(1, 0.2)).toBeCloseTo(1.2 / 0.72, 9)
  })
})

describe('a Circuit Connection turn at E1, Archer with Hell and Rin with Flickering Stars', () => {
  it('five Skills, the Joint ATK after the 2nd and his follow-up, each at its own state', () => {
    const battle = new Battle({
      members: [archer(), rin()],
      policy: [
        { unit: 'archer', use: 'skill', when: [] },
        { unit: 'archer', use: 'basic', when: [] },
        { unit: 'rin', use: 'basic', when: [] },
      ],
      profile,
      enemyCount: 1,
      weaknesses: 'all',
      cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques: false },
      kernel,
    })
    const dealt: EngineEvents['damageDealt'][] = []
    battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
    // 7 Skill Points before his first turn (recovered by no ally: Guardian on, no Talent buff).
    battle.gainSkillPoints(4, 'x')
    expect(battle.skillPointCap).toBe(9)
    const r = battle.run()
    const turn = r.actions.filter((a) => a.at === r.actions[0]!.at)
    expect(turn.map((a) => `${a.actor}:${a.action}`)).toEqual([
      'archer:skill', 'archer:skill', 'rin:joint_follow_up', 'archer:talent_follow_up', 'archer:skill', 'archer:skill', 'archer:skill',
    ])
    const of = (attacker: string, ability: string) => dealt.filter((d) => d.attacker === attacker && d.ability === ability).map((d) => d.damage)
    const state = { cdBuff: true, rinCd: true }
    // Skill k: Archer's own stacks min(k - 1, 2); Hell stacks k - 1 (one per Skill before it); Radiant Crown and Tengoku from Skill 2
    // (the 4th Skill Point consumed in his turn comes before that Skill's hit).
    const expected: ArcherState[] = [0, 1, 2, 3, 4].map((k) => ({ ...state, skillEnhances: Math.min(k, 2), hellStacks: k, crown: k >= 1, tengoku: k >= 1 }))
    const skills = of('archer', 'SKILL').slice(0, 5)
    expect(skills).toHaveLength(5)
    skills.forEach((d, i) => near(d, perUnit(archerRequest(expected[i]!), 'SKILL') * 3.6))
    // His half of the Joint ATK and his follow-up after Skill 2: Hell has 2 stacks (HW2), no Skill stacks of his own.
    near(of('archer', 'UNIQUE')[0]!, perUnit(archerRequest({ ...state, hellStacks: 2, crown: true, tengoku: true }), 'UNIQUE') * 3)
    near(of('archer', 'FUA')[0]!, perUnit(archerRequest({ ...state, hellStacks: 2, crown: true, tengoku: true }), 'FUA') * 2)
    // Rin's half of the Joint ATK: Radiant Crown as the attacker (DEF ignore; it is not Skill DMG). Her Tengoku is off: it counts only
    // her own Skill Points (the wearer's, recording-checks-2026-12-09 section 5), and Archer's 4 are his.
    near(of('rin', 'UNIQUE')[0]!, perUnit(rinRequest({ crown: true, poise: true, tengoku: false }), 'UNIQUE') * 3)
    expect(perUnit(rinRequest({ crown: true, poise: true, tengoku: false }), 'UNIQUE')).toBeGreaterThan(perUnit(rinRequest({ crown: false, poise: true, tengoku: false }), 'UNIQUE'))
  })
})

describe("Rin's own Enhanced Skill triggers Flickering Stars", () => {
  for (const [before, consumed, crown] of [[6, 4, true], [5, 3, false]] as const) {
    it(`from ${before} Skill Points: ${consumed} consumed in her turn, Radiant Crown ${crown ? 'on' : 'off'} for its own hits`, () => {
      const battle = new Battle({
        members: [{ ...rin(), stats: { maxHp: BIG, def: 1000, baseSpd: 200 } }, { ...archer(), stats: { maxHp: BIG, def: 1000, baseSpd: 50 } }],
        policy: [{ unit: 'rin', use: 'skill', when: [] }, { unit: 'archer', use: 'basic', when: [] }],
        profile,
        enemyCount: 1,
        weaknesses: 'all',
        cycles: 1,
        start: { energy: 0, skillPoints: 3, techniques: false },
        kernel,
      })
      const dealt: EngineEvents['damageDealt'][] = []
      battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
      battle.gainSkillPoints(before - 3, 'x')
      const r = battle.run()
      expect(r.actions[0]).toMatchObject({ actor: 'rin', action: 'enhanced_skill', skillPointsBefore: before, skillPointsAfter: 2 })
      const hits = dealt.filter((d) => d.attacker === 'rin' && d.ability === 'SKILL')
      expect(hits.length).toBeGreaterThan(1)
      // Her Talent's CRIT DMG (her own consumption), Ladylike Poise (start of battle), her Tengoku (3 or more consumed in the turn).
      const price = perUnit(rinRequest({ enhanced: true, spConsumed: consumed, talentCd: true, poise: true, tengoku: true, crown }), 'SKILL')
      for (const d of hits) near(d.damage / d.scaling, price)
    })
  }
})
