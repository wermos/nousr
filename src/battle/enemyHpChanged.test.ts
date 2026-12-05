import { describe, expect, it } from 'vitest'
import type { EngineEvents } from '../engine'
import { hpFellTo } from '../engine'
import type { EnemyProfile } from '../enemy/profile'
import { battleOf, idle, memberOf, profile, recordingKernel, scriptedKit } from '../equipment/setTestKit'

/**
 * The `enemyHpChanged` event (Battle.recordDamage) and `hpFellTo`: the generic hook for "an ally's attack causes an enemy's HP to fall
 * to X% or lower" (Herta's Talent, 2026-12-06). The scripted attacker deals 1,000 per 100% to every enemy (AoE).
 */

const small = (hp: number | undefined): EnemyProfile => {
  const p: EnemyProfile = { ...profile, hp }
  if (hp === undefined) delete (p as { hp?: number }).hp
  return p
}

function run(hp: number | undefined, enemyCount = 3) {
  const { kernel } = recordingKernel()
  const battle = battleOf([memberOf('a', scriptedKit('a'), undefined, { baseSpd: 100 })], [idle('a')], kernel, { profile: small(hp), enemyCount })
  const order: string[] = []
  const changes: EngineEvents['enemyHpChanged'][] = []
  battle.timeline.bus.on('damageDealt', (d) => order.push(`dealt ${d.enemy}`))
  battle.timeline.bus.on('enemyHpChanged', (c) => {
    order.push(`hp ${c.enemy}`)
    changes.push(c)
  })
  return { battle, order, changes }
}

describe('enemyHpChanged', () => {
  it('one event per enemy per attack, right after its damageDealt, with HP before and after and Max HP', () => {
    const t = run(2500)
    t.battle.member('a').instance.actions.basic!.use()
    expect(t.order).toEqual(['dealt enemy1', 'hp enemy1', 'dealt enemy2', 'hp enemy2', 'dealt enemy3', 'hp enemy3'])
    expect(t.changes.map((c) => [c.enemy, c.attacker, c.ability, c.before, c.after, c.maxHp])).toEqual([
      ['enemy1', 'a', 'BASIC', 2500, 1500, 2500],
      ['enemy2', 'a', 'BASIC', 2500, 1500, 2500],
      ['enemy3', 'a', 'BASIC', 2500, 1500, 2500],
    ])
    // The next attack starts where this one left off; an enemy profile's HP goes below 0.
    t.battle.member('a').instance.actions.basic!.use()
    t.battle.member('a').instance.actions.basic!.use()
    expect(t.changes.slice(-1).map((c) => [c.before, c.after])).toEqual([[500, -500]])
  })

  it('is not emitted for an enemy whose profile has no HP', () => {
    const t = run(undefined)
    t.battle.member('a').instance.actions.basic!.use()
    expect(t.order).toEqual(['dealt enemy1', 'dealt enemy2', 'dealt enemy3'])
  })
})

describe('hpFellTo', () => {
  const change = (before: number, after: number, maxHp = 1000): EngineEvents['enemyHpChanged'] =>
    ({ enemy: 'e', attacker: 'a', ability: 'BASIC', before, after, maxHp, at: 0 })

  it('a fall from above the threshold to it or below', () => {
    expect(hpFellTo(change(600, 500), 0.5)).toBe(true)
    expect(hpFellTo(change(501, 499), 0.5)).toBe(true)
    // A defeating hit from above counts.
    expect(hpFellTo(change(900, -100), 0.5)).toBe(true)
  })

  it('not a change that stays above, or starts at or below the threshold', () => {
    expect(hpFellTo(change(900, 501), 0.5)).toBe(false)
    expect(hpFellTo(change(500, 400), 0.5)).toBe(false)
    expect(hpFellTo(change(400, 300), 0.5)).toBe(false)
  })

  it('reads the threshold as a share of the change\'s Max HP', () => {
    expect(hpFellTo(change(1100, 900, 2000), 0.5)).toBe(true)
    expect(hpFellTo(change(1100, 900, 1000), 0.5)).toBe(false)
  })
})
