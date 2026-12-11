import type { UnitId } from '../engine/events'
import type { HitPart } from './battle'
import { mulberry32 } from './deathRisk'

/**
 * Random enemy targets for the Monte Carlo option (local fork, 2026-12-09; DESIGN.md "Random targets on crowds").
 *
 * The engine is expected value (decision 4): a random target is split over the enemies by its chance. With `BattleSetup.random`
 * the battle owns one `RandomDraws` and the places that split a random ENEMY target draw it instead: a bounce (`drawBounces`,
 * `drawEvenly`), a kit's random-target group (`realizeRandomGroups`) and Pure Fiction's Concordant Truce. Without the option none of
 * this runs. The same seed gives the same draws, so a seeded battle is as deterministic as the expected-value one.
 */
export class RandomDraws {
  private readonly next: () => number
  /** How many numbers were drawn (for the result and for tests). */
  count = 0
  /**
   * Random-target groups left in expected value because their chances are not one hit's disjoint choices (they sum above 1: a
   * chance-weighted attack such as Anaxa's extra Skill, whose parts carry "weight x the chance the Skill reaches it").
   */
  keptExpected = 0

  constructor(readonly seed: number) {
    if (!Number.isInteger(seed)) throw new Error(`A random seed must be a whole number, got ${seed}`)
    // Scramble the seed once, so that seeds 1, 2, 3, ... start far apart in mulberry32's sequence.
    const scrambled = Math.floor(mulberry32(seed)() * 4294967296)
    this.next = mulberry32(scrambled)
  }

  /** A number in [0, 1). */
  uniform(): number {
    this.count++
    return this.next()
  }

  /** An index in [0, n), each with chance 1 / n. */
  index(n: number): number {
    if (!(Number.isInteger(n) && n >= 1)) throw new Error(`RandomDraws.index needs a whole number of choices, 1 or more; got ${n}`)
    return Math.min(n - 1, Math.floor(this.uniform() * n))
  }

  /**
   * An index by chances (each in [0, 1], summing to at most 1); -1 = none (the chance left over).
   */
  choose(chances: readonly number[]): number {
    let total = 0
    for (const c of chances) {
      if (!(Number.isFinite(c) && c >= 0)) throw new Error(`RandomDraws.choose needs chances that are finite and 0 or more; got ${c}`)
      total += c
    }
    if (total > 1 + 1e-9) throw new Error(`RandomDraws.choose: the chances sum to ${total}, above 1`)
    let r = this.uniform()
    for (let i = 0; i < chances.length; i++) {
      r -= chances[i]!
      if (r < 0) return i
    }
    return -1
  }
}

/**
 * The hits of a count that may be fractional: whole hits of weight 1, then one hit of the fraction left (a bounce count scaled by a
 * chance), so the weights add up to `hits` exactly.
 */
export function hitWeights(hits: number): number[] {
  if (!(Number.isFinite(hits) && hits >= 0)) throw new Error(`A hit count must be a finite number of 0 or more, got ${hits}`)
  const out: number[] = []
  let left = hits
  while (left > 1e-12) {
    const w = Math.min(1, left)
    out.push(w)
    left -= w
  }
  return out
}

/** `hits` random hits on `n` targets that never leave (an enemy profile): the hit weight each target got. */
export function drawEvenly(hits: number, n: number, draws: RandomDraws): number[] {
  const landed = new Array<number>(n).fill(0)
  for (const w of hitWeights(hits)) landed[draws.index(n)]! += w
  return landed
}

/**
 * The drawn counterpart of `shareBounces` (src/battle/battle.ts): `hits` random hits among `targets`, one at a time, each on an enemy
 * still standing, chosen uniformly. An enemy leaves once the damage it took reaches its `room` (Infinity = never); one in `held` (a
 * phase change's HP lock) stays a target after its room is used and wastes the hits it gets. Same tolerances as `shareBounces`.
 * Returns the hit weight per enemy and the hits left when nobody stands (`room` is lowered by what each enemy took).
 */
export function drawBounces(
  hits: number,
  targets: readonly UnitId[],
  perHit: ReadonlyMap<UnitId, number>,
  room: Map<UnitId, number>,
  held: ReadonlySet<UnitId>,
  draws: RandomDraws,
): { hits: Map<UnitId, number>, left: number } {
  const landed = new Map<UnitId, number>(targets.map((t) => [t, 0]))
  const roomLeft = (t: UnitId) => (room.get(t) ?? Infinity) > 1e-9 * Math.max(1, perHit.get(t) ?? 0)
  const standing = targets.filter((t) => (room.get(t) ?? Infinity) > 1e-9 || held.has(t))
  let left = hits
  for (const w of hitWeights(hits)) {
    if (standing.length === 0) break
    const i = draws.index(standing.length)
    const t = standing[i]!
    landed.set(t, landed.get(t)! + w)
    const r = room.get(t) ?? Infinity
    if (Number.isFinite(r)) room.set(t, r - (perHit.get(t) ?? 0) * w)
    left -= w
    if (!roomLeft(t) && !held.has(t)) standing.splice(i, 1)
  }
  return { hits: landed, left: Math.max(0, left) }
}

