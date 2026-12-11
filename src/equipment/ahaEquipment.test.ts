import { describe, expect, it } from 'vitest'
import type { Battle } from '../battle/battle'
import { ZERO_STATS } from '../kernel/testing'
import type { MemberSetup } from '../battle/battle'
import { GodsMomentOfJoy } from './godsMomentOfJoy'
import { battleOf, idle, memberOf, policyOf, recordingKernel, scriptedKit, type Step } from './setTestKit'
import { ECHO_COOLDOWN, UponTheFirstEchoOfAha } from './uponTheFirstEchoOfAha'

/** Aeon Aha's own gear (kit-aha): Upon the First Echo of "Aha" (23065) and God's Moment of Joy (329). */

describe('Upon the First Echo of "Aha" (23065)', () => {
  const wearer = (script: Step[], superimposition = 1): MemberSetup => ({
    ...memberOf('w', scriptedKit('w', script)),
    kernel: { unit: { characterId: 'w', lightConeId: '23065', eidolon: 0, superimposition }, build: memberOf('w', scriptedKit('w')).kernel.build },
    equipment: { lightCone: UponTheFirstEchoOfAha, sets: [] },
  })
  const on = (target: string) => (battle: Battle, self: string) => battle.targetAlly(self, target)
  /** The Punchline the team holds after each of the wearer's turns. */
  function play(script: Step[], superimposition = 1) {
    const { kernel } = recordingKernel()
    const battle = battleOf([wearer(script, superimposition), memberOf('a', scriptedKit('a'), undefined, { baseSpd: 1 })], [...policyOf('w', script), idle('a')], kernel)
    const after: number[] = []
    battle.timeline.bus.on('turnEnd', ({ unit }) => {
      if (unit === 'w') after.push(battle.elation.accumulatedPunchline)
    })
    battle.run()
    return { battle, after: after.slice(0, script.length) }
  }
  const skills = (n: number, target = 'a'): Step[] => Array.from({ length: n }, () => ({ use: 'skill' as const, effect: on(target), attack: false }))

  it('a Skill on another ally gives 10 Punchline (S1), then not on the next turn (the cooldown is 1 turn, counted from the next turn end)', () => {
    expect(play(skills(6)).after).toEqual([10, 10, 20, 20, 30, 30])
  })

  it('S5 gives 18', () => {
    expect(play(skills(3), 5).after).toEqual([18, 18, 36])
  })

  it('a Skill on the wearer, or a Basic ATK aimed at an ally, gives nothing', () => {
    expect(play(skills(2, 'w')).after).toEqual([0, 0])
    expect(play([{ use: 'basic', effect: on('a'), attack: false }]).after).toEqual([0])
  })

  it('the DEF ignore is off until the first trigger, then on for the wearer and every teammate for the battle', () => {
    const { kernel } = recordingKernel()
    const battle = battleOf([wearer(skills(1)), memberOf('a', scriptedKit('a'), undefined, { baseSpd: 1 })], [...policyOf('w', skills(1)), idle('a')], kernel)
    const lc = battle.member('w').equipmentInstances[0]!
    const state = () => [lc.attackerState!(battle.primary).lightConeConditionals?.teamDefPen, lc.teammateState!(battle.member('a'), battle.primary).lightConeConditionals?.teamDefPen]
    expect(state()).toEqual([false, false])
    battle.member('w').instance.actions.skill!.use()
    expect(state()).toEqual([true, true])
    expect(battle.timeline.modifiers.has('w', ECHO_COOLDOWN)).toBe(true)
  })

  it('refuses a superimposition outside 1-5', () => {
    const { kernel } = recordingKernel()
    expect(() => battleOf([wearer([], 6)], [idle('w')], kernel)).toThrow('superimposition must be 1 to 5, got 6')
  })
})

describe('God\'s Moment of Joy (329), 2 pieces', () => {
  function run(elation: number) {
    const { kernel } = recordingKernel(() => ({ ...ZERO_STATS, SPD: 100, elation }))
    const battle = battleOf([memberOf('w', scriptedKit('w'), { module: GodsMomentOfJoy, pieces: 2 }, { baseSpd: 100 })], [idle('w')], kernel)
    const moved: number[] = []
    battle.timeline.bus.on('gaugeChanged', (e) => {
      if (e.unit === 'w' && e.cause === 'advance') moved.push(e.before - e.after)
    })
    battle.run()
    return moved
  }

  it('is the ornament set Fribbels calls by name, with its set id', () => {
    expect([GodsMomentOfJoy.name, GodsMomentOfJoy.setId, GodsMomentOfJoy.type]).toEqual(['God\'s Moment of Joy', '329', 'ornament'])
  })

  it('advances the wearer 40% at battle start with Elation 40% or more, not below', () => {
    expect(run(0.4)).toEqual([4000])
    expect(run(1.2)).toEqual([4000])
    expect(run(0.399)).toEqual([])
  })
})
