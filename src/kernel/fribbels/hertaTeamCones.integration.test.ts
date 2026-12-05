import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import { loadEnemyProfile } from '../../enemy/profile'
import { IfTimeWereAFlower } from '../../equipment/ifTimeWereAFlower'
import { IntoTheUnreachableVeil } from '../../equipment/intoTheUnreachableVeil'
import { TheHerta } from '../../kits/theHerta'
import { Tribbie } from '../../kits/tribbie'
import type { DamageKernel, DamageRequest, DamageResult, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Into the Unreachable Veil (23037, The Herta's) and If Time Were a Flower (23038, Tribbie's) through the real kernel:
 * - the switches the modules send (`skillUltDmgBoost`, `presage`) are keys Fribbels accepts, and they are worth the text's numbers
 *   (Skill and Ultimate DMG +60%; all allies' CRIT DMG +48%), checked against injected buffs;
 * - in a battle with both kits, The Herta's Ultimate is priced with the Veil's switch on (the Ultimate that grants it) and Tribbie's
 *   Presage reaches The Herta's price.
 * The relics are plain ones (no set conditionals), so the numbers isolate the cones.
 */

const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.SpaceSealingStation,
  body: Stats.CD,
  feet: Stats.ATK_P,
  planarSphere: Stats.Ice_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 10, [Stats.CD]: 10 },
}
const profile = loadEnemyProfile('generic-moc')
const enemy = { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true, effectResistance: 0, weaknessBroken: false }
const hertaUnit = { characterId: '1401', lightConeId: '23037', eidolon: 0, superimposition: 1 }
const tribbieUnit = { characterId: '1403', lightConeId: '23038', eidolon: 0, superimposition: 1 }

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const closeTo = (actual: number, expected: number) => expect(actual / expected).toBeCloseTo(1, 9)
const withBuffs = (request: DamageRequest, buffs: InjectedBuff[]): DamageRequest => ({ ...request, injectedBuffs: [...(request.injectedBuffs ?? []), ...buffs] })

describe('the cones\' switches are worth the text', () => {
  it('Into the Unreachable Veil S1: skillUltDmgBoost is Skill and Ultimate DMG +60%, nothing on the Basic ATK', () => {
    const request = (on: boolean): DamageRequest => ({
      attacker: { ...hertaUnit, characterConditionals: { enhancedSkill: false, ultAtkBuff: false }, lightConeConditionals: { skillUltDmgBoost: on } },
      teammates: [],
      build,
      enemy,
    })
    const on = kernel.actionDamage(request(true))
    const off = kernel.actionDamage(request(false))
    const text = (ability: 'SKILL' | 'ULT') =>
      kernel.actionDamage(withBuffs(request(false), [{ stat: 'DMG_PERCENT', value: 0.6, target: 'self', abilityKind: ability, label: 'text' }]))
    closeTo(on.damage.SKILL!, text('SKILL').damage.SKILL!)
    closeTo(on.damage.ULT!, text('ULT').damage.ULT!)
    expect(on.damage.ULT! / off.damage.ULT!).toBeGreaterThan(1.1)
    closeTo(on.damage.BASIC!, off.damage.BASIC!)
  })

  it('If Time Were a Flower S1: presage is CRIT DMG +48% for the wearer and for a teammate', () => {
    const own = (on: boolean) => kernel.actionDamage({ attacker: { ...tribbieUnit, lightConeConditionals: { presage: on } }, teammates: [], build, enemy })
    expect(own(true).stats.CD - own(false).stats.CD).toBeCloseTo(0.48, 9)
    const mate = (on: boolean) =>
      kernel.actionDamage({ attacker: { ...hertaUnit, lightConeConditionals: { skillUltDmgBoost: false } }, teammates: [{ ...tribbieUnit, lightConeConditionals: { presage: on } }], build, enemy })
    expect(mate(true).stats.CD - mate(false).stats.CD).toBeCloseTo(0.48, 9)
  })
})

class Spy implements DamageKernel {
  calls: DamageRequest[] = []
  constructor(private readonly inner: DamageKernel) {}
  actionDamage(request: DamageRequest): DamageResult {
    this.calls.push(request)
    return this.inner.actionDamage(request)
  }
}

describe('in a battle with both kits', () => {
  it("The Herta's Ultimate is priced with the Veil on, and Tribbie's Presage reaches her", () => {
    const spy = new Spy(kernel)
    const member = (key: string, kit: MemberSetup['kit'], unit: typeof hertaUnit, cone: typeof IntoTheUnreachableVeil): MemberSetup => ({
      key,
      kit,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
      kernel: { unit, build },
      equipment: { lightCone: cone, sets: [] },
    })
    const battle = new Battle({
      members: [member('herta', TheHerta, hertaUnit, IntoTheUnreachableVeil), member('tribbie', Tribbie, tribbieUnit, IfTimeWereAFlower)],
      policy: [
        { unit: 'herta', use: 'basic', when: [] },
        { unit: 'tribbie', use: 'basic', when: [] },
      ],
      profile,
      enemyCount: 1,
      weaknesses: 'all',
      cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques: false },
      kernel: spy,
    })
    const sp = battle.skillPoints
    battle.party.gainEnergy('herta', 220, { fixed: true })
    battle.member('herta').instance.actions.ultimate!.use()
    const ultRequest = spy.calls.find((r) => r.attacker.characterId === '1401')!
    expect(ultRequest.attacker.lightConeConditionals).toEqual({ skillUltDmgBoost: true })
    expect(ultRequest.teammates.find((t) => t.characterId === '1403')!.lightConeConditionals).toEqual({ presage: true })
    // The Herta's Ultimate cost 220: +1 Skill Point.
    expect(battle.skillPoints).toBe(sp + 1)
  })
})
