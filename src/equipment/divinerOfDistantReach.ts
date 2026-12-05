import type { SetModule } from './equipment'

/**
 * Diviner of Distant Reach (set 130), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 130 .gamedata-merged`).
 * Fribbels: `vendor/hsr-optimizer/src/lib/sets/relics/DivinerOfDistantReach.ts`.
 * Summary: 2 pieces: SPD +6%. 4 pieces: "Before entering combat, if the wearer's SPD is greater than or equal to 120/160, increases the
 * wearer's CRIT Rate by 10%/18%. When the wearer uses Elation Skill for the first time in each battle, increases all allies' Elation by
 * 10%. This effect cannot stack."
 *
 * Kind of each part:
 * - SPD +6%: always on; Fribbels adds it to the basic stats (`p2c`), so it is in the build's SPD.
 * - CRIT Rate by SPD: Fribbels derives it itself from the wearer's basic (out-of-combat) SPD (`p4x`), which is what "before entering
 *   combat" reads. Nothing to supply.
 * - All allies' Elation +10% after the wearer's first Elation Skill: Fribbels' set conditional (default on) for the wearer, and the team
 *   form `teamRelicSet: 'Diviner of Distant Reach'` (a Fribbels teammate set, applied once however many wearers: "cannot stack"; Fribbels
 *   also skips the wearer's own when a teammate gives it). The module turns it on at the wearer's first `elationSkillStarted`, for the
 *   rest of the battle, and passes it live.
 *
 * IN-GAME CHECK: the first Elation Skill itself is already buffed (the buff is given when it is used, before its damage).
 * IN-GAME CHECK: the Elation buff lasts the rest of the battle (no duration is stated).
 */

const NAME = 'Diviner of Distant Reach'

export const DivinerOfDistantReach: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '130',

  create(battle, wearer, pieces) {
    const me = wearer.key
    // 2 pieces: SPD only (Fribbels'); the set's conditional stays off.
    if (pieces < 4) return { attackerState: () => ({ setConditionals: { [NAME]: false } }) }
    let active = false
    battle.timeline.bus.on('elationSkillStarted', ({ member }) => {
      if (member === me) active = true
    })
    const on = () => active && !battle.party.get(me).downed
    return {
      attackerState: () => ({ setConditionals: { [NAME]: on() } }),
      teammateState: () => (on() ? { teamRelicSet: NAME } : {}),
    }
  },
}
