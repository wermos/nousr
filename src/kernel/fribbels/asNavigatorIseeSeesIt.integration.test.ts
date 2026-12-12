import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { AsNavigatorIseeSeesIt } from '../../equipment/asNavigatorIseeSeesIt'
import { EternalCalculus } from '../../equipment/eternalCalculus'
import { GeniusOfBrilliantStars } from '../../equipment/geniusOfBrilliantStars'
import { TengokuLivestream } from '../../equipment/tengokuLivestream'
import { TheFinaleOfALie } from '../../equipment/theFinaleOfALie'
import { Archer } from '../../kits/archer'
import { RinTohsaka } from '../../kits/rinTohsaka'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * As Navigator Isee Sees It (set 131) through the real kernel, on Archer (E1, The Finale of a Lie, Tengoku@Livestream) with Rin Tohsaka
 * (the model: archer.integration.test.ts, with his Genius of Brilliant Stars 4 pieces relabelled as set 131). What these pin:
 * - Fribbels' `valueAsNavigatorIseeSeesIt` is the text's +18% DMG per stack on Skill and Ultimate hits only: linear in the count (the
 *   step from 0 to 3 stacks is 3 times the step from 0 to 1) and no change on his Basic ATK, Talent follow-up or his half of Rin's Joint
 *   ATK (a follow-up, not his Skill: config `ByAttackType` Ultra / BPSkill).
 * - The 2 pieces' ATK +12% is in Fribbels' own stats (always on): ATK with 4 pieces of set 131 over 4 of Genius is +12% of base ATK.
 * - A whole Circuit Connection turn: 1 stack from entering the battle, -1 at the start of his turn, +1 before each Skill: his five
 *   Skills are priced with 1, 2, 3, 3, 3 stacks (each against a request written from the text), his follow-up and his Joint ATK half
 *   with the live count but no effect.
 */

const genius: KernelBuild = {
  relicSet1: Sets.GeniusOfBrilliantStars,
  relicSet2: Sets.GeniusOfBrilliantStars,
  ornamentSet: Sets.TengokuLivestream,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Quantum_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 12, [Stats.CD]: 10 },
}
const build: KernelBuild = { ...genius, relicSet1: Sets.AsNavigatorIseeSeesIt, relicSet2: Sets.AsNavigatorIseeSeesIt }
const profile = loadEnemyProfile('generic-moc')
const ENEMY = { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false }
const BIG = 1e9
const NAV = 'As Navigator Isee Sees It'

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const archerUnit = { characterId: '1015', lightConeId: '23056', eidolon: 1, superimposition: 1 }
const rinUnit = { characterId: '1508', lightConeId: '24004', eidolon: 0, superimposition: 1 }

const archer = (): MemberSetup => ({
  key: 'archer',
  kit: Archer,
  eidolon: 1,
  affinitiveEidolon: false,
  stats: { maxHp: BIG, def: 1000, baseSpd: 200 },
  kernel: { unit: archerUnit, build },
  equipment: { lightCone: TheFinaleOfALie, sets: [{ module: AsNavigatorIseeSeesIt, pieces: 4 }, { module: TengokuLivestream, pieces: 2 }] },
})
const rin = (): MemberSetup => ({
  key: 'rin',
  kit: RinTohsaka,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: BIG, def: 1000, baseSpd: 50 },
  kernel: { unit: rinUnit, build: genius },
  equipment: { lightCone: EternalCalculus, sets: [{ module: GeniusOfBrilliantStars, pieces: 4 }, { module: TengokuLivestream, pieces: 2 }] },
})

interface State {
  cdBuff?: boolean
  stacks?: number
  rinCd?: boolean
  tengoku?: boolean
  nav?: number
}
/** His request, written from the text's switches (not read from the kit). */
const request = (s: State, b: KernelBuild = build): DamageRequest => ({
  attacker: {
    ...archerUnit,
    characterConditionals: { cdBuff: s.cdBuff ?? false, skillEnhances: s.stacks ?? 0, e2QuantumResPen: false, e4UltDmg: false, e6Buffs: false },
    lightConeConditionals: { umbraDevourerBuff: true },
  },
  teammates: [{ ...rinUnit, characterConditionals: { elegantConduct: true, talentCdBuff: s.rinCd ?? false, ultDmgTakenDebuff: false, e2Buffs: false } }],
  build: b,
  setConditionals: b === build
    ? { [NAV]: s.nav ?? 0, 'Tengoku@Livestream': s.tengoku ?? false }
    : { 'Genius of Brilliant Stars': true, 'Tengoku@Livestream': s.tengoku ?? false },
  enemy: ENEMY,
})
const perUnit = (r: DamageRequest, ability: string) => {
  const h = kernel.actionDamage(r).hits[ability]![0]!
  return h.damage / h.scaling!
}
const near = (a: number, b: number) => expect(a / b).toBeCloseTo(1, 9)

