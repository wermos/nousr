import { describe, expect, it } from 'vitest'
import type { Kit } from '../kits/kit'
import { battleOf, memberOf, recordingKernel } from './setTestKit'
import { TheWindSoaringValorous, valorousBuffId } from './windSoaringValorous'

const NAME = 'The Wind-Soaring Valorous'

/** `fua` is a follow-up of its own; `joint` is a follow-up of `other`'s in which it attacks too (a Joint ATK). */
const kit = (key: string, other?: string): Kit => ({
  characterId: key,
  path: 'Hunt',
  element: 'Wind',
  maxEnergy: 0,
  create: (battle) => {
    const hit = (attacker: string) => battle.attack({ attacker, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(key, 'basic', 'basic', () => hit(key)) },
        fua: { kind: 'skill', canUse: () => true, use: () => battle.performAction(key, 'fua', 'followUp', () => hit(key)) },
        joint: {
          kind: 'skill',
          canUse: () => true,
          use: () => battle.performAction(key, 'joint', 'followUp', () => {
            hit(key)
            if (other) hit(other)
          }),
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

function setup(pieces: 2 | 4) {
  const { kernel } = recordingKernel()
  const battle = battleOf(
    [memberOf('w', kit('w'), { module: TheWindSoaringValorous, pieces }), memberOf('t', kit('t', 'w'))],
    [{ unit: 'w', use: 'basic', when: [] }, { unit: 't', use: 'basic', when: [] }],
    kernel,
    { cycles: 2 },
  )
  const flag = () => battle.member('w').equipmentInstances[1]!.attackerState!(battle.primary).setConditionals![NAME]
  const act = (key: string) => battle.member(key).instance.actions
  return { battle, flag, act }
}

describe('The Wind-Soaring Valorous', () => {
  it('is the relic set Fribbels calls by name, with its set id', () => {
    expect(TheWindSoaringValorous.name).toBe(NAME)
    expect(TheWindSoaringValorous.setId).toBe('120')
    expect(TheWindSoaringValorous.type).toBe('relic')
  })

  it('2 pieces: the switch is off whatever happens', () => {
    const { flag, act } = setup(2)
    act('w').fua!.use()
    expect(flag()).toBe(false)
  })

  it('4 pieces: off until the wearer\'s follow-up, then on; not for a Basic ATK or a teammate\'s follow-up', () => {
    const { flag, act } = setup(4)
    expect(flag()).toBe(false)
    act('w').basic!.use()
    act('t').fua!.use()
    expect(flag()).toBe(false)
    act('w').fua!.use()
    expect(flag()).toBe(true)
  })

  it('a Joint follow-up the wearer attacks in counts', () => {
    const { flag, act } = setup(4)
    act('t').joint!.use()
    expect(flag()).toBe(true)
  })

  it('lasts 1 of the wearer\'s turns: through her next turn, gone after it', () => {
    const { battle, act } = setup(4)
    act('w').fua!.use()
    const seen: boolean[] = []
    battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'w') seen.push(battle.timeline.modifiers.has('w', valorousBuffId('w')))
    })
    battle.run()
    expect(seen.slice(0, 2)).toEqual([true, false])
  })
})
