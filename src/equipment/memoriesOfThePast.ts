import type { LightConeModule } from './equipment'
import { bySuperimposition, oncePerTurnEnergy } from './oncePerTurnEnergy'

/**
 * Memories of the Past (21004), a 4-star Harmony light cone, from the in-game text (`node tools/gamedata/lc-text.mjs 21004`) and its
 * config (`.gamedata-full/Config/ConfigAbility/Equip/EquipmemtAbility.json`, `Ability21004` / `MEquip_21004_Main`). Fribbels:
 * `vendor/hsr-optimizer/src/lib/conditionals/lightcone/4star/MemoriesOfThePast.ts` (no conditionals).
 * Text (S1; S5): "Increases the wearer's Break Effect by 28% (56%). When the wearer attacks, additionally regenerates 4 (8) Energy. This
 * effect cannot be repeatedly triggered in a single turn." Table `EquipmentSkillConfig` 21004: [0.28, 4] ... [0.56, 8].
 *
 * - Break Effect: always on. Fribbels adds it itself (its light cone data, `BreakDamageAddedRatioBase` by superimposition).
 * - Energy: config `OnAfterAttack`, `ModifySPNew` on the ModifierOwnerEntity with `AddValue` (scaled by Energy Regeneration Rate), once
 *   until the end of the current turn (`oncePerTurnEnergy`). An attack is one of the wearer's own actions that hit an enemy
 *   (`actionUsed` with an enemy in `enemiesHit`; Ruan Mei's Skill and Ultimate hit none) or the wearer's Technique hit at a wave start
 *   (`techniqueAttack`; `OnAfterAttack` has no attack-type filter, as Archer's Talent listener). An Ultimate or a follow-up that hits
 *   is an attack; a memosprite's attack is not the wearer's.
 *
 * IN-GAME CHECK (OT1, review-lc-20013-21004-20012 item 11): the engine opens the Ultimate window inside the current turn, so a Basic
 *   ATK and an Ultimate cast right after it share one turn's flag (one gain). Check: Basic ATK, then the Ultimate before the next unit
 *   acts; energy after the Ultimate is 5 (one gain) or 5 + the cone's (two).
 * NOT MODELLED: a wearer of another Path still gets the energy (no cone module checks the Path; review-lc-21013 item 8, item 12 of
 *   that review); a unit defeated in its own turn emits no turn end, so the flag stays set to the next one (item 4).
 */
const ENERGY = [4, 5, 6, 7, 8] as const

export const MemoriesOfThePast: LightConeModule = {
  kind: 'lightCone',
  id: '21004',
  name: 'Memories of the Past',

  create(battle, wearer) {
    const me = wearer.key
    const trigger = oncePerTurnEnergy(battle, me, bySuperimposition('Memories of the Past', ENERGY, wearer.kernel.unit.superimposition))
    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.owner === undefined && action.enemiesHit.length > 0) trigger(1)
    })
    battle.timeline.bus.on('techniqueAttack', ({ attacker }) => {
      if (attacker === me) trigger(1)
    })
    return {}
  },
}
