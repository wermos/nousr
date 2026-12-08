import type { EquipmentInstance, SetModule, SetPieces } from './equipment'

/**
 * Tengoku@Livestream (set 324), from the in-game text (`node tools/gamedata/lc-text.mjs --set 324`). Fribbels:
 * `vendor/hsr-optimizer/src/lib/sets/ornaments/TengokuLivestream.ts`.
 * Summary: 2 pieces: the wearer's CRIT DMG +16% (always on, Fribbels adds it, `p2c`). If 3 or more Skill Points are consumed in the
 * same turn, the wearer's CRIT DMG +32% more for 3 turns.
 *
 * The +32% is Fribbels' `setConditionals['Tengoku@Livestream']` (`enabledTengokuLivestream`, default off), the wearer's own; it gives
 * the team nothing. The module keeps it as a modifier on the wearer (3 of the wearer's turns, counted at the end of the turn; applied in
 * the wearer's own turn it lasts to the end of its third turn after) and gives the switch its live value.
 *
 * "Consumed in the same turn": every Skill Point consumption (`skillPointsChanged` with a negative delta), by anyone, is added to the
 * tally of the turn in progress (`Timeline.activeTurn`, whoever's turn it is; an Ultimate used between two actions belongs to the turn
 * it is used in). When the turn's tally reaches 3 the buff is applied (once per turn; a later turn that reaches 3 again refreshes it).
 * A consumption outside any turn (before the first turn) is not counted. Archer's several Skills in one Circuit Connection turn are one
 * turn (the battle keeps it open), so two of them (4 Skill Points) trigger it.
 *
 * IN-GAME CHECK: the Skill Points are counted whoever consumes them (the text names no one). The narrower reading, "the wearer consumes
 * 3 or more", changes nothing for a wearer who consumes 3 or more itself in its own turn (Archer's 2 Skills, Rin Tohsaka's Enhanced
 * Skill at 5 or more Skill Points) but gives less to one who does not.
 * IN-GAME CHECK: a turn reaching 3 applies the buff at that moment, so the rest of that turn's hits already have it.
 *   Against (framework as-n2-gap.md, TG1): in the AS node 2 recording Archer's Skill 2 (the one that took the turn to 4) did not have
 *   it and Skill 3 did (240,521 -> 338,922 = x1.409; the kernel's stack step is x1.332, x1.406 with the +32% added at Skill 3). The
 *   config (Equip37 `MRelic_324_Main` OnListenBpChange) adds it at the Skill Point change; it also counts only the wearer's own
 *   change (`ParamEntity` = `ModifierOwnerEntity`). Not changed yet: one recording, and the timing may be the client's.
 */

const NAME = 'Tengoku@Livestream'
const THRESHOLD = 3
const TURNS = 3

export const tengokuId = (wearer: string) => `set.324.crit_dmg:${wearer}`

export const TengokuLivestream: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: NAME,
  setId: '324',

  create(battle, wearer, _pieces: SetPieces): EquipmentInstance {
    const me = wearer.key
    const { timeline, party } = battle
    const id = tengokuId(me)
    let turn: number | undefined
    let consumed = 0
    let triggered = false

    timeline.bus.on('skillPointsChanged', (change) => {
      if (!(change.delta < 0)) return
      const active = timeline.activeTurn?.serial
      if (active === undefined) return
      if (active !== turn) {
        turn = active
        consumed = 0
        triggered = false
      }
      consumed += -change.delta
      if (triggered || consumed < THRESHOLD - 1e-9 || party.get(me).downed) return
      triggered = true
      timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })

    return {
      attackerState: () => ({ setConditionals: { [NAME]: timeline.modifiers.has(me, id) } }),
    }
  },
}
