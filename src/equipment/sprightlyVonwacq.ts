import type { SetModule } from './equipment'

/**
 * Sprightly Vonwacq (set 308), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 308`).
 * Summary: 2 pieces: Energy Regeneration Rate +5%. When the wearer's SPD reaches 120 or higher, the wearer's action is Advanced Forward
 * by 40% immediately upon entering battle.
 *
 * Kind of each part:
 * - ERR +5%: always on. Fribbels adds it itself (`sets/ornaments/SprightlyVonwacq.ts`), so it is in the build's basic ERR, which the
 *   party's Energy Regeneration Rate starts from.
 * - The advance: a timeline effect Fribbels has no clock for (it reads no conditional for the set). The module reads the wearer's SPD
 *   when it is created, which is the build's out-of-combat SPD (the battle creates equipment before the kits, so no kit's in-battle
 *   SPD buff is in it yet), and if it is 120 or more advances the wearer 40% when the battle starts (`battleStart`).
 *
 * IN-GAME CHECK: "SPD reaches 120" compares the out-of-combat SPD (the character panel's), before battle-start SPD buffs.
 */

const SPD_THRESHOLD = 120
const ADVANCE = 0.4
const EPSILON = 1e-9

export const SprightlyVonwacq: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: 'Sprightly Vonwacq',
  setId: '308',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const qualifies = timeline.has(me) && timeline.spd(me) >= SPD_THRESHOLD - EPSILON
    if (qualifies) {
      timeline.bus.on('battleStart', () => {
        if (timeline.has(me) && !battle.party.get(me).downed) timeline.advance(me, ADVANCE)
      })
    }
    return {}
  },
}
