import { Battle } from '../battle/battle'
import type { BattleResult, BattleSetup } from '../battle/battle'

/**
 * The Monte Carlo option (local fork, 2026-12-09; DESIGN.md "Random targets on crowds"): one team's battle played once per seed with
 * random enemy targets drawn (`BattleSetup.random`), and the spread of what came out. The expected-value battle is not touched.
 */

/** What the option draws, and what stays expected value inside each seeded battle (written into the result). */
export const MONTE_CARLO_DRAWS = [
  'bounce targets, hit by hit (a stage: among the enemies still standing)',
  "kits' random-target groups (one choice per random hit)",
  "Pure Fiction's Concordant Truce hits, one by one among the enemies still standing",
  "Aha's Let There Be Laughter loops (ally or enemy, then which one)",
  "Silver Wolf LV.999's Top Loot Box effect (Sword / Kaboom / Bean; whether the box triggers stays expected value)",
  "an enemy's first-hit charm effect (the Autonomous Wand's Happiness Charm: its ATK up / every enemy advanced / its teammates stunned)",
  "Aventurine's Ultimate Blind Bet (1 to 7 points, uniform)",
] as const
export const MONTE_CARLO_NOT_DRAWN = [
  'whether a proc happens (an attack with a chance; Top Loot Box trigger odds)',
  "other kit-side random choices (Sparxie's gifts)",
  "random-target groups whose chances sum above 1 (a chance-weighted attack: Anaxa's extra Skill; counted per seed as kept_expected)",
  'debuff chances (K22 states)',
  'crits (decision 3)',
  'enemy targeting of allies (by aggro; see --death-risk)',
  "kit-side effects computed from a hit's chance (Welt's Slow at the chance his hit landed)",
  'enemy crowd control on allies (Imprisonment: left out)',
] as const
/** Drawn only when asked (`--random-draw`; DESIGN.md "Crits and enemy targets drawn"), else expected value. */
export const MONTE_CARLO_CRITS = "crits, each in-game damage hit (HitPart.hitSplit) from the CRIT Rate it was priced with (Break, Super Break and DoT never crit)"
export const MONTE_CARLO_ALLY_TARGETS = "enemy targets of allies, by aggro (single, bounce hit by hit, blast's main target, an AoE's N random targets and main target)"
export const MONTE_CARLO_ALLY_CC =
  "enemy crowd control on allies: each hit's Imprisonment roll (chance x (1 + the enemy's Effect Hit Rate) x (1 - Effect RES) x (1 - Crowd Control RES)); a landed one, unless resisted (immunity, debuff block, guard) or blocked (Firewall), delays the ally, bars its Ultimate and costs its next turn (a dispel gives the turn back)"

/** What a seeded battle draws (`MONTE_CARLO_DRAWS` plus the asked extras) and what stays expected value. */
export function drawnAndNot(o: { crits?: boolean, allyTargets?: boolean, allyCc?: boolean } = {}): { drawn: string[], notDrawn: string[] } {
  return {
    drawn: [
      ...MONTE_CARLO_DRAWS, ...(o.crits === true ? [MONTE_CARLO_CRITS] : []), ...(o.allyTargets === true ? [MONTE_CARLO_ALLY_TARGETS] : []),
      ...(o.allyCc === true ? [MONTE_CARLO_ALLY_CC] : []),
    ],
    notDrawn: MONTE_CARLO_NOT_DRAWN.filter((x) =>
      !(o.crits === true && x.startsWith('crits')) && !(o.allyTargets === true && x.startsWith('enemy targeting of allies')) &&
      !(o.allyCc === true && x.startsWith('enemy crowd control on allies'))
    ),
  }
}

/** One boss's HP fraction at a cycle end (0 once defeated). */
export interface BossHpPoint {
  cycle: number
  at: number
  enemy: string
  hp: number
}

