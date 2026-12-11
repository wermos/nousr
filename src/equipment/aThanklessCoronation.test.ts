import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import { fakeResult } from '../kernel/testing'
import type { DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { AThanklessCoronation, ENERGY_ATK, ULT_ATK } from './aThanklessCoronation'
import { noBuild, profile } from './setTestKit'

// Text (docs/kit-text/23045.txt), S1: when using Ultimate, ATK +40%; with Max Energy >= 300 also 10% of Max Energy as energy and
// ATK +40% again, for 2 turns. A wearer with 360 Max Energy gets 36 energy, not scaled by Energy Regeneration Rate.

/** A wearer whose Ultimate pays its cost before it starts (as Saber's kit does), then reads its energy inside. */
const wearer = (maxEnergy: number, seen: number[]): Kit => ({
  characterId: 'w',
  path: 'Destruction',
  element: 'Wind',
  maxEnergy,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
      },
      ultimate: {
        kind: 'ultimate',
        canUse: () => false,
        use: () => {
          battle.party.setEnergy(self.key, 0)
          battle.performAction(self.key, 'ultimate', 'ultimate', () => seen.push(battle.party.get(self.key).energy))
        },
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

function setup(o: { maxEnergy?: number, superimposition?: number, energyRegen?: number } = {}) {
  const requests: DamageRequest[] = []
  const seen: number[] = []
  const battle = new Battle({
    members: [{
      key: 'w',
      kit: wearer(o.maxEnergy ?? 360, seen),
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1000, def: 1000, baseSpd: 100, ...(o.energyRegen !== undefined && { energyRegen: o.energyRegen }) },
      kernel: { unit: { characterId: 'w', lightConeId: '23045', eidolon: 0, superimposition: o.superimposition ?? 1 }, build: noBuild },
      equipment: { lightCone: AThanklessCoronation, sets: [] },
    }],
    policy: [{ unit: 'w', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 1, skillPoints: 3, techniques: false },
    kernel: { actionDamage: (r) => (requests.push(r), fakeResult({ BASIC: [{ damage: 1, scaling: 1 }] })) },
  })
  const use = (action: string) => battle.member('w').instance.actions[action]!.use()
  const last = () => requests.at(-1)!.attacker.lightConeConditionals
  let serial = 100
  const turnEnd = () => battle.timeline.modifiers.tick({ unit: 'w', serial: serial++, index: 1, at: 0, cycle: 1 }, 'turnEnd')
  return { battle, use, last, seen, turnEnd }
}

describe('A Thankless Coronation', () => {
  it('both ATK switches off until an Ultimate', () => {
    const t = setup()
    t.use('basic')
    expect(t.last()).toEqual({ ultAtkBoost: false, energyAtkBuff: false })
  })

  it('Max Energy 360: on the Ultimate, before its hits, 36 fixed energy (ERR 50% does not scale it) and both ATK +40%', () => {
    const t = setup({ energyRegen: 0.5 })
    t.use('ultimate')
    expect(t.seen).toEqual([36])
    t.use('basic')
    expect(t.last()).toEqual({ ultAtkBoost: true, energyAtkBuff: true })
  })

  it('Max Energy below 300 (240): only the first ATK +40%, no energy', () => {
    const t = setup({ maxEnergy: 240 })
    t.use('ultimate')
    expect(t.seen).toEqual([0])
    t.use('basic')
    expect(t.last()).toEqual({ ultAtkBoost: true, energyAtkBuff: false })
  })

  it('exactly 300 qualifies: 30 energy', () => {
    const t = setup({ maxEnergy: 300 })
    t.use('ultimate')
    expect(t.seen).toEqual([30])
  })

  it('both buffs last 2 of the wearer\'s turns', () => {
    const t = setup()
    t.use('ultimate')
    t.turnEnd()
    expect(t.battle.timeline.modifiers.has('w', ULT_ATK)).toBe(true)
    expect(t.battle.timeline.modifiers.has('w', ENERGY_ATK)).toBe(true)
    t.turnEnd()
    expect(t.battle.timeline.modifiers.has('w', ULT_ATK)).toBe(false)
    expect(t.battle.timeline.modifiers.has('w', ENERGY_ATK)).toBe(false)
  })

  it('refuses a superimposition outside 1..5', () => {
    expect(() => setup({ superimposition: 6 })).toThrow(/superimposition/)
  })
})
