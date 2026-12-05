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
import { Archer } from '../../kits/archer'
import { RinTohsaka, rinScalings } from '../../kits/rinTohsaka'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Rin Tohsaka through the real kernel, with Archer (E1, The Finale of a Lie) as her teammate, her own Eternal Calculus, Genius of
 * Brilliant Stars 4 pieces and Tengoku@Livestream. What these pin, each as Fribbels prices one hit (per 100% of the multiple, times the
 * text's multiple):
 * - The kernel's multiples equal the text's at E0, E3 and E5 (Basic ATK, Skill, Enhanced Skill with n bounces, Ultimate, Joint ATK).
 * - Basic ATK, Skill, Enhanced Skill (on 1 and 3 enemies, the AoE and the bounces), Ultimate (primary and the others, its own
 *   vulnerability) and her half of the Joint ATK, each by direct use against a request written from the text's switches.
 * - E2's x1.3 Skill DMG reaching Archer's Skill, and her Talent CRIT DMG on Archer's price.
 */

const build: KernelBuild = {
  relicSet1: Sets.GeniusOfBrilliantStars,
  relicSet2: Sets.GeniusOfBrilliantStars,
  ornamentSet: Sets.TengokuLivestream,
  body: Stats.CD,
  feet: Stats.SPD,
  planarSphere: Stats.Quantum_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 12, [Stats.CD]: 10 },
}
const profile = loadEnemyProfile('generic-moc')
const enemyOf = (count: number) => ({ count, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false })
const BIG = 1e9

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const rinUnit = (eidolon: number) => ({ characterId: '1508', lightConeId: '24004', eidolon, superimposition: 1 })
const archerUnit = { characterId: '1015', lightConeId: '23056', eidolon: 1, superimposition: 1 }
const sets = [{ module: GeniusOfBrilliantStars, pieces: 4 as const }, { module: TengokuLivestream, pieces: 2 as const }]

const rin = (eidolon: number): MemberSetup => ({
  key: 'rin',
  kit: RinTohsaka,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: BIG, def: 1000, baseSpd: 100 },
  kernel: { unit: rinUnit(eidolon), build },
  equipment: { lightCone: EternalCalculus, sets },
})
const archer = (): MemberSetup => ({
  key: 'archer',
  kit: Archer,
  eidolon: 1,
  affinitiveEidolon: false,
  stats: { maxHp: BIG, def: 1000, baseSpd: 100 },
  kernel: { unit: archerUnit, build },
  equipment: { lightCone: TheFinaleOfALie, sets },
})

function setup(eidolon: number, options: { enemies?: number, energy?: number, start?: boolean } = {}) {
  const battle = new Battle({
    members: [rin(eidolon), archer()],
    policy: [{ unit: 'rin', use: 'basic', when: [] }, { unit: 'archer', use: 'basic', when: [] }],
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: options.energy ?? 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  if (options.start ?? true) for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false })
  const use = (who: string, action: string) => battle.member(who).instance.actions[action]!.use()
  return { battle, dealt, use }
}
const sum = (dealt: EngineEvents['damageDealt'][], attacker: string, ability: string) =>
  dealt.filter((d) => d.attacker === attacker && d.ability === ability).reduce((n, d) => n + d.damage, 0)
const near = (a: number, b: number) => expect(a / b).toBeCloseTo(1, 9)

interface RinState {
  eidolon?: number
  enhanced?: boolean
  bounces?: number
  spConsumed?: number
  talentCd?: boolean
  poise?: boolean
  vuln?: boolean
  tengoku?: boolean
  enemies?: number
}
/** Her request, written from the text's switches (not read from the kit). Eternal Calculus: no stacks yet, no SPD. */
const rinRequest = (s: RinState): DamageRequest => {
  const e = s.eidolon ?? 0
  return {
    attacker: {
      ...rinUnit(e),
      characterConditionals: {
        enhancedSkill: s.enhanced ?? false,
        skillBounces: s.bounces ?? 0,
        enhancedSkillSpConsumed: s.spConsumed ?? 0,
        talentCdBuff: s.talentCd ?? false,
        elegantConduct: true,
        ladylikePoise: s.poise ?? true,
        ultDmgTakenDebuff: s.vuln ?? false,
        e2Buffs: e >= 2,
        e4TalentCdStacks: false,
        e6ResPen: e >= 6,
      },
      lightConeConditionals: { atkBuffStacks: 0, spdBuff: false },
    },
    teammates: [{ ...archerUnit, characterConditionals: { e2QuantumResPen: false }, lightConeConditionals: { umbraDevourerBuff: true } }],
    build,
    setConditionals: { 'Genius of Brilliant Stars': true, 'Tengoku@Livestream': s.tengoku ?? false },
    enemy: enemyOf(s.enemies ?? 1),
  }
}
const hit = (r: DamageRequest, ability: string, index = 0) => {
  const h = kernel.actionDamage(r).hits[ability]![index]!
  return { perUnit: h.damage / h.scaling!, scaling: h.scaling! }
}

