import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { LongMayRainbowsAdornTheSky, RAINBOWS_HIT } from '../../equipment/longMayRainbowsAdornTheSky'
import { MemoriesOfThePast } from '../../equipment/memoriesOfThePast'
import { MomentOfVictory } from '../../equipment/momentOfVictory'
import { PenaconyLandOfTheDreams } from '../../equipment/penaconyLandOfTheDreams'
import { WeAreWildfire } from '../../equipment/weAreWildfire'
import type { DamageRequest, ExtraAdditionalHit, InjectedBuff, KernelBuild, KernelTeammate, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * The 2026-12-11 equipment modules (23042, 21023, 21004, 23005; set 312) against the real Fribbels kernel (K3): each switch the modules
 * set carries the game text's number, checked against the same request with the text's number injected instead (`VULNERABILITY`,
 * `DMG_PERCENT`), or against the in-combat stat the kernel reports. Each comparison changes one thing. Also the engine part the Rainbows
 * module needs: an extra Additional DMG hit with `source: 'memosprite'` takes the memosprite's buffs and scales on the owner's stat.
 */

const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.FleetOfTheAgeless,
  body: Stats.ATK_P,
  feet: Stats.ATK_P,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 6, [Stats.CR]: 6, [Stats.CD]: 6 },
}

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const unit = (
  characterId: string,
  lightConeId: string,
  superimposition: number,
  lightConeConditionals?: KernelUnit['lightConeConditionals'],
  characterConditionals?: KernelUnit['characterConditionals'],
): KernelUnit => ({
  characterId,
  eidolon: 0,
  lightConeId,
  superimposition,
  ...(lightConeConditionals && { lightConeConditionals }),
  ...(characterConditionals && { characterConditionals }),
})
const price = (request: Partial<DamageRequest> & { attacker: KernelUnit }) => kernel.actionDamage({ teammates: [], build, ...request })
const buff = (stat: InjectedBuff['stat'], value: number, target: InjectedBuff['target'] = 'self'): InjectedBuff => ({ stat, value, target, label: 'calibration' })
const near = (a: number, b: number) => expect(a / b).toBeCloseTo(1, 9)
/** Stat readouts come from Fribbels' float32 arrays (about 7 significant digits): compared to 6 decimals. */
const nearStat = (a: number, b: number) => expect(a).toBeCloseTo(b, 6)

describe('the modules name the items Fribbels names', () => {
  it('the set is the ornament Fribbels calls Penacony, Land of the Dreams', () => {
    expect(PenaconyLandOfTheDreams.name).toBe(Sets.PenaconyLandOfTheDreams)
  })
  it('the light cones carry the ids Fribbels uses', () => {
    expect([LongMayRainbowsAdornTheSky, WeAreWildfire, MemoriesOfThePast, MomentOfVictory].map((m) => m.id)).toEqual(['23042', '21023', '21004', '23005'])
  })
})

describe('Long May Rainbows Adorn the Sky (23042): DMG taken +18% (S1), +36% (S5) on every enemy', () => {
  it('on Hyacine, the switch equals VULNERABILITY injected', () => {
    for (const [s, v] of [[1, 0.18], [5, 0.36]] as const) {
      const on = price({ attacker: unit('1409', '23042', s, { vulnerability: true }) }).damage.BASIC!
      const off = price({ attacker: unit('1409', '23042', s, { vulnerability: false }), injectedBuffs: [buff('VULNERABILITY', v)] }).damage.BASIC!
      near(on, off)
    }
  })

  it("as Hyacine's light cone for Archer: the teammate switch equals VULNERABILITY +18% injected", () => {
    const mate = (on: boolean): KernelTeammate => unit('1409', '23042', 1, { vulnerability: on })
    const on = price({ attacker: unit('1015', '23046', 1), teammates: [mate(true)] }).damage.BASIC!
    const off = price({ attacker: unit('1015', '23046', 1), teammates: [mate(false)], injectedBuffs: [buff('VULNERABILITY', 0.18)] }).damage.BASIC!
    near(on, off)
  })
})

