import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { AThanklessCoronation } from '../../equipment/aThanklessCoronation'
import { IAmAsYouBehold } from '../../equipment/iAmAsYouBehold'
import { OnTheFallOfAnAeon } from '../../equipment/onTheFallOfAnAeon'
import { Gilgamesh, gilgameshScalings } from '../../kits/gilgamesh'
import { Saber } from '../../kits/saber'
import { LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import type { DamageKernel, DamageRequest, InjectedBuff, KernelBuild, KernelTeammate } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Gilgamesh, and Saber with him, through the real kernel. What these pin:
 * - The kernel's multiples equal the text's (Basic ATK, Skill with E2, Ultimate with its 10 hits spread, his Joint ATK half 400% / E5
 *   440%), and Fribbels' Saber Joint ATK hit is 400% (E5 440%) where the text has 600% (660%): the kit prices her half per 100% and
 *   gives the text's multiple.
 * - Each switch the kit drives carries the text's value in the kernel (shown by an injected buff that cancels it exactly): King's Burden
 *   +40% Ultimate DMG, King's Acknowledgement 30% DEF ignore (E1: +60% ATK too, and the DEF ignore for teammates), Hero's Hauteur 25% CRIT
 *   DMG a layer, Hegemon's Strife +120% ATK / CRIT DMG for a 360-energy ally, E6's Golden Rule +100% Ultimate CRIT DMG each and 20% RES
 *   PEN; his light cones' switches (24000 8% ATK a stack and 12% DMG; 23062 72% Ultimate DMG at 360 energy and 24% team CRIT DMG).
 * - By direct use in a battle: the Joint ATK's two halves at the text's multiples on the kernel's per-100% prices, and Saber's next
 *   Ultimate at exactly twice its price (`gilgameshFuaBuff` stays off); with invented levels (Talent Lv1) 200% / 300% and x1.2.
 */

const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.SpaceSealingStation,
  body: Stats.CD,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 12, [Stats.CD]: 10 },
}
const profile = loadEnemyProfile('generic-moc')
const BIG = 1e9

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const gilUnit = (eidolon: number, lightConeId = '24000') => ({ characterId: '1509', lightConeId, eidolon, superimposition: 1 })
const saberUnit = (eidolon: number) => ({ characterId: '1014', lightConeId: '23045', eidolon, superimposition: 1 })

interface GilState {
  eidolon?: number, hauteur?: number, interest?: number, ack?: boolean, burden?: boolean, a6?: boolean, e6?: boolean, golden?: number,
  cone?: string, lc?: Record<string, number | boolean>, count?: number, saber?: boolean, buffs?: InjectedBuff[],
}
const enemy = (count: number) => ({ count, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false })
/** His request, written from the text's switches (not read from the kit). */
const gilRequest = (s: GilState = {}): DamageRequest => {
  const e = s.eidolon ?? 0
  // Saber has no teammate switches.
  const teammates: KernelTeammate[] = s.saber === false ? [] : [saberUnit(0)]
  return {
    attacker: {
      ...gilUnit(e, s.cone),
      characterConditionals: {
        herosHauteurStacks: s.hauteur ?? 0, interestSpdStacks: s.interest ?? 0, kingsAcknowledgement: s.ack ?? false, kingsBurden: s.burden ?? false,
        a6TeamBuff: s.a6 ?? false, e6ResPen: s.e6 ?? false, goldenRuleStacks: s.golden ?? 0,
      },
      lightConeConditionals: s.lc ?? ((s.cone ?? '24000') === '24000' ? { atkBoostStacks: 0, weaknessBreakDmgBuff: false } : { ultimateEnergyDmgBoost: false, kingsEntertainment: false }),
    },
    teammates,
    build,
    enemy: enemy(s.count ?? 1),
    ...(s.buffs && { injectedBuffs: s.buffs }),
  }
}
/** Saber's request with Gilgamesh as a teammate (his teammate switches as given). */
const saberRequest = (mate: { a6?: boolean, ack?: boolean, e6?: boolean, eidolon?: number, cone?: string, ke?: boolean } = {}, buffs?: InjectedBuff[]): DamageRequest => ({
  attacker: {
    ...saberUnit(0),
    characterConditionals: {
      enhancedBasic: false, enhancedSkill: false, coreResonanceStacks: 0, coreResonanceCdBuff: false, talentDmgBuff: false, crBuff: true,
      cdBuff: false, gilgameshFuaBuff: false, e1DmgBuff: false, e2Buffs: false, e4ResPen: false, e6ResPen: false,
    },
    lightConeConditionals: { ultAtkBoost: false, energyAtkBuff: false },
  },
  teammates: [{
    ...gilUnit(mate.eidolon ?? 0, mate.cone),
    characterConditionals: { a6TeamBuff: mate.a6 ?? false, kingsAcknowledgement: mate.ack ?? false, e6ResPen: mate.e6 ?? false },
    ...(mate.cone === '23062' && { lightConeConditionals: { kingsEntertainment: mate.ke ?? false } }),
  }],
  build,
  enemy: enemy(1),
  ...(buffs && { injectedBuffs: buffs }),
})
const price = (r: DamageRequest, ability: string, index = 0) => {
  const result = kernel.actionDamage(r)
  const h = result.hits[ability]![index]!
  return { perUnit: h.damage / h.scaling!, scaling: h.scaling!, damage: h.damage, stats: result.stats }
}
const near = (a: number, b: number) => expect(a / b).toBeCloseTo(1, 9)

