import { describe, expect, it } from 'vitest'
import type { EngineEvents } from '../engine'
import type { EnemyProfile } from '../enemy/profile'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { Battle } from './battle'
import type { BattleSetup, HitPart, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'
import { drawBounces, drawEvenly, drawOnStanding, hitWeights, RandomDraws, realizeRandomGroups } from './randomDraws'

/**
 * The Monte Carlo option (DESIGN.md "Random targets on crowds"): random enemy targets drawn with a seed instead of split by chance.
 * Expected values below come from the rule "each random hit lands on one enemy, each with chance 1 / N" (game text "bounce onto random
 * enemies", `Bounce_SelectTarget`), not from the engine's own output.
 */

const profile = loadEnemyProfile('generic-moc')

/** 1,000 damage per 100% of the multiple. */
const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 0 }] }) }

let calls: HitPart[][] = []
const Roller: Kit = {
  characterId: 'roller',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (b, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => b.performAction(self.key, 'basic', 'basic', () => {
          for (const parts of calls) b.attack({ attacker: self.key, ability: 'BASIC', parts })
        }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const roller: MemberSetup = {
  key: 'a',
  kit: Roller,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: {
    unit: { characterId: 'roller', lightConeId: 'none', eidolon: 0, superimposition: 1 },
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

/** One action (the Roller's Basic at AV 100) with the given attack calls; damage per enemy and the action record. */
function oneAction(attackCalls: HitPart[][], o: { seed?: number, enemyCount?: number, stage?: EnemySpec[] } = {}) {
  calls = attackCalls
  const setup: BattleSetup = {
    members: [roller],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile,
    enemyCount: o.stage?.length ?? o.enemyCount ?? 5,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: true },
    kernel,
    ...(o.stage !== undefined && { stage: { id: 'test', waves: [o.stage], targeting: 'highest-hp' as const } }),
    ...(o.seed !== undefined && { random: { seed: o.seed } }),
  }
  const battle = new Battle(setup)
  const byEnemy = new Map<string, number>()
  const toughness: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => {
    byEnemy.set(e.enemy, (byEnemy.get(e.enemy) ?? 0) + e.damage)
    toughness.push(e)
  })
  const result = battle.run()
  return { battle, action: result.actions[0]!, byEnemy, total: result.totalDamage }
}

const bounce = (hits: number, toughness?: number): HitPart[] => [{ shape: 'bounce', scaling: 1, hits, hit: 0, ...(toughness !== undefined && { toughness }) }]

describe('RandomDraws', () => {
  it('the same seed gives the same numbers; another seed others', () => {
    const a = new RandomDraws(7)
    const b = new RandomDraws(7)
    const c = new RandomDraws(8)
    const seq = (d: RandomDraws) => Array.from({ length: 20 }, () => d.uniform())
    const sa = seq(a)
    expect(seq(b)).toEqual(sa)
    expect(seq(c)).not.toEqual(sa)
    expect(sa.every((x) => x >= 0 && x < 1)).toBe(true)
    expect(a.count).toBe(20)
  })

  it('refuses a seed that is not a whole number, and chances that sum above 1', () => {
    expect(() => new RandomDraws(1.5)).toThrow(/whole number/)
    expect(() => new RandomDraws(Number.NaN)).toThrow(/whole number/)
    expect(() => new RandomDraws(1).choose([0.6, 0.6])).toThrow(/sum to 1.2/)
    expect(() => new RandomDraws(1).choose([Number.NaN])).toThrow(/finite/)
    expect(() => hitWeights(-1)).toThrow(/0 or more/)
    expect(() => hitWeights(Infinity)).toThrow(/finite/)
  })

  it('splits a fractional hit count into whole hits and one hit of the fraction', () => {
    expect(hitWeights(3)).toEqual([1, 1, 1])
    const w = hitWeights(2.25)
    expect(w).toHaveLength(3)
    expect(w[2]).toBeCloseTo(0.25, 12)
    expect(hitWeights(0)).toEqual([])
  })

  it('choose: each index about as often as its chance, -1 for what is left', () => {
    const d = new RandomDraws(3)
    const counts = new Map<number, number>()
    const n = 20_000
    for (let i = 0; i < n; i++) {
      const k = d.choose([0.5, 0.25])
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    // Binomial sd for p = 0.25 at n = 20,000: sqrt(n p (1 - p)) = 61; 5 sd = 306.
    expect(Math.abs(counts.get(0)! - 10_000)).toBeLessThan(400)
    expect(Math.abs(counts.get(1)! - 5_000)).toBeLessThan(306)
    expect(Math.abs(counts.get(-1)! - 5_000)).toBeLessThan(306)
  })
})

describe('a drawn bounce on an enemy profile (enemies never die)', () => {
  it('each hit lands whole on one enemy: every enemy takes a multiple of one hit, and the total is the expected-value total', () => {
    // 10 hits of 100% at 1,000 per 100%: 10,000 in all, on any split.
    for (const seed of [1, 2, 3]) {
      const { byEnemy, total, action } = oneAction([bounce(10)], { seed })
      expect(total).toBeCloseTo(10_000, 6)
      for (const d of byEnemy.values()) expect(d / 1000).toBeCloseTo(Math.round(d / 1000), 9)
      // A drawn hit is certain: the enemies hit have chance 1 and the others are not hit at all.
      expect(Object.values(action.hitChance).every((p) => p === 1)).toBe(true)
      expect(action.enemiesHit.sort()).toEqual([...byEnemy.keys()].sort())
    }
  })

  it('the same seed gives the same battle', () => {
    const a = oneAction([bounce(10)], { seed: 11 })
    const b = oneAction([bounce(10)], { seed: 11 })
    expect([...a.byEnemy]).toEqual([...b.byEnemy])
    const others = [12, 13, 14, 15].map((seed) => JSON.stringify([...oneAction([bounce(10)], { seed }).byEnemy].sort()))
    expect(others.some((x) => x !== JSON.stringify([...a.byEnemy].sort()))).toBe(true)
  })

  it('the mean over many seeds is the expected-value split (each enemy 1/5 of 10 hits = 2,000)', () => {
    const ev = oneAction([bounce(10)])
    for (const d of ev.byEnemy.values()) expect(d).toBeCloseTo(2000, 6)
    const n = 1000
    const sum = new Map<string, number>()
    for (let seed = 1; seed <= n; seed++) {
      for (const [e, d] of oneAction([bounce(10)], { seed }).byEnemy) sum.set(e, (sum.get(e) ?? 0) + d)
    }
    // One enemy's share: Binomial(10, 1/5) hits, sd sqrt(10 x 0.2 x 0.8) x 1,000 = 1,265; the mean of 1,000 seeds has sd 40; 5 sd = 200.
    expect(sum.size).toBe(5)
    for (const s of sum.values()) expect(Math.abs(s / n - 2000)).toBeLessThan(200)
  })

  it('a bounce\'s toughness goes where its hits went', () => {
    const { battle } = oneAction([bounce(10, 3)], { seed: 5, enemyCount: 3 })
    const lost = battle.enemies.ids.map((id) => profile.toughness! - battle.enemies.toughness(id))
    // 10 hits x 3 toughness = 30 in all, in whole hits of 3.
    expect(lost.reduce((a, b) => a + b, 0)).toBeCloseTo(30, 9)
    for (const t of lost) expect(t / 3).toBeCloseTo(Math.round(t / 3), 9)
  })
})

describe('a drawn bounce on a stage (enemies leave at fatal damage)', () => {
  it('an enemy takes no hit after the one that defeats it; the hits nobody could take are left over', () => {
    // x 1,500 HP needs 2 hits of 1,000, y 2,500 needs 3: 5 hits clear the field, 5 of the 10 are left, whatever the order.
    // (Expected value shares 1.5 + 2.5 = 4 hits and leaves 6.)
    for (const seed of [1, 2, 3, 4, 5]) {
      const { battle, byEnemy, action } = oneAction([bounce(10)], { seed, stage: [stageSpec('x', 1500), stageSpec('y', 2500)] })
      expect(battle.bouncesLeft[0]).toBeCloseTo(5, 9)
      // Drawn hits are certain: both enemies were hit, each with chance 1.
      expect(action.hitChance).toEqual({ enemy1: 1, enemy2: 1 })
      expect(byEnemy.get('enemy1')).toBeCloseTo(2000, 6)
      expect(byEnemy.get('enemy2')).toBeCloseTo(3000, 6)
    }
    expect(oneAction([bounce(10)], { stage: [stageSpec('x', 1500), stageSpec('y', 2500)] }).battle.bouncesLeft[0]).toBeCloseTo(6, 9)
  })

  it('without kills the mean over many seeds is the expected-value split', () => {
    const big = () => [stageSpec('x', 1e9), stageSpec('y', 1e9), stageSpec('z', 1e9)]
    const n = 600
    const sum = new Map<string, number>()
    for (let seed = 1; seed <= n; seed++) for (const [e, d] of oneAction([bounce(9)], { seed, stage: big() }).byEnemy) sum.set(e, (sum.get(e) ?? 0) + d)
    // 9 hits on 3 enemies: 3,000 each; sd per seed sqrt(9 x 1/3 x 2/3) x 1,000 = 1,414, mean of 600 has sd 58; 5 sd = 290.
    for (const s of sum.values()) expect(Math.abs(s / n - 3000)).toBeLessThan(290)
  })
})

describe('drawBounces and drawEvenly', () => {
  it('an enemy held by its HP lock stays a target and takes later hits (wasted)', () => {
    const room = new Map([['boss', 1000], ['add', 1e9]])
    const perHit = new Map([['boss', 1000], ['add', 1000]])
    const { hits } = drawBounces(40, ['boss', 'add'], perHit, room, new Set(['boss']), new RandomDraws(2))
    // The boss stays among the targets: about half of the 40 hits, far more than the 1 its room takes.
    expect(hits.get('boss')!).toBeGreaterThan(5)
    expect(hits.get('boss')! + hits.get('add')!).toBe(40)
  })

  it('drawOnStanding: room is the fatal Elation DMG; an enemy the HP lock holds stays a target, a dying add leaves', () => {
    const enemies = {
      damageToFatal: (id: string, e?: number) => (e === 1 ? (id === 'boss' ? 1000 : 1500) : Number.NaN),
      locksAtZero: (id: string) => id === 'boss',
    }
    const price = new Map([['boss', 1000], ['add', 1000]])
    const landed = drawOnStanding(30, ['boss', 'add'], price, enemies, new RandomDraws(4))
    // The add leaves at its 2nd hit; the boss, held, takes every other hit of the 30.
    expect(landed.get('add')).toBe(2)
    expect(landed.get('boss')).toBe(28)
  })

  it('drawEvenly puts every hit weight somewhere, a fractional last hit at its fraction', () => {
    const landed = drawEvenly(3.5, 4, new RandomDraws(9))
    expect(landed.reduce((a, b) => a + b, 0)).toBeCloseTo(3.5, 12)
    expect(landed.filter((x) => Math.abs(x - Math.round(x)) > 1e-9)).toHaveLength(1)
  })
})

describe('kits\' random-target groups (K17), drawn', () => {
  /** Lightning-Lord style: 3 random hits, one blast part per enemy at chance 1/3, each stating its expected share. */
  const family = (ids: string[], hits: number): HitPart[] => ids.map((target) => ({
    shape: 'blast', scaling: hits / ids.length, adjacent: (0.5 * hits) / ids.length, target, hit: 0, toughness: (30 * hits) / ids.length,
    random: { hits, chance: 1 / ids.length },
  }))

  it('each hit picks one choice: a part gets its whole per-hit multiple per hit it got, the others are dropped', () => {
    const parts = family(['e1', 'e2', 'e3'], 3)
    const out = realizeRandomGroups(parts, 'e2', new RandomDraws(4), 'test')
    // Per hit: 100% main, 50% adjacent, 30 toughness. 3 hits in all.
    const hits = out.map((p) => p.scaling)
    expect(hits.reduce((a, b) => a + b, 0)).toBeCloseTo(3, 12)
    for (const p of out) {
      if (p.shape !== 'blast') throw new Error('blast expected')
      expect(p.random).toBeUndefined()
      expect(p.adjacent).toBeCloseTo(0.5 * p.scaling, 12)
      expect(p.toughness).toBeCloseTo(30 * p.scaling, 12)
      expect(p.scaling).toBeCloseTo(Math.round(p.scaling), 12)
    }
  })

  it('the mean over many seeds is each part\'s expected share', () => {
    const parts = family(['e1', 'e2', 'e3'], 2)
    const sum = new Map<string, number>()
    const n = 6000
    const draws = new RandomDraws(1)
    for (let i = 0; i < n; i++) {
      for (const p of realizeRandomGroups(parts, 'e2', draws, 'test')) {
        const t = p.shape === 'blast' ? p.target! : ''
        sum.set(t, (sum.get(t) ?? 0) + p.scaling)
      }
    }
    // Expected share 2/3 per target; per draw sd sqrt(2 x 1/3 x 2/3) = 0.667, mean of 6,000 sd 0.0086; 5 sd = 0.043.
    for (const t of ['e1', 'e2', 'e3']) expect(Math.abs(sum.get(t)! / n - 2 / 3)).toBeLessThan(0.043)
  })

  it('a rider (chance 0) follows the hits that landed on its enemy; one with no choice on its enemy is left as it was', () => {
    // Welt's Skill: one random hit at 1/2 on e1 or e2 (each part 0.5 = 1 x 1/2), a Talent rider on each at 0.5 x 0.6.
    const parts: HitPart[] = [
      { shape: 'single', target: 'e1', scaling: 0.5, hit: 0, random: { hits: 1, chance: 0.5, group: 'g' } },
      { shape: 'single', target: 'e2', scaling: 0.5, hit: 0, random: { hits: 1, chance: 0.5, group: 'g' } },
      { shape: 'single', target: 'e1', scaling: 0.3, hit: 1, random: { hits: 1, chance: 0, group: 'g' } },
      { shape: 'single', target: 'e2', scaling: 0.3, hit: 1, random: { hits: 1, chance: 0, group: 'g' } },
      { shape: 'single', target: 'e3', scaling: 0.2, hit: 2, random: { hits: 1, chance: 0, group: 'other' } },
    ]
    for (const seed of [1, 2, 3, 4]) {
      const out = realizeRandomGroups(parts, 'e1', new RandomDraws(seed), 'test')
      const main = out.filter((p) => p.hit === 0)
      const riders = out.filter((p) => p.hit === 1)
      expect(main).toHaveLength(1)
      expect(main[0]!.scaling).toBeCloseTo(1, 12)
      // The rider on the enemy the hit landed on: 0.3 / (1 x 0.5) = 0.6; the other rider is gone.
      expect(riders).toHaveLength(1)
      expect(riders[0]!.scaling).toBeCloseTo(0.6, 12)
      expect((riders[0] as { target?: string }).target).toBe((main[0] as { target?: string }).target)
      // A group with no choice part: unchanged, still random.
      expect(out.find((p) => p.hit === 2)).toEqual(parts[4])
    }
  })

  it('leaves a group whose chances sum above 1 (a chance-weighted attack) in expected value and counts it', () => {
    // Anaxa's extra Skill at weight 0.5: each enemy carries 0.5 x the chance the Skill reaches it (1 for all three here): sum 1.5.
    const parts: HitPart[] = ['e1', 'e2', 'e3'].map((target) => ({ shape: 'single', target, scaling: 0.35, hit: 0, random: { hits: 1, chance: 0.5, group: 'skill' } }))
    const draws = new RandomDraws(1)
    expect(realizeRandomGroups(parts, 'e1', draws, 'test')).toEqual(parts)
    expect(draws.keptExpected).toBe(1)
    expect(draws.count).toBe(0)
  })

  it('refuses parts of one group with different hit counts', () => {
    const parts: HitPart[] = [
      { shape: 'single', target: 'e1', scaling: 1, hit: 0, random: { hits: 2, chance: 0.5 } },
      { shape: 'single', target: 'e2', scaling: 1, hit: 0, random: { hits: 3, chance: 0.5 } },
    ]
    expect(() => realizeRandomGroups(parts, 'e1', new RandomDraws(1), 'x\'s BASIC attack')).toThrow(/x's BASIC attack: random group "random" has parts with different hit counts/)
  })

  it('in a battle: the action hits only the drawn enemies, each with chance 1', () => {
    const ids = ['enemy1', 'enemy2', 'enemy3', 'enemy4', 'enemy5']
    const parts: HitPart[] = ids.map((target) => ({ shape: 'single', target, scaling: 1 / 5, hit: 0, random: { hits: 1, chance: 1 / 5 } }))
    const ev = oneAction([parts])
    expect(ev.action.expectedEnemiesHit).toBeCloseTo(1, 12)
    expect(Object.values(ev.action.hitChance).every((p) => Math.abs(p - 0.2) < 1e-12)).toBe(true)
    const { action, byEnemy, total } = oneAction([parts], { seed: 3 })
    expect(action.enemiesHit).toHaveLength(1)
    expect(action.hitChance[action.enemiesHit[0]!]).toBe(1)
    expect(byEnemy.get(action.enemiesHit[0]!)).toBeCloseTo(1000, 9)
    expect(total).toBeCloseTo(1000, 9)
  })
})
