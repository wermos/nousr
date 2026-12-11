import type { SetModule } from './equipment'

/**
 * Genius of Brilliant Stars (set 108), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 108`).
 * Summary: 2 pieces, +10% Quantum DMG (always on, Fribbels applies it). 4 pieces: the wearer ignores 10% DEF when it
 * deals DMG to the target, and another 10% DEF if the target has Quantum Weakness.
 *
 * The 4-piece's second 10% DEF PEN is Fribbels' `setConditionals.enabledGeniusOfBrilliantStars`. Fribbels sets it by
 * the wearer's element (its preset: on only for a Quantum wearer), not by the target, so its value is wrong for a
 * non-Quantum wearer. The module supplies the in-game condition instead: the flag is on when the enemy being hit is weak to
 * Quantum (`Battle.isWeakTo`). With 2 pieces nothing is supplied.
 *
 * Per enemy (local fork, 2026-12-12): the config (`Config/ConfigAbility/Equip/RelicAbility.json` `MRelic_108_Main`,
 * `OnBeforeHitAll`) checks `ByHasStanceWeak` Quantum on `DamageDefenderEntity`, the enemy each hit lands on. On a stage every
 * enemy has its own list (`Battle.weaknessesOf`), so a stage that mixes Quantum-weak and other enemies (PF 2028 node 2: Meteoric
 * Eagle next to Furiae Philosopher) gives the flag on the first only; the module used to read the stage's common set (the
 * elements EVERY enemy is weak to), which left it off on both. For an enemy profile the list is the scenario's, as before.
 * NOT MODELLED: a Weakness applied in battle (`Battle.addWeaknessSource`: Anaxa's implants) is a chance in the engine, not a list
 * entry, and does not turn the flag on (in game an implanted Quantum Weakness would count: `ByHasStanceWeak`).
 */

export const GeniusOfBrilliantStars: SetModule = {
  kind: 'set',
  type: 'relic',
  name: 'Genius of Brilliant Stars',
  setId: '108',

  create(battle, _wearer, pieces) {
    if (pieces !== 4) return {}
    return {
      attackerState: (enemy) => ({ setConditionals: { 'Genius of Brilliant Stars': battle.isWeakTo(enemy, 'Quantum') } }),
    }
  },
}