/**
 * `drawBounces` for hits a mode or mechanic deals straight to HP (Pure Fiction's Concordant Truce): each enemy's room is its fatal
 * damage for Elation DMG (`Enemies.damageToFatal(id, 1)`), and an enemy its phase change's HP lock will hold stays a target.
 */
export function drawOnStanding(
  hits: number,
  ids: readonly UnitId[],
  price: ReadonlyMap<UnitId, number>,
  enemies: { damageToFatal(id: UnitId, elationShare?: number): number, locksAtZero(id: UnitId): boolean },
  draws: RandomDraws,
): Map<UnitId, number> {
  const room = new Map(ids.map((id) => [id, enemies.damageToFatal(id, 1)]))
  const held = new Set(ids.filter((id) => enemies.locksAtZero(id)))
  return drawBounces(hits, ids, price, room, held, draws).hits
}

/**
 * Draws the kits' random-target groups (K17 `HitPart.random`) of an attack's parts. Parts with `chance` > 0 in a group are the
 * choices of one random hit; for each of the group's hits one choice is picked by its chance (or none, with what is left). A choice
 * part then deals its per-hit multiple, `scaling / (hits x chance)`, times the hits it got (adjacent and toughness alike), and is no
 * longer random; a part that got no hit is dropped. A part with chance 0 in the group (a rider on the hit's landing) is scaled by the
 * hits that landed on its target over the expected hits there; a rider whose target no choice part aims at is left as it was.
 * Parts outside any group and bounce parts are returned unchanged. `primary` resolves a part without a target. A group whose
 * choice chances sum above 1 is not one hit's disjoint choices (a chance-weighted attack: Anaxa's extra Skill marks each enemy with
 * "weight x the chance the Skill reaches it"); it is left in expected value and counted in `draws.keptExpected`.
 */
export function realizeRandomGroups(
  parts: readonly HitPart[],
  primary: UnitId,
  draws: RandomDraws,
  describe: string,
): HitPart[] {
  const groups = new Map<string, number[]>()
  parts.forEach((part, i) => {
    if (part.random === undefined || part.shape === 'bounce') return
    const key = part.random.group ?? 'random'
    const list = groups.get(key) ?? []
    list.push(i)
    groups.set(key, list)
  })
  if (groups.size === 0) return [...parts]
  const targetOf = (part: HitPart): UnitId => (part.shape === 'single' || part.shape === 'blast' ? (part.target ?? primary) : primary)
  /** Per part index: its multiplier (0 drops it); absent = unchanged. */
  const factor = new Map<number, number>()
  /** Per part index: the weight of each random hit that landed for it (its in-game hits for the crit draw). */
  const landed = new Map<number, number[]>()
  for (const [key, members] of groups) {
    const hits = parts[members[0]!]!.random!.hits
    for (const i of members) {
      if (parts[i]!.random!.hits !== hits) throw new Error(`${describe}: random group "${key}" has parts with different hit counts`)
    }
    const choices = members.filter((i) => parts[i]!.random!.chance > 0)
    const riders = members.filter((i) => !(parts[i]!.random!.chance > 0))
    if (choices.length === 0) continue
    if (!(hits > 0)) {
      for (const i of choices) factor.set(i, 0)
      for (const i of riders) factor.set(i, 0)
      continue
    }
    const chances = choices.map((i) => parts[i]!.random!.chance)
    for (const c of chances) {
      if (!Number.isFinite(c)) throw new Error(`${describe}: random group "${key}" has a part with chance ${c}`)
    }
    if (chances.reduce((a, b) => a + b, 0) > 1 + 1e-9) {
      draws.keptExpected++
      continue
    }
    const got = new Array<number>(choices.length).fill(0)
    /** Per choice, the weight of each random hit it got, in order (for its in-game hits: `landedSplit`). */
    const gotHits = choices.map((): number[] => [])
    for (const w of hitWeights(hits)) {
      const pick = draws.choose(chances)
      if (pick >= 0) {
        got[pick]! += w
        gotHits[pick]!.push(w)
      }
    }
    // Per target: the expected hits there and the hits that landed there (for riders).
    const expectedOn = new Map<UnitId, number>()
    const landedOn = new Map<UnitId, number>()
    const landedHitsOn = new Map<UnitId, number[]>()
    choices.forEach((i, k) => {
      const c = chances[k]!
      const t = targetOf(parts[i]!)
      expectedOn.set(t, (expectedOn.get(t) ?? 0) + hits * c)
      landedOn.set(t, (landedOn.get(t) ?? 0) + got[k]!)
      landedHitsOn.set(t, [...(landedHitsOn.get(t) ?? []), ...gotHits[k]!])
      factor.set(i, got[k]! / (hits * c))
      if (gotHits[k]!.length > 0) landed.set(i, gotHits[k]!)
    })
    for (const i of riders) {
      const t = targetOf(parts[i]!)
      const expected = expectedOn.get(t)
      if (expected === undefined || !(expected > 0)) continue
      factor.set(i, (landedOn.get(t) ?? 0) / expected)
      const on = landedHitsOn.get(t) ?? []
      if (on.length > 0) landed.set(i, on)
    }
  }
  const out: HitPart[] = []
  parts.forEach((part, i) => {
    const f = factor.get(i)
    if (f === undefined) {
      out.push(part)
      return
    }
    if (!Number.isFinite(f) || f < 0) throw new Error(`${describe}: drew a multiplier of ${f} for hit ${part.hit}; it must be finite and 0 or more`)
    if (f === 0) return
    const { random: _random, ...rest } = part
    const scaled = { ...rest, scaling: part.scaling * f } as HitPart
    if (part.toughness !== undefined) scaled.toughness = part.toughness * f
    if (part.adjacentToughness !== undefined) scaled.adjacentToughness = part.adjacentToughness * f
    if (scaled.shape === 'blast' && part.shape === 'blast') scaled.adjacent = part.adjacent * f
    // Each random hit that landed is the part's own in-game hit(s) (local fork 2026-12-11, DESIGN.md "One crit per in-game hit").
    const hitsLanded = landed.get(i)
    if (hitsLanded !== undefined) scaled.hitSplit = landedSplit(hitsLanded, part.hitSplit)
    out.push(scaled)
  })
  return out
}

