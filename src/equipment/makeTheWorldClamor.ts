import type { LightConeModule } from './equipment'

/**
 * Make the World Clamor (21013), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21013`). Fribbels:
 * `vendor/hsr-optimizer/src/lib/conditionals/lightcone/4star/MakeTheWorldClamor.ts`.
 * Summary: the wearer regenerates 20 Energy immediately upon entering battle (S1; 23 / 26 / 29 / 32), and the wearer's Ultimate
 * DMG +32% (S1; 40 / 48 / 56 / 64%).
 *
 * Data (`.gamedata-full/Config/ConfigAbility/Equip/EquipmemtAbility.json`, `MEquip_21013_Main`):
 * - The DMG: `OnBeforeHitAll`, `ByAttackType` "Ultra" -> `Attacker_AllDamageTypeAddedRatio`: a DMG boost on the wearer's Ultimate-type
 *   hits only (not follow-ups). Fribbels' one switch `ultDmgBuff` (default on) prices it on ULT-tagged damage; the module passes it on.
 * - The energy: `OnEnterBattle` with `ByCompareWaveCount` = 1, `ModifySPNew` with `AddValue` (the fixed kind is `FixedAddValue`): given
 *   once, at the first wave, and scaled by the wearer's Energy Regeneration Rate. The module gives it when it is created (the battle
 *   start, before the first Ultimate window), as If Time Were a Flower does.
 *
 * NOT MODELLED: a wearer of another Path still gets the energy (the kernel drops the DMG part for it); no cone module checks the
 * Path yet (review-lc-21013 item 8, codebase-wide).
 */

const ENERGY_BY_SUPERIMPOSITION = [20, 23, 26, 29, 32] as const

export const MakeTheWorldClamor: LightConeModule = {
  kind: 'lightCone',
  id: '21013',
  name: 'Make the World Clamor',

  create(battle, wearer) {
    const level = wearer.kernel.unit.superimposition
    const energy = ENERGY_BY_SUPERIMPOSITION[level - 1]
    if (energy === undefined) throw new Error(`Make the World Clamor: superimposition must be 1 to 5, got ${level}`)
    battle.party.gainEnergy(wearer.key, energy)
    return {
      attackerState: () => ({ lightConeConditionals: { ultDmgBuff: true } }),
    }
  },
}
