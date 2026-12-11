import type { Battle } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { ELEMENTS } from '../stage/stage'

/**
 * How many different Weakness Types an enemy has (DESIGN.md, K28): the number Anaxa's Qualitative Disclosure (5 or more),
 * his Qualitative Shift trace (4% DEF ignored per type) and The Great Cosmic Enterprise (DMG per type) all read.
 *
 * Every Weakness counts (user ruling 2026-12-11, "Yes, count it"): the enemy's own list (`Battle.isWeakTo`) and every applied one
 * (`Battle.addWeaknessSource`: Anaxa's implants and Sublimation, Silver Wolf's implant, any later source), as the game's own count
 * reads every Weakness the enemy holds (`ByHasStanceWeak` over the seven Types). As expected values (K22):
 * - The expected count is the sum over the seven Types of `Battle.weaknessChance` (`expectedWeaknessTypes`): exact by linearity,
 *   whatever the sources' correlations. An effect linear in the count reads it (The Great Cosmic Enterprise).
 * - An effect that is a step in the count (Disclosure at 5 or more) needs P(count >= 5), not a step of the expected count: the kit
 *   that has one keeps the count's distribution (Anaxa: the enemy's own Types plus his live implants, a Poisson-binomial) and folds
 *   the other sources in with `foldOtherSources`.
 * Applied Weaknesses are DISJOINT (local fork, 2026-12-11; `Battle.weaknessChance`): every source adds only a Type the enemy lacks,
 * reading the others' as held, so every live implant is one more Type. So another source counts as its own number of Types, whose
 * mean is the sum of its chances over the Types not on the enemy's own list (Silver Wolf's one implant: the chance it is there),
 * drawn as that mean's whole part plus one more with its fraction (one implant: a Bernoulli), independent of the kit's own count.
 * The sum over Types of `weaknessChance` (min(1, the sources' sum) per Type) is then the mean of that distribution, so the two
 * counts agree. Until 2026-12-11 the sources were independent and the fold went Type by Type (his Basic ATK then her Skill on a
 * 3-Type enemy: 4.703125 Types where the game has 5).
 * A kit that keeps such a distribution registers its expected count here for its member; an item that reads "the wearer's enemy's
 * number of Weakness Types" asks for it here and gets `expectedWeaknessTypes` when no kit has registered one.
 */

/** The game has seven elements, so an enemy has at most seven Weakness Types. */
export const MAX_WEAKNESS_TYPES = 7

/** Under this a count's distance to a whole number is float noise from the sums. */
const WHOLE_EPSILON = 1e-9

/**
 * The enemy's own count, its list only: 'all' is every type, a list is its length (a repeated element counts once). With `enemy`,
 * that enemy's own list (a stage gives each enemy its own; for an enemy profile it is the scenario's).
 */
export function scenarioWeaknessTypes(battle: Battle, enemy?: UnitId): number {
  const weaknesses = enemy === undefined ? battle.weaknesses : battle.weaknessesOf(enemy)
  return weaknesses === 'all' ? MAX_WEAKNESS_TYPES : Math.min(MAX_WEAKNESS_TYPES, new Set(weaknesses).size)
}

/**
 * The expected number of Weakness Types `enemy` has, applied ones included: the sum of `Battle.weaknessChance` over the seven Types
 * (whole when nothing is random; with no applied Weakness it is `scenarioWeaknessTypes`).
 */
export function expectedWeaknessTypes(battle: Battle, enemy: UnitId): number {
  const sum = ELEMENTS.reduce((total, type) => total + battle.weaknessChance(enemy, type), 0)
  const count = Math.min(MAX_WEAKNESS_TYPES, sum)
  return Math.abs(count - Math.round(count)) < WHOLE_EPSILON ? Math.round(count) : count
}

/**
 * `distribution` (P(k Types), k = 0 to 7, as a kit counts with its own applied Weaknesses, `source`) with every other source's
 * folded in: each other source adds its own number of Types (disjoint, header), the sum of its chances over the Types not on the
 * enemy's own list, as its whole part plus a Bernoulli of its fraction, independent of the rest. Returns `distribution` itself when
 * no other source holds any Type (so a battle without one is unchanged to the bit).
 */
export function foldOtherSources(battle: Battle, enemy: UnitId, distribution: number[], source: string): number[] {
  const added = new Map<string, number>()
  for (const type of ELEMENTS) {
    if (battle.isWeakTo(enemy, type)) continue
    for (const { source: other, chance } of battle.appliedWeaknessChances(enemy, type, source)) added.set(other, (added.get(other) ?? 0) + chance)
  }
  let out = distribution
  for (const mean of added.values()) {
    if (!(mean > 0)) continue
    const whole = Math.floor(mean)
    const fraction = mean - whole
    const next = new Array<number>(MAX_WEAKNESS_TYPES + 1).fill(0)
    out.forEach((q, k) => {
      next[Math.min(MAX_WEAKNESS_TYPES, k + whole)]! += q * (1 - fraction)
      next[Math.min(MAX_WEAKNESS_TYPES, k + whole + 1)]! += q * fraction
    })
    out = next
  }
  return out
}

/** An enemy's expected number of Weakness Types (a fraction when implants landed at a chance, K22). */
export type WeaknessCounter = (enemy: UnitId) => number

const counters = new WeakMap<Battle, Map<string, WeaknessCounter>>()

/** `member` (a member key) keeps its own per-enemy count; `weaknessTypesFor` reads it for that member's equipment. */
export function registerWeaknessCounter(battle: Battle, member: string, counter: WeaknessCounter): void {
  const byMember = counters.get(battle) ?? new Map<string, WeaknessCounter>()
  byMember.set(member, counter)
  counters.set(battle, byMember)
}

/**
 * The number of Weakness Types `enemy` has for `member`'s effects: the count that member's kit keeps (Anaxa's, from his
 * distribution), else `expectedWeaknessTypes` (every source). Reads state only, so it is safe to call from `attackerState`.
 */
export function weaknessTypesFor(battle: Battle, member: string, enemy: UnitId): number {
  const counter = counters.get(battle)?.get(member)
  return counter === undefined ? expectedWeaknessTypes(battle, enemy) : counter(enemy)
}