/**
 * The `hitSplit` of a part that landed `hits` times (random hits of a group, by weight: 1 for a whole hit, a fraction for the last hit
 * of a fractional count), each landing being the part's own in-game hits `split` (default one): every in-game hit's share of the whole.
 * The shares sum to 1. Read only by the crit draw.
 */
export function landedSplit(hits: readonly number[], split: readonly number[] = [1]): number[] {
  const total = hits.reduce((t, w) => t + w, 0)
  if (!(total > 0)) throw new Error(`A part's landed hits must weigh more than 0, got ${hits.join(', ')}`)
  const out: number[] = []
  for (const w of hits) for (const s of split) out.push((w / total) * s)
  return out
}

/**
 * Fail fast on a part's `hitSplit` (DESIGN.md "One crit per in-game hit"): at least one share, each finite and above 0, summing to 1
 * (within 1e-9). `describe` names the attack in the error.
 */
export function checkHitSplit(split: readonly number[] | undefined, describe: string): void {
  if (split === undefined) return
  if (split.length === 0) throw new Error(`${describe}: hitSplit needs at least one in-game hit`)
  let total = 0
  for (const s of split) {
    if (!(Number.isFinite(s) && s > 0)) throw new Error(`${describe}: hitSplit has a share of ${s}; each in-game hit's share must be finite and above 0`)
    total += s
  }
  if (Math.abs(total - 1) > 1e-9) throw new Error(`${describe}: hitSplit shares sum to ${total}; they must sum to 1`)
}

/**
 * The in-game hits that one enemy takes from the parts asking one kernel hit, as weights for `drawCritFactor` (local fork 2026-12-11,
 * DESIGN.md "One crit per in-game hit"). Per part: the multiple it asks of that enemy, how many times it landed there (`count`: a
 * bounce's landed hits, possibly with a fractional last hit; 1 otherwise) and its `hitSplit` (default one hit). Each landing is cut into
 * the part's in-game hits by their shares, and an in-game hit weighs its share of the multiple.
 */
export function critHitWeights(entries: readonly { multiple: number, count: number, split?: readonly number[] }[]): number[] {
  const out: number[] = []
  for (const { multiple, count, split } of entries) {
    for (const w of hitWeights(count)) for (const s of split ?? [1]) out.push(multiple * (w / count) * s)
  }
  return out
}

