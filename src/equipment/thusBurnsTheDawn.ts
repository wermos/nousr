import type { LightConeModule } from './equipment'

/**
 * Thus Burns the Dawn (23044), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23044`).
 * Summary: the wearer's base SPD +12 (14, 16, 18, 20 by superimposition). Ignores 18% (22.5%, 27%, 31.5%, 36%) of the target's DEF.
 * After the wearer uses Ultimate, gains "Blazing Sun", removed at the start of the turn; while holding it, DMG dealt +60% (78%, 96%,
 * 114%, 132%).
 *
 * Kind of each part:
 * - Base SPD: a light cone stat in Fribbels' data (`superimpositions.BaseSpeed`), part of the member's basic SPD.
 * - DEF ignore: always on. Fribbels switch `defPen`, given true.
 * - Blazing Sun: Fribbels switch `dmgBuff` (its value by superimposition). A modifier on the wearer, `BLAZING_SUN`, put on after any
 *   Ultimate action of the wearer (`actionUsed`, kind 'ultimate': for Phainon the transformation and the final hit) and taken off at
 *   the start of the wearer's next own turn. An extra turn (`TurnInfo.extra`) does not remove it: Khaslana "does not enter his own
 *   turn", so his extra turns are read as not "the turn" (Fribbels' Phainon benchmark has it on through the transformation).
 *   IN-GAME CHECK (the recording's buff list of 2026-12-04 names no Blazing Sun, but it lists only part of the 24 buffs).
 * Nothing for teammates.
 */

const ID = '23044'
export const BLAZING_SUN = 'lightcone.23044.blazing_sun'

export const ThusBurnsTheDawn: LightConeModule = {
  kind: 'lightCone',
  id: ID,
  name: 'Thus Burns the Dawn',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(level >= 1 && level <= 5)) throw new Error(`Thus Burns the Dawn: superimposition must be 1 to 5, got ${level}`)

    timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.kind === 'ultimate') timeline.modifiers.apply({ id: BLAZING_SUN, target: me, source: me })
    })
    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === me && !turn.extra) timeline.modifiers.remove(me, BLAZING_SUN)
    })

    return {
      attackerState: () => ({ lightConeConditionals: { defPen: true, dmgBuff: timeline.modifiers.has(me, BLAZING_SUN) } }),
    }
  },
}
