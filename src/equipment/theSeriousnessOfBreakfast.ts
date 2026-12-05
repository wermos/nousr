import type { LightConeModule } from './equipment'

/**
 * The Seriousness of Breakfast (21027), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21027 .gamedata-merged`). Local
 * fork 2026-12-06, for Herta (1013).
 * Summary: the wearer's DMG +12% (S1) to +24% (S5), always on: Fribbels adds it from its superimposition table. For every enemy the
 * wearer defeats, ATK +4% to +8%, stacking up to 3 times: Fribbels' count `defeatedEnemyAtkStacks` (default 3).
 *
 * The module counts the enemies defeated with the wearer's hit as the killing blow (`enemyDefeated.killer`; a memosprite's kill is not
 * the wearer's; a forced defeat has no killer), capped at 3, kept for the rest of the battle (the text gives no duration). Enemies of an
 * enemy profile never die: 0 stacks there.
 */

const MAX_STACKS = 3

export const TheSeriousnessOfBreakfast: LightConeModule = {
  kind: 'lightCone',
  id: '21027',
  name: 'The Seriousness of Breakfast',

  create(battle, wearer) {
    const me = wearer.key
    let stacks = 0
    battle.timeline.bus.on('enemyDefeated', ({ killer }) => {
      if (killer === undefined || killer.unit !== me || killer.memosprite) return
      stacks = Math.min(MAX_STACKS, stacks + 1)
    })
    return {
      attackerState: () => ({ lightConeConditionals: { defeatedEnemyAtkStacks: stacks } }),
    }
  },
}
