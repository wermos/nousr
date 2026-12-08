import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { createRegistry, type EquipmentRegistry, type LightConeModule, type SetModule } from '../../equipment/equipment'
import { EverGloriousMagicalGirl } from '../../equipment/everGloriousMagicalGirl'
import { EQUIPMENT, resolveEquipment } from '../../equipment/index'
import { PunklordeStageZero } from '../../equipment/punklordeStageZero'
import { WelcomeToTheCosmicCity } from '../../equipment/welcomeToTheCosmicCity'
import type { Kit } from '../../kits/kit'
import { mmrDamageFactor, SilverWolfLv999, silverWolfLv999Scalings } from '../../kits/silverWolfLv999'
import { YaoGuang } from '../../kits/yaoGuang'
import type { DamageKernel, DamageRequest, DamageResult, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Silver Wolf LV.999 (1506) through the real kernel. What these pin:
 * - Every action's price is Fribbels' own number for the request the battle sends: Basic ATK (BASIC 0, and the Talent's Elation hit
 *   BASIC 1 with Certified Banger), Skill (SKILL 0 and 1, on 1 and 3 enemies), the Enhanced Basic ATK (BASIC 0 as one Elation hit of
 *   (240% + 100%) / enemies x the Hidden MMR factor, which the kit deals as 100 bounces and a Final Hit), Honkai-DMG Demo
 *   (ELATION_SKILL 0, 6 x 90% / enemies) and the Top Loot Box (UNIQUE 0, 90% / enemies).
 * - Hidden MMR: +0.4% CRIT Rate per point to 100%, then +0.8% CRIT DMG (Fribbels' own conversion of `hiddenMmr`).
 * - False Ending Speedrun (`spdToElation`): Elation +50% at 160 SPD, +2% per SPD above.
 * - Welcome to the Cosmic City: Elation DMG ignores 20% DEF (`elationDefPen`), only on Elation DMG.
 * Her build: Welcome to the Cosmic City S1, Ever-Glorious Magical Girl 4 pieces, Punklorde Stage Zero.
 */

const build: KernelBuild = {
  relicSet1: Sets.EverGloriousMagicalGirl,
  relicSet2: Sets.EverGloriousMagicalGirl,
  ornamentSet: Sets.PunklordeStageZero,
  body: Stats.CR,
  feet: Stats.SPD,
  planarSphere: Stats.Imaginary_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.SPD]: 12, [Stats.CR]: 8, [Stats.CD]: 10, [Stats.ATK_P]: 4 },
}
const profile = loadEnemyProfile('generic-moc')
const SW_ID = '1506'
const COSMIC = '23057'

/** The registry with this kit's modules, whether or not src/equipment/index.ts has registered them yet. */
function registry(): EquipmentRegistry {
  const mine: (LightConeModule | SetModule)[] = []
  if (!EQUIPMENT.lightCones.has(COSMIC)) mine.push(WelcomeToTheCosmicCity)
  if (!EQUIPMENT.setsByName.has(Sets.EverGloriousMagicalGirl)) mine.push(EverGloriousMagicalGirl)
  if (!EQUIPMENT.setsByName.has(Sets.PunklordeStageZero)) mine.push(PunklordeStageZero)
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
  /** Her requests from call `from` on that match. */
  mine(from: number, match: (r: DamageRequest) => boolean = () => true): DamageRequest[] {
    return this.calls.slice(from).filter((r) => r.attacker.characterId === SW_ID && match(r))
  }
}

/** A teammate that only spends Skill Points (a Harmony character with no kernel price needed). */
const spender: Kit = {
  characterId: '1306',
  path: 'Harmony',
  element: 'Quantum',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: { skill: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'skill', 'skill', () => battle.spendSkillPoints(1)) } },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const sw = (eidolon: number): MemberSetup => {
  const unit = { characterId: SW_ID, lightConeId: COSMIC, eidolon, superimposition: 1 }
  return {
    key: 'sw',
    kit: SilverWolfLv999,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit, build },
    equipment: resolveEquipment(unit, build, modules),
  }
}

