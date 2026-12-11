import { certain } from '../battle/battle'
import type { LightConeModule } from './equipment'

/**
 * Moment of Victory (23005), from the in-game text (`node tools/gamedata/lc-text.mjs 23005 .gamedata-merged`). Local fork 2026-12-11,
 * for Aventurine (1304). Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/MomentOfVictory.ts` (`selfAttackedDefBuff`,
 * default ON: the extra DEF on the wearer).
 * Text (S1; S2-S5 in brackets): "Increases the wearer's DEF by 24% [28 / 32 / 36 / 40%] and Effect Hit Rate by 24% [...]. Increases the
 * chance for the wearer to be attacked by enemies. When the wearer is attacked, increase their DEF by an extra 24% [...] until the end of
 * the wearer's turn."
 *
 * Config (`.gamedata-full/Config/ConfigAbility/Equip/EquipmemtAbility.json`, `MEquip_23005_Main`, params [2, DEF, EHR, extra DEF]):
 * - `OnStack`: `StackProperty AggroAddedRatio` param 0 (2: +200%) on the wearer, for the whole battle.
 * - `OnAfterBeingAttacked`: `AddModifier MEquip_23005_DefenceAddedRatio` with `MDF_PropertyValue` param 2 (the extra DEF; param 2 and 3
 *   are equal at every superimposition), no lifetime.
 * - `OnPhase2` (the wearer's turn, after its action): the same modifier again with value 0, which ends the extra DEF.
 *
 * Kind of each part:
 * - DEF and Effect Hit Rate: always on, light cone stats Fribbels adds itself.
 * - Aggro +200%: a party aggro modifier on the wearer (`Party.setAggroModifier`), from the start: a Preservation wearer's 6 becomes 18,
 *   so its share of single-target attacks and its chance to be in a blast follow (the engine's target shares, K6).
 * - The extra DEF: Fribbels' `selfAttackedDefBuff`. The module keeps a modifier on the wearer that is present with the chance that an
 *   enemy attack has targeted it since the end of its last turn: each `allyHit` on the wearer adds an independent application at its
 *   `targeted` chance (1 - (1 - old)(1 - new), `ModifierSpec.chance`), and the wearer's `turnEnd` removes it. The kernel prices the two
 *   states (with and without the extra DEF) and weights them by that chance (K22: modifiers on allies are enumerated like debuffs), so
 *   the wearer's DEF-scaled damage and shields are the expected value. The hit that triggers it does not have it (`OnAfterBeingAttacked`).
 *
 * Readings:
 * - IN-GAME CHECK (MV-1): "until the end of the wearer's turn" is the end of every turn of the wearer, extra turns included (`OnPhase2`
 *   of the holder; the engine's `turnEnd` of the wearer). An Ultimate used outside the wearer's turn ends nothing.
 * - IN-GAME CHECK (MV-2): "attacked" is any enemy attack that has the wearer among its targets (the engine's `allyHit`, chance
 *   `targeted`), a hit redirected to the wearer by another ally's rule not included.
 * NOT MODELLED: the extra DEF in the enemies' damage to the wearer (the party's DEF stays its out-of-combat DEF, which has the static
 *   24%); the text's DEF changes only that one wearer's mitigation, by a few percent.
 */

export const MOV_AGGRO_KEY = 'lightcone.23005.aggro'
export const MOV_ATTACKED = 'lightcone.23005.attacked_def'
/** The aggro modifier: +200% at every superimposition (param 0). */
export const MOV_AGGRO = 2

export const MomentOfVictory: LightConeModule = {
  kind: 'lightCone',
  id: '23005',
  name: 'Moment of Victory',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(Number.isInteger(level) && level >= 1 && level <= 5)) throw new Error(`Moment of Victory: superimposition must be 1 to 5, got ${level}`)

    party.setAggroModifier(me, MOV_AGGRO_KEY, MOV_AGGRO)

    timeline.bus.on('allyHit', (hit) => {
      if (hit.unit !== me || party.get(me).downed) return
      const chance = Math.min(1, hit.targeted ?? Math.min(1, hit.hits))
      if (chance > 0) timeline.modifiers.apply({ id: MOV_ATTACKED, target: me, source: me, chance })
    })
    timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit === me) timeline.modifiers.remove(me, MOV_ATTACKED)
    })

    return {
      attackerState: () => ({ lightConeConditionals: { selfAttackedDefBuff: certain(battle.presence(me, MOV_ATTACKED)) } }),
    }
  },
}
