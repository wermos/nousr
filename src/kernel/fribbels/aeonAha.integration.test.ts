import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import { AHA_ID } from '../../battle/elation'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { createRegistry, type EquipmentRegistry, type LightConeModule, type SetModule } from '../../equipment/equipment'
import { GodsMomentOfJoy } from '../../equipment/godsMomentOfJoy'
import { EQUIPMENT, resolveEquipment } from '../../equipment/index'
import { UponTheFirstEchoOfAha } from '../../equipment/uponTheFirstEchoOfAha'
import { AeonAha } from '../../kits/aeonAha'
import { YaoGuang } from '../../kits/yaoGuang'
import { planTeam, type RunOptions } from '../../run/run'
import { parseScenario } from '../../scenario/load'
import type { AccountScan } from '../../scenario/types'
import { EXTRA_ABILITY, type DamageKernel, type DamageRequest, type DamageResult, type InjectedBuff, type KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Aeon Aha (1511) through the real kernel. What these pin:
 * - Basic ATK: BASIC hit 0 at 50%.
 * - The Emanator's Follow-Up (her Skill): SKILL hit 0 at 50% (Fribbels' `traceFuaElationDmg` off: the kit deals A2's 20% as the
 *   Emanator's own extra Elation hit, priced by Fribbels at the Emanator's stats with the Emanator's Certified Banger).
 * - Ultimate: 200% to all + 5 x 60% at random = Fribbels' ULT hit 0 (200% + 5 x 60% / enemies) on every enemy, at 1 / 3 / 5 enemies.
 * - Elation Skill: ELATION_SKILL hit 0 at 60%; the kit's injected TRUE_DMG -20% cancels the hit's own `trueDmgModifier(0.2)` (the kit
 *   deals the True DMG itself, 20% of the Instant's non-True DMG), and that True DMG is exactly 20% of the Instant's damage.
 * - Teammates' Elation Skills are priced without Fribbels' `elationSkillTrueDmg` approximation (the kit tallies it instead).
 * - Upon the First Echo of "Aha": the DEF ignore reaches the price as an injected 16% DEF ignore would, after the first trigger.
 */

const build: KernelBuild = {
  relicSet1: Sets.DreamlitActor,
  relicSet2: Sets.DreamlitActor,
  ornamentSet: Sets.GodsMomentOfJoy,
  body: Stats.CD,
  feet: Stats.SPD,
  planarSphere: Stats.Quantum_DMG,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.SPD]: 12, [Stats.CR]: 8, [Stats.CD]: 8 },
}
const ygBuild: KernelBuild = {
  relicSet1: Sets.DivinerOfDistantReach,
  relicSet2: Sets.DivinerOfDistantReach,
  ornamentSet: Sets.SprightlyVonwacq,
  body: Stats.CD,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.CD]: 10, [Stats.SPD]: 12, [Stats.HP_P]: 2 },
}
const profile = loadEnemyProfile('generic-moc')
const AHA = '1511'
const YG = '1502'
const LC = '23065'

/** The registry with this kit's modules, whether or not src/equipment/index.ts has registered them yet. */
function registry(): EquipmentRegistry {
  const mine: (LightConeModule | SetModule)[] = []
  if (!EQUIPMENT.lightCones.has(LC)) mine.push(UponTheFirstEchoOfAha)
  if (!EQUIPMENT.setsByName.has(GodsMomentOfJoy.name)) mine.push(GodsMomentOfJoy)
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

const aha = (): MemberSetup => {
  const unit = { characterId: AHA, lightConeId: LC, eidolon: 0, superimposition: 1 }
  return {
    key: 'aha',
    kit: AeonAha,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 106 },
    kernel: { unit, build },
    equipment: resolveEquipment(unit, build, modules),
  }
}
/** Yao Guang with no equipment modules: her light cone's switches stay at Fribbels' defaults in every request compared. */
const yaoGuang = (): MemberSetup => ({
  key: 'yg',
  kit: YaoGuang,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 160 },
  kernel: { unit: { characterId: YG, lightConeId: '23054', eidolon: 0, superimposition: 1 }, build: ygBuild },
})

