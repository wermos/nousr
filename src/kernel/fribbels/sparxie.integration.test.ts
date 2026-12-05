import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { createRegistry, type EquipmentRegistry, type LightConeModule, type SetModule } from '../../equipment/equipment'
import { EverGloriousMagicalGirl } from '../../equipment/everGloriousMagicalGirl'
import { EQUIPMENT, resolveEquipment } from '../../equipment/index'
import { MushyShroomysAdventures } from '../../equipment/mushyShroomysAdventures'
import { tengokuId } from '../../equipment/tengokuLivestream'
import { Sparxie, sparxieScalings } from '../../kits/sparxie'
import type { DamageKernel, DamageRequest, DamageResult, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Sparxie (1501) and the Elation core through the real kernel. What these pin:
 * - Every action's price is Fribbels' own number for the request the battle sends: Basic ATK, the Bloom (BASIC hit 0, and the Talent's
 *   Elation hit 1 priced with her Certified Banger), the Ultimate (an ATK hit with an Elation term: ULT hit 0, whose multiple the
 *   adapter reports with the Elation Fribbels used; the Talent's ULT hit 1), and the Elation Skill (ELATION_SKILL hit 0, an Elation DMG
 *   hit the adapter reports per 100% of its Elation multiple), on 1 and 3 enemies.
 * - The kernel's Elation DMG follows the formula: 7535.107 x multiple x (1 + Elation) x (1 + 5P / (P + 240)) x ... (the Punchline
 *   term checked by a ratio), and its DMG Boost does not apply.
 * - Her equipment modules reach the price with the text's numbers: Mushy Shroomy's Adventures (Elation Vulnerability), Ever-Glorious
 *   Magical Girl (DEF ignore per 5 accumulated Punchline), Tengoku@Livestream (Thrill counts as consumed Skill Points).
 * Her build here: Mushy Shroomy's Adventures, Ever-Glorious Magical Girl 4 pieces, Tengoku@Livestream.
 */

const build: KernelBuild = {
  relicSet1: Sets.EverGloriousMagicalGirl,
  relicSet2: Sets.EverGloriousMagicalGirl,
  ornamentSet: Sets.TengokuLivestream,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Fire_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 10, [Stats.CD]: 10, [Stats.ATK]: 4 },
}
const profile = loadEnemyProfile('generic-moc')
const SPARXIE_ID = '1501'
const MUSHY = '21064'
const MAGICAL_GIRL = 'Ever-Glorious Magical Girl'

/** The registry with this kit's modules, whether or not src/equipment/index.ts has registered them yet. */
function registry(): EquipmentRegistry {
  const mine: (LightConeModule | SetModule)[] = []
  if (!EQUIPMENT.lightCones.has(MUSHY)) mine.push(MushyShroomysAdventures)
  if (!EQUIPMENT.setsByName.has(MAGICAL_GIRL)) mine.push(EverGloriousMagicalGirl)
  return createRegistry([...EQUIPMENT.lightCones.values(), ...EQUIPMENT.setsByName.values(), ...mine])
}

let kernel: FribbelsKernel
let modules: EquipmentRegistry
beforeAll(() => {
  kernel = new FribbelsKernel()
  modules = registry()
})

class Spy implements DamageKernel {
  calls: DamageRequest[] = []
  constructor(private readonly inner: DamageKernel) {}
  actionDamage(request: DamageRequest): DamageResult {
    this.calls.push(request)
    return this.inner.actionDamage(request)
  }
  last(match: (r: DamageRequest) => boolean = () => true): DamageRequest {
    const found = [...this.calls].reverse().find((r) => r.attacker.characterId === SPARXIE_ID && match(r))
    if (!found) throw new Error('no matching request')
    return found
  }
}

const sparxie = (eidolon: number, superimposition = 1): MemberSetup => {
  const unit = { characterId: SPARXIE_ID, lightConeId: MUSHY, eidolon, superimposition }
  return {
    key: 'sparxie',
    kit: Sparxie,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit, build },
    equipment: resolveEquipment(unit, build, modules),
  }
}

