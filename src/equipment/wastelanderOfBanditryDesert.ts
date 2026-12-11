import { certain, IMPRISONED } from '../battle/battle'
import type { SetModule } from './equipment'

/**
 * Wastelander of Banditry Desert (set 112), from the in-game text (`node tools/gamedata/lc-text.mjs --set 112 .gamedata-merged`). Local
 * fork 2026-12-10. Fribbels: `vendor/hsr-optimizer/src/lib/sets/relics/WastelanderOfBanditryDesert.ts`.
 * Text: 2 pieces, "Increases Imaginary DMG by 10%." 4 pieces, "When dealing DMG to debuffed enemy targets, the wearer has their CRIT Rate
 * increased by 10%. And when they deal DMG to Imprisoned enemy targets, their CRIT DMG increases by 20%."
 *
 * Config (`.gamedata-full/Config/ConfigAbility/Equip/RelicAbility.json`, `MRelic_112_Main`): `OnBeforeHitAll` (before every hit of the
 * wearer): when the defender's status count is 1 or more (`ByStatusCount GreaterEqual 1`), then if it has the behavior flag
 * `STAT_Confine` (the Imprisoned state `MCommon_Confine`) CRIT Rate param 0 and CRIT DMG param 1, else CRIT Rate only
 * (`ModifyDamageData Attacker_CriticalChance / Attacker_CriticalDamage`: for that hit only).
 *
 * Kind of each part:
 * - Imaginary DMG +10%: always on, Fribbels adds it itself (`p2c`).
 * - The 4 pieces: Fribbels' menu `valueWastelanderOfBanditryDesert` (default 1): 0 none, 1 CRIT Rate +10% (debuffed), 2 CRIT Rate +10%
 *   and CRIT DMG +20% (Imprisoned), both as combat boosts on the hit (`CR_BOOST`, `CD_BOOST`). The module sets it per priced enemy from
 *   the battle's own state: 2 when the enemy holds the shared Imprisoned state (`IMPRISONED`: a Weakness Break's Imprisonment, Welt's
 *   Ultimate and technique; K24), else 1 when it has at least one debuff from any source (`Battle.debuffCount`), else 0. Inside a
 *   priced debuff state both are certain (K21/K22), so a chance-weighted debuff is priced in each state and the states weighted.
 *
 * Readings:
 * - The Imprisoned state is a debuff in the engine (K24), so 2 implies "debuffed", as the config's nesting has it.
 * - "Debuffed" (`ByStatusCount`) is read as the engine's debuff count (every modifier applied as a debuff), the same reading Pioneer
 *   Diver of Dead Waters and Silver Wolf's E6 use.
 * - The check is once per priced attack (the battle prices an attack against each enemy in its current state), not per hit: a debuff
 *   an attack applies between its own hits counts from the next priced attack.
 * NOT MODELLED: Imprisonment the engine does not model as the shared state (none known in the roster).
 */

const NAME = 'Wastelander of Banditry Desert'

export const WastelanderOfBanditryDesert: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '112',

  create(battle, _wearer, pieces) {
    if (pieces !== 4) return {}
    return {
      attackerState: (enemy) => {
        const value = certain(battle.presence(enemy, IMPRISONED)) ? 2 : battle.debuffCount(enemy) >= 1 ? 1 : 0
        return { setConditionals: { [NAME]: value } }
      },
    }
  },
}
