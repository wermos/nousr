import { describe, expect, it } from 'vitest'
import { loadEnemyProfile } from '../enemy/profile'
import type { EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, HitResult } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { Battle } from './battle'
import type { BattleResult, BattleSetup, HitPart, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'
import { checkHitSplit, critHitWeights, drawCritFactor, landedSplit, RandomDraws, realizeRandomGroups } from './randomDraws'

/**
 * One crit per in-game hit (local fork 2026-12-11, DESIGN.md "One crit per in-game hit"; framework brief H-hit-count). The game rolls
 * a crit for every damage task it runs, and a task deals its `HitSplitRatio` share of the ability's multiple (ability configs, e.g.
 * Castorice's Breath: 10 tasks of 1/10; her Basic ATK: 0.2 and 0.8). Expected numbers below come from that rule, not from the code:
 * an in-game hit of weight w deals w x (1 + dmg) when it crits (chance `rate`), else w; the expected value of the whole part is
 * W x (rate (1 + dmg) + 1 - rate) for W = sum of the weights, and the drawn factor is (drawn damage) / (expected damage).
 */

const TEN = Array.from({ length: 10 }, () => 0.1)

describe('critHitWeights: the in-game hits of the parts on one enemy and kernel hit', () => {
  it('cuts each landing into its shares of the multiple', () => {
    // A part of multiple 2 with 2 hits 20% / 80%: 0.4 and 1.6.
    expect(critHitWeights([{ multiple: 2, count: 1, split: [0.2, 0.8] }])).toEqual([0.4, 1.6])
    // A bounce that landed 3 times at 0.5 each (multiple 1.5): three hits of 0.5; each bounce hit of 2 in-game hits 50 / 50: six of 0.25.
    expect(critHitWeights([{ multiple: 1.5, count: 3 }])).toEqual([0.5, 0.5, 0.5])
    expect(critHitWeights([{ multiple: 1.5, count: 3, split: [0.5, 0.5] }])).toEqual([0.25, 0.25, 0.25, 0.25, 0.25, 0.25])
    // A fractional count (2.5 hits of 1): two whole hits and a half one.
    expect(critHitWeights([{ multiple: 2.5, count: 2.5 }])).toEqual([1, 1, 0.5])
    // Two parts on the same kernel hit: each its own weight (the old draw counted them as equal hits).
    expect(critHitWeights([{ multiple: 3, count: 1 }, { multiple: 1, count: 1 }])).toEqual([3, 1])
  })

  it('landedSplit: k random hits that landed for a part, each its own in-game hits', () => {
    expect(landedSplit([1, 1, 1])).toEqual([1 / 3, 1 / 3, 1 / 3])
    expect(landedSplit([1, 1], [0.2, 0.8])).toEqual([0.1, 0.4, 0.1, 0.4])
    expect(landedSplit([1, 0.5])).toEqual([1 / 1.5, 0.5 / 1.5])
    expect(() => landedSplit([])).toThrow(/more than 0/)
  })
})

describe('drawCritFactor over in-game hits', () => {
  it('two hits of 20% / 80% (Castorice Basic ATK): 4 outcomes, each from which hits crit, mean 1', () => {
    // Rate 50%, CRIT DMG 100%: expected 1.5. None: 1 / 1.5; only the 20% hit: 1.2 / 1.5; only the 80% hit: 1.8 / 1.5; both: 2 / 1.5.
    const allowed = [1, 1.2, 1.8, 2].map((x) => x / 1.5)
    const d = new RandomDraws(3)
    const seen = new Set<number>()
    let sum = 0
    const n = 20_000
    for (let i = 0; i < n; i++) {
      const f = drawCritFactor({ rate: 0.5, dmg: 1 }, [0.2, 0.8], d)
      const k = allowed.findIndex((a) => Math.abs(a - f) < 1e-12)
      expect(k).toBeGreaterThanOrEqual(0)
      seen.add(k)
      sum += f
    }
    expect(d.count).toBe(2 * n)
    expect([...seen].sort()).toEqual([0, 1, 2, 3])
    // Per-draw sd: sqrt(0.25 x (0.2^2 + 0.8^2)) / 1.5 = 0.275; of the mean 0.0019; 5 sd = 0.0097.
    expect(Math.abs(sum / n - 1)).toBeLessThan(0.0097)
  })

  it('equal weights give exactly (bit for bit) the count formula (n + k dmg) / (n x expected), with the same draws', () => {
    // So a part without a split, and a Breath of 10 equal shares, keep the old Monte Carlo numbers to the last bit; a weighted sum of
    // ten 0.1 weights rounds differently from (10 + k dmg) / 10.
    for (let seed = 1; seed <= 40; seed++) {
      for (const [weights, n] of [[[0.25, 0.25, 0.25, 0.25], 4], [TEN, 10], [[0.3, 0.3, 0.3], 3]] as const) {
        const a = new RandomDraws(seed)
        const b = new RandomDraws(seed)
        expect(drawCritFactor({ rate: 0.37, dmg: 1.7 }, weights, a)).toBe(drawCritFactor({ rate: 0.37, dmg: 1.7 }, n, b))
        expect(a.count).toBe(b.count)
      }
    }
  })

  it('X6: a 10-hit part (Breath) has 1/10 the variance of a 1-hit part, the same mean', () => {
    // Rate p = 50%, CRIT DMG d = 100%, expected E = 1.5. One hit: factor 1/1.5 or 2/1.5, variance p (1 - p) d^2 / E^2 = 0.25 / 2.25 =
    // 0.1111 (sd 0.333). Ten equal hits: variance p (1 - p) d^2 / (10 E^2) = 0.01111 (sd 0.105): the spread is sqrt(10) = 3.16x narrower.
    const stats = (hits: number | readonly number[], seed: number) => {
      const d = new RandomDraws(seed)
      const n = 40_000
      let s = 0
      let s2 = 0
      for (let i = 0; i < n; i++) {
        const f = drawCritFactor({ rate: 0.5, dmg: 1 }, hits, d)
        s += f
        s2 += f * f
      }
      const mean = s / n
      return { mean, variance: s2 / n - mean * mean }
    }
    const one = stats(1, 7)
    const ten = stats(TEN, 7)
    expect(one.variance).toBeCloseTo(0.25 / 2.25, 2)
    // Sample variance of the 10-hit factor: relative standard error ~ sqrt(2 / 40,000) = 0.7%; 5% is 7 of them.
    expect(Math.abs(ten.variance / (0.25 / 22.5) - 1)).toBeLessThan(0.05)
    expect(Math.abs(ten.mean - 1)).toBeLessThan(0.003) // sd of the mean 0.105 / 200 = 0.0005
    expect(Math.abs(one.mean - 1)).toBeLessThan(0.009) // 0.333 / 200 = 0.0017
  })

  it('refuses in-game hits that are empty, not finite or not above 0', () => {
    const d = new RandomDraws(1)
    expect(() => drawCritFactor({ rate: 0.5, dmg: 1 }, [], d)).toThrow(/positive hit count/)
    expect(() => drawCritFactor({ rate: 0.5, dmg: 1 }, [0.5, 0], d)).toThrow(/weight above 0/)
    expect(() => drawCritFactor({ rate: 0.5, dmg: 1 }, [Number.NaN], d)).toThrow(/weight above 0/)
  })
})

describe('checkHitSplit (fail fast)', () => {
  it('accepts shares that sum to 1 and refuses anything else', () => {
    expect(() => checkHitSplit(undefined, 'x')).not.toThrow()
    expect(() => checkHitSplit(TEN, 'x')).not.toThrow() // 10 x 0.1 sums to 0.9999999999999999
    expect(() => checkHitSplit([], 'x')).toThrow(/at least one/)
    expect(() => checkHitSplit([0.5, 0.4], 'x')).toThrow(/sum to 0.9/)
    expect(() => checkHitSplit([1.2, -0.2], 'x')).toThrow(/share of -0.2/)
    expect(() => checkHitSplit([Number.NaN], 'x')).toThrow(/share of NaN/)
  })
})

describe('realizeRandomGroups: the random hits a part got are its in-game hits', () => {
  it('a choice part that got 3 of 4 random hits carries 3 in-game hits; its rider the same 3', () => {
    // Two enemies, 4 random hits, chance 1/2 each: per part the expected share is 4 x 0.5 = 2 hits' worth.
    const parts: HitPart[] = [
      { shape: 'single', target: 'e1', scaling: 2, hit: 0, random: { hits: 4, chance: 0.5 } },
      { shape: 'single', target: 'e2', scaling: 2, hit: 0, random: { hits: 4, chance: 0.5 } },
      { shape: 'single', target: 'e1', scaling: 1, hit: 1, random: { hits: 4, chance: 0 } },
    ]
    for (let seed = 1; seed <= 50; seed++) {
      const out = realizeRandomGroups(parts, 'e1', new RandomDraws(seed), 'test')
      for (const p of out) {
        // Each landed random hit is one in-game hit: hitSplit has as many equal shares as the part's multiple has per-hit multiples.
        const perHit = p.hit === 0 ? 1 : 0.5 // 2 / (4 x 0.5) and the rider's 1 / 2
        const k = Math.round(p.scaling / perHit)
        expect(p.hitSplit).toEqual(Array.from({ length: k }, () => 1 / k))
      }
    }
  })

  it('a part with its own split keeps it inside each landed hit', () => {
    const parts: HitPart[] = [{ shape: 'single', target: 'e1', scaling: 2, hit: 0, random: { hits: 2, chance: 1 }, hitSplit: [0.2, 0.8] }]
    const out = realizeRandomGroups(parts, 'e1', new RandomDraws(1), 'test')
    expect(out[0]!.hitSplit).toEqual([0.1, 0.4, 0.1, 0.4])
  })
})

// ------------------------------------------------------------------ battles

/** A one-character battle whose Basic ATK deals 1,000 expected damage per 100% (crit inputs `crit`); its parts are `parts`. */
let crit: HitResult['crit'] = { rate: 0.5, dmg: 1 }
let parts: HitPart[] = [{ shape: 'single', scaling: 1, hit: 0 }]
const kernel: DamageKernel = {
  actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1, ...(crit !== undefined && { crit }) }], BREAK: [{ damage: 0 }] }),
}
const Zapper: Kit = {
  characterId: 'zapper',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (b, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => b.performAction(self.key, 'basic', 'basic', () => { b.attack({ attacker: self.key, ability: 'BASIC', parts }) }) },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}