describe("the kernel's multiples are the text's", () => {
  it('E0, E3, E5: Basic ATK, Skill (E2 +100%), Ultimate (1 enemy: + all 10 hits), his Joint ATK half', () => {
    for (const e of [0, 2, 3, 5]) {
      const s = gilgameshScalings(e)
      const r = gilRequest({ eidolon: e })
      expect(price(r, 'BASIC').scaling).toBeCloseTo(s.basic, 9)
      expect(price(r, 'SKILL').scaling).toBeCloseTo(s.skill + (e >= 2 ? 1 : 0), 9)
      expect(price(r, 'ULT').scaling).toBeCloseTo(s.ult + 10 * s.ultHit, 9)
      expect(price(gilRequest({ eidolon: e, count: 2 }), 'ULT').scaling).toBeCloseTo(s.ult + 5 * s.ultHit, 9)
      expect(price(r, 'UNIQUE').scaling).toBeCloseTo(s.joint, 9)
    }
    // E6: the bounces +80%.
    expect(price(gilRequest({ eidolon: 6 }), 'ULT').scaling).toBeCloseTo(4.4 + 10 * 1.9, 9)
  })

  it('his Joint ATK hit needs Saber in the team (none without her)', () => {
    expect(kernel.actionDamage(gilRequest({ saber: false })).hits.UNIQUE ?? []).toEqual([])
  })

  it("Fribbels' Saber Joint ATK hit is 400% (E5 Gilgamesh 440%), the text 600% (660%): the kit prices it per 100%", () => {
    expect(price(saberRequest(), 'UNIQUE').scaling).toBeCloseTo(4.0, 9)
    expect(price(saberRequest({ eidolon: 5 }), 'UNIQUE').scaling).toBeCloseTo(4.4, 9)
  })
})

