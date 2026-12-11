import { describe, expect, it } from 'vitest'
import type { Battle, MemberSetup } from '../battle/battle'
import type { EnemySpec } from '../battle/enemies'
import type { EnemyProfile } from '../enemy/profile'
import { CRUISING_ATK, CruisingInTheStellarSea } from './cruisingInTheStellarSea'
import { battleOf, idle, memberOf, profile, recordingKernel, scriptedKit } from './setTestKit'

/**
 * Cruising in the Stellar Sea (24001). Game text: CRIT Rate +8% more against enemies at 50% HP or less (Fribbels `enemyHp50CrBoost`,
 * default off); when the wearer defeats an enemy, ATK +20% for 2 turns (`enemyDefeatedAtkBuff`, default on). 'w' wears it, 'o' is a
 * teammate; each Basic ATK deals 1,000 to every enemy. A stage: 800 HP enemies die to one hit, a 10,000 HP one does not.
 */

const enemyProfile = (id: string, hp: number): EnemyProfile => ({ ...profile, id, hp, spd: 1 })
const spec = (name: string, hp: number): EnemySpec => ({ profile: enemyProfile(name, hp), name, weaknesses: ['Physical'], rank: 'elite' })

function stage(hps: number[]) {
  const { kernel } = recordingKernel()
  const w: MemberSetup = { ...memberOf('w', scriptedKit('w')), equipment: { lightCone: CruisingInTheStellarSea, sets: [] } }
  const o = memberOf('o', scriptedKit('o'))
  const waves = [hps.map((hp, i) => spec(`e${i}`, hp))]
  const battle = battleOf([w, o], [idle('w'), idle('o')], kernel, { profile: waves[0]![0]!.profile, enemyCount: hps.length, stage: { id: 't', waves, targeting: 'highest-hp' } })
  const hit = (who: string) => battle.member(who).instance.actions.basic!.use()
  const cone = (enemy: string) => battle.member('w').equipmentInstances[0]!.attackerState!(enemy).lightConeConditionals
  return { battle, hit, cone }
}

describe('Cruising in the Stellar Sea', () => {
  it('the extra CRIT Rate is on at 50% of Max HP or less, per enemy (10,000 HP: off at 6,000, on at exactly 5,000)', () => {
    const t = stage([10_000, 10_000])
    const [a] = t.battle.enemies.ids as [string]
    expect(t.cone(a)).toEqual({ enemyHp50CrBoost: false, enemyDefeatedAtkBuff: false })
    for (let i = 0; i < 4; i++) t.hit('o')
    expect(t.cone(a)).toEqual({ enemyHp50CrBoost: false, enemyDefeatedAtkBuff: false })
    t.hit('o')
    expect(t.cone(a)).toEqual({ enemyHp50CrBoost: true, enemyDefeatedAtkBuff: false })
  })

  it('ATK +20% after the wearer defeats an enemy, for 2 of its turns; not for a teammate\'s kill', () => {
    const t = stage([800, 10_000])
    const big = t.battle.enemies.ids[1]!
    t.hit('o')
    expect(t.cone(big)?.enemyDefeatedAtkBuff).toBe(false)
    const u = stage([800, 10_000])
    u.hit('w')
    expect(u.cone(u.battle.enemies.ids[1]!)?.enemyDefeatedAtkBuff).toBe(true)
    expect(u.battle.timeline.modifiers.get('w', CRUISING_ATK)?.duration).toMatchObject({ turns: 2, tick: 'turnEnd', clock: 'w' })
  })

  it('a forced defeat (no killer) gives nothing', () => {
    const t = stage([10_000])
    t.battle.timeline.bus.emit('enemyDefeated', { enemy: 'x', wave: 1, at: 0, cycle: 1, forced: true })
    t.battle.timeline.bus.emit('enemyDefeated', { enemy: 'x', wave: 1, at: 0, cycle: 1, killer: { unit: 'w', memosprite: true } })
    expect(t.cone(t.battle.enemies.ids[0]!)?.enemyDefeatedAtkBuff).toBe(false)
  })

  it('never at 50% against a profile without HP', () => {
    const { kernel } = recordingKernel()
    const noHp: EnemyProfile = { ...profile }
    delete (noHp as { hp?: number }).hp
    const w: MemberSetup = { ...memberOf('w', scriptedKit('w')), equipment: { lightCone: CruisingInTheStellarSea, sets: [] } }
    const battle: Battle = battleOf([w], [idle('w')], kernel, { profile: noHp })
    expect(battle.member('w').equipmentInstances[0]!.attackerState!(battle.enemies.ids[0]!).lightConeConditionals).toEqual({
      enemyHp50CrBoost: false,
      enemyDefeatedAtkBuff: false,
    })
  })
})
