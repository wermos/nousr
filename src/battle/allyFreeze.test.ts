import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// Freeze on allies (local fork 2026-12-13, job pf-cc; DESIGN.md "Ally crowd control"): Cocolia's Hoarfrost of Eternal Isolation (PF 2028
// n2). MCommon_CTRL_Frozen: each frozen turn is lost, starts with Ice Additional DMG (OnPhase1) and costs DelayCost of a gauge
// (ModifyCurrentSkillDelayCost Set, 0.5 here); no Ultimate meanwhile. Drawn only in the Monte Carlo option with `random.allyCc`.

const atk = (id: string, over: Partial<EnemyAttack> = {}): EnemyAttack => ({ id, target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, ...over })
const quiet = (id: string): EnemyAttack => atk(id, { target: 'none' })
const fz = (over: Partial<NonNullable<EnemyAttack['allyFreeze']>> = {}): NonNullable<EnemyAttack['allyFreeze']> =>
  ({ chance: 1, effectHitRate: 0, turns: 2, multiplier: 1.5, delayCost: 0.5, ...over })

function enemy(name: string, pattern: EnemyAttack[], spd = 125, atk = 100): EnemySpec {
  const profile: EnemyProfile = { id: name, level: 95, atk, spd, hp: 1e9, toughness: 600, res: 0.2, controlRes: 0, attacks: pattern, pattern }
  return { profile, name, weaknesses: ['Fire'], rank: 'boss', interactions: [] }
}

