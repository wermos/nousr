import { describe, expect, it } from 'vitest'
import type { MemberSetup } from '../battle/battle'
import type { EnemySpec } from '../battle/enemies'
import type { Kit } from '../kits/kit'
import { EQUIPMENT } from './index'
import { MakeTheWorldClamor } from './makeTheWorldClamor'
import { battleOf, noBuild, profile, recordingKernel } from './setTestKit'

const kit = (key: string): Kit => ({
  characterId: key,
  path: 'Erudition',
  element: 'Quantum',
  maxEnergy: 160,
  create: (battle) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(key, 'basic', 'basic', () => battle.attack({ attacker: key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const member = (key: string, wearing: boolean, energyRegen: number, superimposition: number): MemberSetup => ({
  key,
  kit: kit(key),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: 100, energyRegen },
  kernel: { unit: { characterId: key, lightConeId: '21013', eidolon: 0, superimposition }, build: noBuild },
  ...(wearing && { equipment: { lightCone: MakeTheWorldClamor, sets: [] } }),
})

function setup(energyRegen: number, superimposition: number) {
  const { kernel } = recordingKernel()
  const battle = battleOf(
    [member('w', true, energyRegen, superimposition), member('t', false, 0, 1)],
    [{ unit: 'w', use: 'basic', when: [] }, { unit: 't', use: 'basic', when: [] }],
    kernel,
    { cycles: 2, start: { energy: 0, skillPoints: 3, techniques: false } },
  )
  return { battle, instance: () => battle.member('w').equipmentInstances[0]! }
}

describe('Make the World Clamor', () => {
  it('is the light cone Fribbels calls 21013, and is registered', () => {
    expect(MakeTheWorldClamor.id).toBe('21013')
    expect(MakeTheWorldClamor.name).toBe('Make the World Clamor')
    expect(EQUIPMENT.lightCones.get('21013')).toBe(MakeTheWorldClamor)
  })

  it('entering battle: 20 / 23 / 26 / 29 / 32 energy by superimposition, scaled by Energy Regeneration Rate (data AddValue)', () => {
    const start = [1, 2, 3, 4, 5].map((s) => setup(0, s).battle.party.get('w').energy)
    start.forEach((e, i) => expect(e).toBeCloseTo([20, 23, 26, 29, 32][i]!, 12))
    expect(setup(0.194, 5).battle.party.get('w').energy).toBeCloseTo(32 * 1.194, 12)
    expect(setup(0, 5).battle.party.get('t').energy).toBe(0)
  })

  it('gives Fribbels the Ultimate DMG switch for the wearer only', () => {
    const { instance } = setup(0, 5)
    expect(instance().attackerState!('x').lightConeConditionals).toEqual({ ultDmgBuff: true })
    expect(instance().teammateState).toBeUndefined()
  })

  it('gives the energy once, at the first wave: none at a later wave (data ByCompareWaveCount = 1)', () => {
    const { kernel } = recordingKernel()
    const spec = (name: string): EnemySpec => ({ profile: { ...profile, id: name, hp: 800, spd: 1 }, name, weaknesses: ['Quantum'], rank: 'elite' })
    const waves = [[spec('a')], [spec('b')], [spec('c')]]
    const battle = battleOf([member('w', true, 0, 5)], [{ unit: 'w', use: 'basic', when: [] }], kernel, {
      profile: waves[0]![0]!.profile,
      stage: { id: 't', waves, targeting: 'highest-hp' },
      cycles: 3,
      start: { energy: 0, skillPoints: 3, techniques: false },
    })
    expect(battle.party.get('w').energy).toBeCloseTo(32, 12)
    const atWave: number[] = []
    battle.timeline.bus.on('waveStarted', () => atWave.push(battle.party.get('w').energy))
    const gains: number[] = []
    const gain = battle.party.gainEnergy.bind(battle.party)
    battle.party.gainEnergy = (id, amount, options) => { if (id === 'w') gains.push(amount); return gain(id, amount, options) }
    battle.run()
    expect(atWave.length).toBe(2)
    expect(gains).not.toContain(32)
  })

  it('refuses a superimposition outside 1 to 5', () => {
    expect(() => setup(0, 6)).toThrow(/superimposition must be 1 to 5/)
  })
})
