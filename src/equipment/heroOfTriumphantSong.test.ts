import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { TurnInfo } from '../engine'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { memId, TrailblazerRemembrance } from '../kits/trailblazerRemembrance'
import { HeroOfTriumphantSong, HOTS_CD_MODIFIER, HOTS_SPD_MODIFIER } from './heroOfTriumphantSong'

// Hero of Triumphant Song (set 123) on Trailblazer (Remembrance), with a fake kernel that records the set switch at each request.

const NAME = 'Hero of Triumphant Song'
const MEM = memId('rmc')
const IDLE: EnemyAttack = { id: 'idle', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'enhance' }
const profile: EnemyProfile = { id: 'idle', level: 95, atk: 100, spd: 1, hp: 1e12, toughness: 600, res: 0, controlRes: 0, attacks: [IDLE], pattern: [IDLE] }
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

const ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: { basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) } },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function setup(pieces: 2 | 4 = 4) {
  /** The set switch of each request of hers, with the ability asked for first in it (the attack in progress). */
  const seen: { ability: string, on: unknown }[] = []
  const requests: DamageRequest[] = []
  let battle: Battle
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      if (request.attacker.characterId === '8008') seen.push({ ability: battle.attackInProgress?.ability ?? '-', on: request.setConditionals?.[NAME] })
      const enhanced = request.attacker.characterConditionals?.enhancedBasic === true
      return fakeResult({
        BASIC: enhanced ? [{ damage: 1000, scaling: 1 }, { damage: 2000, scaling: 1 }] : [{ damage: 1000, scaling: 1 }],
        ULT: [{ damage: 3000, scaling: 1 }],
        MEMO_SKILL: [{ damage: 500, scaling: 1 }],
      })
    },
  }
  const rmc: MemberSetup = {
    key: 'rmc',
    kit: TrailblazerRemembrance,
    eidolon: 6,
    affinitiveEidolon: false,
    stats: { maxHp: 3000, def: 1000, baseSpd: 50, energyRegen: 0, critDmg: 1.5 },
    kernel: { unit: { characterId: '8008', lightConeId: 'x', eidolon: 6, superimposition: 1 }, build: noBuild },
    equipment: { lightCone: { kind: 'lightCone', id: 'x', name: 'x', create: () => ({}) }, sets: [{ module: HeroOfTriumphantSong, pieces }] },
  }
  const a: MemberSetup = {
    key: 'a', kit: ally, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 5000, def: 1000, baseSpd: 10 },
    kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  battle = new Battle({
    members: [rmc, a], policy: [{ unit: 'rmc', use: 'basic', when: [] }, { unit: 'a', use: 'basic', when: [] }], profile, enemyCount: 3,
    weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 3, techniques: false }, kernel,
  })
  const set = () => battle.member('rmc').equipmentInstances[1]!.attackerState!(battle.primary).setConditionals![NAME]
  return { battle, seen, set }
}
const use = (battle: Battle, action: string) => battle.member('rmc').instance.actions[action]!.use()
const step = (battle: Battle) => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
function stepUntil(battle: Battle, unit: string) {
  for (let i = 0; i < 20; i++) {
    const s = step(battle)
    if (s.kind === 'turn' && s.unit === unit) return
  }
  throw new Error(`${unit} took no turn`)
}

describe('Hero of Triumphant Song', () => {
  it('2 pieces: the 4-piece switch is off', () => {
    const { battle, set } = setup(2)
    use(battle, 'skill')
    expect(set()).toBe(false)
  })

  it('SPD +6% on the wearer while her memosprite is on the field', () => {
    const { battle } = setup()
    expect(battle.timeline.spd('rmc')).toBe(50)
    use(battle, 'skill')
    expect(battle.timeline.spd('rmc')).toBeCloseTo(53, 9)
    expect(battle.timeline.modifiers.has('rmc', HOTS_SPD_MODIFIER)).toBe(true)
    battle.removeMemosprite(MEM, 'removed')
    expect(battle.timeline.spd('rmc')).toBe(50)
  })

  it('CRIT DMG: on at a memosprite attack\'s own hit (MEMO_ abilities and dealtBy), then on the wearer and Mem for 2 turns each', () => {
    const { battle, seen, set } = setup()
    // Her own Basic ATK before any memosprite attack: off.
    use(battle, 'basic')
    expect(seen.at(-1)).toEqual({ ability: 'BASIC', on: false })
    // The Ultimate is Mem's attack (dealtBy): on at its hit, with no modifier yet.
    battle.party.setEnergy('rmc', 160)
    use(battle, 'ultimate')
    expect(seen.at(-1)).toEqual({ ability: 'ULT', on: true })
    expect(battle.timeline.modifiers.get('rmc', HOTS_CD_MODIFIER)!.turnsLeft).toBe(2)
    expect(battle.timeline.modifiers.get(MEM, HOTS_CD_MODIFIER)!.turnsLeft).toBe(2)
    // Both record the config's CriticalDamageBase +30%, which Mem's team CRIT DMG buff reads (her basic 150% + 30%).
    expect(battle.timeline.modifiers.critDmgBase(MEM)).toBeCloseTo(0.3, 12)
    expect(battle.timeline.modifiers.critDmgBase('rmc')).toBeCloseTo(0.3, 12)
    expect(battle.member('rmc').instance.teammateState(battle.member('a'), battle.primary).characterConditionals!.memCDValue).toBeCloseTo(1.8, 12)
    // Now her own hits have it from the modifier.
    expect(set()).toBe(true)
    // Two turns of hers later it is gone (Mem taken away first: each of its attacks would refresh it).
    battle.removeMemosprite(MEM, 'removed')
    stepUntil(battle, 'rmc')
    expect(set()).toBe(true)
    stepUntil(battle, 'rmc')
    expect(battle.timeline.modifiers.has('rmc', HOTS_CD_MODIFIER)).toBe(false)
  })

  it('Mem\'s Baddies! Trouble! (MEMO_SKILL) turns it on at its hit and applies the modifiers', () => {
    const { battle, seen } = setup()
    use(battle, 'skill')
    stepUntil(battle, MEM)
    expect(seen.at(-1)).toEqual({ ability: 'MEMO_SKILL', on: true })
    expect(battle.timeline.modifiers.has('rmc', HOTS_CD_MODIFIER)).toBe(true)
  })
})
