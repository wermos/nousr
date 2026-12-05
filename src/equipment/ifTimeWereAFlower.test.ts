import { describe, expect, it } from 'vitest'
import type { MemberSetup } from '../battle/battle'
import type { Kit } from '../kits/kit'
import { IfTimeWereAFlower, presageId } from './ifTimeWereAFlower'
import { battleOf, noBuild, recordingKernel } from './setTestKit'

/** `fua` is a follow-up of its own; `joint` a follow-up of `other`'s in which it attacks too. */
const kit = (key: string, other?: string): Kit => ({
  characterId: key,
  path: 'Harmony',
  element: 'Quantum',
  maxEnergy: 120,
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

const member = (key: string, wearing: boolean, energyRegen = 0, superimposition = 1, other?: string): MemberSetup => ({
  key,
  kit: kit(key, other),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: 100, energyRegen },
  kernel: { unit: { characterId: key, lightConeId: '23038', eidolon: 0, superimposition }, build: noBuild },
  ...(wearing && { equipment: { lightCone: IfTimeWereAFlower, sets: [] } }),
})

function setup(energyRegen = 0, superimposition = 1) {
  const { kernel } = recordingKernel()
  const battle = battleOf(
    [member('w', true, energyRegen, superimposition), member('t', false, 0, 1, 'w')],
    [{ unit: 'w', use: 'basic', when: [] }, { unit: 't', use: 'basic', when: [] }],
    kernel,
    { cycles: 3, start: { energy: 0, skillPoints: 3, techniques: false } },
  )
  const instance = () => battle.member('w').equipmentInstances[0]!
  const own = () => instance().attackerState!(battle.primary).lightConeConditionals!.presage
  const told = () => instance().teammateState!(battle.member('t'), battle.primary).lightConeConditionals!.presage
  const act = (key: string) => battle.member(key).instance.actions
  const energy = () => battle.party.get('w').energy
  return { battle, own, told, act, energy }
}

describe('If Time Were a Flower', () => {
  it('is the light cone Fribbels calls 23038', () => {
    expect(IfTimeWereAFlower.id).toBe('23038')
    expect(IfTimeWereAFlower.name).toBe('If Time Were a Flower')
  })

  it('entering battle: 21 energy (ERR-scaled) and Presage, for her and her teammates', () => {
    const { own, told, energy } = setup(0.2)
    expect(energy()).toBeCloseTo(25.2, 12)
    expect(own()).toBe(true)
    expect(told()).toBe(true)
  })

  it('Presage from the start lasts 2 of her turns', () => {
    const { battle } = setup()
    const seen: boolean[] = []
    battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'w') seen.push(battle.timeline.modifiers.has('w', presageId('w')))
    })
    battle.run()
    expect(seen.slice(0, 3)).toEqual([true, true, false])
  })

  it('her follow-up (or a Joint one she attacks in): +12 energy and Presage back to 2 turns; not a Basic ATK or a teammate\'s follow-up', () => {
    const { battle, act, energy } = setup()
    battle.timeline.modifiers.remove('w', presageId('w'))
    act('w').basic!.use()
    act('t').fua!.use()
    expect(battle.timeline.modifiers.has('w', presageId('w'))).toBe(false)
    expect(energy()).toBe(21)
    act('w').fua!.use()
    expect(energy()).toBe(33)
    expect(battle.timeline.modifiers.get('w', presageId('w'))?.turnsLeft).toBe(2)
    battle.timeline.modifiers.remove('w', presageId('w'))
    act('t').joint!.use()
    expect(energy()).toBe(45)
    expect(battle.timeline.modifiers.has('w', presageId('w'))).toBe(true)
  })

  it('refuses a superimposition outside 1 to 5', () => {
    expect(() => setup(0, 6)).toThrow(/superimposition/)
  })
})
