import type { EquipmentInstance, SetModule, SetPieces } from './equipment'

/**
 * Ever-Glorious Magical Girl (set 129), from the in-game text (`node tools/gamedata/lc-text.mjs --set 129 .gamedata-merged`). Fribbels:
 * `vendor/hsr-optimizer/src/lib/sets/relics/EverGloriousMagicalGirl.ts`.
 * Summary: 2 pieces: CRIT DMG +16% (always on, Fribbels adds it). 4 pieces: "The Elation DMG dealt by the wearer and their memosprites
 * ignores 10% of targets' DEF. For every 5 accumulated Punchline allies gain, the Elation DMG dealt additionally ignores 1% of targets'
 * DEF, stacking up to 10 time(s)."
 *
 * The 4-piece DEF ignore is Fribbels' `setConditionals['Ever-Glorious Magical Girl']` (`valueEverGloriousMagicalGirl`, the stack count
 * 0 to 10; default 10): 10% + 1% per stack on the wearer's Elation DMG. The module gives it the live count: floor(accumulated / 5), at
 * most 10, where "accumulated" is every Punchline the team has gained in the battle (`Elation.accumulatedPunchline`: gains only, from
 * any source, Aha's refill included; consumption does not lower it). Nothing is given to teammates (it is the wearer's own).
 *
 * KNOWN APPROXIMATION: Punchline is an expected value (Sparxie's random gifts), and the stack count is the floor of the expected total,
 * a threshold on an expected value (DESIGN.md, "Known approximations").
 * IN-GAME CHECK: "accumulated" counts from the start of the battle, and Punchline gained before the wearer's first action counts.
 */

const NAME = 'Ever-Glorious Magical Girl'
const PER_STACK = 5
const MAX_STACKS = 10

/** Stacks for an accumulated Punchline total. */
export const magicalGirlStacks = (accumulated: number): number => Math.min(MAX_STACKS, Math.floor(accumulated / PER_STACK + 1e-9))

export const EverGloriousMagicalGirl: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '129',

  create(battle, _wearer, pieces: SetPieces): EquipmentInstance {
    if (pieces < 4) return {}
    return {
      attackerState: () => ({ setConditionals: { [NAME]: magicalGirlStacks(battle.elation.accumulatedPunchline) } }),
    }
  },
}
