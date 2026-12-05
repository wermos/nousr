import { describe, expect, it } from 'vitest'
import type { TurnInfo } from '../engine'
import type { Kit } from '../kits/kit'
import { DivinerOfDistantReach as Module } from './divinerOfDistantReach'
import type { SetPieces } from './equipment'
import { battleOf, instanceOf, memberOf, recordingKernel } from './setTestKit'

const SET = 'Diviner of Distant Reach'

/** An Elation character whose Elation Skill attacks once. */
const elationKit = (key: string): Kit => ({
  characterId: key,
  path: 'Elation',
  element: 'Physical',
  maxEnergy: 0,
  create: (battle) => {
    battle.elation.registerElationSkill(key, {
      use: () => battle.attack({ attacker: key, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] }),
    })
    return { actions: {}, attackerState: () => ({}), teammateState: () => ({}) }
  },
})

function setup(pieces: SetPieces = 4, wearerHasSkill = true) {
  const { kernel } = recordingKernel()
  const wearer = wearerHasSkill ? elationKit('w') : { ...elationKit('x'), create: () => ({ actions: {}, attackerState: () => ({}), teammateState: () => ({}) }) }
  const battle = battleOf([memberOf('w', wearer, { module: Module, pieces }), memberOf('t', elationKit('t'))], [], kernel)
  const own = () => instanceOf(battle, 'w', 1).attackerState!(battle.primary).setConditionals!
  const told = () => instanceOf(battle, 'w', 1).teammateState?.(battle.member('t'), battle.primary) ?? {}
  const instant = () => {
    battle.elation.grantAhaExtraTurn({ fixedPunchline: 10, source: 'test' })
    battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
  }
  return { battle, own, told, instant }
}

describe('Diviner of Distant Reach', () => {
  it('is the set Fribbels calls by name, with its set id', () => {
    expect(Module.name).toBe(SET)
    expect(Module.setId).toBe('130')
    expect(Module.type).toBe('relic')
  })

  it('4 pieces: off until the wearer\'s first Elation Skill, then on for the wearer and given to the team', () => {
    const { own, told, instant } = setup()
    expect(own()).toEqual({ [SET]: false })
    expect(told()).toEqual({})
    instant()
    expect(own()).toEqual({ [SET]: true })
    expect(told()).toEqual({ teamRelicSet: SET })
  })

  it('the first Elation Skill itself is priced with it', () => {
    const { battle, own, instant } = setup()
    const seen: boolean[] = []
    battle.timeline.bus.on('damageDealt', (d) => {
      if (d.attacker === 'w') seen.push(own()[SET] === true)
    })
    instant()
    expect(seen).toEqual([true])
  })

  it("another member's Elation Skill does not turn it on", () => {
    const { own, instant } = setup(4, false)
    instant()
    expect(own()).toEqual({ [SET]: false })
  })

  it('2 pieces: nothing', () => {
    const { own, told, instant } = setup(2)
    instant()
    expect(own()).toEqual({ [SET]: false })
    expect(told()).toEqual({})
  })
})
