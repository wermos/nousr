# Stage buffs: Cacophony and Finality's Axiom (local fork, 2026-12-05)

Pure Fiction's **Cacophony** and Apocalyptic Shadow's **Finality's Axiom** are buffs the player picks for each node's team. NouSR
models them as **data**, built from a few generic effect primitives, so a new period is a data change.

## Choosing one

Scenario: `"enemies": { "stage": "as-3023-4-node1", "stage_buff": "Magic Time" }` (the MazeBuff id, e.g. `3111094`, works too; case,
spaces and punctuation in names are ignored). It must be one of the node's options; a wrong one is a scenario error that lists them.
Left out: no buff (old scenarios unchanged). The result's `stage.score.buff` names it; the run notes say what was applied.

How the game offers them (game text): PF, one list per period, each node's team picks one (`ChallengeStoryGroupExtra.BuffList`); AS,
one list of 3 per boss (`ChallengeBossGroupExtra.BuffList1/2/3` = nodes 1/2/3).

## Where the data lives

| What | File | Made by |
|---|---|---|
| A node's options (id, name, params, text) | `data/stages/<stage>.json` (`pf.grit.cacophony_choices`, `as.finality_axiom_choices`) | `tools/gamedata/stages/build-stages.mjs` |
| Every option of every period: params, text, the stage ability it binds | `data/stage-buffs/options.json` | `tools/gamedata/stage-buffs.mjs` |
| What each bound ability does, as primitives | `data/stage-buffs/effects.json` (keyed by binding, `"$n"` = parameter #n) | by hand, from the ability config |

Bindings are reused across periods with new parameters (e.g. `StrongChallengeEX_Talent_StageAbility_094` = "Magic Time"), so a new
period usually needs no new effects entry.

## Primitives (`src/modes/stageEffects.ts`)

| `type` | Fields | Does |
|---|---|---|
| `buff` | `stat` (an `InjectedStat`, incl. ELATION, MERRYMAKING, BREAK_EFFICIENCY), `value` (`"$n"`, a number, or `{ "by_elation_count": [..] }`), `damage_types`, `who` (`all` / `position1` / `memosprites`), `while` (`always` / `surging-grit` / `not-surging-grit` / `own-elation-skill`), `if: { team_has_path }` | a kernel buff on the attacker's hits |
| `timed-buff` | `on` (trigger), `turns`, `buffs[]` (`stat`, `value`, `damage_types`) | the acting unit holds the buffs for N of its turns |
| `punchline` | `on`, `amount` | Punchline on a trigger |
| `grit` | `on` (an `action-end` trigger), `per_enemy_hit`, `while` | PF Grit x the action's expected enemies hit |
| `aha-spd` | `value`, `while` | Aha's flat SPD (PF reads it when Surging Grit starts) |
| `enemy-res` | `elements`, `value` (negative lowers) | enemies' RES per element, before the battle |
| `unmodelled` | `text` | a run warning (e.g. a heal at 1% HP) |

Triggers: `{ "event": "action-start" | "action-end" | "elation-skill-start", "kinds": [...], "who": "any" | "character" |
"memosprite" | "position1", "attack": true }`. Effects run in the order listed. Mode states a primitive can name (Surging Grit, Grit)
come from the mode module (`ModeHooks`). A part no primitive can express gets a new primitive (small, tested) or an `unmodelled` line.

## A new reset (MoC / PF / AS)

1. Fetch the new period's tables into `.gamedata-stages/`: `node tools/gamedata/fetch.mjs <commit> --stages` re-fetches every file
   there (ExcelOutput `MazeBuff`, `Challenge*Group*`, stage tables); add the ability configs the new options bind with `--extra <path>`.
   The whole reset, stages included: `framework/endgame/new-reset.md`.
2. Regenerate the stages (`node tools/gamedata/stages/build-stages.mjs`) and the options
   (`node tools/gamedata/stage-buffs.mjs`). The second lists the current options whose binding has no effects entry.
3. For each listed binding, decode its ability config and add an entry to `data/stage-buffs/effects.json` (summary, `decoded_from`,
   effects). New mode rules (not buffs) go in the mode module; a new period buff of MoC goes in `src/periods/`.
4. `npm test` (the data tests check every current option has effects and every `"$n"` exists), then run the scenarios.
