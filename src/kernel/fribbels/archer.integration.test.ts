import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { EternalCalculus } from '../../equipment/eternalCalculus'
import { GeniusOfBrilliantStars } from '../../equipment/geniusOfBrilliantStars'
import { TengokuLivestream } from '../../equipment/tengokuLivestream'
import { TheFinaleOfALie } from '../../equipment/theFinaleOfALie'
import { Archer, archerScalings } from '../../kits/archer'
import { RinTohsaka } from '../../kits/rinTohsaka'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Archer through the real kernel, with Rin Tohsaka (E0, Eternal Calculus) as his teammate and his own The Finale of a Lie, Genius of
 * Brilliant Stars 4 pieces and Tengoku@Livestream. What these pin, each as Fribbels prices one hit (per 100% of the multiple, times the
 * text's multiple):
 * - The kernel's multiples equal the text's at E0, E3 and E5 (Basic ATK, Skill, Ultimate, Talent follow-up, his half of the Joint ATK).
 * - Basic ATK and the Ultimate by direct use, against a request written from the text's switches.
 * - A whole Circuit Connection turn at E1 from 7 Skill Points: five Skills with 0, 1, 2, 2, 2 stacks, Guardian, Rin's Talent CRIT DMG,
 *   Tengoku from the second Skill (4 Skill Points consumed in the turn), Umbra Devourer from the start of battle; Rin's Joint ATK after
 *   the second Skill (his half) and his talent follow-up after it; each against a request written from the text.
 * - E2's Quantum RES PEN on his Ultimate, and Rin's Elegant Conduct reaching his price.
 */

const build: KernelBuild = {
  relicSet1: Sets.GeniusOfBrilliantStars,
  relicSet2: Sets.GeniusOfBrilliantStars,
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

const archerUnit = (eidolon: number) => ({ characterId: '1015', lightConeId: '23056', eidolon, superimposition: 1 })
const rinUnit = { characterId: '1508', lightConeId: '24004', eidolon: 0, superimposition: 1 }
const sets = [{ module: GeniusOfBrilliantStars, pieces: 4 as const }, { module: TengokuLivestream, pieces: 2 as const }]

const archer = (eidolon: number): MemberSetup => ({
  key: 'archer',
  kit: Archer,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: BIG, def: 1000, baseSpd: 200 },
  kernel: { unit: archerUnit(eidolon), build },
  equipment: { lightCone: TheFinaleOfALie, sets },
})
const rin = (): MemberSetup => ({
  key: 'rin',
  kit: RinTohsaka,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: BIG, def: 1000, baseSpd: 50 },
  kernel: { unit: rinUnit, build },
  equipment: { lightCone: EternalCalculus, sets },
})

function setup(eidolon: number, energy = 0) {
  const battle = new Battle({
    members: [archer(eidolon), rin()],
    policy: [
      { unit: 'archer', use: 'skill', when: [] },
      { unit: 'archer', use: 'basic', when: [] },
      { unit: 'rin', use: 'basic', when: [] },
    ],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy, skillPoints: 3, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false })
  return { battle, dealt }
}
const of = (dealt: EngineEvents['damageDealt'][], attacker: string, ability: string) => dealt.filter((d) => d.attacker === attacker && d.ability === ability).map((d) => d.damage)
const near = (a: number, b: number) => expect(a / b).toBeCloseTo(1, 9)

interface ArcherState {
  cdBuff?: boolean
  stacks?: number
  rinCd?: boolean
  tengoku?: boolean
  umbra?: boolean
  e2?: boolean
  eidolon?: number
}
/** His request, written from the text's switches (not read from the kit). */
const archerRequest = (s: ArcherState): DamageRequest => {
  const e = s.eidolon ?? 1
  return {
    attacker: {
      ...archerUnit(e),
      characterConditionals: { cdBuff: s.cdBuff ?? false, skillEnhances: s.stacks ?? 0, e2QuantumResPen: s.e2 ?? false, e4UltDmg: e >= 4, e6Buffs: e >= 6 },
      lightConeConditionals: { umbraDevourerBuff: s.umbra ?? true },
    },
    teammates: [{ ...rinUnit, characterConditionals: { elegantConduct: true, talentCdBuff: s.rinCd ?? false, ultDmgTakenDebuff: false, e2Buffs: false } }],
    build,
    setConditionals: { 'Genius of Brilliant Stars': true, 'Tengoku@Livestream': s.tengoku ?? false },
    enemy: ENEMY,
  }
}
const hit = (r: DamageRequest, ability: string, index = 0) => {
  const h = kernel.actionDamage(r).hits[ability]![index]!
  return { perUnit: h.damage / h.scaling!, scaling: h.scaling! }
}

