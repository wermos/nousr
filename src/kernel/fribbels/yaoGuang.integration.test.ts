import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import { AHA_ID } from '../../battle/elation'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { DivinerOfDistantReach } from '../../equipment/divinerOfDistantReach'
import { createRegistry, type EquipmentRegistry, type LightConeModule, type SetModule } from '../../equipment/equipment'
import { EQUIPMENT, resolveEquipment } from '../../equipment/index'
import { greatFortuneId, WhenSheDecidedToSee } from '../../equipment/whenSheDecidedToSee'
import { Sparxie } from '../../kits/sparxie'
import { WOES_WHISPER, YaoGuang } from '../../kits/yaoGuang'
import type { DamageKernel, DamageRequest, DamageResult, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Yao Guang (1502) through the real kernel. What these pin:
 * - Each action's price is Fribbels' own number for the request the battle sends: Basic ATK (BASIC hit 0 at 90%, the adjacent 30% at
 *   the same price per 100%), the Elation Skill (ELATION_SKILL hit 0 = 100% + 5 x 20% / enemies), on 1 and 3 enemies.
 * - The Great Boon is exactly the hit Fribbels appends: on her own Basic ATK (BASIC hit 1, 20%, her Certified Banger), on Sparxie's Basic
 *   ATK (the last BASIC hit of Sparxie's request, with Yao Guang's Elation as the floor), and doubled after Sparxie's livestream
 *   (Fribbels' own double proc, `consumesSkillPoints`, gives the same number).
 * - Her Elation: the kernel reports 1.2 times the pre-Zone value with the Zone (so the kit's / 1.2 is right), and an ally's Elation rises
 *   by 20% of the value the kit passes.
 * - The Ultimate's extra Aha turn prices her Elation Skill with 40 Punchline (E1) whatever the pool.
 * - Woe's Whisper is the text's 16% Vulnerability.
 * - When She Decided to See (Great Fortune: team CRIT Rate +10% / CRIT DMG +30%, her ERR +12%) and Diviner of Distant Reach (all
 *   allies' Elation +10% after her first Elation Skill) reach the price.
 */

const build: KernelBuild = {
  relicSet1: Sets.DivinerOfDistantReach,
  relicSet2: Sets.DivinerOfDistantReach,
  ornamentSet: Sets.SprightlyVonwacq,
  body: Stats.CR,
  feet: Stats.SPD,
  planarSphere: Stats.Physical_DMG,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.SPD]: 12, [Stats.CR]: 8, [Stats.CD]: 8, [Stats.ATK_P]: 2 },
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
const YG_ID = '1502'
const SPARXIE_ID = '1501'
const LC = '23054'

/** The registry with this kit's modules, whether or not src/equipment/index.ts has registered them yet. */
function registry(): EquipmentRegistry {
  const mine: (LightConeModule | SetModule)[] = []
  if (!EQUIPMENT.lightCones.has(LC)) mine.push(WhenSheDecidedToSee)
  if (!EQUIPMENT.setsByName.has(DivinerOfDistantReach.name)) mine.push(DivinerOfDistantReach)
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
  last(id: string, match: (r: DamageRequest) => boolean = () => true): DamageRequest {
    const found = [...this.calls].reverse().find((r) => r.attacker.characterId === id && match(r))
    if (!found) throw new Error('no matching request')
    return found
  }
}

const yaoGuang = (eidolon = 1): MemberSetup => {
  const unit = { characterId: YG_ID, lightConeId: LC, eidolon, superimposition: 1 }
  return {
    key: 'yg',
    kit: YaoGuang,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 160 },
    kernel: { unit, build },
    equipment: resolveEquipment(unit, build, modules),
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

function setup(options: { eidolon?: number, enemies?: number, withSparxie?: boolean } = {}) {
  const spy = new Spy(kernel)
  const members = [yaoGuang(options.eidolon ?? 1), ...(options.withSparxie ? [sparxie()] : [])]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: 2,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: spy,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const act = (key: string) => battle.member(key).instance.actions
  const step = () => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
  const start = () => {
    battle.elation.onBattleStart()
    for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false })
    battle.timeline.bus.emit('battleStart', { at: 0 })
  }
  return { battle, spy, dealt, act, step, start }
}

const closeTo = (actual: number, expected: number) => expect(actual / expected).toBeCloseTo(1, 9)
const sum = (dealt: EngineEvents['damageDealt'][], filter: (d: EngineEvents['damageDealt']) => boolean) =>
  dealt.filter(filter).reduce((t, d) => t + d.damage, 0)
const withBuffs = (request: DamageRequest, buffs: InjectedBuff[]): DamageRequest => ({ ...request, injectedBuffs: [...(request.injectedBuffs ?? []), ...buffs] })
const withOwn = (request: DamageRequest, c: Record<string, number | boolean>): DamageRequest => ({
  ...request,
  attacker: { ...request.attacker, characterConditionals: { ...request.attacker.characterConditionals, ...c } },
})
const withTeammate = (request: DamageRequest, id: string, c: Record<string, number | boolean>): DamageRequest => ({
  ...request,
  teammates: request.teammates.map((t) => (t.characterId === id ? { ...t, characterConditionals: { ...t.characterConditionals, ...c } } : t)),
})

describe('her actions, priced as Fribbels prices them', () => {
  it('Basic ATK: BASIC hit 0 at 90%; the adjacent 30% at the same price per 100%', () => {
    for (const enemies of [1, 3]) {
      const { battle, act, spy, dealt } = setup({ enemies })
      act('yg').basic!.use()
      const expected = kernel.actionDamage(spy.last(YG_ID))
      expect(expected.hits.BASIC).toHaveLength(1)
      const hit = expected.hits.BASIC![0]!
      expect(hit.scaling).toBeCloseTo(0.9, 12)
      closeTo(sum(dealt, (d) => d.enemy === battle.primary), hit.damage)
      for (const neighbour of battle.adjacentEnemies(battle.primary)) closeTo(sum(dealt, (d) => d.enemy === neighbour), (hit.damage / 0.9) * 0.3)
    }
  })

  it('Elation Skill: 100% to all and 5 x 20% at random equals ELATION_SKILL hit 0 (100% + 5 x 20% / enemies) on every enemy', () => {
    for (const enemies of [1, 3, 5]) {
      const { battle, spy, dealt, step } = setup({ enemies })
      battle.elation.gainPunchline(30)
      battle.timeline.advance(AHA_ID, 1)
      step()
      // (Without Certified Banger: the state the Instant gives her comes at its end, after her skill.)
      const request = spy.last(YG_ID, (r) => r.attacker.characterConditionals?.punchlineStacks === 30 && r.attacker.characterConditionals?.certifiedBanger === false)
      const expected = kernel.actionDamage(request)
      expect(expected.hits.ELATION_SKILL).toHaveLength(1)
      expect(expected.hits.ELATION_SKILL![0]!.scaling).toBeCloseTo(1 + (5 * 0.2) / enemies, 12)
      closeTo(sum(dealt, (d) => d.ability === 'ELATION_SKILL'), enemies * expected.hits.ELATION_SKILL![0]!.damage)
    }
  })

  it("the Ultimate's Aha extra turn: her Elation Skill takes 40 Punchline (E1), whatever the pool", () => {
    const { battle, act, spy, dealt, step } = setup()
    battle.elation.gainPunchline(3)
    battle.party.setEnergy('yg', 180)
    act('yg').ultimate!.use()
    step()
    const request = spy.last(YG_ID, (r) => r.attacker.characterConditionals?.yaoguangAhaInstant === true)
    expect(request.attacker.characterConditionals).toMatchObject({ punchlineStacks: 40, ultResPenBuff: true })
    const live = kernel.actionDamage(request).hits.ELATION_SKILL![0]!.damage
    // Fribbels overrides the Punchline with 40 while the switch is on, so the request's own number does not matter.
    closeTo(kernel.actionDamage(withOwn(request, { punchlineStacks: 0 })).hits.ELATION_SKILL![0]!.damage, live)
    // And 40 is what the extra turn is worth without the switch.
    closeTo(kernel.actionDamage(withOwn(request, { yaoguangAhaInstant: false, punchlineStacks: 40 })).hits.ELATION_SKILL![0]!.damage, live)
    closeTo(sum(dealt, (d) => d.ability === 'ELATION_SKILL' && d.scaling > 1.5), live)
  })

  it("Woe's Whisper: the second Elation Skill is priced with the text's 16% Vulnerability", () => {
    const { battle, spy, step } = setup()
    battle.elation.gainPunchline(10)
    battle.timeline.advance(AHA_ID, 1)
    step()
    expect(battle.timeline.modifiers.has(battle.primary, WOES_WHISPER)).toBe(true)
    const request = spy.last(YG_ID, (r) => r.attacker.characterConditionals?.woesWhisperVulnerability === true)
    const off = withOwn(request, { woesWhisperVulnerability: false })
    const text = kernel.actionDamage(withBuffs(off, [{ stat: 'VULNERABILITY', value: 0.16, target: 'self' }]))
    closeTo(kernel.actionDamage(request).hits.ELATION_SKILL![0]!.damage, text.hits.ELATION_SKILL![0]!.damage)
  })
})

describe('Great Boon', () => {
  it('on her own Basic ATK: BASIC hit 1 at 20%, priced with her Certified Banger', () => {
    const { battle, act, spy, dealt } = setup()
    battle.elation.grantCertifiedBanger('yg', 35)
    act('yg').basic!.use()
    const request = spy.last(YG_ID, (r) => r.attacker.characterConditionals?.certifiedBanger === true)
    expect(request.attacker.characterConditionals).toMatchObject({ certifiedBangerStacks: 35 })
    const expected = kernel.actionDamage(request)
    expect(expected.hits.BASIC).toHaveLength(2)
    expect(expected.hits.BASIC![1]!.scaling).toBeCloseTo(0.2, 12)
    closeTo(sum(dealt, (d) => d.scaling < 0.5), expected.hits.BASIC![1]!.damage)
    closeTo(sum(dealt, () => true), expected.damage.BASIC!)
  })

  it("on Sparxie's Basic ATK: the hit Fribbels appends to her BASIC, with Yao Guang's Certified Banger and Elation", () => {
    const { battle, act, spy, dealt, start } = setup({ withSparxie: true })
    start()
    battle.elation.grantCertifiedBanger('yg', 50)
    act('sparxie').basic!.use()
    const request = spy.last(SPARXIE_ID, (r) => r.teammates.some((t) => t.characterId === YG_ID && t.characterConditionals?.certifiedBanger === true))
    const told = request.teammates.find((t) => t.characterId === YG_ID)!.characterConditionals!
    expect(told).toMatchObject({ teammateCertifiedBangerStacks: 50 + 20, consumesSkillPoints: false })
    expect(Number(told.teammateElationValue)).toBeGreaterThan(0.3)
    const hits = kernel.actionDamage(request).hits.BASIC!
    expect(hits).toHaveLength(2)
    expect(hits[1]!.scaling).toBeCloseTo(0.2, 12)
    closeTo(sum(dealt, (d) => d.attacker === 'sparxie' && d.scaling < 0.5), hits[1]!.damage)
  })

  it("after Sparxie's livestream (Skill Points consumed): 2 instances, Fribbels' own double proc", () => {
    const { battle, act, spy, dealt, start } = setup({ withSparxie: true })
    start()
    battle.elation.grantCertifiedBanger('yg', 50)
    act('sparxie').skill!.use()
    act('sparxie').engagement!.use()
    act('sparxie').basic!.use()
    const request = spy.last(SPARXIE_ID, (r) => r.attacker.characterConditionals?.enhancedBasic === true &&
      r.teammates.some((t) => t.characterId === YG_ID && t.characterConditionals?.certifiedBanger === true))
    const double = kernel.actionDamage(withTeammate(request, YG_ID, { consumesSkillPoints: true })).hits.BASIC!.at(-1)!
    expect(double.scaling).toBeCloseTo(0.4, 12)
    closeTo(sum(dealt, (d) => d.attacker === 'sparxie' && d.ability === 'BASIC' && d.scaling < 0.5), double.damage)
  })
})

describe('her Elation and the Zone', () => {
  it('the kernel reports 1.2 times her pre-Zone Elation with the Zone, and an ally gains 20% of what the kit passes', () => {
    const { battle, act, spy, start } = setup({ withSparxie: true })
    start()
    const off = battle.combatStats('yg').elation!
    act('yg').skill!.use()
    const on = battle.combatStats('yg').elation!
    expect(off).toBeGreaterThan(0.5) // Amaze-In Grace at 160 base SPD and more
    closeTo(on, 1.2 * off)
    act('sparxie').basic!.use()
    const request = spy.last(SPARXIE_ID)
    const told = request.teammates.find((t) => t.characterId === YG_ID)!.characterConditionals!
    expect(told.skillZoneActive).toBe(true)
    closeTo(Number(told.teammateElationValue), off)
    const sparxieOn = kernel.actionDamage(request).stats.elation!
    const sparxieOff = kernel.actionDamage(withTeammate(request, YG_ID, { skillZoneActive: false })).stats.elation!
    closeTo(sparxieOn - sparxieOff, 0.2 * off)
  })
})

describe('her equipment reaches the price', () => {
  it('When She Decided to See: Great Fortune from battle start: team CRIT Rate +10%, CRIT DMG +30%, her ERR +12% (party too)', () => {
    const { battle, act, spy, start } = setup({ withSparxie: true })
    const errBefore = battle.party.get('yg').energyRegen
    start()
    expect(battle.timeline.modifiers.has('yg', greatFortuneId('yg'))).toBe(true)
    closeTo(battle.party.get('yg').energyRegen - errBefore, 0.12)
    expect(battle.party.get('yg').energy).toBe(15)
    act('sparxie').basic!.use()
    const request = spy.last(SPARXIE_ID)
    const yg = request.teammates.find((t) => t.characterId === YG_ID)!
    expect(yg.lightConeConditionals).toEqual({ greatFortune: true })
    const off = { ...request, teammates: request.teammates.map((t) => (t === yg ? { ...t, lightConeConditionals: { greatFortune: false } } : t)) }
    const a = kernel.actionDamage(request).stats
    const b = kernel.actionDamage(off).stats
    expect(a.CR - b.CR).toBeCloseTo(0.1, 9)
    expect(a.CD - b.CD).toBeCloseTo(0.3, 9)
  })

  it('Diviner of Distant Reach: off until her first Elation Skill, then all allies\' Elation +10%', () => {
    const { battle, act, spy, step, start } = setup({ withSparxie: true })
    start()
    act('yg').basic!.use()
    expect(spy.last(YG_ID).setConditionals).toMatchObject({ [DivinerOfDistantReach.name]: false })
    battle.timeline.advance(AHA_ID, 1)
    step()
    act('yg').basic!.use()
    const mine = spy.last(YG_ID)
    expect(mine.setConditionals).toMatchObject({ [DivinerOfDistantReach.name]: true })
    act('sparxie').basic!.use()
    const request = spy.last(SPARXIE_ID)
    const yg = request.teammates.find((t) => t.characterId === YG_ID)!
    expect(yg.teamRelicSet).toBe(DivinerOfDistantReach.name)
    const { teamRelicSet: _, ...without } = yg
    const off = { ...request, teammates: request.teammates.map((t) => (t === yg ? without : t)) }
    closeTo(kernel.actionDamage(request).stats.elation! - kernel.actionDamage(off).stats.elation!, 0.1)
  })
})

describe('a whole battle', () => {
  it('Yao Guang and Sparxie for 3 cycles: runs, prices Great Boons, and warns about nothing it could not price', () => {
    const spy = new Spy(kernel)
    const battle = new Battle({
      members: [yaoGuang(1), sparxie()],
      policy: [
        { unit: 'yg', use: 'ultimate', when: [] },
        { unit: 'sparxie', use: 'ultimate', when: [] },
        { unit: 'yg', use: 'skill', when: [{ what: 'yg.zone_active', is: false }] },
        { unit: 'yg', use: 'basic', when: [] },
        { unit: 'sparxie', use: 'basic', when: [] },
      ],
      profile,
      enemyCount: 3,
      weaknesses: 'all',
      cycles: 3,
      start: { energy: 0.5, skillPoints: 3, techniques: true },
      kernel: spy,
    })
    const result = battle.run()
    const boon = battle.member('yg').instance.quantities!.great_boon_damage!() as number
    expect(result.totalDamage).toBeGreaterThan(0)
    expect(boon).toBeGreaterThan(0)
    expect(result.warnings.filter((w) => w.code === 'elation-not-modelled')).toEqual([])
    const kinds = result.actions.filter((a) => a.actor === 'yg').map((a) => a.kind)
    expect(kinds).toContain('elationSkill')
    expect(kinds).toContain('ultimate')
  })
})