describe('the switches carry the text\'s values', () => {
  it("King's Burden: Ultimate DMG +40% (cancelled by an injected -40% on ULT)", () => {
    const off = price(gilRequest({}), 'ULT').damage
    near(price(gilRequest({ burden: true, buffs: [{ stat: 'DMG_PERCENT', value: -0.4, target: 'self', abilityKind: 'ULT' }] }), 'ULT').damage, off)
    expect(price(gilRequest({ burden: true }), 'ULT').damage).toBeGreaterThan(off)
    // Nothing on his other abilities.
    near(price(gilRequest({ burden: true }), 'BASIC').damage, price(gilRequest({}), 'BASIC').damage)
  })

  it("King's Acknowledgement: 30% DEF ignore at E0; at E1 also ATK +60%, and the DEF ignore for Saber", () => {
    const off = price(gilRequest({}), 'SKILL').damage
    near(price(gilRequest({ ack: true, buffs: [{ stat: 'DEF_PEN', value: -0.3, target: 'self' }] }), 'SKILL').damage, off)
    const e1 = price(gilRequest({ eidolon: 1, ack: true }), 'SKILL')
    const e1off = price(gilRequest({ eidolon: 1 }), 'SKILL')
    near(price(gilRequest({ eidolon: 1, ack: true, buffs: [{ stat: 'DEF_PEN', value: -0.3, target: 'self' }, { stat: 'ATK_PERCENT', value: -0.6, target: 'self' }] }), 'SKILL').damage, e1off.damage)
    expect(e1.damage).toBeGreaterThan(e1off.damage)
    const saberOff = price(saberRequest({ eidolon: 1 }), 'BASIC').damage
    near(price(saberRequest({ eidolon: 1, ack: true }, [{ stat: 'DEF_PEN', value: -0.3, target: 'team' }]), 'BASIC').damage, saberOff)
    // Below E1 his teammate switch gives Saber nothing.
    near(price(saberRequest({ ack: true }), 'BASIC').damage, price(saberRequest({}), 'BASIC').damage)
  })

  it("Hero's Hauteur: CRIT DMG +25% a layer; Interest: SPD +10% a point", () => {
    const base = price(gilRequest({}), 'BASIC').stats
    expect(price(gilRequest({ hauteur: 6 }), 'BASIC').stats.CD - base.CD).toBeCloseTo(1.5, 9)
    expect(price(gilRequest({ interest: 5 }), 'BASIC').stats.SPD / base.SPD).toBeGreaterThan(1)
  })

  it("Hegemon's Strife: +120% ATK and CRIT DMG for a 360-energy ally, himself and Saber", () => {
    const base = price(gilRequest({}), 'BASIC').stats
    expect(price(gilRequest({ a6: true }), 'BASIC').stats.CD - base.CD).toBeCloseTo(1.2, 9)
    const saberBase = price(saberRequest(), 'BASIC').stats
    expect(price(saberRequest({ a6: true }), 'BASIC').stats.CD - saberBase.CD).toBeCloseTo(1.2, 9)
    near(price(saberRequest({ a6: true }, [{ stat: 'ATK_PERCENT', value: -1.2, target: 'team' }, { stat: 'CRIT_DMG', value: -1.2, target: 'team' }]), 'BASIC').damage, price(saberRequest(), 'BASIC').damage)
  })

  it('E6: Golden Rule +100% CRIT DMG on the Ultimate per point; RES PEN +20% for Saber', () => {
    const none = price(gilRequest({ eidolon: 6 }), 'ULT').damage
    near(price(gilRequest({ eidolon: 6, golden: 3, buffs: [{ stat: 'CRIT_DMG', value: -3, target: 'self', abilityKind: 'ULT' }] }), 'ULT').damage, none)
    near(price(saberRequest({ eidolon: 6, e6: true }, [{ stat: 'RES_PEN', value: -0.2, target: 'team' }]), 'BASIC').damage, price(saberRequest({ eidolon: 6 }), 'BASIC').damage)
  })

  it('On the Fall of an Aeon: 8% ATK a stack, DMG +12% after a break', () => {
    const off = price(gilRequest({}), 'BASIC').damage
    near(price(gilRequest({ lc: { atkBoostStacks: 4, weaknessBreakDmgBuff: false }, buffs: [{ stat: 'ATK_PERCENT', value: -0.32, target: 'self' }] }), 'BASIC').damage, off)
    near(price(gilRequest({ lc: { atkBoostStacks: 0, weaknessBreakDmgBuff: true }, buffs: [{ stat: 'DMG_PERCENT', value: -0.12, target: 'self' }] }), 'BASIC').damage, off)
  })

  it('I Am As You Behold: Ultimate DMG +72% for a 360-energy wearer; King\'s Entertainment CRIT DMG +24% for him and for Saber', () => {
    const lc = (u: boolean, k: boolean) => ({ ultimateEnergyDmgBoost: u, kingsEntertainment: k })
    const off = price(gilRequest({ cone: '23062', lc: lc(false, false) }), 'ULT').damage
    near(price(gilRequest({ cone: '23062', lc: lc(true, false), buffs: [{ stat: 'DMG_PERCENT', value: -0.72, target: 'self', abilityKind: 'ULT' }] }), 'ULT').damage, off)
    const base = price(gilRequest({ cone: '23062', lc: lc(false, false) }), 'BASIC').stats
    expect(price(gilRequest({ cone: '23062', lc: lc(false, true) }), 'BASIC').stats.CD - base.CD).toBeCloseTo(0.24, 9)
    const saberOff = price(saberRequest({ cone: '23062', ke: false }), 'BASIC').stats
    expect(price(saberRequest({ cone: '23062', ke: true }), 'BASIC').stats.CD - saberOff.CD).toBeCloseTo(0.24, 9)
  })
})

