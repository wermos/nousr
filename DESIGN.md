# NouSR — design

Status: build order steps 1–6 built (setup, timeline engine, damage kernel adapter, scenario format, generic
enemy with the HP and aggro pipeline, the 14 roster kits), plus the `nousr run` command and results format (K33).
Step 7 (the period module, Survival of the Fittest) is built too. "Where things stand" has the dated detail.
Pinned target: Honkai: Star Rail 4.7.

NouSR (`nousr`) is a deterministic, action-value timeline simulator for Honkai: Star Rail teams.
It answers questions a per-action damage calculator can't: what a team does over N cycles of
real game time, including SPD, action advance, energy and stack timing, so that teams with
different DPS units land on one shared scale.

## Architecture

```
scenario.json + account.json (HSR-Scanner v4)
        │
        ▼
 ┌──────────────┐   events    ┌───────────────────┐
 │ AV scheduler │ ──────────► │ kit modules       │  one per character / light cone / relic set
 │ (gauge/SPD)  │ ◄────────── │ (timing behaviour)│  — advances, energy, stacks, summons
 └──────────────┘  modifiers  └───────────────────┘
        │ each damaging action, with the live buff state
        ▼
 ┌────────────────────────────┐
 │ damage kernel: Fribbels    │  pinned git submodule, MIT
 │ hsr-optimizer conditionals │  (per-action damage with buffs on/off)
 └────────────────────────────┘
        │
        ▼
 per-cycle damage totals, action log, graphs
```

- **Scheduler.** Each unit has an action gauge of 10,000; time to act = gauge ÷ SPD. Action advance
  and delay edit the gauge. The idea follows srsim's turn manager; no srsim code is used (srsim has no license).
- **Event bus.** Turn start/end, attack, Ultimate, follow-up, debuff applied, SP spent, HP lost,
  energy gained. Kits subscribe to events and register timed modifiers.
- **Damage kernel.** Fribbels' optimizer already implements the damage formulas, including the 4.7
  Affinitive Eidolons. NouSR handles timing and state, then asks the kernel for each action's damage.
  When Fribbels updates for a new patch, new damage math comes with it, so NouSR's upkeep stays limited
  to timing behaviour.
- **Language.** TypeScript, so the kernel can be imported directly.

## Decisions (Smitty, 2026-11-10)

Key to decision numbers: plain numbers are the first design decisions (below); **S** the scenario format (step 4);
**E** the generic enemy (step 5); **K** started as the kit decisions (step 6) and continues for every later
decision, including engine ones (enemy HP, damage pricing, break).

| # | Topic | Decision |
|---|---|---|
| 1 | Enemy count | All three scenarios: 1, 3 and 5 targets, reported separately (as Prydwen does) |
| 2 | Time window | Memory of Chaos cycles: 150 AV first cycle, 100 AV after. Other modes on the roadmap |
| 4b | MoC period rules | Current period (Survival of the Fittest) for v1, implemented as a swappable **period module**, never hard-coded |
| 3 | Crits | Expected value |
| 4 | Randomness | None. Expected-value engine: random choices (enemy targeting by aggro, bounce targets) are split fractionally by weight. Debuffs always land; EHR stays a full stat (it feeds EHR→ATK conversions and thresholds) but there is no hit roll |
| 5 | Action policy | Per-team priority scripts |
| 6 | Starting state | MoC defaults, confirmed in-game 2026-11-10: 50% energy, 3 SP, techniques on |
| 7 | Enemy behaviour | MoC behaviour, with enough basic logic (taking turns, attacking, applying debuffs/burn) for effects like Trend of the Universal Market to work |
| 8 | Survival | Modelled: HP, healing, shields and HP loss matter (Castorice). Incoming damage = enemy ATK × multiplier through the standard formula vs ally DEF, no crits. A downed ally fails the MoC "no downed characters" objective and is removed from the turn order |
| 7b | Enemies (v1) | One generic MoC-level enemy profile, in a JSON schema that real bosses can use later (roadmap) |
| 9 | Inputs | Standard JSON. Builds use the HSR-Scanner v4 format (also what Fribbels imports); scenarios use a NouSR JSON |

## Inputs

**Account / builds — HSR-Scanner v4** (`source`, `build`, `version: 4`, `metadata`, `light_cones[]`,
`relics[]`, `characters[]`). Relics carry `set_id`, `slot`, `mainstat`, `substats[{key,value}]` and `location`
(equipped character ID). This is the de facto format: Fribbels imports it, and the output is loosely based
on Genshin's GOOD format. A **standard-relics mode** reuses Fribbels' benchmark builds when no scan is given.

**Scenario — NouSR JSON, version 1.** The format is defined by `schema/scenario.schema.json` (JSON Schema
2020-12) and enforced from that file with Ajv, so the published schema and the loader cannot disagree.
`examples/` holds a worked scenario.

### Scenario format decisions (Smitty, 2026-11-11)

| # | Topic | Decision |
|---|---|---|
| S1 | Teams per file | Many teams under one shared `battle` and `enemies` block, so teams in a file are always compared under the same conditions |
| S2 | Buffed (Nova Flare) kits | `character` is the game id (`"1006"`) plus `ability_version` (0 = original, 1 = buffed), the scanner's own field. The kernel adapter maps this to Fribbels' `1006b1` ids |
| S3 | Relics per member | `"equipped"` (from the scan), `"standard"` (Fribbels' benchmark build), or an explicit list of scan `_uid`s or v4 relic objects |
| S4 | Action policy | An ordered rule list per team; the first rule that applies is taken. Conditions are structured (`what` with `min` / `max` / `is`). A turn where no rule applies is an error, never a silent basic attack |
| S5 | Enemy weaknesses | `"all"` by default (every team hits a weakness); an explicit element list models a specific stage |
| S6 | Do enemies die | With an enemy *profile*: no. A fixed window of `cycles`; enemies are damage sponges and the result is damage per cycle. Enemy HP is tracked (K10) but nothing reacts to it. With a *stage* (`enemies.stage`, local fork 2026-12-04, "Stages" below): yes |
| S7 | Strictness | Unknown keys are rejected. Every level has a free-text `notes` field the simulator ignores |
| S8 | Identity | `format: "nousr-scenario"`, integer `version`, `game_version`. The schema `$id` is a placeholder URN until a publication address is chosen |
| S9 | Multi-target damage | Fribbels computes an action against the primary target only. Each kit action declares its parts as single / blast / AoE / bounce with their scaling; NouSR asks the kernel per part and multiplies by the enemies hit |

Consequence of S6 to keep in mind: with an enemy profile, effects that trigger on a kill, overkill, and wave changes are not modelled. Stage runs model them (see "Stages").

## Known approximations (documented on purpose)

- **Threshold effects on expected values.** "Energy full → Ult", stack thresholds and similar are evaluated on
  expected-value state. The average over real fights can differ (a threshold on an average is not the average
  of thresholds). If in-game results disagree, fix the model and log it here.
- **Thanatoplum Rebloom on random-target hits uses a 50% threshold** (Ruan Mei, `REBLOOM_MIN_CHANCE` in `src/kits/ruanMei.ts`). The
  config puts Rebloom on every enemy the attack hit; expected value cannot put it on part of an enemy, so it goes on an enemy whose
  chance of having been hit (`actionUsed.hitChance`, for a bounce attack 1 - (1 - 1/M)^N) is 50% or more. Exact for single, blast and
  AoE hits; matters only for bounce attackers in her Zone.
- **Debuffs always land.** Effect Hit Rate keeps its stat value but never fails a roll.
- **"Enemies hit" counts every enemy a random-target attack could reach.** Expected value spreads random hits
  over all enemies (K2), so an action's `enemiesHit` lists all of them, even when a few random hits would on
  average reach fewer. Example: a 3-hit Lightning-Lord action on 5 enemies counts as 5 enemies hit, where the
  expected number of distinct enemies is 5 x (1 - (4/5)^3) = 2.44. Effects keyed on "per enemy hit" are biased
  upward: Tribbie's Zone instances and Pebble energy, Eternal Calculus's stacks and its 3-enemy SPD buff.
  Found by the Jing Yuan review, 2026-11-13. **Fixed by K17:** each action now records each enemy's chance of
  being hit at least once (`actionUsed.hitChance`) and their sum (`expectedEnemiesHit`); `enemiesHit` stays
  "could have been hit". Remaining: Tribbie's highest-HP choice still picks among every enemy a random-target
  action could reach, not the ones it hit.
- **"3 or more enemies hit" is a threshold on an expected count** (Eternal Calculus's SPD buff). Measured by the K17
  build: at 3 enemies a Lightning-Lord action's expected count is 2.9997 and never reaches 3, though the chance of
  hitting all three is 1 - 2/3^n (0.9997 at 8 hits), so the buff never fired on those actions. Decided as K21
  (apply the buff scaled by the chance). Built: `src/battle/hitProbability.ts` computes the exact chance of N or more
  distinct enemies hit from an action's attacks, and Eternal Calculus applies SPD% x that chance. Small open gap:
  for fractional hit counts (Jing Yuan's E6 ramp) it treats the fraction as one extra hit with that probability,
  while `hitChance` raises the miss chance to the fractional power; the two agree for whole hits.
- **Uncertain debuffs are priced by enumerating states (K22).** Each uncertain debuff or buff around an enemy is
  present or absent; the kernel prices every combination and weights it by the chances, so every consumer reads the
  same state. Up to 14 uncertain modifiers per enemy, then a clear error. Approximations inside it: re-applying a
  debuff unions the chances and takes the newer duration; Silver Wolf's three Bugs are independent modifiers at 1/3
  each, so after one application "has any Bug" reads 0.70 where the game has exactly one (expected counts are
  exact); Acheron's talent treats enemies as independent for "a debuff landed"; Pioneer Diver's doubling and its
  triggering debuff are independent states (exact when the wearer's debuffs are certain).
- **Anaxa's weakness counts (K28)** treat enemies as independent (Roaming Signifier's "no enemy in Disclosure"), treat the
  implants left by his chance-weighted extra Skill as independent of each other (they land together or not at all; the means
  are exact, the spread of live implants is not), and give Qualitative Shift the expected type count (DEF in the kernel is not
  linear in it). Default runs (all weaknesses) are exact: every enemy has 7 types. (2026-12-09) His implants' Types for toughness
  ("Applied Weaknesses") are chances per Type, a new implant weighting the lacking Types by the chance each is lacking (exact when
  those are whole or alike); a renewal of an implant does not extend its 3 turns. (2026-12-11) AS's Tenacious Resolve prices its r at
  the expected count, applied Weaknesses included: exact unless the count's spread straddles 4 Types ("Weakness-count stage traits").
- **Acheron's Ultimate waits for an expected 9 Slashed Dream** (a threshold on an expected value: an action cannot
  be scaled by a chance). Exact whenever her stacks are whole, which is every case in the repo today.
- **Allies are never crowd-controlled in the expected-value run,** so "Lightning-Lord cannot act while Jing Yuan is under Crowd
  Control" is not modelled. The generic enemy applies no crowd control. The one exception is drawn, not priced: a stage attack's
  Imprisonment in the Monte Carlo option with `--random-draw ally-cc` ("Ally Imprisonment" below).
- **Ability and trace levels (K15, K15a, K18): read from the scan and followed by 12 of the 14 kits; the rest warn.**
  Built 2026-11-16. A member's `levels` (scan by default with an account, else max) reaches `Member.levels`
  and the kits (`LevelView`, `src/levels`); locked minor traces go to Fribbels through its trace override;
  the result echoes the levels. The scan's ability levels are read as base levels and the eidolon's bonus is added (reading
  SCAN-BASE, local fork 2026-12-11, `src/levels/resolve.ts`: the user's export has E6 characters at Skill 1 and nobody above the
  tree's maximum; the K18 proposal had read them as totals); a scenario's `levels` object stays in totals. Level-aware kits (their `levelsModelled` lists what they follow): Cyrene,
  Hyacine, Tribbie, Silver Wolf, Welt, Dan Heng PT, Robin Summeretto, The Herta (Basic ATK only), Anaxa,
  Sunday, Fu Xuan (Basic, Ultimate, Talent only), Trailblazer (Remembrance) (every ability, A2 / A4 / A6, and the scan's special
  trace Unfinished Epilogue through `LevelView.special`; local fork 2026-12-11). Multiples scale by the table's ratio; buffs Fribbels applies
  at the maximum level get the difference injected. Silver Wolf and Welt also switch locked major traces off.
  Local fork 2026-12-12 (kit-levels-acc3, from another account's warnings): Trailblazer (Elation) (8010, and 8009 with his own
  skill ids), Yao Guang and Ruan Mei (new tables 1502 / 1303), Castorice and Hyacine follow every ability and B1..B3 the same way
  (each kit's header names the rows and what is injected; Yao Guang's Zone share needs the new injected stat
  `UNCONVERTIBLE_ELATION`, the companion Fribbels gives it with). Ruan Mei's E3 / E5 levels are never reached (her kit refuses E2 and
  above).
  **Still full strength, with a `levels-not-modelled` warning naming what is below:** Acheron and
  Jing Yuan at any level below maximum, every ability a kit does not list (Robin's Memosprite Talent; Cyrene's Memosprite Skill, whose Chrysos Heir Odes are priced in
  the heirs' kits; Fu Xuan's Skill; The Herta's Skill, Ultimate, Talent), and every locked major trace the
  kit does not list (all kits but Silver Wolf and Welt). Minor traces never warn: the kernel follows them.
  Unverified: the scan's `stat_N` / `ability_N` order is read as S N / B N (consistent with every
  prerequisite chain in Smitty's scan, and with the game's tree order for Silver Wolf and Welt). A teammate's
  locked minor traces are given to the kernel for its own form, but Fribbels may not read them for the buffs
  a teammate's stats feed.
- **"Highest HP" ties go to the first enemy in standing order** when the primary target is not among the tied
  enemies (K10). The game text does not say how such a tie is broken. Implemented once for every kit in
  `Battle.highestHpAmong` (`src/battle/battle.ts`); first used by Tribbie's Zone Additional DMG. It happens right after an attack that hits the primary harder than its
  neighbours, for example after Tribbie's own Ultimate: 1 to 2 times per 5-cycle battle, out of 8 to 19 Zone hits
  (Computed by the reviewer, 2026-11-13). "Nearest the primary" would pick a different enemy in about 1 of those
  cases, and only with 5 enemies. **Today it changes no result**, because the tied enemies are identical copies
  with identical per-enemy state, so the hit deals the same damage on either one. **It starts to change results
  silently as soon as tied enemies can differ:** different debuffs or marks on each (Acheron's Crimson Knots,
  any per-enemy debuff), enemies that die or change phase (real bosses, multi-stage fights), or mixed enemy
  profiles. **Guarded (2026-11-13):** whenever this tie-break picks between enemies that would take different damage
  from the hit, the run result carries a warning naming the attacker, the hit, the tied enemies, each one's
  price and the battle time, so it cannot change numbers silently. The rule itself still needs a decision.

- **Pure Fiction's Concordant Truce and Surging Grit** (`src/modes/pureFiction.ts` header, APPROXIMATIONS; framework review-harsh F-40).
  The Truce's 15 hits are shared out among the enemies still above 0 HP like a stage bounce (expected value; each hit picks anew in the
  data, 2026-12-13; before, an even spread over the enemies at the cast; IN-GAME CHECK PF-T1), deal no toughness, and are priced as a level-80
  unit's Elation DMG with no CRIT and no DMG boost (IN-GAME CHECK; framework ledger 67 matched within 0.5%). Surging Grit starts at once
  when the gauge fills; the game inserts it after the action, so the sim's comes up to one action early (slightly optimistic).
  Grit's "+2 each time Punchline is gained" counts gain events: a gain of an expected amount that surely happened (Sparxie's gifts) is
  one event; a gain that only may have happened carries its chance (`Elation.gainPunchline(n, source, chance)`, `punchlineChanged.chance`:
  Silver Wolf LV.999's Funky Munch Bean box) and counts as that share of one (local fork 2026-12-09, framework job elation-pf-n1, ledger 153). Before,
  each expected box was a whole event: on PF 2028 node 1 (I1 anchor) the expected-value run had about 36 more gain events than any
  random-target seed by 155 AV, an extra Surging Grit, and a clear 60 AV faster than all 200 seeds (290.1 vs 293-395).
- **Hits no kit prices** (enemy helpers' and death blasts' DMG, an enemy's own Toughness-layer Break DMG: `plainHit` in
  `src/battle/enemyMechanics.ts`) use DEF at equal levels (x0.5 less any DEF reduction), the target's RES and the DMG-taken rules
  that hold for any attacker; ally debuffs are attacker-side buffs in the kernel and are not in them. About right for level-matched
  endgame enemies, off for level gaps.
- **Apocalyptic Shadow's timer and Steadfast Safeguard** (`src/modes/apocalypticShadow.ts` header). The timer is 2,000 AV (community
  reading of MaxDelaySlice 200) and the time points count whole AV (ledger 46 matched); if the game counts 10-AV slices they move in
  steps of 10. Steadfast's -50% is a separate DMG reduction on the Boss only (settled 2026-12-08, conductor-dmg-gap.md); the trait text
  says "and its summons", the recording shows none on a Daybreak member. Its +100% while broken and 150% break delay are data only.

## Open questions

**In-game checks for Smitty.** Each is implemented one way and marked `IN-GAME CHECK:` in the code. The working to-do
list, ordered by effect on results and with step-by-step procedures, is `docs/in-game-checks.md`; results go there first.