function setup(enemies = 1) {
  const spy = new Spy(kernel)
  const members = [aha(), yaoGuang()]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: enemies,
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
/**
 * Yao Guang's Great Boon (20% instances after every attack while she holds Certified Banger) is booked to the attacker under the
 * attack's ability; her own total takes it out of the sums.
 */
const boon = (battle: Battle): number => battle.member('yg').instance.quantities!.great_boon_damage!() as number
const without = (request: DamageRequest, drop: (b: InjectedBuff) => boolean): DamageRequest => ({ ...request, injectedBuffs: (request.injectedBuffs ?? []).filter((b) => !drop(b)) })
const withBuffs = (request: DamageRequest, buffs: InjectedBuff[]): DamageRequest => ({ ...request, injectedBuffs: [...(request.injectedBuffs ?? []), ...buffs] })

describe('her actions, priced as Fribbels prices them', () => {
  it('Basic ATK: BASIC hit 0 at 50%', () => {
    const { battle, act, spy, dealt, start } = setup()
    start()
    act('aha').basic!.use()
    const hit = kernel.actionDamage(spy.last(AHA)).hits.BASIC!
    expect(hit).toHaveLength(1)
    expect(hit[0]!.scaling).toBeCloseTo(0.5, 12)
    closeTo(sum(dealt, (d) => d.attacker === 'aha') - boon(battle), hit[0]!.damage)
  })

  it('her Skill: the Follow-Up is SKILL hit 0 at 50% on every enemy; A2 is the Emanator\'s extra Elation hit at 20%', () => {
    for (const enemies of [1, 3]) {
      const { battle, act, spy, dealt, start } = setup(enemies)
      start()
      battle.elation.grantCertifiedBanger('yg', 30)
      const boonBefore = boon(battle)
      act('aha').skill!.use('yg')
      const mine = spy.last(AHA)
      expect(mine.attacker.characterConditionals).toMatchObject({ traceFuaElationDmg: false })
      const skill = kernel.actionDamage(mine).hits.SKILL!
      expect(skill).toHaveLength(1)
      expect(skill[0]!.scaling).toBeCloseTo(0.5, 12)
      closeTo(sum(dealt, (d) => d.attacker === 'aha' && d.ability === 'SKILL') - (boon(battle) - boonBefore), enemies * skill[0]!.damage)
      // A2: Yao Guang's request carries the extra hit (100% Elation DMG with her Certified Banger as its Punchline), dealt at 20%.
      const hers = spy.last(YG, (r) => (r.extraHits?.length ?? 0) > 0)
      expect(hers.extraHits).toEqual([expect.objectContaining({ damageType: 'ELATION', multiple: 1, punchline: battle.elation.certifiedBanger('yg') })])
      const extra = kernel.actionDamage(hers).hits[EXTRA_ABILITY]!
      expect(extra).toHaveLength(1)
      closeTo(sum(dealt, (d) => d.attacker === 'yg' && d.ability === EXTRA_ABILITY), enemies * 0.2 * extra[0]!.damage)
    }
  })

  it('Ultimate: 200% to all + 5 x 60% at random = ULT hit 0 (200% + 5 x 60% / enemies) on every enemy', () => {
    for (const enemies of [1, 3, 5]) {
      const { battle, act, spy, dealt, start } = setup(enemies)
      start()
      for (let i = 0; i < 8; i++) act('aha').basic!.use()
      expect(battle.member('aha').instance.quantities!.ult_ready!()).toBe(true)
      const boonBefore = boon(battle)
      const from = dealt.length
      act('aha').ultimate!.use()
      const hit = kernel.actionDamage(spy.last(AHA)).hits.ULT!
      expect(hit).toHaveLength(1)
      expect(hit[0]!.scaling).toBeCloseTo(2 + (5 * 0.6) / enemies, 12)
      closeTo(sum(dealt.slice(from), (d) => d.attacker === 'aha' && d.ability === 'ULT') - (boon(battle) - boonBefore), enemies * hit[0]!.damage)
    }
  })

  it('Elation Skill: ELATION_SKILL hit 0 at 60% with her True DMG modifier cancelled; the True DMG is 20% of the Instant', () => {
    for (const enemies of [1, 3]) {
      const { battle, spy, dealt, step, start } = setup(enemies)
      start()
      battle.elation.gainPunchline(30)
      let ended = false
      battle.timeline.bus.on('ahaInstantEnded', () => {
        ended = true
      })
      battle.timeline.advance(AHA_ID, 1)
      let from = dealt.length
      for (let i = 0; i < 5 && !ended; i++) {
        from = dealt.length
        step()
      }
      expect(ended).toBe(true)
      const request = spy.last(AHA, (r) => r.attacker.characterConditionals?.punchlineStacks !== undefined)
      expect(request.injectedBuffs).toContainEqual(expect.objectContaining({ stat: 'TRUE_DMG', value: -0.2, abilityKind: 'ELATION_SKILL' }))
      const hit = kernel.actionDamage(request).hits.ELATION_SKILL!
      expect(hit).toHaveLength(1)
      expect(hit[0]!.scaling).toBeCloseTo(0.6, 12)
      // Fribbels' own hit is 1.2 times that: its 20% True DMG approximation, which the injection takes out.
      closeTo(kernel.actionDamage(without(request, (b) => b.stat === 'TRUE_DMG')).hits.ELATION_SKILL![0]!.damage, 1.2 * hit[0]!.damage)
      const instant = dealt.slice(from)
      // Her 60% on each enemy (the Great Boon riding on it is booked here too, at 20% / enemies).
      closeTo(sum(instant, (d) => d.attacker === 'aha' && d.ability === 'ELATION_SKILL' && Math.abs(d.scaling - 0.6) < 1e-9), enemies * hit[0]!.damage)
      const trueAt = instant.findIndex((d) => d.ability === 'ELATION_SKILL_TRUE_DMG')
      expect(trueAt).toBeGreaterThan(0)
      const before = sum(instant.slice(0, trueAt), () => true)
      expect(before).toBeGreaterThan(enemies * hit[0]!.damage) // Yao Guang's Elation Skill is in it
      closeTo(sum(instant, (d) => d.ability === 'ELATION_SKILL_TRUE_DMG'), 0.2 * before)
    }
  })

  it("teammates' Elation Skills are priced without Fribbels' True DMG approximation (the switch is on by default)", () => {
    const { battle, spy, step, start } = setup()
    start()
    battle.elation.gainPunchline(30)
    battle.timeline.advance(AHA_ID, 1)
    step()
    const request = spy.last(YG, (r) => r.teammates.some((t) => t.characterId === AHA))
    const told = request.teammates.find((t) => t.characterId === AHA)!
    expect(told.characterConditionals).toMatchObject({ elationSkillTrueDmg: false })
    const on = { ...request, teammates: request.teammates.map((t) => (t === told ? { ...t, characterConditionals: { ...t.characterConditionals, elationSkillTrueDmg: true } } : t)) }
    expect(kernel.actionDamage(on).hits.ELATION_SKILL![0]!.damage).toBeGreaterThan(kernel.actionDamage(request).hits.ELATION_SKILL![0]!.damage * 1.05)
  })
})

describe('Upon the First Echo of "Aha" reaches the price', () => {
  it('after her first Skill on an ally, every hit ignores 16% DEF (as an injected DEF ignore does); before, none', () => {
    const { act, spy, start } = setup()
    start()
    act('aha').basic!.use()
    const before = spy.last(AHA)
    expect(before.attacker.lightConeConditionals).toEqual({ teamDefPen: false })
    act('aha').skill!.use('yg')
    act('aha').basic!.use()
    const after = spy.last(AHA)
    expect(after.attacker.lightConeConditionals).toEqual({ teamDefPen: true })
    const reference = kernel.actionDamage(withBuffs(before, [{ stat: 'DEF_PEN', value: 0.16, target: 'self' }])).hits.BASIC![0]!.damage
    closeTo(kernel.actionDamage({ ...before, attacker: { ...before.attacker, lightConeConditionals: { teamDefPen: true } } }).hits.BASIC![0]!.damage, reference)
    act('yg').basic!.use()
    const told = spy.last(YG).teammates.find((t) => t.characterId === AHA)!
    expect(told.lightConeConditionals).toEqual({ teamDefPen: true })
  })
})

describe("Aha Instant Incoming through the run: Aha's base SPD from Aeon Aha's build in the account export (READING AA-GP)", () => {
  type Cone = { id: string, superimposition: number }
  /** A Yao Guang team; the account owns Aeon Aha (wearing `cone`) unless `fieldAha`, which puts her in the team instead. */
  function plan(cone: Cone | undefined, fieldAha = false) {
    const account: AccountScan = {
      source: 'reliquary_archiver',
      version: 4,
      characters: [{ id: AHA }, { id: YG }],
      light_cones: cone === undefined ? [] : [{ ...cone, location: AHA }],
      relics: [],
    }
    const member = (key: string, character: string, lc: Cone) => ({ key, character, eidolon: 0, light_cone: lc, relics: 'standard' as const })
    const scenario = parseScenario({
      format: 'nousr-scenario',
      version: 1,
      game_version: '4.7',
      battle: { mode: 'moc', cycles: 1 },
      enemies: { profile: 'generic-moc', counts: [1], weaknesses: 'all' },
      account,
      teams: [{
        id: 't',
        members: [member('yg', YG, { id: '23054', superimposition: 1 }), ...(fieldAha ? [member('aha', AHA, cone!)] : [])],
        policy: [{ unit: 'yg', use: 'basic' }, ...(fieldAha ? [{ unit: 'aha', use: 'basic' }] : [])],
      }],
    })
    const options: RunOptions = { kernel, equipment: modules, standardBuild: ({ member: m }) => (m.character === AHA ? build : ygBuild) }
    const setup = planTeam(scenario, 't', 1, options).setup
    return { setup, passive: setup.globalPassives!.find((p) => p.character === AHA)!, battle: new Battle(setup) }
  }

  it('owned, not in the team, wearing Upon the First Echo of "Aha" S1: 94 + 12 = 106 (S5: 114)', () => {
    const s1 = plan({ id: LC, superimposition: 1 })
    expect(s1.passive.why).toBe('owned')
    expect(s1.passive.owner).toEqual({ baseSpd: 106, lightCone: { id: LC, name: 'Upon the First Echo of "Aha"', superimposition: 1 } })
    expect(s1.battle.elation.ahaBaseSpd()).toBe(106)
    expect(plan({ id: LC, superimposition: 5 }).battle.elation.ahaBaseSpd()).toBe(114)
  })

  it('owned, not in the team, no light cone in the export: 94; a light cone with no base SPD (21064): 94', () => {
    const none = plan(undefined)
    expect(none.passive.owner).toBeUndefined()
    expect(none.battle.elation.ahaBaseSpd()).toBe(94)
    const plainCone = plan({ id: '21064', superimposition: 1 })
    expect(plainCone.passive.owner?.baseSpd).toBe(94)
    expect(plainCone.battle.elation.ahaBaseSpd()).toBe(94)
  })

  it('fielded: unchanged, her member\'s own base SPD (106 with 23065 S1); no owner build is read', () => {
    const fielded = plan({ id: LC, superimposition: 1 }, true)
    expect(fielded.passive.why).toBe('team')
    expect(fielded.passive.owner).toBeUndefined()
    expect(fielded.setup.members.find((m) => m.key === 'aha')!.stats.baseSpd).toBe(106)
    expect(fielded.battle.elation.ahaBaseSpd()).toBe(106)
  })
})

describe('a whole battle', () => {
  it('Aeon Aha and Yao Guang for 3 cycles: runs, deals True DMG, and warns about nothing it could not price', () => {
    const spy = new Spy(kernel)
    const battle = new Battle({
      members: [aha(), yaoGuang()],
      policy: [
        { unit: 'aha', use: 'ultimate', when: [] },
        { unit: 'yg', use: 'ultimate', when: [] },
        { unit: 'aha', use: 'skill', target: 'yg', when: [{ what: 'aha.has_emanator', is: false }] },
        { unit: 'aha', use: 'skill', target: 'yg', when: [{ what: 'team.skill_points', min: 3 }] },
        { unit: 'aha', use: 'basic', when: [] },
        { unit: 'yg', use: 'skill', when: [{ what: 'yg.zone_active', is: false }] },
        { unit: 'yg', use: 'basic', when: [] },
      ],
      profile,
      enemyCount: 3,
      weaknesses: 'all',
      cycles: 3,
      start: { energy: 0.5, skillPoints: 3, techniques: true },
      kernel: spy,
    })
    const result = battle.run()
    const q = battle.member('aha').instance.quantities!
    expect(result.totalDamage).toBeGreaterThan(0)
    expect(q.true_dmg_dealt!()).toBeGreaterThan(0)
    // Only her own note on the teammates' Innate Traces (Faces of Elation), nothing unpriced.
    expect(result.warnings.filter((w) => w.code === 'elation-not-modelled')).toEqual([expect.objectContaining({ member: 'aha', message: expect.stringMatching(/^Faces of Elation/) })])
    const kinds = result.actions.filter((a) => a.actor === 'aha').map((a) => a.kind)
    expect(kinds).toContain('elationSkill')
    expect(kinds).toContain('ultimate')
  })
})
