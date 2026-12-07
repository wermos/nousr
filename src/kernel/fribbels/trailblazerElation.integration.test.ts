import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import { AHA_ID } from '../../battle/elation'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { EQUIPMENT, resolveEquipment } from '../../equipment/index'
import { Sparxie } from '../../kits/sparxie'
import { makeTrailblazerElation, TrailblazerElation } from '../../kits/trailblazerElation'
import type { DamageKernel, DamageRequest, DamageResult, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Trailblazer (Elation), 8010, through the real kernel. What these pin:
 * - Each action's price is Fribbels' own number for the request the battle sends: Basic ATK (BASIC hit 0 at 110%), the Skill (SKILL
 *   hit 0 at 66% on each enemy, and hit 1, the Talent's 33% Elation hit, priced with the highest Certified Banger on the team), the
 *   Elation Skill (ELATION_SKILL hit 0 = (8 x 22% + 66%) / enemies on every enemy), on 1 and 3 enemies.
 * - The switches the kit sets are the text's numbers: the Ultimate's CRIT DMG 54% on its target (a teammate's request), E2's Elation
 *   +12%, E4's 10% Vulnerability, E6's CRIT DMG +100%, Elation Brimming With Blessings' Elation +24% on the target, the technique's
 *   Elation.
 * - The Ultimate's inserted Elation Skill of a teammate (Sparxie) is priced with 20 Punchline.
 */

const build: KernelBuild = {
  relicSet1: Sets.DivinerOfDistantReach,
  relicSet2: Sets.DivinerOfDistantReach,
  ornamentSet: Sets.LushakaTheSunkenSeas,
  body: Stats.CR,
  feet: Stats.SPD,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.SPD]: 10, [Stats.CR]: 8, [Stats.CD]: 8, [Stats.ATK_P]: 4 },
}
const sparxieBuild: KernelBuild = {
  relicSet1: Sets.EverGloriousMagicalGirl,
  relicSet2: Sets.EverGloriousMagicalGirl,
  ornamentSet: Sets.TengokuLivestream,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Fire_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 10, [Stats.CD]: 10 },
}
const profile = loadEnemyProfile('generic-moc')
const EMC_ID = '8010'
const SPARXIE_ID = '1501'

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
  last(id: string, match: (r: DamageRequest) => boolean = () => true): DamageRequest {
    const found = [...this.calls].reverse().find((r) => r.attacker.characterId === id && match(r))
    if (!found) throw new Error('no matching request')
    return found
  }
}

const emc = (eidolon = 6, technique = false): MemberSetup => {
  const unit = { characterId: EMC_ID, lightConeId: '24006', eidolon, superimposition: 5 }
  return {
    key: 'emc',
    kit: technique ? makeTrailblazerElation({ techniqueRoll: 'hearty' }) : TrailblazerElation,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 150 },
    kernel: { unit, build },
    equipment: resolveEquipment(unit, build, EQUIPMENT),
  }
}
/** Sparxie with no equipment modules: her light cone's switches stay at Fribbels' defaults, the same in every request compared. */
const sparxie = (): MemberSetup => ({
  key: 'sparxie',
  kit: Sparxie,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: SPARXIE_ID, lightConeId: '21064', eidolon: 0, superimposition: 1 }, build: sparxieBuild },
})

function setup(options: { eidolon?: number, enemies?: number, technique?: boolean } = {}) {
  const spy = new Spy(kernel)
  const members = [emc(options.eidolon ?? 6, options.technique), sparxie()]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: 2,
    start: { energy: 0, skillPoints: 5, techniques: options.technique ?? false },
    kernel: spy,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const act = (key: string) => battle.member(key).instance.actions
  const step = () => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
  return { battle, spy, dealt, act, step }
}

const closeTo = (actual: number, expected: number) => expect(actual / expected).toBeCloseTo(1, 9)
const sum = (dealt: EngineEvents['damageDealt'][], filter: (d: EngineEvents['damageDealt']) => boolean) =>
  dealt.filter(filter).reduce((t, d) => t + d.damage, 0)
const withBuffs = (request: DamageRequest, buffs: InjectedBuff[]): DamageRequest => ({ ...request, injectedBuffs: [...(request.injectedBuffs ?? []), ...buffs] })
const withOwn = (request: DamageRequest, c: Record<string, number | boolean>): DamageRequest => ({
  ...request,
  attacker: { ...request.attacker, characterConditionals: { ...request.attacker.characterConditionals, ...c } },
})
const withTeammate = (request: DamageRequest, id: string, c: Record<string, number | boolean>, lc?: Record<string, number | boolean>): DamageRequest => ({
  ...request,
  teammates: request.teammates.map((t) =>
    t.characterId === id
      ? { ...t, characterConditionals: { ...t.characterConditionals, ...c }, ...(lc && { lightConeConditionals: { ...t.lightConeConditionals, ...lc } }) }
      : t),
})

