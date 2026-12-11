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

  // Data (Equip33.json Ability51261): `MRelic_126_Sub` on `OnBeforeSkillUse` of an `Ultra` skill with `_Layer` == 2 adds
  // `MRelic_126_Sub2` (ATK +48% = SkillRelic 126_4 [1], LifeTime 126_4 [2] = 1) and removes the Help. Fribbels' switch adds ATK% 0.48
  // (`sets/relics/WavestriderCaptain.ts`), so the Ultimate that spends 2 Help is itself priced with ATK +48%.
  it('the Ultimate that spends 2 Help is priced with the ATK +48% switch on (applied before its hits)', () => {
    const t = setup()
    t.use('a', 'skill', 'w')
    t.use('b', 'skill', 'w')
    t.use('w', 'ultimate_hit')
    expect(t.last('w').setConditionals).toEqual({ [NAME]: true })
    // All Help is spent: a second Ultimate right after finds none (the buff from the first is still on, so remove it first).
    t.battle.timeline.modifiers.remove('w', WAVESTRIDER_ATK)
    t.use('w', 'ultimate_hit')
    expect(t.last('w').setConditionals).toEqual({ [NAME]: false })
  })

  it('1 Help: the Ultimate gets nothing and the stack stays (a second Help then makes the next Ultimate count)', () => {
    const t = setup()
    t.use('a', 'skill', 'w')
    t.use('w', 'ultimate_hit')
    expect(t.last('w').setConditionals).toEqual({ [NAME]: false })
    expect(t.battle.timeline.modifiers.has('w', WAVESTRIDER_ATK)).toBe(false)
    t.use('b', 'skill', 'w')
    t.use('w', 'ultimate_hit')
    expect(t.last('w').setConditionals).toEqual({ [NAME]: true })
  })

  it('a teammate\'s Ultimate does not spend the wearer\'s Help (`OnBeforeSkillUse` is the modifier owner\'s own skill)', () => {
    const t = setup()
    t.use('a', 'skill', 'w')
    t.use('b', 'skill', 'w')
    t.use('a', 'ultimate', 'b')
    expect(t.battle.timeline.modifiers.has('w', WAVESTRIDER_ATK)).toBe(false)
    t.use('w', 'ultimate_hit')
    expect(t.last('w').setConditionals).toEqual({ [NAME]: true })
  })

  it('lifetime 1: on through the wearer\'s next turn, gone at that turn\'s end', () => {
    const t = setup()
    t.use('a', 'skill', 'w')
    t.use('b', 'skill', 'w')
    t.use('w', 'ultimate_hit')
    expect(t.battle.timeline.modifiers.get('w', WAVESTRIDER_ATK)!.turnsLeft).toBe(1)
    // A teammate's turn end does not count (the wearer's own turns are the clock).
    t.battle.timeline.modifiers.tick({ unit: 'a', serial: 100, index: 1, at: 0, cycle: 1 }, 'turnEnd')
    expect(t.battle.timeline.modifiers.has('w', WAVESTRIDER_ATK)).toBe(true)
    // The wearer's next turn ends: 1 turn is up. (Read the modifier, not the last request: a request with the same attacker state
    // as an earlier one is not priced again.)
    t.battle.timeline.modifiers.tick({ unit: 'w', serial: 101, index: 1, at: 0, cycle: 1 }, 'turnEnd')
    expect(t.battle.timeline.modifiers.has('w', WAVESTRIDER_ATK)).toBe(false)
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