const plain = (ultFrom?: number): Kit => ({
  characterId: 'plain',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => {
    let used = false
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.gainSkillPoints(1)) },
        skill: { kind: 'skill', canUse: () => false, use: () => undefined },
        ultimate: {
          kind: 'ultimate',
          canUse: () => ultFrom !== undefined && !used && battle.timeline.now >= ultFrom,
          use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => { used = true }),
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

const member = (key: string, spd: number, ultFrom?: number): MemberSetup => ({
  key,
  kit: plain(ultFrom),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 0, baseSpd: spd },
  kernel: {
    unit: { characterId: 'plain', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

const kernel = (res = 0): DamageKernel => ({ actionDamage: () => fakeResult({ BASIC: [{ damage: 0, scaling: 1 }] }, { ...ZERO_STATS, RES: res }) })

function setup(enemies: EnemySpec[], o: Partial<BattleSetup> & { res?: number } = {}): BattleSetup {
  const { res, ...rest } = o
  const keys = (o.members ?? [member('a', 100)]).map((m) => m.key)
  return {
    members: [member('a', 100)],
    policy: keys.flatMap((k) => [{ unit: k, use: 'ultimate' as const, when: [] }, { unit: k, use: 'basic' as const, when: [] }]),
    profile: enemies[0]!.profile,
    enemyCount: enemies.length,
    weaknesses: ['Fire'],
    cycles: 5,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: kernel(res),
    stage: { id: 'freeze', waves: [enemies], targeting: 'highest-hp' },
    ...rest,
  }
}

function actions(s: BattleSetup, unit = 'a'): string[] {
  const b = new Battle(s)
  const out: string[] = []
  b.timeline.bus.on('actionUsed', (e) => { if (e.actor === unit) out.push(`${Math.round(b.timeline.now * 10) / 10} ${e.kind}`) })
  b.run()
  return out
}

const CC = { seed: 1, allyCc: true } as const
// The boss (SPD 125) Freezes at 80, then waits.
const hoarfrost = (f = fz(), atkStat = 100) => enemy('cocolia', [atk('hoarfrost', { allyFreeze: f }), quiet('q1'), quiet('q2'), quiet('q3'), quiet('q4')], 125, atkStat)

describe('Freeze on allies (random.allyCc)', () => {
  it('two frozen turns, each lost and costing half a gauge: SPD 100 frozen at 80 loses 100 and 150, acts at 200', () => {
    expect(actions(setup([hoarfrost()], { random: CC })).slice(0, 3)).toEqual(['200 basic', '300 basic', '400 basic'])
    const b = new Battle(setup([hoarfrost()], { random: CC, cycles: 2 }))
    b.run()
    expect(b.allyFreezes).toBe(1)
  })

  it('one turn with turns 1; a full gauge with delay cost 1, a quarter with 0.25', () => {
    expect(actions(setup([hoarfrost(fz({ turns: 1 }))], { random: CC })).slice(0, 2)).toEqual(['150 basic', '250 basic'])
    expect(actions(setup([hoarfrost(fz({ turns: 1, delayCost: 1 }))], { random: CC })).slice(0, 2)).toEqual(['200 basic', '300 basic'])
    expect(actions(setup([hoarfrost(fz({ turns: 1, delayCost: 0.25 }))], { random: CC })).slice(0, 2)).toEqual(['125 basic', '225 basic'])
  })

  it('each frozen turn deals multiplier x the attacker\'s ATK as Ice Additional DMG (through DEF)', () => {
    const b = new Battle(setup([hoarfrost(fz(), 80)], { random: CC, cycles: 2 }))
    const taken: string[] = []
    b.timeline.bus.on('turnActionsDone', (t) => { if (t.unit === 'a') taken.push(`${Math.round(b.timeline.now)} ${Math.round(b.party.get('a').maxHp - b.party.get('a').hp)}`) })
    b.run()
    // atk 80 x 1.5 x DEF multiplier 1 (DEF 0) = 120 per frozen turn; none after (the battle ends at 300 with 240 taken).
    expect(taken).toEqual(['100 120', '150 240'])
    expect(b.party.get('a').maxHp - b.party.get('a').hp).toBeCloseTo(240, 6)
  })

  it('no Ultimate while Frozen', () => {
    const s = setup([hoarfrost()], { members: [member('a', 100, 90)], random: CC })
    expect(actions(s).filter((x) => x.endsWith('ultimate'))[0]).toBe('150 ultimate')
    expect(actions({ ...s, random: { seed: 1 } }).filter((x) => x.endsWith('ultimate'))[0]).toBe('100 ultimate')
  })

  it('the expected-value run and a seeded run without allyCc leave it out', () => {
    const s = setup([hoarfrost()])
    expect(actions(s).slice(0, 3)).toEqual(['100 basic', '200 basic', '300 basic'])
    expect(actions({ ...s, random: { seed: 1, allyTargets: true, crits: true } }).slice(0, 3)).toEqual(['100 basic', '200 basic', '300 basic'])
  })

  it('lands at min(1, chance x (1 + Effect Hit Rate) x (1 - Effect RES)), times the hit chance without drawn targets', () => {
    const rate = (f: NonNullable<EnemyAttack['allyFreeze']>, res: number, members = [member('a', 100)]) => {
      let n = 0
      const seeds = 2000
      for (let seed = 1; seed <= seeds; seed++) {
        const b = new Battle(setup([hoarfrost(f)], { res, members, cycles: 1, random: { seed, allyCc: true } }))
        b.run()
        n += b.allyFreezes
      }
      return n / seeds
    }
    expect(Math.abs(rate(fz({ effectHitRate: 0.28 }), 0.3) - 1.28 * 0.7)).toBeLessThan(0.03)
    expect(rate(fz({ effectHitRate: 0.28 }), 0.2)).toBe(1)
    // Two allies of one path: share 0.5 each -> one Freeze per attack on average.
    expect(Math.abs(rate(fz(), 0, [member('a', 100), member('b', 100)]) - 1)).toBeLessThan(0.06)
  })

  it('a dispel (removeEnemyCrowdControl: Firewall) ends it; a downed ally leaves it', () => {
    const b = new Battle(setup([hoarfrost()], { random: CC }))
    b.timeline.bus.on('enemyAttackDone', () => { if (b.isFrozen('a')) b.removeEnemyCrowdControl('a') })
    const acts: number[] = []
    b.timeline.bus.on('actionUsed', (e) => { if (e.actor === 'a') acts.push(Math.round(b.timeline.now)) })
    b.run()
    expect(acts.slice(0, 2)).toEqual([100, 200])
    const c = new Battle(setup([hoarfrost()], { random: CC }))
    const seen: Array<[boolean, string | undefined]> = []
    c.timeline.bus.on('enemyAttackDone', () => {
      seen.push([c.isFrozen('a'), c.allyCrowdControlOf('a')])
      c.party.takeDamage('a', 1e12, 'enemy1')
      seen.push([c.isFrozen('a'), c.allyCrowdControlOf('a')])
    })
    c.run()
    expect(seen.slice(0, 2)).toEqual([[true, 'freeze'], [false, undefined]])
  })
})
