import { describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { hertaScalings } from '../../kits/herta'
import type { DamageRequest, HitResult } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Herta (1013) through the real Fribbels kernel (her kit's own tests use a fake kernel): the kernel's multiples equal the kit's (E6),
 * and each switch the kit sends moves the price as the text says, checked against the same bonus injected as a plain buff.
 * Also the switches of her light cone candidates and Sigonia.
 */

const kernel = new FribbelsKernel()
const build = {
  relicSet1: Sets.TheAshblazingGrandDuke, relicSet2: Sets.TheAshblazingGrandDuke, ornamentSet: Sets.SigoniaTheUnclaimedDesolation,
  body: Stats.CR, feet: Stats.ATK_P, planarSphere: Stats.ATK_P, linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 10, [Stats.CD]: 10 },
}
const OFF = { fuaStacks: 1, techniqueBuff: false, targetFrozen: false, e2TalentCritStacks: 0, e6UltAtkBuff: false, enemyHpGte50: false, enemyHpLte50: false }

function price(o: {
  conditionals?: Record<string, number | boolean>
  eidolon?: number
  lightConeId?: string
  superimposition?: number
  lightCone?: Record<string, number | boolean>
  injectedBuffs?: DamageRequest['injectedBuffs']
  sigonia?: number
  count?: number
  ashblazing?: number
} = {}) {
  return kernel.actionDamage({
    attacker: {
      characterId: '1013',
      lightConeId: o.lightConeId ?? '21006',
      eidolon: o.eidolon ?? 6,
      superimposition: o.superimposition ?? 5,
      characterConditionals: { ...OFF, ...o.conditionals },
      ...(o.lightCone && { lightConeConditionals: o.lightCone }),
    },
    teammates: [],
    build,
    setConditionals: { 'The Ashblazing Grand Duke': o.ashblazing ?? 0, [Sets.SigoniaTheUnclaimedDesolation]: o.sigonia ?? 0 },
    ...(o.injectedBuffs && { injectedBuffs: o.injectedBuffs }),
    enemy: { count: o.count ?? 3, level: 95, maxToughness: 480, resistance: 0.2, elementalWeak: true, weaknessBroken: false },
  })
}
const perUnit = (h: HitResult) => h.damage / h.scaling!
const hit = (r: ReturnType<typeof price>, ability: string, i = 0) => r.hits[ability]![i]!

describe('Herta through the real kernel', () => {
  it("the kernel's multiples are the kit's at E6 (Basic 110%, Skill 110%, Ultimate 216%, Talent 43% per hit with fuaStacks 1)", () => {
    const s = hertaScalings(6)
    const r = price()
    expect(hit(r, 'BASIC').scaling).toBeCloseTo(s.basic, 9)
    expect(hit(r, 'SKILL').scaling).toBeCloseTo(s.skill, 9)
    expect(hit(r, 'ULT').scaling).toBeCloseTo(s.ult, 9)
    expect(hit(r, 'FUA').scaling).toBeCloseTo(s.talent, 9)
    expect(r.hits.BASIC).toHaveLength(1)
  })

  it('enemyHpGte50 = +45% Skill DMG (20% + Efficiency 25%), nothing else', () => {
    const on = price({ conditionals: { enemyHpGte50: true } })
    const injected = price({ injectedBuffs: [{ stat: 'DMG_PERCENT', value: 0.45, target: 'self', abilityKind: 'SKILL' }] })
    expect(perUnit(hit(on, 'SKILL'))).toBeCloseTo(perUnit(hit(injected, 'SKILL')), 6)
    expect(perUnit(hit(on, 'BASIC'))).toBeCloseTo(perUnit(hit(price(), 'BASIC')), 6)
  })

  it('targetFrozen = +20% Ultimate DMG', () => {
    const on = price({ conditionals: { targetFrozen: true } })
    const injected = price({ injectedBuffs: [{ stat: 'DMG_PERCENT', value: 0.2, target: 'self', abilityKind: 'ULT' }] })
    expect(perUnit(hit(on, 'ULT'))).toBeCloseTo(perUnit(hit(injected, 'ULT')), 6)
  })

  it('E1 (enemyHpLte50): a second Basic hit of 40% Additional DMG', () => {
    const r = price({ conditionals: { enemyHpLte50: true } })
    expect(r.hits.BASIC).toHaveLength(2)
    expect(hit(r, 'BASIC', 1).scaling).toBeCloseTo(0.4, 9)
  })

  it('E2 stacks +3% CRIT Rate each; E6 ATK +25%; Technique ATK +40%', () => {
    const base = price()
    expect(price({ conditionals: { e2TalentCritStacks: 5 } }).stats.CR - base.stats.CR).toBeCloseTo(0.15, 9)
    const atk = (c: Record<string, number | boolean>) => price({ conditionals: c }).stats.ATK
    const injected = (v: number) => price({ injectedBuffs: [{ stat: 'ATK_PERCENT', value: v, target: 'self' }] }).stats.ATK
    expect(atk({ e6UltAtkBuff: true })).toBeCloseTo(injected(0.25), 6)
    expect(atk({ techniqueBuff: true })).toBeCloseTo(injected(0.4), 6)
  })

  it('E4: Talent DMG +10% at E4, not at E3', () => {
    const ratio = (e: number) => perUnit(hit(price({ eidolon: e }), 'FUA')) / perUnit(hit(price({ eidolon: e }), 'BASIC'))
    expect(ratio(4)).toBeGreaterThan(ratio(3) + 1e-6)
  })
})

describe("Herta's light cone candidates and Sigonia through the real kernel", () => {
  it('The Birth of the Self S5: the HP switch adds 48% FUA DMG on top of the always-on 48%', () => {
    const on = price({ lightCone: { enemyHp50FuaBuff: true } })
    const off = price({ lightCone: { enemyHp50FuaBuff: false } })
    const injected = price({ lightCone: { enemyHp50FuaBuff: false }, injectedBuffs: [{ stat: 'DMG_PERCENT', value: 0.48, target: 'self', abilityKind: 'FUA' }] })
    expect(perUnit(hit(on, 'FUA'))).toBeCloseTo(perUnit(hit(injected, 'FUA')), 6)
    expect(perUnit(hit(on, 'BASIC'))).toBeCloseTo(perUnit(hit(off, 'BASIC')), 6)
  })

  it("Geniuses' Repose S5: the kill switch is +48% CRIT DMG", () => {
    const on = price({ lightConeId: '21020', lightCone: { defeatedEnemyCdBuff: true } })
    const off = price({ lightConeId: '21020', lightCone: { defeatedEnemyCdBuff: false } })
    expect(on.stats.CD - off.stats.CD).toBeCloseTo(0.48, 9)
  })

  it('The Seriousness of Breakfast S4: +7% ATK per stack', () => {
    const at = (n: number) => price({ lightConeId: '21027', superimposition: 4, lightCone: { defeatedEnemyAtkStacks: n } })
    const injected = price({ lightConeId: '21027', superimposition: 4, lightCone: { defeatedEnemyAtkStacks: 0 }, injectedBuffs: [{ stat: 'ATK_PERCENT', value: 0.21, target: 'self' }] })
    expect(at(3).stats.ATK).toBeCloseTo(injected.stats.ATK, 6)
  })

  it('Sigonia: +4% CRIT DMG per stack', () => {
    expect(price({ sigonia: 10 }).stats.CD - price({ sigonia: 0 }).stats.CD).toBeCloseTo(0.4, 9)
  })
})

describe("4-piece Ashblazing: priced from the set module's stack count only (the adapter hides it from her Fribbels finalizer)", () => {
  it("the count the request sends sets her FUA ATK: 5 stacks = +30% ATK% (Fribbels' Herta finalizer would replace it with its own model)", () => {
    const five = price({ ashblazing: 5 })
    const injected = price({ ashblazing: 0, injectedBuffs: [{ stat: 'ATK_PERCENT', value: 0.3, target: 'self' }] })
    expect(perUnit(hit(five, 'FUA'))).toBeCloseTo(perUnit(hit(injected, 'FUA')), 6)
    expect(perUnit(hit(five, 'FUA'))).toBeGreaterThan(perUnit(hit(price({ ashblazing: 0 }), 'FUA')) * 1.01)
  })

  it('no NaN, and the same FUA price, against 1 to 5 enemies (her Fribbels table only had 1, 3 and 5 rows)', () => {
    const at3 = perUnit(hit(price({ count: 3, ashblazing: 4 }), 'FUA'))
    for (const count of [1, 2, 4, 5]) {
      const r = price({ count, ashblazing: 4 })
      expect(Number.isNaN(r.damage.FUA)).toBe(false)
      expect(perUnit(hit(r, 'FUA'))).toBeCloseTo(at3, 6)
    }
  })
})
