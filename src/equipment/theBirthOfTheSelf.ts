import type { LightConeModule } from './equipment'

/**
 * The Birth of the Self (21006), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21006 .gamedata-merged`). Local fork
 * 2026-12-06, for Herta (1013).
 * Summary: the wearer's Follow-Up ATK DMG +24% (S1) to +48% (S5); +24% to +48% more if the enemy target's current HP percentage is at
 * or below 50%.
 *
 * The first part is always on and Fribbels adds it itself (`lightcone/4star/TheBirthOfTheSelf.ts`, FUA DMG boost). The second is its
 * switch `enemyHp50FuaBuff` (default on), which the module sets per enemy at every pricing from that enemy's HP as it is when the
 * hit is priced: on at 50% or less of its Max HP. An enemy profile without HP never qualifies (the literal fallback: there is no HP
 * to read). HP is the engine's expected HP (DESIGN.md, "Known approximations").
 * IN-GAME CHECK (HE4): read per hit against the enemy hit (each enemy of an AoE Follow-Up on its own), as Fribbels' per-target switch.
 */

const LINE = 0.5

export const TheBirthOfTheSelf: LightConeModule = {
  kind: 'lightCone',
  id: '21006',
  name: 'The Birth of the Self',

  create(battle) {
    const { enemies } = battle
    const atOrBelow = (enemy: string): boolean => {
      if (!enemies.known(enemy) || enemies.specOf(enemies.hpHolder(enemy)).profile.hp === undefined) return false
      const max = enemies.maxHp(enemy)
      return max > 0 && enemies.hp(enemy) <= LINE * max
    }
    return {
      attackerState: (enemy) => ({ lightConeConditionals: { enemyHp50FuaBuff: atOrBelow(enemy) } }),
    }
  },
}
