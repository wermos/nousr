import { describe, expect, it } from 'vitest'
import type { MemberSetup } from '../battle/battle'
import { PrisonerInDeepConfinement } from './prisonerInDeepConfinement'
import { byAttacker, battleOf, idle, memberOf, profile, recordingKernel, scriptedKit } from './setTestKit'
import { TrendOfTheUniversalMarket } from './trendOfTheUniversalMarket'

/**
 * Prisoner in Deep Confinement (set 116), 4 pieces. Config `MRelic_116_DamageUp_Dot`: the defender's modifiers flagged STAT_DOT,
 * counted up to 3, each 6% DEF ignore. Fribbels' menu `valuePrisonerInDeepConfinement` 0 to 3. 'w' wears it; 't' wears Trend of the
 * Universal Market, whose Burn is the one DoT NouSR applies.
 */

const NAME = 'Prisoner in Deep Confinement'

function setup(pieces: 2 | 4 = 4) {
  const { kernel, requests } = recordingKernel()
  const t: MemberSetup = { ...memberOf('t', scriptedKit('t')), equipment: { lightCone: TrendOfTheUniversalMarket, sets: [] } }
  const battle = battleOf([memberOf('w', scriptedKit('w'), { module: PrisonerInDeepConfinement, pieces }), t], [idle('w'), idle('t')], kernel)
  const value = () => battle.member('w').equipmentInstances[1]!.attackerState?.(battle.primary).setConditionals?.[NAME]
  const dot = (i: number, chance = 1) => battle.applyDebuff({ id: `test.dot${i}`, target: battle.primary, source: 'o', flags: ['STAT_DOT'], chance })
  return { battle, requests, value, dot }
}

describe('Prisoner in Deep Confinement', () => {
  it('counts the DoTs on the enemy: 0, 1, 2, 3, and 3 with 4 (the cap); a debuff that is not a DoT does not count', () => {
    const t = setup()
    expect(t.value()).toBe(0)
    t.battle.applyDebuff({ id: 'test.def', target: t.battle.primary, source: 'o', flags: ['STAT_DefenceDown'] })
    expect(t.value()).toBe(0)
    for (const n of [1, 2, 3]) {
      t.dot(n)
      expect(t.value()).toBe(n)
    }
    t.dot(4)
    expect(t.value()).toBe(3)
  })

  it('a DoT present with chance 0.5 is priced in both states: one request at 0, one at 1', () => {
    const t = setup()
    t.dot(1, 0.5)
    t.battle.member('w').instance.actions.basic!.use()
    expect(byAttacker(t.requests, 'w').map((r) => r.setConditionals?.[NAME]).sort()).toEqual([0, 1])
  })

  it("Trend of the Universal Market's Burn (MCommon_DOT_Burn) is a DoT: an attack on its wearer makes the count 1", () => {
    const t = setup()
    const attack = profile.attacks[0]!.id
    t.battle.timeline.bus.emit('allyHit', { unit: 't', enemy: t.battle.primary, attack, hits: 1, damage: 0 })
    expect(t.battle.timeline.modifiers.get(t.battle.primary, 'lightcone.21016.burn:t')?.flags).toEqual(['STAT_DOT'])
    expect(t.value()).toBe(1)
  })

  it('2 pieces: nothing supplied', () => {
    const t = setup(2)
    t.dot(1)
    expect(t.value()).toBeUndefined()
  })
})
