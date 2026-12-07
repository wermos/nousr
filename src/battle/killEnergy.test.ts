import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { parseStage, VORACITY_PARAMS } from '../stage/stage'
import { Battle, KILL_ENERGY } from './battle'
import type { KillEnergy, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// Energy for a kill (datamine audit 2026-12 B4): Avatar_Common_PassiveSkill's Local_SPAdd (10, x Energy Regeneration Rate) on the
// character whose hit defeated the enemy; memosprites' kills give none; a stage changes the amount (Pure Fiction 5).

const IDLE: EnemyAttack = { id: 'idle', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'enhance' }
const profile = (id: string, hp: number): EnemyProfile =>
  ({ id, level: 95, atk: 100, spd: 1, hp, toughness: 600, res: 0, controlRes: 0, attacks: [IDLE], pattern: [IDLE] })
const enemy = (name: string, hp: number): EnemySpec => ({ profile: profile(name, hp), name, weaknesses: ['Fire'], rank: 'minion' })

/** One Basic of the given kernel ability (BASIC: the character's own hit; MEMO_SKILL: its memosprite's), no Energy of its own. */
const striker = (ability: 'BASIC' | 'MEMO_SKILL', dealtBy?: string): Kit => ({
  characterId: 'striker',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 200,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => {
          battle.gainSkillPoints(1)
          battle.attack({ attacker: self.key, ability, parts: [{ shape: 'single', scaling: 1, hit: 0 }], ...(dealtBy !== undefined && { dealtBy }) })
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})
/** 1,000 per hit, whatever the ability. */
const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], MEMO_SKILL: [{ damage: 1000, scaling: 1 }] }) }
const member = (kit: Kit, energyRegen: number): MemberSetup => ({
  key: 'a', kit, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 1e6, def: 0, baseSpd: 100, energyRegen },
  kernel: { unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
})
/** Two waves of one enemy each (1,000 HP: one Basic kills it), so the battle goes on after the first kill. */
function energyAfterFirstKill(kit: Kit, energyRegen: number, killEnergy?: KillEnergy): number {
  const b = new Battle({
    members: [member(kit, energyRegen)],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: profile('x', 1000), enemyCount: 1, weaknesses: ['Fire'], cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false }, kernel,
    stage: { id: 'kill', waves: [[enemy('x', 1000)], [enemy('y', 1e9)]], targeting: 'highest-hp', ...(killEnergy !== undefined && { killEnergy }) },
  })
  let energy: number | undefined
  b.timeline.bus.on('waveStarted', () => { energy ??= b.party.get('a').energy })
  b.run()
  return energy!
}

describe('kill energy', () => {
  it('the character whose hit defeats an enemy regenerates 10 Energy x (1 + Energy Regeneration Rate)', () => {
    expect(KILL_ENERGY).toEqual({ value: 10, scaledByErr: true })
    expect(energyAfterFirstKill(striker('BASIC'), 0)).toBeCloseTo(10)
    expect(energyAfterFirstKill(striker('BASIC'), 0.194)).toBeCloseTo(11.94)
  })

  it('a stage changes the amount (Pure Fiction: 5); a memosprite\'s kill gives none', () => {
    expect(energyAfterFirstKill(striker('BASIC'), 0.194, { value: 5, scaledByErr: true })).toBeCloseTo(5.97)
    expect(energyAfterFirstKill(striker('MEMO_SKILL'), 0.194)).toBe(0)
  })

  it('an attack that names the memosprite dealing it (`dealtBy`, priced on a non-MEMO ability) is a memosprite kill: none', () => {
    // Trailblazer (Remembrance)'s Ultimate is Mem's attack priced as her ULT (local fork, 2026-12-07).
    expect(energyAfterFirstKill(striker('BASIC', 'a.mem'), 0.194)).toBe(0)
  })

  it('attackResolved carries dealtBy when the attack names one, and leaves it out otherwise', () => {
    const seen: (string | undefined)[] = []
    for (const kit of [striker('BASIC', 'a.mem'), striker('BASIC')]) {
      const b = new Battle({
        members: [member(kit, 0)], policy: [{ unit: 'a', use: 'basic', when: [] }],
        profile: profile('x', 1e9), enemyCount: 1, weaknesses: ['Fire'], cycles: 1,
        start: { energy: 0, skillPoints: 3, techniques: false }, kernel,
      })
      b.timeline.bus.on('attackResolved', (e) => seen.push(e.dealtBy))
      b.member('a').instance.actions.basic!.use()
    }
    expect(seen).toEqual(['a.mem', undefined])
  })

  it('a forced defeat (a wave-clear sweep) gives none, also for a Voracity enemy whose first fatal hit was credited before its revive', () => {
    const corroded: EnemySpec = { ...enemy('x', 1000), corrosion: { level: 3, ...VORACITY_PARAMS[3] } }
    const b = new Battle({
      members: [member(striker('BASIC'), 0)], policy: [{ unit: 'a', use: 'basic', when: [] }],
      profile: profile('x', 1000), enemyCount: 1, weaknesses: ['Fire'], cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques: false }, kernel,
      stage: { id: 'kill', waves: [[corroded, enemy('y', 1e9)]], targeting: 'highest-hp' },
    })
    b.enemies.takeDamage('enemy1', 1000, 0, { unit: 'a', memosprite: false })
    b.enemies.settle()
    expect(b.enemies.isRevived('enemy1')).toBe(true)
    expect(b.party.get('a').energy).toBe(0)
    b.enemies.forceDefeat('enemy1')
    expect(b.party.get('a').energy).toBe(0)
  })

  it('the stage file\'s kill_energy is read', () => {
    const attack = { id: 'call', target: 'single', multiplier: 1, energy: 0 }
    const stage = parseStage({
      format: 'nousr-stage', version: 1, id: 't', mode: 'pf', name: 't', level: 95, kill_energy: { value: 5, scaled_by_err: true, source: 'x' },
      waves: [{ enemies: ['m'] }],
      enemies: { m: { name: 'M', rank: 'MinionLv2', level: 95, hp: 100, atk: 100, def: 1000, spd: 100, toughness: 90, weaknesses: ['fire'], res: 0.2, attacks: [attack], pattern: ['call'], mechanics: [] } },
    })
    expect(stage.killEnergy).toEqual({ value: 5, scaledByErr: true })
    expect(() => parseStage({ format: 'nousr-stage', version: 1, id: 't', mode: 'pf', level: 95, kill_energy: { value: -1 }, waves: [], enemies: {} })).toThrow(/kill_energy/)
  })
})
