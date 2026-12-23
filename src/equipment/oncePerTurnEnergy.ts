import type { Battle } from '../battle/battle'
import type { UnitId } from '../engine/events'

/**
 * The game's "additionally regenerates N Energy. This effect cannot be repeatedly triggered in a single turn" for a light cone
 * (Passkey 20013, Memories of the Past 21004, Meshing Cogs 20012). Their configs (`MEquip_<id>_Main`) share one shape: a flag
 * `_Charged`, cleared by `OnListenTurnEnd` (the end of any unit's turn, as `MReference_Mark_RemoveOnTurnEnd`, see phainon.ts), and a
 * trigger that, while the flag is 0, gives the wearer (`Caster` / `ModifierOwnerEntity`) the energy (`ModifySPNew` `AddValue`, scaled
 * by Energy Regeneration Rate) and sets the flag. Meshing Cogs' two triggers share the one flag.
 *
 * The flag is kept literally: a trigger outside any turn (an Ultimate between turns) sets it until the next turn ends.
 *
 * Expected value: a trigger may happen only with a chance (an enemy attack's share on the wearer, `allyHit`). The flag is then a
 * probability `charged`; a trigger with chance p gives energy x (1 - charged) x p and raises `charged` by (1 - charged) x p, the triggers
 * of one turn taken as independent. A certain trigger (p = 1) is the game's rule exactly.
 *
 * A downed wearer gains nothing and does not set the flag.
 */
export function oncePerTurnEnergy(battle: Battle, wearer: UnitId, energy: number): (chance: number) => void {
  if (!(energy > 0)) throw new Error(`once-per-turn energy must be positive, got ${energy}`)
  let charged = 0
  battle.timeline.bus.on('turnEnd', () => {
    charged = 0
  })
  return (chance: number) => {
    if (!(chance >= 0 && chance <= 1)) throw new Error(`once-per-turn energy: chance must be in [0, 1], got ${chance}`)
    if (chance === 0 || battle.party.get(wearer).downed) return
    const fires = (1 - charged) * chance
    if (fires > 0) battle.party.gainEnergy(wearer, energy * fires)
    charged += fires
  }
}

/** Superimposition 1 to 5 as an index into a table, or an error naming the cone. */
export function bySuperimposition<T>(name: string, table: readonly T[], superimposition: number): T {
  const value = table[superimposition - 1]
  if (value === undefined) throw new Error(`${name}: superimposition must be 1 to 5, got ${superimposition}`)
  return value
}