const zapper: MemberSetup = {
  key: 'a',
  kit: Zapper,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: {
    unit: { characterId: 'zapper', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
}
function stageSpec(name: string, hp: number): EnemySpec {
  const p: EnemyProfile = {
    id: name, level: 95, atk: 100, spd: 1, hp, toughness: 300, res: 0, controlRes: 0,
    attacks: [{ id: 'wait', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'charge' }],
    pattern: [{ id: 'wait', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'charge' }],
  }
  return { profile: p, name, weaknesses: ['Fire'], rank: 'elite' }
}
function setup(o: Partial<BattleSetup> = {}): BattleSetup {
  return {
    members: [zapper],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: loadEnemyProfile('generic-moc'),
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: true },
    kernel,
    ...o,
  }
}
const firstBasic = (o: Partial<BattleSetup>) => new Battle(setup(o)).run().actions.find((x) => x.action === 'basic')!.damage
const strip = (list: HitPart[]): HitPart[] => list.map(({ hitSplit: _h, ...p }) => p as HitPart)

describe('in a battle with crits drawn (BattleSetup.random.crits)', () => {
  it('a 10-hit part of 100% deals one of 11 totals, 1,000 x (10 + k) / 15 for k crits; a 1-hit part one of 2', () => {
    crit = { rate: 0.5, dmg: 1 }
    const ten = Array.from({ length: 11 }, (_, k) => (1000 * (10 + k)) / 15)
    parts = [{ shape: 'single', scaling: 1, hit: 0, hitSplit: TEN }]
    const seen = new Set<number>()
    const tenHit: number[] = []
    for (let seed = 1; seed <= 400; seed++) {
      const d = firstBasic({ random: { seed, crits: true } })
      const k = ten.findIndex((a) => Math.abs(a - d) < 1e-6)
      expect(k).toBeGreaterThanOrEqual(0)
      seen.add(k)
      tenHit.push(d)
    }
    expect(seen.size).toBeGreaterThanOrEqual(7) // binomial(10, 0.5): k = 2..8 carry 98.9% of the mass
    parts = [{ shape: 'single', scaling: 1, hit: 0 }]
    const oneHit: number[] = []
    for (let seed = 1; seed <= 400; seed++) oneHit.push(firstBasic({ random: { seed, crits: true } }))
    for (const d of oneHit) expect([1000 / 1.5, 2000 / 1.5].some((v) => Math.abs(v - d) < 1e-6)).toBe(true)
    // sd: one hit 1,000 x 0.5 / 1.5 = 333; ten hits 333 / sqrt(10) = 105. Over 400 seeds the sample sd is within ~4% of each (5 SE ~ 18%).
    const sd = (xs: number[]) => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / xs.length) }
    expect(Math.abs(sd(oneHit) / 333.33 - 1)).toBeLessThan(0.18)
    expect(Math.abs(sd(tenHit) / 105.41 - 1)).toBeLessThan(0.18)
  })

  it('seeded: the same seed gives the same battle with hit splits; seeds differ from each other', () => {
    crit = { rate: 0.5, dmg: 1 }
    parts = [{ shape: 'aoe', scaling: 1, hit: 0, hitSplit: [0.2, 0.8] }, { shape: 'bounce', scaling: 0.5, hits: 4, hit: 0, hitSplit: [0.5, 0.5] }]
    const a = new Battle(setup({ enemyCount: 3, random: { seed: 11, crits: true } })).run()
    const b = new Battle(setup({ enemyCount: 3, random: { seed: 11, crits: true } })).run()
    expect(a).toEqual(b)
    const totals = new Set([11, 12, 13, 14, 15].map((seed) => new Battle(setup({ enemyCount: 3, random: { seed, crits: true } })).run().totalDamage))
    expect(totals.size).toBeGreaterThan(1)
  })

  it('a bounce whose hits are 2 in-game hits each: 4 landed bounces on one enemy draw 8 crits (9 totals), on a stage and a profile', () => {
    crit = { rate: 0.5, dmg: 1 }
    parts = [{ shape: 'bounce', scaling: 1, hits: 4, hit: 0, hitSplit: [0.5, 0.5] }]
    const allowed = Array.from({ length: 9 }, (_, k) => (4000 * (8 + k)) / (8 * 1.5))
    for (const where of [{ stage: { id: 'one', waves: [[stageSpec('tank', 1e12)]], targeting: 'highest-hp' as const } }, {}]) {
      const seen = new Set<number>()
      for (let seed = 1; seed <= 300; seed++) {
        const d = firstBasic({ random: { seed, crits: true }, ...where })
        const k = allowed.findIndex((x) => Math.abs(x - d) < 1e-6)
        expect(k).toBeGreaterThanOrEqual(0)
        seen.add(k)
      }
      expect(seen.size).toBeGreaterThanOrEqual(6)
    }
  })

  it('a blast of 2 in-game hits: the adjacent enemies draw their 2 hits too (4 totals each)', () => {
    // 3 enemies on the profile, the middle one the target: adjacent 50% split 30 / 70. An adjacent enemy takes 500 x (1 + 0.3 c1 + 0.7 c2) / 1.5.
    crit = { rate: 0.5, dmg: 1 }
    parts = [{ shape: 'blast', scaling: 1, adjacent: 0.5, hit: 0, hitSplit: [0.3, 0.7] }]
    const allowed = [1, 1.3, 1.7, 2].map((x) => (500 * x) / 1.5)
    const seen = new Set<number>()
    for (let seed = 1; seed <= 200; seed++) {
      const b = new Battle(setup({ enemyCount: 3, random: { seed, crits: true } }))
      const dealt: Array<{ enemy: string, damage: number }> = []
      b.timeline.bus.on('damageDealt', (d) => dealt.push(d))
      b.run()
      const firstAction = dealt.slice(0, 3)
      for (const d of firstAction.filter((x) => x.enemy !== b.primary)) {
        const k = allowed.findIndex((x) => Math.abs(x - d.damage) < 1e-6)
        expect(k).toBeGreaterThanOrEqual(0)
        seen.add(k)
      }
    }
    expect(seen.size).toBe(4)
  })

  it('a bad hitSplit stops the attack (fail fast), with or without the Monte Carlo option', () => {
    parts = [{ shape: 'single', scaling: 1, hit: 0, hitSplit: [0.5, 0.4] }]
    expect(() => firstBasic({})).toThrow(/hitSplit shares sum to 0.9/)
    expect(() => firstBasic({ random: { seed: 1, crits: true } })).toThrow(/hitSplit shares sum to 0.9/)
  })
})

