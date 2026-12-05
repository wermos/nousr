import { describe, expect, it } from 'vitest'
import type { Battle } from '../battle/battle'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import { SprightlyVonwacq } from './sprightlyVonwacq'

function advances(battle: Battle, unit: string): number[] {
  const moved: number[] = []
  battle.timeline.bus.on('gaugeChanged', (e) => {
    if (e.unit === unit && e.cause === 'advance') moved.push(e.before - e.after)
  })
  return moved
}

const run = (stats: { baseSpd: number, spdFlat?: number }, pieces: 2 | 4 = 2) => {
  const { kernel } = recordingKernel()
  const battle = battleOf([memberOf('w', scriptedKit('w'), { module: SprightlyVonwacq, pieces }, stats)], [idle('w')], kernel)
  const moved = advances(battle, 'w')
  let gaugeAtStart = -1
  battle.timeline.bus.on('battleStart', () => {
    gaugeAtStart = battle.timeline.gauge('w')
  }, { priority: -100 })
  battle.run()
  return { moved, gaugeAtStart }
}

describe('Sprightly Vonwacq', () => {
  it('is the ornament set Fribbels calls by name, with its set id', () => {
    expect(SprightlyVonwacq.name).toBe('Sprightly Vonwacq')
    expect(SprightlyVonwacq.setId).toBe('308')
    expect(SprightlyVonwacq.type).toBe('ornament')
  })

  it('advances the wearer 40% when the battle starts, with SPD 120 or more (base and flat SPD)', () => {
    expect(run({ baseSpd: 100, spdFlat: 20 })).toEqual({ moved: [4000], gaugeAtStart: 6000 })
    expect(run({ baseSpd: 134 }).moved[0]).toBeCloseTo(4000, 9)
  })

  it('does nothing below 120 SPD', () => {
    expect(run({ baseSpd: 100, spdFlat: 19.9 }).moved).toEqual([])
  })

  it('supplies no conditional (the ERR is a stat Fribbels adds)', () => {
    const { kernel } = recordingKernel()
    const battle = battleOf([memberOf('w', scriptedKit('w'), { module: SprightlyVonwacq, pieces: 2 }, { baseSpd: 130 })], [idle('w')], kernel)
    const instance = battle.member('w').equipmentInstances[1]!
    expect(instance.attackerState).toBeUndefined()
    expect(instance.teammateState).toBeUndefined()
  })
})
