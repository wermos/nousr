import type { SetModule } from './equipment'

/**
 * Thief of Shooting Meteor (set 111), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 111`).
 * Summary: 2 pieces +16% Break Effect. 4 pieces: +16% more Break Effect for the wearer, and "After the wearer inflicts Weakness Break on
 * an enemy, regenerates 3 Energy."
 *
 * The Break Effect of both parts is always on and Fribbels adds it itself (it has no conditional for this set). The module does the
 * energy: 3 to the wearer on every `weaknessBroken` whose breaker is the wearer (a memosprite's or summon's break is priced and
 * credited as its owner's, so it counts for the owner here too).
 *
 * IN-GAME CHECK: the 3 Energy is scaled by Energy Regeneration Rate (the text does not call it fixed).
 * IN-GAME CHECK: one break of several enemies by one attack gives 3 Energy per enemy broken.
 */

const ENERGY = 3

export const ThiefOfShootingMeteor: SetModule = {
  kind: 'set',
  type: 'relic',
  name: 'Thief of Shooting Meteor',
  setId: '111',

  create(battle, wearer, pieces) {
    if (pieces < 4) return {}
    const me = wearer.key
    battle.timeline.bus.on('weaknessBroken', ({ attacker }) => {
      if (attacker === me) battle.party.gainEnergy(me, ENERGY)
    })
    return {}
  },
}