/** One seeded battle, as the aggregation reads it (seed null: the expected-value battle). */
export interface SeedRun {
  seed: number | null
  totalDamage: number
  cleared?: boolean
  clearedAt?: number
  clearCycle?: number
  points?: number
  waves: { wave: number, clearedAt?: number, cycle?: number }[]
  bossHp: BossHpPoint[]
  /** Random numbers the battle drew. */
  draws: number
  /** Random-target groups the battle left in expected value (`RandomDraws.keptExpected`). */
  keptExpected: number
}

/** Mean, spread and percentiles of a quantity over the seeds that have it. */
export interface Spread {
  n: number
  mean: number
  sd: number
  p5: number
  p50: number
  p95: number
  min: number
  max: number
}

export interface MonteCarloReport {
  seeds: number
  baseSeed: number
  drawn: readonly string[]
  notDrawn: readonly string[]
  totalDamage: Spread
  /** Stages only. */
  clearedShare?: number
  clearAv?: Spread
  clearCycle?: Spread & { histogram: { cycle: number, seeds: number }[] }
  points?: Spread
  waves?: { wave: number, clearedAt: Spread }[]
  bossHp?: { cycle: number, enemy: string, at: Spread, hp: Spread }[]
  /** The expected-value battle read the same way, for comparison (set by the runner). */
  ev?: SeedRun
  perSeed: SeedRun[]
}

/** Plays `setup` once per seed `baseSeed`, ..., `baseSeed + seeds - 1` and aggregates. */
export function runMonteCarlo(setup: BattleSetup, options: { seeds: number, baseSeed: number, crits?: boolean, allyTargets?: boolean, allyCc?: boolean }): MonteCarloReport {
  const { seeds, baseSeed } = options
  if (!(Number.isInteger(seeds) && seeds >= 1)) throw new Error(`The Monte Carlo option needs a whole number of seeds, 1 or more; got ${seeds}`)
  if (!Number.isInteger(baseSeed)) throw new Error(`The Monte Carlo option needs a whole-number base seed, got ${baseSeed}`)
  const runs: SeedRun[] = []
  for (let i = 0; i < seeds; i++) runs.push(runSeed(setup, baseSeed + i, options))
  return { ...aggregate(runs, baseSeed), ...drawnAndNot(options) }
}

/** One seeded battle, with every boss's HP fraction recorded at each cycle end. */
export function runSeed(setup: BattleSetup, seed: number, draw: { crits?: boolean, allyTargets?: boolean, allyCc?: boolean } = {}): SeedRun {
  const battle = new Battle({ ...setup, random: { seed, ...(draw.crits === true && { crits: true }), ...(draw.allyTargets === true && { allyTargets: true }), ...(draw.allyCc === true && { allyCc: true }) } })
  const bossHp = watchBosses(battle)
  const result = battle.run()
  return seedRun(seed, result, bossHp, battle.random?.count ?? 0, battle.random?.keptExpected ?? 0)
}

/** Records every boss's HP fraction at each cycle end of a stage battle (call before `run`; reads only, changes nothing). */
export function watchBosses(battle: Battle): BossHpPoint[] {
  const bossHp: BossHpPoint[] = []
  battle.timeline.bus.on('cycleEnd', ({ cycle, at }) => {
    if (!battle.enemies.mortal) return
    for (const e of battle.enemies.report()) {
      if (battle.enemies.specOf(e.id).rank !== 'boss') continue
      bossHp.push({ cycle, at, enemy: e.name, hp: e.maxHp > 0 ? Math.max(0, e.hp) / e.maxHp : 0 })
    }
  })
  return bossHp
}

/** What the aggregation reads from one battle. */
export function seedRun(seed: number | null, result: BattleResult, bossHp: BossHpPoint[], draws: number, keptExpected = 0): SeedRun {
  const stage = result.stage
  return {
    seed,
    totalDamage: result.totalDamage,
    ...(stage !== undefined && { cleared: stage.cleared }),
    ...(stage?.clearedAt !== undefined && { clearedAt: stage.clearedAt }),
    ...(stage?.clearCycle !== undefined && { clearCycle: stage.clearCycle }),
    ...(stage?.score !== undefined && { points: stage.score.points }),
    waves: (stage?.waves ?? []).map((w) => ({ wave: w.wave, ...(w.clearedAt !== undefined && { clearedAt: w.clearedAt }), ...(w.cycle !== undefined && { cycle: w.cycle }) })),
    bossHp,
    draws,
    keptExpected,
  }
}