/**
 * Crits drawn (`BattleSetup.random.crits`; DESIGN.md "Crits and enemy targets drawn"): the factor that turns one enemy's expected
 * price for a kernel hit into a drawn one. The hit stands for `hits` in-game hits (a bounce's landed hits, else 1); each crits with
 * chance `rate` (the game rolls every hit on every target), so with k crits of n the damage is
 * (n - k + k (1 + dmg)) / (n x (rate (1 + dmg) + 1 - rate)) times the expected value. A hit without crit inputs (Break, DoT, a fake
 * kernel), or with a rate of 0 or 1, draws nothing and keeps its price. A fractional hit count is rounded (at least 1).
 *
 * `hits` may instead be the in-game hits' weights (`critHitWeights`; local fork 2026-12-11, DESIGN.md "One crit per in-game hit"): one
 * draw per in-game hit, in order, each crit adding `dmg` times its weight, so the factor is sum w_i (1 + c_i dmg) / (sum w_i x
 * (rate (1 + dmg) + 1 - rate)) with c_i 1 for a crit. Equal weights give exactly the formula above with n = their number.
 */
export function drawCritFactor(crit: { rate: number, dmg: number } | undefined, hits: number | readonly number[], draws: RandomDraws): number {
  if (crit === undefined) return 1
  const { rate, dmg } = crit
  if (!(Number.isFinite(rate) && Number.isFinite(dmg) && dmg > -1)) throw new Error(`A crit draw needs a finite CRIT Rate and CRIT DMG above -100%, got ${rate} / ${dmg}`)
  if (typeof hits !== 'number') {
    if (hits.length === 0) throw new Error('A crit draw needs a positive hit count, got no in-game hits')
    for (const w of hits) if (!(Number.isFinite(w) && w > 0)) throw new Error(`A crit draw needs in-game hits of a finite weight above 0, got ${w}`)
  } else if (!(Number.isFinite(hits) && hits > 0)) throw new Error(`A crit draw needs a positive hit count, got ${hits}`)
  if (rate <= 0 || rate >= 1) return 1
  const expected = rate * (1 + dmg) + 1 - rate
  if (typeof hits !== 'number' && hits.some((w) => w !== hits[0])) {
    let total = 0
    let drawn = 0
    for (const w of hits) {
      total += w
      drawn += draws.uniform() < rate ? w * (1 + dmg) : w
    }
    return drawn / (total * expected)
  }
  const n = typeof hits === 'number' ? Math.max(1, Math.round(hits)) : hits.length
  let k = 0
  for (let i = 0; i < n; i++) if (draws.uniform() < rate) k++
  return (n + k * dmg) / (n * expected)
}

/**
 * Enemy targets of allies drawn (`BattleSetup.random.allyTargets`; DESIGN.md "Crits and enemy targets drawn"): for one enemy attack,
 * the hits each standing ally takes, where the expected-value engine gives every ally its aggro share (`Enemies.act`). `shares` are
 * the allies' chances (aggro / the team's aggro, or 1 for a forced target), in `allies` order.
 * - single: one ally, drawn by share, takes 1 main hit;
 * - bounce: each of `hits` hits drawn by share;
 * - blast: the main target drawn by share; its neighbours in line take 1 adjacent hit each;
 * - aoe: every ally 1 hit, or with `randomTargets` N that many distinct allies drawn evenly; an AoE with a main target
 *   (`mainMultiplier`) also draws its main ally by share (`isMain`).
 */
export function drawAllyHits(
  target: 'single' | 'bounce' | 'blast' | 'aoe',
  shares: readonly number[],
  draws: RandomDraws,
  o: { hits?: number, randomTargets?: number, withMain?: boolean } = {},
): Array<{ main: number, adjacent: number, isMain: boolean }> {
  const n = shares.length
  const out = shares.map(() => ({ main: 0, adjacent: 0, isMain: false }))
  if (n === 0) return out
  const total = shares.reduce((t, x) => t + x, 0)
  if (!(total > 0)) throw new Error(`An ally-target draw needs aggro shares that sum above 0, got ${shares.join(', ')}`)
  const pick = (): number => {
    const i = draws.choose(shares.map((x) => x / total))
    return i < 0 ? n - 1 : i // the leftover of a rounding
  }
  switch (target) {
    case 'single':
      out[pick()]!.main = 1
      break
    case 'bounce': {
      const hits = o.hits ?? 1
      if (!(Number.isInteger(hits) && hits >= 0)) throw new Error(`A drawn bounce needs a whole number of hits, got ${hits}`)
      for (let h = 0; h < hits; h++) out[pick()]!.main += 1
      break
    }
    case 'blast': {
      const i = pick()
      out[i]!.main = 1
      if (i > 0) out[i - 1]!.adjacent = 1
      if (i < n - 1) out[i + 1]!.adjacent = 1
      break
    }
    case 'aoe': {
      if (o.randomTargets === undefined) for (const x of out) x.main = 1
      else {
        const left = shares.map((_, i) => i)
        for (let t = 0; t < Math.min(o.randomTargets, n); t++) out[left.splice(draws.index(left.length), 1)[0]!]!.main = 1
      }
      if (o.withMain === true) out[pick()]!.isMain = true
      break
    }
  }
  return out
}
