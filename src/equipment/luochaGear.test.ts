import { describe, expect, it } from 'vitest'
import type { Battle, MemberSetup } from '../battle/battle'
import type { LightConeModule } from './equipment'
import { PasserbyOfWanderingCloud } from './passerbyOfWanderingCloud'
import { PerfectTiming } from './perfectTiming'
import { QuidProQuo } from './quidProQuo'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'

/** Luocha's gear on the two accounts: Quid Pro Quo (21021), Perfect Timing (21014), Passerby of Wandering Cloud (101). */

function withCone(key: string, cone: LightConeModule, superimposition: number, stats: Partial<MemberSetup['stats']> = {}): MemberSetup {
  const m = memberOf(key, scriptedKit(key, [], 100), undefined, stats)
  return { ...m, kernel: { ...m.kernel, unit: { ...m.kernel.unit, superimposition } }, equipment: { lightCone: cone, sets: [] } }
}

/** Steps the timeline until `unit`'s next turn has started (its turn is empty). */
function untilTurnOf(battle: Battle, unit: string): void {
  for (let seen = false, i = 0; !seen && i < 100; i++) {
    battle.timeline.step((turn) => {
      if (turn.unit === unit) seen = true
    })
  }
}

describe('Quid Pro Quo', () => {
  /** w wears it; x at 20 Energy, y at 49.9 (ERR 19.4%), z at exactly 50% (not "lower than"): all Max Energy 100. */
  function setup(superimposition: number) {
    const { kernel } = recordingKernel()
    const members = [
      withCone('w', QuidProQuo, superimposition),
      memberOf('x', scriptedKit('x', [], 100)),
      memberOf('y', scriptedKit('y', [], 100), undefined, { energyRegen: 0.194 }),
      memberOf('z', scriptedKit('z', [], 100)),
    ]
    const battle = battleOf(members, ['w', 'x', 'y', 'z'].map(idle), kernel)
    const set = (energies: Record<string, number>) => {
      for (const [key, e] of Object.entries(energies)) battle.party.setEnergy(key, e)
    }
    const energy = (key: string) => battle.party.get(key).energy
    return { battle, set, energy }
  }

  it('S5: at the start of the wearer\'s turn, 16 Energy shared by the allies under 50% (8 each, x ERR), none to the wearer or at 50%', () => {
    const { battle, set, energy } = setup(5)
    set({ w: 0, x: 20, y: 49.9, z: 50 })
    untilTurnOf(battle, 'w')
    expect(energy('x')).toBeCloseTo(28, 9)
    expect(energy('y')).toBeCloseTo(49.9 + 8 * 1.194, 9)
    expect(energy('z')).toBeCloseTo(50, 9)
    expect(energy('w')).toBe(0)
  })

  it('S1: 8 Energy; one ally eligible takes it all; a downed ally is not eligible', () => {
    const { battle, set, energy } = setup(1)
    set({ x: 20, y: 60, z: 10 })
    battle.party.knockDown('z')
    untilTurnOf(battle, 'w')
    expect(energy('x')).toBeCloseTo(28, 9)
    expect(energy('y')).toBeCloseTo(60, 9)
  })

  it('nothing on another unit\'s turn; nobody eligible, nothing', () => {
    const { battle, set, energy } = setup(5)
    set({ x: 20, y: 60, z: 60 })
    untilTurnOf(battle, 'w')
    expect(energy('x')).toBeCloseTo(36, 9)
    untilTurnOf(battle, 'x')
    expect(energy('x')).toBeCloseTo(36, 9)
    set({ x: 60 })
    untilTurnOf(battle, 'w')
    expect([energy('x'), energy('y'), energy('z')]).toEqual([60, 60, 60])
  })

  it('refuses a superimposition outside 1 to 5', () => {
    expect(() => setup(6)).toThrow(/Quid Pro Quo: superimposition/)
  })
})

describe('Perfect Timing', () => {
  it('sends Fribbels\' RES-to-Outgoing-Healing conversion on, as the wearer only', () => {
    const { kernel } = recordingKernel()
    const battle = battleOf([withCone('w', PerfectTiming, 5)], [idle('w')], kernel)
    const instance = battle.member('w').equipmentInstances[0]!
    expect(instance.attackerState?.(battle.primary)).toEqual({ lightConeConditionals: { resToHealingBoost: true } })
    expect(instance.teammateState).toBeUndefined()
  })

  it('refuses a superimposition outside 1 to 5', () => {
    const { kernel } = recordingKernel()
    expect(() => battleOf([withCone('w', PerfectTiming, 0)], [idle('w')], kernel)).toThrow(/Perfect Timing: superimposition/)
  })
})

describe('Passerby of Wandering Cloud', () => {
  const start = (pieces: 2 | 4, downed = false) => {
    const { kernel } = recordingKernel()
    const battle = battleOf([memberOf('w', scriptedKit('w'), { module: PasserbyOfWanderingCloud, pieces }), memberOf('o', scriptedKit('o'))], [idle('w'), idle('o')], kernel)
    if (downed) battle.party.knockDown('w')
    let atStart = -1
    battle.timeline.bus.on('battleStart', () => {
      atStart = battle.skillPoints
    }, { priority: -100 })
    battle.timeline.step(() => undefined)
    return atStart
  }

  it('is the relic set Fribbels calls by name, with its set id', () => {
    expect(PasserbyOfWanderingCloud.name).toBe('Passerby of Wandering Cloud')
    expect(PasserbyOfWanderingCloud.setId).toBe('101')
    expect(PasserbyOfWanderingCloud.type).toBe('relic')
  })

  it('4 pieces: +1 Skill Point when the battle starts (3 -> 4); 2 pieces: none (its Outgoing Healing is Fribbels\')', () => {
    expect(start(4)).toBe(4)
    expect(start(2)).toBe(3)
  })

  it('4 pieces on a downed wearer: none', () => {
    expect(start(4, true)).toBe(3)
  })

  it('supplies no conditional', () => {
    const { kernel } = recordingKernel()
    const battle = battleOf([memberOf('w', scriptedKit('w'), { module: PasserbyOfWanderingCloud, pieces: 4 })], [idle('w')], kernel)
    const instance = battle.member('w').equipmentInstances[1]!
    expect(instance.attackerState).toBeUndefined()
    expect(instance.teammateState).toBeUndefined()
  })
})
