import { weaknessTypesFor } from '../kits/weaknessTypes'
import type { LightConeModule } from './equipment'

/**
 * The Great Cosmic Enterprise (22004), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 22004`).
 * Summary: the wearer's ATK +8% (S1; 10 / 12 / 14 / 16%), always on, which Fribbels adds itself (its game data lists it as
 * `AttackAddedRatio`). For every different Weakness Type an enemy target has, the wearer deals 4% more DMG to it (S1; 5 / 6 / 7 /
 * 8%), up to 7 Types.
 *
 * Fribbels has one switch, `weaknessTypes` (a slider 0 to 7, default 7), and applies `weaknessTypes x DMG%` as a DMG boost
 * (`vendor/hsr-optimizer/src/lib/conditionals/lightcone/4star/TheGreatCosmicEnterprise.ts`). This module supplies it per enemy and
 * live. Every Weakness the enemy holds counts, its own and every applied one (Anaxa's implants and Sublimation, Silver Wolf's
 * implant; user ruling 2026-12-11): the count the wearer's kit keeps when it keeps one (Anaxa's distribution, DESIGN.md K28), else
 * the sum of `Battle.weaknessChance` over the seven Types (7 for the default 'all'; the enemy's own list's length when nothing is
 * applied): see `src/kits/weaknessTypes.ts`. The count may be fractional (Weaknesses applied at a chance); the DMG term is linear
 * in it, so that is its expected value.
 * Fribbels caps the slider at 7, and so does the count.
 *
 * It is a light cone effect of the wearer only: no teammate content, nothing for a teammate's attack.
 *
 * Until 2026-12-11 a wearer other than Anaxa read the scenario's count (the lead's K28 reading) and nobody counted Silver Wolf's
 *   implant; the user's ruling counts every Weakness for every wearer.
 */

export const TheGreatCosmicEnterprise: LightConeModule = {
  kind: 'lightCone',
  id: '22004',
  name: 'The Great Cosmic Enterprise',

  create(battle, wearer) {
    const me = wearer.key
    const level = wearer.kernel.unit.superimposition
    if (!Number.isInteger(level) || level < 1 || level > 5) {
      throw new Error(`The Great Cosmic Enterprise: superimposition must be 1 to 5, got ${level}`)
    }
    return {
      attackerState: (enemy) => ({ lightConeConditionals: { weaknessTypes: weaknessTypesFor(battle, me, enemy) } }),
    }
  },
}