describe('her actions, priced as Fribbels prices them', () => {
  it('Basic ATK: BASIC hit 0 at 110% (E6)', () => {
    const { act, spy, dealt } = setup()
    act('emc').basic!.use()
    const hit = kernel.actionDamage(spy.last(EMC_ID)).hits.BASIC!
    expect(hit).toHaveLength(1)
    expect(hit[0]!.scaling).toBeCloseTo(1.1, 12)
    closeTo(sum(dealt, (d) => d.ability === 'BASIC'), hit[0]!.damage)
  })

  it("Skill: 66% on each enemy, and the Talent's 33% Elation hit priced with the highest Certified Banger on the team", () => {
    for (const enemies of [1, 3]) {
      const { battle, act, spy, dealt } = setup({ enemies })
      battle.elation.grantCertifiedBanger('emc', 10)
      battle.elation.grantCertifiedBanger('sparxie', 70)
      act('emc').skill!.use()
      const request = spy.last(EMC_ID, (r) => r.attacker.characterConditionals?.certifiedBanger === true)
      expect(request.attacker.characterConditionals).toMatchObject({ certifiedBangerStacks: 70 })
      const hits = kernel.actionDamage(request).hits.SKILL!
      expect(hits).toHaveLength(2)
      expect(hits[0]!.scaling).toBeCloseTo(0.66, 12)
      expect(hits[1]!.scaling).toBeCloseTo(0.33, 12)
      // The Talent hit is Fribbels' certifiedBangerStacks hit: 70 prices higher than 10.
      expect(kernel.actionDamage(withOwn(request, { certifiedBangerStacks: 10 })).hits.SKILL![1]!.damage).toBeLessThan(hits[1]!.damage)
      closeTo(sum(dealt, (d) => d.ability === 'SKILL'), enemies * (hits[0]!.damage + hits[1]!.damage))
    }
  })

  it('Elation Skill: 8 x 22% at random and 66% split equals ELATION_SKILL hit 0 ((8 x 22% + 66%) / enemies) on every enemy', () => {
    for (const enemies of [1, 3, 5]) {
      const { battle, spy, dealt, step } = setup({ enemies })
      battle.elation.gainPunchline(30)
      battle.timeline.advance(AHA_ID, 1)
      step()
      const request = spy.last(EMC_ID, (r) => r.attacker.characterConditionals?.punchlineStacks === 30)
      const hit = kernel.actionDamage(request).hits.ELATION_SKILL!
      expect(hit).toHaveLength(1)
      expect(hit[0]!.scaling).toBeCloseTo((8 * 0.22 + 0.66) / enemies, 12)
      closeTo(sum(dealt, (d) => d.attacker === 'emc' && d.ability === 'ELATION_SKILL'), enemies * hit[0]!.damage)
    }
  })
})

describe('the switches are the text numbers', () => {
  it("Ultimate on Sparxie: her CRIT DMG +54% and E2's Elation +12%; her inserted Elation Skill is priced with 20 Punchline", () => {
    const { battle, act, spy } = setup()
    battle.elation.gainPunchline(3)
    battle.party.setEnergy('emc', 160)
    act('emc').ultimate!.use('sparxie')
    const request = spy.last(SPARXIE_ID, (r) => r.attacker.characterConditionals?.punchlineStacks === 20)
    const emcMate = request.teammates.find((t) => t.characterId === EMC_ID)!
    expect(emcMate.characterConditionals).toMatchObject({ ultCdBuff: true, e2UltElation: true })
    expect(emcMate.lightConeConditionals).toMatchObject({ elationBuff: true })
    const live = kernel.actionDamage(request).damage.ELATION_SKILL!
    const off = withTeammate(request, EMC_ID, { ultCdBuff: false, e2UltElation: false }, { elationBuff: false })
    const text = kernel.actionDamage(withBuffs(off, [
      { stat: 'CRIT_DMG', value: 0.54, target: 'self' },
      { stat: 'ELATION', value: 0.12 + 0.24, target: 'self' },
    ])).damage.ELATION_SKILL!
    closeTo(live, text)
  })

  it("E4's 10% Vulnerability and E6's CRIT DMG +100% on her own Elation Skill", () => {
    const { battle, spy, step } = setup()
    battle.elation.gainPunchline(10)
    battle.timeline.advance(AHA_ID, 1)
    step()
    const request = spy.last(EMC_ID, (r) => r.attacker.characterConditionals?.e6CritDmg === true)
    expect(request.attacker.characterConditionals).toMatchObject({ e4Vulnerability: true })
    const live = kernel.actionDamage(request).damage.ELATION_SKILL!
    const text = kernel.actionDamage(withBuffs(withOwn(request, { e4Vulnerability: false, e6CritDmg: false }), [
      { stat: 'VULNERABILITY', value: 0.1, target: 'self' },
      { stat: 'CRIT_DMG', value: 1, target: 'self' },
    ])).damage.ELATION_SKILL!
    closeTo(live, text)
  })

  it("the technique's Elation (Hearty, 30%) reaches a teammate's price", () => {
    const { battle, act, spy } = setup({ technique: true })
    battle.elation.onBattleStart()
    for (const m of battle.members) m.instance.onBattleStart?.({ techniques: true })
    act('sparxie').basic!.use()
    const request = spy.last(SPARXIE_ID)
    expect(request.injectedBuffs).toEqual(expect.arrayContaining([expect.objectContaining({ stat: 'ELATION', value: 0.3 })]))
    const live = kernel.actionDamage(request)
    expect(live.stats.elation).toBeCloseTo(kernel.actionDamage({ ...request, injectedBuffs: [] }).stats.elation! + 0.3, 9)
  })
})
