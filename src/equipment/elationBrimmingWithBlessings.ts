import type { EquipmentInstance, LightConeModule } from './equipment'

/**
 * Elation Brimming With Blessings (24006), from the in-game text (`node tools/gamedata/lc-text.mjs 24006`) and its ability config
 * (`Config/ConfigAbility/Equip/Equip41.json`, `Ability24006`, datamine 957e082). Fribbels:
 * `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/ElationBrimmingWithBlessings.ts`.
 * Text (S1 / S5): the wearer's ATK +20% / 40% (always on: Fribbels' light cone data). "After the wearer uses Skill or Ultimate on one ally
 * character, increases the target's Elation stat by 12% / 24% for 2 turn(s)."
 *
 * Config: `MEquip_24006_Main` OnAfterSkillUse, skill type Skill or Ultra, when the skill's target list is exactly one living unit and
 * none of it is on the enemy side -> `MEquip_24006_Sub` (ElationDamageAddedRatioBase + param 1) on that target for param 2 = 2 turns,
 * `ReplaceByCaster`. The wearer herself counts as the one ally (the predicate only rules out enemies).
 *
 * The module: the target is what the wearer's action declares with `Battle.targetAlly` (`allyTargeted`; the Elation Trailblazer's
 * Ultimate does); when that action, of kind 'skill' or 'ultimate', has resolved (`actionUsed`), the target gets the modifier
 * `lightcone.24006.elation` for 2 of its turns (counted at their ends; a new one replaces it). Fribbels' `elationBuff` switch then
 * reads it: for the wearer's own hits while she holds it, and as a teammate for an attacker that holds it (Fribbels applies the teammate
 * value to the single target, the attacker).
 *
 * Which kits declare their target (`Battle.targetAlly`): every registered kit's Skill or Ultimate on one ally (review EMC-R1, 2026-12-07):
 * the Elation Trailblazer's Ultimate, Pearl's Ultimate, Sparkle's Skill, Sunday's Skill and Ultimate, Bronya's Skill, Dan Heng •
 * Permansor Terrae's Skill and Robin • Summeretto's Ultimate. A kit added later that forgets to would lose the buff silently, so the
 * module reports (once per battle, an 'info' warning) a Skill or Ultimate of the wearer that neither attacked nor declared a target: an
 * action on allies with no declared target. It also fires for an action on all allies (Pearl's Skill), which is not "on one ally".
 *
 * IN-GAME CHECK: the 2 turns are the target's own turns.
 */

export const ELATION_BRIMMING_MODIFIER = 'lightcone.24006.elation'
const TURNS = 2

export const ElationBrimmingWithBlessings: LightConeModule = {
  kind: 'lightCone',
  id: '24006',
  name: 'Elation Brimming With Blessings',

  create(battle, wearer): EquipmentInstance {
    const me = wearer.key
    const { timeline } = battle
    /** Per action serial of the wearer's: the ally it declared as its target. */
    const targets = new Map<number, string>()

    /** Serials of the wearer's actions in progress that attacked an enemy. */
    const attacked = new Set<number>()
    let warned = false

    timeline.bus.on('allyTargeted', ({ actor, target, serial }) => {
      if (actor === me) targets.set(serial, target)
    })
    timeline.bus.on('attackResolved', ({ attacker }) => {
      const serial = battle.actionSerialInProgress
      if (attacker === me && serial !== undefined) attacked.add(serial)
    })
    timeline.bus.on('actionUsed', (action) => {
      const target = targets.get(action.serial)
      targets.delete(action.serial)
      const hit = attacked.delete(action.serial)
      if (action.actor !== me) return
      if (action.kind !== 'skill' && action.kind !== 'ultimate') return
      if (target === undefined) {
        if (!hit && !warned) {
          warned = true
          battle.warn({
            severity: 'info',
            code: 'elation-not-modelled',
            member: me,
            message:
              `Elation Brimming With Blessings: ${me}'s ${action.kind} "${action.action}" neither attacked nor declared an ally target ` +
              "(Battle.targetAlly), so if it was used on one ally, the light cone's Elation buff for that ally was not applied.",
          })
        }
        return
      }
      if (!timeline.has(target) || battle.party.get(target).downed) return
      timeline.modifiers.apply({ id: ELATION_BRIMMING_MODIFIER, target, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })

    const on = (unit: string) => timeline.modifiers.get(unit, ELATION_BRIMMING_MODIFIER)?.source === me
    return {
      attackerState: () => ({ lightConeConditionals: { elationBuff: on(me) } }),
      teammateState: (attacker) => ({ lightConeConditionals: { elationBuff: on(attacker.key) } }),
    }
  },
}
