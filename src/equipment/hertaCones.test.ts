import { describe, expect, it } from 'vitest'
import type { Battle, MemberSetup } from '../battle/battle'
import type { EnemySpec } from '../battle/enemies'
import type { EnemyProfile } from '../enemy/profile'
import type { LightConeModule, MemberEquipment } from './equipment'
import { GENIUSES_REPOSE_CD, GeniusesRepose } from './geniusesRepose'
import { battleOf, idle, memberOf, noCone, profile, recordingKernel, scriptedKit } from './setTestKit'
import { SigoniaTheUnclaimedDesolation } from './sigoniaTheUnclaimedDesolation'
import { TheBirthOfTheSelf } from './theBirthOfTheSelf'
import { TheSeriousnessOfBreakfast } from './theSeriousnessOfBreakfast'

/**
 * Herta's light cone candidates (The Birth of the Self, Geniuses' Repose, The Seriousness of Breakfast) and Sigonia, the Unclaimed
 * Desolation. Two scripted members: 'w' (the wearer) and 'o' (another ally); each Basic ATK deals 1,000 to every enemy. A stage:
 * 'small' (800 HP) dies to one hit, 'big' (10,000 HP) does not.
 */

const enemyProfile = (id: string, hp: number): EnemyProfile => ({ ...profile, id, hp, spd: 1 })
const spec = (name: string, hp: number): EnemySpec => ({ profile: enemyProfile(name, hp), name, weaknesses: ['Physical'], rank: 'elite' })

function stage(module: LightConeModule, hps: number[] = [800, 10_000, 800, 800]) {
  const { kernel } = recordingKernel()
  const equipment: MemberEquipment = { lightCone: module, sets: [{ module: SigoniaTheUnclaimedDesolation, pieces: 2 }] }
  const w: MemberSetup = { ...memberOf('w', scriptedKit('w')), equipment }
  const o = memberOf('o', scriptedKit('o'))
  const waves = [hps.map((hp, i) => spec(`e${i}`, hp))]
  const battle = battleOf([w, o], [idle('w'), idle('o')], kernel, {
    profile: waves[0]![0]!.profile,
    enemyCount: hps.length,
    stage: { id: 't', waves, targeting: 'highest-hp' },
  })
  const hit = (who: string) => battle.member(who).instance.actions.basic!.use()
  const cone = (enemy = battle.enemies.ids[0]!) => battle.member('w').equipmentInstances[0]!.attackerState!(enemy).lightConeConditionals
  const sigonia = () => battle.member('w').equipmentInstances[1]!.attackerState!('x').setConditionals
  return { battle, hit, cone, sigonia }
}

describe("Geniuses' Repose", () => {
  it('CRIT DMG on after the wearer defeats an enemy, for 3 of its turns; not for another ally\'s kill', () => {
    const t = stage(GeniusesRepose)
    expect(t.cone()).toEqual({ defeatedEnemyCdBuff: false })
    t.hit('o') // 'o' kills the three small ones
    expect(t.cone()).toEqual({ defeatedEnemyCdBuff: false })
    const u = stage(GeniusesRepose)
    u.hit('w')
    expect(u.cone()).toEqual({ defeatedEnemyCdBuff: true })
    expect(u.battle.timeline.modifiers.get('w', GENIUSES_REPOSE_CD)?.duration).toMatchObject({ turns: 3, tick: 'turnEnd' })
  })
})

describe('The Seriousness of Breakfast', () => {
  it('one ATK stack per enemy the wearer defeats, up to 3; none for another ally\'s kills', () => {
    const t = stage(TheSeriousnessOfBreakfast, [800, 10_000])
    t.hit('w')
    expect(t.cone()).toEqual({ defeatedEnemyAtkStacks: 1 })
    const u = stage(TheSeriousnessOfBreakfast, [800, 800, 800, 800, 10_000])
    u.hit('w')
    expect(u.cone()).toEqual({ defeatedEnemyAtkStacks: 3 })
    const v = stage(TheSeriousnessOfBreakfast)
    v.hit('o')
    expect(v.cone()).toEqual({ defeatedEnemyAtkStacks: 0 })
  })
})

describe('Sigonia, the Unclaimed Desolation', () => {
  it('one stack per enemy defeated by anyone, up to 10', () => {
    const t = stage(TheSeriousnessOfBreakfast)
    expect(t.sigonia()).toEqual({ 'Sigonia, the Unclaimed Desolation': 0 })
    t.hit('o')
    expect(t.sigonia()).toEqual({ 'Sigonia, the Unclaimed Desolation': 3 })
  })

  it('caps at 10 and does not count a forced defeat', () => {
    const t = stage(TheSeriousnessOfBreakfast, [10_000])
    for (let i = 0; i < 12; i++) t.battle.timeline.bus.emit('enemyDefeated', { enemy: 'x', wave: 1, at: 0, cycle: 1 })
    expect(t.sigonia()).toEqual({ 'Sigonia, the Unclaimed Desolation': 10 })
    const u = stage(TheSeriousnessOfBreakfast, [10_000])
    u.battle.timeline.bus.emit('enemyDefeated', { enemy: 'x', wave: 1, at: 0, cycle: 1, forced: true })
    expect(u.sigonia()).toEqual({ 'Sigonia, the Unclaimed Desolation': 0 })
  })
})

describe('The Birth of the Self', () => {
  it('the extra FUA DMG against an enemy at 50% HP or less, per enemy, read live', () => {
    const t = stage(TheBirthOfTheSelf, [10_000, 10_000])
    const [a, b] = t.battle.enemies.ids as [string, string]
    expect(t.cone(a)).toEqual({ enemyHp50FuaBuff: false })
    for (let i = 0; i < 4; i++) t.hit('w') // 6,000 left: still above
    expect(t.cone(a)).toEqual({ enemyHp50FuaBuff: false })
    t.hit('w') // 5,000: exactly 50%
    expect(t.cone(a)).toEqual({ enemyHp50FuaBuff: true })
    expect(t.cone(b)).toEqual({ enemyHp50FuaBuff: true })
  })

  it('never on against a profile without HP', () => {
    const { kernel } = recordingKernel()
    const noHp: EnemyProfile = { ...profile }
    delete (noHp as { hp?: number }).hp
    const w: MemberSetup = { ...memberOf('w', scriptedKit('w')), equipment: { lightCone: TheBirthOfTheSelf, sets: [] } }
    const battle: Battle = battleOf([w], [idle('w')], kernel, { profile: noHp })
    expect(battle.member('w').equipmentInstances[0]!.attackerState!(battle.enemies.ids[0]!).lightConeConditionals).toEqual({ enemyHp50FuaBuff: false })
    expect(noCone.id).toBe('x')
  })
})
