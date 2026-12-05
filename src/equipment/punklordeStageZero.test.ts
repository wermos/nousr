import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { lightConeWithoutBehaviour } from './equipment'
import { PunklordeStageZero } from './punklordeStageZero'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** The wearer's Elation is whatever its kit says now (a conditional, so every value is its own kernel request). */
const kernel: DamageKernel = {
  actionDamage(request) {
    const elation = Number(request.attacker.characterConditionals?.elation ?? 0)
    return fakeResult({ BASIC: [{ damage: 1, scaling: 1 }], BREAK: [{ damage: 0 }] }, { ...ZERO_STATS, elation })
  },
}

/** Each of its Basic ATKs takes the next Elation from `sequence` (the last one repeats). */
const elationKit = (sequence: number[]): Kit => ({
  characterId: 'k',
  path: 'Harmony',
  element: 'Fire',
  maxEnergy: 0,
  create: (battle, self) => {
    let i = -1
    const now = () => sequence[Math.min(Math.max(0, i), sequence.length - 1)]!
    return {
      actions: { basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => { i += 1 }) } },
      attackerState: () => ({ characterConditionals: { elation: now() } }),
      teammateState: () => ({}),
    }
  },
})

function run(sequence: number[], wears = true) {
  const member: MemberSetup = {
    key: 'w',
    kit: elationKit(sequence),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: 'k', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
    equipment: { lightCone: lightConeWithoutBehaviour({ id: 'x', name: 'x', reason: 'test' }), sets: wears ? [{ module: PunklordeStageZero, pieces: 2 }] : [] },
  }
  const battle = new Battle({
    members: [member],
    policy: [{ unit: 'w', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3, // 4 turns at 100 SPD
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  return battle.run().warnings.filter((w) => w.code === 'elation-not-modelled' && w.member === 'w')
}

describe('Punklorde Stage Zero', () => {
  it('is the ornament set 325 under its Fribbels name', () => {
    expect(PunklordeStageZero).toMatchObject({ kind: 'set', type: 'ornament', name: 'Punklorde Stage Zero', setId: '325' })
  })

  it('no warning while Elation stays at or above every threshold it reached', () => {
    expect(run([0.3, 0.5, 0.45, 0.9, 0.85])).toEqual([])
    expect(run([0.1, 0.2, 0.3])).toEqual([])
  })

  it('warns when Elation falls back below 40% or 80% after reaching it (the text keeps the CRIT DMG, the kernel does not)', () => {
    expect(run([0.5, 0.3])).toHaveLength(1)
    expect(run([0.9, 0.7])).toHaveLength(1)
  })

  it('does nothing for a member who does not wear it', () => {
    expect(run([0.5, 0.3], false)).toEqual([])
  })
})