/** The aggregate of seeded runs (exported for tests). */
export function aggregate(runs: readonly SeedRun[], baseSeed: number): MonteCarloReport {
  const staged = runs.some((r) => r.cleared !== undefined)
  const report: MonteCarloReport = {
    seeds: runs.length,
    baseSeed,
    drawn: MONTE_CARLO_DRAWS,
    notDrawn: MONTE_CARLO_NOT_DRAWN,
    totalDamage: spread(runs.map((r) => r.totalDamage))!,
    perSeed: [...runs],
  }
  if (!staged) return report
  report.clearedShare = runs.filter((r) => r.cleared === true).length / runs.length
  const clearAv = spread(runs.flatMap((r) => (r.clearedAt !== undefined ? [r.clearedAt] : [])))
  if (clearAv !== undefined) report.clearAv = clearAv
  const cycles = runs.flatMap((r) => (r.clearCycle !== undefined ? [r.clearCycle] : []))
  const clearCycle = spread(cycles)
  if (clearCycle !== undefined) {
    const histogram = [...new Set(cycles)].sort((a, b) => a - b).map((cycle) => ({ cycle, seeds: cycles.filter((c) => c === cycle).length }))
    report.clearCycle = { ...clearCycle, histogram }
  }
  const points = spread(runs.flatMap((r) => (r.points !== undefined ? [r.points] : [])))
  if (points !== undefined) report.points = points
  const waveIds = [...new Set(runs.flatMap((r) => r.waves.map((w) => w.wave)))].sort((a, b) => a - b)
  report.waves = waveIds.flatMap((wave) => {
    const s = spread(runs.flatMap((r) => r.waves.filter((w) => w.wave === wave && w.clearedAt !== undefined).map((w) => w.clearedAt!)))
    return s === undefined ? [] : [{ wave, clearedAt: s }]
  })
  const keys = new Map<string, { cycle: number, enemy: string }>()
  for (const r of runs) for (const p of r.bossHp) keys.set(`${p.cycle}\u0000${p.enemy}`, { cycle: p.cycle, enemy: p.enemy })
  report.bossHp = [...keys.values()]
    .sort((a, b) => a.cycle - b.cycle || a.enemy.localeCompare(b.enemy))
    .map(({ cycle, enemy }) => {
      // One value per seed that reached this cycle end with this boss on record (a boss name twice in one cycle: the lowest HP).
      const perSeed = runs.flatMap((r) => {
        const pts = r.bossHp.filter((p) => p.cycle === cycle && p.enemy === enemy)
        if (pts.length === 0) return []
        const low = pts.reduce((a, b) => (b.hp < a.hp ? b : a))
        return [low]
      })
      return { cycle, enemy, at: spread(perSeed.map((p) => p.at))!, hp: spread(perSeed.map((p) => p.hp))! }
    })
  return report
}

/** The spread of `values` (undefined when empty). Percentiles by linear interpolation between order statistics. */
export function spread(values: readonly number[]): Spread | undefined {
  if (values.length === 0) return undefined
  for (const v of values) if (!Number.isFinite(v)) throw new Error(`Monte Carlo: a seed produced ${v}; every quantity must be a finite number`)
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  const mean = sorted.reduce((s, v) => s + v, 0) / n
  const sd = n > 1 ? Math.sqrt(sorted.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1)) : 0
  const q = (p: number) => {
    const x = p * (n - 1)
    const lo = Math.floor(x)
    const hi = Math.min(n - 1, lo + 1)
    return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (x - lo)
  }
  return { n, mean, sd, p5: q(0.05), p50: q(0.5), p95: q(0.95), min: sorted[0]!, max: sorted[n - 1]! }
}
