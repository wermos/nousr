import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { TrailblazerRemembrance } from '../kits/trailblazerRemembrance'
import { ENHANCED_BASIC_DMG, FlyIntoAPinkTomorrow } from './flyIntoAPinkTomorrow'

// Fly Into a Pink Tomorrow (22006) on Trailblazer (Remembrance) and on another wearer, with a fake kernel that records requests.

const IDLE: EnemyAttack = { id: 'idle', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'enhance' }
const profile: EnemyProfile = { id: 'idle', level: 95, atk: 100, spd: 1, hp: 1e12, toughness: 600, res: 0, controlRes: 0, attacks: [IDLE], pattern: [IDLE] }
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

const kernel = (requests: DamageRequest[]): DamageKernel => ({
  actionDamage(request) {
    requests.push(request)
    const enhanced = request.attacker.characterConditionals?.enhancedBasic === true
    return fakeResult({
      BASIC: enhanced ? [{ damage: 1000, scaling: 1 }, { damage: 2000, scaling: 1 }] : [{ damage: 1000, scaling: 1 }],
      ULT: [{ damage: 3000, scaling: 1 }],
      MEMO_SKILL: [{ damage: 500, scaling: 1 }],
    })
  },
})

const ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 100,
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

function setup(superimposition = 5, wearerIsRmc = true) {
  const requests: DamageRequest[] = []
  const rmc: MemberSetup = {
    key: 'rmc',
    kit: wearerIsRmc ? TrailblazerRemembrance : ally,
    eidolon: 6,
    affinitiveEidolon: false,
    stats: { maxHp: 3000, def: 1000, baseSpd: 50, energyRegen: 0, critDmg: 1.5 },
    kernel: { unit: { characterId: wearerIsRmc ? '8008' : 'ally', lightConeId: '22006', eidolon: 6, superimposition }, build: noBuild },
    equipment: { lightCone: FlyIntoAPinkTomorrow, sets: [] },
  }
  const a: MemberSetup = {
    key: 'a', kit: ally, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 5000, def: 1000, baseSpd: 10 },
    kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  const battle = new Battle({
    members: [rmc, a], policy: [], profile, enemyCount: 3, weaknesses: 'all', cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false }, kernel: kernel(requests),
  })
  return { battle, requests }
}
const own = (battle: Battle) => battle.member('rmc').equipmentInstances[0]!.attackerState!(battle.primary)
const mate = (battle: Battle) => battle.member('rmc').equipmentInstances[0]!.teammateState!(battle.member('a'), battle.primary)

describe('Fly Into a Pink Tomorrow', () => {
  it('on her: the team DMG switch on for her and her teammates; the Enhanced Basic boost off outside the Enhanced Basic ATK', () => {
    const { battle } = setup()
    expect(own(battle)).toEqual({ lightConeConditionals: { dmgBoost: true, enhancedBasicBoost: false } })
    expect(mate(battle)).toEqual({ lightConeConditionals: { dmgBoost: true } })
  })

  it('during her Enhanced Basic ATK: the boost on, and the same DMG% injected for Mem\'s hit (BASIC, MEMO), by superimposition', () => {
    for (const s of [5, 1] as const) {
      const { battle, requests } = setup(s)
      battle.party.setEnergy('rmc', 160)
      battle.member('rmc').instance.actions.ultimate!.use()
      const before = requests.length
      battle.member('rmc').instance.actions.basic!.use()
      const during = requests.slice(before).filter((r) => r.attacker.characterConditionals?.enhancedBasic === true)
      expect(during.length).toBeGreaterThan(0)
      for (const r of during) {
        expect(r.attacker.lightConeConditionals).toEqual({ dmgBoost: true, enhancedBasicBoost: true })
        expect(r.injectedBuffs).toEqual([
          expect.objectContaining({ stat: 'DMG_PERCENT', value: ENHANCED_BASIC_DMG[s - 1], target: 'selfAndMemosprite', abilityKind: 'BASIC', damageType: 'MEMO' }),
        ])
      }
      expect(ENHANCED_BASIC_DMG[s - 1]).toBe(s === 5 ? 1.0 : 0.6)
      // Not before it (the Ultimate's request) and not after.
      expect(requests.slice(0, before).every((r) => r.attacker.lightConeConditionals?.enhancedBasicBoost === false && r.injectedBuffs === undefined)).toBe(true)
      expect(own(battle)).toEqual({ lightConeConditionals: { dmgBoost: true, enhancedBasicBoost: false } })
    }
  })

  it('her plain Basic ATK has no boost', () => {
    const { battle, requests } = setup()
    battle.member('rmc').instance.actions.basic!.use()
    expect(requests.at(-1)!.attacker.lightConeConditionals).toEqual({ dmgBoost: true, enhancedBasicBoost: false })
  })

  it('the team DMG ends when she is downed', () => {
    const { battle } = setup()
    battle.party.knockDown('rmc')
    expect(mate(battle)).toEqual({ lightConeConditionals: { dmgBoost: false } })
  })

  it('on anyone else: only the CRIT DMG stat (Fribbels\'), both switches off', () => {
    const { battle } = setup(5, false)
    expect(own(battle)).toEqual({ lightConeConditionals: { dmgBoost: false, enhancedBasicBoost: false } })
    expect(mate(battle)).toEqual({ lightConeConditionals: { dmgBoost: false } })
  })
})