describe('Gilgamesh and Saber in a battle, by direct use', () => {
  const TABLE = loadLevelTable('1509', 0)!
  function setup(o: { levels?: LevelView } = {}) {
    const requests: DamageRequest[] = []
    const recording: DamageKernel = { actionDamage: (r) => (requests.push(r), kernel.actionDamage(r)) }
    const members: MemberSetup[] = [
      {
        key: 'gil', kit: Gilgamesh, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: BIG, def: 1000, baseSpd: 100 },
        kernel: { unit: gilUnit(0), build }, equipment: { lightCone: OnTheFallOfAnAeon, sets: [] }, ...(o.levels && { levels: o.levels }),
      },
      {
        key: 'saber', kit: Saber, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: BIG, def: 1000, baseSpd: 100 },
        kernel: { unit: saberUnit(0), build }, equipment: { lightCone: AThanklessCoronation, sets: [] },
      },
    ]
    const battle = new Battle({
      members,
      policy: [{ unit: 'gil', use: 'basic', when: [] }, { unit: 'saber', use: 'basic', when: [] }],
      profile,
      enemyCount: 1,
      // Weak to neither: no toughness is lost, so no Weakness Break changes the price between the request and the hits.
      weaknesses: ['Ice'],
      cycles: 1,
      start: { energy: 0, skillPoints: 5, techniques: false },
      kernel: recording,
    })
    const dealt: EngineEvents['damageDealt'][] = []
    battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
    for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false })
    const act = (key: string, name: string) => battle.member(key).instance.actions[name]!.use()
    const joint = () => {
      while ((battle.member('gil').instance.quantities!.attack_tally!() as number) < 7) act('gil', 'basic')
      act('gil', 'basic')
    }
    return { battle, dealt, requests, act, joint }
  }
  /** The request the battle sent for `who`'s attack of `ability` (the last one). */
  const lastRequest = (t: ReturnType<typeof setup>, characterId: string, ability: string) =>
    t.requests.filter((r) => r.attacker.characterId === characterId && kernel.actionDamage(r).hits[ability]?.length).at(-1)!

  it('the Joint ATK: his half 400% and her half 600% of their per-100% prices; her request has his teammate switches', () => {
    const t = setup()
    t.joint()
    const gil = t.dealt.filter((d) => d.attacker === 'gil' && d.ability === 'UNIQUE')
    const saber = t.dealt.filter((d) => d.attacker === 'saber' && d.ability === 'UNIQUE')
    expect(gil.map((d) => d.scaling)).toEqual([4])
    expect(saber.map((d) => d.scaling)).toEqual([6])
    near(gil[0]!.damage, price(lastRequest(t, '1509', 'UNIQUE'), 'UNIQUE').perUnit * 4)
    const sr = lastRequest(t, '1014', 'UNIQUE')
    near(saber[0]!.damage, price(sr, 'UNIQUE').perUnit * 6)
    expect(sr.teammates.find((m) => m.characterId === '1509')!.characterConditionals).toEqual({ a6TeamBuff: true, kingsAcknowledgement: false, e6ResPen: false })
    expect(sr.attacker.characterConditionals).toMatchObject({ gilgameshFuaBuff: false })
  })

  it('her next Ultimate after it: exactly twice the same request\'s price (gilgameshFuaBuff off)', () => {
    const t = setup()
    t.joint()
    t.battle.party.setEnergy('saber', 360)
    t.dealt.length = 0
    t.act('saber', 'ultimate')
    const r = lastRequest(t, '1014', 'ULT')
    const boosted = t.dealt.filter((d) => d.attacker === 'saber' && d.ability === 'ULT').reduce((s, d) => s + d.damage, 0)
    near(boosted, 2 * price(r, 'ULT').damage)
  })

  it('invented levels (Talent Lv1, Skill Lv3): Joint ATK 200% / 300%, her factor x1.2', () => {
    const l = maxLevels(TABLE, 0)
    l.abilities.talent = 1
    l.abilities.skill = 3
    const t = setup({ levels: new LevelView(TABLE, l, 0) })
    t.joint()
    expect(t.dealt.filter((d) => d.ability === 'UNIQUE').map((d) => [d.attacker, +d.scaling.toFixed(9)])).toEqual([['gil', 2], ['saber', 3]])
    t.battle.party.setEnergy('saber', 360)
    t.dealt.length = 0
    t.act('saber', 'ultimate')
    const r = lastRequest(t, '1014', 'ULT')
    const boosted = t.dealt.filter((d) => d.attacker === 'saber' && d.ability === 'ULT').reduce((s, d) => s + d.damage, 0)
    near(boosted, 1.2 * price(r, 'ULT').damage)
  })
})
