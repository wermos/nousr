import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Cruising in the Stellar Sea (24001), from the in-game text (`node tools/gamedata/lc-text.mjs 24001 .gamedata-merged`). Local fork
 * 2026-12-10, for Archer (1015). Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/CruisingInTheStellarSea.ts`.
 * Text (S1; S2-S5 in brackets): "Increases the wearer's CRIT Rate by 8% [10 / 12 / 14 / 16%], and increases their CRIT Rate against
 * enemies with HP percentage 50% or less by an extra 8% [...]. When the wearer defeats an enemy, their ATK is increased by 20% [25 / 30
 * / 35 / 40%] for 2 turn(s)."
 *
 * Config (`.gamedata-full/Config/ConfigAbility/Equip/EquipmemtAbility.json`, `MEquip_24001_Main`): `OnBeforeHitAll` (before every hit
 * of the wearer) with `ByCompareHPRatio` of the hit's defender `LessEqual` param 1 -> `ModifyDamageData Attacker_CriticalChance` param 2;
 * `OnTriggerDeath` (the wearer defeats an enemy) -> `MEquip_24001_AttackAddedRatio` (ATK% param 3, `Stacking ReplaceByCaster`) on the
 * wearer with `LifeTime` param 4 (2 turns).
 *
 * Kind of each part:
 * - The first CRIT Rate: always on, Fribbels adds it itself.
 * - The extra CRIT Rate: Fribbels' switch `enemyHp50CrBoost` (default OFF). The module turns it on when the enemy being priced is at 50%
 *   of its Max HP or less (`Enemies.hp` / `Enemies.maxHp`, the engine's expected HP, a shared HP pool's holder for a linked summon).
 *   An enemy whose profile has no HP is never at 50% or less: off (the honest side).
 * - The ATK: Fribbels' switch `enemyDefeatedAtkBuff` (default ON). The module keeps it as a modifier on the wearer, applied (or
 *   refreshed to 2 turns) when an enemy is defeated with the wearer's hit as the killing blow (`enemyDefeated.killer`; a memosprite's
 *   kill is not the wearer's; a forced defeat has no killer), counted at the end of the wearer's turns, the engine's default (the turn
 *   it was applied in does not count). Enemies of an enemy profile never die: off there.
 *
 * Approximations:
 * - The HP check is made once per priced attack, before it: a multi-hit attack whose earlier hits take the enemy to 50% prices its
 *   later hits without the extra CRIT Rate (the game checks before every hit). The HP is the expected value (DESIGN.md "Known
 *   approximations": thresholds on expected values).
 * IN-GAME CHECK (CS-1): whether "2 turns" counts the wearer's turn in which the kill happened (built: no, as Geniuses' Repose HE5).
 */

export const CRUISING_ATK = 'lightcone.24001.atk'
const TURNS = 2
const HP_LINE = 0.5
/** Float slack at the 50% line. */
const EPSILON = 1e-9

export const CruisingInTheStellarSea: LightConeModule = {
  kind: 'lightCone',
  id: '24001',
  name: 'Cruising in the Stellar Sea',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, enemies } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(Number.isInteger(level) && level >= 1 && level <= 5)) throw new Error(`Cruising in the Stellar Sea: superimposition must be 1 to 5, got ${level}`)

    timeline.bus.on('enemyDefeated', ({ killer }) => {
      if (killer === undefined || killer.unit !== me || killer.memosprite) return
      timeline.modifiers.apply({ id: CRUISING_ATK, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })

    /** Whether the enemy is at 50% of its Max HP or less. False for an enemy without HP. */
    const low = (enemy: UnitId): boolean => {
      if (!enemies.known(enemy) || enemies.specOf(enemies.hpHolder(enemy)).profile.hp === undefined) return false
      return enemies.hp(enemy) <= HP_LINE * enemies.maxHp(enemy) + EPSILON
    }

    return {
      attackerState: (enemy) => ({
        lightConeConditionals: { enemyHp50CrBoost: low(enemy), enemyDefeatedAtkBuff: timeline.modifiers.has(me, CRUISING_ATK) },
      }),
    }
  },
}