function setup(eidolon = 0, options: { enemies?: number, skillPoints?: number } = {}) {
  const spy = new Spy(kernel)
  const members: MemberSetup[] = [
    sw(eidolon),
    {
      key: 'sparkle',
      kit: spender,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1_000_000, def: 1000, baseSpd: 90 },
      kernel: { unit: { characterId: '1306', lightConeId: '23016', eidolon: 0, superimposition: 1 }, build },
    },
  ]
  const battle = new Battle({
    members,
    policy: [{ unit: 'sw', use: 'basic', when: [] }],
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: 2,
    start: { energy: 0, skillPoints: options.skillPoints ?? 5, techniques: false },
    kernel: spy,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const act = battle.member('sw').instance.actions
  const step = () => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
  /** Hidden MMR through Punchline gained and taken away again. */
  const give = (n: number) => {
    battle.elation.gainPunchline(n, 'test')
    battle.elation.losePunchline(n, 'test')
  }
  return { battle, spy, dealt, act, step, give }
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
  it('Basic ATK: BASIC hit 0 at 100% ATK; with Certified Banger the Talent adds BASIC hit 1 at 40% Elation', () => {
    for (const cb of [false, true]) {
      const { battle, act, spy, dealt } = setup(0)
      if (cb) battle.elation.onBattleStart()
      const from = spy.calls.length
      act.basic!.use()
      const request = spy.mine(from)[0]!
      expect(request.attacker.characterConditionals).toMatchObject({ godmodePlayer: false, certifiedBanger: cb })
      const expected = kernel.actionDamage(request)
      expect(expected.hits.BASIC).toHaveLength(cb ? 2 : 1)
      expect(expected.hits.BASIC![0]!.scaling).toBeCloseTo(1, 12)
      if (cb) expect(expected.hits.BASIC![1]!.scaling).toBeCloseTo(0.4, 12)
      closeTo(sum(dealt, 'BASIC'), expected.damage.BASIC!)
    }
  })

  it('Skill on 1 and 3 enemies: SKILL hit 0 at 160% and the Talent hit 1 at 40% to every enemy', () => {
    for (const enemies of [1, 3]) {
      const { battle, act, spy, dealt } = setup(0, { enemies })
      battle.elation.onBattleStart()
      const from = spy.calls.length
      act.skill!.use()
      const request = spy.mine(from)[0]!
      const expected = kernel.actionDamage(request)
      expect(expected.hits.SKILL![0]!.scaling).toBeCloseTo(1.6, 12)
      expect(expected.hits.SKILL![1]!.scaling).toBeCloseTo(0.4, 12)
      for (const enemy of battle.enemies.ids) closeTo(sum(dealt, 'SKILL', enemy), expected.damage.SKILL!)
    }
  })

  it('Enhanced Basic ATK on 1, 3 and 5 enemies: BASIC hit 0 is (2.4 + 1.0) / n x the Hidden MMR factor; every enemy gets its share of it, in segments', () => {
    for (const enemies of [1, 3, 5]) {
      const { battle, act, spy, dealt, give } = setup(0, { enemies })
      battle.elation.onBattleStart()
      give(159)
      act.ultimate!.use() // Hidden MMR 1 + 159 - 60 (cost) + Secret Level Maxed 20 + the light cone's 20 = 140: factor 1.3
      expect(battle.member('sw').instance.quantities!.hidden_mmr!()).toBe(140)
      const before = dealt.length
      act.basic!.use()
      // The battle caches by request: the Enhanced Basic ATK's may have been asked already (Punklorde reads her stats after the
      // Ultimate), so look for it among all calls.
      const request = spy.mine(0, (r) => r.attacker.characterConditionals?.godmodePlayer === true && r.attacker.characterConditionals?.hiddenMmr === 140)[0]!
      expect(request.attacker.characterConditionals).toMatchObject({ certifiedBanger: true, certifiedBangerStacks: 20 })
      const expected = kernel.actionDamage(request)
      expect(expected.hits.BASIC![0]!.scaling).toBeCloseTo((3.4 / enemies) * mmrDamageFactor(140), 12)
      expect(expected.hits.BASIC![1]!.scaling).toBeCloseTo(0.4, 12)
      const mine = dealt.slice(before)
      // The use is 3 bounce segments (34 / 34 / 32, each followed by a box whose Funky Munch Bean moves Hidden MMR, so the later ones
      // are priced afresh), then the Final Hit (no Talent hit by default: kit option `enhanced_basic_talent_hit`). Per enemy: the
      // multiples add up to Fribbels' hit 0, and the first segment (34 of the 100 bounces of 2.4 x 1.3, spread over n) is priced at
      // this request's BASIC hit 0.
      const hit0 = expected.hits.BASIC![0]!
      const hit0Scaling = hit0.scaling!
      for (const enemy of battle.enemies.ids) {
        const events = mine.filter((d) => d.ability === 'BASIC' && d.enemy === enemy)
        expect(events.length).toBe(4)
        closeTo(events.reduce((s, d) => s + d.scaling, 0), hit0Scaling)
        closeTo(events[0]!.damage, (hit0.damage / hit0Scaling) * ((2.4 * 1.3 * 0.34) / enemies))
      }
    }
  })

  it('Top Loot Box (the Zone, 1st Skill Point: certain): UNIQUE hit 0 at 90% / n with her Certified Banger, to every enemy', () => {
    for (const enemies of [1, 3]) {
      const { battle, act, spy, dealt, give } = setup(0, { enemies })
      battle.elation.onBattleStart()
      give(119)
      act.ultimate!.use() // Hidden MMR 1 + 119 - 60 + 20 + 20 = 100
      const before = dealt.length
      const from = spy.calls.length
      battle.member('sparkle').instance.actions.skill!.use()
      const request = spy.mine(from)[0]!
      // The box's Funky Munch Bean comes before its damage (Item3_AfterBox: +3 Punchline before the damage task; review-sw999-1506-2026-12-08
      // item 2): the battle's first roll is uniform, so the box is priced at 100 + 3 x 1/3 = 101 Hidden MMR (not 100).
      expect(request.attacker.characterConditionals).toMatchObject({ certifiedBangerStacks: 20, godmodePlayer: true })
      expect(request.attacker.characterConditionals!.hiddenMmr).toBeCloseTo(101, 9)
      const expected = kernel.actionDamage(request)
      expect(expected.hits.UNIQUE![0]!.scaling).toBeCloseTo(0.9 / enemies, 12)
      const mine = dealt.slice(before)
      for (const enemy of battle.enemies.ids) closeTo(sum(mine, 'UNIQUE', enemy), expected.damage.UNIQUE!)
    }
  })

  it('Honkai-DMG Demo on 1 and 3 enemies: ELATION_SKILL hit 0 at 6 x 90% / n with the Punchline taken into account', () => {
    for (const enemies of [1, 3]) {
      const { battle, act, spy, dealt, step, give } = setup(0, { enemies })
      give(60)
      act.ultimate!.use()
      battle.elation.gainPunchline(1, 'test')
      battle.elation.grantAhaExtraTurn({ fixedPunchline: 30, source: 'test' })
      const from = spy.calls.length
      step()
      const request = spy.mine(from, (r) => r.attacker.characterConditionals?.punchlineStacks === 30)[0]!
      const expected = kernel.actionDamage(request)
      expect(expected.hits.ELATION_SKILL![0]!.scaling).toBeCloseTo((6 * silverWolfLv999Scalings(0).honkai) / enemies, 12)
      closeTo(sum(dealt, 'ELATION_SKILL'), enemies * expected.damage.ELATION_SKILL!)
    }
  })
})

