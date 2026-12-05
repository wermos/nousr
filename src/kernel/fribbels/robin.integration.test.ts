import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { FlowingNightglow } from '../../equipment/flowingNightglow'
import { GeniusOfBrilliantStars } from '../../equipment/geniusOfBrilliantStars'
import { MusketeerOfWildWheat } from '../../equipment/index'
import { SprightlyVonwacq } from '../../equipment/sprightlyVonwacq'
import { TengokuLivestream } from '../../equipment/tengokuLivestream'
import { TheFinaleOfALie } from '../../equipment/theFinaleOfALie'
import { TheWindSoaringValorous } from '../../equipment/windSoaringValorous'
import { Archer } from '../../kits/archer'
import { CONCERTO_ABILITY, Robin, robinScalings } from '../../kits/robin'
import type { DamageKernel, DamageRequest, DamageResult, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Robin (1309) through the real kernel, with Archer (E0, The Finale of a Lie) as her teammate. Her equipment is the account's:
 * Flowing Nightglow S1, Musketeer of Wild Wheat 2 + The Wind-Soaring Valorous 2, Sprightly Vonwacq. What these pin:
 * - Her Basic ATK is Fribbels' BASIC hit 0 for the same state (E0, E1, E5), with the text's multiple.
 * - The Concerto Additional DMG is Fribbels' UNIQUE hit 0 at 120% (E3: 129.6%), priced as hers with CRIT fixed at 100% / 150%:
 *   at E6 (CRIT DMG 600%) it is exactly (1 + 6) / (1 + 1.5) times the E5 hit for the same ATK.
 * - What she gives a teammate reaches the price live: the request the battle sends for Archer is priced the same as the same request
 *   with her switches all off and the text's numbers injected (Skill DMG +50%, Talent CRIT DMG +20%, Concerto ATK 22.8% of her ATK +
 *   200, E1 RES PEN +24%).
 * - `teammateATKValue` is her ATK without the Concerto ATK: her own in-Concerto ATK is that value x 1.228 + 200 (Fribbels' own
 *   conversion), so the value does not include itself.
 * - Flowing Nightglow's switches (Cantillation stacks, Cadenza) and the set switch are keys the kernel accepts, with live values.
 */

const robinBuild: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.TheWindSoaringValorous,
  ornamentSet: Sets.SprightlyVonwacq,
  body: Stats.ATK_P,
  feet: Stats.SPD,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.SPD]: 10, [Stats.ATK]: 4 },
}
const archerBuild: KernelBuild = {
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
const BIG = 1e9
const ROBIN_ID = '1309'

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

class Spy implements DamageKernel {
  calls: DamageRequest[] = []
  constructor(private readonly inner: DamageKernel) {}
  actionDamage(request: DamageRequest): DamageResult {
    this.calls.push(request)
    return this.inner.actionDamage(request)
  }
  last(characterId: string, where: (r: DamageRequest) => boolean = () => true): DamageRequest {
    const found = [...this.calls].reverse().find((r) => r.attacker.characterId === characterId && where(r))
    if (!found) throw new Error(`no request for ${characterId}`)
    return found
  }
}

const robin = (eidolon: number): MemberSetup => ({
  key: 'robin',
  kit: Robin,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: BIG, def: 1000, baseSpd: 102 },
  kernel: { unit: { characterId: ROBIN_ID, lightConeId: '23026', eidolon, superimposition: 1 }, build: robinBuild },
  equipment: {
    lightCone: FlowingNightglow,
    sets: [
      { module: MusketeerOfWildWheat, pieces: 2 },
      { module: TheWindSoaringValorous, pieces: 2 },
      { module: SprightlyVonwacq, pieces: 2 },
    ],
  },
})
const archer = (): MemberSetup => ({
  key: 'archer',
  kit: Archer,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: BIG, def: 1000, baseSpd: 105 },
  kernel: { unit: { characterId: '1015', lightConeId: '23056', eidolon: 0, superimposition: 1 }, build: archerBuild },
  equipment: { lightCone: TheFinaleOfALie, sets: [{ module: GeniusOfBrilliantStars, pieces: 4 }, { module: TengokuLivestream, pieces: 2 }] },
})

