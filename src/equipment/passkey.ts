import type { LightConeModule } from './equipment'
import { bySuperimposition, oncePerTurnEnergy } from './oncePerTurnEnergy'

/**
 * Passkey (20013), a 3-star Erudition light cone, from the in-game text (`node tools/gamedata/lc-text.mjs 20013`) and its config
 * (`.gamedata-full/Config/ConfigAbility/Equip/EquipmemtAbility.json`, `Ability20013` / `MEquip_20013_Main`). Fribbels:
 * `vendor/hsr-optimizer/src/lib/conditionals/lightcone/3star/Passkey.ts` (no conditionals: the cone has no damage part).
 * Text (S1; S5): "After the wearer uses their Skill, additionally regenerates 8 (12) Energy. This effect cannot be repeatedly triggered
 * in a single turn." Table `EquipmentSkillConfig` 20013: 8 / 9 / 10 / 11 / 12.
 *
 * Config: `OnAfterSkillUse`, `ByCurrentSkillType` Skill, `ModifySPNew` on the Caster with `AddValue` (scaled by Energy Regeneration
 * Rate), once until the end of the current turn (`oncePerTurnEnergy`). The module: the wearer's own `actionUsed` of kind 'skill'. A
 * Skill is any BPSkill ability: Rin Tohsaka's Enhanced Skill (Second Magic Experiment, 150809, AttackType BPSkill) is one. Several
 * Skills in one turn give it once; an Ultimate, a follow-up or an Elation Skill never does.
 *
 * NOT MODELLED: a wearer of another Path still gets the energy (no cone module checks the Path; review-lc-21013 item 8,
 *   review-lc-20013-21004-20012 item 12).
 */
const ENERGY = [8, 9, 10, 11, 12] as const

export const Passkey: LightConeModule = {
  kind: 'lightCone',
  id: '20013',
  name: 'Passkey',

  create(battle, wearer) {
    const me = wearer.key
    const trigger = oncePerTurnEnergy(battle, me, bySuperimposition('Passkey', ENERGY, wearer.kernel.unit.superimposition))
    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.owner === undefined && action.kind === 'skill') trigger(1)
    })
    return {}
  },
}
