import type { SetModule } from './equipment'

/**
 * Sigonia, the Unclaimed Desolation (ornament set 313), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 313
 * .gamedata-merged`). Local fork 2026-12-06 (Herta's equipped ornaments).
 * Summary: 2 pieces: CRIT Rate +4% (always on; Fribbels adds it itself). When an enemy target gets defeated, the wearer's CRIT DMG +4%,
 * stacking up to 10 times: Fribbels' count `setConditionals['Sigonia, the Unclaimed Desolation']` (0 to 10, default 4).
 *
 * The module counts every enemy defeated by damage, whoever dealt it (the text names no killer), capped at 10, kept for the rest of the
 * battle (no duration in the text). A forced defeat (an enemy that left with its summoner, a mode's rule: `enemyDefeated.forced`) is not
 * counted. Enemies of an enemy profile never die: 0 stacks there.
 * IN-GAME CHECK (HE6): whether an enemy that leaves without being killed (a summon that leaves with its summoner, Pure Fiction's wave
 * change) adds a stack.
 */

const NAME = 'Sigonia, the Unclaimed Desolation'
const MAX_STACKS = 10

export const SigoniaTheUnclaimedDesolation: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: NAME,
  setId: '313',

  create(battle) {
    let stacks = 0
    battle.timeline.bus.on('enemyDefeated', ({ forced }) => {
      if (forced === true) return
      stacks = Math.min(MAX_STACKS, stacks + 1)
    })
    return {
      attackerState: () => ({ setConditionals: { [NAME]: stacks } }),
    }
  },
}
