import { describe, expect, it } from 'vitest'
import { AGroundedAscent, HYMN } from './aGroundedAscent'
import { battleOf, member } from './phainonTeamSets.testkit'

const setup = (superimposition = 1) =>
  battleOf([member('w', { cone: AGroundedAscent, superimposition }), member('a'), member('b')])
const stacks = (t: ReturnType<typeof setup>, id: string) => t.battle.timeline.modifiers.get(id, HYMN)?.stacks ?? 0

describe('A Grounded Ascent', () => {
  it('a Skill or Ultimate on one ally: Hymn on it (3 turns, up to 3), 6 energy, a Skill Point every second use', () => {
    const t = setup()
    const sp = t.battle.skillPoints
    t.use('w', 'skill', 'a')
    expect(stacks(t, 'a')).toBe(1)
    expect(t.battle.timeline.modifiers.get('a', HYMN)!.turnsLeft).toBe(3)
    expect(t.battle.party.get('w').energy).toBeCloseTo(6, 9)
    expect(t.battle.skillPoints).toBe(sp)
    t.use('w', 'ultimate', 'a')
    expect(t.battle.skillPoints).toBe(sp + 1)
    t.use('w', 'skill', 'a')
    t.use('w', 'skill', 'a')
    expect(stacks(t, 'a')).toBe(3)
    expect(t.battle.party.get('w').energy).toBeCloseTo(24, 9)
  })

  it('the kernel switch dmgBuffStacks follows the attacker\'s own stacks', () => {
    const t = setup()
    t.use('w', 'skill', 'a')
    t.use('w', 'skill', 'a')
    t.use('a', 'basic')
    const w = t.last('a').teammates.find((m) => m.characterId === 'w')!
    expect(w.lightConeConditionals).toEqual({ dmgBuffStacks: 2 })
    t.use('b', 'basic')
    expect(t.last('b').teammates.find((m) => m.characterId === 'w')!.lightConeConditionals).toEqual({ dmgBuffStacks: 0 })
    t.use('w', 'basic')
    expect(t.last('w').attacker.lightConeConditionals).toEqual({ dmgBuffStacks: 0 })
  })

  it('an ability on several allies, a Basic ATK, or another ally\'s Skill gives nothing; on the wearer itself it does', () => {
    const t = setup()
    t.use('w', 'team')
    t.use('w', 'basic')
    t.use('a', 'skill', 'b')
    expect(stacks(t, 'a') + stacks(t, 'b')).toBe(0)
    t.use('w', 'skill', 'w')
    expect(stacks(t, 'w')).toBe(1)
  })

  it('S5: 8 energy', () => {
    const t = setup(5)
    t.use('w', 'skill', 'a')
    expect(t.battle.party.get('w').energy).toBeCloseTo(8, 9)
  })
})