describe("the Rainbows extra hit: Additional DMG dealt by the wearer's memosprite, scaling on the wearer's HP", () => {
  const hit = (source: boolean): ExtraAdditionalHit => ({ id: RAINBOWS_HIT, damageType: 'ADDITIONAL', scalingStat: 'HP', multiple: 1, ...(source && { source: 'memosprite' as const }) })
  const extra = (source: boolean, stacks: number, injectedBuffs: InjectedBuff[] = []) =>
    price({ attacker: unit('1409', '23042', 1, { vulnerability: false }, { healingDmgStacks: stacks }), extraHits: [hit(source)], injectedBuffs })

  it("takes Little Ica's own buff: 3 Talent stacks (+80% each, on Ica only) equal DMG +240% injected on self and memosprite", () => {
    const stacked = extra(true, 3).hits.EXTRA![0]!.damage
    const injected = extra(true, 0, [buff('DMG_PERCENT', 2.4, 'selfAndMemosprite')]).hits.EXTRA![0]!.damage
    near(stacked, injected)
    expect(stacked).toBeGreaterThan(extra(true, 0).hits.EXTRA![0]!.damage)
  })

  it("an extra hit without the source is Hyacine's own: Ica's stacks do not change it", () => {
    near(extra(false, 3).hits.EXTRA![0]!.damage, extra(false, 0).hits.EXTRA![0]!.damage)
  })

  it("scales on Hyacine's HP, not Little Ica's (half of it): with no stacks it equals her own Additional DMG hit", () => {
    const memo = extra(true, 0)
    near(memo.hits.EXTRA![0]!.damage, extra(false, 0).hits.EXTRA![0]!.damage)
    expect(memo.hits.EXTRA![0]!.scaling).toBe(1)
  })

  it('a character with no memosprite entity is refused', () => {
    expect(() => price({ attacker: unit('1015', '23046', 1), extraHits: [hit(true)] })).toThrow(/memosprite/)
  })
})

describe('We Are Wildfire (21023): the DMG reduction prices no damage dealt', () => {
  it("on Dan Heng PT, the switch leaves his Basic ATK's damage unchanged", () => {
    const on = price({ attacker: unit('1414', '21023', 2, { initialDmgReductionBuff: true }) }).damage.BASIC!
    const off = price({ attacker: unit('1414', '21023', 2, { initialDmgReductionBuff: false }) }).damage.BASIC!
    near(on, off)
  })
})

describe('Memories of the Past (21004): Break Effect +28% (S1) to +56% (S5), a stat (no switch)', () => {
  it('S3 has 14 points more Break Effect than S1 on Ruan Mei', () => {
    const s1 = price({ attacker: unit('1303', '21004', 1) })
    const s3 = price({ attacker: unit('1303', '21004', 3) })
    nearStat(s3.stats.BE - s1.stats.BE, 0.14)
  })
})

describe('Moment of Victory (23005) on Aventurine', () => {
  const mov = (s: number, attacked: boolean) => price({ attacker: unit('1304', '23005', s, { selfAttackedDefBuff: attacked }) })

  it('the attacked switch is DEF +24% (S1) of the same base as +40% (S5): the S5 gain is 40 / 24 of the S1 gain', () => {
    const g1 = mov(1, true).stats.DEF - mov(1, false).stats.DEF
    const g5 = mov(5, true).stats.DEF - mov(5, false).stats.DEF
    expect(g1).toBeGreaterThan(0)
    nearStat(g5 / g1, 40 / 24)
  })

  it('Effect Hit Rate is a stat: S5 has 16 points more than S1', () => {
    nearStat(mov(5, false).stats.EHR - mov(1, false).stats.EHR, 0.16)
  })
})

describe('Penacony, Land of the Dreams (312): DMG +10% for the other allies of the wearer\'s Type', () => {
  const ruanMei = (penacony: boolean): KernelTeammate => ({ ...unit('1303', '21004', 3), ...(penacony && { teamOrnamentSet: Sets.PenaconyLandOfTheDreams }) })

  it('Ruan Mei (Ice) wearing it gives an Ice attacker (Herta) DMG +10%', () => {
    const on = price({ attacker: unit('1013', '21002', 1), teammates: [ruanMei(true)] }).damage.BASIC!
    const off = price({ attacker: unit('1013', '21002', 1), teammates: [ruanMei(false)], injectedBuffs: [buff('DMG_PERCENT', 0.1)] }).damage.BASIC!
    near(on, off)
  })

  it('and a Quantum attacker (Archer) nothing: Fribbels checks the Type itself', () => {
    const on = price({ attacker: unit('1015', '23046', 1), teammates: [ruanMei(true)] }).damage.BASIC!
    const off = price({ attacker: unit('1015', '23046', 1), teammates: [ruanMei(false)] }).damage.BASIC!
    near(on, off)
  })

  it("the wearer's own switch reaches its memosprite's hits only (Hyacine wearing it: Little Ica's Rainclouds, not her Basic ATK)", () => {
    const worn: KernelBuild = { ...build, ornamentSet: Sets.PenaconyLandOfTheDreams }
    const at = (on: boolean) => price({ attacker: unit('1409', '23042', 1), build: worn, setConditionals: { [Sets.PenaconyLandOfTheDreams]: on } })
    near(at(true).damage.BASIC!, at(false).damage.BASIC!)
    expect(at(true).hits.MEMO_SKILL![1]!.damage).toBeGreaterThan(at(false).hits.MEMO_SKILL![1]!.damage)
  })
})