/**
 * SW4 (framework ledger 98, KC3 recording 2026-12-07): the Hidden MMR factor is on every hit she deals during the Enhanced Basic ATK
 * (config `_M_SilverWolf999_00_IsDuringSkill11`, `OnBeforeHitAll`): the boxes and Yao Guang's Great Boon too, which Fribbels prices
 * without it. In game: box = 0.900 x the Final Hit; the Great Boon 1.42 x Fribbels' price (1.09 x the factor 1.3).
 */
describe('SW4: the Hidden MMR factor through the real kernel', () => {
  it("her Enhanced Basic ATK's boxes and Yao Guang's Great Boon after it carry the factor (Fribbels' price x 1.3); after her Skill the Great Boon does not", () => {
    const spy = new Spy(kernel)
    const yg: MemberSetup = {
      key: 'yg',
      kit: YaoGuang,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1_000_000, def: 1000, baseSpd: 120 },
      kernel: { unit: { characterId: '1502', lightConeId: '23054', eidolon: 0, superimposition: 1 }, build },
    }
    const battle = new Battle({
      members: [sw(0), yg],
      policy: [{ unit: 'sw', use: 'basic', when: [] }],
      profile,
      enemyCount: 1,
      weaknesses: 'all',
      cycles: 2,
      start: { energy: 0, skillPoints: 5, techniques: false },
      kernel: spy,
    })
    const dealt: EngineEvents['damageDealt'][] = []
    battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
    const act = battle.member('sw').instance.actions
    const mmr = () => battle.member('sw').instance.quantities!.hidden_mmr!() as number
    const greatBoon = () => battle.member('yg').instance.quantities!.great_boon_damage!() as number
    const give = (n: number) => {
      battle.elation.gainPunchline(n, 'test')
      battle.elation.losePunchline(n, 'test')
    }
    battle.elation.onBattleStart()
    give(299) // the cap, 300
    act.ultimate!.use() // 300 - 60 + 20 (Secret Level Maxed) + 20 (the light cone) = 280
    give(20) // 300 again: a Funky Munch Bean adds nothing, so every hit of the use is priced in one state
    expect(mmr()).toBe(300)
    battle.elation.grantCertifiedBanger('yg', 60)
    const factor = mmrDamageFactor(300)
    expect(factor).toBeCloseTo(1.3, 12)

    const before = dealt.length
    const boonBefore = greatBoon()
    act.basic!.use()
    const mine = dealt.slice(before)
    const basicHits = battle.kernelHits('sw', 'BASIC')
    const uniqueHits = battle.kernelHits('sw', 'UNIQUE')
    // Fribbels' BASIC for her in Godmode: hit 0 the Enhanced Basic ATK (3.4 x factor on 1 enemy), hit 1 the Talent's 40%, then the Great
    // Boon Fribbels appends for Yao Guang (20%).
    expect(basicHits[0]!.scaling).toBeCloseTo(3.4 * factor, 12)
    const boonHit = basicHits.at(-1)!
    expect(boonHit.scaling).toBeCloseTo(0.2, 12)
    const perUnit = basicHits[0]!.damage / basicHits[0]!.scaling!
    // Each box: 90% at Fribbels' UNIQUE price x the factor (Fribbels: x1).
    const boxes = mine.filter((d) => d.ability === 'UNIQUE')
    expect(boxes).toHaveLength(3)
    for (const box of boxes) closeTo(box.damage, uniqueHits[0]!.damage * factor)
    // The Final Hit: 100% at the Enhanced Basic ATK's price per 100%, x the factor.
    const lastBox = mine.indexOf(boxes.at(-1)!)
    const finalHit = mine.slice(lastBox + 1).find((d) => d.ability === 'BASIC')!
    closeTo(finalHit.damage, perUnit * factor)
    // Box / Final Hit: in game 0.900 (Fribbels' reading 0.9 / 1.3 = 0.69). The two prices per 100% are the same here (both Elation DMG
    // with her Certified Banger), so the ratio is 0.9 exactly.
    closeTo(uniqueHits[0]!.damage / uniqueHits[0]!.scaling!, perUnit)
    closeTo(boxes.at(-1)!.damage / finalHit.damage, 0.9)
    // The Great Boon after it (1 instance: no Skill Point consumed): Fribbels' hit x the factor (KC3: 1.42 = 1.09 x 1.3).
    closeTo(greatBoon() - boonBefore, boonHit.damage * factor)
    // (Her Skill is not usable in Godmode, Skill02 UsableConditions: the unit test covers a later action of hers without the factor.)
    expect(act.skill!.canUse()).toBe(false)
  })
})