describe('the expected value is unchanged by hitSplit (bit-identical results)', () => {
  // Every shape, on the profile at 1, 3 and 5 enemies and on a two-wave stage with deaths: the whole result with hitSplit equals the
  // result with every hitSplit removed. Also the Monte Carlo option without crits (random targets only): the split is read by the
  // crit draw alone, so the draws and results are the same.
  const SHAPES: HitPart[] = [
    { shape: 'single', scaling: 1, hit: 0, hitSplit: [0.2, 0.8], toughness: 30 },
    { shape: 'blast', scaling: 1, adjacent: 0.5, hit: 0, hitSplit: [0.3, 0.7], toughness: 30, adjacentToughness: 15 },
    { shape: 'aoe', scaling: 0.6, hit: 0, hitSplit: TEN, toughness: 15 },
    { shape: 'bounce', scaling: 0.3, hits: 5, hit: 0, hitSplit: [0.5, 0.5], toughness: 5 },
    { shape: 'single', scaling: 0.4, hit: 0, random: { hits: 3, chance: 1 / 3 }, hitSplit: [0.25, 0.75] },
  ]
  const stage = { id: 'two', waves: [[stageSpec('a', 4000), stageSpec('b', 9000), stageSpec('c', 6000)], [stageSpec('d', 20000)]], targeting: 'highest-hp' as const }
  const cases: Array<[string, Partial<BattleSetup>]> = [
    ['1 enemy', { enemyCount: 1 }],
    ['3 enemies', { enemyCount: 3 }],
    ['5 enemies', { enemyCount: 5 }],
    ['a two-wave stage', { stage, cycles: 3 }],
    ['3 enemies, random targets drawn (no crits)', { enemyCount: 3, random: { seed: 5 } }],
    ['the stage, random targets drawn (no crits)', { stage, cycles: 3, random: { seed: 9 } }],
  ]
  for (const [name, o] of cases) {
    it(name, () => {
      crit = { rate: 0.6, dmg: 1.5 }
      parts = SHAPES
      const withSplit: BattleResult = new Battle(setup({ cycles: 2, ...o })).run()
      parts = strip(SHAPES)
      const without: BattleResult = new Battle(setup({ cycles: 2, ...o })).run()
      expect(withSplit.totalDamage).toBeGreaterThan(0)
      expect(JSON.stringify(withSplit)).toBe(JSON.stringify(without))
    })
  }
})
