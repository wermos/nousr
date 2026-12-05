import { describe, expect, it } from 'vitest'
import { setDeparted } from '../kits/allyAbilities'
import { ArcadiaOfWovenDreams } from './arcadiaOfWovenDreams'
import { battleOf, member } from './phainonTeamSets.testkit'

const NAME = 'Arcadia of Woven Dreams'
const set = { module: ArcadiaOfWovenDreams, pieces: 2 as const }

describe('Arcadia of Woven Dreams', () => {
  it('counts the ally targets on the field: 4 characters give 4 (Fribbels 0%)', () => {
    const t = battleOf([member('w', { set }), member('a'), member('b'), member('c')])
    t.use('w', 'basic')
    expect(t.last('w').setConditionals).toEqual({ [NAME]: 4 })
  })

  it('departed teammates leave the count (Phainon\'s transformation: 1); a downed one too; clamped at 1', () => {
    const t = battleOf([member('w', { set }), member('a'), member('b'), member('c')])
    for (const id of ['a', 'b', 'c']) setDeparted(t.battle, id, true)
    t.use('w', 'basic')
    expect(t.last('w').setConditionals).toEqual({ [NAME]: 1 })
    for (const id of ['a', 'b', 'c']) setDeparted(t.battle, id, false)
    t.battle.party.takeDamage('a', 1e9, 'x')
    t.use('w', 'basic')
    expect(t.last('w').setConditionals).toEqual({ [NAME]: 3 })
  })

  it('memosprites count, Demiurge does not', () => {
    const t = battleOf([member('w', { set }), member('a')])
    t.battle.addMemosprite({ id: 'a.ica', owner: 'a', name: 'ica', maxHp: 100, baseAggro: 1, takeTurn: () => {} })
    t.battle.addMemosprite({ id: 'a.demiurge', owner: 'a', name: 'demiurge', maxHp: 100, baseAggro: 1, takeTurn: () => {} })
    t.use('w', 'basic')
    expect(t.last('w').setConditionals).toEqual({ [NAME]: 3 })
  })
})