describe("the kernel's multiples are the text's", () => {
  it('E0, E3, E5: Basic ATK, Skill, Enhanced Skill (90% + 90% x bounces / enemies), Ultimate, Joint ATK', () => {
    for (const e of [0, 3, 5]) {
      const s = rinScalings(e)
      expect(hit(rinRequest({ eidolon: e }), 'BASIC').scaling).toBeCloseTo(s.basic, 9)
      expect(hit(rinRequest({ eidolon: e }), 'SKILL').scaling).toBeCloseTo(s.skill, 9)
      expect(hit(rinRequest({ eidolon: e, enhanced: true, bounces: 12, enemies: 3 }), 'SKILL').scaling).toBeCloseTo(s.enhancedAoe + (s.enhancedBounce * 12) / 3, 9)
      expect(hit(rinRequest({ eidolon: e }), 'ULT').scaling).toBeCloseTo(s.ult, 9)
      expect(hit(rinRequest({ eidolon: e }), 'UNIQUE').scaling).toBeCloseTo(s.joint, 9)
    }
  })

  it('the Enhanced Skill prices the same per 100% whatever the bounce count Fribbels is given', () => {
    near(hit(rinRequest({ enhanced: true, bounces: 0 }), 'SKILL').perUnit, hit(rinRequest({ enhanced: true, bounces: 33 }), 'SKILL').perUnit)
  })
})

describe('single actions by direct use', () => {
  it("Basic ATK: its Skill Point comes first, so her Talent's CRIT DMG is on", () => {
    const t = setup(0)
    t.use('rin', 'basic')
    near(sum(t.dealt, 'rin', 'BASIC'), hit(rinRequest({ talentCd: true }), 'BASIC').perUnit * 1.0)
  })

  it('plain Skill (no Gem yet: before the start-of-battle effects): 1 Skill Point, 180%, her Talent on from it, no Poise', () => {
    const t = setup(0, { start: false })
    t.use('rin', 'skill')
    near(sum(t.dealt, 'rin', 'SKILL'), hit(rinRequest({ talentCd: true, poise: false }), 'SKILL').perUnit * 1.8)
  })

  for (const enemies of [1, 3]) {
    it(`Enhanced Skill on ${enemies} enem${enemies === 1 ? 'y' : 'ies'}: 7 Skill Points and 24 Gem -> 5 consumed, 39 Gem, 13 bounces`, () => {
      const t = setup(0, { enemies })
      t.battle.gainSkillPoints(4, 'x')
      t.use('rin', 'skill')
      const state = { enhanced: true, bounces: 13, spConsumed: 5, talentCd: true, enemies }
      const perUnit = hit(rinRequest(state), 'SKILL').perUnit
      near(sum(t.dealt, 'rin', 'SKILL'), perUnit * (0.9 * enemies + 0.9 * 13))
      for (const id of t.battle.enemies.ids) {
        near(t.dealt.find((d) => d.enemy === id && d.ability === 'SKILL')!.damage, perUnit * (0.9 + (0.9 * 13) / enemies))
      }
    })
  }

  it('Ultimate on 3 enemies: 600% on the primary, 200% on the others, with its own vulnerability and her Talent (its Skill Point)', () => {
    const t = setup(0, { enemies: 3, energy: 1 })
    t.use('rin', 'ultimate')
    const perUnit = hit(rinRequest({ vuln: true, talentCd: true, enemies: 3 }), 'ULT').perUnit
    for (const id of t.battle.enemies.ids) {
      const d = t.dealt.find((x) => x.enemy === id && x.ability === 'ULT')!.damage
      near(d, perUnit * (id === t.battle.primary ? 6 : 2))
    }
    expect(perUnit).toBeGreaterThan(hit(rinRequest({ vuln: false, talentCd: true, enemies: 3 }), 'ULT').perUnit)
  })

  it("her half of the Joint ATK after Archer's Skill (3 -> 1 Skill Points), on 3 enemies", () => {
    const t = setup(0, { enemies: 3 })
    t.use('archer', 'skill')
    const perUnit = hit(rinRequest({ enemies: 3 }), 'UNIQUE').perUnit
    near(sum(t.dealt, 'rin', 'UNIQUE'), perUnit * 3 * 3)
  })
})

describe('what she gives Archer', () => {
  const archerRequest = (rinEidolon: number, talentCd: boolean): DamageRequest => ({
    attacker: {
      ...archerUnit,
      characterConditionals: { cdBuff: false, skillEnhances: 0, e2QuantumResPen: false, e4UltDmg: false, e6Buffs: false },
      lightConeConditionals: { umbraDevourerBuff: true },
    },
    teammates: [{ ...rinUnit(rinEidolon), characterConditionals: { elegantConduct: true, talentCdBuff: talentCd, ultDmgTakenDebuff: false, e2Buffs: rinEidolon >= 2 } }],
    build,
    setConditionals: { 'Genius of Brilliant Stars': true, 'Tengoku@Livestream': false },
    enemy: enemyOf(1),
  })

  it("E2: Archer's Skill x1.3, and her Talent's CRIT DMG from his own Skill Point spend, at his direct Skill", () => {
    for (const e of [0, 2]) {
      const t = setup(e)
      t.use('archer', 'skill')
      const d = t.dealt.find((x) => x.attacker === 'archer' && x.ability === 'SKILL')!.damage
      near(d, hit(archerRequest(e, true), 'SKILL').perUnit * 3.6)
    }
    near(hit(archerRequest(2, true), 'SKILL').perUnit / hit(archerRequest(0, true), 'SKILL').perUnit, 1.3)
    expect(hit(archerRequest(0, true), 'SKILL').perUnit).toBeGreaterThan(hit(archerRequest(0, false), 'SKILL').perUnit)
  })
})
