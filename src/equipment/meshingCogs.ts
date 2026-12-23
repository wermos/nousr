import type { LightConeModule } from './equipment'
import { bySuperimposition, oncePerTurnEnergy } from './oncePerTurnEnergy'

/**
 * Meshing Cogs (20012), a 3-star Harmony light cone, from the in-game text (`node tools/gamedata/lc-text.mjs 20012`) and its config
 * (`.gamedata-full/Config/ConfigAbility/Equip/EquipmemtAbility.json`, `Ability20012` / `MEquip_20012_Main`). Fribbels:
 * `vendor/hsr-optimizer/src/lib/conditionals/lightcone/3star/MeshingCogs.ts` (no conditionals).
 * Text (S1; S5): "After the wearer uses attacks or gets hit, additionally regenerates 4 (8) Energy. This effect cannot be repeatedly
 * triggered in a single turn." Table `EquipmentSkillConfig` 20012: 4 / 5 / 6 / 7 / 8.
 *
 * Config: `OnAfterAttack` and `OnAfterBeingAttacked`, each `ModifySPNew` on the ModifierOwnerEntity with `AddValue` (scaled by Energy
 * Regeneration Rate), sharing one flag until the end of the current turn (`oncePerTurnEnergy`).
 * - After an attack: as Memories of the Past (the wearer's own action that hit an enemy, or its Technique hit).
 * - After being attacked: an enemy attack's `allyHit` on the wearer, at the chance it had the wearer among its targets (`targeted`,
 *   for a bounce 1 - (1 - share)^hits). A damage share moved onto the wearer (Fu Xuan's Matrix) is no `allyHit`, so no trigger.
 *
 * IN-GAME CHECK (OT1, review-lc-20013-21004-20012 item 11): the engine opens the Ultimate window inside the current turn, so a Basic
 *   ATK and an Ultimate cast right after it share one turn's flag (one gain). Check: Basic ATK, then the Ultimate before the next unit
 *   acts; energy after the Ultimate is 5 (one gain) or 5 + the cone's (two).
 * NOT MODELLED: a wearer of another Path still gets the energy (no cone module checks the Path; review-lc-21013 item 8, item 12 of
 *   that review); a unit defeated in its own turn emits no turn end, so the flag stays set to the next one (item 4).
 */
const ENERGY = [4, 5, 6, 7, 8] as const

export const MeshingCogs: LightConeModule = {
  kind: 'lightCone',
  id: '20012',
  name: 'Meshing Cogs',

  create(battle, wearer) {
    const me = wearer.key
    const trigger = oncePerTurnEnergy(battle, me, bySuperimposition('Meshing Cogs', ENERGY, wearer.kernel.unit.superimposition))
    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.owner === undefined && action.enemiesHit.length > 0) trigger(1)
    })
    battle.timeline.bus.on('techniqueAttack', ({ attacker }) => {
      if (attacker === me) trigger(1)
    })
    battle.timeline.bus.on('allyHit', ({ unit, hits, targeted }) => {
      if (unit === me && hits > 0) trigger(Math.min(1, targeted ?? hits))
    })
    return {}
  },
}