function setup(eidolon = 0, options: { enemies?: number, superimposition?: number, skillPoints?: number } = {}) {
  const spy = new Spy(kernel)
  const battle = new Battle({
    members: [sparxie(eidolon, options.superimposition)],
    policy: [{ unit: 'sparxie', use: 'basic', when: [] }],
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: 2,
    start: { energy: 0, skillPoints: options.skillPoints ?? 5, techniques: false },
    kernel: spy,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const act = battle.member('sparxie').instance.actions
  const step = () => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
  return { battle, spy, dealt, act, step }
}

const sum = (dealt: EngineEvents['damageDealt'][], ability: string, enemy?: string) =>
  dealt.filter((d) => d.ability === ability && (enemy === undefined || d.enemy === enemy)).reduce((t, d) => t + d.damage, 0)
const closeTo = (actual: number, expected: number) => expect(actual / expected).toBeCloseTo(1, 9)
const withBuffs = (request: DamageRequest, buffs: InjectedBuff[]): DamageRequest => ({ ...request, injectedBuffs: [...(request.injectedBuffs ?? []), ...buffs] })
const withConditionals = (request: DamageRequest, c: Record<string, number | boolean>): DamageRequest => ({
  ...request,
  attacker: { ...request.attacker, characterConditionals: { ...request.attacker.characterConditionals, ...c } },
})

describe('her actions, priced as Fribbels prices them', () => {
  it('Basic ATK: BASIC hit 0 at 100% (110% at E3)', () => {
    for (const eidolon of [0, 3]) {
      const { act, spy, dealt } = setup(eidolon)
      act.basic!.use()
      const expected = kernel.actionDamage(spy.last())
      expect(expected.hits.BASIC).toHaveLength(1)
      expect(expected.hits.BASIC![0]!.scaling).toBeCloseTo(sparxieScalings(eidolon).basic, 12)
      closeTo(sum(dealt, 'BASIC'), expected.hits.BASIC![0]!.damage)
    }
  })

  it('the Bloom with Certified Banger, on 1 enemy: BASIC hit 0 (100% + 20% per Engagement Farming) and the Talent hit 1, exactly', () => {
    const { battle, act, spy, dealt } = setup(0)
    battle.elation.onBattleStart() // 20 Certified Banger, 1 Punchline
    act.skill!.use()
    act.engagement!.use()
    act.engagement!.use()
    act.basic!.use()
    const request = spy.last((r) => r.attacker.characterConditionals?.enhancedBasic === true)
    expect(request.attacker.characterConditionals).toMatchObject({ engagementFarmingStacks: 3, certifiedBanger: true, certifiedBangerStacks: 20 })
    const expected = kernel.actionDamage(request)
    expect(expected.hits.BASIC).toHaveLength(2)
    expect(expected.hits.BASIC![0]!.scaling).toBeCloseTo(1 + 0.2 * 3, 12)
    // Fribbels' Talent hit: 40% + 20% x 3 / 1 enemy, an Elation hit reported per 100% of that multiple.
    expect(expected.hits.BASIC![1]!.scaling).toBeCloseTo(0.4 + 0.2 * 3, 12)
    closeTo(sum(dealt, 'BASIC'), expected.damage.BASIC!)
  })

  it('the Bloom on 3 enemies: the target gets hit 0 at its own multiple, the neighbours (50% + 10% n) at the same price per 100%', () => {
    const { battle, act, spy, dealt } = setup(0, { enemies: 3 })
    act.skill!.use()
    act.basic!.use()
    const request = spy.last((r) => r.attacker.characterConditionals?.enhancedBasic === true)
    const hit = kernel.actionDamage(request).hits.BASIC![0]!
    closeTo(sum(dealt, 'BASIC', battle.primary), hit.damage)
    const [left] = battle.adjacentEnemies(battle.primary)
    closeTo(sum(dealt, 'BASIC', left), (hit.damage / hit.scaling!) * (0.5 + 0.1))
  })

  it('the Ultimate: ULT hit 0 is (0.5 + 0.6 x Elation) ATK, with the Elation Fribbels used; the Talent adds ULT hit 1 at 48%', () => {
    for (const enemies of [1, 3]) {
      const { battle, act, spy, dealt } = setup(0, { enemies })
      battle.elation.onBattleStart()
      battle.party.setEnergy('sparxie', 160)
      act.ultimate!.use()
      const request = spy.last()
      const expected = kernel.actionDamage(request)
      const elation = expected.stats.elation!
      expect(elation, 'Mushy +12% and her traces: some Elation').toBeGreaterThan(0.1)
      expect(expected.hits.ULT![0]!.scaling).toBeCloseTo(0.5 + 0.6 * elation, 9)
      expect(expected.hits.ULT![1]!.scaling).toBeCloseTo(0.48, 12)
      closeTo(sum(dealt, 'ULT', battle.primary), expected.damage.ULT!)
      closeTo(sum(dealt, 'ULT'), enemies * expected.damage.ULT!)
    }
  })

  it('the Elation Skill: 50% to all and 20 x 25% at random equals Fribbels\' ELATION_SKILL (which averages the bounces per enemy)', () => {
    for (const enemies of [1, 3, 5]) {
      const { battle, spy, dealt, step } = setup(0, { enemies })
      battle.elation.gainPunchline(30)
      battle.timeline.advance('elation.aha', 1)
      step()
      const request = spy.last((r) => r.attacker.characterConditionals?.punchlineStacks === 30)
      const expected = kernel.actionDamage(request)
      expect(expected.hits.ELATION_SKILL![0]!.scaling).toBeCloseTo(0.5 + (20 * 0.25) / enemies, 12)
      // Fribbels prices one enemy: AoE part + its share of the bounces. Every enemy gets the same.
      closeTo(sum(dealt, 'ELATION_SKILL'), enemies * expected.damage.ELATION_SKILL!)
    }
  })
})

describe("the kernel's Elation DMG", () => {
  it('scales with Punchline as 1 + 5P / (P + 240), and Fire DMG Boost does not reach it', () => {
    const { battle, spy, step } = setup(0)
    battle.elation.gainPunchline(30)
    battle.timeline.advance('elation.aha', 1)
    step()
    const request = spy.last((r) => r.attacker.characterConditionals?.punchlineStacks === 30)
    // Frenzy (CRIT DMG per Punchline owned) reads the same switch: off here, so only the Punchline multiplier moves.
    const at = (p: number) => kernel.actionDamage(withConditionals(request, { punchlineStacks: p, punchlineCritDmg: false })).damage.ELATION_SKILL!
    closeTo(at(30) / at(0), 1 + (5 * 30) / 270)
    closeTo(at(100) / at(0), 1 + 500 / 340)
    const boosted = kernel.actionDamage(withBuffs(request, [{ stat: 'DMG_PERCENT', value: 1, target: 'self' }]))
    closeTo(boosted.damage.ELATION_SKILL!, kernel.actionDamage(request).damage.ELATION_SKILL!)
    // Frenzy: 30 Punchline is +80% CRIT DMG (capped), 0 is none.
    const cd = (on: boolean) => kernel.actionDamage(withConditionals(request, { punchlineCritDmg: on })).stats.CD
    expect(cd(true) - cd(false)).toBeCloseTo(0.8, 6)
  })
})

describe('her equipment reaches the price', () => {
  it("Mushy Shroomy's Adventures: after her Elation Skill, Elation DMG taken +6% (S1) / +10% (S5); off before", () => {
    for (const [superimposition, value] of [[1, 0.06], [5, 0.1]] as const) {
      const { battle, act, spy, step } = setup(0, { superimposition })
      battle.elation.onBattleStart()
      battle.party.setEnergy('sparxie', 160)
      act.ultimate!.use()
      const before = spy.last()
      expect(before.attacker.lightConeConditionals).toEqual({ elationVulnerability: false })
      battle.timeline.advance('elation.aha', 1)
      step()
      battle.party.setEnergy('sparxie', 160)
      act.ultimate!.use()
      const after = spy.last()
      expect(after.attacker.lightConeConditionals).toEqual({ elationVulnerability: true })
      // The switch is the text's Vulnerability on Elation DMG: the Talent's Elation hit, not the ATK hit.
      const off = { ...after, attacker: { ...after.attacker, lightConeConditionals: { elationVulnerability: false } } }
      const text = kernel.actionDamage(withBuffs(off, [{ stat: 'VULNERABILITY', value, target: 'self', damageType: 'ELATION' }]))
      const live = kernel.actionDamage(after)
      closeTo(live.hits.ULT![1]!.damage, text.hits.ULT![1]!.damage)
      closeTo(live.hits.ULT![0]!.damage, kernel.actionDamage(off).hits.ULT![0]!.damage)
    }
  })

  it('Ever-Glorious Magical Girl 4 pieces: her Elation DMG ignores 10% DEF + 1% per 5 accumulated Punchline', () => {
    const { battle, act, spy } = setup(0)
    battle.elation.onBattleStart() // 1 Punchline gained
    battle.elation.gainPunchline(36) // 37 gained: 7 stacks
    battle.party.setEnergy('sparxie', 160)
    act.ultimate!.use() // +4 more (2, Dazzling 2): 41 gained, 8 stacks at the time of pricing
    const request = spy.last()
    expect(request.setConditionals).toMatchObject({ [MAGICAL_GIRL]: 8 })
    const zero = { ...request, setConditionals: { ...request.setConditionals, [MAGICAL_GIRL]: 0 } }
    const text = kernel.actionDamage(withBuffs(zero, [{ stat: 'DEF_PEN', value: 0.08, target: 'self', damageType: 'ELATION' }]))
    closeTo(kernel.actionDamage(request).hits.ULT![1]!.damage, text.hits.ULT![1]!.damage)
  })

  it('Tengoku@Livestream: Skill Points paid with Thrill count towards its 3 in one turn', () => {
    const { battle, act, spy, step } = setup(0, { skillPoints: 1 })
    battle.elation.gainPunchline(1)
    battle.elation.grantAhaExtraTurn({ fixedPunchline: 10, source: 'test' })
    step() // the Elation Skill: 2 Thrill
    battle.grantExtraTurn('sparxie')
    battle.timeline.step((turn) => {
      // Her extra turn: Skill (Thrill), Engagement Farming (Thrill), Engagement Farming (the team's point), then the Bloom.
      act.skill!.use()
      act.engagement!.use()
      expect(battle.timeline.modifiers.has('sparxie', tengokuId('sparxie'))).toBe(false)
      act.engagement!.use()
      expect(battle.timeline.modifiers.has('sparxie', tengokuId('sparxie'))).toBe(true)
      act.basic!.use()
      void turn
    })
    expect(spy.last().setConditionals).toMatchObject({ 'Tengoku@Livestream': true })
  })
})
