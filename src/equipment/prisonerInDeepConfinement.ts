import type { SetModule } from './equipment'

/**
 * Prisoner in Deep Confinement (set 116), from the in-game text (`node tools/gamedata/lc-text.mjs --set 116 .gamedata-merged`). Local
 * fork 2026-12-10. Fribbels: `vendor/hsr-optimizer/src/lib/sets/relics/PrisonerInDeepConfinement.ts`.
 * Text: 2 pieces, "Increases ATK by 12%." 4 pieces, "For every DoT the enemy target is afflicted with, the wearer will ignore 6% of its
 * DEF when dealing DMG to it. This effect is valid for a max of 3 DoTs."
 *
 * Config (`.gamedata-full/Config/ConfigAbility/Equip/RelicAbility.json`, `MRelic_116_Main` / `MRelic_116_DamageUp_Dot`):
 * `OnBeforeHitAll` (before every hit of the wearer): `SetDynamicValueByBehaviorFlagCount` counts the defender's modifiers with the
 * behavior flag `STAT_DOT`, caps the count at `MDF_MaxCount` (param 1, 3), then `ModifyDamageData Defender_DefenceAddedRatio` minus
 * param 0 (6%) times the count, for that hit.
 *
 * Kind of each part:
 * - ATK +12%: always on, Fribbels adds it itself (`p2c`).
 * - The DEF ignore: Fribbels' menu `valuePrisonerInDeepConfinement` (0 to 3, default 0), DEF PEN 6% x the value. The module sets it per
 *   priced enemy to min(3, the number of modifiers on it flagged `STAT_DOT`) (`ModifierSpec.flags`, `Battle.countPresent`; a whole
 *   number inside a priced debuff state, K21/K22).
 *
 * What the engine can count: DoTs exist on enemies only as modifiers that carry the `STAT_DOT` flag. Today that is one: Trend of the
 * Universal Market's Burn (`MCommon_DOT_Burn`, a debuff on the attacking enemy, its damage itself not modelled). One Burn per Trend
 * wearer (the game keeps one per caster).
 * NOT MODELLED (counted as 0): every other DoT. The Weakness Break DoTs (Burn, Shock, Bleed, Wind Shear) and Entanglement's damage are
 * not modelled at all (DESIGN.md K7b / K24), and no NouSR kit deals DoT (Kafka, Black Swan, Sampo, Luka, Guinaifen, Jiaoqiu, Hysilens
 * and the other DoT characters have no kit). So the 4 pieces' DEF ignore is near zero in every NouSR team, which is right only for teams
 * that apply no DoT; for a DoT team the number is low by up to 18% DEF ignore (refuse-level: such a team cannot be simulated anyway,
 * its DoT dealers have no kit).
 */

const NAME = 'Prisoner in Deep Confinement'
const MAX_DOTS = 3

export const PrisonerInDeepConfinement: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '116',

  create(battle, _wearer, pieces) {
    if (pieces !== 4) return {}
    return {
      attackerState: (enemy) => {
        const dots = Math.min(MAX_DOTS, battle.countPresent(enemy, (m) => m.flags.includes('STAT_DOT')))
        return { setConditionals: { [NAME]: dots } }
      },
    }
  },
}
