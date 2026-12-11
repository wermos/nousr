import type { LightConeModule } from './equipment'

/**
 * Perfect Timing (21014), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21014`).
 * Summary: "Increases the wearer's Effect RES by 16/20/24/28/32% and increases Outgoing Healing by an amount that is equal to
 * 33/36/39/42/45% of Effect RES. Outgoing Healing can be increased this way by up to 15/18/21/24/27%." (by superimposition)
 *
 * Data (`Ability21014`, `Config/ConfigAbility/Equip/EquipmemtAbility.json`): `MEquip_21014_Main` sets `HealRatioConvert` = min(Effect RES
 * x [1], [2]) on entering battle and again whenever the wearer's `StatusResistanceBase` changes. Always on.
 *
 * - The Effect RES is a stat Fribbels adds from the light cone itself.
 * - The conversion is Fribbels' dynamic conditional `resToHealingBoost` (`lightcone/4star/PerfectTiming.ts`: RES -> OHB, min(cap, s x
 *   RES), on the kernel's in-combat Effect RES). Its default is on; the module still sends it on explicitly, so the always-on reading is
 *   a recorded claim here and does not lean on the default.
 * - Only the wearer's own Outgoing Healing changes; it reaches no teammate.
 *
 * IN-GAME CHECK PT-1: the game converts `StatusResistanceBase`; Fribbels converts the in-combat Effect RES. They differ only while an
 * in-combat Effect RES buff is on the wearer (none in the current teams), and only below the cap.
 */

export const PERFECT_TIMING_ID = '21014'

export const PerfectTiming: LightConeModule = {
  kind: 'lightCone',
  id: PERFECT_TIMING_ID,
  name: 'Perfect Timing',

  create(_battle, wearer) {
    const level = wearer.kernel.unit.superimposition
    if (!(Number.isInteger(level) && level >= 1 && level <= 5)) throw new Error(`Perfect Timing: superimposition must be 1 to 5, got ${level}`)
    return {
      attackerState: () => ({ lightConeConditionals: { resToHealingBoost: true } }),
    }
  },
}
