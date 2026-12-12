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
 * Applied Weaknesses (local fork, 2026-12-13, user): a Quantum Weakness applied in battle (`Battle.addWeaknessSource`: Anaxa's
 * implants, Silver Wolf's implant) counts in game too (`ByHasStanceWeak` reads the stance list the implant joins). The engine
 * holds it as a chance p (`Battle.weaknessChance`), not a list entry, so for an enemy not weak to Quantum by its own list the flag
 * stays off and the module injects DEF_PEN 0.10 x p instead (expected value; whole when p is 0 or 1). The DEF multiplier is not
 * linear in DEF PEN, so this is the expectation to within ~0.1% of the hit, not exact.
 */

/** The 4-piece's second DEF ignore, for a Quantum Weakness applied in battle. */
const APPLIED_DEF_PEN = 0.1

export const GeniusOfBrilliantStars: SetModule = {
  kind: 'set',
  type: 'relic',
  name: 'Genius of Brilliant Stars',
  setId: '108',

  create(battle, _wearer, pieces) {
    if (pieces !== 4) return {}
    return {
      attackerState: (enemy) => {
        if (battle.isWeakTo(enemy, 'Quantum')) return { setConditionals: { 'Genius of Brilliant Stars': true } }
        const chance = battle.weaknessChance(enemy, 'Quantum')
        if (chance === 0) return { setConditionals: { 'Genius of Brilliant Stars': false } }
        return {
          setConditionals: { 'Genius of Brilliant Stars': false },
          injectedBuffs: [{ stat: 'DEF_PEN', value: APPLIED_DEF_PEN * chance, target: 'self', label: 'Genius of Brilliant Stars: applied Quantum Weakness' }],
        }
      },
    }
  },
}