describe('her stats in the kernel', () => {
  it('Hidden MMR: +0.4% CRIT Rate per point up to 100%, then +0.8% CRIT DMG per point', () => {
    const { act, spy } = setup(0)
    const from = spy.calls.length
    act.basic!.use()
    const request = spy.mine(from)[0]!
    const at = (mmr: number) => kernel.actionDamage(withConditionals(request, { hiddenMmr: mmr })).stats
    const base = at(0)
    expect(base.CR, 'room below 100% for the check').toBeLessThan(0.95)
    expect(at(10).CR - base.CR).toBeCloseTo(0.04, 9)
    // Enough points to pass 100%: the rest go to CRIT DMG.
    const toCap = Math.ceil((1 - base.CR) / 0.004)
    const over = at(toCap + 25)
    expect(over.CD - base.CD).toBeCloseTo(25 * 0.008, 6)
  })

  it('False Ending Speedrun: Elation +50% at 160 SPD and +2% per SPD above (her SPD here is over 160)', () => {
    const { act, spy } = setup(0)
    const from = spy.calls.length
    act.basic!.use()
    const request = spy.mine(from)[0]!
    const on = kernel.actionDamage(withConditionals(request, { spdToElation: true })).stats
    const off = kernel.actionDamage(withConditionals(request, { spdToElation: false })).stats
    expect(on.SPD, 'the build reaches 160').toBeGreaterThanOrEqual(160)
    expect(on.elation! - off.elation!).toBeCloseTo(0.5 + Math.min(Math.floor(on.SPD - 160), 100) * 0.02, 9)
  })

  it('Welcome to the Cosmic City: the kit sends `elationDefPen`, which is 20% DEF ignore on Elation DMG only', () => {
    const { battle, act, spy, give } = setup(0)
    battle.elation.onBattleStart()
    give(60)
    act.ultimate!.use()
    const from = spy.calls.length
    act.basic!.use()
    const request = spy.mine(from, (r) => r.attacker.characterConditionals?.godmodePlayer === true)[0]!
    expect(request.attacker.lightConeConditionals).toEqual({ elationDefPen: true })
    const off = { ...request, attacker: { ...request.attacker, lightConeConditionals: { elationDefPen: false } } }
    const text = kernel.actionDamage(withBuffs(off, [{ stat: 'DEF_PEN', value: 0.2, target: 'self', damageType: 'ELATION' }]))
    closeTo(kernel.actionDamage(request).damage.BASIC!, text.damage.BASIC!)
    // And not on her ATK hits: the plain Skill.
    const skill = setup(0)
    const skillFrom = skill.spy.calls.length
    skill.act.skill!.use()
    const skillRequest = skill.spy.mine(skillFrom)[0]!
    const skillOff = { ...skillRequest, attacker: { ...skillRequest.attacker, lightConeConditionals: { elationDefPen: false } } }
    closeTo(kernel.actionDamage(skillRequest).hits.SKILL![0]!.damage, kernel.actionDamage(skillOff).hits.SKILL![0]!.damage)
  })
})
