import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { AThanklessCoronation } from '../../equipment/aThanklessCoronation'
import { Saber, saberScalings } from '../../kits/saber'
import type { DamageKernel, DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Saber through the real kernel, wearing A Thankless Coronation (S1). What these pin, each as Fribbels prices one hit (per 100% of
 * the multiple, times the text's multiple):
 * - The kernel's multiples equal the text's at E0, E3 and E5 (Basic ATK, Enhanced Basic ATK with its 1-enemy extra, Skill and its
 *   per-CR bonus, Ultimate with its 10 hits spread over the enemies).
 * - Basic ATK, an uncharged and a charged Skill, the Ultimate and the Enhanced Basic ATK by direct use, against a request written from
 *   the text's switches; the Ultimate's whole damage on one enemy equals Fribbels' own ULT price.
 * - The kit's 2-enemy Enhanced Basic ATK extra (150%), which Fribbels leaves out.
 * - The cone: its CRIT DMG is Fribbels' (a cone stat, nothing from the kit); both ATK switches change the price; the energy one needs
 *   Max Energy >= 300 (her 360).
 */

const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.SpaceSealingStation,
  body: Stats.CD,
  feet: Stats.ATK_P,
  planarSphere: Stats.Wind_DMG,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 12, [Stats.CD]: 10 },
}
const profile = loadEnemyProfile('generic-moc')
const BIG = 1e9

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const unit = (eidolon: number) => ({ characterId: '1014', lightConeId: '23045', eidolon, superimposition: 1 })

