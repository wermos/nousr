import { describe, expect, it } from 'vitest'
import type { MemberSetup } from '../battle/battle'
import type { Kit } from '../kits/kit'
import { battleOf, noBuild, recordingKernel } from './setTestKit'
import { greatFortuneId, WhenSheDecidedToSee } from './whenSheDecidedToSee'

/** A wearer and a teammate: Basic ATK (attacks), `ultAlly` (an Ultimate that buffs the other ally), `ultAttack` (an Ultimate that attacks). */
const kit = (key: string, other: string): Kit => ({
  characterId: key,
  path: 'Elation',
  element: 'Physical',
  maxEnergy: 100,
  create: (battle) => {
    const act = (name: string, kind: 'basic' | 'ultimate', body: () => void) => ({ kind, canUse: () => true, use: () => battle.performAction(key, name, kind, body) })
    const hit = () => battle.attack({ attacker: key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    return {
      actions: {
        basic: act('basic', 'basic', hit),
        ultAlly: act('ultimate', 'ultimate', () => battle.timeline.modifiers.apply({ id: 'buff', target: other, source: key })),
        ultAttack: act('ultimate', 'ultimate', () => {
          battle.timeline.modifiers.apply({ id: 'buff', target: other, source: key })
          hit()
        }),
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

const member = (key: string, other: string, superimposition = 1, wearing = true): MemberSetup => ({
  key,
  kit: kit(key, other),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: 100, energyRegen: 0.1 },
  kernel: { unit: { characterId: key, lightConeId: '23054', eidolon: 0, superimposition }, build: noBuild },
  ...(wearing && { equipment: { lightCone: WhenSheDecidedToSee, sets: [] } }),
})

function setup(superimposition = 1) {
  const { kernel } = recordingKernel()
  const battle = battleOf([member('w', 't', superimposition), member('t', 'w', 1, false)], [], kernel)
  const act = (key: string) => battle.member(key).instance.actions
  const own = () => battle.member('w').equipmentInstances[0]!.attackerState!(battle.primary).lightConeConditionals!
  const told = () => battle.member('w').equipmentInstances[0]!.teammateState!(battle.member('t'), battle.primary).lightConeConditionals!
  const err = () => battle.party.get('w').energyRegen
  const start = () => battle.timeline.bus.emit('battleStart', { at: 0 })
  return { battle, act, own, told, err, start }
}

describe('When She Decided to See', () => {
  it('is the light cone Fribbels calls 23054', () => {
    expect(WhenSheDecidedToSee.id).toBe('23054')
    expect(WhenSheDecidedToSee.name).toBe('When She Decided to See')
  })

  it('off before battle start; at battle start Great Fortune for 3 of her turns, ERR +12% on the party, 15 fixed energy', () => {
    const { battle, own, told, err, start } = setup()
    const energy = battle.party.get('w').energy
    expect(own()).toEqual({ greatFortune: false })
    expect(told()).toEqual({ greatFortune: false })
    start()
    expect(own()).toEqual({ greatFortune: true })
    expect(told()).toEqual({ greatFortune: true })
    expect(battle.timeline.modifiers.get('w', greatFortuneId('w'))!.duration).toMatchObject({ turns: 3, tick: 'turnEnd' })
    expect(err()).toBeCloseTo(0.22, 12)
    // 15 fixed: not scaled by the wearer's ERR (0.22 by now).
    expect(battle.party.get('w').energy - energy).toBe(15)
  })

  it('S5: ERR +20%', () => {
    const { err, start } = setup(5)
    start()
    expect(err()).toBeCloseTo(0.3, 12)
  })

  it('when Great Fortune ends, the ERR is taken off again', () => {
    const { battle, err, own, start } = setup()
    start()
    battle.timeline.modifiers.remove('w', greatFortuneId('w'))
    expect(err()).toBeCloseTo(0.1, 12)
    expect(own()).toEqual({ greatFortune: false })
  })

  it('an Ultimate on an ally gives it again; an Ultimate that attacks does not; a Basic ATK does not', () => {
    const { act, own, battle } = setup()
    act('w').basic!.use()
    expect(own().greatFortune).toBe(false)
    act('w').ultAttack!.use()
    expect(own().greatFortune).toBe(false)
    act('w').ultAlly!.use()
    expect(own().greatFortune).toBe(true)
    expect(battle.timeline.modifiers.get('w', greatFortuneId('w'))!.turnsLeft).toBe(3)
  })

  it("a teammate's Ultimate on the wearer does not give it", () => {
    const { act, own } = setup()
    act('t').ultAlly!.use()
    expect(own().greatFortune).toBe(false)
  })
})

describe('When She Decided to See in a stage (2026-12-04)', () => {
  it('15 fixed energy again at the start of each later wave', () => {
    const { battle, start } = setup()
    start()
    const energy = battle.party.get('w').energy
    battle.timeline.bus.emit('waveStarted', { wave: 2, enemies: [], at: 0 })
    expect(battle.party.get('w').energy - energy).toBe(15)
  })
})
