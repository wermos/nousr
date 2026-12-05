import { describe, expect, it } from 'vitest'
import type { MemberSetup } from '../battle/battle'
import type { Kit } from '../kits/kit'
import { cadenzaId, FlowingNightglow } from './flowingNightglow'
import { battleOf, noBuild, recordingKernel } from './setTestKit'

/** A wearer and a teammate with Basic ATK (attacks), `additional` (Additional DMG only), `buff` (no attack) and an Ultimate (no attack). */
const kit = (key: string): Kit => ({
  characterId: key,
  path: 'Harmony',
  element: 'Physical',
  maxEnergy: 100,
  create: (battle) => {
    const act = (name: string, kind: 'basic' | 'skill' | 'ultimate', body: () => void) => ({
      kind,
      canUse: () => true,
      use: () => battle.performAction(key, name, kind, body),
    })
    return {
      actions: {
        basic: act('basic', 'basic', () => battle.attack({ attacker: key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
        additional: act('additional', 'skill', () =>
          battle.attack({ attacker: key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, additional: true }] })),
        buff: act('buff', 'skill', () => {}),
        ultimate: act('ultimate', 'ultimate', () => battle.party.setEnergy(key, 0)),
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

const member = (key: string, superimposition = 1, wearing = true, energyRegen = 0.1): MemberSetup => ({
  key,
  kit: kit(key),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: 100, energyRegen },
  kernel: { unit: { characterId: key, lightConeId: '23026', eidolon: 0, superimposition }, build: noBuild },
  ...(wearing && { equipment: { lightCone: FlowingNightglow, sets: [] } }),
})

function setup(superimposition = 1) {
  const { kernel } = recordingKernel()
  const battle = battleOf([member('w', superimposition), member('t', 1, false)], [], kernel)
  const act = (key: string) => battle.member(key).instance.actions
  const own = () => battle.member('w').equipmentInstances[0]!.attackerState!(battle.primary).lightConeConditionals!
  const told = () => battle.member('w').equipmentInstances[0]!.teammateState!(battle.member('t'), battle.primary).lightConeConditionals!
  const err = () => battle.party.get('w').energyRegen
  return { battle, act, own, told, err }
}

describe('Flowing Nightglow', () => {
  it('is the light cone Fribbels calls 23026', () => {
    expect(FlowingNightglow.id).toBe('23026')
    expect(FlowingNightglow.name).toBe('Flowing Nightglow')
  })

  it('one Cantillation stack per ally attack (the wearer\'s own included), capped at 5, each +3% ERR on the party', () => {
    const { act, own, err } = setup()
    expect(own()).toEqual({ cantillationStacks: 0, cadenzaActive: false })
    act('t').basic!.use()
    expect(own().cantillationStacks).toBe(1)
    expect(err()).toBeCloseTo(0.13, 12)
    act('w').basic!.use()
    expect(own().cantillationStacks).toBe(2)
    for (let i = 0; i < 5; i++) act('t').basic!.use()
    expect(own().cantillationStacks).toBe(5)
    expect(err()).toBeCloseTo(0.25, 12)
  })

  it('no stack for an action that is only Additional DMG, or that does not attack', () => {
    const { act, own } = setup()
    act('t').additional!.use()
    act('t').buff!.use()
    expect(own().cantillationStacks).toBe(0)
  })

  it('S5: 5% ERR per stack', () => {
    const { act, err } = setup(5)
    act('t').basic!.use()
    act('t').basic!.use()
    expect(err()).toBeCloseTo(0.2, 12)
  })

  it('the Ultimate removes the stacks (ERR back to the build\'s) and gives Cadenza to her and to the team for 1 of her turns', () => {
    const { battle, act, own, told, err } = setup()
    act('t').basic!.use()
    act('t').basic!.use()
    expect(told()).toEqual({ cadenzaActive: false })
    act('w').ultimate!.use()
    expect(own()).toEqual({ cantillationStacks: 0, cadenzaActive: true })
    expect(told()).toEqual({ cadenzaActive: true })
    expect(err()).toBeCloseTo(0.1, 12)
    expect(battle.timeline.modifiers.get('w', cadenzaId('w'))?.duration).toMatchObject({ turns: 1, tick: 'turnEnd' })
    // A teammate's Ultimate does nothing to it.
    act('t').basic!.use()
    act('t').ultimate!.use()
    expect(own().cantillationStacks).toBe(1)
  })

  it('Cadenza ends with the end of her next turn', () => {
    const { kernel } = recordingKernel()
    const battle = battleOf([member('w'), member('t', 1, false)], [{ unit: 'w', use: 'basic', when: [] }, { unit: 't', use: 'basic', when: [] }], kernel, { cycles: 2 })
    battle.member('w').instance.actions.ultimate!.use()
    const seen: boolean[] = []
    battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'w') seen.push(battle.timeline.modifiers.has('w', cadenzaId('w')))
    })
    battle.run()
    // Her first turn after the Ultimate still has it; the one after does not.
    expect(seen.slice(0, 2)).toEqual([true, false])
  })

  it("Cadenza's all-allies DMG +24% (S5 +40%) reaches the wearer's own price: injected while she holds it, as Fribbels gives it to teammates only", () => {
    for (const [s, value] of [[1, 0.24], [3, 0.32], [5, 0.4]] as const) {
      const { kernel, requests } = recordingKernel()
      const battle = battleOf([member('w', s), member('t', 1, false)], [], kernel)
      const state = () => battle.member('w').equipmentInstances[0]!.attackerState!(battle.primary)
      expect(state()).not.toHaveProperty('injectedBuffs')
      battle.member('w').instance.actions.ultimate!.use()
      expect(state().injectedBuffs).toEqual([{ stat: 'DMG_PERCENT', value, target: 'self', label: 'Flowing Nightglow Cadenza (wearer)' }])
      // In her request; not in the teammate's (Fribbels gives the teammate the boost through the cadenzaActive switch).
      battle.member('w').instance.actions.basic!.use()
      expect(requests.at(-1)!.injectedBuffs).toEqual(state().injectedBuffs)
      battle.member('t').instance.actions.basic!.use()
      expect(requests.at(-1)!.injectedBuffs).toBeUndefined()
      expect(requests.at(-1)!.teammates[0]!.lightConeConditionals).toEqual({ cadenzaActive: true })
      // Gone with Cadenza.
      battle.timeline.modifiers.remove('w', cadenzaId('w'))
      expect(state()).not.toHaveProperty('injectedBuffs')
    }
  })

  it('refuses a superimposition outside 1 to 5', () => {
    const { kernel } = recordingKernel()
    expect(() => battleOf([member('w', 6)], [], kernel)).toThrow(/superimposition/)
  })
})
