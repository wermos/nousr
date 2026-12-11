import { describe, expect, it } from 'vitest'
import { battleOf, member } from './phainonTeamSets.testkit'
import { TheForeverVictual } from './index'

/**
 * The Forever Victual (22005): "After the wearer uses Skill, increases ATK by 8%, stacking up to 3 times" (S5 16%). Fribbels' `atkStacks`
 * (0 to 3) is the stacks the wearer's Skills have given so far; the base ATK% is Fribbels' own.
 */

describe('The Forever Victual', () => {
  const stacksOf = (t: ReturnType<typeof battleOf>) => {
    t.use('w', 'basic')
    return t.last('w').attacker.lightConeConditionals!.atkStacks
  }

  it('starts at 0 stacks and gains 1 after each Skill of the wearer, up to 3, for the rest of the battle', () => {
    const t = battleOf([member('w', { cone: TheForeverVictual, superimposition: 5 }), member('x')])
    expect(stacksOf(t)).toBe(0)
    t.use('w', 'skill', 'x')
    expect(stacksOf(t)).toBe(1)
    t.use('w', 'shield', 'x')
    t.use('w', 'energy', 'x')
    expect(stacksOf(t)).toBe(3)
    t.use('w', 'skill', 'x')
    expect(stacksOf(t)).toBe(3)
  })

  it('the Skill that gives a stack is not priced with it; Basic ATK, Ultimate and a teammate\'s Skill give none', () => {
    const t = battleOf([member('w', { cone: TheForeverVictual }), member('x')])
    t.use('w', 'ultimate', 'x')
    t.use('x', 'skill', 'w')
    expect(stacksOf(t)).toBe(0)
    // A Skill priced inside its own action sees the stacks from before it.
    let during: unknown
    t.battle.timeline.bus.on('actionStarted', (a) => {
      if (a.actor === 'w' && a.kind === 'skill') during = t.battle.member('w').equipmentInstances[0]!.attackerState!('enemy1' as never).lightConeConditionals!.atkStacks
    })
    t.use('w', 'skill', 'x')
    expect(during).toBe(0)
    expect(stacksOf(t)).toBe(1)
  })

  it('refuses a superimposition outside 1 to 5', () => {
    expect(() => battleOf([member('w', { cone: TheForeverVictual, superimposition: 6 })])).toThrow(/superimposition must be 1 to 5/)
  })
})
