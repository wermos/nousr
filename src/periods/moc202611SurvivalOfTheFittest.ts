import type { Battle } from '../battle/battle'
import type { PeriodModule } from './period'

/**
 * Memory of Chaos, Survival of the Fittest (runs 2026-11-02 to 2026-12-14; DESIGN.md, decision 4b).
 *
 * In-game rule text (Smitty, 2026-11-16):
 *
 *   "When an ally target uses their Ultimate, they gain 5 Punchlines. At the start of each Cycle, Aha
 *    immediately gains 1 extra turn with a fixed 20 Punchlines taken into account. This turn does not
 *    consume Punchlines."
 *
 * Punchlines and Aha are the Elation path's mechanic, modelled in src/battle/elation.ts (docs/elation.md).
 *
 * - Every team, with or without an Elation-path character (local fork, 2026-12-09; supersedes "a team with no Elation-path
 *   character: the module does nothing", Smitty 2026-11-16). Game data: neither listener of `BattleEventAbility_Challenge_Month_49`
 *   has a team condition (OnPhase1 runs `Elation_StartElationTime` with the override param 1 = 20 and no consume;
 *   OnListenBeforeSkillUse gains param 0 = 5 for TeamLight Ultras). Seen in game (framework assumption EG3, settled; ledger 127): the
 *   user's Archer / Rin / Sparkle / Trailblazer (Remembrance) run on MoC 1036 Node 1 had Aha on the bar and its "Let There Be
 *   Laughter" hits (18,551 each). A team with no Elation character's Aha turns are "Let There Be Laughter" (src/battle/elation.ts).
 *   - when an ally uses an Ultimate (`actionStarted` of kind 'ultimate' by a character or memosprite), the team gains 5 Punchline
 *     BEFORE the Ultimate's body, so its own hits see them. Game data (datamine audit 2026-12 A3; settles the former IN-GAME CHECK):
 *     Config/ConfigAbility/BattleEventAbility_2.json `BattleEventAbility_Challenge_Month_49` (the period's BattleEvent 30149) gains
 *     the Punchline (#BattleEvent param 0 = 5) in `OnListenBeforeSkillUse`, ByTargetTeam TeamLight + ByCurrentSkillType Ultra;
 *   - at the start of every cycle from the second on (`cycleStart`), Aha gets an extra turn with a fixed 20 Punchline taken into
 *     account (`Elation.grantAhaExtraTurn`): the Elation Skills of the Instant are priced at 20, the participants gain 20 Certified
 *     Banger, and the pool is not consumed (with no participant: "Let There Be Laughter" at 20). Taken before anyone else's turn in that cycle. NOT at the first cycle's start (the
 *     battle's start): seen in game (recording 2026.12.04 21.56.14.24, ledger row 41): no Aha Instant between the battle start
 *     (0:20) and Yao Guang's Ultimate-granted one ("Aha Instant 40", 0:43), while the second cycle opened with an "Aha Instant 20"
 *     right after the action bar's cycle marker passed (4:34).
 *
 * The Elation check is on the kit's `path`. Fribbels writes the path as 'Elation' too.
 */
export const MOC_2026_11_SURVIVAL_OF_THE_FITTEST = 'moc-2026-11-survival-of-the-fittest'

/** "they gain 5 Punchlines" */
export const PERIOD_ULTIMATE_PUNCHLINE = 5
/** "a fixed 20 Punchlines taken into account" */
export const PERIOD_AHA_FIXED_PUNCHLINE = 20
/** The `source` of the period's Aha extra turns (`AhaInstant.source`). */
export const PERIOD_SOURCE = 'period'

export const SurvivalOfTheFittest: PeriodModule = {
  id: MOC_2026_11_SURVIVAL_OF_THE_FITTEST,
  name: 'Survival of the Fittest',
  create(battle: Battle): void {
    const { elation, timeline } = battle
    timeline.bus.on('actionStarted', (action) => {
      if (action.kind !== 'ultimate' || !battle.isAlly(action.actor)) return
      elation.gainPunchline(PERIOD_ULTIMATE_PUNCHLINE, action.actor)
    })
    timeline.bus.on('cycleStart', ({ cycle }) => {
      // Not at the first cycle's start (the battle's start): seen in game, ledger row 41.
      if (cycle <= 1) return
      elation.grantAhaExtraTurn({ fixedPunchline: PERIOD_AHA_FIXED_PUNCHLINE, source: PERIOD_SOURCE })
    })
  },
}