function setup(eidolon: number, enemies = 1) {
  const spy = new Spy(kernel)
  const battle = new Battle({
    members: [robin(eidolon), archer()],
    policy: [
      { unit: 'robin', use: 'basic', when: [] },
      { unit: 'archer', use: 'basic', when: [] },
    ],
    profile,
    enemyCount: enemies,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: spy,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const act = battle.member('robin').instance.actions
  const ult = () => {
    battle.party.setEnergy('robin', 160)
    act.ultimate!.use()
  }
  return { battle, spy, dealt, act, ult }
}

const sum = (dealt: EngineEvents['damageDealt'][], ability: string, attacker: string) =>
  dealt.filter((d) => d.ability === ability && d.attacker === attacker).reduce((total, d) => total + d.damage, 0)
const closeTo = (actual: number, expected: number) => expect(actual / expected).toBeCloseTo(1, 9)

const TEAMMATE_OFF = {
  concertoActive: false, teammateATKValue: 0, skillDmgBuff: false, talentCdBuff: false, traceFuaCdBoost: false,
  e1UltResPen: false, e2UltSpdBuff: false, e4TeamResBuff: false,
}
const robinIn = (request: DamageRequest) => request.teammates.find((t) => t.characterId === ROBIN_ID)!
const withRobinOff = (request: DamageRequest): DamageRequest => ({
  ...request,
  teammates: request.teammates.map((t) => (t.characterId === ROBIN_ID ? { ...t, characterConditionals: { ...TEAMMATE_OFF } } : t)),
})
const withBuffs = (request: DamageRequest, buffs: InjectedBuff[]): DamageRequest => ({
  ...request,
  injectedBuffs: [...(request.injectedBuffs ?? []), ...buffs],
})
const team = (stat: InjectedBuff['stat'], value: number): InjectedBuff => ({ stat, value, target: 'team', label: 'text' })

describe("Robin's own hits, priced as Fribbels prices them", () => {
  it('Basic ATK equals the kernel number for the same state at E0, E1 and E5 (110%), on 1 and 3 enemies', () => {
    for (const eidolon of [0, 1, 5]) {
      for (const enemies of [1, 3]) {
        const { dealt, act, spy } = setup(eidolon, enemies)
        act.basic!.use()
        const request = spy.last(ROBIN_ID)
        expect(request.attacker.characterConditionals, `E${eidolon}`).toEqual({
          concertoActive: false, skillDmgBuff: false, talentCdBuff: true, e1UltResPen: false, e2UltSpdBuff: false, e4TeamResBuff: false, e6UltCDBoost: false,
        })
        const expected = kernel.actionDamage(request)
        expect(expected.hits.BASIC).toHaveLength(1)
        expect(expected.hits.BASIC![0]!.scaling).toBeCloseTo(robinScalings(eidolon).basic, 12)
        expect(sum(dealt, 'BASIC', 'robin'), `E${eidolon} x${enemies}`).toBeCloseTo(expected.damage.BASIC!, 6)
      }
    }
  })

  it('the Concerto Additional DMG is UNIQUE hit 0 at the text multiple, once per ally attack, priced as hers', () => {
    for (const eidolon of [1, 3]) {
      const { battle, dealt, spy, ult } = setup(eidolon)
      ult()
      battle.member('archer').instance.actions.basic!.use()
      const request = spy.last(ROBIN_ID, (r) => r.attacker.characterConditionals?.concertoActive === true)
      expect(request.attacker.characterConditionals).toMatchObject({ concertoActive: true, e1UltResPen: true, talentCdBuff: true })
      const expected = kernel.actionDamage(request)
      expect(expected.hits.UNIQUE).toHaveLength(1)
      expect(expected.hits.UNIQUE![0]!.scaling).toBeCloseTo(robinScalings(eidolon).concertoAdditional, 12)
      const hits = dealt.filter((d) => d.ability === CONCERTO_ABILITY)
      expect(hits).toHaveLength(1)
      expect(hits[0]!.damage).toBeCloseTo(expected.damage.UNIQUE!, 6)
      // Outside Concerto Fribbels has no hit for it, and the kit asks for none.
      const outside = kernel.actionDamage({ ...request, attacker: { ...request.attacker, characterConditionals: { ...request.attacker.characterConditionals, concertoActive: false } } })
      expect(outside.hits.UNIQUE ?? []).toHaveLength(0)
    }
  })

  it('E6: the first Additional DMG hits have CRIT DMG 600% instead of 150%: (1 + 6) / (1 + 1.5) times the hit without it', () => {
    const { battle, spy, ult } = setup(6)
    ult()
    battle.member('archer').instance.actions.basic!.use()
    const request = spy.last(ROBIN_ID, (r) => r.attacker.characterConditionals?.concertoActive === true)
    expect(request.attacker.characterConditionals!.e6UltCDBoost).toBe(true)
    const boosted = kernel.actionDamage(request).damage.UNIQUE!
    const plain = kernel.actionDamage({ ...request, attacker: { ...request.attacker, characterConditionals: { ...request.attacker.characterConditionals, e6UltCDBoost: false } } }).damage.UNIQUE!
    closeTo(boosted / plain, 7 / 2.5)
  })
})

describe('what she gives a teammate reaches the price, live', () => {
  it('Skill + Ultimate (E1): Archer\'s Basic ATK carries DMG +50%, CRIT DMG +20%, ATK 22.8% of hers + 200, RES PEN +24%', () => {
    const { battle, spy, act, ult } = setup(1)
    act.skill!.use()
    ult()
    battle.member('archer').instance.actions.basic!.use()
    const request = spy.last('1015')
    const r = robinIn(request)
    const c = r.characterConditionals!
    expect(c).toEqual({
      concertoActive: true, teammateATKValue: c.teammateATKValue, skillDmgBuff: true, talentCdBuff: true, traceFuaCdBoost: true,
      e1UltResPen: true, e2UltSpdBuff: false, e4TeamResBuff: false,
    })
    // Flowing Nightglow: Cadenza from her Ultimate, a team DMG boost.
    expect(r.lightConeConditionals).toEqual({ cadenzaActive: true })
    const atk = c.teammateATKValue as number
    expect(atk).toBeGreaterThan(2000)
    // Her own ATK in Concerto is Fribbels' conversion of the value: it is her ATK without the Concerto ATK.
    const own = battle.combatStats('robin').ATK
    closeTo(own, atk * 1.228 + 200)

    const live = kernel.actionDamage(request)
    const text = kernel.actionDamage(withBuffs(withRobinOff(request), [
      team('DMG_PERCENT', 0.5),
      team('CRIT_DMG', 0.2),
      team('ATK', 0.228 * atk + 200),
      team('UNCONVERTIBLE_ATK', 0.228 * atk + 200),
      team('RES_PEN', 0.24),
    ]))
    closeTo(live.damage.BASIC!, text.damage.BASIC!)
  })

  it('outside Concerto and without the Skill only the Talent\'s CRIT DMG reaches her teammates', () => {
    const { battle, spy } = setup(1)
    battle.member('archer').instance.actions.basic!.use()
    const request = spy.last('1015')
    expect(robinIn(request).characterConditionals).toEqual({ ...TEAMMATE_OFF, talentCdBuff: true })
    expect(robinIn(request).lightConeConditionals).toEqual({ cadenzaActive: false })
    const live = kernel.actionDamage(request)
    const text = kernel.actionDamage(withBuffs(withRobinOff(request), [team('CRIT_DMG', 0.2)]))
    closeTo(live.damage.BASIC!, text.damage.BASIC!)
    // ... and not Fribbels' teammate defaults (Concerto with a 4500 ATK value and the Skill on).
    const defaults = kernel.actionDamage({ ...request, teammates: request.teammates.map((t) => (t.characterId === ROBIN_ID ? { ...t, characterConditionals: undefined } : t)) })
    expect(defaults.damage.BASIC! / live.damage.BASIC!).toBeGreaterThan(1.3)
  })

  it('Flowing Nightglow Cadenza: its +24% DMG also reaches her own Concerto hit (review finding 2026-12-04)', () => {
    const { battle, dealt, spy, ult } = setup(1)
    ult()
    battle.member('archer').instance.actions.basic!.use()
    const request = spy.last(ROBIN_ID, (r) => r.attacker.characterConditionals?.concertoActive === true)
    expect(request.injectedBuffs ?? []).toContainEqual(expect.objectContaining({ stat: 'DMG_PERCENT', target: 'self', value: 0.24 }))
    const without = kernel.actionDamage({ ...request, injectedBuffs: (request.injectedBuffs ?? []).filter((b) => b.stat !== 'DMG_PERCENT') })
    const hit = dealt.filter((d) => d.ability === CONCERTO_ABILITY).at(-1)!
    // The Concerto hit with the +24% is above the same hit without it.
    expect(hit.damage).toBeGreaterThan(without.damage.UNIQUE! * 1.05)
  })

  it('Flowing Nightglow on her own price: Cantillation stacks from ally attacks, removed by the Ultimate, Cadenza +48% ATK', () => {
    const { battle, spy, act, ult } = setup(1)
    battle.member('archer').instance.actions.basic!.use()
    act.basic!.use()
    const before = spy.last(ROBIN_ID)
    expect(before.attacker.lightConeConditionals).toEqual({ cantillationStacks: 1, cadenzaActive: false })
    expect(before.setConditionals).toMatchObject({ 'The Wind-Soaring Valorous': false })
    const plainAtk = battle.combatStats('robin').ATK
    ult()
    expect(battle.member('robin').equipmentInstances[0]!.attackerState!(battle.primary).lightConeConditionals).toEqual({ cantillationStacks: 0, cadenzaActive: true })
    // Her ATK without Concerto (teammateATKValue) now carries Cadenza's 48% of her base ATK.
    const withCadenza = battle.member('robin').instance.quantities!.concerto_atk!() as number
    expect(withCadenza).toBeGreaterThan(plainAtk + 100)
  })
})