describe("the kernel's multiples are the text's", () => {
  it('E0, E3, E5: Basic ATK, Skill, Ultimate, follow-up, and his half of the Joint ATK (by Rin\'s eidolon)', () => {
    for (const e of [0, 3, 5]) {
      const s = archerScalings(e)
      const r = archerRequest({ eidolon: e })
      expect(hit(r, 'BASIC').scaling).toBeCloseTo(s.basic, 9)
      expect(hit(r, 'SKILL').scaling).toBeCloseTo(s.skill, 9)
      expect(hit(r, 'ULT').scaling).toBeCloseTo(s.ult, 9)
      expect(hit(r, 'FUA').scaling).toBeCloseTo(s.fua, 9)
      expect(hit(r, 'UNIQUE').scaling).toBeCloseTo(s.joint(0), 9)
    }
  })

  it("Fribbels' skillEnhances is the text's +100% Skill DMG per stack, and his UNIQUE hit needs Rin in the team", () => {
    const base = hit(archerRequest({}), 'SKILL').perUnit
    const two = hit(archerRequest({ stacks: 2 }), 'SKILL').perUnit
    expect(two).toBeGreaterThan(base)
    const solo = kernel.actionDamage({ ...archerRequest({}), teammates: [] })
    expect(solo.hits.UNIQUE).toEqual([])
  })
})

describe('single actions by direct use', () => {
  it("Basic ATK at the start of battle: its Skill Point (3 -> 4) comes before the hit, so Guardian and Rin's Talent are on", () => {
    const t = setup(1)
    t.battle.member('archer').instance.actions.basic!.use()
    near(of(t.dealt, 'archer', 'BASIC')[0]!, hit(archerRequest({ cdBuff: true, rinCd: true }), 'BASIC').perUnit * 1.0)
  })

  it('Ultimate at E1 and at E2 (Quantum RES PEN from the debuff it applies first)', () => {
    for (const e of [1, 2]) {
      const t = setup(e, 1)
      t.battle.member('archer').instance.actions.ultimate!.use()
      near(of(t.dealt, 'archer', 'ULT')[0]!, hit(archerRequest({ eidolon: e, e2: e >= 2 }), 'ULT').perUnit * 10)
    }
    expect(hit(archerRequest({ eidolon: 2, e2: true }), 'ULT').perUnit).toBeGreaterThan(hit(archerRequest({ eidolon: 2, e2: false }), 'ULT').perUnit)
  })

  it("Rin's Elegant Conduct is real on his price (ATK +150%, Quantum RES PEN +15%)", () => {
    const on = hit(archerRequest({}), 'BASIC').perUnit
    const r = archerRequest({})
    r.teammates[0]!.characterConditionals!.elegantConduct = false
    expect(hit(r, 'BASIC').perUnit).toBeLessThan(on)
  })
})

describe('a Circuit Connection turn at E1, with Rin', () => {
  it('five Skills (0, 1, 2, 2, 2 stacks), the Joint ATK after the 2nd and his follow-up, each at its own state', () => {
    const t = setup(1)
    // 7 Skill Points before his first turn (recovered by no ally: Guardian on, no Talent buff).
    t.battle.gainSkillPoints(4, 'x')
    const r = t.battle.run()
    const turn = r.actions.filter((a) => a.at === r.actions[0]!.at)
    expect(turn.map((a) => `${a.actor}:${a.action}`)).toEqual([
      'archer:skill', 'archer:skill', 'rin:joint_follow_up', 'archer:talent_follow_up', 'archer:skill', 'archer:skill', 'archer:skill',
    ])
    // Skill Points: 7 -> 5 -> 3 (+4 Joint, +1 follow-up = 8) -> 6 (+2 E1 = 8) -> 6 -> 4, and the 5th Skill ends the state.
    expect(turn.filter((a) => a.action === 'skill').map((a) => a.skillPointsAfter)).toEqual([5, 3, 8, 6, 4])

    // His first turn's five (he has more turns in the cycle).
    const skills = of(t.dealt, 'archer', 'SKILL').slice(0, 5)
    const state = { cdBuff: true, rinCd: true }
    const expected = [
      { ...state, stacks: 0, tengoku: false },
      // 4 Skill Points consumed in the turn: Tengoku from here on (the consumption comes before the hit).
      { ...state, stacks: 1, tengoku: true },
      { ...state, stacks: 2, tengoku: true },
      { ...state, stacks: 2, tengoku: true },
      { ...state, stacks: 2, tengoku: true },
    ]
    expect(skills).toHaveLength(5)
    skills.forEach((d, i) => near(d, hit(archerRequest(expected[i]!), 'SKILL').perUnit * 3.6))

    // His half of the Joint ATK (no stacks: it is not his Skill) and his follow-up, both with Tengoku on.
    near(of(t.dealt, 'archer', 'UNIQUE')[0]!, hit(archerRequest({ ...state, tengoku: true }), 'UNIQUE').perUnit * 3)
    near(of(t.dealt, 'archer', 'FUA')[0]!, hit(archerRequest({ ...state, tengoku: true }), 'FUA').perUnit * 2)
  })
})
