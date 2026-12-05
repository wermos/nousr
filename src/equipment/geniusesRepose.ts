import type { LightConeModule } from './equipment'

/**
 * Geniuses' Repose (21020), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21020 .gamedata-merged`). Local fork
 * 2026-12-06, for Herta (1013).
 * Summary: the wearer's ATK +16% (S1) to +32% (S5), always on: Fribbels adds it from its superimposition table. When the wearer
 * defeats an enemy, the wearer's CRIT DMG +24% to +48% for 3 turns: Fribbels' switch `defeatedEnemyCdBuff` (default on).
 *
 * The module keeps the CRIT DMG buff as a modifier on the wearer, applied (or refreshed to 3 turns) when an enemy is defeated with the
 * wearer's hit as the killing blow (`enemyDefeated.killer`; a memosprite's kill is not the wearer's), counted at the end of the wearer's
 * turns, the engine's default (the turn it was applied in does not count). A forced defeat (no killer) gives nothing. Enemies of an
 * enemy profile never die, so there it never comes up.
 * IN-GAME CHECK (HE5): whether "3 turns" counts the wearer's turn in which the kill happened (built: no).
 */

const TURNS = 3
export const GENIUSES_REPOSE_CD = 'lightcone.21020.cd'

export const GeniusesRepose: LightConeModule = {
  kind: 'lightCone',
  id: '21020',
  name: "Geniuses' Repose",

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    timeline.bus.on('enemyDefeated', ({ killer }) => {
      if (killer === undefined || killer.unit !== me || killer.memosprite) return
      timeline.modifiers.apply({ id: GENIUSES_REPOSE_CD, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })
    return {
      attackerState: () => ({ lightConeConditionals: { defeatedEnemyCdBuff: timeline.modifiers.has(me, GENIUSES_REPOSE_CD) } }),
    }
  },
}
