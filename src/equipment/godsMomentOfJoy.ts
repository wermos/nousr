import type { SetModule } from './equipment'

/**
 * God's Moment of Joy (planar set 329), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 329`, dump in
 * docs/kit-text/set-329.txt) and Config/ConfigAbility/Equip/Equip47.json (MRelic_329_Main; datamine 957e082). 2 pieces: "Increases the
 * wearer's SPD by 6%. When the wearer's Elation stat reaches 40% or higher, advances the wearer's action by 40% immediately upon entering
 * combat."
 *
 * Kind of each part:
 * - SPD +6%: always on. Fribbels adds it itself (`sets/ornaments/GodsMomentOfJoy.ts`), so it is in the build's SPD.
 * - The advance: MRelic_329_Main OnEnterBattle (the first wave only), if the wearer's ElationDamageAddedRatio is 0.4 or more: action
 *   advanced 40%. A timeline effect Fribbels has no clock for. The module reads the wearer's Elation from the kernel when the battle
 *   starts (`battleStart`, after the kits' battle-start effects): the in-combat Elation as Fribbels prices it then (Aeon Aha's A6 +120%
 *   at 125 SPD included).
 *
 * IN-GAME CHECK (GMJ-1): the 40% compares the Elation at battle entry with the battle-start buffs already on (Aeon Aha's A6 in it).
 */

const ELATION_THRESHOLD = 0.4
const ADVANCE = 0.4
const EPSILON = 1e-9

export const GodsMomentOfJoy: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: 'God\'s Moment of Joy',
  setId: '329',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    timeline.bus.on('battleStart', () => {
      if (!timeline.has(me) || battle.party.get(me).downed) return
      const elation = battle.combatStats(me).elation ?? 0
      if (elation >= ELATION_THRESHOLD - EPSILON) timeline.advance(me, ADVANCE)
    })
    return {}
  },
}
