import type { LightConeModule } from './equipment'

/**
 * Memories of the Past (21004), from the in-game text (`node tools/gamedata/lc-text.mjs 21004 .gamedata-merged`). Local fork
 * 2026-12-11, for Ruan Mei (1303). Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/lightcone/4star/MemoriesOfThePast.ts` (no
 * conditional at all).
 * Text (S1; S2-S5 in brackets): "Increases the wearer's Break Effect by 28% [35 / 42 / 49 / 56%]. When the wearer attacks, additionally
 * regenerates 4 [5 / 6 / 7 / 8] Energy. This effect cannot be repeatedly triggered in a single turn."
 *
 * Config (`.gamedata-full/Config/ConfigAbility/Equip/EquipmemtAbility.json`, `MEquip_21004_Main`): `OnAfterAttack`, when the dynamic
 * value `_Charged` is 0, `ModifySPNew AddValue` param 1 on the wearer and `_Charged` = 1; `OnListenTurnEnd` (the end of ANY unit's
 * turn) sets `_Charged` back to 0. So once per turn of whoever's turn it is, and Energy Regeneration Rate applies (`AddValue`, not
 * `FixedAddValue`, as `beforeTheTutorialMissionStarts.ts` reads it).
 *
 * Kind of each part:
 * - Break Effect: always on, a light cone stat Fribbels adds itself. Nothing to supply.
 * - The Energy: a timeline effect Fribbels has no clock for. After an action of the wearer that attacked (`actionUsed`, `actor` the
 *   wearer, at least one enemy in `enemiesHit`) the wearer gains the Energy (`Party.gainEnergy`, Energy Regeneration Rate applied),
 *   unless it already did since the last `turnEnd` of any unit. Ruan Mei, the account's wearer, attacks only with her Basic ATK (her
 *   Skill and Ultimate deal no damage), so every Basic ATK gives the Energy once.
 *
 * Readings:
 * - "Attacks" is an action of the wearer that hits an enemy (an ability, the engine's action). Additional DMG and Break DMG the wearer
 *   deals in reaction to others (Ruan Mei's Talent Break DMG) are not actions of hers, so they give nothing (they are not attacks).
 * - IN-GAME CHECK (MP-1): the once-per-turn flag is cleared at the end of every unit's turn (`OnListenTurnEnd`), so an out-of-turn
 *   attack in an enemy's turn can give the Energy again after the wearer's own turn gave it. No current wearer attacks out of turn.
 * NOT MODELLED: Technique attacks at battle entry (`Battle.techniqueAttack`, outside any action): whether `OnAfterAttack` fires for an
 *   AttackType Maze hit is not decoded, so they give nothing (Ruan Mei's Technique deals no damage).
 */

/** Energy by superimposition (S1 to S5), before Energy Regeneration Rate. */
export const MEMORIES_ENERGY = [4, 5, 6, 7, 8] as const

export const MemoriesOfThePast: LightConeModule = {
  kind: 'lightCone',
  id: '21004',
  name: 'Memories of the Past',

  create(battle, wearer) {
    const me = wearer.key
    const level = wearer.kernel.unit.superimposition
    if (!(Number.isInteger(level) && level >= 1 && level <= 5)) throw new Error(`Memories of the Past: superimposition must be 1 to 5, got ${level}`)
    const energy = MEMORIES_ENERGY[level - 1]!
    let charged = false

    battle.timeline.bus.on('turnEnd', () => {
      charged = false
    })
    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.enemiesHit.length === 0 || charged || battle.party.get(me).downed) return
      battle.party.gainEnergy(me, energy)
      charged = true
    })

    return {}
  },
}
