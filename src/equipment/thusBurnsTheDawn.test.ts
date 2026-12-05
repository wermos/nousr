import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import { fakeResult } from '../kernel/testing'
import type { DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { profile, noBuild } from './setTestKit'
import { BLAZING_SUN, ThusBurnsTheDawn } from './thusBurnsTheDawn'

/** A wearer with an Ultimate, a Basic ATK and nothing else. */
const Wearer: Kit = {
  characterId: 'w',
  path: 'Destruction',
  element: 'Physical',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
      },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => {}) },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function setup(superimposition = 1) {
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [{
      key: 'w',
      kit: Wearer,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1000, def: 1000, baseSpd: 100 },
      kernel: { unit: { characterId: 'w', lightConeId: '23044', eidolon: 0, superimposition }, build: noBuild },
      equipment: { lightCone: ThusBurnsTheDawn, sets: [] },
    }],
    policy: [{ unit: 'w', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: { actionDamage: (r) => (requests.push(r), fakeResult({ BASIC: [{ damage: 1, scaling: 1 }] })) },
  })
  const last = () => requests.at(-1)!.attacker.lightConeConditionals
  return { battle, last }
}
const use = (t: ReturnType<typeof setup>, action: string) => t.battle.member('w').instance.actions[action]!.use()
const turn = (t: ReturnType<typeof setup>, extra: boolean) =>
  t.battle.timeline.bus.emit('turnStart', { unit: 'w', serial: 99, index: 1, at: 0, cycle: 1, ...(extra && { extra: true as const }) })

describe('Thus Burns the Dawn', () => {
  it('DEF ignore always on; Blazing Sun (dmgBuff) only after an Ultimate', () => {
    const t = setup()
    use(t, 'basic')
    expect(t.last()).toEqual({ defPen: true, dmgBuff: false })
    use(t, 'ultimate')
    expect(t.battle.timeline.modifiers.has('w', BLAZING_SUN)).toBe(true)
    use(t, 'basic')
    expect(t.last()).toEqual({ defPen: true, dmgBuff: true })
  })

  it('an extra turn keeps Blazing Sun; the wearer\'s own turn start removes it', () => {
    const t = setup()
    use(t, 'ultimate')
    turn(t, true)
    expect(t.battle.timeline.modifiers.has('w', BLAZING_SUN)).toBe(true)
    turn(t, false)
    expect(t.battle.timeline.modifiers.has('w', BLAZING_SUN)).toBe(false)
  })

  it('refuses a superimposition outside 1..5', () => {
    expect(() => setup(6)).toThrow(/superimposition/)
  })
})
