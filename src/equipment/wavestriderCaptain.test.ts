import { describe, expect, it } from 'vitest'
import { battleOf, member } from './phainonTeamSets.testkit'
import { WAVESTRIDER_ATK, WavestriderCaptain } from './wavestriderCaptain'

const NAME = 'Wavestrider Captain'
const setup = (pieces: 2 | 4 = 4) => battleOf([member('w', { set: { module: WavestriderCaptain, pieces } }), member('a'), member('b')])

describe('Wavestrider Captain', () => {
  it('two allies\' abilities on the wearer, then its Ultimate: ATK +48% (the switch) for 1 turn; Help is spent', () => {
    const t = setup()
    t.use('a', 'skill', 'w')
    t.use('b', 'shield', 'w')
    t.use('w', 'ultimate', 'w')
    const atk = t.battle.timeline.modifiers.get('w', WAVESTRIDER_ATK)!
    expect(atk.turnsLeft).toBe(1)
    t.use('w', 'basic')
    expect(t.last('w').setConditionals).toEqual({ [NAME]: true })
    t.battle.timeline.modifiers.remove('w', WAVESTRIDER_ATK)
    t.use('w', 'ultimate', 'w')
    expect(t.battle.timeline.modifiers.has('w', WAVESTRIDER_ATK)).toBe(false)
  })

  it('one stack is not enough; abilities aimed elsewhere and the wearer\'s own give none; energy and team-wide abilities count', () => {
    const t = setup()
    t.use('a', 'skill', 'b')
    t.use('w', 'skill', 'w')
    t.use('a', 'skill', 'w')
    t.use('w', 'ultimate', 'w')
    expect(t.battle.timeline.modifiers.has('w', WAVESTRIDER_ATK)).toBe(false)
    t.use('a', 'energy', 'w')
    t.use('b', 'team')
    t.use('w', 'ultimate', 'w')
    expect(t.battle.timeline.modifiers.has('w', WAVESTRIDER_ATK)).toBe(true)
  })

  it('2 pieces: the switch is off', () => {
    const t = setup(2)
    t.use('a', 'skill', 'w')
    t.use('b', 'skill', 'w')
    t.use('w', 'ultimate', 'w')
    t.use('w', 'basic')
    expect(t.last('w').setConditionals).toEqual({ [NAME]: false })
  })
})
