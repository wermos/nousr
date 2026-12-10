import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { BrokenKeel } from '../../equipment/brokenKeel'
import { GeniusOfBrilliantStars } from '../../equipment/geniusOfBrilliantStars'
import { TengokuLivestream } from '../../equipment/tengokuLivestream'
import { TheFinaleOfALie } from '../../equipment/theFinaleOfALie'
import { ThiefOfShootingMeteor } from '../../equipment/thiefOfShootingMeteor'
import { WhatIsReal } from '../../equipment/whatIsReal'
import { Archer } from '../../kits/archer'
import { Gallagher, NECTAR_BLITZ } from '../../kits/gallagher'
import { LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import type { DamageKernel, DamageRequest, DamageResult, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Gallagher (1301) through the real kernel, with What Is Real? (21035), Thief of Shooting Meteor 4 + Broken Keel (the account's gear)
 * and Archer (E0, The Finale of a Lie) as the teammate who attacks. What these pin:
 * - Every switch the kit gives Fribbels is a key it accepts, with live values; Basic ATK is Fribbels' BASIC with `basicEnhanced` off,
 *   Nectar Blitz with it on (275% / 110% at E6), the Ultimate is Fribbels' ULT on every enemy.
 * - Besotted on the teammate's request equals the request with the switch off and the text's Break DMG taken injected (VULNERABILITY
 *   13.2% on BREAK damage at E5+); Basic ATK damage does not move.
 * - Heals: SKILL_HEAL is 1768 x (1 + OHB), TALENT_HEAL 707.2 x (1 + OHB); Novel Concoction (B1) adds min(75%, 50% x Break Effect) OHB.
 * - E6: Break Effect +20% and Weakness Break Efficiency +20% (`breakEfficiency`).
 * - What Is Real?: Break Effect 24% (S1) .. 48% (S5) in the basic stats; its heal is 2% of Max HP + 800, with Outgoing Healing.
 * - Levels: E4 with the Talent forced to level 12 prices Besotted as E5 does (the injected delta equals Fribbels' own number).
 */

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
const gallagherBuild: KernelBuild = {
  relicSet1: Sets.ThiefOfShootingMeteor,
  relicSet2: Sets.ThiefOfShootingMeteor,
  ornamentSet: Sets.BrokenKeel,
  body: Stats.OHB,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.BE,
  substatRolls: { [Stats.BE]: 10, [Stats.SPD]: 6 },
}
/** No Break Effect anywhere: for the light cone's and the traces' own numbers. */
const plainBuild: KernelBuild = {
  relicSet1: Sets.GeniusOfBrilliantStars,
  relicSet2: Sets.GeniusOfBrilliantStars,
  ornamentSet: Sets.TengokuLivestream,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.HP_P,
  linkRope: Stats.ATK_P,
  substatRolls: {},
}
const generic = loadEnemyProfile('generic-moc')
const BIG = 1e9
const table = loadLevelTable('1301', 0)!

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

const gUnit = (eidolon: number, superimposition = 1) => ({ characterId: '1301', lightConeId: '21035', eidolon, superimposition })

const archer = (): MemberSetup => ({
  key: 'archer',
  kit: Archer,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: BIG, def: 1000, baseSpd: 105 },
  kernel: { unit: { characterId: '1015', lightConeId: '23056', eidolon: 0, superimposition: 1 }, build: archerBuild },
  equipment: { lightCone: TheFinaleOfALie, sets: [{ module: GeniusOfBrilliantStars, pieces: 4 }, { module: TengokuLivestream, pieces: 2 }] },
})
const gallagher = (eidolon: number, levels?: LevelView): MemberSetup => ({
  key: 'g',
  kit: Gallagher,
  eidolon,
  affinitiveEidolon: false,
  ...(levels !== undefined && { levels }),
  stats: { maxHp: kernel.basicStats(gUnit(eidolon), gallagherBuild).HP, def: 1000, baseSpd: 98, effectRes: 0.4 },
  kernel: { unit: gUnit(eidolon), build: gallagherBuild },
  equipment: { lightCone: WhatIsReal, sets: [{ module: ThiefOfShootingMeteor, pieces: 4 }, { module: BrokenKeel, pieces: 2 }] },
})

function setup(eidolon = 6, o: { enemies?: number, levels?: LevelView } = {}) {
  const spy = new Spy(kernel)
  const battle = new Battle({
    members: [archer(), gallagher(eidolon, o.levels)],
    policy: [
      { unit: 'archer', use: 'basic', when: [] },
      { unit: 'g', use: 'basic', when: [] },
    ],
    profile: generic,
    enemyCount: o.enemies ?? 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: spy,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const heals: EngineEvents['healed'][] = []
  battle.timeline.bus.on('healed', (h) => heals.push(h))
  const act = battle.member('g').instance.actions
  const ult = () => {
    battle.party.setEnergy('g', 110)
    act.ultimate!.use()
  }
  return { battle, spy, dealt, heals, act, ult }
}

const closeTo = (actual: number, expected: number) => expect(actual / expected).toBeCloseTo(1, 9)
const team = (stat: InjectedBuff['stat'], value: number, damageType?: InjectedBuff['damageType']): InjectedBuff =>
  ({ stat, value, target: 'team', label: 'text', ...(damageType !== undefined && { damageType }) })
const withBuffs = (request: DamageRequest, buffs: InjectedBuff[]): DamageRequest => ({ ...request, injectedBuffs: [...(request.injectedBuffs ?? []), ...buffs] })
const entry = (request: DamageRequest, id: string) => request.teammates.find((t) => t.characterId === id)!
const withTeammate = (request: DamageRequest, id: string, characterConditionals: Record<string, boolean | number>): DamageRequest => ({
  ...request,
  teammates: request.teammates.map((t) => (t.characterId === id ? { ...t, characterConditionals } : t)),
})
const withOwn = (request: DamageRequest, change: Record<string, boolean | number>): DamageRequest => ({
  ...request,
  attacker: { ...request.attacker, characterConditionals: { ...request.attacker.characterConditionals, ...change } },
})
const gDealt = (dealt: EngineEvents['damageDealt'][], ability: string) => dealt.filter((d) => d.attacker === 'g' && d.ability === ability)

describe('Gallagher\'s attacks through the kernel', () => {
  it('Basic ATK is Fribbels\' BASIC with basicEnhanced off; every switch is accepted and live', () => {
    const { spy, dealt, act } = setup()
    act.basic!.use()
    const request = spy.last('1301', (r) => r.attacker.characterConditionals?.basicEnhanced === false)
    expect(request.attacker.characterConditionals).toEqual({
      basicEnhanced: false, breakEffectToOhbBoost: true, e1ResBuff: true, e2ResBuff: false, e6BeBuff: true, targetBesotted: false,
    })
    const hit = gDealt(dealt, 'BASIC')
    expect(hit).toHaveLength(1)
    closeTo(hit[0]!.damage, kernel.actionDamage(request).damage.BASIC!)
  })

  it('Nectar Blitz after the Ultimate is Fribbels\' enhanced BASIC, 2.5 times the plain one at E6 (275% / 110%)', () => {
    const { spy, dealt, act, ult } = setup()
    act.basic!.use()
    const plain = gDealt(dealt, 'BASIC')[0]!.damage
    ult()
    const ultHits = gDealt(dealt, 'ULT')
    const ultRequest = spy.last('1301', (r) => r.attacker.characterConditionals?.targetBesotted === true)
    closeTo(ultHits[0]!.damage, kernel.actionDamage(ultRequest).damage.ULT!)
    dealt.length = 0
    act.basic!.use()
    const nectar = gDealt(dealt, 'BASIC')
    expect(nectar).toHaveLength(1)
    const request = spy.last('1301', (r) => r.attacker.characterConditionals?.basicEnhanced === true)
    closeTo(nectar[0]!.damage, kernel.actionDamage(request).damage.BASIC!)
    // Same state otherwise except Besotted (which moves no Basic ATK damage): enhanced over plain = 2.75 / 1.1.
    closeTo(nectar[0]!.damage / plain, 2.5)
  })

  it('the Ultimate hits every enemy for Fribbels\' ULT against that enemy', () => {
    const { spy, dealt, ult } = setup(6, { enemies: 3 })
    ult()
    const hits = gDealt(dealt, 'ULT')
    expect(hits).toHaveLength(3)
    for (const h of hits) {
      const request = spy.last('1301', (r) => r.attacker.characterConditionals?.targetBesotted === true)
      closeTo(h.damage, kernel.actionDamage(request).damage.ULT!)
    }
  })
})

describe('Besotted through the kernel', () => {
  it('the teammate\'s Break DMG with targetBesotted equals the switch off plus VULNERABILITY 13.2% on BREAK damage; BASIC unchanged', () => {
    const { battle, spy, ult } = setup()
    ult()
    battle.member('archer').instance.actions.basic!.use()
    const request = spy.last('1015')
    expect(entry(request, '1301').characterConditionals).toEqual({ targetBesotted: true, e2ResBuff: false })
    const live = kernel.actionDamage(request)
    const off = withTeammate(request, '1301', { targetBesotted: false, e2ResBuff: false })
    const text = kernel.actionDamage(withBuffs(off, [team('VULNERABILITY', 0.132, 'BREAK')]))
    closeTo(live.damage.BREAK!, text.damage.BREAK!)
    closeTo(live.damage.BASIC!, kernel.actionDamage(off).damage.BASIC!)
    expect(live.damage.BREAK!).toBeGreaterThan(kernel.actionDamage(off).damage.BREAK!)
  })

  it('his own Break DMG on a Besotted enemy: the same 13.2% (Fribbels gives it to the full team, him included)', () => {
    const { spy, ult } = setup()
    ult()
    const request = spy.last('1301', (r) => r.attacker.characterConditionals?.targetBesotted === true)
    const live = kernel.actionDamage(request)
    const text = kernel.actionDamage(withBuffs(withOwn(request, { targetBesotted: false }), [team('VULNERABILITY', 0.132, 'BREAK')]))
    closeTo(live.damage.BREAK!, text.damage.BREAK!)
  })

  it('levels: E4 with the Talent forced to level 12 prices the teammate\'s Break DMG as E5 does (the injected delta is 1.2%)', () => {
    const forced = maxLevels(table, 4)
    expect(forced.abilities.talent).toBe(10)
    forced.abilities.talent = 12
    const e4 = setup(4, { levels: new LevelView(table, forced, 4) })
    e4.ult()
    e4.battle.member('archer').instance.actions.basic!.use()
    const r4 = e4.spy.last('1015')
    expect(r4.injectedBuffs?.filter((b) => b.label === 'Gallagher Besotted (level)').map((b) => b.value)[0]).toBeCloseTo(0.012, 12)
    const e5 = setup(5)
    e5.ult()
    e5.battle.member('archer').instance.actions.basic!.use()
    const r5 = e5.spy.last('1015')
    closeTo(kernel.actionDamage(r4).damage.BREAK!, kernel.actionDamage(r5).damage.BREAK!)
  })
})

describe('heals through the kernel', () => {
  it('SKILL_HEAL is 1768 x (1 + OHB) and TALENT_HEAL 707.2 x (1 + OHB) at E6; B1 adds min(75%, 50% x Break Effect) OHB', () => {
    const { battle, spy, act } = setup()
    act.basic!.use()
    const request = spy.last('1301')
    const live = kernel.actionDamage(request)
    closeTo(battle.healAmount('g', 'SKILL_HEAL'), 1768 * (1 + live.stats.OHB))
    closeTo(battle.healAmount('g', 'TALENT_HEAL'), 707.2 * (1 + live.stats.OHB))
    const noB1 = kernel.actionDamage(withOwn(request, { breakEffectToOhbBoost: false }))
    expect(live.stats.BE).toBeGreaterThan(1)
    closeTo(live.stats.OHB - noB1.stats.OHB, Math.min(0.75, 0.5 * live.stats.BE))
  })

  it('a Besotted enemy attacked by Archer heals him by the kernel\'s TALENT_HEAL', () => {
    const { battle, heals, ult } = setup()
    ult()
    heals.length = 0
    battle.member('archer').instance.actions.basic!.use()
    const onArcher = heals.filter((h) => h.unit === 'archer' && h.source === 'g').reduce((n, h) => n + h.amount + h.overheal, 0)
    closeTo(onArcher, battle.healAmount('g', 'TALENT_HEAL'))
  })
})

describe('E6 and What Is Real? through the kernel', () => {
  it('E6 (e6BeBuff): Break Effect +20% and Weakness Break Efficiency +20%', () => {
    const { spy, act } = setup()
    act.basic!.use()
    const request = spy.last('1301')
    const live = kernel.actionDamage(request)
    const text = kernel.actionDamage(withBuffs(withOwn(request, { e6BeBuff: false }), [{ stat: 'BREAK_EFFECT', value: 0.2, target: 'self', label: 'text' }]))
    closeTo(live.stats.BE, text.stats.BE)
    expect(live.stats.breakEfficiency).toBeCloseTo(0.2, 12)
    expect(text.stats.breakEfficiency ?? 0).toBe(0)
  })

  it('What Is Real?: Break Effect 24% at S1, 48% at S5, on top of the traces\' 13.3% in the basic stats', () => {
    const s1 = kernel.basicStats(gUnit(6, 1), plainBuild).BE
    const s5 = kernel.basicStats(gUnit(6, 5), plainBuild).BE
    // The kernel's basic stats are 32-bit floats.
    expect(s5 - s1).toBeCloseTo(0.24, 6)
    expect(s1).toBeCloseTo(0.133 + 0.24, 6)
  })

  it('What Is Real?: after a Basic ATK (also Nectar Blitz) he heals 2% of his Max HP + 800, with Outgoing Healing', () => {
    const { battle, heals, act, ult } = setup()
    act.basic!.use()
    const stats = battle.combatStats('g')
    const own = () => heals.filter((h) => h.unit === 'g' && h.source === 'g').reduce((n, h) => n + h.amount + h.overheal, 0)
    closeTo(own(), (0.02 * stats.HP + 800) * (1 + stats.OHB))
    ult()
    heals.length = 0
    act.basic!.use()
    // Nectar Blitz on a Besotted enemy: the light cone's heal + Bottoms Up's Talent heal (every ally, him included).
    const after = battle.combatStats('g')
    closeTo(own(), (0.02 * after.HP + 800) * (1 + after.OHB) + battle.healAmount('g', 'TALENT_HEAL'))
    expect(battle.member('g').instance.quantities![NECTAR_BLITZ]!()).toBe(false)
  })
})