describe("Fribbels' count is the text's +18% per stack on Skill and Ultimate DMG only", () => {
  it('linear in the stacks on the Skill and the Ultimate: (3 stacks - 0) = 3 x (1 stack - 0)', () => {
    for (const ability of ['SKILL', 'ULT']) {
      const [p0, p1, p3] = [0, 1, 3].map((nav) => perUnit(request({ nav }), ability))
      expect(p1!).toBeGreaterThan(p0!)
      expect((p3! - p0!) / (p1! - p0!)).toBeCloseTo(3, 9)
    }
  })

  it('no effect on his Basic ATK, Talent follow-up or his half of the Joint ATK', () => {
    for (const ability of ['BASIC', 'FUA', 'UNIQUE']) near(perUnit(request({ nav: 3 }), ability), perUnit(request({ nav: 0 }), ability))
  })

  it('each stack adds the same flat step (a DMG Boost added to his other DMG%, not a multiplier on the last stack)', () => {
    const [s0, s1, s2] = [0, 1, 2].map((nav) => perUnit(request({ nav }), 'SKILL'))
    near(s2! - s1!, s1! - s0!)
  })

  it("2 pieces' ATK +12% is in Fribbels' stats (always on): the same ATK gain out of and in combat, and the count leaves ATK alone", () => {
    const atk = (b: KernelBuild, nav = 0) => kernel.actionDamage(request({ nav }, b)).stats.ATK
    const gain = kernel.basicStats(archerUnit, build).ATK - kernel.basicStats(archerUnit, genius).ATK
    expect(gain).toBeGreaterThan(0)
    near(atk(build) - atk(genius), gain)
    near(atk(build, 3), atk(build, 0))
  })
})

describe('a Circuit Connection turn at E1 with Rin: Skills at 1, 2, 3, 3, 3 stacks', () => {
  it('each Skill against a request written from the text; the follow-up and Joint ATK half unaffected by the count', () => {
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
    for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false })
    battle.gainSkillPoints(4, 'x')
    const r = battle.run()
    const turn = r.actions.filter((a) => a.at === r.actions[0]!.at)
    expect(turn.map((a) => `${a.actor}:${a.action}`)).toEqual([
      'archer:skill', 'archer:skill', 'rin:joint_follow_up', 'archer:talent_follow_up', 'archer:skill', 'archer:skill', 'archer:skill',
    ])
    const of = (ability: string) => dealt.filter((d) => d.attacker === 'archer' && d.ability === ability).map((d) => d.damage)
    const state = { cdBuff: true, rinCd: true }
    // Archer's own Skill stacks 0, 1, 2, 2, 2 (archer.integration.test.ts); the set's: entry 1, turn start -1 = 0, +1 before each Skill.
    const expected = [
      { ...state, stacks: 0, tengoku: false, nav: 1 },
      { ...state, stacks: 1, tengoku: true, nav: 2 },
      { ...state, stacks: 2, tengoku: true, nav: 3 },
      { ...state, stacks: 2, tengoku: true, nav: 3 },
      { ...state, stacks: 2, tengoku: true, nav: 3 },
    ]
    const skills = of('SKILL').slice(0, 5)
    expect(skills).toHaveLength(5)
    skills.forEach((d, i) => near(d, perUnit(request(expected[i]!), 'SKILL') * 3.6))
    // After the 2nd Skill (2 stacks): his Joint ATK half and his follow-up, priced the same at any count.
    near(of('UNIQUE')[0]!, perUnit(request({ ...state, tengoku: true, nav: 0 }), 'UNIQUE') * 3)
    near(of('FUA')[0]!, perUnit(request({ ...state, tengoku: true, nav: 0 }), 'FUA') * 2)
  })
})
