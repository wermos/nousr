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
 * turn (the battle keeps it open), so two of them (4 Skill Points) trigger it, unless a follow-up came between them (below).
 *
 * IN-GAME CHECK: the Skill Points are counted whoever consumes them (the text names no one). The narrower reading, "the wearer consumes
 * 3 or more", changes nothing for a wearer who consumes 3 or more itself in its own turn (Archer's 2 Skills, Rin Tohsaka's Enhanced
 * Skill at 5 or more Skill Points) but gives less to one who does not.
 * Timing (TG1, settled from two recordings, framework `recordings/recording-checks-2026-12-09.md`): a count reaching 3 applies the
 * buff at that Skill Point change, before the action's hit, so the Skill that took the count to 3 already has it (MoC 1036 Node 1
 * recording 2026-12-08 20.04, Archer from 9 Skill Points with no insert between his Skills: Skill 2 / Skill 1 = x1.622 in game, x1.620
 * here, x1.534 if it came one Skill later; Skill 3 / Skill 2 = x1.348 in game and here, x1.423 the other way).
 * The count restarts at an inserted follow-up: the config (Equip37 `MRelic_324_Main`) zeroes `_BPCount_Sum` and re-arms the trigger
 * `OnListenTurnPhase1Begin`, and in the AS node 2 recording (as-n2-gap.md) Rin Tohsaka's Joint ATK between Archer's Skill 1 and Skill 2
 * pushed the buff to Skill 3 (2, Joint ATK, 2 + 2). Every `followUp` action started inside a turn restarts the count here.
 * IN-GAME CHECK: whether an Ultimate used inside the turn, or a memosprite's inserted action, also restarts the count (the same config
 * event; no recording shows one between two of the wearer's consumptions with the buff off). Not restarted here.
 * IN-GAME CHECK (data read, not changed here): the config counts only the wearer's own change (`ParamEntity` = `ModifierOwnerEntity`).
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

    // An inserted follow-up (Rin Tohsaka's Joint ATK, Archer's talent follow-up, ...) starts a new count inside the turn: the config
    // resets the tally and the once-per-count flag `OnListenTurnPhase1Begin`, and the AS node 2 recording shows the reset at Rin's
    // Joint ATK (TG1, framework recording-checks-2026-12-09.md).
    timeline.bus.on('actionStarted', (action) => {
      if (action.kind !== 'followUp') return
      const active = timeline.activeTurn?.serial
      if (active === undefined) return
      turn = active
      consumed = 0
      triggered = false
    })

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