function setup(eidolon: number, enemyCount = 1) {
  const requests: DamageRequest[] = []
  const recording: DamageKernel = { actionDamage: (r) => (requests.push(r), kernel.actionDamage(r)) }
  const battle = new Battle({
    members: [{
      key: 'saber',
      kit: Saber,
      eidolon,
      affinitiveEidolon: false,
      stats: { maxHp: BIG, def: 1000, baseSpd: 100 },
      kernel: { unit: unit(eidolon), build },
      equipment: { lightCone: AThanklessCoronation, sets: [] },
    }],
    policy: [{ unit: 'saber', use: 'basic', when: [] }],
    profile,
    enemyCount,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0.5, skillPoints: 5, techniques: false },
    kernel: recording,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const inst = battle.member('saber').instance
  inst.onBattleStart?.({ techniques: false })
  const act = (name: string) => inst.actions[name]!.use()
  return { battle, dealt, requests, act }
}
const near = (a: number, b: number) => expect(a / b).toBeCloseTo(1, 9)

interface SaberState { layers?: number, eidolon?: number, talent?: boolean, cd?: boolean, ultAtk?: boolean, energyAtk?: boolean, enhancedBasic?: boolean, count?: number }
/** Her request, written from the text's switches (not read from the kit). */
const request = (s: SaberState, setConditionals: DamageRequest['setConditionals'] = {}): DamageRequest => {
  const e = s.eidolon ?? 0
  return {
    attacker: {
      ...unit(e),
      characterConditionals: {
        enhancedBasic: s.enhancedBasic ?? false,
        enhancedSkill: false,
        coreResonanceStacks: 0,
        coreResonanceCdBuff: false,
        talentDmgBuff: s.talent ?? false,
        crBuff: true,
        cdBuff: s.cd ?? false,
        gilgameshFuaBuff: false,
        e1DmgBuff: e >= 1,
        e2Buffs: e >= 2,
        e4ResPen: e >= 4,
        e6ResPen: e >= 6,
      },
      lightConeConditionals: { ultAtkBoost: s.ultAtk ?? false, energyAtkBuff: s.energyAtk ?? false },
    },
    teammates: [],
    build,
    setConditionals,
    enemy: { count: s.count ?? 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
    // B3: CRIT DMG +4% per CR gained, at most 8.
    ...((s.layers ?? 0) > 0 && { injectedBuffs: [{ stat: 'CRIT_DMG' as const, value: 0.04 * Math.min(8, s.layers!), target: 'self' as const }] }),
  }
}
const hit = (r: DamageRequest, ability: string, index = 0) => {
  const h = kernel.actionDamage(r).hits[ability]![index]!
  return { perUnit: h.damage / h.scaling!, scaling: h.scaling!, damage: h.damage }
}

describe("the kernel's multiples are the text's", () => {
  it('E0, E3, E5: Basic ATK, Enhanced Basic ATK (1 enemy: + the extra), Skill, Ultimate (1 enemy: + all 10 hits)', () => {
    for (const e of [0, 3, 5]) {
      const s = saberScalings(e)
      const r = request({ eidolon: e })
      expect(hit(r, 'BASIC').scaling).toBeCloseTo(s.basic, 9)
      expect(hit(r, 'SKILL').scaling).toBeCloseTo(s.skill, 9)
      expect(hit(r, 'ULT').scaling).toBeCloseTo(s.ult + 10 * s.ultHit, 9)
      expect(hit(request({ eidolon: e, enhancedBasic: true }), 'BASIC').scaling).toBeCloseTo(s.enhanced + s.enhancedOne, 9)
      // With 2 enemies Fribbels has no extra (the text has 150%: the kit gives it, see below); the Ultimate's 10 hits are shared.
      expect(hit(request({ eidolon: e, enhancedBasic: true, count: 2 }), 'BASIC').scaling).toBeCloseTo(s.enhanced, 9)
      expect(hit(request({ eidolon: e, count: 2 }), 'ULT').scaling).toBeCloseTo(s.ult + 5 * s.ultHit, 9)
    }
  })

  it("Fribbels' per-CR Skill bonus is the text's 14% (E5 15.4%; E2 +7%)", () => {
    for (const e of [0, 2, 5]) {
      const r = request({ eidolon: e })
      r.attacker.characterConditionals = { ...r.attacker.characterConditionals, enhancedSkill: true, coreResonanceStacks: 10 }
      const s = saberScalings(e)
      expect(hit(r, 'SKILL').scaling).toBeCloseTo(s.skill + 10 * (s.skillPerCr + (e >= 2 ? 0.07 : 0)), 9)
    }
  })
})

describe('her actions by direct use, priced as the text says', () => {
  it('Basic ATK: 100% with B1 CRIT Rate on and 1 B3 layer (the entry CR): 4% CRIT DMG', () => {
    const t = setup(0)
    t.act('basic')
    near(t.dealt[0]!.damage, hit(request({ layers: 1 }, t.requests[0]!.setConditionals), 'BASIC').perUnit * 1.0)
  })

  it("Skill, uncharged: 150% with B3's CRIT DMG +50% already on (given before the hits) and 4 layers of 4% CRIT DMG (entry 1 + the Skill's 3)", () => {
    const t = setup(0)
    t.act('skill')
    const r = t.requests.at(-1)!
    expect(r.attacker.characterConditionals).toEqual(request({ cd: true }).attacker.characterConditionals)
    expect(t.dealt[0]!.scaling).toBeCloseTo(1.5, 12)
    // cdBuff is on in the request because the modifier is up; the engine prices the Skill with it (it is applied before the hits).
    near(t.dealt.find((d) => d.enemy === t.battle.primary)!.damage, hit(request({ cd: true, layers: 4 }, r.setConditionals), 'SKILL').perUnit * 1.5)
  })

  it('the Ultimate on one enemy: its AoE and its 10 hits together equal Fribbels\' own ULT price (Talent, both cone ATK switches on)', () => {
    const t = setup(0)
    t.battle.party.setEnergy('saber', 360)
    t.act('ultimate')
    const r = t.requests.at(-1)!
    expect(r.attacker.lightConeConditionals).toEqual({ ultAtkBoost: true, energyAtkBuff: true })
    expect(r.attacker.characterConditionals).toMatchObject({ talentDmgBuff: true })
    const total = t.dealt.filter((d) => d.ability === 'ULT').reduce((a, d) => a + d.damage, 0)
    // 4 CR gained (entry 1 + Talent 3): 4 B3 layers.
    near(total, hit(request({ talent: true, ultAtk: true, energyAtk: true, layers: 4 }, r.setConditionals), 'ULT').damage)
  })

  it("the Enhanced Basic ATK with 2 enemies: 150% + the text's extra 150% to each (Fribbels prices 150% only)", () => {
    const t = setup(0, 2)
    t.battle.party.setEnergy('saber', 360)
    t.act('ultimate')
    t.dealt.length = 0
    t.act('basic')
    const r = t.requests.at(-1)!
    for (const d of t.dealt) {
      expect(d.scaling).toBeCloseTo(3.0, 12)
      const perUnit = hit({ ...r, enemy: { ...r.enemy, count: 2 } }, 'BASIC').perUnit
      near(d.damage, perUnit * 3.0)
    }
  })
})

describe('A Thankless Coronation in the kernel', () => {
  it('each ATK switch raises the price; the cone at S5 prices higher than at S1 (its CRIT DMG 36% -> 72% and ATK 40% -> 80%)', () => {
    const base = hit(request({}), 'BASIC').damage
    const one = hit(request({ ultAtk: true }), 'BASIC').damage
    const both = hit(request({ ultAtk: true, energyAtk: true }), 'BASIC').damage
    expect(one).toBeGreaterThan(base)
    expect(both).toBeGreaterThan(one)
    const s5 = request({})
    s5.attacker = { ...s5.attacker, superimposition: 5 }
    expect(hit(s5, 'BASIC').damage).toBeGreaterThan(base)
  })
})
