import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { EXTRA_ABILITY } from '../types'
import type { DamageRequest, ExtraHit, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * The Punchline taken into account and Certified Banger points reach Fribbels' hits uncapped (framework ledger 160). Fribbels'
 * sliders bound them for its UI (`punchlineStacks` 100, `certifiedBangerStacks` 200 / 75, `teammateCertifiedBangerStacks` 200) and
 * its combo initializer clamps the request's value to the slider; the game has no such bound (fribbelsKernel.ts
 * `UNBOUNDED_COUNT_IDS`). Evidence: a kit's own Elation hit at a count above the old bound equals an extra Elation hit (built with
 * the count directly, never clamped) at that count; and the Elation factor 1 + 5P / (P + 240) shows in the ratio of two prices.
 * Pearl's Certified Banger keeps the game's cap of 50 (her conditional applies it).
 */

const f = (p: number): number => 1 + (5 * p) / (p + 240)

const elationBuild: KernelBuild = {
  relicSet1: Sets.EverGloriousMagicalGirl,
  relicSet2: Sets.EverGloriousMagicalGirl,
  ornamentSet: Sets.PunklordeStageZero,
  body: Stats.CR,
  feet: Stats.SPD,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.SPD]: 10, [Stats.CR]: 8, [Stats.CD]: 10, [Stats.ATK_P]: 4 },
}
const pearlBuild: KernelBuild = {
  relicSet1: Sets.DreamlitActor,
  relicSet2: Sets.DreamlitActor,
  ornamentSet: Sets.BrokenKeel,
  body: Stats.DEF_P,
  feet: Stats.SPD,
  planarSphere: Stats.DEF_P,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.DEF_P]: 12, [Stats.SPD]: 10, [Stats.CR]: 4, [Stats.CD]: 4 },
}
const enemy = { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true }
const dhpt: KernelUnit = { characterId: '1414', lightConeId: '24002', eidolon: 0, superimposition: 5 }

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const at = (attacker: KernelUnit, build: KernelBuild, mate: KernelUnit = dhpt, extraHits?: ExtraHit[]): DamageRequest =>
  ({ attacker, teammates: [mate], build, enemy, ...(extraHits && { extraHits }) })

describe('Punchline above 100 (Sparxie, ELATION_SKILL hit 0)', () => {
  const sparxie = (punchlineStacks: number): KernelUnit => ({
    characterId: '1501', lightConeId: '21064', eidolon: 0, superimposition: 1,
    characterConditionals: { punchlineStacks, punchlineCritDmg: false },
  })
  const price = (p: number) => kernel.actionDamage(at(sparxie(p), elationBuild)).hits.ELATION_SKILL![0]!

  it('scales with the Elation factor of the full count: 155 over 50 is f(155) / f(50), not f(100) / f(50)', () => {
    const ratio = price(155).damage / price(50).damage
    expect(ratio).toBeCloseTo(f(155) / f(50), 9)
    expect(ratio).not.toBeCloseTo(f(100) / f(50), 3)
  })

  it('equals an extra Elation hit of the same multiple built with the count directly', () => {
    const own = price(155)
    const extra = kernel.actionDamage(at(sparxie(155), elationBuild, dhpt,
      [{ id: 'x', damageType: 'ELATION', multiple: own.scaling!, punchline: 155 }])).hits[EXTRA_ABILITY]![0]!
    expect(extra.damage).toBeCloseTo(own.damage, 6)
  })
})

describe('Certified Banger above 200 (Silver Wolf LV.999, BASIC hit 1 priced with her Certified Banger)', () => {
  const sw = (certifiedBangerStacks: number): KernelUnit => ({
    characterId: '1506', lightConeId: '23057', eidolon: 0, superimposition: 1,
    characterConditionals: { certifiedBanger: true, certifiedBangerStacks },
  })
  const price = (cb: number) => kernel.actionDamage(at(sw(cb), elationBuild)).hits.BASIC![1]!

  it('260 over 100 is f(260) / f(100), not f(200) / f(100)', () => {
    const ratio = price(260).damage / price(100).damage
    expect(ratio).toBeCloseTo(f(260) / f(100), 9)
    expect(ratio).not.toBeCloseTo(f(200) / f(100), 3)
  })
})

describe("Yao Guang's Certified Banger as a teammate's (teammateCertifiedBangerStacks) above 200", () => {
  const yaoMate = (teammateCertifiedBangerStacks: number): KernelUnit => ({
    characterId: '1502', lightConeId: '21064', eidolon: 0, superimposition: 1,
    characterConditionals: { certifiedBanger: true, teammateCertifiedBangerStacks, teammateElationValue: 0.5, consumesSkillPoints: false },
  })
  const sparxie: KernelUnit = { characterId: '1501', lightConeId: '21064', eidolon: 0, superimposition: 1, characterConditionals: { punchlineCritDmg: false } }

  it("Great Boon on Sparxie's Basic ATK (the hit appended to her BASIC): 300 over 100 is f(300) / f(100), not f(200) / f(100)", () => {
    const price = (cb: number) => kernel.actionDamage(at(sparxie, elationBuild, yaoMate(cb))).hits.BASIC!.at(-1)!
    expect(price(300).scaling).toBeCloseTo(0.2, 12)
    const ratio = price(300).damage / price(100).damage
    expect(ratio).toBeCloseTo(f(300) / f(100), 9)
    expect(ratio).not.toBeCloseTo(f(200) / f(100), 3)
  })
})

describe("Pearl's Certified Banger keeps the game's cap of 50", () => {
  const pearl = (certifiedBangerStacks: number): KernelUnit => ({
    characterId: '1503', lightConeId: '23055', eidolon: 0, superimposition: 1,
    characterConditionals: { certifiedBanger: true, certifiedBangerStacks, deepLearning: true },
  })
  const sparxie: KernelUnit = { characterId: '1501', lightConeId: '21064', eidolon: 0, superimposition: 1 }
  const price = (cb: number) => kernel.actionDamage(at(pearl(cb), pearlBuild, sparxie)).hits.BASIC![1]!

  it('300 is priced as 50', () => {
    expect(price(300).damage).toBeCloseTo(price(50).damage, 6)
    expect(price(50).damage).toBeGreaterThan(price(20).damage)
  })
})
