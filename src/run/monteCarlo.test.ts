import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EnemySpec } from '../battle/enemies'
import type { EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { aggregate, runMonteCarlo, type SeedRun, spread } from './monteCarlo'

/** The Monte Carlo option's aggregation (DESIGN.md "Random targets on crowds"). */

describe('spread', () => {
  it('mean, sample sd and interpolated percentiles of 1..20', () => {
    const s = spread(Array.from({ length: 20 }, (_, i) => i + 1))!
    // Mean 10.5; sample variance sum((i - 10.5)^2) / 19 = 665 / 19 = 35; p5 at rank 0.05 x 19 = 0.95 -> 1 + 0.95 = 1.95.
    expect(s).toMatchObject({ n: 20, mean: 10.5, min: 1, max: 20 })
    expect(s.sd).toBeCloseTo(Math.sqrt(35), 12)
    expect(s.p5).toBeCloseTo(1.95, 12)
    expect(s.p50).toBeCloseTo(10.5, 12)
    expect(s.p95).toBeCloseTo(19.05, 12)
  })

  it('one value: sd 0; none: undefined; a non-finite value: an error', () => {
    expect(spread([4])).toMatchObject({ n: 1, mean: 4, sd: 0, p5: 4, p95: 4 })
    expect(spread([])).toBeUndefined()
    expect(() => spread([1, Number.NaN])).toThrow(/finite/)
  })
})

describe('aggregate', () => {
  const run = (seed: number, clearedAt: number | undefined, clearCycle: number | undefined, bossHp: number): SeedRun => ({
    seed,
    totalDamage: 1000 * seed,
    cleared: clearedAt !== undefined,
    ...(clearedAt !== undefined && { clearedAt }),
    ...(clearCycle !== undefined && { clearCycle }),
    points: 100 * seed,
    waves: [{ wave: 1, clearedAt: 50 }, { wave: 2, ...(clearedAt !== undefined && { clearedAt }) }],
    bossHp: [{ cycle: 1, at: 150, enemy: 'boss', hp: bossHp }],
    draws: 10,
    keptExpected: 0,
  })

  it('clear AV over the cleared seeds only, the clear-cycle histogram, cleared share, boss HP per cycle end', () => {
    const r = aggregate([run(1, 200, 2, 0.5), run(2, 300, 3, 0.7), run(3, undefined, undefined, 0.9)], 1)
    expect(r.seeds).toBe(3)
    expect(r.clearedShare).toBeCloseTo(2 / 3, 12)
    expect(r.clearAv).toMatchObject({ n: 2, mean: 250 })
    expect(r.clearCycle!.histogram).toEqual([{ cycle: 2, seeds: 1 }, { cycle: 3, seeds: 1 }])
    expect(r.points).toMatchObject({ n: 3, mean: 200 })
    expect(r.waves).toEqual([
      { wave: 1, clearedAt: expect.objectContaining({ n: 3, mean: 50 }) },
      { wave: 2, clearedAt: expect.objectContaining({ n: 2, mean: 250 }) },
    ])
    expect(r.bossHp).toHaveLength(1)
    expect(r.bossHp![0]).toMatchObject({ cycle: 1, enemy: 'boss' })
    expect(r.bossHp![0]!.hp.mean).toBeCloseTo(0.7, 12)
  })
})

// ---------------------------------------------------------------- a real (fake-kernel) stage battle

const Bouncer: Kit = {
  characterId: 'bouncer',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (b, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => b.performAction(self.key, 'basic', 'basic', () => {
          b.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'bounce', scaling: 1, hits: 6, hit: 0 }] })
        }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const member: MemberSetup = {
  key: 'a',
  kit: Bouncer,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: {
    unit: { characterId: 'bouncer', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
}

const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 0 }] }) }

function spec(name: string, hp: number, rank: EnemySpec['rank']): EnemySpec {
  const wait = { id: 'wait', target: 'none' as const, multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'charge' as const }
  const profile: EnemyProfile = { id: name, level: 95, atk: 100, spd: 1, hp, toughness: 300, res: 0, controlRes: 0, attacks: [wait], pattern: [wait] }
  return { profile, name, weaknesses: ['Fire'], rank }
}

function setup(): BattleSetup {
  // A boss of 9,000 HP and two adds of 2,500: 6 hits of 1,000 per turn (AV 100, 200, ...), shared at random.
  return {
    members: [member],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: spec('boss', 9000, 'boss').profile,
    enemyCount: 3,
    weaknesses: ['Fire'],
    cycles: 6,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'mc-test', waves: [[spec('add', 2500, 'minion'), spec('boss', 9000, 'boss'), spec('add', 2500, 'minion')]], targeting: 'highest-hp' },
  }
}

describe('runMonteCarlo on a stage', () => {
  it('is the same for the same seeds, leaves the expected-value battle unchanged, and records the boss at each cycle end', () => {
    const before = new Battle(setup()).run()
    const a = runMonteCarlo(setup(), { seeds: 20, baseSeed: 5 })
    const b = runMonteCarlo(setup(), { seeds: 20, baseSeed: 5 })
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    expect(new Battle(setup()).run()).toEqual(before)
    expect(a.perSeed.map((r) => r.seed)).toEqual(Array.from({ length: 20 }, (_, i) => 5 + i))
    // 14,000 HP in all at 6,000 per turn: three turns (AV 100, 200, 300) always clear it; the boss record at the end of cycle 1 (AV 150).
    expect(a.clearedShare).toBe(1)
    expect(a.clearCycle!.histogram.every((h) => h.cycle >= 2)).toBe(true)
    const c1 = a.bossHp!.find((p) => p.cycle === 1)!
    expect(c1.enemy).toBe('boss')
    expect(c1.at.mean).toBeCloseTo(150, 9)
    // After one turn of 6 whole hits the boss holds 9,000 - 1,000 x (hits on it): at least 3,000 (6 hits), at most 9,000 (none).
    expect(c1.hp.min).toBeGreaterThanOrEqual(3 / 9 - 1e-9)
    expect(c1.hp.max).toBeLessThanOrEqual(1 + 1e-9)
    for (const r of a.perSeed) expect((r.bossHp[0]!.hp * 9000) / 1000).toBeCloseTo(Math.round((r.bossHp[0]!.hp * 9000) / 1000), 9)
  })

  it('refuses a seed count that is not a whole number of 1 or more', () => {
    expect(() => runMonteCarlo(setup(), { seeds: 0, baseSeed: 1 })).toThrow(/whole number of seeds/)
    expect(() => runMonteCarlo(setup(), { seeds: 2, baseSeed: 0.5 })).toThrow(/whole-number base seed/)
  })
})
