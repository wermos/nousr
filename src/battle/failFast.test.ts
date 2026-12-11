import { describe, expect, it } from 'vitest'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { Battle } from './battle'
import type { HitPart, MemberSetup } from './battle'

/**
 * Fail fast (user decision 2026-12-08, framework ledger 112): a NaN, infinite or negative multiple, debuff-state weight or kernel
 * price is a bug in a kit or the kernel and stops the battle with an error naming the attacker, the ability and the hit. Before,
 * `Battle.attack` read `!(scaling > 0)` as "this part deals nothing", so a NaN multiple silently dealt 0 (found by the S11 sweep,
 * framework ledger 110). A multiple of exactly 0 still deals nothing and reaches nobody.
 */

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

const Plain: Kit = {
  characterId: 'plain',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 0,
  create: () => ({ actions: { basic: { kind: 'basic', canUse: () => true, use: () => {} } }, attackerState: () => ({}), teammateState: () => ({}) }),
}

const member: MemberSetup = {
  key: 'a',
  kit: Plain,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e6, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: 'plain', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
}

/** A battle whose kernel prices BASIC hit 0 at `damage` per `scaling` (1,000 per 100% by default). */
function setup(price: { damage: number, scaling: number } = { damage: 1000, scaling: 1 }) {
  const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [price], BREAK: [{ damage: 0 }] }) }
  const battle = new Battle({
    members: [member],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 0, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const attack = (part: HitPart) => battle.attack({ attacker: 'a', ability: 'BASIC', parts: [part] })
  return { battle, dealt, attack }
}

describe('Battle.attack fails fast on a non-finite or negative number', () => {
  it.each([NaN, Infinity, -0.5])('a single part with multiple %s throws, naming the attacker, ability and hit', (scaling) => {
    const { attack } = setup()
    expect(() => attack({ shape: 'single', scaling, hit: 0 })).toThrow(/a's BASIC attack: hit 0 asks for a multiple of .*finite number of 0 or more/)
  })

  it("a blast's adjacent multiple is checked too", () => {
    const { attack } = setup()
    expect(() => attack({ shape: 'blast', scaling: 1, adjacent: NaN, hit: 0 })).toThrow(/multiple of NaN/)
  })

  it('an aoe and a bounce part are checked too', () => {
    const { attack } = setup()
    expect(() => attack({ shape: 'aoe', scaling: NaN, hit: 0 })).toThrow(/multiple of NaN/)
    // A bounce's multiple per enemy is scaling x hits / enemies: NaN stays NaN.
    expect(() => attack({ shape: 'bounce', scaling: NaN, hits: 4, hit: 0 })).toThrow(/multiple of NaN/)
  })

  it('a debuff-state weight that reads NaN throws', () => {
    const { attack } = setup()
    expect(() => attack({ shape: 'single', scaling: 1, hit: 0, worldWeight: () => NaN })).toThrow(/debuff-state weight of NaN/)
  })

  it.each([NaN, Infinity, -500])('a kernel price of %s damage for a multiple of 1 throws', (damage) => {
    const { attack } = setup({ damage, scaling: 1 })
    expect(() => attack({ shape: 'single', scaling: 1, hit: 0 })).toThrow(/a's BASIC hit 0: the kernel prices it at .*finite number of 0 or more/)
  })

  it('a multiple of exactly 0 still deals nothing and reaches nobody, without an error', () => {
    const { battle, dealt, attack } = setup()
    const hp = battle.enemies.hp(battle.primary)
    expect(attack({ shape: 'single', scaling: 0, hit: 0 })).toBe(0)
    expect(dealt).toEqual([])
    expect(battle.enemies.hp(battle.primary)).toBe(hp)
  })

  it('booked damage that is not a finite number of 0 or more stops the battle (review-fixes E2: never a silent change to the totals)', () => {
    const { battle } = setup()
    // dealFlatDamage refuses a negative amount itself; Infinity passes its check and reaches the booking, which refuses it.
    expect(() => battle.dealFlatDamage({ attacker: 'a', enemy: battle.primary, amount: Infinity, kind: 'FLAT', label: 'TEST' }))
      .toThrow(/a's TEST damage on .* is Infinity; damage must be a finite number of 0 or more/)
  })

  it('a departed unit (Battle.setDeparted) that acts stops the run before the action, naming the hint; back on the field it acts (E1)', () => {
    const { battle, dealt } = setup()
    const departed: Array<[string, boolean]> = []
    battle.timeline.bus.on('allyDeparted', ({ unit, departed: d }) => departed.push([unit, d]))
    battle.setDeparted('a', true, 'hold its rules')
    expect(battle.isDeparted('a')).toBe(true)
    const act = () => battle.performAction('a', 'auto', 'followUp', () => battle.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }))
    expect(act).toThrow(/a used "auto" while it has departed the field .*: hold its rules/)
    expect(dealt).toEqual([])
    battle.setDeparted('a', false)
    act()
    expect(dealt).toHaveLength(1)
    expect(departed).toEqual([['a', true], ['a', false]])
  })

  it('a normal part is unchanged: 150% at 1,000 per 100% deals 1,500', () => {
    const { attack } = setup()
    expect(attack({ shape: 'single', scaling: 1.5, hit: 0 })).toBeCloseTo(1500, 9)
  })
})
