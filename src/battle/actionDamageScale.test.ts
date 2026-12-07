import { describe, expect, it } from 'vitest'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { Battle } from './battle'
import type { MemberSetup } from './battle'

/**
 * `Battle.scaleActionDamage`: a DMG factor on one unit's attacks while one action resolves (its body and the bare attacks its
 * `actionUsed` listeners book), the game's "modifier on the attacker for the ability's span, `OnBeforeHitAll` -> `ModifyDamageData`"
 * (Silver Wolf LV.999's Enhanced Basic ATK, SW4).
 */

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
/** 1,000 per 100% for everyone. */
const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 0 }] }) }

const Plain: Kit = {
  characterId: 'plain',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 0,
  create: () => ({ actions: { basic: { kind: 'basic', canUse: () => true, use: () => {} } }, attackerState: () => ({}), teammateState: () => ({}) }),
}

const member = (key: string, baseSpd = 100): MemberSetup => ({
  key,
  kit: Plain,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e6, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'plain', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

function setup(enemyCount = 3) {
  const battle = new Battle({
    members: [member('a'), member('b', 90)],
    policy: [{ unit: 'a', use: 'basic', when: [] }, { unit: 'b', use: 'basic', when: [] }],
    profile,
    enemyCount,
    weaknesses: 'all',
    cycles: 2,
    start: { energy: 0, skillPoints: 0, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const hit = (attacker: string, scaling = 1) => battle.attack({ attacker, ability: 'BASIC', parts: [{ shape: 'single', scaling, hit: 0, toughness: 30 }] })
  return { battle, dealt, hit }
}

describe('Battle.scaleActionDamage', () => {
  it("scales the actor's attacks in the action's body, read at each attack; not its Toughness", () => {
    const { battle, dealt, hit } = setup()
    let factor = 1.3
    const got: number[] = []
    battle.performAction('a', 'x', 'basic', () => {
      battle.scaleActionDamage(() => factor)
      got.push(hit('a'))
      factor = 1.15
      got.push(hit('a'))
    })
    expect(got[0]).toBeCloseTo(1300, 9)
    expect(got[1]).toBeCloseTo(1150, 9)
    // The recorded multiple carries the factor too.
    expect(dealt.map((d) => d.scaling)).toEqual([1.3, 1.15].map((x) => expect.closeTo(x, 12)))
    // Toughness: 2 x 30, unscaled.
    expect(battle.enemies.toughness(battle.primary)).toBeCloseTo(profile.toughness - 60, 9)
  })

  it('reaches every part shape (a blast\'s adjacent multiple too)', () => {
    const { battle } = setup()
    const shapes = [
      { shape: 'blast' as const, scaling: 1, adjacent: 0.5, hit: 0 },
      { shape: 'aoe' as const, scaling: 1, hit: 0 },
      { shape: 'bounce' as const, scaling: 0.1, hits: 6, hit: 0 },
    ]
    for (const part of shapes) {
      let plain = 0
      let scaled = 0
      battle.performAction('a', 'x', 'basic', () => {
        plain = battle.attack({ attacker: 'a', ability: 'BASIC', parts: [part] })
      })
      battle.performAction('a', 'x', 'basic', () => {
        battle.scaleActionDamage(() => 1.3)
        scaled = battle.attack({ attacker: 'a', ability: 'BASIC', parts: [part] })
      })
      expect(scaled / plain).toBeCloseTo(1.3, 12)
    }
  })

  it("reaches the bare attacks its `actionUsed` listeners book with that attacker (another kit's proc), and nothing else", () => {
    const { battle, hit } = setup()
    const reaction: Record<string, number> = {}
    let nestedDamage = 0
    battle.timeline.bus.on('actionUsed', (e) => {
      if (e.action !== 'x') return
      reaction.a = hit('a', 0.2) // a proc dealt as a: scaled
      reaction.b = hit('b', 0.2) // another unit's hit: not scaled
      // A listener's own action (a follow-up) has its own serial: not scaled.
      battle.performAction('a', 'fua', 'followUp', () => {
        nestedDamage = hit('a')
      })
    })
    battle.performAction('a', 'x', 'basic', () => battle.scaleActionDamage(() => 1.3))
    expect(reaction.a).toBeCloseTo(260, 9)
    expect(reaction.b).toBeCloseTo(200, 9)
    expect(nestedDamage).toBeCloseTo(1000, 9)
    // After the action: gone.
    expect(hit('a')).toBeCloseTo(1000, 9)
    battle.performAction('a', 'y', 'basic', () => {
      expect(hit('a')).toBeCloseTo(1000, 9)
    })
  })

  it('leaves True / flat DMG alone; several factors multiply; `attacker` names another unit', () => {
    const { battle, hit } = setup()
    battle.performAction('a', 'x', 'basic', () => {
      battle.scaleActionDamage(() => 1.3)
      battle.scaleActionDamage(() => 2)
      battle.scaleActionDamage(() => 1.5, 'b')
      expect(battle.dealFlatDamage({ attacker: 'a', enemy: battle.primary, amount: 500, kind: 'TRUE', label: 'T' })).toBeCloseTo(500, 9)
      expect(hit('a')).toBeCloseTo(2600, 9)
      expect(hit('b')).toBeCloseTo(1500, 9)
    })
  })

  it('needs an action in progress and a finite factor >= 0; a body that throws leaves no factor behind', () => {
    const { battle, hit } = setup()
    expect(() => battle.scaleActionDamage(() => 1.3)).toThrow(/no action in progress/)
    expect(() => battle.performAction('a', 'x', 'basic', () => {
      battle.scaleActionDamage(() => Number.NaN)
      hit('a')
    })).toThrow(/finite number/)
    expect(() => battle.performAction('a', 'x', 'basic', () => {
      battle.scaleActionDamage(() => 3)
      throw new Error('boom')
    })).toThrow('boom')
    expect(hit('a')).toBeCloseTo(1000, 9)
    expect((battle as unknown as { actionDamageScales: Map<number, unknown> }).actionDamageScales.size).toBe(0)
  })
})