| Where | Question | As implemented |
|---|---|---|
| Acheron | Does Thunder Core's +30% apply to the Rainblade that grants it? | **Settled by Smitty 2026-11-15: no**, from the next hit on (the buff icon appears after the slash; the text does not say otherwise) |
| Acheron | (local fork, 2026-12-10, framework review-acheron-1308-2026-12 #6) The ability config adds the Thunder Core stack before the Rainblade's own damage (`Skill31/32/33_Phase02`: `Acheron_HitFlower` first), which would put the +30% on the granting Rainblade too | Kept as settled above (an in-game observation outranks the data); a design question for the user (about 1% of an Ultimate) |
| Tribbie | E2: one extra Zone instance per instance, or one per attack? | Per instance (Fribbels' reading) |
| Tribbie | Does the Glass Ball Max HP bonus count her own HP? | **Local fork, 2026-12-06: yes, from the data** (`SKL03_PointB2` sums `MaxHP - HPConvert` over every character, hers included; framework review TB-1). Until then other allies only |
| Tribbie | Does her Ultimate's own hit get the Zone's damage bonus? | Yes |
| Tribbie | Does the Lamb trace buff last one turn longer when applied on her own turn? | It does, as coded |
| Along the Passing Shore | Does the hit that applies Mirage Fizzle already get its DMG bonus? Moves single-hit Basic and Skill damage by about 24% | **Settled by Smitty in game, 2026-11-15: yes** (Fribbels' reading). Non-crit 2,028, then 2,842 with Sunday's +53%: 2,842 / 2,028 = 1.4014, matching 1.85 / 1.32 = 1.4015 |
| Along the Passing Shore | Does re-applying Mirage Fizzle count as inflicting a debuff for Acheron's talent? | Yes |
| Pioneer Diver | Is the doubling's "1 turn" the wearer's next turn or the current one? | Next turn |
| Pioneer Diver | Does the 4% CRIT Rate double with fewer than 2 debuffs? | Follows Fribbels |
| Pioneer Diver | Does Acheron's E4 battle-start debuff count as the wearer inflicting one? | Yes |
| Dance! Dance! Dance! | Does "all allies" include the wearer? | Yes |
| Memosprites | Can enemies target Netherwing and Little Ica? (hsr-simulator says no) | Settled by Smitty 2026-11-14: Netherwing cannot be targeted but has real HP, spends it on its own attacks and bears allies' HP loss below 1 HP at 500% (its talent calls this "backup"); Summer Songbirds cannot be targeted, and their HP (70% of Robin Summeretto's Max HP) only scales their damage. **Little Ica: settled by Smitty 2026-11-15, enemies can target it** (seen hit in Memory of Chaos). Demiurge stays untargetable (its text: "Out-of-Bounds"). **Game statuses, from in-game tooltips (Smitty's screenshots, 2026-11-15):** *Out-of-Bounds* (Demiurge): "Neither allies nor enemies can actively select Out-of-Bounds units." *Backup* (Netherwing): "Enemies cannot actively target backup units. Allies' Blast-type abilities cannot Blast to backup units." Little Ica shows neither, so it is a normal unit. **To build:** replace the `UNTARGETABLE_MEMOSPRITES` name list with a per-memosprite status (normal / backup / out-of-bounds); enemy targeting, ally ability targets and blast splash follow from it. Kits accept memosprite targets per their text; Sunday's Skill and Ultimate and Robin's Ultimate on Netherwing are legal (Backup), nothing selects Demiurge. **Summer Songbirds: settled by Smitty 2026-11-15, a normal unit** (no tag; a boss's "Target Locked On" and two enemy DoTs were on them), so the 2026-11-14 "cannot be targeted" note was wrong; Robin's Skill now restores their HP (100%, 110% from E3), and an enemy attack skips a memosprite that left earlier in the same attack. How a scenario names a memosprite target is waiting on Smitty (dotted `castorice.netherwing` vs a separate field). Same screenshots: Netherwing 34,000 / 34,000 HP at his account's levels, the same as `NEWBUD_MAX`; Demiurge 5,585 / 6,557, its HP percentage following Cyrene's |
| Break | Is Break DMG itself reduced by the 0.9 not-broken multiplier? | No (Fribbels' default: yes) |
| Break | Does a frozen enemy stay broken through its skipped turn? | Yes |
| Break | Does Acheron's own Lightning break count as inflicting a debuff for her talent? | No |
| Acheron | Toughness of the Affinitive Eidolon follow-up | 30 to every enemy on the 300% part, none on the bounces |
| Jing Yuan | Affinitive Eidolon "4 turns": the enhanced state, renewed after each Lightning-Lord action? | Yes, so it is nearly always on |
| Jing Yuan | Is one Lightning-Lord action one "ally attack" (one Tribbie Zone instance), or is each hit? | One per action |
| Jing Yuan | E6 Vulnerable: does the hit that applies a stack benefit, and do adjacent splash hits apply stacks? | No and no |
| Eternal Calculus | Does Lightning-Lord's action count as the wearer's attack, and do stacks count distinct enemies? | Yes and yes |
| Break | Does a break effect (e.g. Entanglement) trigger Acheron's talent, as "a debuff inflicted during an ability"? | **Settled by Smitty 2026-11-15: yes** (a Quantum break by Fu Xuan's Basic ATK gave Acheron a Slashed Dream). Built; two pinned battles' cycle 5 rose (308,839 to 1,276,193 and 275,506 to 932,104) |
| Welt | Skill energy: 30 in total (the data prints 6 per hit over 5 hits) | **Settled by Smitty 2026-11-15: 30** (90 to 120 after one Skill) |
| Welt | Ultimate as 2 hits (10%/90%, from Fribbels, not the text): sets Talent triggers, E2 energy and Weightless delays | 2 hits |
| Welt | Weightless delay per hit, cap 8 per target per turn, reset at that enemy's turn start | As written |
| Welt | Retribution: one stack per attack, given after it | As written |
| Silver Wolf | Does her E2 Vulnerability count as a debuff (adds 1 to every count from battle start)? | Yes |
| Silver Wolf | E2: one Bug per enemy per action, or per attack call? | Per action |
| Silver Wolf | Is trace and eidolon energy scaled by Energy Regeneration Rate? | Yes |
| Dan Heng PT | Souldragon Follow-Up toughness: 60 (text) or 30 (Fribbels) | 60; **the data agrees** (local fork, 2026-12-06, framework review DH-5) |
| Dan Heng PT | Does Lightning-Lord's action trigger Sylvanity as the Bondmate attacking? | Yes |
| Dan Heng PT | E2 doubling also applies to Sublimity's Additional DMG | Yes |
| Texture of Memories | Is the hit that grants the shield already reduced? | Yes |
| Extra turns | Does an extra turn (Little Ica, Demiurge) count down durations and fire turn start/end effects? | Yes |
| Memosprites | Does a memosprite leave when its owner is downed? | Yes |
| Memosprites | Do memosprite actions count for "after a teammate attacks" (Acheron's Affinitive Eidolon) and for equipment that reacts to the wearer's attacks (Ashblazing, Eternal Calculus, Dance! Dance! Dance!, Scholar)? | Acheron: yes; equipment: no (they check the wearer as actor) |
| Fu Xuan | Is the redirected 65% taken before or after the ally's damage reductions, and does Fu Xuan's own Misfortune Avoidance reduce it? | After the ally's reductions; hers do not apply |
| Fu Xuan | Does her redirection cover memosprites ("teammates")? | Yes |
| Fu Xuan | Knowledge's HP buff (6% of her Max HP): her Max HP before or after her own Knowledge? | **Settled by Smitty 2026-11-15: before** (her out-of-combat Max HP 9,420 x 6% = 565.2; an ally showed +565 in battle; after would be about 599) |
| Fu Xuan | E4 energy: scaled by Energy Regeneration Rate? | Yes |
| Fu Xuan | Does her HP Restore (a share of missing HP) get Outgoing Healing Boost? Fribbels has no hit for it, so NouSR applies none | No (the data's restore is an ordinary `HealHP`, which suggests yes: framework review FX-4, open) |
| Fu Xuan | When does the Matrix count down, and when does HP Restore run? | **Local fork, 2026-12-06, from the data (framework reviews FX-1 to FX-3):** the Matrix counts at her turn ENDS, the cast turn not counted (default `LifeStepMoment`); HP Restore is an inserted ability after the current action, re-checked then, and also queued by the Ultimate's new count |
| Giant Tree | Its SPD thresholds read in-battle SPD (Fribbels' in-combat SPD)? NouSR stops the run if the timeline's SPD and Fribbels' SPD fall on different sides of 135 or 180 | In-battle |
| Cyrene x Tribbie | Ode to Passage's extra Zone instance: on her Follow-Up ATK only (the text), or on Basic ATK, Ultimate and ally-triggered hits too (Fribbels)? | Follow-Up only |
| Robin Summeretto | During Fever she takes no turns: is her action gauge frozen (kept as it was), and do advances or delays she receives meanwhile still apply? | Frozen; they apply to the frozen gauge |
| Robin Summeretto | Do the Songbirds and the countdown enter Fever with a full gauge? | Yes |
| Robin Summeretto | "Ally target" for Vibes: every character including Robin, and every memosprite including the Songbirds; summon actions count as their owner's? | Yes |
| Robin Summeretto | The 20 energy when the Songbirds are summoned: once per Bessie summon, not per member? | Once |
| Robin Summeretto | Deviated Chords: given even when Vibes are at the cap? Its value follows live Vibes? | Yes and yes |
| Robin Summeretto | Special Guest "2 turns" with the Ultimate advancing the guest straight into its turn: one attack or two? | One |
| Memory's Curtain Never Falls | Its buff on the Songbirds counts down only on their own turns (Fever only), so it can outlast the allies' copy | As written |
| Robin Summeretto | E6: energy above 140 when Fever ends is cut to the normal cap? | Yes |
| Robin Summeretto | E1: does the tally include the triggering Memosprite Skill's own damage, start at Bessie's summon, include Break DMG, and vanish when the Songbirds leave? | Yes to all |
| Robin Summeretto | Healing and shields share one "first time in a turn" Vibe per provider? | Yes |
| Robin Summeretto | Groove: set before the same heal's Vibe can spend it; the 3 energy is flat? | Yes and yes |
| Fu Xuan | E2: "during this action" is the turn in progress (several units saved in one turn); "ally" includes herself and memosprites; the restore is not a heal (triggers nothing heal-based) | As written |
| Netherwing | When Castorice's costs ask for more HP than an ally has ("reduce to 1"), does Netherwing bear the shortfall? | Yes, as the backup rule is written |
| Sunday | Is his Ultimate's energy for the target flat (no Energy Regeneration Rate)? His trace and E4 energy scaled? | Ultimate flat; trace and E4 scaled |
| Sunday | E4 "when the turn starts": his own turn? | Yes |
| Sunday | E6: does a new Talent stack renew all stacks' duration? | Yes |
| Sunday | Does his Skill advance the target's memosprites ("their summon"), and cover a memosprite summoned after the Skill or Ultimate? | Yes and yes |
| Sunday | His Ultimate on himself: does it consume the Technique buff or give the E6 Talent stack? | **Local fork, 2026-12-06: it spends the Technique on himself (data `Skill03_Phase02`, framework review SU-3)**; no E6 stack (not checked) |
| Cyrene | Her Ultimate "activates all teammates' Ultimate": what does it do? | **Settled by Smitty 2026-11-15: it fills every teammate's energy to full** (hovering a teammate shows full energy); the team policy then casts their Ultimates as usual. Guides only repeat the line ([Prydwen](https://www.prydwen.gg/star-rail/characters/cyrene)) |
| Cyrene | Is Ode to Ego always on, or only after an Ode on her? Can "This Ode, to All Lives" target her? | **Settled by Smitty in game, 2026-11-15: always on** (every Minuet gets the bounces, 1 per distinct teammate she has gained Recollection from, characters and memosprites, never Demiurge; Story and E1/E4/E6 work from the start). **The Ode cannot target Cyrene herself:** a `demiurge_order` entry naming her own key is rejected by the loader (`x-nousr-domain.exclude_self`, K27) |
| Cyrene | Ultimate cost: the first needs 24 and spends 12? Reunion at First Sight? | **Settled by Smitty in game, 2026-11-15: the first needs 24 and spends 12** (leaves the rest); **Reunion at First Sight needs 12 and spends 12** |
| Cyrene | Recollection at the start of a Memory of Chaos battle | **Settled by Smitty in game, 2026-11-15: 0 + trace only** (6 of 24 with 3 Chrysos Heir / Remembrance teammates, E0/E1); the 50% start energy adds nothing. The kit already did this |
| Cyrene | Story from the first Ultimate | **Settled by Smitty in game, 2026-11-15: 2** (1 for using the Ultimate, 1 for summoning Demiurge) |
| Cyrene | Do teammates' Ultimates (activated by the energy fill) come before or after Demiurge's extra turn? | **Settled by Smitty in game, 2026-11-15: before.** The Ultimate window runs to the end before the timeline gives the extra turn, and again before Demiurge's turn starts; no engine change was needed, a test pins it |
| Castorice | Does Contained Dark Tide count overheal? | **Settled by Smitty in game, 2026-11-15: yes** (Newbud 47% to 63% from Hyacine's Ultimate on 3 full-HP allies); the full heal (`amount + overheal`) counts, still capped at 12% of max Newbud per ally per action |
| Hyacine | Does her Ultimate heal use her Max HP before or after After Rain's buff? | **Settled by Smitty in game, 2026-11-15: before.** 4,946 Max HP, 34.5% Outgoing Healing, Lv10: +1,073 on allies, +1,288 on Little Ica. The Ultimate heals first, then starts After Rain |
| Past and Future | "The next ally taking action": a character's turn start (not a summon such as Lightning-Lord, not a memosprite, not an Ultimate in the window)? Fribbels sends it to the memosprite for owners like Castorice | **Settled by the data (local fork, 2026-12-06, framework review EQ-1):** at the wearer's Skill end it goes at once to the ally first in the action order (`Ability21025` `ByIsTopActionDelayTarget`, `MaxNumber 1`), until that ally's next turn ends, so an Ultimate in the window gets it. Characters only here; whether a memosprite can be picked is still an IN-GAME CHECK. Same for But the Battle Isn't Over (`Ability23003`) |


- **"Highest HP" tie-break** when the primary is not among the tied enemies: first in standing order (as
  implemented) or nearest the primary. Harmless today, not harmless later; see "Known approximations" for when
  it starts to matter.

Timeline rules the sources do not settle. Each is implemented one way in `src/engine/timeline.ts` (see the
header comment there) and is a one-line change. Smitty agreed on 2026-11-12 to keep all five as implemented;
they stay listed here because no source settles them.

- **A turn exactly on a cycle boundary** counts in the cycle that is ending. Game8's breakpoint chart and
  stephenli.ca need this; a Reddit breakpoint post listing 120.1 / 160.1 / 200.1 implies the opposite.
- **Equal action value.** A unit advanced to 0 goes first, the most recently advanced first (KQM speed
  guide); otherwise party order. Ally-versus-enemy ties have no source.
- **Gauge refill timing.** The gauge refills after turn start and before the action, so an advance at turn
  start is wasted and one during the action shortens the next turn.
- **Self-applied turn-end buffs** do not count the turn they were applied in, unless the kit says otherwise.
- **Scan precision.** Fribbels treats HSR-Scanner SPD as unverified and Reliquary Archiver SPD as verified.
  Both write the v4 shape and both are accepted; SPD decimals decide breakpoints. Settled by K5 (Step 6 notes).

HP and enemy-turn rules implemented from memory, without a source (`src/battle/party.ts` and
`src/battle/enemies.ts` header comments). Also not yet confirmed by Smitty:

- **Several shields do not add up.** A hit is absorbed up to the largest shield and every shield loses the
  hit's amount.
- **HP a unit spends on its own abilities** stops at 1 HP and ignores shields.
- **Energy from being hit** is scaled by Energy Regeneration Rate.
- **Copies of one enemy profile start their attack loops together,** so with 3 enemies all three use the AoE
  on the same turn.
- **Raising max HP** leaves current HP where it was; lowering it below current HP pulls HP down.

## Period modules

A MoC period (Memory Turbulence) is a module with the same hook interface as a kit: it subscribes to events
(cycle start, Ult used, SP spent …) and registers modifiers. A scenario selects one by ID
(`"period": "moc-2026-11-survival-of-the-fittest"`). Swapping periods means adding a file and changing one field.

**Built (step 7, 2026-11-16).** `src/periods/`: `PeriodModule` (`id`, `name`, optional `check(members)` that returns
a problem line per member the module cannot model, and `create(battle)` that runs after the kits and equipment
exist) and `PERIODS`, the registry by ID. `run.ts` resolves `battle.period`; an unknown ID stops the run and lists
the known ones, and the module's `check` runs while each team is planned. `BattleSetup.period` carries it into the
`Battle`, and the result header shows `period: <id>` (the scenario file embedded in the result has it too).

*To add a period:* write `src/periods/<name>.ts` exporting a `PeriodModule`, add it to the list in
`src/periods/index.ts`, and set `battle.period` in the scenario to its ID. Nothing else changes.

*`moc-2026-11-survival-of-the-fittest`:* its rule is about Punchlines and Aha, the Elation path's mechanic. Until 2026-12-09 a team
with no Elation-path character ran exactly as with `period: null`; since then the period applies to every team (local fork, below).
**Since
2026-12-04 (local fork) Elation is modelled** (`src/battle/elation.ts`, docs/elation.md): for a team with an Elation character the
period adds 5 Punchline when an ally uses an Ultimate (before its body: game data, framework ledger 55) and gives Aha an extra turn with a fixed 20 Punchline at the start of every cycle but the first (seen in game, 2026-12-05: none at the battle start).
The in-game text is in the module's header.

**The period for every team, and "Let There Be Laughter" (local fork, 2026-12-09; framework ledger rows 127/128 follow-up, assumption
EG3 settled).** The period's battle event (`BattleEventAbility_Challenge_Month_49`) has no team condition on either rule, and the
user's recording of MoC 1036 Node 1 with Archer / Rin / Sparkle / Trailblazer (Remembrance) shows Aha and its hits. So the module
now runs for every team. Aha's turn with no participant and no stage Elation Skill is "Let There Be Laughter"
(`Elation.letThereBeLaughter`, decoded from `BattleEventAbility_Elation_00_Skill41_Phase2`). It makes 10 hits, each 50 / 50 on a
random ally or a random enemy. An ally hit deals a fixed 1 DMG and gives 2 Energy. An enemy hit deals 300% Quantum Elation DMG at Aha's
level. It is not an Aha Instant. It is priced as expected values: 5 / n of the enemy hits on each enemy, and 5 / m of the ally hits
on each ally unit alive.
- Hit formula: ElationBasicLevelDamage at the stage's level (`src/battle/elationLevels.ts`) x 3 x Punchline factor x DEF x RES x
  (1 + DMG taken) x 0.9 unbroken. It reproduces four in-game numbers to the unit: 18,551, 21,924 and 15,740 exactly, and 62,520
  within 6.
- Debuffs: the enemy's DMG-taken, DEF and RES debuffs come from a new registry, `Battle.registerEnemyDebuffs` /
  `Battle.enemyDebuffs`, for hits no character makes. Registered so far: Sparkle's Figment, Rin Tohsaka's Ultimate, and The Finale
  of a Lie's Umbra Devourer. Other sources under-price it.
- Damage tally: Laughter's damage lowers enemy HP but is not in `totalDamage` (as Pure Fiction's Concordant Truce).
- Aha's gauge: `Timeline.resetGauges(keep)`. The MoC wave change keeps Aha's gauge (6-cost showcase: Aha at 125 AV across the change).

**The Elation path (local fork, 2026-12-04).** docs/elation.md has the model, the kit API and the IN-GAME CHECKs. In short: one team
Punchline pool; Aha as a battle-event unit (`Battle.addBattleEvent`, id `elation.aha`) with SPD 80 + 1/5, 1/10, 1/20, 1/40 of the
Elation characters' SPD (live, `UnitInit.baseSpdFn`); Aha Instants run every registered Elation Skill (`actionUsed` kind
`elationSkill`), grant Certified Banger (modifiers `elation.cb.*`, 2 turns) for the Punchline taken into account, and on a natural
turn consume and refill the pool. Elation DMG hits are priced per 100% of their Elation multiple (the kernel adapter reports it).
Additive interface changes: `skillPointsChanged.offset` and `Battle.consumeSkillPointOffset` (Thrill), `CombatStats.elation` /
`.merrymaking`, policy quantities `team.punchline` and `<member>.certified_banger`, result kind `elation_skill`, result warning
`elation-not-modelled`, and result `sp_before` / `sp_after` as numbers (expected Skill Points can be fractional). A team that gains
no Punchline is unchanged. First kit: Sparxie (1501), with Mushy Shroomy's Adventures and Ever-Glorious Magical Girl.
**Trailblazer (Elation), 8010 (local fork, 2026-12-07).** Decoded from her ability config (kit header). Two additive engine
primitives: `Elation.useElationSkillNow(member, { fixedPunchline, source })`, an Elation Skill used at once outside an Aha Instant (its
own 'elationSkill' action, `AhaInstant.kind` 'insert', `elationSkillStarted.insertedBy`; no Instant events, Certified Banger,
consumption or refill), and `Battle.targetAlly(actor, target)` with the event `allyTargeted` (an ability "on one ally", read by
Elation Brimming With Blessings; every registered kit's Skill or Ultimate on one ally emits it since review EMC-R1: hers, Pearl's,
Sparkle's, Sunday's, Bronya's, Dan Heng • Permansor Terrae's and Robin • Summeretto's). Kit option `technique_roll`. Not modelled: Aeon Aha's Plot Armor,
the insert saved for a newly entering wave.
**Luocha, 1203 (local fork, 2026-12-11).** Decoded from his ability config (kit header), E0 to E3; E4 and above refused (E4's Weaken
needs an engine primitive for enemy DMG dealt). No engine change: the automatic Skill and the Zone are inserted abilities on the existing
events (as Fu Xuan's and Phainon's inserts); heals below the maximum level and B2 Sanctified are priced with the kernel's own heal
multiplier. New equipment modules: Quid Pro Quo (21021, its random pick as an equal expected-value split), Perfect Timing (21014) and
Passerby of Wandering Cloud (101). Not modelled: the Ultimate's enemy buff removal, B1's dispel, B3's Crowd Control resistance. Open:
docs/in-game-checks.md "Luocha" (LU-1 to LU-6, QPQ-1, QPQ-2, PT-1); the default Skill target (the lowest HP ratio) is a reading.

## Stages (local fork, 2026-12-04)

Decisions delegated by the user and recorded in `framework/endgame/stage-sim-spec.md` ([D] items there); stage files are generated
from the datamine by `tools/gamedata/stages/build-stages.mjs` into `data/stages/<id>.json` (format: the spec plus
`framework/endgame/data-report.md`). Code: `src/stage/stage.ts` (reader), `src/battle/enemies.ts` (waves, death, Voracity, enemy turns),
`src/battle/battle.ts` (`BattleSetup.stage`, targeting, per-enemy pricing), `src/stage/mechanics.ts` (Aha's Big Help).

- **Scenario:** `enemies: { "stage": "<id>", "targeting": "highest-hp" | "lowest-hp-first" | "lowest-max-hp-first", "big_help": bool }`
  instead of `profile` / `counts` / `weaknesses`. One run per team; its `enemy_count` is the number of enemies the stage's waves list.
  The stage's period applies when `battle.period` is left out (an unregistered period id is a warning, the run has none). `battle.cycles`
  is the simulation cap; the result says the cycle the stage was cleared in. A policy rule may carry `enemy_target` (a strategy, a unit
  id `enemyN` — numbered across the stage in wave order, summons after — or a stage enemy key) to choose the primary for that action.
  The policy quantity `battle.wave` is the wave in progress (from 1; 1 for an enemy profile), so a rule can hold an Ultimate for a
  later wave's opening (local fork 2026-12-07, framework `validation/policy-study-moc1036-n1.md`).
  The member quantity `<key>.acted_this_turn` (yes/no) holds only in the Ultimate window right after that member's own action in
  its own turn (regular or extra): false at battle entry, before its action, on other units' turns, in Aha Instants and on enemy
  turns. A rule `{ "unit": "sw", "use": "ultimate", "when": [{ "what": "sw.acted_this_turn", "is": true }] }` casts "on her turn,
  after her action" as a player does; naming a teammate (`pearl.acted_this_turn`) casts right after that teammate's action. It only
  restricts when a rule may fire: the default play (an Ultimate as soon as it is ready) is unchanged. Local fork 2026-12-09, for
  recorded play orders (framework recording I1: Silver Wolf LV.999's Ultimate after her Skill at 51.0 AV, Pearl's after her Basic ATK).
  The member quantity `<key>.ultimates_this_wave` counts the Ultimates that member used since the current wave began (0 at each
  wave's start), so "one Ultimate in wave 1, the next held for wave 2" can be said even when energy comes early. Local fork
  2026-12-10: in expected value Sparkle never had a second Ultimate ready in wave 1 of the framework's `n1_video` play, so its rule
  (cycle 1, wave 1, in Archer's chain) never had to say "once"; with drawn enemy targets she often does (framework
  `optimizer/setting-choice-design-2026-12.md`).
- **Enemies** have their own profile, weaknesses (toughness and the kernel's weakness flag per enemy), RES per element, effect RES,
  level and ATK. The kernel's enemy count is the number standing in the wave. `Battle.weaknesses` is the stage's common list (every
  enemy weak to it); `Battle.weaknessesOf(enemy)` / `isWeakTo` are per enemy.
- **Death:** HP at 0 or below is resolved after every top-level action and every turn (`Enemies.settle`): the enemy leaves the field
  (suspended on the timeline), damage past 0 inside the action is overkill (wasted, reported). When the wave is empty the next appears
  with full gauges; in a MoC stage (no mode module) every gauge is then reset to full and the cycle in progress starts over, number unchanged (seen in game 2026-12-05, framework ledger row 41; a later-cycle wave change is an IN-GAME CHECK); after the last wave the battle ends. The battle also ends when every character is downed.
  **Fatal damage (2026-12-05, framework ledger row 45):** an enemy brought to 0 HP that will be defeated or change phase leaves the field AT ONCE (limbo: not in `ids`, `has` false) and `settle` resolves it after the action; the action's later single-target hits on it are wasted, a new action (also a nested follow-up) aims at an enemy still standing, and a stage BOUNCE is shared out hit by hit among the enemies still standing (`shareBounces`, mean-field expected value; `Battle.bouncesLeft` reports hits that found no one). An enemy held by its phase change's HP lock stays a bounce target, its hits wasted (`Bounce_SelectTarget`: a random target among those with HP > 0, limbo included; framework review SWK-R3); other parts still skip it. HP within 1e-9 x Max HP of 0 is 0 (`HP_ROUNDING`). A Voracity revive / re-lock or a barrier's HP floor keeps the enemy on the field (the game's HP lock). Evidence: Silver Wolf LV.999's text ("bounce onto random enemies ... When dealing fatal damage to all enemies on the field, this ability ends") and recording 21.56.14.24 4:14-4:23.5. APPROXIMATION: inside one attack the non-bounce parts are read as landing before its bounce. After every `settle` pass a stage emits `fieldSettled` (the enemies standing): the hook for effects that wait until "attackable enemy targets appear" (Silver Wolf LV.999's kill continuation and her held Zone boxes); `Enemies.limbo` / `changesPhase` tell a defeat from a phase change's HP lock inside the action.
- **Targeting:** sticky (chosen when the wave starts or the previous primary dies, kept until it dies). `highest-hp`: rank (boss, elite,
  minion), then current HP, then standing order. A part aimed at a defeated enemy is re-aimed at the primary; debuffs on a defeated
  enemy are dropped; `highestHpAmong` skips defeated enemies. Each logged action records its primary (`actionUsed.target`, result
  `actions[].target`) so a playbook can be read from the log.
- **Enemy turns:** `opening` once, then `pattern`; `extra_actions` follow at once in the same turn; `conditional` of the "fewer than N
  units" kind is evaluated; `target: none` turns deal nothing (a `kind: summon` turn brings `summons`, `summonCount` each, at most 5 on the
  field; summons leave when their summoner is defeated and are not needed to clear the wave: IN-GAME CHECK); `sweep` / `multi` /
  `distribute` run as their `nousr_fallback`.
  **Enemy pressure (2026-12-05, framework ledger 48):** `extraTurns` (after an attack, n more actions at once, each the NEXT of its own
  order; decoded for any monster from its abilities' OneMoreCount by tools/gamedata/stages/extra-actions.mjs), `lockOn` (its next
  attacks, one per turn, SPD up meanwhile; a break or phase change ends it), `shieldToughness` (that attack on a shielded ally costs it
  Toughness instead, floor 1, in expected value over the shielded share), `perTurn` (an extra action every turn). Attacks may carry
  `randomTargets`, `mainMultiplier` (an AoE with a main target by aggro), `maxHpRatio` / `adjacentMaxHpRatio` / `maxHpRatioInState` (DMG
  by the TARGET's Max HP, mitigated like a hit) and `dot` (an ally DoT of ATK x (1 + hpScale x HP%), chance-weighted, not stacking,
  ticking at the ally's turn start; not a hit). Interactions `retaliation` (flat DMG per attack on it or its linked summons) and
  `negative-hp` (allies go below 0 HP, to -100% Max HP; Death Rattle = `FINAL_DMG_MULTIPLY`, a separate multiplier the battle applies
  after the kernel, and Break Efficiency down; down at the start of the third turn below 0); `charge-state.enterAttack`. A MoC wave
  change restarts the cycle as a fresh 150 AV in any cycle.
- **Voracity Corrosion** (decoded from game data by stream A): first killing blow → after the action, Max HP x p2 (p5 for multi-phase
  enemies), full HP; then a hit of d removes d + min(d x p, HP x p / (1 + p)), p = p3 (p4 for the Elation DMG share: kernel hits tagged
  ELATION, `HitResult.elation`), the extra suppressing Max HP; a killing blow below p1 suppression re-locks and heals to the unsuppressed
  Max HP; from p1 it dies. `voracity_pattern` picks which summons carry it. **Aha's Big Help** (corroded stages, on by default): flat ATK,
  DEF, Max HP, SPD, CRIT DMG as team-wide injected kernel buffs plus the party's HP/DEF and the timeline's SPD.
- **Kits that react to kills and waves** (2026-12-04): Phainon E1 (+1.5% countdown ratio per enemy defeated, read at the Ultimate;
  a forced enemy defeated before its Soulscorch turn no longer blocks the Counter), The Herta (1 stack per entering enemy, 25 on a new
  wave's highest rank, transfer on death to the highest rank left, Ultimate Rearrangement by rank), Anaxa (E2 and Technique on each
  wave's enemies), Robin (Technique energy per wave), When She Decided to See (15 energy per wave).
- **Boss phases (2026-12-05), generic and data-driven.** The stage generator decodes every multi-phase monster from its own files
  (`tools/gamedata/stages/phases.mjs`; no per-boss code): Max HP ratio per phase (character config `PhaseList[].PhaseMaxHPRatio`, a
  skill parameter when dynamic), the toughness bar ratio the same way (`PhaseStanceRatio` -> `stance_ratio`, only when given:
  `Enemies.maxToughness` = listed bar x the current phase's ratio, also the bar the kernel prices Break DMG with; the AS Conductor's
  phase 2 is x1.75, local fork 2026-12-07), the trigger (a modifier's `OnLimboWaitHeal` callback running `SetMonsterPhase` = HP reached 0), and
  what the inserted phase-change ability does (`Monster_ChangePhase` template = full HP of the new phase and a full, unbroken bar;
  `SetActionDelay` 0 = acts at once; `DispelStatus` = its debuffs removed; `ForceKill` of its summons; its own skills inserted). Turn
  patterns per phase come from the rotations (hand or AI walk); a phase with no action takes no turns (off the action order). The
  stage file's `phases` → `StageEnemy.phases` (`EnemyPhase`) → `EnemySpec.phases`; `Enemies.settle` runs the change after the action
  that took the HP to 0 (overkill wasted), emits `enemyPhaseChanged` (not a defeat), restarts the pattern, and Voracity Corrosion
  applies in the last phase only (the game's Gluttony modifier gates on `MaxMonsterPhase`). `phaseMaxHps(spec)` gives the per-phase
  Max HP (the AS score). `phaseRefill` stays as the fallback for a stage file without `phases`. Readings are info lines with
  IN-GAME CHECKs; whatever the engine runs differently from the data (another trigger, an undecoded ratio) is a warning.
- **Enemy-side mechanics (2026-12-05), generic primitives as data.** A stage enemy's `interactions` (src/stage/interactions.ts; generated by
  tools/gamedata/stages/interactions.mjs: hand-read structure per monster template, every number a skill parameter of the monster):
  `summon-defeated` (a summon defeated by damage costs its summoner HP or Toughness; `enemyDefeated.forced` marks defeats not by damage),
  `super-armor` (DMG reduction while unbroken as injected `FINAL_DMG`; on break extra delay and self HP loss; `VULNERABILITY` while broken),
  `barrier` (per phase: HP floor until it lands after the crossing action; a shield of Max HP that takes hits first, non-Elation reduced,
  Toughness locked; its end costs HP and delays; an optional timer battle event), `summon-timer` (a battle event that summons). `Enemies`
  runs the barrier and HP loss (`loseHp`, `barrierOf`, `barrierTimerTurn`, `summonFor`); `EnemyMechanics` (src/battle/enemyMechanics.ts)
  the rest, created for any stage that has them. A break by Toughness loss without an attacker gets the base 25% delay, no Break DMG,
  and is a `weaknessBroken` event with the enemy as its own attacker (element 'none'), so a mode's break rules (Steadfast Safeguard) apply.
  Entries the generator marks `modelled: false` are warnings. Sources and checks: framework/endgame/data-report.md "Enemy mechanics".
  **Linked parts and charge states (2026-12-05, framework ledger 47; the Guide of Withering and Decay):** `linked-summons` (summons on the
  field from the enemy's appearance, before / after it in the line; with `sharedHp` a hit on one is priced against the summon and takes
  the summoner's HP: `Enemies.hpHolder`, the summon never leaves by damage), `part-broken` (on a summon: its break costs its summoner
  Toughness through Toughness Protection and a share of Max HP, after the action, not while the summoner is broken; `stateHeal`: while the
  summoner is in its charge state it first heals every ally a share of Max HP, more below 0 HP), `weakness-from-summons`
  (the enemy's own Weakness replaced; a broken summon lends its listed Weakness to it and its other summons until the break ends:
  `Battle.weaknessesOf` asks `EnemyMechanics.weaknessesOf`), `super-armor.followsSummoner` (reduction / broken state / DMG taken follow
  the summoner's break), `charge-state` (a protection state gated by a gauge that allies' HP loss fills (`hpLost`); full: after the action
  a counter of Max HP lowered by DMG on it and its linked summons; at 0 or on a break in the state: Weakness Broken and an HP loss after the
  action; the gauge restarts when the break ends, the protections only at a phase change; `counterHeal`: each attack heals every ally that
  share of Max HP x the share of the counter it took, at the attack's end; bus event `enemyChargeState`). "After the
  action" = `Enemies.onSettle` hooks (start of every `settle`). The line order is `order` (a summon placed before / after its summoner sits
  between it and its neighbour); a stage enemy key in `enemy_target` may name a summon.
  **Summoned squads with a protective state (2026-12-05, framework ledger 49; The Long-Suffering Conductor's Daybreak Squadron):**
  `phase-summons` (at its appearance and at each phase change it summons the phase's list in order, each first turn after `delay` x a full
  gauge: `Enemies.summonOne`; `replace` sends the earlier ones away (forced), `enterState` puts the new ones in their tally state),
  `tally-state` (the game's attack-count shield: no DMG of its `immune` Types (`Battle.priceWorld` zeroes those hits:
  `EnemyMechanics.immuneTo`), DMG taken x (1 - `dmgReduction`), Toughness Protection; each `Battle.attack` that hits it adds `perAttack`
  (`perElationAttack` with an Elation DMG hit: `damageDealt.elation`) at the chance it hit; full: after the attack, HP loss, a debuff
  (DMG taken, RES down for its immune Types, until its Nth turn starts), its gauge set, and its turns from `exitRotation` then
  `statePattern` (`Enemies.setRotation`); its `enteredBy` attack (bus event `enemyAction`, every enemy action) puts it, or with scope
  'all' every squad member out of the state, back in), `immunity-from-summons` (the summoner is immune to the Types of its summons in the
  state, with Toughness Protection while any is). Boss traits gated by difficulty (`HardLevel`) are read generically by
  tools/gamedata/stages/traits.mjs (its `TRAITS` table says what each decoded marker changes); a stage enemy's `traits` list becomes
  info lines (or warnings for parts not modelled).
- **Datamine audit fixes (2026-12-05, framework ledger 51-55, framework/endgame/datamine-audit-2026-12.md).**
  *Files:* `tools/gamedata/stages/needs.mjs` derives every file the stages of `stages/stage-list.mjs` need (each enemy's character
  config, AI file, and the ability files of the ability stems its config names, from the datamine's directory listing
  `.gamedata-stages/LISTING.json`); `fetch.mjs --stages` / `--needs` fetch them and `build-stages.mjs` fails on a missing one
  (`readConfig` throws). *Stats:* MonsterConfig flat `StanceModifyValue` / `SpeedModifyValue` added to the template base before the
  stage scaling (`enemyStats`). *Primitives:* `skill-summons` (interaction: each use of `skill` summons the listed summons in order,
  first turn after `delay` gauges, `replace` sends the earlier ones away; decoded for any monster by `stages/summons.mjs` from the
  skill's SummonMonster tasks); **kill Energy** (`BattleSetup.stage.killEnergy`, stage field `kill_energy` from
  `stages/kill-energy.mjs`: 10 x (1 + ERR), Pure Fiction 5, to the character whose hit took the enemy to 0 HP, `enemyDefeated.killer`;
  memosprite hits and forced defeats give none; superseded 2026-12-08 for memosprites, see "Memosprite kill energy" below: a memosprite's
  kill gives its owner the same); **enemy timing** (`EnemySpec.initialDelay` from MonsterTemplateConfig
  InitialDelayRatio, absent = 0: first turn after that many gauges at a spawn and after a MoC wave reset; `EnemyAttack.delayRatio` from
  MonsterSkillConfig DelayRatio: the turn's natural action sets the next turn that many gauges later; `Enemies.reinforce(spec, gauge)`:
  PF respawns after `pf.battle_event.respawn_delay_ratio`, 0.3). IN-GAME CHECKs: framework assumptions SG1, KE1, ID1, ID2, PR1, SS1.
- **Apocalyptic Shadow boss traits and helpers (2026-12-06, framework ledger 56; datamine audit A1 / B2 / B3 / B6).** All as data on
  generic primitives (src/stage/interactions.ts, run by src/battle/enemyMechanics.ts): `timed-vulnerability` (SoftFrenzy, "Nightmare of
  Battlegrounds": every enemy +x% DMG taken per layer, layers by action value since the holder's phase start, reset at its phase change),
  `weakness-count-dmg` (Tenacious Resolve: DMG reduction base - per x the Weakness Types it has now, from `Battle.weaknessesOf`;
  since 2026-12-11 applied Weaknesses count too, "Applied Weaknesses"),
  `enemy-count-aura` (Stellar Aegis: per other enemy, every enemy's DMG taken down and DMG dealt up), `layered-reduction` (Steam Wash:
  layers of DMG reduction only an ally helper removes), `ally-helper` (the Alloy Pommy: an ALLY battle event the holder brings; Charge from
  Punchline gains and from allies' kills of the holder's summons; an Enhanced attack at the threshold as an extra turn: True DMG by the
  target's Max HP, Toughness through Weakness Protected, a layer off), `skill-state` (stances by attack: DMG taken / dealt, SPD),
  `count-protection` (Toughness Protection while N enemies stand), `marked-summons` (Soulfreed: an ally kill of a marked summon gives the
  team DMG%), `death-blast` (a summon's death hits its own side), `leaves-on-turn`, `clear-summons`. Enemy DMG dealt is a probe
  (`Enemies.setOutgoingProbe`). DMG reductions of these primitives are separate multipliers (`FINAL_DMG_MULTIPLY`), as the game's
  AllDamageReduce stacks multiply. Hits no kit prices (the helper's, a death blast) are priced in `EnemyMechanics.plainHit`
  (DEF x0.5 at equal levels, RES, x0.9 unbroken, the mode's and these mechanics' enemy-side rules; no CRIT). Enemy attacks: `punchline`
  (the team gains Punchline: decoded for any monster by tools/gamedata/stages/punchline.mjs from the skill's own ability; guarded tasks
  and variant abilities are left out) and `chain` (stage pattern id "a+b+c": one turn of several actions, the game's OneMore chains;
  the turn's delay is the last action's DelayRatio). Boss traits: tools/gamedata/stages/traits.mjs `TRAITS[marker].interactions` are
  added to the monster holding the active marker, values resolved from the AddModifier's DynamicValues through the character config's
  DynamicValues (`addModifierParam`, `stackPropertyParam`, `modifierField`; interactions.mjs). IN-GAME CHECKs: docs/in-game-checks.md
  "Apocalyptic Shadow boss traits", framework assumptions AS8-AS11.
- **Enemy death passives (2026-12-06, framework ledger 67).** "When receiving a killing blow, ..." decoded for ANY monster by
  `tools/gamedata/stages/death-rattle.mjs` from its own files: the modifier its ability adds to itself with an `OnDeathrattle` callback,
  the ability that callback inserts (and what that runs by `TriggerAbility`). `death-blast` (now generic; the Speartip's hand-read entry
  keeps its marked variant): `DamageByAttackProperty` on `AllTeammate` with `ByMaxHP` = its own Max HP x a skill parameter of `DamageType`,
  `StanceValue` Toughness, and `MCommon_DefenceRatioDown` -> `def_down` (chance x (1 + its effect hit rate) x (1 - target Effect RES),
  priced as DEF_PEN x chance on the target, one per blasting enemy). `death-punchline`: the Punchline-gain task, behind a ladder of
  `ByCompareDynamicValue <key> Less <param>` whose key is checked to be (DMG summed from SetDynamicValueByDamageDataProperty) / its MaxHP
  (both read after its death: **Max HP at death** (DP1, 2026-12-08) = `Enemies.maxHpAtDeath` = Max HP x `EnemyProfile.deathHpRatio`; the
  game drops a dying unit's modifiers without `KeepOnDeathrattle`, so Pure Fiction's wave HP (`wave_ability.hp_kept_at_death: false`,
  decoded by build-stages.mjs `waveHpKeptAtDeath`) is gone: PF sets the ratio to 1 / (1 + p2); recording: 10,636 = 50% of the Sting's base HP)
  -> tiers by the killing action's DMG / Max HP, each with the killer buff its rank marker guards (`StackProperty` Elation -> injected
  ELATION, `LifeTime` turns). An insert behind a condition, an attack on the player's team or any other task is a `modelled: false` note.
  Engine: any defeat that is not forced runs them, whoever dealt it (a kill by a blast chains through the normal kill path in the same
  `settle`: PF 3% Boss HP, points, Grit, Concordant Truce Punchline; no kill Energy without a killer). Blast hits are `plainHit` (which now
  reads DEF_PEN: DEF factor 1 / (2 - reduction)); their Toughness goes only through a Weakness to the blast's Type (the Speartip test's
  knight is now Physical-weak). The killing action's DMG includes the hits booked in reaction to it (`Battle.creditedActionSerial`, K35)
  and a blast's own DMG when a blast kills. IN-GAME CHECKs: docs/in-game-checks.md "Enemy death passives" (DP1-DP6).
- **Extra actions every turn, summon timers, Moon Rage (2026-12-07, framework ledger 74).** *OneMorePerTurn holders:* stage field
  `one_more_per_turn` `{ extra, from_phase?, ends_turn?, stops?, restarts? }` (decoded for any monster by
  `tools/gamedata/stages/extra-actions.mjs`; the per-turn default is its one constant `HOLDER_EXTRA_ACTIONS_PER_TURN`) ->
  `EnemySpec.oneMorePerTurn`: every turn of a holder has `extra` more actions, each the next of its order; a skill's `extra_turns` n is SET
  over it (the Judge's Glower: 3 actions as a turn's first action; a holder's skill that branches on "holds OneMore" is
  `{ first, other, holds_after? }`, Glower 2 / 1, review EA-2); an `ends_turn` attack ends the turn's extra actions, a `stops` attack those of later turns too,
  until a `restarts` attack (from its next turn). `Enemies.grantOneMorePerTurn` lets a mechanic give it (wolftroopers in Moon Rage). A hand
  rotation that writes its turns (`per_turn`, OneMore chains) gets no `one_more_per_turn`. *Summon timers:* `summon-timer` gains `phases`
  (per phase of its owner, slots of ONE summon of `keys` at `odds`, first turn after `delay`; the engine picks the kind behind its odds share
  most, so 50/50 alternates), `field_below`, `acts_at_once`; decoded for any monster by `tools/gamedata/stages/summon-events.mjs`
  (CreateBattleEvent -> its OnPhase1 insert -> SummonMonster / RandomConfig per phase). *Moon Rage:* interaction `rage-state` (see
  src/stage/interactions.ts; hand-read structure, every number a skill parameter): the Nth enemy attack starts it after the action
  (acts at once, SPD up by phase, its rage loop by phase (local fork 2026-12-13, framework job recheck-fixes, MR3: the loop is the AI
  walked from the AIFlag the phase's rage status sets for this monster, its CustomValueTags evaluated; MoC Hoolay's phase 1 restarts his
  own loop, phase 2 starts at Barrenness), its summons' extra action, a countdown battle event ends it, and its summon timer's next turn is SET to 0.1 AV after the countdown's first turn: decoded
  2026-12-09 from the countdown's OnAdd, `SetActionDelay` Value = its own `ActionDelay` + 0.1, framework ledger 128; before it was read as a
  0.1-gauge delay, so a second wolftrooper came ~10 AV into the rage, which the user's recording 2026.12.08 20.04 does not show),
  an Irate counter (enemy attacks up, ally actions down) that launches its attack at the max and costs it Toughness at 0. Enemy attacks may
  carry `ally_delay` (each ally hit is delayed that share of a gauge). Tests: `src/battle/enemyPressure.test.ts`, `rageState.test.ts`,
  `enemyMechanics.test.ts`; IN-GAME CHECKs: docs/in-game-checks.md "Extra actions, summon timers and Moon Rage".
- **Enemy gaps from recordings (2026-12-07, framework ledger 76 / 77).** *Branch steps:* a pattern id "first?a:b" / "field<N?a:b"
  (`EnemyAttack.branch`, src/stage/stage.ts) is an AI decision evaluated per action: "first" = the first action of a turn that started
  holding OneMorePerTurn (the game's `OneMore`), "field<N" = fewer than N enemies stand; a `!` after a branch keeps the step (the AI sets
  the same flag). `walkFlagAi(..., { branchSteps })` emits them; hand rotations marked `walk_check` (the Judge, the Winged Serpent) must
  equal their walk. *`stack-counter`* (the Serpent's Whirl / Torque Counter): its charge gives stacks; the first attack of each ally that
  hits it in a turn makes it counter at once (`Enemies.useAttack`); at 0 stacks or a break the charge ends, its release step is skipped
  (`Enemies.skipStep`) and OneMorePerTurn returns (`Enemies.restartOneMore`). *Tally state and OneMorePerTurn:* entering the state
  applies its `enteredBy` skill's `stops`, leaving it its `exitedBy` skill's `restarts` (`Enemies.applySkillOneMore`: the abilities the game
  inserts at a summon / a teammate's skill / the full tally). *Summon turns* get their summons' own first-turn delays (summons.mjs).
  *`dmg-taken-reduction`* (damage-reduce.mjs, any monster): a standing reduction on the AttackTypes listed, a separate multiplier gated by
  the hit's kernel kind (`InjectedBuff.exceptAbilityKinds` / `exceptElation`, applied in `Battle.priceWorld`). *Out-of-turn actions:*
  `Enemies.addActionBlock` / `canActOutOfTurn` (Anaxa's Sublimation with Control RES 0 blocks counters and inserted skills). Not modelled:
  Strong Reverberation (ally crowd control); Imprisonment only as a Monte Carlo draw ("Ally Imprisonment"). Tests: `src/battle/enemyGaps.test.ts`, `tallyState.test.ts`; IN-GAME CHECKs:
  docs/in-game-checks.md "Enemy gaps from the J3 / K3 / J1 recordings".
- **Shared states (local fork 2026-12-08, framework ledger 122).** A stage enemy's `shared_state` {key: {name, entered_by, ends_on_break,
  assist?}} (`EnemySpec.sharedStates`, src/battle/enemies.ts `SharedState`) is a state its kind shares: using `entered_by` puts every enemy
  of the same stage key on the field that lacks it and is neither Weakness Broken nor Frozen into it; only a break ends it (`ends_on_break`).
  A branch step "holds=<key>?a:b" (`branch.when` 'holds-state') reads it. `assist` {attack, multiplier, max, energy_ratio}: that attack
  deals `multiplier` x ATK more to its target per OTHER holder that can act (not broken, not Frozen), at most `max`, each such hit giving
  the ally `energy_ratio` x the attack's Energy. First user: the Pheasants' Hemotort Resonance / Graze (Monster_W4_Turkey_00_AI and
  _Ability: Resonance once, Graze every turn after, joined by the other Pheasants at 120% each). Tests `src/battle/enemyPressure.test.ts`
  "a shared state", `src/stage/stage.test.ts`; IN-GAME CHECK PS1 (docs/in-game-checks.md).
- **Recovery hold (2026-12-06, Ruan Mei's Thanatoplum Rebloom).** `Enemies.addRecoveryHold(rule)`: asked when a Weakness Broken enemy's
  turn comes and it would recover (not at a frozen turn, not at `resetToughness`); a rule that returns a delay keeps it broken, its turn
  passes without an action (`enemyTurnSkipped`, reason `break-extended`; durations on it tick, as at a frozen turn: IN-GAME CHECK) and its
  next turn comes after that share of a gauge counted from 0. The rule does the rest of the effect (Break DMG); an enemy that Break DMG
  defeats gets no hold, and an enemy taken to 0 HP at its own turn start leaves (or revives) before its turn (`Battle.takeTurn`). Tests:
  `src/battle/recoveryHold.test.ts`. Kits Ruan Mei (1303) and Bronya (1101) and their equipment: docs/in-game-checks.md.
- **Memosprite attacks priced on an owner's ability (2026-12-07, Trailblazer (Remembrance)).** `AttackSpec.dealtBy`: the memosprite that
  deals an attack the kernel prices as an ability of the owner that is not a `MEMO_` one (her Ultimate is Mem's `ULT` hit; Mem's half of
  her Enhanced Basic ATK is her `BASIC` hit 1). The owner stays the attacker and is credited; a kill by it is a memosprite's kill (no
  kill energy; superseded 2026-12-08: its owner gets it, next item), and `attackResolved` carries it, so "the memosprite attacks"
  effects see it (Hero of Triumphant Song). No number changes. Tests: `src/battle/killEnergy.test.ts`. Kit, light cone (Fly Into a
  Pink Tomorrow) and set (Hero of Triumphant Song): docs/in-game-checks.md "Trailblazer (Remembrance)".
- **Memosprite kill energy (2026-12-08, user decision to fix; framework assumption KE2, superseding KE1's memosprite part).** A kill by a memosprite (a `MEMO_` ability or
  an attack with `dealtBy`) gives the stage's kill energy (10 x (1 + ERR), Pure Fiction 5) to its owner, as the owner's own kill does,
  once per enemy defeated: owner and memosprite killing in one action each count (no once-per-action limit). Data: every memosprite
  config (Config/ConfigCharacter/Servant/Servant_*_Config.json `AbilityList`: Aglaea's, Castorice's, Cyrene's, Evernight's, Hyacine's,
  Mem's, Robin's) runs `Avatar_Common_PassiveSkill`, which adds `Local_SPAdd` to the memosprite; its `OnTriggerDeath` runs `ModifySPNew`
  on `ModifierOwnerEntity` (the memosprite) per death. `Servant_Common_PassiveSkill` only removes the memosprite with its owner. Pure
  Fiction's `Local_SPAdd_Modify` re-adds its 5 to `AllLightTeam` at `OnListenCharacterCreate` (a summoned memosprite). READING: the
  memosprite's energy is its owner's (the configs sync every property but SPD / HP to it, `SyncPropertyExceptList`; team-wide energy
  goes to `AllTeammateOnlyAddSPOnceForServant` = `AllTeammate - AllTeammate.GetServant`, Config/GlobalConfig/TargetAliasConfig.json, so
  that a pair is not given it twice; the kits already credit memosprite Skill energy to the owner). The earlier reading ("memosprites
  have no `Local_SPAdd`") missed the servant configs. "The wearer's kill" effects (Genius' Repose, The Seriousness of Breakfast) still
  skip a memosprite's kill (`killer.memosprite`). Tests: `src/battle/killEnergy.test.ts`. IN-GAME CHECK: docs/in-game-checks.md
  "Datamine audit fixes" 4.
- **Techniques at later waves (2026-12-07).** `Battle.techniqueAffectsWave(wave)`: whether a Technique effect the config gates on
  `ByIsMazeSkillAffectCurrentWave` (an `OnEnterBattle` callback, run at every wave entry) reaches that wave: wave 1 always; a Memory of
  Chaos stage's later waves yes (two showcase recordings, Trailblazer (Remembrance)'s 50% delay at wave 2); a Pure Fiction / Apocalyptic
  Shadow stage's later waves no (IN-GAME CHECK). Kits ask it for effects without a `ByCompareWaveCount` check; 54 avatar configs use the
  predicate, most with a wave-1 check as well, so the other kits stay as they are until each is decoded.
  **No wave predicate (local fork, 2026-12-09; framework ledger row "sw-technique"):** an `OnEnterBattle` callback with neither predicate,
  on a modifier that nothing removes, runs at every wave entry in every mode, so the kit listens to `waveStarted` itself and does not
  ask `techniqueAffectsWave`: Robin's 5 energy, Silver Wolf LV.999's Funky Munch Bean box (seen at Pure Fiction waves 2 and 3, recording
  I1). A scan of every avatar config at the pinned datamine (technique modifiers with an `OnEnterBattle` callback: 12 with only
  `ByIsMazeSkillAffectCurrentWave`, 40 with it and `ByCompareWaveCount`, 42 with only `ByCompareWaveCount`, 19 with neither) finds
  among the 19 no other registered kit with a persistent one: the rest remove themselves (`RemoveSelfModifier`: Aventurine 1304,
  Constance 1321, Trailblazer (Elation) 8009 / 8010; 1510 `HimekoNova` with `RemoveModifier` in the callback), are removed by the Technique Skill they insert (Yao Guang, Dan Heng • Permansor Terrae, Ruan Mei,
  Cerydra), or have no kit (1310 `Sam`'s weakness implant; The Herta's Simulated Universe variant).
- **War Armor (local fork 2026-12-13; "Polis Protector": the Furiae Philosopher / Warrior / Praetor, the Savage God).** `war-armor`
  (interaction, decoded for any monster by `tools/gamedata/stages/war-armor.mjs` from a passive that adds
  `MMonster_Heaven_StoneShieldController`, values by the controller's DynamicValue hashes): `layers` full at its appearance; a flat
  `dmgReduction` (injected `FINAL_DMG_MULTIPLY`) while any layer is left; each ally game attack that hit it (a non-DoT kernel-priced
  `Battle.attack` at chance >= 0.5, counted once per game attack at the same flush points as `tally-state`, credited to the first ally
  that hit it) takes a layer after the attack; the last one gives that ally `energyRatio` x its Max Energy (ERR-scaled unless
  `energyScaled` is false: `AddMaxSPRatio` vs `FixedAddMaxSPRatio`), delays it by `destroyDelay` gauges and deals it `destroyDamage` x
  its Max HP of `element` (`plainHit`, no killer); an attack that also took it to 0 HP (in limbo) still takes the layer and, at the
  last one, gives the Energy, with no delay or self-hit (the controller is `KeepOnDeathrattle`; WA-D); with no layer left each attack deals it `afterDamage` x Max HP; at the end of its own
  turn, if it acted and is not broken, Frozen or blocked (`refillUnless`), the layers are full again. Concordant Truce takes no layer
  (no `damageDealt`). The Savage God's EnhanceShield variants are a note. Tests: `src/battle/warArmor.test.ts`; IN-GAME CHECKs:
  docs/in-game-checks.md "War Armor".
- **Defeat-count DMG taken (local fork 2026-12-13; the Illwish Archlotus' "Laughter's End").** `kill-count-vulnerability`
  (interaction, decoded for any monster by `tools/gamedata/stages/kill-count.mjs`: a passive whose OnListenCharacterDie counter on its
  own team inserts an ability adding a stacking DMG-taken modifier to AllDarkTeam): while the holder stands it counts every defeat on
  its side (`enemyDefeated`; defeats settle together, so a holder at 0 HP counts none); at `count` the insert runs after the action
  (`afterAction`, after the tally flush): every enemy on the field gains a layer (at most `maxLayers`, injected VULNERABILITY
  `perLayer` x layers) for `turns` of its own turns, renewed by a new layer; `repeats` sets the count back to 0 (defeats past it in
  that action are lost). The insert's removal of another modifier ("Wicked Grin") is a note. Tests: `src/battle/killCount.test.ts`;
  IN-GAME CHECKs LE1-LE4: docs/in-game-checks.md "PF 2028 Node 3 passives".
- **First-hit charm (local fork 2026-12-13; the Autonomous Wand's "Magic of Smiles" / "Happiness Charm").** `first-hit-charm`
  (interaction, decoded for any monster by `tools/gamedata/stages/first-hit-charm.mjs`: a passive modifier whose OnAfterBeingAttacked,
  guarded by a 0/1 flag and behaviour flags, gives Punchline and inserts an ability with one RandomUnique RandomConfig): the end of the
  first ally attack that hits it (the War Armor hit, same flush points) while it is not Weakness Broken, Frozen or blocked gives
  `punchline` and queues the insert; at the action's settle the insert aborts if it is no longer free (with `retriesOnAbort` the next
  hit sets it off again) or runs one effect: `atk-up` (its outgoing DMG x (1 + value)), `advance-enemies` (every enemy, itself too),
  `stun-teammates` (the others delayed and their next turn skipped, `Enemies.skipNextTurn` 'charm-stun' plus an action block until it
  ends). Expected value: every effect at its chance, a skipped turn as one more full gauge of delay; the Monte Carlo option draws one
  (`MONTE_CARLO_DRAWS`). Tests: `src/battle/firstHitCharm.test.ts`; IN-GAME CHECKs WC1-WC4: docs/in-game-checks.md "PF 2028 Node 3
  passives".
- **Killer buff (local fork 2026-12-13; the Furiae Philosopher's "Living Eternal Flame").** `killer-buff` (interaction, decoded for
  any monster by `tools/gamedata/stages/killer-buff.mjs`: a passive modifier whose OnBeforeDying, killer on TeamLight, adds a Stacking
  Replace buff to the killer with SpeedAddedRatio / AllDamageTypeAddedRatio): at a defeat with an ally killer (`enemyDefeated.killer`,
  a memosprite's kill to its owner) the killer gets one timeline modifier (SPD +`spdPct`, its DMG +`dmg` injected as DMG_PERCENT
  through `attackerInjectedBuffs`) for `turns` of its own turns, keyed by the game modifier (`modifier`) so a new kill replaces it.
  Tests: `src/battle/killerBuff.test.ts`; IN-GAME CHECKs LF1-LF3: docs/in-game-checks.md "PF 2028 Node 2 passives".
- **Passives the generator decodes nothing for are reported (local fork 2026-12-13).** `build-stages.mjs` `undecodedPassives`: a
  named passive with game text whose skill key nothing else in its enemy entry names (`<key>[`, `_<key>`, `<key>:`, `<key> `) gets
  the mechanic tag `passive-not-decoded:<name> (<key>)`; the loader turns it into a "mechanics not modelled" warning for the enemies
  the stage fields. Before, such a passive (Living Eternal Flame) was silent. A passive a kit or mode rule covers without the stage
  file naming it is reported too (the tag says only that the stage file does not model it).
- **Recorded CRIT DMG buffs (2026-12-07).** `ModifierSpec.critDmgBase`: the CRIT DMG a modifier adds to its target's game property
  `CriticalDamageBase`, summed by `ModifierStore.critDmgBase` at each modifier's presence probability. It prices nothing (the kernel gets
  CRIT DMG from the conditionals); it lets an effect that reads a unit's live `CriticalDamageBase` see buffs without knowing who gave them
  (Mem's team CRIT DMG reads Mem's; Hero of Triumphant Song records its +30%). Tests: `src/engine/modifiers.test.ts`.
- **Behaviour flags on modifiers (local fork, 2026-12-10).** `ModifierSpec.flags`: the game's `BehaviorFlagList` entries an effect
  reads (`STAT_DefenceDown`, `STAT_DOT` so far), copied from the modifier's own config; `Battle.countPresent(unit, matches)` sums the
  matching modifiers at their presence probabilities. Readers: Before the Tutorial Mission Starts (22000, energy when the target has
  a `STAT_DefenceDown` modifier) and Prisoner in Deep Confinement (116, `STAT_DOT` count). Tagged so far: Silver Wolf's DEF Bug and
  Ultimate DEF reduction, Anaxa's E1 DEF reduction, Pela's Exposed and Technique DEF reduction, Resolution Shines As Pearls of Sweat's
  Ensnare (STAT_DefenceDown); Trend of the Universal Market's Burn, Jiaoqiu's Ashen Roast (STAT_DOT). An untagged modifier counts as having no
  flag, so a DEF reduction or DoT from a kit not yet tagged is missed (an under-count, never an over-count); tag it from its config
  when a reader meets it. Tests: the two modules' tests.
- **Not modelled (each a run warning, `stage-not-modelled`):** enemy mechanics other than the above (counters other than `retaliation` / `stack-counter`, crowd control on allies, damage reduction while
  unbroken outside the primitives above, HP-conversion "Corrosion", marks, heals by enemies, the Guide's Fragrance-of-Death variants;
  Max-HP DMG, ally DoTs, negative HP and retaliation are modelled since ledger 48), the next MoC's period (no module). Every kit not listed above that reads
  enemies was checked to keep working with dying, mixed enemies (they read `battle.enemies.ids`, which is the live field, and
  `battle.primary`).
- **Game modes (2026-12-05, `src/modes`).** A stage file's `mode` picks a mode module (`MODES`): `pf` (Pure Fiction) and `as`
  (Apocalyptic Shadow); MoC has none. `prepare` builds the waves (PF: each wave's first field from its spawn queue, scaled by the wave
  ability; AS: the Boss with `EnemySpec.phaseRefill`), `create` attaches the rules to the battle (`StageBattleSetup.mode`): a
  `WaveController` called from `Enemies.settle` (PF respawns via `Enemies.reinforce`, the wave-clear sweep via `forceDefeat`), kernel
  buffs per (attacker, enemy) through `StageModeInstance.injectedBuffs` (Surging Grit +50% DMG taken; AS +25% Skill / +15% Elation
  DMG taken, Steadfast Safeguard), battle-event timers (Surging Grit's 100 AV, the AS 2,000 AV timer), and `stop`. The result's
  `stage.score` (schema `score`: points, max, parts, stars at the node's share of the targets) is the node's score; the CLI prints a
  Score table. Rules and their sources (decoded ability configs, game text, one community number) are in each module's header; the
  readings are in docs/in-game-checks.md. The mode's period ids (`MODE_PERIODS`) are not "a period with no module". Elation's
  `stageElationSkill` marks a stage Elation Skill (Concordant Truce) so a characterless Aha Instant is not "Let There Be Laughter".
  It takes its turn in every Aha Instant by its Participant ID (local fork, 2026-12-08, framework ledger 117): `StageElationSkill.priority`,
  for Concordant Truce 149 (ExcelOutput/ElationSkill.json 3050501, the Elation Skill of battle event 30505 that the PF base ability
  creates), so after Sparxie (144) and before Silver Wolf LV.999 (999), as recording I1 shows; priced with the Punchline taken into
  account then, and its kills settled before the next Elation Skill. Before, its hits landed at the Instant's start.
  `toughness: null` in a stage file (no bar) loads as `UNBREAKABLE_TOUGHNESS`.
- **Toughness layers (2026-12-07; J3 recording, framework ledger 76).** `toughness_layers` in a stage enemy (written by the generator when
  MonsterTemplateConfig `StanceCount` > 1, with the table in its `notes`; the loader takes a whole number, 1 or more) = that many bars of
  `toughness` each (`EnemySpec.toughnessLayers`; the game's bar shows "xN"). In the current stage files only the Judge of Oblivion has
  any (4; J3: x4 -> x3 -> x2 -> x1 -> Weakness Break in both phases, x4 again after recovery). `Enemies.reduceToughness`: emptying a
  layer before the last brings in the next one, which takes the excess (carry-over, `TOUGHNESS_LAYER_CARRY_OVER = true`, settled by
  frame measurement, framework ledger 89, TL1; one big reduction can empty several layers) and emits
  `toughnessLayerDepleted` - no break, delay, break effect or `weaknessBroken`; `Battle.attack` then deals the attacker's Break DMG
  (`layerBreak`: the kernel's BREAK against the unbroken enemy; data: the attacker's `TriggerStanceCountDown_Test` (Avatar_Common_PassiveSkill) ->
  GlobalTaskListTemplate `StanceCountDown_<element>`, ByBreakDamage with the Weakness Break's element multipliers and MaxStance;
  J3: The Herta's first layer "Break 4449" in game, 4,449 in the sim).
  Only the last layer emptied is the Weakness Break. Recovery, `resetToughness`, a phase change (Monster_ChangePhase: ResetStance +
  SetStanceCount) and a respawn refill every layer; `breakNow` empties them all. **The enemy's own reductions** (`reduceToughness`
  `by`: the Judge's 180 per Pheasant, Monster_W4_Serpent_01_SummonDeathrattle; its Teethgrind / Saw on a Shield, `shieldToughness`,
  `_Passive_StanceDamage`; both `DamageStance` with `TriggerCountDown` and the Judge as attacker) cross layers the same way, and each
  emptied layer deals ITS OWN Break DMG: the countdown event goes to the attacker, here the enemy (`TriggerStanceCountDown_Monster`
  of Monster_Common_PassiveSkill_StanceBreak_Action -> `StanceCountDown_<StanceType>`); `own_break` in the stage file (generator:
  StanceType, the template's element factor, AvatarBreakDamage at its level), priced by `EnemyMechanics.ownLayerBreak` as a plain hit
  without the allies' Vulnerability / DEF reduction (TL2 / TL4; 2,951 for the Judge, the game showed 3,305-3,836 with the team's
  debuffs). `floor` ("will not reduce Toughness below 1", the shield hits) holds on the LAST layer only: never a Weakness Break (TL3).
  Both measured in the J3 and Phainon recordings (framework ledger 89). Kits read `toughness` (current layer), `toughnessLayersLeft`
  (0 while broken) and `toughnessLayers`; the kernel's `maxToughness` stays one layer's bar.
- **Stage buffs (2026-12-05, docs/stage-buffs.md).** The player-chosen Cacophony (PF) / Finality's Axiom (AS) is the scenario's
  `enemies.stage_buff` (MazeBuff id or name, one of the node's options in the stage file). It is DATA, not per-option code:
  `data/stage-buffs/options.json` (generated: every option's params, text and bound stage ability) and `data/stage-buffs/effects.json`
  (hand-decoded, keyed by the bound ability, `"$n"` = parameter #n) built from the generic primitives of `src/modes/stageEffects.ts`
  (`buff` with a scope / condition / team-composition value, `timed-buff`, `punchline`, `grit`, `aha-spd`, `enemy-res`, `unmodelled`).
  The mode module only hands the primitives its states (`ModeHooks`: Surging Grit, Grit). Engine additions for it: injectable
  `ELATION`, `MERRYMAKING`, `BREAK_EFFICIENCY` (`InjectedStat`), and the bus event `actionStarted` (before an action's body, for
  "before the skill is used" effects). Scores are paced at Starward's targets (3 nodes; `STARWARD` in src/modes/mode.ts, with the
  Prismatic Star target as `score.prismatic`), the same per-node share as the regular 2-node targets.

## Death risk (local fork, 2026-12-06; framework ledger 68)

The engine stays expected value (decision 4): a random-target enemy hit is spread over the team by aggro, so a low-HP ally is never
downed by one unlucky full hit and "downed: none" is optimistic for the "no downed characters" objective. `nousr run --death-risk <n>`
(`--seed`, `--bounce aggro|uniform`) adds a first-order Monte Carlo layer on top, `src/battle/deathRisk.ts`, without changing any battle
number: `DeathRiskRecorder` keeps the run's enemy attacks (bus event `enemyAttackPlanned` from `Enemies.act`: shape, aggro, forced
target, redirects and one hit's damage per ally after DEF / reductions / enemy DMG dealt; `enemyAttackDone` closes it), heals (amount
asked for), shields (`shieldChanged`, every `setShield`), HP lost outside attacks and memosprites joining; `simulateDeathRisk` replays
them n times drawing real targets (single / blast main by aggro, blast neighbours by the line as it stands, sweep = the `count` allies
from its end, `EnemyAttack.sweep` from the stage text, bounce per hit, AoE / N random targets / main target), with downed allies leaving
later draws. Result: `runs[].death_risk` (P(no character downed) with a 95% Wilson interval, per member P(downed) and mean lowest HP,
which attack downs whom, every attack's one-hit damage) and a "Death risk" block in the tables. Approximations (in the result): the
timeline and actions are the expected-value run's (a downed ally still acts; no energy from hits, HP-dependent effects or heal targets
re-simulated); DoTs at their expected amount; backups (Netherwing) and knockdown guards (Fu Xuan E2) not replayed (noted when used).
Checked against an exact enumeration of the same replay (MoC 1036 node 1, Archer team: 90.51% exact, 90.50% at 200,000 trials).
IN-GAME CHECKs: docs/in-game-checks.md "Death risk".

## Herta (1013) and the HP-threshold hook (local fork, 2026-12-06)

- **`enemyHpChanged`** (`src/engine/events.ts`, emitted by `Battle.recordDamage`): one event per enemy per `Battle.attack` call (and for
  Break DMG and `dealFlatDamage`) with the enemy's HP before and after and its Max HP, only for an enemy whose profile has HP. `hpFellTo(change,
  ratio)` says whether the damage took it from above `ratio` to `ratio` or lower. Generic: any "an ally's attack takes an enemy to X% HP or
  lower" effect uses it. Not emitted for HP a mode or a mechanic removes without an ally's damage.
- **Herta's kit** (`src/kits/herta.ts`) counts falls to 50% and follows the next ally attack with one Follow-Up of one AoE hit per trigger
  (her ability config, decoded in the kit header). Light cone modules The Birth of the Self, Geniuses' Repose, The Seriousness of Breakfast;
  ornament set Sigonia, the Unclaimed Desolation.
- **The Ashblazing Grand Duke (4 pieces) has one source of stacks** (2026-12-06, after the independent review, framework
  review-herta-1013.md item 1): about 55 characters' Fribbels finalizers (`boostAshblazingAtkContainer` / `boostUltAshblazingAtk`)
  replaced the stack count the set module sends with Fribbels' own fresh-Follow-Up model on Follow-Up DMG (and gave NaN for 2 or 4
  enemies). The adapter now hides the 4-piece match from the attacker's finalizer (`withoutAshblazingFinalizer` in
  `src/kernel/fribbels/fribbelsKernel.ts`), and the set module builds the stacks hit by hit: a new Follow-Up removes the old stacks as it
  starts, and each of its FUA attacks is priced at the mean of its own instances' stacks (`meanStacks`; read through the new
  `Battle.attackInProgress`). For one-attack Follow-Ups this is Fribbels' own table; for split ones (Herta's Talent loop, Jing Yuan's
  Lightning-Lord at E6) later attacks now see the stacks the earlier ones built. Characters whose kits are in the roster and have such
  finalizers: Herta, Jing Yuan, Acheron, Dan Heng PT, Rin Tohsaka (Follow-Up DMG), Archer, Silver Wolf (buffed), Anaxa, The Herta,
  Sparxie (Follow-Up DMG of the Ultimate action). On the current account only Herta wears 4 pieces; no stored scenario other than
  herta-herta changed.

## Kernel memo across battles (local fork, 2026-12-06)

- **Why.** The kernel is ~83% of a battle's time (profile: `FribbelsKernel.actionDamage`, mostly Fribbels' `generateContext`), and a
  process that runs many battles asks the same requests again: the same team at another enemy-HP scale (enemy HP is not in a request)
  or with one relic changed. `Battle.askKernel` caches by request only within one battle.
- **What.** `memoizeKernel(kernel, maxEntries)` (`src/kernel/memo.ts`) wraps any `ScenarioKernel`: `actionDamage` keyed by the
  request's JSON (the build replaced by an id per distinct build JSON), `basicStats` by unit and build (a copy handed out), a bounded
  LRU (12,000 entries per kind by default, ~100 MB per process). The bare kernel is unchanged; `dist/cli.js` and the framework's sim
  workers use the wrapper.
- **Exact.** Same contract the per-battle cache already relies on: an answer depends on the request only, and nobody changes an
  answer object or a sent build. Checked by `memo.test.ts`, `memo.integration.test.ts` (bit-identical runs, cold and warm),
  `run.cjs --check` and the framework's before/after runs (framework/optimizer/perf-2026-12.md).

## Engine rulings from the user's recordings (local fork, 2026-12-08; moved from the framework's CLAUDE.md)

Rules the game text leaves open, settled by the user's own recordings (framework `validation/ledger.md` rows cited):

- Allies made ready by one ability keep their previous action-bar order (EN1; ledger 20, 23).
- Aha Instant order = Participant ID = `PriorityValue` in `ElationSkill`, fixed per character.
- Enemy abilities give Coreflame; none while Phainon is transformed (ledger 9, 17).
- Phainon: the transformation is one countdown at 60% (E1 66%) of base SPD 94, with the 8 extra turns spaced evenly (about 161 AV at
  E1); Khaslana keeps every team buff, frozen through the transformation (ledger 2, 3, 24; framework `phainon-design.md`). The first
  extra turn comes at once (ledger 61). **Superseded 2026-12-08 (user decision, framework review PH-H):** "base SPD" is Phainon's
  `BaseSpeed` property, 94 plus a light cone's `AbilityProperty BaseSpeed` (Thus Burns the Dawn +12): 0.66 x 106 = 69.96 SPD, about
  143 AV at E1 (157 at E0) with the light cone; 161 AV only without it. Read from the member's `stats.baseSpd`.
- The Herta's Enhanced Skill: the Interpretation stack bonus is on the final all-enemy hit (ability config, ledger 60; the 175,300
  total of the 2026-12-04 check still holds).
- An Aha Instant cannot be interrupted: Ultimates activated during it fire after all its Elation Skills (user, 2026-12-08; already
  how `elation.ts` works). A wave cleared mid-Instant: the remaining Elation Skills carry on into the next wave (user; framework
  recording I1, Aha Instant A2 at 1:39-1:40; as built). A boss HP bar depleted mid-Instant (user, 70% sure; supported in part
  by framework ledger 114, the K3 recording: the boss's phase change and its buffs came only after the Instant ended): the Instant pauses, the next HP bar fills, then the Instant resumes BEFORE the boss takes any action, even the one
  tied to its phase change (which may raise its RES and the like), so the rest of the Instant hits the boss in that weaker state.
  Not built yet: today the phase change acts at once after the action that emptied the bar.
- Optional enemy `data/enemies/generic-moc-blast.json` (generic-moc with a Blast); generic-moc stays the baseline.

## Turns without an action (local fork, 2026-12-08; framework ledger 124)

A unit's turn may hold no action: Dan Heng PT's unenhanced Souldragon turn (`BE_InsertShield`) only dispels and shields, so it is not a
Follow-Up ATK and the kit runs it without `performAction` (DHPT re-review item 1; no 'followUp' reader sees it). `Battle.takeTurn` emits
`turnActionsDone` after the body of an enemy, summon, memosprite or battle-event turn and before the Ultimate window after it, so a
listener that waits for "the turn's unit has acted" (Phainon's Ultimate window) opens on a turn without an action too.

## Gauge-change handler (local fork, 2026-12-08; framework review PH-R8)

- **Why.** The game can send action advances and delays aimed at one unit somewhere else (`RedirectActionDelayChange`) or refuse
  them (`LockActionDelayChange`). Phainon's transformation does both: an advance on him moves the countdown event that acts next,
  and a delay is refused. Before, `advance` / `delay` moved his frozen gauge, so Eagle of Twilight Line gave him a free 25% per
  transformation.
- **What.** `Timeline.setGaugeChangeHandler(id, handler | undefined)`: while set, `advance` / `delay` on `id` (after the fraction is
  checked) call `handler({ cause, fraction })` instead of changing its gauge; cleared with `undefined` or when the unit leaves. The
  owner decides the target (a kit: no id branches in the engine). Tests: `timeline.test.ts` ("a gauge-change handler ..."),
  `phainon.test.ts` ("advance and delay on Phainon while transformed").

## Chance to be targeted (local fork, 2026-12-09; framework review PH-R17)

`allyHit.targeted`: the chance that an enemy attack has the ally among its targets at all (hit at least once). The engine is in
expected value, so `hits` is the expected number of hits; for an effect that fires once per ability that targets the unit ("when
targeted by an ability": Phainon's Coreflame) the expected count overstates a bounce: k hits at a share s target it with chance
1 - (1 - s)^k, not min(1, k s). Every other shape hits an ally at most once, so there `targeted` = min(1, hits) (a blast's main and
adjacent hits are exclusive: own share plus the neighbours'). Optional on the event (tests emit it by hand); readers take
`targeted ?? Math.min(1, hits)`. The `chance` used for an attack's DoT and ally delay is unchanged. Trend of the Universal Market
and Longevous Disciple compute the same from the profile in the module; they could read this field. Tests: `enemies.test.ts`
("targeted: ...").

## Fail fast on invalid numbers (local fork, 2026-12-08; framework ledger 112)

User decision: an error is better than a silent wrong number. `Battle.attack` throws, naming the attacker, ability and hit, when a
part's multiple, a debuff-state weight or the kernel's price per multiple is NaN, infinite or negative. Before, `!(scaling > 0)`
read such a part as "deals nothing", so a NaN multiple dealt 0 without a trace (found by the sweep test, framework ledger 110). A
multiple of exactly 0 still deals nothing. The CLI reports the throw as an internal error (exit 70). Tests: `src/battle/failFast.test.ts`.

## Applied Weaknesses (local fork, 2026-12-09; user decision; framework job anaxa-implant)

- **Why.** Anaxa's talent implants a Weakness with every hit and his Ultimate's Sublimation gives all seven; in game these let any
  attacker remove toughness and break (framework recording J3, ledger 142: Tribbie's Quantum Basic ATK broke an enemy with no
  Quantum Weakness of its own at 93.5 s; his Wind broke a non-Wind enemy at 250 s). Until now only his Ultimate saw them (K28,
  framework review AN-3).
- **What.** `Battle.addWeaknessSource(source, chance)`: a kit registers the chance (0 to 1) that an enemy holds an applied Weakness
  of an element now. `Battle.weaknessChance(enemy, element)` is 1 when the enemy's own list (`weaknessesOf`) has the element, else
  min(1, the sum of the sources' chances) (disjoint, below; independent, 1 - prod(1 - p), until 2026-12-11). Toughness reads it: `Battle.attack` removes a part's toughness times the chance
  (expected value; a part that `ignoresWeakness` stays whole), and so do the stage mechanics that deal toughness of a Type (an ally
  helper's hit, a death blast). A chance outside [0, 1] stops the run (fail fast).
- **What does not read it.** RES and the kernel's weakness flag (`elementalWeak`, Fribbels' RES 0) keep the enemy's own list
  (`isWeakTo`): the game's `MCommon_WeakType_<Type>` attaches the Weakness with the same `StackWeakness` as an enemy's own, but lowers
  RES only with a value the caster passes, which Anaxa does not. Weakness-count traits (`EnemyMechanics.weaknessCount`, AS's
  Tenacious Resolve) kept the own list until 2026-12-11 ("Weakness-count stage traits" below).
- **Anaxa.** His kit keeps each implant's Type as a chance per Type (`TAvatar_Anaxa_00_AddWeakness`: a uniformly random lacking
  Type; with all seven held, a uniformly random non-innate one) and registers implants and Sublimation as a source (kit header
  "APPLIED WEAKNESSES FOR TOUGHNESS"). Silver Wolf's Skill implant was not ported to it then (her kit refused a list missing a
  team element).
- **Silver Wolf (1006, v1; local fork, 2026-12-10, branch sw-implant).** Her Skill's implant registers as a source too: one debuff
  modifier per Type (`silver_wolf.implant_<Type>`, 3 enemy turns, dispellable), the first lineup member's Type when the enemy lacks it,
  else another on-field ally Type it lacks, none when it lacks none; one per enemy, moved to an enemy without one when its carrier is
  defeated. Unlike Anaxa's, it lowers that Type's RES by 20% (`ResistanceDeltaValue` in `AddWeakByTeamAttackType`): Fribbels'
  `skillWeaknessResShredDebuff`, which the kit turns on only for an attacker of that Type; the weakness flag still keeps the own list
  (stage RES 20% - 20% = 0, the same as a Weakness). Readings and checks SW-I1 to SW-I5: kit header "WEAKNESS IMPLANT",
  `docs/in-game-checks.md`. The kit no longer refuses any weakness list.
- **Weakness counts (local fork, 2026-12-11, user ruling "Yes, count it"; branch weakness-count).** The kits' and light cones' counts
  of an enemy's Weakness Types count every applied Weakness (`src/kits/weaknessTypes.ts`): the expected count, for an effect
  linear in it (The Great Cosmic Enterprise on any wearer), is the sum of `weaknessChance` over the seven Types (exact by
  linearity); a step in the count (Anaxa's Qualitative Disclosure at 5 or more) is P(count >= 5) from a distribution: his own
  (the enemy's list plus his live implants, a Poisson-binomial) with every other source folded in (`foldOtherSources`;
  `weaknessChance(enemy, element, except)` leaves his own source out). His implant's Type choice treats a Type another source
  holds as held. Battles without another source are unchanged to the bit (framework herta-anaxa scenarios, compared).
  Weakness-count stage traits read the own list until 2026-12-11 (next item).
- **Weakness-count stage traits (local fork, 2026-12-11, user decision "the simulation must follow the game"; branch
  tenacious-resolve-applied).** `weakness-count-dmg` (AS node 2's Tenacious Resolve) counts applied Weaknesses too:
  `EnemyMechanics.weaknessCount` is `expectedWeaknessTypes`, the sum of `weaknessChance` over the seven Types, the count toughness
  and the kits' counts read (disjoint sources, next item), so the three agree; r = base - per x count (r > 0 a separate DMG
  reduction, r < 0 DMG taken +(-r), no clamp: 5 Types +5%, 7 Types +15%). Data: Pollux `Monster_W4_Pollux_00_IF_SkillP01` adds
  `MMonster_W2_Cocolia_00_IF_WeaknessCount` (`Monster_W1_CocoliaP1_00_IF_02_Ability.json`) on "Caster + CasterSummonedMinions";
  its template `WeaknessCount` runs on `OnStack`, `OnModifierAdd` and `OnModifierRemove` (every modifier added to or removed from
  the enemy, so an implant's arrival and its end), counts `ByHasStanceWeak` (no `WeaknessFilter`, no `OnlyDefault`) over the seven
  Types into `_WeaknessCount`, sets `_TotalRatioCount` = SkillEX04[0] - SkillEX04[1] x count (0.2, 0.05) and, when it changed,
  re-adds `_Sub01` (`AllDamageReduce` = total, total > 0) or `_Sub02` (`AllDamageTypeTakenRatio` = -total, total < 0), none at 0.
  Lent Weaknesses (`MMonster_W4_Pollux_00_IF_SkillP01_Part0n_Weakness`) and implants (`MCommon_WeakType_<Type>`, Firefly's and
  Sublimation's modifiers) are all `StackWeakness OPType Attach` under `STAT_AttachWeakness`; Silver Wolf's is
  `AddWeakByTeamAttackType` under the same flag. Reading (IN-GAME CHECK TR-A1, docs/in-game-checks.md): the predicate's defaults
  (`OnlyDefault` false, the `WeaknessFilter` enum's unwritten zero value, neither `All` nor `AllDefault`) see the current list,
  attached Types included: `OnlyDefault: true` and `AllDefault` are how the data asks for the innate list only (an Arm-type part
  `Monster_W4_HearsePart_00_AttackListener` attaches a hit's Type only where it is not innate; `MCommon_WeakType_<Type>` cuts RES
  only for a non-innate Type), and the Guide's own list is emptied (`_SkillP01_WeaknessControl`: `StackWeakness` with an empty
  list), so a count blind to attached Types would hold it at 0 whatever the Arms lend, which the add / remove recount would not
  need. Approximation: a fractional count is priced at r(expected count); exact while the count's spread stays on one side of 4
  Types (r is linear on each side, and a whole count at 4 gives 0), else off by V / (1 + V) x the expected r of the side the
  priced branch leaves out (V: the hit's other DMG taken), e.g. a count 3 or 5 at 1/2 each with V = 0.5: 0.025 x 1/3 = 0.8% of
  that hit. Teams without an implanter are byte-identical (framework AS node 2 scenarios compared); tests
  `src/battle/asTraits.test.ts` ("applied Weaknesses (implants) count", "Tenacious Resolve on the real AS node 2 stage").
- **Disjoint sources (local fork, 2026-12-11, same branch).** Every source adds only a Type the enemy lacks, reading the others'
  as held (Anaxa's talent; Silver Wolf's implant; Sublimation gives all seven, so the sum caps at 1), so applied Weaknesses of
  one Type exclude each other and every live implant is one more Type. `weaknessChance` sums the sources' chances (capped at 1),
  for toughness and the counts alike; `foldOtherSources` adds each other source as its own number of Types (the sum of its
  chances over the Types the enemy lacks innately: whole part plus a Bernoulli of the fraction), so the distribution's mean is
  the sum of `weaknessChance`; a kit choosing a lacking Type reads P(some lacking) = min(1, the lacking chances' sum) (Anaxa
  already did; Silver Wolf's fallback share is min(rest, sum)). Worked number: his Basic ATK (a lacking Type, 1/4 each), then her
  Skill on a 3-Type enemy: 5 Types for certain, Disclosure 1, Wind 1 (independent: 4.703125, 0.624, 0.8125). With one source
  or none the value is computed as before, to the bit. A future source that does not pick lacking Types must not be summed.
- **Monte Carlo.** Not a draw site: under `--random` the implant Type stays expected value inside each seeded battle.
- **Tests.** `src/battle/toughness.test.ts` ("applied Weaknesses"), `src/kits/anaxa.test.ts` ("applied Weaknesses for toughness",
  including the J3 93.5 s break), `src/kits/silverWolf.test.ts` (generic profile, and MoC 1036 node 3: waves, deaths, the Serpent's
  revive, the Judge's dispelling phase change), `src/kernel/fribbels/silverWolf.integration.test.ts` (the RES switch, x1.25);
  the counts: `src/kits/anaxa.test.ts` ("every applied Weakness counts": her implant takes the Serpent from 4 to 5 Types),
  `src/equipment/theGreatCosmicEnterprise.test.ts`.

## Random targets on crowds: the Monte Carlo option (local fork, 2026-12-09; framework job crowd-random)

- **Why.** Decision 4 spreads every random target choice over the enemies by its chance. On a crowd that keeps every add at the same
  fraction of its HP, so nobody dies until all of them do: no early kill, no death passive, no Pure Fiction "Boss loses 3% per kill"
  until late, while in game the same hits pile onto a few enemies and kill them one by one (framework `validation/recordings/
  i1-pf2028-n1-cycle1-timeline.md`, wave 2: kill chains within ~7 AV; the sim keeps the adds at 40-78%). Kill order is not linear in the
  hits, so the expected-value battle is not the expected battle. The option measures that gap; it does not replace decision 4.
- **Default unchanged.** Without the option no draw is made and no code path changes: `run.cjs --check` shows no difference and every
  existing test holds (the expected-value branches are the old code, untouched). The upstream trap "don't add RNG" still holds for the
  default; the option is opt-in only.
- **The option.** `nousr run --random <n> [--random-seed <s>]` (`RunOptions.random`, `BattleSetup.random = { seed }` for one battle):
  every run (team x enemy count) is played once in expected value, as today, and then n more times with seeds s, s+1, ..., s+n-1
  (default s = 1). Each seeded battle owns one generator (`RandomDraws`, mulberry32 as in `deathRisk.ts`), so a seed gives the same
  battle every time (X9 holds per seed). An invalid seed (not a whole number) or count (not a whole number of 1 or more) is an error.
- **What is drawn (enemy targets only).** Every place the engine itself splits a random enemy target by chance:
  1. A `bounce` part (`Battle.attack`). On a stage, hit by hit among the enemies still standing (`drawBounces`, the same room / HP-lock
     rules as `shareBounces`: an enemy leaves at fatal damage, one held by its phase lock stays a target and wastes its hits; the hits
     that find nobody are `Battle.bouncesLeft`); with an enemy profile each hit picks any enemy. A fractional last hit (a bounce count
     scaled by a chance) lands on one random enemy at its fraction, so the hits dealt are the expected-value ones.
  2. A random-target group (K17 `HitPart.random`, kits' "1 random enemy" parts: Jing Yuan's Lightning-Lord, Castorice's Wings Sweep,
     Sparxie's Talent instances, Yao Guang's Great Boon, Welt's Skill). Each of the group's `hits` picks one choice part with its
     `chance` (none with what is left); a choice part then deals `scaling x (hits it got) / (hits x chance)` (toughness and adjacent
     alike), i.e. its whole per-hit multiple on the hits that landed and nothing otherwise. A part with chance 0 in the group (a
     rider: Welt's Talent hit on the enemy his hit lands on) moves with the choice parts aimed at the same enemy; a rider with no
     choice part on its enemy stays expected value.
  3. Pure Fiction's Concordant Truce: its 15 hits drawn like a bounce (`drawBounces`: one by one on a random enemy still standing,
     an enemy leaving at its fatal damage), instead of an even split over the field.
  4. Aha's "Let There Be Laughter" (`elation.ts`): each of its 10 loops drawn, ally or enemy by the odds (0.5 / 0.5), then the unit
     uniformly among those with HP left, each hit landing before the next draw (an ally hit gives that ally its 2 Energy).
  The realized hits are certain: `actionUsed.hitChance` is 1 for an enemy that was hit and the enemy is absent otherwise, so every
  reader of "was it hit" sees one consistent outcome.
  5. Silver Wolf LV.999's Top Loot Box effect (local fork 2026-12-09, framework job pf-cycle1): each box's item (Big Flipping Sword,
     Kaboom Eggsplosion, Funky Munch Bean) drawn from its chance given a trigger (`LootBoxDraw.drawWith`, the kit's weight states
     weighted by their probabilities), the whole effect at the box's chance p. Whether the box triggered stays expected value (the
     Zone's odds), so the kit keeps "unchanged with 1 - p, rolled with p" for the weights; averaged over the draws it is the
     expected-value roll (test).
  6. Aventurine's Ultimate Blind Bet (local fork 2026-12-10, framework job kit-aventurine): "Randomly gains 1 to 7 points" (data
     `SetDynamicValueByRandom`, Min 1, Max 8 exclusive: uniform) drawn as 1 + `RandomDraws.index(7)`; expected value 4 without the option.
- **Not drawn (expected value inside each seeded battle, listed in the result):** whether a proc happens (`AttackSpec.chance`, Silver
  Wolf LV.999's box trigger odds: kits do arithmetic on the expected damage), other kit-side random choices (Sparxie's
  gifts), debuff chances (K22 states), crits (decision 3), enemy targeting of allies (by aggro; see "Death risk"); these two are
  drawn when asked (`--random-draw`, next section), and kit-side consequences that a kit computes itself from the chance (Welt's Slow on each enemy at the chance his hit landed there).
  Each can be moved to the generator later through `Battle.random` (undefined without the option), one kit at a time.
- **Aggregation.** Per run: `runs[].monte_carlo` with the seeds, the draw list above, and for each quantity the mean, standard
  deviation, 5th / 50th / 95th percentiles, min, max and how many seeds have it: total damage, cleared share, clear AV (cleared seeds
  only), clear cycle (with its histogram), mode points (PF / AS), each wave's clear AV, and each boss's HP fraction at every cycle end
  (`cycleEnd`; 0 once defeated). The expected-value run stays the run's main result, so one file shows both. Per-seed rows are kept
  (`per_seed`) for scripts.
- **Groups that are not one hit's choices.** A group whose choice chances sum above 1 is a chance-weighted attack, not disjoint
  choices (Anaxa's extra Skill marks each enemy with "weight x the chance the Skill reaches it"); it stays expected value, like any
  proc, and each seed counts such groups (`kept_expected`).
- **Fail fast.** A drawn multiple goes through the same checks as any part (finite, 0 or more); a non-finite chance, a
  group whose parts give different hit counts, a negative or infinite hit count, or a seed that is not a whole number is an error. A
  group of 0 hits deals nothing (its choice parts and riders are dropped).
- **Tests.** `src/battle/randomDraws.test.ts` (seed determinism, mean of many seeds of a bounce on a profile = expected value within
  noise, a stage bounce never hits an enemy past its fatal damage, groups and riders), `src/run/monteCarlo.test.ts` (aggregation),
  `src/cli/args.test.ts` (the flags). Measured results: framework `.work/reports/crowd-random.md` and ledger row for the job.

## Crits and enemy targets drawn (local fork, 2026-12-10; framework setting check)

- **Why.** The framework's Starward optimizer adopts a non-default play only when its chance of beating the default play in game is
  high enough (framework `optimizer/setting-choice-design-2026-12.md`). A play that clears "just in time" in expected value can fail
  most attempts once crits and the enemies' choice of target vary; random enemy targets alone (previous section) understate that
  spread. Both draws are opt-in extras of the Monte Carlo option; the expected-value battle is unchanged (no code path draws without
  `BattleSetup.random`).
- **The option.** `nousr run --random <n> --random-draw crits,ally-targets` (either or both; `BattleSetup.random = { seed, crits?,
  allyTargets? }`). `--random-draw` without `--random` is an error, as is an unknown name. The report's `drawn` / `not_drawn` lists name
  what was drawn.
- **Crits.** The kernel reports, for each damage hit, the CRIT Rate (capped at 100%) and CRIT DMG it was priced with (`HitResult.crit`,
  read where Fribbels' damage functions read them: Crit, Additional with its own `crOverride` / `cdOverride`, Heal Tally and Elation;
  test: changing only CRIT Rate moves a hit's damage by the ratio of `rate (1 + dmg) + 1 - rate`). Break, Super Break, DoT and other
  non-crit hits carry none and never draw. In a seeded battle each enemy's price for a kernel hit is multiplied by
  `(n + k dmg) / (n (rate (1 + dmg) + 1 - rate))` with k crits drawn over its n in-game hits (a bounce's hits that landed on that enemy,
  else 1), so the mean over seeds is the expected value. Approximations: the room an enemy has left and bounce sharing on a stage are
  worked out on expected prices before the draw (a hit's crit does not change where later bounce hits go within one action); states
  mixed by weight (`mixResults`) draw from the weighted mean of their crit inputs. (Until 2026-12-11 a part that stands for several
  in-game hits, a multi-hit Skill priced as one hit, drew once: replaced by the next section.)
- **Enemy targets of allies.** Where the expected-value engine gives every ally its aggro share of an enemy attack (`Enemies.act`),
  the draw picks real targets by the same shares (`drawAllyHits`): single, one ally; bounce, hit by hit; blast, the main target and
  its neighbours in line; AoE, every ally, or N distinct allies drawn evenly for `randomTargets`, and the main target of an AoE with
  `mainMultiplier` by share. A forced target (taunt) has share 1 and is always hit. Damage, energy from hits, downs, DoTs and delays
  then follow the drawn ally (`allyHit.hits` whole, `targeted` 1); the death-risk replay (`--death-risk`) is a separate reader and is
  not changed.
- **Fail fast.** A crit draw with a non-finite rate, CRIT DMG at or below -100% or a hit count that is not positive, an ally draw whose
  shares sum to 0, or a drawn bounce with a fractional hit count is an error.
- **Tests.** `src/battle/drawnCritsAndAllies.test.ts` (the factor's two values and mean, k of n hits, the ally draw per shape and its
  frequencies, an enemy's single hit landing whole, a battle's mean over seeds, both flags off, `ultimates_this_wave`),
  `src/kernel/fribbels/acheron.integration.test.ts` (the crit inputs are Fribbels' own), `src/cli/args.test.ts` (the flag).

## One crit per in-game hit (local fork, 2026-12-11; framework brief H-hit-count, castorice-fixes design question row 12)

- **Why.** The crit draw above rolled once per part (per enemy and kernel hit), but many attacks deal several in-game hits that a kit
  states as one part: Castorice's Breath is one part and 10 hits, so its drawn spread was sqrt(10) = 3.2x too wide. The game rolls a
  crit for every damage task it runs on every target.
- **Game data.** Each damage task (`DamageByAttackProperty` and the other tasks carrying an `AttackProperty`) in the ability configs
  (`Config/ConfigAbility/Avatar/*_Ability.json`, `Servant/*`; `AbilityList`, `GlobalTemplates` and `GlobalModifiers`) deals its
  `HitSplitRatio` share of the ability's multiple; a task without one deals the whole. A `LoopExecuteTaskList` of N repeats one task
  N times (Breath: `CastoriceBPLoopMax` 10, split 1 / CastoriceBPLoopMax). Predicate branches (`SuccessTaskList` / `FailedTaskList`)
  are alternatives, not more hits. A split of 1 / N where N is the enemy count (Phainon's final hit, Silver Wolf LV.999's Bean box) is
  "distributed evenly across all enemies": one hit per enemy, not N.
- **The field.** `HitPart.hitSplit` (optional): the in-game hits the part deals to each enemy it reaches, each one's share of the
  part's multiple, in order, summing to 1 (equal shares only where the data gives equal splits). For a bounce, the hits of ONE bounce
  hit; for a random-target part (K17), of one random hit. Left out: one hit. Kits set it from the data and cite the config and ability.
- **The draw.** Only with `BattleSetup.random.crits`. Per enemy and kernel hit, the parts asking it give their in-game hits as weights
  (`critHitWeights`: each landing of a part, a bounce's landed hits included, cut into its shares of the multiple); one draw per
  in-game hit in order, and the price is multiplied by `sum w_i (1 + c_i dmg) / (sum w_i x (rate (1 + dmg) + 1 - rate))` with c_i 1 for
  a crit (`drawCritFactor`). Equal weights give exactly the old count formula with the same draws. The random hits a K17 choice part
  got in a seeded battle are its in-game hits too (`realizeRandomGroups` sets `hitSplit` with `landedSplit`; its riders take the hits
  that landed on their target).
- **What moves.** Monte Carlo results with crits drawn, for every part with a `hitSplit`, every random-target part that got 2 or more
  hits, two parts of different multiples on one enemy and kernel hit (now weighted by multiple, before as equal hits) and a fractional
  bounce landing (now the fraction as a light hit, before rounded). The expected value does not read the field: no number moves
  (test: whole results with and without `hitSplit` are identical on 1 / 3 / 5 enemies, a two-wave stage and seeded runs without
  crits), and the anchor gate is unchanged.
- **Fail fast.** A `hitSplit` that is empty, has a share that is not finite and above 0, or does not sum to 1 (within 1e-9) stops the
  attack, with or without the option; a crit draw with no in-game hits or one of weight 0 is an error.
- **Not modelled / open.** A hit count that changes with the debuff state (Silver Wolf's E4 Additional DMG: min(5, debuffs) hits, one
  `worldWeight` part) and one the data leaves to the client (Silver Wolf LV.999's Big Flipping Sword inside the Enhanced Basic ATK:
  `Skill11_Item1_Phase02` loops a client-only count) draw once; Tribbie's Zone after an ally's attack splits only a whole expected count.
  Toughness is not split by hit (only the crit draw reads the field). The Ashblazing Grand Duke counts one stack per part, not per
  in-game hit (no Follow-Up part has a `hitSplit` today).
- **Tests.** `src/battle/hitSplit.test.ts` (the weights, the 4 outcomes of a 20 / 80 split, X6: a 10-hit part has 1/10 the variance of
  a 1-hit part, a bounce of 2-hit bounces, random-group landings, seeded determinism, fail fast, the expected value bit-identical),
  `src/kits/castorice.test.ts` (Basic ATK and Breath splits; her battle's damage unchanged without them); the review-fix kits' splits
  (2026-12-11: Gallagher's Basic ATK and Nectar Blitz, Luocha's and Pela's Basic ATK, Evey's memosprite skill, Saber's Skill and
  Enhanced Basic ATK) in each kit's test. Cerydra, Aventurine, Lynx, Jiaoqiu, Aeon Aha and Evernight's own abilities have one
  damage task per target in the data (no split).

## Ally Imprisonment (local fork, 2026-12-10; framework ledger 162, in-game check FV2)

- **Why.** MoC 1036 Node 1's Decaying Shadow may Imprison the ally it hits (talent Fleeting Veil). One Imprisoned Archer in wave 1
  can push the wave past the cycle (the user, 2026-12-10), so the framework's chance of a 0-cycle attempt must count it.
- **Game data.** `Monster_XP_Elite02_01_Ability.json`: Skill02_Phase02 (1 hit), Skill03_Phase02 (2 hits) and each Skill04
  projectile hit `AddModifier MCommon_Confine` on the target it hit unless it already holds one from this caster; Chance
  `PassiveSkill01[1]` (20%), LifeTime 1, `MDF_ActionDelayRatio` `PassiveSkill01[2]` (50%) (the config's DynamicValues name both
  indexes). `MCommon_Confine` (GlobalModifier_Common_Specific.json): flags STAT_CTRL, DisableAction, SpeedDown; OnStack
  `AttachSkillTypeDisable Ultra`, `SpeedAddedRatio -MDF_SpeedDownRatio` (not passed here: 0), `ModifyActionDelay AddNormalizedValue
  MDF_ActionDelayRatio`; it ends at ModifierPhase1End. The chance follows the usual debuff rule: base x (1 + the monster's Effect
  Hit Rate, HardLevelGroup StatusProbability: 36% at MoC Lv95) x (1 - the ally's Effect RES).
- **Stage field.** `ally_imprison` {chance, effect_hit_rate, delay, rolls?} on an attack (`EnemyAttack.allyImprison`; rotations.mjs
  `attack_overrides` with `P('PassiveSkill01', i)` and `effect_hit_rate: 'level'`, resolved by build-stages.mjs). `rolls`: chances per
  engine hit where the game splits one hit into several (Skill03's two).
- **Model.** Only with `BattleSetup.random.allyCc` (`--random-draw ally-cc`): for each ally an attack hit `h` times (whole when the
  enemy targets are drawn, else the aggro share), one draw lands it with 1 - (1 - p)^(h x rolls), p = min(1, chance x (1 + effect
  hit rate) x (1 - Effect RES)); a memosprite counts Effect RES 0. A landed one: the ally's action is delayed by `delay` of a full
  gauge at once, no Ultimate (policy rules for it do not apply), and its next turn is lost (no action; Ultimates of others may come
  in that turn's windows); the state ends with that turn. Not added again while the ally holds one (from any enemy; the game checks
  the same caster). Downed: cleared. `Battle.allyImprisonments` counts them.
- **Expected value.** Left out of the expected-value run (a lost turn cannot be scaled by a chance; a chance-weighted delay would
  move every price for an effect that mostly does not happen). The framework prices with the expected-value run and reads attempt
  odds from the Monte Carlo draws.
- **Not modelled.** The Elation Instant's STAT_CTRL dispel (`StageAbility_Elation.json` `BattleEventAbility_Elation_00_Skill04_01`;
  the user saw Archer freed and still delayed, IN-GAME CHECK FV2): after it only the delay would stay (kits' dispels and Firewall are
  built, next section). Mem's actions that its owner triggers (Mem's Support from RMC's Ultimate) are not blocked while Mem is Imprisoned.
- **Crowd-control guards** (2026-12-10, framework job kit-aventurine). `Battle.addCrowdControlGuard(ally, id, resists)`: a kit's
  resistance to enemy crowd control on an ally (Aventurine: "When Aventurine has 'Fortified Wager,' he can resist Crowd Control debuffs.
  This effect can trigger again after 2 turn(s)"; data `MAvatar_Aventurine_ResistCtrl`, immune to STAT_CTRL, then
  `MAvatar_Aventurine_ResistCtrlCD`). Asked only after the roll landed (the draw sequence is the same with or without a guard), in the
  order the guards were added; the first that returns true resists it and keeps its own cooldown. `Battle.allyCrowdControlResisted`
  counts them. Reading: a debuff that would have missed does not spend the guard (IN-GAME CHECK AV-6). With Firewall (global
  passives; integration of the account branches, 2026-12-11): an ally holding Firewall is immune before its guards are asked (the
  guard's cooldown is not spent), and a resisted one never lands, so it does not trigger Firewall. The game's order of Firewall's
  immunity and Fortified Wager's resistance is not seen; tests in `src/battle/globalPassives.test.ts`.
- **Tests.** `src/battle/allyImprisonment.test.ts` (delay and lost turn, expected-value and other draws unchanged, delay 0, the
  Ultimate bar, the landing rate with Effect Hit Rate, Effect RES, rolls and bounce hits, no stacking, the runner, a downed ally,
  the drawn list, a crowd-control guard), `src/stage/stage.test.ts` (the field and bad values), `src/cli/args.test.ts` (the flag).

## Global passives (local fork, 2026-12-10, rulings 2026-12-11; framework brief B-global-buffs; checks GP1-GP5)

- **What.** Some characters give an effect in battle when the account OWNS them or they are in the current team, fielded or not:
  `ExcelOutput/AvatarGlobalBuffConfig.json` (3 rows: Castorice 1407 "Sanctuary of Mooncocoon", Silver Wolf LV.999 1506 "McAwolfee
  999", Aeon Aha 1511 "Aha Instant Incoming"), each run by a battle event of `Config/ConfigAbility/Avatar/GlobalSkill/`.
- **Data.** `data/global-passives.json`, written by `node tools/gamedata/global-passives.mjs <datamine> [--check]`: every row's text,
  params, blacklists, the engine effect it maps to (`effect`, null = not modelled) and the effect's numbers (`reading`). The readings are hand-read in the generator (`READINGS`), which re-checks each against the ability file and
  fails if one moves. No character id is in engine code.
- **Which battles: all (user, 2026-12-11; GP1 closed).** "The point of a global passive is to be global. All of the passives are used
  and available in all game modes." Seen in MoC: the 2026-12-09 07.55.55 recording (MoC 1036 Node 1, attempt 3) shows the "McAwolfee
  999" insert. Every row's `GameModeBlackList [14, 15]`, `StageTypeBlackList` / `TeamStageTypeBlackList [17, 19, 37]`,
  `TeamBlackList [15]` is kept in the data as raw data and never applied (no table names those numbers; GameMode 14 / 15 read as
  TrialActivity / AetherDivide from `LittleWheelSelectConfig`'s row order, inferred).
- **On or off.** `resolveGlobalPassives` (the run, `buildSetup`): on when the scenario's account export has the character
  (`Scenario.ownedCharacters`) or the team has it, in every mode.
  `battle.global_passives` (`{ "<character id>": true | false }`) forces one on or off. The run's info line `global-passive` says
  which are active and why; the battle's own `global-passive` line and `BattleResult.globalPassives` say what each did. No line: none.
- **Primitive.** `GlobalPassives` (src/battle/globalPassives.ts), attached after the kits, the period, the mode and the enemy
  mechanics: one effect per active row, from the registry `GLOBAL_PASSIVE_EFFECTS` keyed by `effect` (each entry attaches its listeners
  and returns optional hooks: `crowdControlLanded`, `blocks`). Mooncocoon and Firewall are inserted abilities in the game, so they
  share one "after the action" queue: after an enemy attack (`enemyAttackDone`), after the outermost ally action, else at turn end;
  at once outside any turn and action.
- **Mooncocoon** (`effect: mooncocoon`; reading hp 1, down_at_turn 2). A knockdown guard after every kit guard (so Fu Xuan's E2 or
  Pearl's E1 saves first and leaves it unspent): a character reaching 0 HP is held at 1 HP; the first opens the action's window and
  spends the passive (once per battle); every character reaching 0 HP before the insert is held too. At the insert each one still held
  and not healed or shielded meanwhile enters Mooncocoon; a heal that restores HP or a new / larger Shield removes it; otherwise the
  holder is downed as its 2nd turn start after the insert begins (it plays one turn). Memosprites are not held (the data gives
  `Listen` to characters only). READING MC-T (IN-GAME CHECK GP2): the text's "after the action and before the start of the next turn"
  vs the data's DeathTime counter (MDF_LifeTime >= 2 at ModifierPhase1End); built: the data.
- **The expected-value run's "killing blow".** The hit that takes an ally's expected HP (its aggro-weighted share of each enemy
  attack) to 0 in `Party.loseHp`, after shields, redirects, a backup (Netherwing) and the kits' guards. With expected-value spreading an
  ally is rarely taken to 0 at all, so Mooncocoon mostly acts in the death-risk replay and the Monte Carlo draws.
- **Firewall** (`effect: firewall`; reading turns 1). Every enemy Crowd Control on an ally that the engine models (today
  the drawn Imprisonment, `--random-draw ally-cc`, `Battle.imprisonAlly`) calls `GlobalPassives.crowdControlLanded`, which queues the insert unless the passive is spent this wave or one is queued. At the insert, if no ally is still Crowd Controlled
  (the data's ActivePredicate) nothing happens and it stays unspent; otherwise it is spent until the next wave and every ally standing,
  memosprites included, gets `global.firewall.<MazeBuff>` for 1 of its own turns (ends at that turn's end), and every ally under enemy
  Crowd Control is freed (below). While it holds it, an
  enemy Crowd Control on it is drawn and then blocked (the seed's later draws do not move); `BattleResult.allyCrowdControl` counts
  landed and blocked. A second hit of the same enemy action still lands (the insert comes after the action). A Crowd Control on a
  memosprite triggers it like one on a character.
- **Firewall frees the allies already Crowd Controlled; the delay stays (SEEN, GP3 closed 2026-12-11).** MoC 1036 Node 1, recording
  2026-12-09 07.55.55, attempt 3: at 1:21 the Decaying Shadow's Imprisonment lands on Mem and SW LV.999's insert is queued in the
  action order; at ~1:23.5 the "McAwolfee 999" banner, "Firewall" on all four characters, "Debuff dispelled" and "Recovered from
  Imprisonment" on Mem; Mem stays behind the cycle marker afterwards. The user said the same. In the data: `ImmuneCTRL`'s behaviour
  flag 501 `IncludeTemplate_RemoveCTRLOnAddEnemyOnly` (the file itself has no DispelStatus on allies, which is why the framework's
  2026-12-10 audit read "not removed"). Built, with no switch: an Imprisoned ally keeps the delay already taken and gets its next turn
  and its Ultimate back.
- **Paths.** Expected value: Firewall never triggers (the expected-value run has no enemy Crowd Control on allies); Mooncocoon as
  above. Death-risk replay (`--death-risk`): Mooncocoon is replayed per trial (`DeathRiskTrace.mooncocoon` and `turn` steps; one step =
  one action); Firewall has nothing to act on. Monte Carlo (`--random`, `--random-draw ally-cc`): both, per seed.
- **Aha Instant Incoming** (`effect: aha-instant`; reading battle_event 70002, event_base_spd 80, base_spd 94; kit-aha 2026-12-11).
  While the passive is on, the stage creates Aha as battle event 70002 (`StageAbility_Elation`), whose `BaseSpeedOverride` stacks
  max(BaseSpeed of 1511 - 80, 0) onto its BaseSpeed 80: Aha's base SPD becomes Aeon Aha's BaseSpeed. The effect sets it through
  `Elation.setAhaBaseSpd`: her member's `stats.baseSpd` when fielded (94 + a light cone's base SPD: 106 with Upon the First Echo of
  "Aha" S1); when she is not in the team, her base SPD with the light cone she wears in the account export (`Scenario.ownedLightCones`,
  read like a member's light cone; the run asks the kernel's `basicStats` for the base SPD and passes it as
  `ActiveGlobalPassive.owner`), so 106 with 23065 S1 and 94 with a light cone without base SPD; 94 (the reading) with no light cone in
  the export. READING AA-GP (IN-GAME CHECK; follows the data's AppendAvatarToBattle as the Phainon countdown reads his BaseSpeed
  property, review PH-H). The log line names that light cone. Aha's SPD is that
  base plus the shares of the Elation characters' SPD (`Elation.ahaSpd`, `AHA_SPD_SHARES`). The data's SkipSkillAnim (her Elation
  Skills fast-forwarded) is animation only. The battle's `global-passive` line names the base SPD and its source.
- **Not modelled.** Crowd Control other than the drawn Imprisonment (Strong Reverberation,
  Terrified, Freeze, Happiness Puppet, Phantom Illusion are not engine states yet: each, when built, checks `GlobalPassives.blocks`
  and calls `crowdControlLanded` as `imprisonAlly` does, and `Battle.enemyCrowdControlled` / `removeEnemyCrowdControl` cover it).
  HP gained without a heal (`Party.gainHp`); a negative-HP fall (`Party.knockDown`); Mooncocoon's limbo (here the held ally is at 1 HP
  from the blow on).
- **Tests.** `src/battle/globalPassives.test.ts` (the data rows, the resolver, Mooncocoon: turn-2 down, heal / Shield / nothing / a
  heal of 0, two allies in one AoE, once per battle, kit guard first, memosprites; Firewall: free and no lost turn, blocked for every
  ally, a memosprite's Crowd Control triggers it, a second hit of the same action, once per wave and a new wave, the ActivePredicate,
  memosprites get it, expected value, common random numbers; the blacklists never read; the death-risk recorder and replay),
  `src/run/run.test.ts` (owned / none / override / death-risk run).

## Character aliases: Caelus runs as Stelle (local fork, 2026-12-10; the user's rule)

- **Why.** The user (2026-12-10): Caelus, the male Trailblazer, needs no code of his own; he runs as Stelle internally and is named
  as the account has him. The game keeps one id per Trailblazer and Path: Caelus 8001 / 8003 / 8005 / 8007 / 8009, Stelle 8002 /
  8004 / 8006 / 8008 / 8010; the kits exist for 8008 (Remembrance) and 8010 (Elation).
- **Data, not code (B2 / B3).** `tools/gamedata/character-aliases.mjs` pairs the ids from AvatarConfig (`AvatarVOTag` playerboy<N> /
  playergirl<N>) and compares, once both ids and the PlayerBoy / PlayerGirl names are written as one token: AvatarConfig,
  AvatarPromotionConfig, AvatarSkillConfig (every skill the character or its trace tree names, per level), AvatarSkillTreeConfig,
  AvatarRankConfig, the memosprite's AvatarServantConfig / AvatarServantSkillConfig rows, AvatarConfigEnhanced, AvatarExRankConfig,
  the character config, its ElationConfig and every ability and modifier it loads. Text hashes compare by their English text (listed,
  not blocking); an animation's normalised time (`WaitAnimState`, moving ranges: time on screen, not action value) is listed, not
  blocking; paths and icons are skipped. It writes `data/character-aliases.json` (`--check` like the other generators); only a pair
  with `same: true` is an alias. At 957e082: 8007 -> 8008 (one Basic ATK animation time, 0.464 vs 0.459) and 8009 -> 8010 are the
  same; 8001 / 8003 / 8005 differ in their ability configs (and SkillComboValueDelta) and are not aliases.
- **What follows the alias** (`src/kits/characterAliases.ts`, `kitCharacter`): the kit (`kitFor`), the kit-options schema and the
  standard build. **What keeps the member's own id:** the account entry (eidolon, ability and trace levels, light cone, relics),
  the kernel unit (Fribbels has both ids with one conditionals function and equal data, its trace ids being each id's own), the
  equipment that names wearers (Fly Into a Pink Tomorrow, the memosprite lists and Cyrene's Chrysos heirs list both ids), and the
  result's `character`. Level tables are not aliased: a table holds the character's own skill and trace ids, which go to Fribbels
  as the unit's locked traces, so a Caelus member needs its own generated table; a test keeps the two ids' tables in step. A team
  may not field both ids of one pair.
- **Tests.** `src/kits/characterAliases.test.ts` (the committed file, the lookups, kit options, the account entry, the one-Trailblazer
  rule, the loader's refusals), `src/kits/characterAliases.generator.test.ts` (the generator on a made-up datamine: what blocks, what
  is listed, `--check`), `src/kernel/fribbels/characterAlias.integration.test.ts` (Fribbels' data per pair; 8007 and 8009 teams
  from an account give the same battle as 8008 / 8010, the kernel sees the Caelus id, the result names him; a standard build).

## Cerydra: her own extra hit and waived Skill Points (local fork, 2026-12-10)

Two engine additions for Cerydra (1412, `src/kits/cerydra.ts`; IN-GAME CHECKs CE-IG1 to CE-IG6 in `docs/in-game-checks.md`):

- **`AttackerState.extraHits`.** Her Merit Additional DMG ("Cerydra additionally deals 1 instance of Wind Additional DMG equal to 60%
  of her ATK") is dealt by her on her own stats, and Fribbels has no hit for it (its `Cerydra.ts` has BASIC, ULT, BREAK, BUFF). It is the
  K23 extra hit on the attacker's own stats: a kit's `attackerState` may list `extraHits` like a teammate's `teammateState`; the battle
  puts them first in the attacker's request (`priceWorld`, `collectExtraHits`), so `Battle.extraHitIndex` finds them the same way. Ids
  stay unique across the attacker's own and its teammates'. Tests: `battle.test.ts` ("the attacker's own extra hits"),
  `cerydra.integration.test.ts` (her Additional DMG has her Basic ATK's price per 100%).
- **`Battle.waiveSkillPointCost(points, body)`.** Coup de Main uses the holder's Skill twice and one of the two costs no Skill Point
  (`BPNeed` 0 in the data): the copy runs inside the waiver, so the kit's own `canUse` and `spendSkillPoints` work unchanged. While
  `body` runs, `skillPoints` counts the waived points as available and `spendSkillPoints` takes them first; a waived point is not
  consumed (no `skillPointsChanged`), so Tengoku@Livestream and Sparkle's count do not see it. Unused points are dropped at the end.
  Her Technique's free Skill uses it too. Tests: `battle.test.ts` ("waiveSkillPointCost ...").
- **Coup de Main** is her `actionUsed` listener using the holder's action again (`instance.actions[action.action].use()`), not an
  engine feature: an approximation of order for listeners registered after hers (they see the original's `actionUsed` after the copy).

## Damage over time on enemies (local fork, 2026-12-11; Jiaoqiu's Ashen Roast)

- **Why.** Jiaoqiu (1218) is the first kit whose debuff deals damage over time: Ashen Roast is a Burn that deals Fire DoT of 180% ATK
  at the start of each of the enemy's turns. Fribbels prices a DoT (`DotDamageFunction`), with no CRIT and with its own landing factor.
- **Primitive.** `Battle.dealDot({ attacker, enemy, scaling, hit? })`: `scaling` times the attacker's kernel hit `hit` of ability 'DOT'
  per 100% (`hitScaling` in `fribbelsKernel.ts` now gives the Dot damage function a multiple: the function is linear in it), priced
  against the enemy as it stands (its debuff states weighted, K22), booked as the attacker's 'DOT' damage. Not an attack and not a hit:
  no toughness, no `attackResolved`, no action record; `damageDealt.kind` is 'DOT', so what reacts to an enemy being hit (retaliation,
  counters, tallies: `enemyMechanics.ts` acts only on `kind === undefined`) skips it. At an enemy's turn start its damage is
  unattributed (K35). It counts for the kill credit like any damage (`enemyDefeated.killer`).
- **Modifier flag.** A damage-over-time status carries the game's behavior flag `STAT_DOT` in `ModifierSpec.flags`, with its type flag
  where the data has one (`STAT_DOT_Burn` on a Burn, Ashen Roast included). Every effect that looks for a DoT reads that flag: "an enemy
  suffering from DoT imposed by the wearer" (Solitary Healing, 24003), "every DoT the enemy is afflicted with" (Prisoner in Deep
  Confinement). One representation (local fork, 2026-12-11, framework review JQ #25: a separate `dot` field, from another branch, was
  dropped).
- **Timing.** A kit ticks its DoT from a `turnStart` listener of the enemy; listeners run before the countdown (`Timeline.runTurn`), so
  a DoT whose modifier counts at turn start (`LifeStepMoment ModifierPhase1End`, tick 'turnStart') deals one tick per turn of its
  duration.
- **No landing factor on a tick.** Fribbels' DoT price includes its landing factor min(1, base chance x (1 + EHR) x (1 - Effect RES +
  Effect RES PEN)). The engine counts the debuff that ticks as landed (debuffs always land, or at their own chance as a modifier), so the
  factor would count the chance twice: the kernel reports it per DOT hit (`HitResult.dotLanding`, read while Fribbels prices the hit)
  and `Battle.dealDot` divides it out, state by state (local fork 2026-12-11, framework review JQ #7). For Jiaoqiu's builds against MoC
  enemies the factor is 1 anyway (e.g. 2.144 x 0.7 = 1.50 at 114.4% EHR against 30% Effect RES); a kernel without the field counts 1.
- **Not modelled.** Other DoT kits (Kafka's detonation, Black Swan, Sampo, Guinaifen, Luka): none on the roster. Break DoTs (Burn,
  Shock, Wind Shear, Bleed from a Weakness Break) stay inside the Break DMG price, as before.
- **Tests.** `src/kits/jiaoqiu.test.ts` ("Battle.dealDot", the DoT ticks), `src/kernel/fribbels/jiaoqiu.integration.test.ts` (each tick
  at Fribbels' DOT price).

## Pela and enemy buffs (local fork, 2026-12-11, branch kit-pela)

- **Kit.** `src/kits/pela.ts` (1106, original version only) with Resolution Shines As Pearls of Sweat (`src/equipment/
  resolutionShinesAsPearlsOfSweat.ts`) and Belobog of the Architects (304, a set without behaviour: its one conditional is an Effect Hit
  Rate threshold Fribbels evaluates). Readings and checks PE-C1 to PE-C5: the kit's header and docs/in-game-checks.md.
- **No dispellable enemy buffs.** Her Skill removes 1 buff from its target. The engine holds no enemy buff it knows to be dispellable
  (the only non-debuff modifiers on enemies are stage SPD states, which the stage data does not mark as dispellable; DMG reductions,
  Toughness Protection and stage buffs are not modifiers), so the Skill removes nothing, Wipe Out (B3) and E2 never fire, and the first
  Skill of a stage run warns `stage-not-modelled`. Exact on the enemy profile (no buffs); open design question for stages.
- **Behaviour flags.** Her three DEF reductions (Exposed, the Technique's reduction, the light cone's Ensnare) carry the game's
  `STAT_DefenceDown` flag (`ModifierSpec.flags`, added at the friend-gear merge on acct-integration), so Before the Tutorial
  Mission Starts sees them.

## Energy overflow (local fork, 2026-12-11; kit Saber 1014)

- **Why.** Saber's trace Blessing of the Lake stores the energy a gain could not add because her bar was full ("overflow Energy",
  at most 120, E6 200) and returns it after her Ultimate. Nothing in the engine reported what a gain wasted at the cap.
- **Engine.** `Party.gainEnergy` emits `energyOverflow` {unit, amount} after `energyGained` (or alone when nothing fit): the gain after
  Energy Regeneration Rate (or the fixed amount) minus what was added. A residue under 1e-9 is not an overflow; a unit without
  energy, a downed unit or a gain of 0 emits nothing. No other kit listens, so no result moves (suite unchanged apart from the
  new tests).
- **Game data.** `Avatar_Saber_00_Ability.json` (the Blessing of the Lake modifier): the stored value is the raw change beyond Max
  Energy, read after the regeneration scaling, capped by the trace parameter (120, E6 200), and given back with a fixed add
  `OnAfterSkillUse` of her Ultimate.
- **Saber.** `src/kits/saber.ts`: Core Resonance, Mana Burst (B1: +1 Skill Point and an immediate action, built as a 100% advance),
  the charged Skill test (CR > 0 and 360 <= energy + 8 x CR + 30 x (1 + ERR)), the Enhanced Basic ATK after her Ultimate (Skill
  disabled until used; 1 or 2 enemies standing add an extra AoE part that Fribbels prices only for 1). IN-GAME CHECKs SB-1 to SB-5,
  SB-E6 (docs/in-game-checks.md). Light cone A Thankless Coronation (23045): `src/equipment/aThanklessCoronation.ts`.
- **Tests.** `src/battle/party.test.ts` ("energyOverflow"), `src/kits/saber.test.ts`, `src/equipment/aThanklessCoronation.test.ts`,
  `src/kernel/fribbels/saber.integration.test.ts`, the sweep team `saber_sparkle_robin_hyacine`.

## Character aliases: Caelus runs as Stelle (local fork, 2026-12-10; the user's rule)

- **Why.** The user (2026-12-10): Caelus, the male Trailblazer, needs no code of his own; he runs as Stelle internally and is named
  as the account has him. The game keeps one id per Trailblazer and Path: Caelus 8001 / 8003 / 8005 / 8007 / 8009, Stelle 8002 /
  8004 / 8006 / 8008 / 8010; the kits exist for 8008 (Remembrance) and 8010 (Elation).
- **Data, not code (B2 / B3).** `tools/gamedata/character-aliases.mjs` pairs the ids from AvatarConfig (`AvatarVOTag` playerboy<N> /
  playergirl<N>) and compares, once both ids and the PlayerBoy / PlayerGirl names are written as one token: AvatarConfig,
  AvatarPromotionConfig, AvatarSkillConfig (every skill the character or its trace tree names, per level), AvatarSkillTreeConfig,
  AvatarRankConfig, the memosprite's AvatarServantConfig / AvatarServantSkillConfig rows, AvatarConfigEnhanced, AvatarExRankConfig,
  the character config, its ElationConfig and every ability and modifier it loads. Text hashes compare by their English text (listed,
  not blocking); an animation's normalised time (`WaitAnimState`, moving ranges: time on screen, not action value) is listed, not
  blocking; paths and icons are skipped. It writes `data/character-aliases.json` (`--check` like the other generators); only a pair
  with `same: true` is an alias. At 957e082: 8007 -> 8008 (one Basic ATK animation time, 0.464 vs 0.459) and 8009 -> 8010 are the
  same; 8001 / 8003 / 8005 differ in their ability configs (and SkillComboValueDelta) and are not aliases.
- **What follows the alias** (`src/kits/characterAliases.ts`, `kitCharacter`): the kit (`kitFor`), the kit-options schema and the
  standard build. **What keeps the member's own id:** the account entry (eidolon, ability and trace levels, light cone, relics),
  the kernel unit (Fribbels has both ids with one conditionals function and equal data, its trace ids being each id's own), the
  equipment that names wearers (Fly Into a Pink Tomorrow, the memosprite lists and Cyrene's Chrysos heirs list both ids), and the
  result's `character`. Level tables are not aliased: a table holds the character's own skill and trace ids, which go to Fribbels
  as the unit's locked traces, so a Caelus member needs its own generated table; a test keeps the two ids' tables in step. A team
  may not field both ids of one pair. Tables for 8007 to 8010 exist (2026-12-11; each pair's the same apart from the ids): a
  Trailblazer below the maximum locks their own minor traces; the Elation kit follows B1..B3, the Remembrance kit no major trace,
  neither kit an ability level (`levels-not-modelled` warns). Since then both kits follow every ability level and B1..B3, each
  reading its own id's rows (`lv.table.character`; Remembrance 2026-12-11, Elation 2026-12-12).
- **Tests.** `src/kits/characterAliases.test.ts` (the committed file, the lookups, kit options, the account entry, the one-Trailblazer
  rule, the loader's refusals), `src/kits/characterAliases.generator.test.ts` (the generator on a made-up datamine: what blocks, what
  is listed, `--check`), `src/kernel/fribbels/characterAlias.integration.test.ts` (Fribbels' data per pair; 8007 and 8009 teams
  from an account give the same battle as 8008 / 8010, the kernel sees the Caelus id, the result names him; a standard build).

## Debuffs inflicted and ability uses (local fork, 2026-12-11; Acheron's Talent outside an ally action)

- **Why.** Acheron's Talent counts debuffs "inflicted ... while using their ability", once per ability use. The engine knew only ally
  actions (`actionUsed.debuffed`), so a debuff put on outside one gave nothing: Jiaoqiu's Zone stack when an enemy acts, a Technique's
  debuff at battle entry, Trend of the Universal Market's Burn on the attacking enemy.
- **What the data says** (`Avatar_Acheron_00_Ability.json`, decoded in the `acheron.ts` header): the window opens at ANY unit's skill
  use or inserted ability (`CallBackBefore_OnListenBeforeSkillUse` / `_OnListenInsertAbilityStart`: the once-per-use mark removed,
  `MDF_SkillUseFlag` 1) and closes at its settle, a turn end or a turn's phase 2; debuffs outside it count only during a Technique's
  battle entry (`OnEnterBattleFlag`, set between `CallBackBefore_` and `CallBackAfter_MazeSkillEnterBattle`). The limit is per use.
- **Ability uses.** `AbilityUse { kind, actor, serial }` (src/engine/events.ts): 'action' (each `performAction`; `serial` is the
  action's), 'enemyAction' (each enemy action: `Enemies.act` runs each non-chain action inside `Battle.abilityUse`), 'technique'
  (`Battle.techniqueEntry(member, body)`: a kit wraps its Technique's battle-entry hit and debuffs in it; outside any action, so it
  throws inside one). The innermost use takes the debuffs (`useFrame`): an ally counter inside an enemy's action is its own use, as in
  the game (an inserted ability resets the mark). Enemy-use and Technique serials are their own count: action serials do not move.
- **Events.** `debuffInflicted { enemy, id, source, chance, use?, at }` from `applyDebuff` / `applyRandomDebuff` (and so Imprisonment
  and a Weakness Break's effects), inside or outside a use (`use` left out outside every one). `abilityUseEnded { use, debuffed,
  debuffChance, at }` when an enemy action or a Technique entry ends (an ally action ends with `actionUsed`, unchanged), its debuffs'
  landing chances combined as for actions (K22). `applyDebuff` now fails fast on a NaN, infinite or negative chance.
- **Acheron.** `actionUsed` exactly as before (same order, same K22 shares). `abilityUseEnded`: 'enemyAction' gives the Talent once,
  its knot on the acting enemy (`AcheronPassiveSkillTarget` for a TeamDark actor); 'technique' once per Technique, its knot at once on the
  enemy with the most knots (`AcheronPassiveModifierTarget`). Nothing while she is downed, from any use, an ally's action included
  (`MAvatar_Acheron_00_PassiveUltra` and the enemies' `OnListenDeBuffAdd` are `RemoveWhenCasterDead`; the `actionUsed` path checks it
  too since 2026-12-11, user decision; E2's turn-start stack sits in the same PassiveUltra and needs no check: a downed unit has no
  turn). Her knots leave every enemy when she is downed (`MAvatar_Acheron_00_PassiveFlag01`: `RemoveWhenCasterDead`), waiting
  ones too (`Acheron_LimboTransfer` is in PassiveUltra), and nothing re-adds them; a unit held up by a knockdown guard, a backup or
  negative HP is not dead and keeps them. Readings the data does
  not settle (the Zone's order against the window, how often the battle opens a Technique window, Trend's Burn): `docs/in-game-checks.md`
  "Acheron's Talent outside an ally action".
- **Technique entries in kits.** Acheron (her hit: Along the Passing Shore's Mirage Fizzle), Jiaoqiu (Ashen Roast), Welt (Imprisonment),
  Anaxa (the Wind Weakness; E2's passive implant stays outside), Pela (the DEF cut; PE-C4) and Gallagher (Besotted), the last two wrapped at
  the acct-integration merge (2026-12-11; the other merged kits' Techniques inflict no debuff on enemies). A new kit whose Technique
  inflicts a debuff wraps it the same way (the same `StageAbility_Maze_*` `OnEnterBattle` form). Not a use: a wave's entry (Seared Scent's stacks, E2 / E4
  debuffs on new enemies), a turn start.
- **Effect on results.** None where no debuff comes outside an ally action (the example scenario with techniques off: identical
  runs). With techniques on, Along the Passing Shore on Acheron gives +1 Slashed Dream at battle start, a debuffing Technique (Welt's) +1
  more, and Trend on Fu Xuan +1 per enemy action that hits her; Ultimates re-time (acheronPerCycle.integration.test.ts re-pinned).
- **Tests.** `src/kits/acheronDebuffTrigger.test.ts` (the events, the once-per-use limit, knots, K22, fail fast, Techniques in a run),
  `src/kernel/fribbels/acheronJiaoqiu.integration.test.ts` (3 enemies: one Slashed Dream per enemy action in the Zone).

## Ally Crowd Control (local fork, 2026-12-11; framework job review-fixes, reviews LX #16-17, LU #4 / #18, EV #13, GA #6)

- **Why.** The Monte Carlo's Imprisonment draw (previous section) had no input for the kits that resist or remove Crowd Control, so
  Luocha was Imprisoned at ~3.3x the game's rate (B3 missing), an Imprisoned Evey lost turns although the game makes her immune, and no
  heal freed an ally.
- **What (one primitive set on `Battle`; read only where an enemy Crowd Control would land on an ally, today `imprisonAlly`):**
  1. Crowd Control RES: `addCrowdControlRes(ally, id, value | () => value | undefined)`, sources summed (`crowdControlResOf`). The roll is
     base x (1 + Effect Hit Rate) x (1 - Effect RES) x (1 - Crowd Control RES) (READING CC-1, in-game check CC-1: the game's text names only
     the first two; the data keeps `StatusResistance` per flag apart from `StatusResistanceBase`). A value outside [0, 1] stops the run.
  2. Immunity: `setCrowdControlImmunity(ally, id, flag | () => flag | undefined)` (`isCrowdControlImmune`): a landed roll is resisted.
  3. Debuff blocks: `setDebuffBlock(ally, id, count | undefined)` (`debuffBlocksLeft`): the next `count` landed debuffs are resisted, one
     each (READING CC-2: spent only by a roll that landed, as Aventurine's guard AV-6).
  4. Dispel: `removeEnemyCrowdControl(ally)` (Firewall's path): the Imprisonment goes, its delay stays, the lost turn and the Ultimate come
     back. A kit's "dispels 1 debuff" (LastAdded) calls it: the Imprisonment is the only enemy debuff on an ally kept as an object.
  A landed roll is stopped in this order: Firewall (blocked), immunity, a debuff block, a kit guard (`addCrowdControlGuard`), all resisted
  ones counted in `allyCrowdControlResisted`; the roll is always drawn first, so a resisted one moves no later draw of the seed.
  `BattleResult.allyCrowdControl` = { landed, blocked, resisted, dispelled }.
- **Kits.** Lynx: B2 RES 0.35; E2 a block of 1 on the Survival Response holder (cleared with it); the Ultimate dispels every ally before
  its heal. Luocha: B3 RES 0.7; B1 dispels the Skill's target (manual and automatic) first. Gallagher: E2 dispels the Skill's target
  before the RES buff. Evernight: Evey always immune; Evernight immune at 16+ Memoria (reaching it dispels her) and in Darkest Riddle;
  the Dream's Crowd Control gate is gone (both are immune whenever it is readied). Aventurine: unchanged (guard after the roll, AV-6).
- **Expected value.** Unchanged: nothing lands on allies there, so no primitive is read (framework scenarios byte-identical).
- **Tests.** `src/battle/allyImprisonment.test.ts` ("ally Crowd Control"), the kits' tests (Lynx, Luocha, Gallagher, Evernight),
  `src/battle/globalPassives.test.ts` (the result's counts).

## A hit's Weakness Break Efficiency is its dealer's (local fork, 2026-12-11; framework review EV #26)

- **Why.** The runner multiplied an attack's toughness by 1 + the kernel's `stats.breakEfficiency`, which is the PRIMARY entity's
  (Fribbels' entity 0). A memosprite's own Break Efficiency (Evernight E4: `StanceBreakAddedRatio` 0.25 on every ally servant, 0.5 on
  Evey; Fribbels `TargetTag.Memosprite`) never reached its hits; the Evernight kit injected 0.25 on Evey's hits as a stopgap (0.25 of
  0.5) and a teammate's memosprite got nothing.
- **What.** The kernel reports each priced hit's Break Efficiency: Fribbels' action- plus hit-level `BREAK_EFFICIENCY_BOOST` of the
  hit's `sourceEntityIndex`, read while the hit is priced (`HitResult.breakEfficiency`). `Battle.attack` multiplies each part's toughness
  by 1 + its kernel hit's value, falling back to `stats.breakEfficiency` for a hit without one (fake kernels, unprobed damage functions).
  Parts are summed per value in order, so an attack whose hits share one value removes exactly base x (1 + it) as before. Debuff-state
  mixes take the weighted mean. The Evernight injection is gone.
- **Memosprite kits checked** (Fribbels' memosprite entities: Aglaea, Castorice, Cyrene, Evernight, Hyacine, Robin Summeretto, Trailblazer
  (Remembrance)): only Evernight has a memosprite-only Break Efficiency buff; team-wide ones (Ruan Mei's Overtone) reach both entities,
  so no framework scenario moved (49 byte-identical). A hit-level Break Efficiency buff (Feixiao's Ultimate, not ported) now reaches
  its hits too.
- **Tests.** `src/kernel/fribbels/memospriteBreakEfficiency.integration.test.ts`, `src/battle/toughness.test.ts` ("each part by its
  kernel hit's own Break Efficiency"), `src/kits/evernight.test.ts` (E4).

## Departed allies take no action (local fork, 2026-12-11; framework job review-fixes, topic E1)

- **Data.** Phainon's transformation puts `MAvatar_Phainon_00_Ultra_TeamStealth` on the teammates and their battle events:
  `AttachEntityDeparted` with the config group `MuteEntityAction`, which GameCoreConstValue's `DepartedConfigGroups` defines as
  `{ HideEntity: true, MuteEntityAction: true }`. A departed unit takes no action, inserted ones (an automatic Skill, a triggered
  Follow-Up ATK) included. Luocha's automatic Skill is a `TurnInsertAbility` whose `AbortBehaviorFlags` are STAT_CTRL / DisableAction.
- **Built.** The departed state lives on the battle (`Battle.setDeparted` / `isDeparted`; `allyAbilities.setDeparted` delegates; event
  `allyDeparted`). Kits whose abilities run outside their own turn check it and drop the trigger: Luocha's automatic Skill (no cooldown; his
  Zone insert cannot be pending while he is away: his flowers come only from his own actions), Aventurine's Follow-Up (Blind Bet kept;
  the next gain checks again), Tribbie's Talent (no Follow-Up and the ally's one is not used up), Herta's Talent, Archer's Talent, Rin's
  Joint ATK, Acheron's Affinitive Follow-Up. `performAction` stops the run before the body when a departed unit acts anyway, with the
  departing kit's hint (Phainon: hold the rules with `<phainon>.transformed`), so a kit that misses the check fails loudly. Turn-based
  actions need nothing: departed units are suspended (Phainon's kit).
- **READING DEP-1 (IN-GAME CHECK DEP-1).** An insert triggered while its unit is departed is dropped, not queued until it returns (the
  data does not say whether `MuteEntityAction` aborts it like DisableAction or holds it like `DisableActionInsertMark`).
- **Result shares (topic E2).** A member's share is its damage over the sum of the members' damage, the same numbers (`result/build.ts`
  `shareDenominator`); dividing by the run's total (the same hits added in cycle order) gave 1.0000000000000004 for a member dealing
  everything and broke the result schema. Damage booked to an enemy that is not a finite number of 0 or more stops the battle
  (`Battle.recordDamage`, fail fast).

## Enemy profiles

JSON, modelled on hsr-simulator's format: level, HP, ATK, DEF, SPD, toughness, RES per element, and an
attack list (multiplier × ATK, target type single/blast/bounce, debuffs, energy given, priority).
v1 ships one generic MoC-level profile. Real stage bosses (summons, phases) are roadmap items that reuse
the same schema plus a behaviour module where needed. Enemy stats source: the Dimbreath datamine used by Fribbels.

### Step 5 decisions (Smitty, 2026-11-12)

| # | Topic | Decision |
|---|---|---|
| E1 | Generic enemy SPD | 158.4, the median floor 12 elite and boss over the last 8 Memory of Chaos periods |
| E2 | Generic enemy attacks | A repeating loop: single-target 250% ATK, single-target 250% ATK, AoE 300% ATK. Each gives 10 energy to an ally it hits |
| E3 | Several enemies | Every enemy is a full copy with its own turns and attacks, so the 3- and 5-enemy runs take more hits and gain more energy |

The profile is `data/enemies/generic-moc.json`; its format is `schema/enemy-profile.schema.json`
(version 1, approved by Smitty 2026-11-12). The profile orders attacks with a `pattern` list where
hsr-simulator uses a `priority` number, because E2 needs a fixed order.

What the prior work does here (read 2026-11-12):

- **srsim** (approach only, no code used): one "dummy" enemy on the game's base stats (ATK 18, DEF 210,
  SPD 100 before level scaling, which is 132 at level 86+). Its attack is a scenario setting: none by default,
  or one of single / blast / bounce / AoE with a damage percent, hit count and energy, repeated every turn.
- **hsr-simulator** (MIT): enemy JSON with an attack list. Each turn the enemy uses its highest-priority usable
  attack; `requires_buff` allows charge sequences; elites can act twice per turn. Targets are drawn at random
  by aggro. Its shipped enemies are test dummies.
- **Fribbels:** no enemy turns. **Prydwen:** its calculation rules could not be retrieved.

Neither simulator models a typical Memory of Chaos enemy, so E1 and E2 rest on the game data below.

From the game data (`DimbreathBot/TurnBasedGameData` at `fe15a954eb`, tagged 4.7.0; an enemy stat is
template base × per-enemy ratio × elite-group ratio × level ratio). Re-run with
`node tools/gamedata/fetch.mjs fe15a954eb` then `node tools/gamedata/moc-enemies.mjs`:

- Floor 12 stages are level 95. Every floor 12 enemy in the current period, the two before it and the next
  one has ATK 625.5 (base 18 × 34.75065) and DEF 1150. Older periods had a higher elite-group ratio: 656.8
  (Duty Action, Academy Ghost Story) and 688.1 (the three before those).
- Floor 12 SPD over the 9 newest periods in the data (Breached Nest through the upcoming Echo of Darkness):
  elites 132 ×7, 145 ×1, 158 ×14, 174 ×7, 190 ×8, 227 ×1; bosses mostly 158, up to 264. Median 158.4 for both.
  E1 was decided on the 8 periods up to the current one, where the median is the same. The current period is
  fast (bosses 238 and 264).
- Energy given to a target: 10 for most single-target, blast and sweep skills; 10 to 20 for AoE; 5 per
  bounce hit.
- First skill parameter, read as the ATK multiplier (an inference, the descriptions give no numbers):
  single-target mostly 2.5 to 3.5, AoE mostly 2.5 to 3.5 with "massive" ones at 5, blast about 2.5 main and
  1.8 to 2 adjacent.
- Base aggro matches the guides below; Elation is 4. Memosprites: Netherwing, Little Ica, Demiurge, Summer
  Songbirds and Mem are 4; Garmentmaker and Evey are 5.

Earlier findings these build on:

- **Base aggro:** Hunt / Erudition 3; Harmony / Nihility / Abundance / Remembrance 4; Destruction 5;
  Preservation 6. Aggro = base × (1 + modifier); chance to be hit = own aggro ÷ team total. Each memosprite
  has its own base aggro. ([HoYoLAB 3.0 mechanics guide](https://www.hoyolab.com/article/36700608),
  [KQM beginner guide](https://hsr.keqingmains.com/misc/beginner-guide))
- **Damage taken:** DEF multiplier = 1 − DEF ÷ (DEF + 200 + 10 × attacker level).
  ([Prydwen damage formula](https://www.prydwen.gg/star-rail/guides/damage-formula))
- **Enemy level:** 95, Fribbels' default (`vendor/hsr-optimizer/src/lib/optimization/defaultForm.ts`).
  Enemy DEF = 200 + 10 × level (HoYoLAB guide above).
- **Enemy SPD tiers:** 110 basic, 132 most elites and bosses, 158 many, 190 some.
  ([HoYoLAB](https://www.hoyolab.com/article/33674443), written for level 90)
- **Profile format reference:** hsr-simulator's `data/enemies/*.json`: level, HP, ATK, DEF, SPD, toughness,
  RES per element, and attacks with multiplier, target type (single / blast / bounce), hits, priority,
  debuffs, energy given. Its two files are test dummies, not real stage numbers.

For step 7, the current period's rule text (Game8, read 2026-11-11): an ally gains 5 Punchlines on using
their Ultimate; at the start of each cycle Aha takes an extra turn counted at a fixed 20 Punchlines, which
does not consume Punchlines. Runs 2026-11-02 to 2026-12-14.

**Settled by Smitty 2026-11-16** (in-game text: "When an ally target uses their Ultimate, they gain 5 Punchlines. At the start of each Cycle, Aha immediately gains 1 extra turn with a fixed 20 Punchlines taken into account. This turn does not consume Punchlines."): Punchlines and Aha's turn are the Elation path's mechanic (the period's banner is Aha with three Elation characters). For teams with no Elation character the period changes nothing, so the module is a documented no-op for them; a team with an Elation character stops with an error naming it until Elation is modelled.

## Step 6 notes (2026-11-12, in progress)

**Kit text source.** `node tools/gamedata/kit-text.mjs <characterId>` prints a character's in-game English
text from the 4.7.0 game data: abilities with their numbers at the relevant levels, traces, eidolons and the
Affinitive Eidolon. This is the text kits are transcribed from. Game text is not committed to this repo.

**Acheron (1308), read from that output:**

- Basic ATK: 100% ATK single (110% at E3), +1 skill point. She has no energy; the Ultimate needs 9 Slashed Dream.
- Skill: −1 skill point, +1 Slashed Dream, 1 Crimson Knot on the target, 160% main and 60% adjacent.
- Ultimate: 3 Rainblades (24% single each; each removes up to 3 Crimson Knots from the target and then deals
  15% to all enemies, plus 15% per knot removed, up to 60%), then Stygian Resurge (120% to all enemies, removes
  all knots). During it, all enemies have −20% all-type RES.
- Talent: when any unit inflicts a debuff during an ability, +1 Slashed Dream and 1 Crimson Knot, once per
  ability use. With several debuffed targets the knot goes to the enemy with the most knots.
- Technique: 200% ATK to all enemies at the start of each wave. Quadrivalent Ascendance: after the Ultimate,
  +1 Slashed Dream and 1 Crimson Knot on a random enemy.
- Traces: Red Oni (starts with 5 Slashed Dream and 5 Crimson Knots on a random enemy; overflow becomes
  Quadrivalent Ascendance, up to 3). The Abyss (1 or 2 other Nihility allies: Basic, Skill and Ultimate DMG ×1.15
  or ×1.60). Thunder Core (+30% DMG per Rainblade that hits a knotted target, 3 stacks, 3 turns; Stygian Resurge
  adds 6 hits of 25% on random enemies, counted as Ultimate DMG).
- E1 +18% CRIT Rate against debuffed enemies. E2 The Abyss needs one fewer Nihility ally; at her turn start
  +1 Slashed Dream and 1 knot on the enemy with the most. E4 enemies entering combat are inflicted with 8% more
  Ultimate DMG taken; this is a debuff on every enemy, so from E4 her E1 is always active. E6 +20% RES PEN for
  Ultimate DMG; Basic and Skill count as Ultimate DMG.
- Affinitive Eidolon: after a teammate attacks an enemy that has Crimson Knot, a follow-up of 300% to all
  enemies then 6 hits of 80% on random enemies, +1 Slashed Dream and 1 knot on the enemy with the most. Counts
  as Ultimate DMG, The Abyss applies, at most once per turn, resetting at the start of Acheron's turn.

**Step 6 decisions (Smitty, 2026-11-12):**

| # | Topic | Decision |
|---|---|---|
| K1 | Debuffs and marks | Kept per enemy, as in the game (and as srsim and hsr-simulator do). They are modifiers on the enemy's timeline unit |
| K2 | Stacks placed on "a random enemy" | Go on the primary target. A player aims at the enemy that got them and the generic enemies are identical, so this reproduces real play. Random *damage* hits (Thunder Core, the Affinitive Eidolon's bounces) still split evenly across enemies, as Fribbels does |
| K3 | Primary target | The middle enemy, with the others at its sides. A blast hits 3 of 3 or 3 of 5 |

**Decisions for the rest of the build (Smitty, 2026-11-12):**

| # | Topic | Decision |
|---|---|---|
| K4 | Light cones and relic sets | Each is a small equipment module with the same hook style as a kit: it subscribes to events and supplies its own Fribbels conditional values for the wearer, as attacker and as teammate. Character kits stop supplying light cone conditionals |
| K5 | Scanned relics | The scanned relic objects go to Fribbels as they are in the file and its own importer reads them. A Reliquary Archiver file writes each substat's exact value (and `count` / `step`, which Fribbels uses to rebuild the roll split and check the value, not to recompute SPD), so SPD is exact. Fribbels does replace rounded non-SPD substats with the exact roll sum (6.4% CRIT Rate becomes 6.48%), never SPD An HSR-Scanner file carries the rounded-down SPD the game shows; it is used as is and the result carries a warning that SPD may be understated |
| K6 | Summons and memosprites | Two kinds, both run by the owner's kit and not by the team policy, with damage asked from the kernel as the owner's. An untargetable summon (Lightning-Lord) is a timeline unit with its own SPD and no HP or aggro. A memosprite is a timeline unit plus a party member with its own HP and aggro |
| K7 | Weakness break | Modelled in a reduced form: a toughness bar per enemy, toughness damage on each attack part, and on break the kernel's Break DMG, the break delay and the broken state until recovery. The element-specific break effects (damage over time, Imprisonment, Entanglement, Freeze) are left out |
| K8 | Results report | A `nousr-result` JSON with its own schema, to be drafted for Smitty's review as the scenario format was: per team and enemy count the total, per cycle, per member, the action log and downed allies. Plus a plain table on the command line |
| K9 | Pela and Jiaoqiu | After the build-order roster, not in this pass |
| K10 | Enemy HP (2026-11-13) | Each enemy tracks max HP and current HP; every hit lowers current HP. Enemies still never die (S6): HP may go below 0 and nothing reacts to it, so kills, phases and multi-stage fights later add a rule at 0, not new state. "Highest HP" effects (Tribbie's Zone) read current HP. The generic profile gets a sourced max HP |
| K7b | Break scope (2026-11-13) | K7 also models the element break effects that change timing: Quantum and Imaginary extra delay scaled by (1 + Break Effect), Imprisonment's SPD reduction and Freeze's skipped turn. Damage over time (Bleed, Burn, Shock, Wind Shear, Entanglement's damage) stays out. srsim and hsr-simulator implement all seven element effects. Because of what is left out, results are only valid for the v1 roster's teams; README.md says so prominently, and lifting that limit (modelling everything) is a goal, since the simulator is meant to be usable by other people without much effort |
| K12 | Generic enemy stats (2026-11-13) | Max HP 2,904,993 and toughness 480 (internal units): the floor 12 elite medians over the last 9 periods (`node tools/gamedata/moc-enemies.mjs`). Bosses: HP median 8,510,721, toughness 600 |
| K13 | Kit versions (2026-11-13) | Each kit lists the ability versions it implements; a scenario naming another version stops with an error. Silver Wolf and Welt are written for version 1 (Nova Flare) |
| K14 | Standard build (2026-11-13) | Deterministic and static, KQMS-style (after KQM's Genshin standard; KQM publishes no Star Rail one): 24 fixed rolls (2 on each of the 12 substat types) plus 24 distributed rolls, every roll at its average value, at most 2 distributed rolls of a stat per relic whose main stat is not that stat. The same build in every team; no search or optimizer. Prior work: hsr-simulator uses a fixed 50-roll total with hand-set SPD; Fribbels' 100% benchmark is a search over a team and a typed-in SPD; Prydwen's method could not be read |
| K14b | Standard build files (2026-11-13) | NouSR ships one small file per character with its standard build's sets, main stats and the split of the 24 distributed rolls (the SPD count is a starting point: K32 re-solves it at load), drafted from Fribbels' preset and reviewed by Smitty, so every choice is visible. A scenario can switch a standard member's main stats (for example CRIT Rate or CRIT DMG body), so one character can be compared across main-stat choices. That is a scenario schema addition, drafted for Smitty's review before it is built |
| K14c | Standard-build override (2026-11-13) | A scenario member on `"standard"` relics may carry `standard_build` with `main_stats` (any of Body, Feet, Planar Sphere, Link Rope) and optionally `distributed` (a whole 24-roll split). A bare main-stat swap re-splits automatically by one published rule: rolls above the new cap move to the next stat in that character file's priority order. The run result echoes the split it actually used. An explicit `distributed` overrides the rule; a split that breaks the total or a cap is an error, never silently fixed. Sets are not overridable in v1. Draft: `docs/proposals/scenario-standard-build-override.md` (to be updated to this rule) |
| K14d | Standard-build roll values (2026-11-13) | `BenchmarkBuild` gains two optional fields, roll quality and SPD roll value, which Fribbels' stat simulation already accepts. Standard builds set K14's averages (quality 0.9, SPD 2.3 per roll); anything that does not set them keeps today's high-roll defaults (1.0, 2.6) |
| K14e | SPD in standard builds (2026-11-13) | Each standard-build file declares a SPD target with its reason (a breakpoint, a set threshold, or none); K32 solves the roll count for the member's light cone at load. SPD rolls may pass the KQMS cap only as far as needed to reach it; every other stat keeps KQMS rules. KQMS was written for Genshin, which has no SPD stat; Fribbels also allocates SPD first to a target and only soft-penalizes it (`benchmarks.md:80-107`). Evidence: Smitty's Cyrene is 192 SPD out of combat, while strict KQMS caps top out at 162.6. Targets set with Smitty 2026-11-13: Cyrene 180 (her trace and Fribbels' breakpoint), Hyacine 200 (her Tempestuous Halt trace and Fribbels' breakpoint), most others 133.34 (two turns in cycle 1), Tribbie none, Castorice a ceiling under 95 |
| K15 | Ability and trace levels (2026-11-13) | A member's ability levels and traces come from the scan by default, and a scenario can override them per member with any legal value: for example a character's current state or fully built. Never a blocker as long as the values are legal for that character. Scenario schema addition, drafted for Smitty's review before it is built |
| K15a | Ability-level buffs (2026-11-13) | Option A: Fribbels applies level-dependent buffs at max level only (its ability helper is keyed on eidolon, `conditionalUtils.ts:36-40`). For a member below max, the kit switches Fribbels' copy of that buff off and supplies the level-scaled value itself, from the game data's per-level tables, through one generic kernel feature for injected buffs. Minor traces switch off through Fribbels' trace-override list; major traces and attack multipliers are kit-side. Proposal: `docs/proposals/scenario-ability-trace-levels.md`. **Mechanism (2026-11-13): delta injection.** Fribbels' switch stays on and NouSR injects the difference between the right level's value and the max-level value Fribbels applied (for a level-1 Cyrene Zone: +12% - 24% = -12%). Exact for every additive stat on the roster (DMG%, CRIT Rate, CRIT DMG, RES PEN, DEF PEN, Vulnerability, True DMG, ATK%, HP%), and safe where one switch gates several effects or there is no switch (Acheron's talent RES PEN). Verified: an injected buff matches Fribbels' own to 6 decimals on every ability (Acheron with a Cyrene teammate) |
| K16 | Jing Yuan E6 (2026-11-13) | Vulnerable stacks build hit by hit, as the text says: each Lightning-Lord hit sees the stacks earlier hits left on its target (`E6_VULNERABILITY_RAMP` in `src/kits/jingYuan.ts`). Fribbels gives every hit all 3 stacks, which overstates E6 |
| K17 | Enemies hit by random hits (2026-11-13) | Effects that count "per enemy hit" use the expected number of distinct enemies an action hits, not every enemy a random-target attack could reach (for 3 random hits on 5 enemies: 5 x (1 - (4/5)^3) = 2.44, not 5). Affects Tribbie's Zone instances and Pebble energy, Eternal Calculus's stacks and its 3-enemy SPD buff |
| K14f | Swapping SPD boots away (2026-11-13) | Option A: a standard-build override that changes the Feet main stat leaves the distributed rolls as they are, runs at the resulting SPD, and reports in the run result that the SPD target was missed (by how much). SPD is never re-solved silently. **Superseded in part by K32 (2026-11-15):** the loader now re-solves SPD for the actual main stats and says so in the echo (`spdSolved`), so a Feet swap no longer misses unless no roll count reaches the target (then `spd-target-missed` as described here); an explicit `distributed` is still taken as given and still warns. **Confirmed by Smitty 2026-11-16:** keep re-solving; a user who wants "swap boots and lose the speed" gives the split explicitly |
| K18 | Schema drafts approved (2026-11-13) | Smitty approved `schema/standard-build.schema.json` with the 14 files in `data/standard-builds/`, the override proposal (`docs/proposals/scenario-standard-build-override.md`, with K14c's re-split rule) and the levels proposal (`docs/proposals/scenario-ability-trace-levels.md`) |
| K19 | Warnings are structured (2026-11-13) | Every run warning carries a severity, a short stable code (e.g. `spd-target-missed`, `undecided-tie`, `spd-may-be-understated`), the message, and where it applies (team, enemy count, member). Front ends render them: the CLI in red with a warning sign, a web UI as a warning box. Part of the results format (K8) |
| K20 | Level data in the repo (2026-11-13) | Ability max levels, per-level values (1 to 15) and trace lists are extracted by a script from the game data into a small committed file under `data/`, regenerated when the game version changes. Numbers only, no game text. Users need no game-data download |
| K21 | Thresholds on random-hit counts (2026-11-13) | A buff that needs "N or more enemies hit" is applied scaled by the chance the condition holds (P(N or more) x the buff), the expected value of the buff itself, with no cliff. First case: Eternal Calculus's SPD buff |
| K22 | Random-target debuffs (2026-11-14) | A debuff from a random-target hit is present on each enemy with the chance it landed there (expected value), not on every enemy the hit could reach. Debuff counts become expected values; thresholds on them use K21's scaled form; "once per action" triggers use the chance. Silver Wolf's random Bug is each of ATK, DEF and SPD at 1/3. Affects Silver Wolf, Welt's Skill slow, Along the Passing Shore on bounces, and every debuff consumer (Acheron's talent, Pioneer Diver, Good Night and Sleep Well, Silver Wolf E1/E4/E6) |
| K23 | Extra hits for teammates (2026-11-14) | A damage request can carry extra Additional DMG hits. A kit hands one to a teammate through its teammate state, and it is priced in that teammate's own request (the teammate's ATK, crits, element and buffs). First use: Dan Heng • Permansor Terrae's Bondmate Additional DMG (enhanced Souldragon, Sublimity, E6), which Fribbels does not price. Built 2026-11-14: Fribbels builds all hits in one pass inside `generateContext`, so the adapter adds the extra hit through Fribbels' own per-character `actionModifiers` hook (the extension point its Hidden Shadow light cone uses), for one synchronous call, restored afterwards, and reports it as ability `EXTRA`. Priced exactly as Fribbels' own Additional hits (tested against Pela with Hidden Shadow and Tribbie's Zone) **Local fork, 2026-12-04:** (1) an extra hit can also be Elation DMG (`damageType: 'ELATION'`, its Elation multiple and Punchline; built as Fribbels' Pearl builds her procs), priced on the receiving member's Elation stats; matches Fribbels' own Elation hits (Pearl's proc, her proc on an ally's Elation Skill, her Imagenate hit) exactly. First use: Pearl's procs and her Aesthetic Archetype's Ice Elation DMG. (2) An extra hit of another element than its attacker's is priced against the enemy's weakness to its own element: the battle asks the kernel once more with `elementalWeak` flipped and takes only those hits from that answer. (3) `Battle.kernelHits(attacker, ability, enemy?)` exposes the hit list (Yao Guang's Great Boon). (4) Equipment modules' attacker and teammate states can carry `injectedBuffs` (K15a), merged as a kit's (a teammate's only when aimed at the team): Flowing Nightglow's Cadenza DMG on the wearer, Dreamlit Actor's CRIT DMG on the allies that are not the ability's target. **Local fork, 2026-12-11:** (5) an equipment module's attacker state can carry `extraHits` for the wearer's own requests (listed before the teammates', found by `Battle.extraHitIndex`). (6) An Additional extra hit with `source: 'memosprite'` is dealt by the attacker's memosprite: Fribbels' `sourceEntity` is the character's memosprite entity (its buffs and CRIT) and `scalingEntity` the primary entity (the stat it scales on); a character without exactly one of each in Fribbels' `entityDefinition` is refused. First use: Long May Rainbows Adorn the Sky's Additional DMG (dealt by Little Ica, 250% (S1) of the HP the team lost; the part's multiple is that amount / Hyacine's HP, so the base is the amount and Ica's buffs apply) |
| K24 | Break effects are debuffs (2026-11-14) | Each break effect NouSR models (Entanglement and Imprisonment delays, Imprisonment's slow, Freeze) counts as a debuff while it lasts, and one shared Imprisoned state serves both a break and Welt. Damage over time stays out (K7b) |
| K25 | Netherwing burn or hold (2026-11-15) | Both are modelled and the user picks per scenario: burn (Breath into the finisher on Netherwing's first turn, what the game's auto-battle does, the default) or hold (Breath only above 25% HP until a chosen turn 2 or 3, Claw Splits the Veil on held turns with no HP above 25%, finish on that turn). Built as Castorice's `finishOnTurn`, set from a scenario with `kit_options.netherwing_finish_turn` (K27). Purpose: the experiment under "Planned experiments" |
| K26 | Demiurge's order (2026-11-15) | Demiurge's choice turns follow a user-set order (an ally key per Ode, or attack), as part of the rotation, e.g. Hyacine, Castorice, Robin (never Cyrene herself: the Ode cannot target her, settled 2026-11-15). Every option like this has a finite, schema-declared domain so the optimizer can search it. Scenario field `kit_options.demiurge_order` / `after_order` (K27); the order's default (every other member in party order, then attack) is a placeholder that raises `kit-option-default-used`, to be replaced by a priority derived from runs before anyone outside the private beta relies on it; running past the list raises `kit-option-list-exhausted` |
| K27 | Kit options (2026-11-15) | A scenario member may carry `kit_options`, checked against `schema/kit-options/<character id>.schema.json` (`src/scenario/kitOptions.ts`). Every option has a finite domain and a default, enforced by a test, so an optimizer enumerates any kit's options from its schema; values naming members are checked against the team (`x-nousr-domain`; `exclude_self: true` also refuses the member's own key, which Cyrene's `demiurge_order` uses). Kits take them through `RegisteredKit.configure`; the run result echoes the options used and which were defaulted. Parallel search needs nothing more; branching on shared prefixes later needs kit state that can be snapshotted (kit state lives in closures today). Proposal: `docs/proposals/scenario-kit-options.md` |
| K28 | Anaxa's weaknesses (2026-11-15) | His kit counts each enemy's weakness types itself, as expected values, starting from the scenario's setting (S5): his implants and Sublimation raise the count, which drives Qualitative Disclosure, Qualitative Shift and The Great Cosmic Enterprise. Teammates' RES and toughness keep the scenario's list (a documented approximation). Under the default `"all"` every enemy has 7 types from the start, so default runs are unaffected. Per-enemy weaknesses in the engine are a roadmap item. hsr-simulator implements them per enemy. **(local fork, 2026-12-09, user decision):** implants and Sublimation now count for every attacker's toughness ("Applied Weaknesses"); RES keeps the enemy's own list (the data gives no RES change). **(2026-12-11, user ruling):** the count reads every applied Weakness, other kits' too (Silver Wolf's implant), for every wearer ("Applied Weaknesses", "Weakness counts") |
| K29 | Enemy Control RES (2026-11-15) | Enemies are entities built from a template, as characters are (real bosses later: a template plus a behaviour module, like a kit). The enemy profile gains `control_res` (a fraction, the game data's `STAT_CTRL`; optional, 0 when left out); the generic enemy has 0, since floor 12 Elites have none (Computed: 0 of 22 Elites over the last 9 periods; 9 of 13 bosses have 0.5, 1 has 1.0). So Anaxa's Sublimation stops the generic enemy from acting: its next turn passes (`Enemies.skipNextTurn`, no thaw advance). **Superseded 2026-12-07:** Sublimation ends at the start of the enemy's turn, before its action (data `MAvatar_Anaxa_00_UltraDebuff` `OnPhase1` `RemoveSelfModifier`; the J3 recording shows every enemy acting after his Ultimate), so the kit skips no turn; `skipNextTurn` stays as an engine primitive with no caller (`anaxa.ts` header, SUBLIMATION ENDS BEFORE THE ACTION) |
| K30 | The Herta's aim (2026-11-15) | Her Enhanced Skill aims at the enemy with the most Interpretation, ties to the middle enemy; her other actions and her teammates keep the middle (K3). Every generic enemy is Elite-level, so the Ultimate's rearrangement changes nothing. Choosing Basic ATK over her Skill in Skill Point-heavy teams is the team policy's job (`team.skill_points` conditions); planning Skill Points ahead is an optimizer item |
| K31 | Techniques per member (2026-11-15) | Every member's pre-fight Technique has its own switch: a scenario member's `technique` (true/false) overrides `battle.start.techniques`, which stays the default for everyone. Every kit's technique honours it, and the optimizer can search it (some niche teams skip a technique). Hyacine's Technique is modelled: at battle start all allies healed 30% of her Max HP + 600, and all allies +20% Max HP for 2 turns (numbered K31 because the Herta/Anaxa branch uses K28-K30). **Built 2026-11-15:** `technique` on a member, resolved at load (`Member.technique`, `techniqueGiven`), `MemberSetup.technique`, echoed per member in the run result (`techniques`); Hyacine heals characters first (an overheal at full HP, counted in her tally), then Max HP +20% as a timeline modifier on each, counted by that ally's own turns, injected into the kernel as HP% (five in-game checks in `docs/in-game-checks.md` item 7) |
| K32 | Standard-build SPD solved at load (2026-11-15) | A standard build file states its SPD target, and the loader works out the fewest distributed SPD rolls that reach it with the member's actual light cone and main stats (K14e's rule, applied at load instead of written into the file); the rolls that frees or needs move along the file's `distributed.priority` (K14c's re-split rule). So the default build always fits the light cone equipped (Cyrene with This Love, Forever: 10 SPD rolls; with a light cone without SPD: about 18). A target out of reach runs with the `spd-target-missed` warning (K14f). The run result echoes the split used. Found because Cyrene's file had 18 SPD rolls computed without her light cone and was refused |
| K33 | Results format and CLI (2026-11-16) | The MVP deliverable. `nousr run` prints human-readable tables to stdout and writes a `nousr-result` JSON with `-o/--out` (or prints it with `--json`); warnings go to stderr. The JSON strictly follows `schema/result.schema.json` (version 1, the draft in `docs/proposals/results-format.md` with its recommended options, locked), so a later web viewer can read result files as a read-only data source. Kept headless and decoupled: no UI in the core |
| K34 | How the CLI runs (2026-11-16) | Option A: bundled with Vite (already installed with the test runner; now a direct devDependency) into `dist/cli.js` by `npm run build`, run with plain Node. Spike (Computed 2026-11-16): the bundle loads Fribbels and gives exactly the numbers the test path gives. Data files are read from the repository at run time through `src/paths.ts` (repo root found by walking up to the `nousr` package.json) |
| K35 | Reaction damage in the action log (Smitty, 2026-11-16) | Damage a unit books in reaction to an action (Tribbie's Zone Additional DMG, a reaction to that reaction) is credited to the action that set it off, so the log's damage sums to the run's total; per-member and per-ability totals do not change. A follow-up a listener performs is its own action with its own line. Damage with no triggering action (a Technique at battle start, a reaction to an enemy's turn) is the run's optional `unattributed` number, left out of the file when zero |
| K36 | Rules with a downed target are skipped (Smitty, 2026-11-16) | A policy rule whose `target` is downed or not on the field does not apply, exactly like an unmet condition, and the next rule is tried; if none applies the "no rule applies" error stands (S4). It is general policy evaluation, not per kit, so scenarios need no `hp_share` guard on targeted rules |
| K37 | Actions inserted at battle entry (local fork, 2026-12-06) | The game queues some battle-start actions (`TurnInsertAction` from an `OnEnterBattle` callback): Dan Heng • Permansor Terrae's Technique Skill. `Battle.insertAtBattleStart(body)`, called from a kit's `onBattleStart`, runs the body after every member's `onBattleStart` (so after every battle-start effect modelled there) and before the first Ultimate window and turn, in queue order; the body performs its own action. It is not a turn (no gauge, no turn events). Yao Guang's Technique Skill still runs inside her `onBattleStart`; their order is an in-game check (docs/in-game-checks.md, DH-T3) |
| K11 | Multi-hit pricing (2026-11-13) | The kernel returns damage per hit, not one number per ability, and a kit says which hit each attack part is. One reference multiple per ability gave every hit a blended rate wherever hits get different buffs (Tribbie's E6 follow-up came out at 0.689 of the correct total on 3 enemies) |

K4, K6 and K7 were agreed before the prior-work check on them had come back; anything in srsim, hsr-simulator or
Fribbels that contradicts them goes back to Smitty. The exact break rules for K7 (toughness formula, delay,
recovery) are taken from sources at build time, not from memory.

Why K5 matters: a 5-star SPD substat roll is 2.0, 2.3 or 2.6 (`vendor/hsr-optimizer/src/lib/constants/constants.ts`,
`SubStatValues`) and the game shows the sum rounded down, so one relic can hide just under 1 SPD. Fribbels marks
HSR-Scanner as `speedVerified: false` and Reliquary Archiver as `speedVerified: true`
(`vendor/hsr-optimizer/src/lib/importer/importConfig.ts`).

Also agreed 2026-11-12: the five timeline rules under "Open questions" stay as implemented; the HP and enemy-turn
rules stay as implemented while each is checked against a source; technique damage stays out; the schema `$id`
waits for a publication address. Still open: what Aha's extra turn does (step 7, needs the full rule text).

**Settled in game (Smitty, 2026-11-15):** Thunder Core's +30% does not apply to the Rainblade that grants it. Implemented as
"from the next hit on", so the first Rainblade is unbuffed and its Crimson Knot detonation is buffed. Fribbels
assumes all three stacks for the whole Ultimate.

**Technique hits (local fork, 2026-12-07):** `Battle.techniqueAttack` deals a Technique's wave-start hit outside any action and emits
`techniqueAttack` (Archer's Talent reacts to it). Used by the Trailblazer (Remembrance), priced on her Basic ATK request per 100% ATK.

**Action-scoped DMG factor (local fork, 2026-12-08):** `Battle.scaleActionDamage(factor, attacker?)`, called inside an action's body,
multiplies the multiples of every `attack` by that unit (default the actor) credited to the action: its body and the bare attacks its
`actionUsed` listeners book (another kit's proc dealt as that unit), not nested actions, True / flat DMG or Break DMG; read at each attack.
The game's pattern "modifier on the attacker for the ability's span, `OnBeforeHitAll` -> `ModifyDamageData`" (`OnBeforeHitAll` fires on
the owner's own hits, whoever's ability made them). Used by Silver Wolf LV.999's Enhanced Basic ATK (SW4, framework ledger 98).

**Not modelled yet:** the 200% ATK hit of Acheron's technique (Fribbels has no number for technique damage);
the technique's Quadrivalent Ascendance stack is modelled.
**(local fork, 2026-12-10, framework review-acheron-1308-2026-12 #7):** now modelled at every wave (`SkillMaze_Acheron_Modifier`
`OnEnterBattle`, no wave predicate): a Quadrivalent Ascendance stack and the 200% ATK hit through `Battle.techniqueAttack`, priced per
100% ATK on her Basic ATK request with The Abyss and E6 switched off for it; no Toughness at wave 1, 60 to every enemy whatever its
weakness from wave 2 (`src/kits/acheron.ts` header). The same review's fixes: knots of a defeated enemy move to the most-knotted
enemy (or the next wave), the Ultimate's RES reduction is a debuff for the whole Ultimate, her own Ultimate does not feed her talent,
Quadrivalent Ascendance pays out every stack, a gain clamped at 9 adds no knot, no 9-knot cap, E4 on later enemies.
**(local fork, 2026-12-10, same review #15):** the bus event `attackLanding` (one `Battle.attack` call, before any of its hits is
priced: the enemies a deterministic part reaches and the attack's chance) carries `OnBeforeHit` effects. Along the Passing Shore puts
Mirage Fizzle on there (`MEquip_23024_Main` `OnBeforeHit`), so the hit that applies it already counts it for her E1, Pioneer Diver
and Good Night and Sleep Well; an enemy only a bounce reaches still gets it after its damage (K22, approximation).

**Built so far for step 6:**

- `src/battle/battle.ts`, the battle runner. It opens an Ultimate window between any two actions and before
  the first turn, takes the first applicable policy rule on an ally's turn, and stops with an error when none
  applies. A kit declares what each attack hits (single / blast / AoE / bounce) and which of the ability's
  hits each part is, with its multiple. The kernel returns damage per hit with the multiple Fribbels used for
  that hit (K11), so the runner prices every part at its own hit's rate against each enemy's own state; kits
  no longer supply a reference multiple. Every hit lowers the enemy's current HP (K10).
  Checked against Fribbels in `src/kernel/fribbels/acheron.integration.test.ts`, and Acheron's per-cycle damage
  is pinned across the change in `acheronPerCycle.integration.test.ts`. Hits with no ATK/HP/DEF multiple
  (Break DMG, heals, shields, damage over time) are not priced this way; K7 prices Break DMG on its own.
- `src/kits/kit.ts`, the kit interface, `src/kits/acheron.ts` (Acheron E0 to E6 with the Affinitive Eidolon) and
  `src/kits/tribbie.ts` (pilot kit, six review fixes pending). `src/kits/index.ts` is the kit registry.
- `src/run/`, the scenario-to-battle bridge: member stats from Fribbels' out-of-combat stats (not its
  in-combat ones, which already include buffs the timeline applies), `ability_version` mapped to Fribbels ids.

**Still missing before a scenario file can be run end to end:**

- Standard builds (K14 family) and scanned relics (K5) both run. A standard build only runs once every relic set
  it names has an equipment module. Every set the 14 roster files name now has one (2026-11-14, written by Haiku
  and reviewed). Some still refuse cases the engine cannot model, and stop the run with an error: World-Remaking
  Deliverer 4-piece and Amphoreus for memosprite wearers, The Wondrous BananAmusement Park for memosprite wearers,
  Giant Tree's Outgoing Healing (at the wearer's first heal). Broken Keel's team buff
  uses out-of-combat Effect RES.
- **All 14 roster standard builds run** (2026-11-15; 4 could not when this was found). **Fixed 2026-11-15, later:** Sunday
  (Sacerdos' Relived Ordeal 4-piece) and Dan Heng • PT (Self-Enshrouded Recluse 4-piece), so the Acheron and Jing Yuan teams
  can run on standard builds. No event change (Smitty, 2026-11-15: "a buff lives on the unit that holds it"; proposal
  `docs/proposals/engine-ability-target-shield-source.md`). Sacerdos finds the ability's target from the buffs the wearer's own
  Skill or Ultimate put on one ally character (`modifierApplied`, matched to the action by `Battle.actionSerialInProgress`), and
  gives that ally the CRIT DMG stack as a modifier on the holder. Recluse reads the new `Party.shieldFrom(holder, source)`: the
  party now keeps each shield's source. Both pass their live values to Fribbels (`teamRelicSet` "Sacerdos' Relived Ordeal 1x/2x",
  "Self-Enshrouded Recluse"; the wearers' own switches). Real-kernel test: `src/kernel/fribbels/shieldAndTargetSets.integration.test.ts`.
  Readings to check are in `docs/in-game-checks.md` (Tier 1 #7, Tier 2 #19 to #23). Recluse's Shield Effect +10% / +12% is NOT
  MODELLED (Dan Heng PT's shields are 22% smaller than in game at 4 pieces; HP and shield duration only); Smitty put it on the
  roadmap. **Fixed earlier 2026-11-15:** Robin Summeretto and Cyrene. World-Remaking Deliverer and
  Amphoreus refused memosprite wearers with "memosprites are not built (K6)", written before memosprites existed; they now
  model the memosprite condition (WRD: live on the wearer's Basic ATK / Skill, Max HP kept in step on the party; Amphoreus:
  +8% SPD on every ally while the wearer's memosprite is on the field, one shared modifier). Robin's standard build runs
  through the real kernel (`src/kernel/fribbels/memospriteSets.integration.test.ts`). The same stale wording in Bone
  Collection's and Poet's headers was only wording: Fribbels applies their memosprite buffs itself. BananAmusement Park
  still refuses memosprite wearers (no roster member needs it).
- Equipment modules for every light cone and relic set the roster wears. K4 is built (`src/equipment/`) with
  Along the Passing Shore, Dance! Dance! Dance!, Pioneer Diver of Dead Waters, and three items registered as
  having no conditional behaviour. A light cone or set with no module stops the run with an error, because
  Fribbels' defaults count conditional buffs as always on.
- The period module (step 7): built 2026-11-16; see "Period modules".
- The other characters, and a results report.

## Castorice / HP loss

Following hsr-simulator: one HP-loss pipeline. Every point of HP lost by an ally or memosprite becomes 1 Newbud
(up to the cap), healing also charges Newbud (12% per target per action cap), technique HP costs use the same
pipeline, and an `on_hp_loss` event lets other effects react. Enemy targeting is split fractionally by aggro
(character + memosprite aggro; Taunt forces the target).

## Where things stand (2026-11-16)

Branch `castorice-team` (not pushed). `main` has everything through PR #3 (Jing Yuan's team). The three side branches (The Herta and Anaxa; Sunday's and Dan Heng PT's relic sets; the results-report draft) are merged in (2026-11-16). All 14 roster kits are registered, all 14 standard builds run, and all 1,823 tests pass.

- **Results report and command line built (2026-11-16, branch `cli-results`, K33/K34):** `nousr run | validate | version` (`npm run build`, then `node dist/cli.js`), writing `nousr-result` JSON that follows `schema/result.schema.json` (version 1) and printing the totals, ratios and per-member tables; the action log now carries action value, cycle, damage and Skill Points. The example scenario runs.
- **Kits registered and reviewed:** Acheron, Tribbie, Jing Yuan, Silver Wolf, Welt, Dan Heng • PT, Sunday, Fu Xuan,
  Robin • Summeretto.
- **Written and tested on this branch, not yet reviewed or registered:** **Hyacine** (+ The Story's Next Page) and
  **Castorice** (+ Make Farewells More Beautiful). **Cyrene** has not been started (the plumbing for her ally effects
  exists: `battle.cyreneEffect`).
- **Reviewed 2026-11-15** (one Sonnet reviewer each): no wrong numbers in either kit. Fixed: Castorice's Cyrene bounce
  rate used the text's rounded 0.26% / 0.53% (game data 0.264% / 0.528%); Netherwing's HP gain is now `Party.gainHp` (no
  `healed` event, so Robin no longer gets Vibes from it). Netherwing's Breath: both modes built (K25), the old
  `maxBreathsPerTurn` option is gone. Hyacine's fixes and missing tests were delegated; her Technique (skipped today) waits on
  Smitty: heal into the tally only, heal plus the +20% Max HP, or leave out.
- **Castorice notes:** max Newbud is Fribbels' 34,000 (the text gives no formula); her E1 follows the text's enemy-HP bands
  (120% below 80%, 140% below 50%) rather than Fribbels' flat bonus; E4's healing-received bonus for other healers is not
  modelled. Small open: `removeMemosprite` drops the memosprite's owner before `memospriteRemoved`, so the HP-out Wings
  Sweep's `actionUsed` has no `owner`.
- **New in-game checks from the reviews:** After Rain covering 2 or 3 actions after an out-of-turn Ultimate; whether her Technique
  heal on full-HP allies counts in Little Ica's tally; Take Sky in Hand in After Rain (two heals? Ica healing herself?). Settled by
  Smitty in game, 2026-11-15: Hyacine's Ultimate heals on her Max HP before After Rain's buff; Contained Dark Tide counts overheal.
- **Registered 2026-11-15:** Castorice and Hyacine, with Make Farewells More Beautiful and The Story's Next Page. Kit options
  (K27) are built; Castorice's runs end to end through the real kernel (a scratch 3-member run, Castorice / Hyacine / Tribbie on
  standard builds, finish turns 1 to 3 at 1, 3 and 5 enemies). That run is a wiring check, not the K25 experiment: no Cyrene,
  a placeholder policy, and Robin Summeretto and Sunday could not join (their standard builds' World-Remaking Deliverer and
  Sacerdos' 4-piece effects were refused then; both are modelled now).
- **Cyrene (2026-11-15):** written by a Sonnet agent, reviewed by another, registered with This Love, Forever. Demiurge's
  order is her kit option (K26/K27). The review found no wrong numbers. Open:
  - **Her standard build runs (fixed by K32, 2026-11-15):** the file's 18 SPD rolls were computed without the light cone;
    the loader now solves SPD for the equipped light cone (10 rolls with This Love, Forever).
  - **Non-heir Ode on a memosprite owner (Robin Summeretto):** Fribbels puts the +40% on its single-target entity, which for
    Robin (memo buff priority) is the Songbirds, so her own hits miss it (Computed by the reviewer: Basic ATK the same with
    the Ode on and off). The text says it "also applies on memosprites". Fix: inject the delta for the other entity (K15a).
  - Not modelled on the teammates' side: Hyacine's Ode to Sky (Ica's tally +72% of healing), Dan Heng PT's Ode to Earth
    beyond the 24% DMG. (Anaxa's Ode to Reason is in his kit since 2026-11-16.) Engine gaps: `performAction` reads a memosprite's owner after its body (a memosprite
    that leaves in its own action logs no owner); no quiet HP setter (the kit works around it).
  - **In-game checks** (the code has each as `IN-GAME CHECK`): whether the first Ode to Ego Minuet already has E6's DEF -20%;
    whether a teammate's Ultimate or follow-up consumes Future; whether a Max HP rise raises current HP. **Settled by Smitty in
    game, 2026-11-15:** Ode to Ego is always on; "This Ode, to All Lives" cannot target Cyrene herself; the first Ultimate needs
    24 Recollection and spends 12, Reunion at First Sight needs 12 and spends 12; her Recollection at the start of a Memory of Chaos
    battle is 0 + trace; the first Ultimate gives 2 Story; teammates' Ultimates come before Demiurge's extra turn.
  - **Ode to Ego (settled 2026-11-15): always on**, as Fribbels has it. Each Minuet gets 1 to 6 or more bounces from the first one
    (up to about 7x its damage at E0), Story and E1/E4/E6 work from the start, and her own key is not a valid `demiurge_order`
    entry (the loader and the kit both refuse it).
  - First end-to-end run (reviewer, on a scratch build with 10 SPD rolls; Cyrene, Castorice, Hyacine, Tribbie, standard relics,
    5 cycles): runs with no warnings with an order, with `kit-option-default-used` without one; her SPD 180.812 on both the
    timeline and the kernel; Castorice deals about 70% of the team's damage at 1 enemy.
- **The Herta and Anaxa (2026-11-16, branch `claude/practical-khayyam-2c2d55`, cut from `castorice-team` at 92e0c4b):** each
  written by a Sonnet agent, reviewed by another with mutation tests, registered, with The Great Cosmic Enterprise (22004). All
  1,768 tests pass and both typechecks are clean.
  - **Engine (K29):** the enemy profile has `control_res` (generic 0); `Enemies.skipNextTurn(enemy, 'sublimation')` skips the
    next turn without Freeze's thaw advance (Freeze on the same turn takes it and clears the skip). (2026-12-07: Anaxa no longer
    calls it; Sublimation ends before the enemy's action, K29.)
  - **The Herta (K30):** Interpretation and Answer kept per enemy as expected values (cap 42 / 99); her Enhanced Skill aims at the
    most-stacked enemy. Her Skill is 3 widening instances (designated 3 hits, neighbours 2, outer 1) and the stack bonus is
    added once per enemy (Fribbels' reading); both are in-game checks. One difference from Fribbels: at E6 with exactly 2
    enemies the Ultimate gets +250% (the text), Fribbels +140%. Review: no wrong numbers; 118 mutations, all killed but 3
    equivalent ones.
  - **Anaxa (K28):** weakness types counted per enemy in his kit (`src/kits/weaknessTypes.ts`, which the light cone reads);
    Qualitative Disclosure is P(5+ types), K21-scaled; his talent's extra Skill is cast with that chance and priced given that it
    is cast (Disclosure certain on its target). The Skill's 4 added instances prefer enemies not yet hit (5 enemies: one each).
    Cyrene's Ode to Reason: 3 more instances for the turn and True Knowledge (ATK and Skill DMG for Erudition allies until his
    next turn). Skill energy is 6 per instance (30 per Skill, 48 with the Ode), by analogy with Welt and not yet checked for him.
    Review: no wrong numbers; 46 mutations, all killed.
  - **End to end** (temporary test, deleted; The Herta / Anaxa / Tribbie / Hyacine on standard builds, 5 cycles, Computed):
    every member's timeline SPD equals the kernel's (133.632, 133.532, 125.632, 201.332); no warnings, nobody downed; total
    2.74M / 7.45M / 12.77M at 1 / 3 / 5 enemies with all weaknesses, 2.36M / 6.50M / 12.56M with Ice/Fire/Lightning. Anaxa casts
    2 to 4 Ultimates. Solo, each is downed early at 3 and 5 enemies (no healer), as Robin Summeretto is.
  - **In-game checks:** `docs/in-game-checks.md` 7 and 8 (Tier 1: Anaxa's Skill energy; The Herta's stack bonus once or per
    hit) and 20 to 32 (Tier 2).
  - **Open for Smitty (small, not decided):** (1) The Herta's tie rules when the middle enemy is not among the tied (aim and
    Message stack: nearest the middle, then standing order); (2) Anaxa's own Wind RES and toughness after a Wind implant outside
    Sublimation (today only Sublimation removes it; matters only with a weakness list without Wind); (3) The Great Cosmic
    Enterprise on a non-Anaxa wearer reads the scenario's count, not Anaxa's per-enemy count (settled 2026-12-11, user ruling: it
    counts every Weakness, "Applied Weaknesses").
- **Next:** settle the standard-build SPD question and fix 1415.json, then one PR for the Castorice team and this one for The
  Herta and Anaxa. The period module (step 7) is built; the results report (K8) is built.
- **How waves run:** one branch per wave; Sonnet agents (medium effort) write each kit in its own files, never
  touching battle.ts or the registries; a separate Sonnet reviewer checks each kit against the text and Fribbels,
  with mutation tests; the orchestrator verifies, registers, commits, opens a PR; CI runs on the PR; Auto-fix on.
- **Evernight (1413) (local fork, 2026-12-11):** `src/kits/evernight.ts`, decoded from her ability configs and the level table
  (data/levels/1413.json; every ability but the Skill's CRIT DMG share follows the member's level, and all three major traces). Memoria is
  one number on her (expected value: an enemy hit adds 2 x its chance of hitting Evernight or Evey); 16 readies Evey's Dream and puts Evey
  at the front. The Talent's and A2's CRIT DMG switches follow the unit dealing the hit (one Fribbels switch covers both entities); A6,
  which Fribbels applies always, is corrected by an injected CRIT DMG limited to MEMO hits. No CC-immunity primitive exists, so her
  and Evey's immunity is not modelled. Registered before an independent review (K5 pending). In-game checks EV-1 to EV-10.

## Planned experiments

Questions the simulator exists to answer, recorded so they are run once the pieces exist.

- **Is burning Netherwing a mistake?** (Smitty, 2026-11-15.) The game's auto-battle launches Breath into the finisher on Netherwing's
  first turn, as Fribbels' combo does. Holding above 25% HP until turn 2 or 3 trades West Wind stacks (reset each turn) and an
  earlier Wings Sweep for refilled HP paying for more Breaths and a longer Territory (-20% All-Type RES on every enemy) and backup.
  Method: one scenario, the Castorice team three times, differing only in `netherwing_finish_turn` (1, 2, 3), at 1, 3 and 5 enemies,
  E0 and Smitty's own eidolons. Read: total and per-cycle damage, Breaths launched, Territory uptime in action value, downed allies.
  Needs: Cyrene registered, the kit-options scenario field (K25), the results report (K8). The Contained Dark Tide check is settled (overheal
  counts, 2026-11-15); rerun once the Breath stopping rule comes back.
- **Best Demiurge order** for the Castorice team (K26). Every order of Odes over the team's members (plus attack), searched
  exhaustively by the optimizer once it exists; until then, a few hand-written orders as teams in one scenario. Read the same as above.

## Roadmap

**Principle (Smitty, 2026-11-15): never make a decision for the end user.** NouSR designs the options and ships its own
defaults; a user can run any legal build, however odd. The simulator refuses only what can't exist in the game (impossible
relic stats) or what it can't model yet, so nobody gets a confidently wrong number.

- **Local web companion** (Smitty, 2026-11-16: post-MVP). A local server that opens a browser UI over `nousr-result` files (tables, graphs, the action log). It reads result files as a read-only data source (K33), so the CLI and engine stay unchanged.
  Reference look (Smitty, 2026-11-16): KQM's gcsim result page, e.g. https://db.kqm.gg/db/kqm-cd23eebb-93f1-44ce-848f-2f3c527aff96
  (team cards; summary cards; damage over time and cumulative; damage by character, element, target; damage by named source;
  action counts; energy by source; reactions by source; aura uptime; the config). Already in `nousr-result`: team and build
  echo, totals and per cycle, per member and per ability, action counts, the action log with action value and damage
  (so damage over time and cumulative curves), warnings, the scenario. Gaps to record first, as OPTIONAL result fields:
  energy gained per member and source, healing and shields given and taken, damage per enemy, buff and debuff uptime
  (e.g. Netherwing's Territory), named damage sources finer than ability (a hit's own name), and per-kit counters
  (`kit_stats`: Breaths, Slashed Dream, Story, breaks). gcsim's min/max/std and DPS histogram come from its many random
  iterations; NouSR's equivalent is the stochastic mode on this roadmap.
- **One-click setup package** (Smitty, 2026-11-16). A download for non-technical users that bundles Node, the built CLI and the data, so nobody has to install anything by hand; the manual install stays for CLI users.
- **Named standard-build variants** (Smitty, 2026-11-15). Several default builds per character, picked by name in a
  scenario, e.g. "signature" (the current default), "f2p" or "budget" (cheaper light cones and sets). K32 already fits each
  build's SPD to the light cone equipped.
- **User-facing documentation of standard builds** (Smitty, 2026-11-13). A rendered page (a wiki or docs site)
  that shows, per character, the standard build's sets, main stats, roll split and SPD target with its reason,
  in a form a player can read without opening JSON. Generated from `data/standard-builds/` so it cannot drift.
- **Timeline-aware build optimizer** (after the MVP). Fribbels optimizes without a clock; NouSR can score a build
  by simulating it, so SPD breakpoints and rotation timing count. Constraints rather than "maximize damage" alone:
  - Turn order: a unit acts before or after another (a buffer ahead of its DPS, or a "-1 SPD" tune behind it).
  - Skill points: a rotation that needs a Skill never finds the team at 0 SP on that turn.
  - Breakpoints: maximize damage at a target turn count per cycle (e.g. 134 SPD for 2 turns in cycle 1).
  - Skill Points planned ahead across turns (Smitty, 2026-11-15): for example The Herta using Basic ATK on a turn so a
    teammate's Skill fits later. Not MVP: today a policy decides each turn from the current state (`team.skill_points`).
  What it needs first: a way for a policy rule to be marked required (today a missing Skill quietly falls to the
  next rule, usually a basic attack), and the action log to carry each action's action value and skill points.
- **Stochastic battle mode** (proposed by Smitty 2026-11-13). An opt-in mode beside the deterministic one, which
  stays the default and keeps decision 4 ("no RNG"). Runs a configurable number of battles, each with its own
  seed, so every fight is reproducible. Only mechanics the simulator explicitly models as random are sampled.
  Reports the mean and spread of results, plus objective rates such as finishing with no downed allies.
  - **Builds are compared on the same seeds** (common random numbers), and promising builds are then
    re-evaluated on a separate seed set, to catch builds that only did well on the optimizer's sample.
  - **Crits are sampled by default.** Crits are the largest source of damage variance; averaging them would
    report a spread far too narrow. Non-crit and crit damage per hit follow from Fribbels' expected value and
    the attacker's CRIT Rate and CRIT DMG.
  - **Each random mechanic is its own decision:** crits, enemy targeting by aggro, bounce targets, debuff hit
    chance (always lands today) and "a random enemy" for stacks (the primary, K2, today).
  - **Clearing within the cycle limit needs enemies that die.** That is a separate roadmap item (kills, overkill
    and wave changes; today enemies never die, S6), so this objective comes after it.
  - **What it measures that expected value cannot:** the first "Known approximation" (thresholds evaluated on
    expected values), directly, and objectives that are really probabilities.
  - **Results are estimates.** Their precision depends on the number of runs and on the outcome measured.
- **Shield Effect bonuses** (Smitty, 2026-11-15: roadmap, not MVP). Self-Enshrouded Recluse makes the wearer's shields
  bigger (Dan Heng • PT at 3,000 ATK: 1,000 → about 1,220). Not modelled: it changes HP and how long a shield lasts (which
  can end the set's +15% CRIT DMG a little early), not MVP damage. Needs a way for equipment to raise a kit's shields.
- **Per-enemy weaknesses in the engine** (Smitty, 2026-11-15; "of the same caliber as the optimizer"). Weakness implants
  (Anaxa's talent, Sublimation) become per-enemy weakness state, so teammates hitting an implanted element get the weak RES
  and break toughness (K28 keeps the count in Anaxa's kit until then). (Local fork, 2026-12-09: the toughness part is built,
  "Applied Weaknesses"; the data gives an implant no RES change, so "the weak RES" does not apply to his implants.) When it lands, report Anaxa two ways: warmed up (5+
  types, the bonus on), the number players care about, and including the warm-up.
- Real MoC stage bosses
- Pure Fiction, Apocalyptic Shadow, Anomaly Arbitration
- Graphs and a readable action log
- Possibly public, with the README stating scope and status

## Validation

- Single actions must match Fribbels exactly (same kernel, so this is a wiring test).
- Turn order and energy for overlapping units are cross-checked against hsr-simulator (MIT), with permission
  before running it.
- SPD breakpoint math is checked against known MoC breakpoints (e.g. 134 SPD for two turns in cycle 1).

## Scope (v1 roster)

Acheron, Jing Yuan, Castorice, The Herta, Anaxa, Silver Wolf, Welt, Pela, Sunday, Tribbie,
Robin Summeretto, Cyrene, Hyacine, Dan Heng • Permansor Terrae, Fu Xuan (+ Jiaoqiu).

## Prior work and credits

- [fribbels/hsr-optimizer](https://github.com/fribbels/hsr-optimizer) — MIT, damage kernel
- [kel-z/HSR-Scanner](https://github.com/kel-z/HSR-Scanner) — build JSON format
- [tingyumian662/hsr-simulator](https://github.com/tingyumian662/hsr-simulator) — MIT, reference/validation
- [simimpact/srsim](https://github.com/simimpact/srsim) — architecture reference only (no license, no code used)

Dependencies: TypeScript, Vitest and @types/node (development only), Ajv (MIT, scenario validation).
