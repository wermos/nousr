import type { LightConeModule } from './equipment'

/**
 * Quid Pro Quo (21021), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21021`).
 * Summary: "At the start of the wearer's turn, regenerates 8/10/12/14/16 Energy (by superimposition) for a randomly chosen ally
 * (excluding the wearer) whose current Energy is lower than 50%."
 *
 * Data (`Ability21021` in `Config/ConfigAbility/Equip/EquipmemtAbility.json`, modifier `MEquip_21021_Main`): `OnPhase1` (the start of the
 * wearer's turn) -> `Retarget AllTeammate` with `ByCompareSPRatio Less` [0] (0.5), `ByRandom`, `MaxNumber 1` -> `ModifySPNew AddValue` [1]
 * on that ally. `AllTeammate` leaves the wearer out, as the text says.
 *
 * - Fribbels reads no conditional for it (`lightcone/4star/QuidProQuo.ts` is empty); its base stats are Fribbels' own.
 * - The random pick is expected value (DESIGN.md decision 4, K22): every eligible ally gets an equal share of the Energy, 16 / n at S5
 *   for n allies under 50% Energy at the wearer's turn start. It is a kit-side random choice, so the Monte Carlo option (`--random`)
 *   does not draw it (DESIGN.md "Random targets on crowds": "other kit-side random choices").
 * - `ModifySPNew AddValue` is scaled by the receiver's Energy Regeneration Rate (the same task as the kill Energy, `KILL_ENERGY` in
 *   src/battle/battle.ts: "ModifySPNew AddValue (Energy Regeneration Rate applies)"), so the share goes through `Party.gainEnergy`.
 * - Eligible: the party's characters other than the wearer, not downed, with an energy bar, below 50% of their Max Energy (strict
 *   `Less`), on the expected-value Energy.
 *
 * IN-GAME CHECK QPQ-1: the Energy is scaled by the receiving ally's Energy Regeneration Rate (16 x (1 + ERR)).
 * IN-GAME CHECK QPQ-2: `AllTeammate` may also pick a memosprite; only characters are picked here (memosprites share their owner's
 * energy bar, as for Past and Future).
 */

export const QUID_PRO_QUO_ID = '21021'
const ENERGY_BY_SUPERIMPOSITION = [8, 10, 12, 14, 16] as const
const ENERGY_RATIO_BELOW = 0.5
const EPSILON = 1e-9

export const QuidProQuo: LightConeModule = {
  kind: 'lightCone',
  id: QUID_PRO_QUO_ID,
  name: 'Quid Pro Quo',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    const energy = ENERGY_BY_SUPERIMPOSITION[level - 1]
    if (energy === undefined) throw new Error(`Quid Pro Quo: superimposition must be 1 to 5, got ${level}`)

    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit !== me || party.get(me).downed) return
      const eligible = battle.members
        .map((m) => m.key)
        .filter((key) => {
          if (key === me || !party.has(key)) return false
          const c = party.get(key)
          return !c.downed && c.maxEnergy > 0 && c.energy < ENERGY_RATIO_BELOW * c.maxEnergy - EPSILON
        })
      for (const key of eligible) party.gainEnergy(key, energy / eligible.length)
    })
    return {}
  },
}
