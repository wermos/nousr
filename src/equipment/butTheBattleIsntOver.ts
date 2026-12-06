import type { LightConeModule } from './equipment'
import { topOfOrderAlly } from './pastAndFuture'

/**
 * But the Battle Isn't Over (23003), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23003`).
 * Summary: Energy Regeneration Rate +10/12/14/16/18% (by superimposition); "regenerates 1 Skill Point when the wearer uses their Ultimate
 * on an ally. This effect can be triggered once after every 2 uses of the wearer's Ultimate. When the wearer uses their Skill, the next
 * ally taking action (except the wearer) deals 30/35/40/45/50% more DMG for 1 turn(s)."
 *
 * - The Energy Regeneration Rate is always on; Fribbels adds it to the stats, and the battle's energy reads it from there.
 * - The DMG boost: the same config as Past and Future (`Ability23003` in `Config/ConfigAbility/Equip/EquipmemtAbility.json`, modifier
 *   `MEquip_23003_Main`: `OnAfterSkillUse` + `ByCurrentSkillType Skill` -> `Retarget AllTeammate` with `ByIsTopActionDelayTarget`
 *   excluding the wearer, `MaxNumber 1` -> `MEquip_23003_Sub`, lifetime 1; see src/equipment/pastAndFuture.ts): when the wearer's Skill
 *   has resolved, the ally character (not the wearer) first in the action order then gets it at once (`topOfOrderAlly`), until that
 *   ally's next turn ends. For Bronya, whose Skill puts its target at the front of the order (`SetActionDelay 0`), that is the Skill's
 *   target (unless she targets herself), and an Ultimate it casts before its turn starts gets the boost too. Fribbels: the teammate
 *   switch `postSkillDmgBuff` (its default is on for every teammate), given only to the ally holding it.
 * - The Skill Point (`MEquip_23003_Main` `OnAfterSkillUse` + `SkillType Ultra` + the Ultimate's targets include a team member + no
 *   `MEquip_23003_TriggerCD` -> 1 Skill Point and the TriggerCD; the TriggerCD removes itself after the wearer's next Ultimate of any kind):
 *   an Ultimate "on an ally" is read as an Ultimate of the wearer that put a buff on at least one ally character (every Harmony Ultimate in
 *   the roster does; a damaging Ultimate puts none). Without the cooldown, such an Ultimate regenerates 1 Skill Point for the team after
 *   it has resolved and starts the cooldown; the wearer's next Ultimate, on an ally or not, ends the cooldown and gives none. With
 *   Ultimates all on allies that is the 1st, 3rd, 5th, ... An Ultimate on all allies (Bronya's) counts: its targets are team members
 *   (`ByTargetListIntersects SkillTargetEntityList AllTeamMember`).
 *
 * IN-GAME CHECK: `AllTeammate` may also pick a memosprite; only characters are picked here (as for Past and Future).
 */

const DMG_BY_SUPERIMPOSITION = [0.3, 0.35, 0.4, 0.45, 0.5] as const

export const BUT_THE_BATTLE_ISNT_OVER_ID = '23003'

export const ButTheBattleIsntOver: LightConeModule = {
  kind: 'lightCone',
  id: BUT_THE_BATTLE_ISNT_OVER_ID,
  name: "But the Battle Isn't Over",

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const level = wearer.kernel.unit.superimposition
    if (DMG_BY_SUPERIMPOSITION[level - 1] === undefined) throw new Error(`But the Battle Isn't Over: superimposition must be 1 to 5, got ${level}`)
    const id = `lightcone.${BUT_THE_BATTLE_ISNT_OVER_ID}.dmg:${me}`
    /** True from an Ultimate that gave the Skill Point until the wearer's next Ultimate (`MEquip_23003_TriggerCD`). */
    let cooldown = false
    /** Serials of the wearer's actions in progress that put a buff on an ally character. */
    const buffedAlly = new Set<number>()

    timeline.bus.on('modifierApplied', ({ modifier }) => {
      const serial = battle.actionSerialInProgress
      if (serial === undefined || modifier.source !== me || modifier.id === id || modifier.debuff) return
      if (battle.isCharacter(modifier.target)) buffedAlly.add(serial)
    })

    timeline.bus.on('actionUsed', (action) => {
      const onAlly = buffedAlly.delete(action.serial)
      if (action.actor !== me) return
      if (action.kind === 'skill') {
        const holder = topOfOrderAlly(battle, me)
        if (holder !== undefined) timeline.modifiers.apply({ id, target: holder, source: me, duration: { turns: 1, tick: 'turnEnd' } })
      }
      if (action.kind === 'ultimate') {
        if (cooldown) cooldown = false
        else if (onAlly) {
          battle.gainSkillPoints(1, me)
          cooldown = true
        }
      }
    })

    return {
      // Fribbels' own value for the superimposition is applied when the switch is on; only whether it is on is live.
      teammateState: (attacker) => ({
        lightConeConditionals: { postSkillDmgBuff: attacker.key !== me && timeline.modifiers.has(attacker.key, id) },
      }),
    }
  },
}
