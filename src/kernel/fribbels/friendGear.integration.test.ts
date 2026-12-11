import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { BeforeTheTutorialMissionStarts } from '../../equipment/beforeTheTutorialMissionStarts'
import { CruisingInTheStellarSea } from '../../equipment/cruisingInTheStellarSea'
import { ForTomorrowsJourney } from '../../equipment/forTomorrowsJourney'
import { HunterOfGlacialForest } from '../../equipment/hunterOfGlacialForest'
import { PrisonerInDeepConfinement } from '../../equipment/prisonerInDeepConfinement'
import { SpaceSealingStation } from '../../equipment/spaceSealingStation'
import { ThoughWorldsApart } from '../../equipment/thoughWorldsApart'
import { VictoryInABlink } from '../../equipment/victoryInABlink'
import { WastelanderOfBanditryDesert } from '../../equipment/wastelanderOfBanditryDesert'
import type { DamageRequest, InjectedBuff, KernelBuild, KernelTeammate, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * The 2026-12-10 equipment modules (22000, 23051, 24001, 22002, 21050; sets 301, 112, 116, 104) against the real Fribbels kernel (K3):
 * each switch or menu the modules set carries the game text's number. A DMG% switch is checked against the same request with the text's
 * DMG% injected instead (`DMG_PERCENT` is Fribbels' `StatKey.BOOST`, the key these switches add to), a DEF ignore against injected
 * `DEF_PEN`, a stat against the in-combat stat the kernel reports. Each comparison changes one thing.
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

const unit = (characterId: string, lightConeId: string, superimposition: number, lightConeConditionals?: KernelUnit['lightConeConditionals']): KernelUnit => ({
  characterId,
  eidolon: 0,
  lightConeId,
  superimposition,
  ...(lightConeConditionals && { lightConeConditionals }),
})
const price = (request: Partial<DamageRequest> & { attacker: KernelUnit }) => kernel.actionDamage({ teammates: [], build, ...request })
const dmg = (value: number): InjectedBuff => ({ stat: 'DMG_PERCENT', value, target: 'self', label: 'calibration' })
const near = (a: number, b: number) => expect(a / b).toBeCloseTo(1, 9)
/** Stat readouts come from Fribbels' float32 arrays (about 7 significant digits): compared to 6 decimals. */
const nearStat = (a: number, b: number) => expect(a).toBeCloseTo(b, 6)

describe('the set modules name the sets Fribbels names', () => {
  it.each([
    [SpaceSealingStation.name, Sets.SpaceSealingStation],
    [WastelanderOfBanditryDesert.name, Sets.WastelanderOfBanditryDesert],
    [PrisonerInDeepConfinement.name, Sets.PrisonerInDeepConfinement],
    [HunterOfGlacialForest.name, Sets.HunterOfGlacialForest],
  ])('%s', (name, fribbels) => {
    expect(name).toBe(fribbels)
  })
  it('and the light cones carry the ids Fribbels uses', () => {
    expect([BeforeTheTutorialMissionStarts, ThoughWorldsApart, CruisingInTheStellarSea, ForTomorrowsJourney, VictoryInABlink].map((m) => m.id)).toEqual([
      '22000', '23051', '24001', '22002', '21050',
    ])
  })
})

describe('Before the Tutorial Mission Starts (22000): Effect Hit Rate is a stat, 20% at S1 and 40% at S5', () => {
  it('S5 has 20 points more Effect Hit Rate than S1, and the module sets no switch (Fribbels has none)', () => {
    const s1 = price({ attacker: unit('1006b1', '22000', 1) })
    const s5 = price({ attacker: unit('1006b1', '22000', 5) })
    nearStat(s5.stats.EHR - s1.stats.EHR, 0.2)
  })
})

describe('Though Worlds Apart (23051): Redoubt is DMG +24% (S1), +12% more for an attacker with summons', () => {
  it('on Dan Heng PT (Fribbels: has summons): the switch equals DMG +36% injected; S5 +72%', () => {
    for (const [s, total] of [[1, 0.36], [5, 0.72]] as const) {
      const on = price({ attacker: unit('1414', '23051', s, { dmgBoost: true }) }).damage.BASIC!
      const off = price({ attacker: unit('1414', '23051', s, { dmgBoost: false }), injectedBuffs: [dmg(total)] }).damage.BASIC!
      near(on, off)
    }
  })

  it("as Fu Xuan's light cone for Archer (no summons): the teammate switch equals DMG +24% injected", () => {
    // A Preservation wearer: Fribbels, like the game, turns a light cone's passive off on another Path (on Robin it changes nothing).
    const mate = (on: boolean): KernelTeammate => unit('1208', '23051', 1, { dmgBoost: on })
    const on = price({ attacker: unit('1015', '23046', 1), teammates: [mate(true)] }).damage.BASIC!
    const off = price({ attacker: unit('1015', '23046', 1), teammates: [mate(false)], injectedBuffs: [dmg(0.24)] }).damage.BASIC!
    near(on, off)
  })

  it("as Dan Heng PT's light cone for Archer: Fribbels counts his Bondmate's Souldragon as a summon, so +36% (reading TWA-1)", () => {
    // PermansorTerrae.ts sets `hasSummons` for the Bondmate's holder (its default teammate switch), so the summon part applies too.
    const mate = (on: boolean): KernelTeammate => unit('1414', '23051', 1, { dmgBoost: on })
    const on = price({ attacker: unit('1015', '23046', 1), teammates: [mate(true)] }).damage.BASIC!
    const off = price({ attacker: unit('1015', '23046', 1), teammates: [mate(false)], injectedBuffs: [dmg(0.36)] }).damage.BASIC!
    near(on, off)
  })
})

describe('Cruising in the Stellar Sea (24001) on Archer', () => {
  const archer = (s: number, hp50: boolean, kill: boolean) => price({ attacker: unit('1015', '24001', s, { enemyHp50CrBoost: hp50, enemyDefeatedAtkBuff: kill }) })

  it('the HP switch is CRIT Rate +8% (S1), +16% (S5)', () => {
    nearStat(archer(1, true, false).stats.CR - archer(1, false, false).stats.CR, 0.08)
    nearStat(archer(5, true, false).stats.CR - archer(5, false, false).stats.CR, 0.16)
  })

  it('the kill switch is ATK +20% (S1) of the same base as +40% (S5): the S5 gain is twice the S1 gain', () => {
    const g1 = archer(1, false, true).stats.ATK - archer(1, false, false).stats.ATK
    const g5 = archer(5, false, true).stats.ATK - archer(5, false, false).stats.ATK
    expect(g1).toBeGreaterThan(0)
    nearStat(g5 / g1, 2)
  })
})

describe("For Tomorrow's Journey (22002) on Robin: DMG +18% (S1), +30% (S5) after her Ultimate", () => {
  it('the switch equals the DMG injected', () => {
    for (const [s, v] of [[1, 0.18], [5, 0.3]] as const) {
      const on = price({ attacker: unit('1309', '22002', s, { ultDmgBuff: true }) }).damage.BASIC!
      const off = price({ attacker: unit('1309', '22002', s, { ultDmgBuff: false }), injectedBuffs: [dmg(v)] }).damage.BASIC!
      near(on, off)
    }
  })
})

describe('Victory In a Blink (21050): all allies DMG +8% (S1), +16% (S5)', () => {
  it('on Hyacine, the switch equals the DMG injected', () => {
    for (const [s, v] of [[1, 0.08], [5, 0.16]] as const) {
      const on = price({ attacker: unit('1409', '21050', s, { teamDmgBuff: true }) }).damage.BASIC!
      const off = price({ attacker: unit('1409', '21050', s, { teamDmgBuff: false }), injectedBuffs: [dmg(v)] }).damage.BASIC!
      near(on, off)
    }
  })

  it("as Hyacine's light cone for Archer: the teammate switch equals DMG +8% injected", () => {
    const mate = (on: boolean): KernelTeammate => unit('1409', '21050', 1, { teamDmgBuff: on })
    const on = price({ attacker: unit('1015', '23046', 1), teammates: [mate(true)] }).damage.BASIC!
    const off = price({ attacker: unit('1015', '23046', 1), teammates: [mate(false)], injectedBuffs: [dmg(0.08)] }).damage.BASIC!
    near(on, off)
  })
})

describe('Space Sealing Station (301): ATK +12%, and +12% more from SPD 120 (Fribbels evaluates it on the kernel SPD)', () => {
  // SPD substat rolls change only SPD: 0 rolls keep Archer (base 105) under 120, 8 rolls take him over.
  const sss = (spdRolls: number) => price({ attacker: unit('1015', '23046', 1), build: { ...build, ornamentSet: Sets.SpaceSealingStation, substatRolls: { ...build.substatRolls, [Stats.SPD]: spdRolls } } })
  it('the extra 12% at 120 SPD or more is the same size as the always-on 12%', () => {
    const fleet = price({ attacker: unit('1015', '23046', 1) })
    const low = sss(0)
    const high = sss(8)
    expect(low.stats.SPD).toBeLessThan(120)
    expect(high.stats.SPD).toBeGreaterThanOrEqual(120)
    const always = low.stats.ATK - fleet.stats.ATK
    expect(always).toBeGreaterThan(0)
    nearStat((high.stats.ATK - low.stats.ATK) / always, 1)
  })
})

describe('Wastelander of Banditry Desert (112), 4 pieces: CRIT Rate +10% (debuffed), CRIT DMG +20% more (Imprisoned)', () => {
  const four: KernelBuild = { ...build, relicSet1: Sets.WastelanderOfBanditryDesert, relicSet2: Sets.WastelanderOfBanditryDesert }
  const at = (value: number) => price({ attacker: unit('1015', '23046', 1), build: four, setConditionals: { [WastelanderOfBanditryDesert.name]: value } })

  it('menu 1 and 2 scale the damage by the crit multiplier the text predicts (CR / CD from the kernel)', () => {
    const off = at(0)
    const cr = off.stats.CR
    const cd = off.stats.CD
    expect(cr + 0.1).toBeLessThanOrEqual(1)
    near(at(1).damage.BASIC! / off.damage.BASIC!, (1 + (cr + 0.1) * cd) / (1 + cr * cd))
    near(at(2).damage.BASIC! / off.damage.BASIC!, (1 + (cr + 0.1) * (cd + 0.2)) / (1 + cr * cd))
  })
})

describe('Prisoner in Deep Confinement (116), 4 pieces: 6% DEF ignore per DoT, at most 3', () => {
  const four: KernelBuild = { ...build, relicSet1: Sets.PrisonerInDeepConfinement, relicSet2: Sets.PrisonerInDeepConfinement }
  const at = (value: number, pen = 0) =>
    price({
      attacker: unit('1015', '23046', 1),
      build: four,
      setConditionals: { [PrisonerInDeepConfinement.name]: value },
      ...(pen > 0 && { injectedBuffs: [{ stat: 'DEF_PEN', value: pen, target: 'self', label: 'calibration' }] }),
    }).damage.BASIC!

  it('menu n equals DEF ignore 6% x n injected (n = 1, 3)', () => {
    near(at(1), at(0, 0.06))
    near(at(3), at(0, 0.18))
  })
})

describe('Hunter of Glacial Forest (104), 4 pieces: CRIT DMG +25% after the Ultimate', () => {
  it('the switch adds 25 points of CRIT DMG', () => {
    const four: KernelBuild = { ...build, relicSet1: Sets.HunterOfGlacialForest, relicSet2: Sets.HunterOfGlacialForest }
    const at = (on: boolean) => price({ attacker: unit('1015', '23046', 1), build: four, setConditionals: { [HunterOfGlacialForest.name]: on } })
    nearStat(at(true).stats.CD - at(false).stats.CD, 0.25)
  })
})
