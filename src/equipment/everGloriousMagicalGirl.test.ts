import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { lightConeWithoutBehaviour } from './equipment'
import type { SetPieces } from './equipment'
import { EverGloriousMagicalGirl, magicalGirlStacks } from './everGloriousMagicalGirl'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const NAME = 'Ever-Glorious Magical Girl'

const kit: Kit = {
  characterId: 'k',
  path: 'Elation',
  element: 'Fire',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function setup(pieces: SetPieces) {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = { actionDamage: (r) => (requests.push(r), fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] })) }
  const member = (key: string, wears: boolean): MemberSetup => ({
    key,
    kit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: key, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
    equipment: { lightCone: lightConeWithoutBehaviour({ id: 'x', name: 'x', reason: 'test' }), sets: wears ? [{ module: EverGloriousMagicalGirl, pieces }] : [] },
  })
  const battle = new Battle({
    members: [member('w', true), member('m', false)],
    policy: [],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const price = (key: string) => {
    battle.member(key).instance.actions.basic!.use()
    return requests.at(-1)!
  }
  return { battle, price }
}

describe('Ever-Glorious Magical Girl', () => {
  it('stacks: 1 per 5 accumulated Punchline, at most 10', () => {
    expect([0, 4.99, 5, 9.999999999999, 12, 49, 50, 300].map(magicalGirlStacks)).toEqual([0, 0, 1, 2, 2, 9, 10, 10])
  })

  it('4 pieces: the wearer\'s switch follows the Punchline the team has ever gained (gains only)', () => {
    const { battle, price } = setup(4)
    expect(price('w').setConditionals).toEqual({ [NAME]: 0 })
    battle.elation.gainPunchline(7)
    expect(price('w').setConditionals).toEqual({ [NAME]: 1 })
    battle.elation.losePunchline(7)
    battle.elation.gainPunchline(3.5)
    // 10.5 gained in all, though the pool holds 3.5.
    expect(price('w').setConditionals).toEqual({ [NAME]: 2 })
    battle.elation.gainPunchline(100)
    expect(price('w').setConditionals).toEqual({ [NAME]: 10 })
    // Nothing for a teammate.
    expect(price('m').setConditionals).toBeUndefined()
  })

  it('2 pieces: no switch (the 2-piece CRIT DMG is always on in the kernel)', () => {
    const { battle, price } = setup(2)
    battle.elation.gainPunchline(50)
    expect(price('w').setConditionals).toBeUndefined()
  })
})
