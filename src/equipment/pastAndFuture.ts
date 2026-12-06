import type { Battle } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Past and Future (21025), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21025`).
 * Summary: when the wearer uses their Skill, the next ally taking action (except the wearer) deals 16%, 20%, 24%, 28% or
 * 32% increased DMG (by superimposition) for 1 turn.
 *
 * Fribbels has it as a teammate switch, `postSkillDmgBuff`, whose default is on (its teammate defaults count every buff as
 * always on), so a teammate would be priced with the buff on every hit. Here the switch is on only for the ally holding the
 * modifier (from the wearer's Skill to the end of that ally's next turn) and off for everyone else, including the wearer. Fribbels
 * applies it to the attacker alone (`SingleTarget`); hits priced as the holder's (its summon's) get it while the holder has it.
 *
 * "The next ally taking action", from the decoded config (`Ability21025` in `Config/ConfigAbility/Equip/EquipmemtAbility.json`,
 * modifier `MEquip_21025_Main`): `OnAfterSkillUse` with `ByCurrentSkillType Skill` -> `Retarget AllTeammate` with
 * `ByIsTopActionDelayTarget` (excluding `ModifierOwnerEntity`, the wearer), `MaxNumber 1` -> `AddModifier MEquip_21025_Sub` with a
 * lifetime of 1. So when the wearer's Skill has resolved, the boost goes at once to the ally (not the wearer) first in the action
 * order at that moment (`topOfOrderAlly`), and it lasts until that ally's next turn ends (`{ turns: 1, tick: 'turnEnd' }`; the
 * holder's turn is never in progress at the wearer's Skill). An Ultimate the holder uses before that turn gets it too. It is not
 * tied to the Skill's target: Sunday's Skill advances its target to the front, so that is usually the target, but a Harmony target
 * is not advanced and someone else may be first.
 * IN-GAME CHECK: `AllTeammate` may also pick a memosprite on the action order; here only characters are picked (Fribbels gives the
 * buff to the character only). A memosprite's damage, priced as its owner's, gets the buff while the owner holds it.
 */

/**
 * The ally character other than `wearer` first in the action order now (`ByIsTopActionDelayTarget` over `AllTeammate`, without
 * the wearer), or undefined if there is none. Memosprites are passed over (IN-GAME CHECK above). Also used by But the Battle
 * Isn't Over (23003), whose config has the same retarget.
 */
export function topOfOrderAlly(battle: Battle, wearer: UnitId): UnitId | undefined {
  return battle.timeline.order().find(({ unit }) => unit !== wearer && battle.isCharacter(unit) && !battle.party.get(unit).downed)?.unit
}

const DMG_BY_SUPERIMPOSITION = [0.16, 0.2, 0.24, 0.28, 0.32] as const

export const PAST_AND_FUTURE_ID = '21025'

export const PastAndFuture: LightConeModule = {
  kind: 'lightCone',
  id: PAST_AND_FUTURE_ID,
  name: 'Past and Future',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const level = wearer.kernel.unit.superimposition
    if (DMG_BY_SUPERIMPOSITION[level - 1] === undefined) throw new Error(`Past and Future: superimposition must be 1 to 5, got ${level}`)
    const id = `lightcone.${PAST_AND_FUTURE_ID}.dmg:${me}`
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.kind !== 'skill') return
      const holder = topOfOrderAlly(battle, me)
      if (holder === undefined) return
      timeline.modifiers.apply({ id, target: holder, source: me, duration: { turns: 1, tick: 'turnEnd' } })
    })

    return {
      // Fribbels' own value for the superimposition is applied when the switch is on; only whether it is on is live.
      teammateState: (attacker) => ({
        lightConeConditionals: { postSkillDmgBuff: attacker.key !== me && timeline.modifiers.has(attacker.key, id) },
      }),
    }
  },
}
