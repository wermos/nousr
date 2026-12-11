import { describe, expect, it } from 'vitest'
import { PenaconyLandOfTheDreams as Module } from './penaconyLandOfTheDreams'
import { battleOf, byAttacker, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'

/**
 * Penacony, Land of the Dreams (set 312). Game text: 2 pieces: the wearer's ERR +5%; DMG +10% for all OTHER allies of the wearer's Type
 * (Fribbels' team ornament effect, which checks the Type itself; its own switch gives the wearer's memosprite the 10%). Config: removed
 * when the wearer dies. 'w' wears it; 'a' is a teammate.
 */

const SET = 'Penacony, Land of the Dreams'

function setup() {
  const { kernel, requests } = recordingKernel()
  const battle = battleOf([memberOf('w', scriptedKit('w'), { module: Module, pieces: 2 }), memberOf('a', scriptedKit('a'))], [idle('w'), idle('a')], kernel)
  return { battle, requests }
}

describe('Penacony, Land of the Dreams', () => {
  it('is the ornament Fribbels calls by name, with its set id', () => {
    expect(Module.name).toBe(SET)
    expect(Module.setId).toBe('312')
    expect(Module.type).toBe('ornament')
  })

  it("gives a teammate's hits the team ornament effect, and the wearer's own hits only its memosprite switch", () => {
    const t = setup()
    t.battle.member('a').instance.actions.basic!.use()
    t.battle.member('w').instance.actions.basic!.use()
    const mate = byAttacker(t.requests, 'a')
    expect(mate.length).toBeGreaterThan(0)
    for (const r of mate) expect(r.teammates.find((m) => m.characterId === 'w')!.teamOrnamentSet).toBe(SET)
    const own = byAttacker(t.requests, 'w')
    expect(own.length).toBeGreaterThan(0)
    for (const r of own) expect(r.setConditionals![SET]).toBe(true)
  })

  it('a downed wearer gives nothing (RemoveWhenCasterDead)', () => {
    const t = setup()
    t.battle.party.knockDown('w')
    t.battle.member('a').instance.actions.basic!.use()
    for (const r of byAttacker(t.requests, 'a')) expect(r.teammates.find((m) => m.characterId === 'w')!.teamOrnamentSet).toBeUndefined()
    const set = t.battle.member('w').equipmentInstances[1]!
    expect(set.attackerState!(t.battle.primary).setConditionals).toEqual({ [SET]: false })
  })
})
