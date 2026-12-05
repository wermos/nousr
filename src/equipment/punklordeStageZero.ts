import type { EquipmentInstance, SetModule } from './equipment'

/**
 * Punklorde Stage Zero (ornament set 325), from the in-game text (`node tools/gamedata/lc-text.mjs --set 325 .gamedata-merged`).
 * Fribbels: `vendor/hsr-optimizer/src/lib/sets/ornaments/PunklordeStageZero.ts`.
 * Text: "Increases the wearer's Elation by 8%. When Elation reaches 40%/80% for the first time in combat, increases the wearer's CRIT DMG
 * by 20%/32%."
 *
 * Fribbels does all of it itself, with no conditional to supply: +8% Elation always, and CRIT DMG +20% when the wearer's Elation in the
 * priced action is 40% or more, +12% more (32% in all) at 80% or more. That is the text as long as the wearer's Elation never falls
 * back below a threshold it once reached; the text keeps the CRIT DMG from then on ("for the first time in combat"), Fribbels does not.
 *
 * KNOWN APPROXIMATION, guarded: after each of the wearer's actions the module reads the wearer's Elation (`Battle.combatStats`) and
 * keeps the highest seen. If an action finds it below 40% (or 80%) after it had been at or above, the latch the text describes would
 * have kept CRIT DMG that Fribbels drops, so the run gets an `elation-not-modelled` warning for the wearer. Silver Wolf LV.999 above 160
 * SPD (False Ending Speedrun +50%) never triggers it unless her SPD falls below 160 mid-fight.
 * IN-GAME CHECK: 32% is the total at 80% (Fribbels' 20% + 12%), not 20% + 32%.
 */

const NAME = 'Punklorde Stage Zero'
const THRESHOLDS = [0.4, 0.8] as const

export const PunklordeStageZero: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: NAME,
  setId: '325',

  create(battle, wearer): EquipmentInstance {
    const me = wearer.key
    let highest = -Infinity
    let lapses = 0
    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me && action.owner !== me) return
      const elation = battle.combatStats(me).elation ?? 0
      highest = Math.max(highest, elation)
      if (THRESHOLDS.some((t) => elation < t - 1e-9 && highest >= t - 1e-9)) {
        lapses += 1
        battle.warn({
          severity: 'warning',
          code: 'elation-not-modelled',
          member: me,
          message:
            `${NAME}: the wearer's Elation fell back below 40% or 80% after reaching it (${lapses} action${lapses === 1 ? '' : 's'}). ` +
            'The text keeps the CRIT DMG after the first time; the kernel prices it only while Elation is at the threshold, so those ' +
            'actions miss 20% or 12% CRIT DMG.',
        })
      }
    })
    return {}
  },
}
