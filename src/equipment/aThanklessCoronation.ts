import type { LightConeModule } from './equipment'

/**
 * A Thankless Coronation (23045), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23045 ../../tools/nousr/.gamedata-merged`,
 * dump `docs/kit-text/23045.txt`) and its ability (`.gamedata-full/Config/ConfigAbility/Equip/Equip34.json`, `Ability23045`; parameters
 * `EquipmentSkillConfig` 23045: [CRIT DMG, ATK 2, Max Energy threshold, turns, energy share, ATK 1] = S1 [0.36, 0.4, 300, 2, 0.1, 0.4]).
 * Summary: CRIT DMG +36% (45 / 54 / 63 / 72%). When using Ultimate, ATK +40% (50 / 60 / 70 / 80%), and if the wearer's Max Energy is 300
 * or more, regenerates fixed energy equal to 10% of Max Energy and ATK +40% (50 / 60 / 70 / 80%) again, for 2 turns.
 *
 * Kind of each part:
 * - CRIT DMG: always on, a light cone stat (`AbilityProperty CriticalDamageBase`); Fribbels adds it itself.
 * - "When using Ultimate" (`MEquip_23045_Main`, `OnBeforeSkillUse` of an `Ultra` skill): at the wearer's `actionStarted` of kind
 *   'ultimate', before its hits. Two modifiers on the wearer, each `LifeTime` 2 (the parameter [3] for both, so the first ATK buff lasts
 *   2 turns as well: the text's "lasting for 2 turns" covers both), counted on the wearer's own turns at their ends:
 *   - `ULT_ATK` (`MEquip_23045_Buff`): Fribbels switch `ultAtkBoost`.
 *   - with Max Energy >= 300 (the wearer's `maxEnergy`): `ModifySPNew FixedAddMaxSPRatio` 0.1 (fixed: not scaled by Energy Regeneration
 *     Rate) and `ENERGY_ATK` (`MEquip_23045_Buff2`): Fribbels switch `energyAtkBuff` (which Fribbels also gates on Max Energy >= 300).
 * - The energy comes before the Ultimate's hits and after its cost when the wearer's kit pays the cost before the action starts
 *   (Saber's kit does: IN-GAME CHECK SB-2 in `src/kits/saber.ts`).
 * Nothing for teammates.
 */

const ID = '23045'
export const ULT_ATK = 'lightcone.23045.ult_atk'
export const ENERGY_ATK = 'lightcone.23045.energy_atk'
const TURNS = 2
const ENERGY_THRESHOLD = 300
const ENERGY_SHARE = 0.1

export const AThanklessCoronation: LightConeModule = {
  kind: 'lightCone',
  id: ID,
  name: 'A Thankless Coronation',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(level >= 1 && level <= 5)) throw new Error(`A Thankless Coronation: superimposition must be 1 to 5, got ${level}`)
    const duration = { turns: TURNS, tick: 'turnEnd' as const }

    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (actor !== me || kind !== 'ultimate' || party.get(me).downed) return
      timeline.modifiers.apply({ id: ULT_ATK, target: me, source: me, duration })
      const maxEnergy = party.get(me).maxEnergy
      if (maxEnergy >= ENERGY_THRESHOLD) {
        party.gainEnergy(me, ENERGY_SHARE * maxEnergy, { fixed: true })
        timeline.modifiers.apply({ id: ENERGY_ATK, target: me, source: me, duration })
      }
    })

    return {
      attackerState: () => ({
        lightConeConditionals: { ultAtkBoost: timeline.modifiers.has(me, ULT_ATK), energyAtkBuff: timeline.modifiers.has(me, ENERGY_ATK) },
      }),
    }
  },
}
