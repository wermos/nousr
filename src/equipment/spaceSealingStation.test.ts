import { describe, expect, it } from 'vitest'
import { ZERO_STATS } from '../kernel/testing'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import { SpaceSealingStation } from './spaceSealingStation'

/**
 * Space Sealing Station (set 301). Fribbels adds both ATK parts itself (the extra 12% from its own SPD >= 120 check on the kernel's SPD),
 * so the module supplies nothing and only stops a run where the timeline's SPD and the kernel's disagree about 120.
 */

function run(timelineSpd: number, kernelSpd: number, before?: (b: ReturnType<typeof battleOf>) => void) {
  const { kernel } = recordingKernel((r) => (r.attacker.characterId === 'w' ? { ...ZERO_STATS, SPD: kernelSpd } : undefined))
  const w = memberOf('w', scriptedKit('w'), { module: SpaceSealingStation, pieces: 2 }, { baseSpd: timelineSpd })
  const battle = battleOf([w, memberOf('o', scriptedKit('o'), undefined, { baseSpd: 100 })], [idle('w'), idle('o')], kernel)
  before?.(battle)
  return () => battle.run()
}

describe('Space Sealing Station', () => {
  it('is the ornament Fribbels calls by name, with its set id', () => {
    expect([SpaceSealingStation.name, SpaceSealingStation.setId, SpaceSealingStation.type]).toEqual(['Space Sealing Station', '301', 'ornament'])
  })

  it('supplies no conditional (Fribbels decides on the kernel SPD)', () => {
    const { kernel } = recordingKernel()
    const battle = battleOf([memberOf('w', scriptedKit('w'), { module: SpaceSealingStation, pieces: 2 })], [idle('w')], kernel)
    expect(battle.member('w').equipmentInstances[1]!.attackerState).toBeUndefined()
  })

  it('runs when the two SPDs agree: both 130, both 100, both exactly 120', () => {
    expect(run(130, 130)).not.toThrow()
    expect(run(100, 100)).not.toThrow()
    expect(run(120, 120)).not.toThrow()
  })

  it('exactly 120 counts as reached ("120 or higher"): timeline 120 with kernel 121 runs, timeline 120 with kernel 119 stops', () => {
    expect(run(120, 121)).not.toThrow()
    expect(run(120, 119)).toThrow(/different sides of the 120 SPD threshold/)
  })

  it('stops when they fall on different sides of 120 (timeline 125, kernel 119.9), either way round', () => {
    expect(run(125, 119.9)).toThrow(/Space Sealing Station on w: the timeline has w at SPD 125\.00 and the kernel at 119\.90/)
    expect(run(119, 121)).toThrow(/different sides of the 120 SPD threshold/)
  })

  it('checks nothing for a downed wearer', () => {
    expect(run(125, 100, (b) => b.party.knockDown('w'))).not.toThrow()
  })
})
