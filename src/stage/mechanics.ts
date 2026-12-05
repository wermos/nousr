import type { InjectedBuff } from '../kernel/types'

/**
 * Aha's Big Help (the 4.6 event reward; framework/endgame/README.md): active only in Voracity-Corroded stages, for all allies.
 * Lv.3 values as recorded there (community transcription of the in-game text, 2026-12-04): ATK +300, DEF +240, Max HP +600,
 * SPD +12, CRIT DMG +30%, all flat. IN-GAME CHECK: that the account's level is 3 and the values are flat (character screen inside
 * a Node 3 battle is not available; compare the battle's stat panel).
 */
export interface BigHelp {
  atk: number
  def: number
  hp: number
  spd: number
  critDmg: number
}

export const AHA_BIG_HELP_LV3: BigHelp = { atk: 300, def: 240, hp: 600, spd: 12, critDmg: 0.3 }

/** The buff as team-wide injected kernel buffs (every ally's priced damage and `combatStats`). */
export function bigHelpInjectedBuffs(help: BigHelp): InjectedBuff[] {
  const label = "Aha's Big Help"
  return [
    { stat: 'ATK', value: help.atk, target: 'team', label },
    { stat: 'DEF', value: help.def, target: 'team', label },
    { stat: 'HP', value: help.hp, target: 'team', label },
    { stat: 'SPD', value: help.spd, target: 'team', label },
    { stat: 'CRIT_DMG', value: help.critDmg, target: 'team', label },
  ]
}
