import { describe, expect, it } from 'vitest'
import type { MemberSetup } from '../battle/battle'
import { MEMORIES_ENERGY, MemoriesOfThePast } from './memoriesOfThePast'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import type { Step } from './setTestKit'

/**
 * Memories of the Past (21004). Game text (S1; S3 is the account's): when the wearer attacks, it regenerates 4 [6] Energy, once per
 * turn. Config: `ModifySPNew AddValue` (Energy Regeneration Rate applies), the once-per-turn flag cleared at every unit's turn end.
 * 'w' wears it (Max Energy 120, Energy Regeneration Rate +19.4%), 'a' is a teammate.
 */

const ERR = 0.194

function setup(s = 3, script: Step[] = []) {
  const { kernel } = recordingKernel()
  const base = memberOf('w', scriptedKit('w', script, 120))
  const w: MemberSetup = {
    ...base,
    stats: { ...base.stats, energyRegen: ERR },
    kernel: { ...base.kernel, unit: { ...base.kernel.unit, lightConeId: '21004', superimposition: s } },
    equipment: { lightCone: MemoriesOfThePast, sets: [] },
  }
  const battle = battleOf([w, memberOf('a', scriptedKit('a'))], [idle('w'), idle('a')], kernel, { start: { energy: 0, skillPoints: 3, techniques: false } })
  const use = (who: string, what: 'basic' | 'skill' | 'ultimate') => battle.member(who).instance.actions[what]!.use()
  const energy = () => battle.party.get('w').energy
  const endTurn = (unit: string) => battle.timeline.bus.emit('turnEnd', { unit, serial: 1, index: 1, at: 0, cycle: 1 })
  return { battle, use, energy, endTurn }
}

describe('Memories of the Past', () => {
  it('an attack gives 6 x 1.194 = 7.164 Energy (S3), once until a turn ends', () => {
    const t = setup()
    t.use('w', 'basic')
    expect(t.energy()).toBeCloseTo(6 * (1 + ERR), 12)
    t.use('w', 'basic')
    expect(t.energy()).toBeCloseTo(6 * (1 + ERR), 12)
    expect(MEMORIES_ENERGY).toEqual([4, 5, 6, 7, 8])
  })

  it("any unit's turn end re-arms it", () => {
    const t = setup()
    t.use('w', 'basic')
    t.endTurn('a')
    t.use('w', 'basic')
    expect(t.energy()).toBeCloseTo(12 * (1 + ERR), 12)
  })

  it('an action that hits no enemy gives nothing; a teammate attacking gives nothing', () => {
    const t = setup(3, [{ use: 'skill', attack: false }])
    t.use('w', 'skill')
    t.use('a', 'basic')
    expect(t.energy()).toBe(0)
    // The non-attack did not use up the turn's trigger.
    t.use('w', 'basic')
    expect(t.energy()).toBeCloseTo(6 * (1 + ERR), 12)
  })

  it('S1 gives 4 x 1.194; S5 8 x 1.194', () => {
    const s1 = setup(1)
    s1.use('w', 'basic')
    expect(s1.energy()).toBeCloseTo(4 * (1 + ERR), 12)
    const s5 = setup(5)
    s5.use('w', 'basic')
    expect(s5.energy()).toBeCloseTo(8 * (1 + ERR), 12)
  })

  it('in a run, every turn of the wearer that attacks gives the Energy once', () => {
    const t = setup()
    // Energy gained inside each of the wearer's turns (the energy from being hit comes in the enemies' turns).
    const perTurn: { before: number, gained: number }[] = []
    let atStart = 0
    t.battle.timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === 'w') atStart = t.energy()
    })
    t.battle.timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit === 'w') perTurn.push({ before: atStart, gained: t.energy() - atStart })
    })
    t.battle.run()
    expect(perTurn.length).toBeGreaterThan(10)
    // Basic ATK only, and the scripted kit gives no Energy of its own: 6 x 1.194 per turn, cut by the 120 cap.
    for (const { before, gained } of perTurn) expect(gained).toBeCloseTo(Math.min(6 * (1 + ERR), 120 - before), 9)
  })
})
