import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * We Are Wildfire (21023), from the in-game text (`node tools/gamedata/lc-text.mjs 21023 .gamedata-merged`). Local fork 2026-12-11,
 * for Dan Heng • Permansor Terrae (1414). Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/lightcone/4star/WeAreWildfire.ts`
 * (`initialDmgReductionBuff`, default off, mutual: a DMG reduction, which prices no damage dealt).
 * Text (S1; S2-S5 in brackets): "At the start of the battle, the DMG dealt to all allies decreases by 8% [10 / 12 / 14 / 16%] for 5
 * turn(s). At the same time, immediately restores HP to all allies equal to 30% [35 / 40 / 45 / 50%] of the respective HP difference
 * between the characters' Max HP and current HP."
 *
 * Config (`.gamedata-full/Config/ConfigAbility/Equip/EquipmemtAbility.json`, `MEquip_21023_Main`): `OnEnterBattle` (Priority -80), only
 * when the wave count is 1: a `HealHP` with `FormulaType HealByTargetLostHP` param 0 on each `AllTeamMember` whose HP ratio is below 1,
 * then `AddModifier MEquip_21023_Sub` on `AllTeamMember` with `LifeTime` param 2 (5). The Sub (StatusConfig 40210231, a Buff) stacks
 * `AllDamageReduce` param 1, `LifeStepMoment ModifierPhase1End`, `Stacking ReplaceByCaster`.
 *
 * Kind of each part:
 * - The DMG reduction: a defensive effect the engine prices in the enemies' damage to allies (`Party.setDamageReduction`, multiplied
 *   with every other reduction). At `battleStart` (after every kit's battle-start effects and inserted Technique actions: Priority -80
 *   runs late) every standing character gets the modifier for 5 of its own turns, counted at the start of its turns (`ModifierPhase1End`,
 *   the application turn not counted, as Hyacine's After Rain), and the party reduction follows it: set with the modifier, cleared
 *   when it expires or is removed. Fribbels' `initialDmgReductionBuff` is given the same live state (it changes no damage dealt).
 * - The heal: at the same moment, before the reduction (the config's order), every standing character below its Max HP is healed for
 *   the share of its missing HP, as a heal from the wearer (`Party.heal`). Allies start a battle at full HP, so it restores something
 *   only after a battle-start effect that costs HP.
 *
 * Readings:
 * - IN-GAME CHECK (WW-1): "All allies" (`AllTeamMember`) is the party's characters; a memosprite already on the field at battle entry
 *   gets neither the heal nor the reduction (none is on the field then in NouSR's roster), as Though Worlds Apart reads it.
 * - IN-GAME CHECK (WW-2): the heal is the missing-HP share alone, not raised by the wearer's Outgoing Healing Boost
 *   (`HealByTargetLostHP`, a formula on the target's lost HP).
 * - Later waves: nothing (the config checks wave 1); the reduction runs on by turns across a wave change.
 */

export const WILDFIRE = 'lightcone.21023.reduction'
const TURNS = 5
/** DMG reduction by superimposition (S1 to S5). */
export const WILDFIRE_REDUCTION = [0.08, 0.1, 0.12, 0.14, 0.16] as const
/** Share of the missing HP restored, by superimposition. */
export const WILDFIRE_HEAL = [0.3, 0.35, 0.4, 0.45, 0.5] as const

export const WeAreWildfire: LightConeModule = {
  kind: 'lightCone',
  id: '21023',
  name: 'We Are Wildfire',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(Number.isInteger(level) && level >= 1 && level <= 5)) throw new Error(`We Are Wildfire: superimposition must be 1 to 5, got ${level}`)
    const reduction = WILDFIRE_REDUCTION[level - 1]!
    const healShare = WILDFIRE_HEAL[level - 1]!
    const id = `${WILDFIRE}:${me}`

    timeline.bus.on(
      'battleStart',
      () => {
        if (party.get(me).downed) return
        const allies = battle.members.map((m) => m.key).filter((key) => party.has(key) && !party.get(key).downed)
        for (const ally of allies) {
          const { hp, maxHp } = party.get(ally)
          if (hp < maxHp) party.heal(ally, healShare * (maxHp - hp), me)
        }
        for (const ally of allies) {
          timeline.modifiers.apply({ id, target: ally, source: me, duration: { turns: TURNS, tick: 'turnStart' } })
          party.setDamageReduction(ally, id, reduction)
        }
      },
      { priority: -80 },
    )
    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === id && party.has(modifier.target)) party.setDamageReduction(modifier.target, id, undefined)
    })

    const holds = (unit: UnitId) => timeline.modifiers.has(unit, id)
    return {
      attackerState: () => ({ lightConeConditionals: { initialDmgReductionBuff: holds(me) } }),
      teammateState: (attacker) => ({ lightConeConditionals: { initialDmgReductionBuff: holds(attacker.key) } }),
    }
  },
}
