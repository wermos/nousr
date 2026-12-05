import type { UnitId } from '../engine/events'
import type { EquipmentInstance, LightConeModule } from './equipment'

/**
 * Welcome to the Cosmic City (23057), Silver Wolf LV.999's light cone, from the in-game text
 * (`node tools/gamedata/lc-text.mjs 23057 .gamedata-merged`). Fribbels:
 * `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/WelcomeToTheCosmicCity.ts`.
 * Summary: the wearer's SPD +18% / 21% / 24% / 27% / 30% (always on; Fribbels adds it from its light cone data). "The Elation DMG dealt
 * ignores 20% / 24% / 28% / 32% / 36% of the target's DEF. When the wearer uses Ultimate on themselves, gains 20 / 25 / 30 / 35 / 40
 * point(s) of Punchline. This effect can be triggered up to 1 time. And resets this trigger count after using Basic ATK 3 time(s)."
 *
 * - The DEF ignore is Fribbels' `elationDefPen` (always on): the module states it on, for the wearer's own hits. No teammate part.
 * - The Punchline: when the wearer's Ultimate has resolved (`actionUsed`) and was used on themselves, the team gains the Punchline
 *   (`Elation.gainPunchline`), if the trigger is available; it then becomes available again after the wearer's next 3 Basic ATKs
 *   (an Enhanced Basic ATK is a Basic ATK).
 *   "On themselves": no event names an ability's target, so an Ultimate counts as used on the wearer when, while it was in progress, it
 *   attacked no enemy and did nothing to another ally (no modifier from the wearer on another ally, no energy or advance given to one).
 *   That fits Silver Wolf LV.999's Ultimate (enters "Godmode Player", advances herself) and excludes an attacking Ultimate (Sparxie's).
 *
 * IN-GAME CHECK: the Punchline comes after the Ultimate (not before its effects); the 3 Basic ATKs are counted from the trigger.
 */

const PUNCHLINE = [20, 25, 30, 35, 40] as const
const BASICS_TO_RESET = 3

export const WelcomeToTheCosmicCity: LightConeModule = {
  kind: 'lightCone',
  id: '23057',
  name: 'Welcome to the Cosmic City',

  create(battle, wearer): EquipmentInstance {
    const me = wearer.key
    const { timeline } = battle
    const s = wearer.kernel.unit.superimposition
    const punchline = PUNCHLINE[Math.min(5, Math.max(1, s)) - 1]!

    let available = true
    let basicsSince = 0
    /** Serials of the wearer's actions in progress that touched another ally. */
    const touchedOther = new Set<number>()
    const otherAlly = (unit: UnitId) => unit !== me && battle.isAlly(unit) && battle.ownerOf(unit) !== me
    const touch = () => {
      const serial = battle.actionSerialInProgress
      if (serial !== undefined) touchedOther.add(serial)
    }
    timeline.bus.on('modifierApplied', ({ modifier }) => {
      if (modifier.source === me && otherAlly(modifier.target)) touch()
    })
    timeline.bus.on('energyGained', ({ unit }) => {
      if (otherAlly(unit)) touch()
    })
    timeline.bus.on('gaugeChanged', ({ unit, cause }) => {
      if (cause === 'advance' && otherAlly(unit)) touch()
    })

    timeline.bus.on('actionUsed', (action) => {
      const touched = touchedOther.delete(action.serial)
      if (action.actor !== me) return
      if (action.kind === 'basic' && !available) {
        basicsSince += 1
        if (basicsSince >= BASICS_TO_RESET) {
          available = true
          basicsSince = 0
        }
        return
      }
      if (action.kind !== 'ultimate' || !available) return
      if (action.enemiesHit.length > 0 || touched) return
      available = false
      basicsSince = 0
      battle.elation.gainPunchline(punchline, me)
    })

    return {
      attackerState: () => ({ lightConeConditionals: { elationDefPen: true } }),
    }
  },
}
