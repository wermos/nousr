import type { Battle } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { Element } from '../scenario/types'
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
 *   the other sources in with `foldOtherSources`, each Type another source holds and the kit does not as one more Type at that
 *   chance, the Types independent (exact when the chances are whole; Silver Wolf's implant of an uncertain Type is one Bernoulli
 *   per Type, so two such Types can count at once: the approximation of her kit's header).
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
 * `distribution` (P(k Types), k = 0 to 7, as a kit counts with its own applied Weaknesses) with the Weaknesses every other source
 * applies folded in: per Type not on the enemy's own list, another source holds it (`Battle.weaknessChance` without `source`) and the
 * kit does not (`held`, the chance the kit's own Weaknesses hold it): one more Type at that chance, independent. Returns
 * `distribution` itself when no other source holds any Type (so a battle without one is unchanged to the bit).
 */
export function foldOtherSources(battle: Battle, enemy: UnitId, distribution: number[], source: string, held: (type: Element) => number): number[] {
  let out = distribution
  for (const type of ELEMENTS) {
    if (battle.isWeakTo(enemy, type)) continue
    const extra = battle.weaknessChance(enemy, type, source) * (1 - Math.min(1, held(type)))
    if (!(extra > 0)) continue
    const next = new Array<number>(MAX_WEAKNESS_TYPES + 1).fill(0)
    out.forEach((q, k) => {
      next[k]! += q * (1 - extra)
      next[Math.min(MAX_WEAKNESS_TYPES, k + 1)]! += q * extra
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
