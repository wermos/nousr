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
  those are whole or alike); a renewal of an implant does not extend its 3 turns.
- **Acheron's Ultimate waits for an expected 9 Slashed Dream** (a threshold on an expected value: an action cannot
  be scaled by a chance). Exact whenever her stacks are whole, which is every case in the repo today.
- **Allies are never crowd-controlled in the expected-value run,** so "Lightning-Lord cannot act while Jing Yuan is under Crowd
  Control" is not modelled. The generic enemy applies no crowd control. The one exception is drawn, not priced: a stage attack's
  Imprisonment in the Monte Carlo option with `--random-draw ally-cc` ("Ally Imprisonment" below).
- **Ability and trace levels (K15, K15a, K18): read from the scan and followed by 12 of the 14 kits; the rest warn.**
  Built 2026-11-16. A member's `levels` (scan by default with an account, else max) reaches `Member.levels`
  and the kits (`LevelView`, `src/levels`); locked minor traces go to Fribbels through its trace override;
  the result echoes the levels. Level-aware kits (their `levelsModelled` lists what they follow): Cyrene,
  Hyacine, Tribbie, Silver Wolf, Welt, Dan Heng PT, Robin Summeretto, The Herta (Basic ATK only), Anaxa,
  Sunday, Fu Xuan (Basic, Ultimate, Talent only). Multiples scale by the table's ratio; buffs Fribbels applies
  at the maximum level get the difference injected. Silver Wolf and Welt also switch locked major traces off.
  **Still full strength, with a `levels-not-modelled` warning naming what is below:** Acheron, Castorice and
  Jing Yuan at any level below maximum, every ability a kit does not list (Hyacine's Skill, Ultimate and
  memosprite; Robin's Memosprite Talent; Cyrene's Memosprite Skill, whose Chrysos Heir Odes are priced in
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
  data, 2026-12-13; before, an even spread over the enemies at the cast; IN-GAME CHECK PF-T1), deal no toughness, and are priced as Elation DMG of a
  unit at the stage's level with no CRIT and no DMG boost (PF-T2 settled 2026-12-20, HSR ledger 224: rec-0151's 21 hits at level 85 to
  the unit; before, level 80), with kits' registered enemy debuffs (Tribbie's Zone, Woe's Whisper, ...), the holder's War Armor /
  Book-Smart / unbroken Safeguard reductions and its broken Safeguard / Entomon Eulogy DMG taken (`stageHitVulnerability`, ledger 224);
  it takes a War Armor layer (local fork 2026-12-19, HSR ledger 221). Surging Grit starts at once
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
| Tribbie | E2: one extra Zone instance per instance, or one per attack? | Per instance (Fribbels' reading) |
| Tribbie | Does the Glass Ball Max HP bonus count her own HP? | **Local fork, 2026-12-06: yes, from the data** (`SKL03_PointB2` sums `MaxHP - HPConvert` over every character, hers included; framework review TB-1). Until then other allies only. **Local fork, 2026-12-18: the bonus also raises her battle Max HP** (party HP, so %-of-Max-HP hits, heals and the HP floor read it; resized on every ally's `maxHpChanged`), measured: rec-0041 / rec-0030's Fragrance of Death entry took 11,957 = 1.2 x (7,846 + 0.09 x 23,526) (framework job as-n2-calib round 2) |
| Tribbie | Does her Ultimate's own hit get the Zone's damage bonus? | Yes |
| Tribbie | Does the Lamb trace buff last one turn longer when applied on her own turn? | It does, as coded |
| Along the Passing Shore | Does the hit that applies Mirage Fizzle already get its DMG bonus? Moves single-hit Basic and Skill damage by about 24% | **Settled by Smitty in game, 2026-11-15: yes** (Fribbels' reading). Non-crit 2,028, then 2,842 with Sunday's +53%: 2,842 / 2,028 = 1.4014, matching 1.85 / 1.32 = 1.4015 |
| Along the Passing Shore | Does re-applying Mirage Fizzle count as inflicting a debuff for Acheron's talent? | Yes |
| Pioneer Diver | Is the doubling's "1 turn" the wearer's next turn or the current one? | Next turn |
| Pioneer Diver | Does the 4% CRIT Rate double with fewer than 2 debuffs? | Follows Fribbels |
| Pioneer Diver | Does Acheron's E4 battle-start debuff count as the wearer inflicting one? | Yes |
| Dance! Dance! Dance! | Does "all allies" include the wearer? | Yes |
| Memosprites | Can enemies target Netherwing and Little Ica? (hsr-simulator says no) | Settled by Smitty 2026-11-14: Netherwing cannot be targeted but has real HP, spends it on its own attacks and bears allies' HP loss below 1 HP at 500% (its talent calls this "backup"); Summer Songbirds cannot be targeted, and their HP (70% of Robin Summeretto's Max HP) only scales their damage. **Little Ica: settled by Smitty 2026-11-15, enemies can target it** (seen hit in Memory of Chaos). Demiurge stays untargetable (its text: "Out-of-Bounds"). **Game statuses, from in-game tooltips (Smitty's screenshots, 2026-11-15):** *Out-of-Bounds* (Demiurge): "Neither allies nor enemies can actively select Out-of-Bounds units." *Backup* (Netherwing): "Enemies cannot actively target backup units. Allies' Blast-type abilities cannot Blast to backup units." Little Ica shows neither, so it is a normal unit. **To build:** replace the `UNTARGETABLE_MEMOSPRITES` name list with a per-memosprite status (normal / backup / out-of-bounds); enemy targeting, ally ability targets and blast splash follow from it. Kits accept memosprite targets per their text; Sunday's Skill and Ultimate and Robin's Ultimate on Netherwing are legal (Backup), nothing selects Demiurge. **Summer Songbirds: settled by Smitty 2026-11-15, a normal unit** (no tag; a boss's "Target Locked On" and two enemy DoTs were on them), so the 2026-11-14 "cannot be targeted" note was wrong; Robin's Skill now restores their HP (100%, 110% from E3), and an enemy attack skips a memosprite that left earlier in the same attack. How a scenario names a memosprite target is waiting on Smitty (dotted `castorice.netherwing` vs a separate field). Same screenshots: Netherwing 34,000 / 34,000 HP at his account's levels, the same as `NEWBUD_MAX`; Demiurge 5,585 / 6,557, its HP percentage following Cyrene's |
| Break | Is Break DMG itself reduced by the 0.9 not-broken multiplier? | **Yes (local fork, 2026-12-19, was No):** game data (`Monster_Common_PassiveSkill_StanceBreak_Action` `OnBeingBreak`: the Broken state, which deals the Break DMG on create, is added before `MonsterAllDamageReduce` (AllDamageReduce 0.1) is removed) and recordings (rec-2038: 3,198 = 3,554 x 0.9, 2,665 = 2,961 x 0.9). Priced broken ("against a broken enemy" effects on), x`UNBROKEN_DMG_MULTIPLIER`; HSR ledger 221 |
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

*`moc-2026-12-echo-of-darkness`* (local fork 2026-12-14, framework job reset-moc-1037; `src/periods/moc202612EchoOfDarkness.ts`,
MazeBuff 3030150 / `BattleEventAbility_Challenge_Month_50`): allies' Basic ATK DMG +50% (`Battle.addFieldBuffs`, a field buff the kernel
reads like a stage buff); each ally Basic ATK adds 1 to a count (max 15); at the start of each cycle with a count, a period battle event
(`period.memory-turbulence`, off the timeline) takes an extra turn and deals count hits of True DMG, each a share of a random enemy's Max
HP by rank (minion 12%, elite 2%, boss 1.2%: the event's skill parameters), then the count resets. The EV run spreads each hit evenly over
the enemies standing, the Monte Carlo draws one per hit (`battle.random`, a MONTE_CARLO_DRAWS line); the hits are `periodHits` events, not in
`totalDamage`. IN-GAME CHECKs MT1-MT3 in the module header and docs/in-game-checks.md.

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

## Stages (local fork, 2026-12-04)

Decisions delegated by the user and recorded in `framework/endgame/stage-sim-spec.md` ([D] items there); stage files are generated
from the datamine by `tools/gamedata/stages/build-stages.mjs` into `data/stages/<id>.json` (format: the spec plus
`framework/endgame/data-report.md`). Code: `src/stage/stage.ts` (reader), `src/battle/enemies.ts` (waves, death, Voracity, enemy turns),
`src/battle/battle.ts` (`BattleSetup.stage`, targeting, per-enemy pricing), `src/stage/mechanics.ts` (Aha's Big Help).

- **Scenario:** `enemies: { "stage": "<id>", "targeting": "highest-hp" | "lowest-hp-first" | "lowest-max-hp-first" | "lowest-toughness-first", "big_help": bool }`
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
  by the TARGET's Max HP, mitigated like a hit unless `fixedMaxHp`) and `dot` (an ally DoT of ATK x (1 + hpScale x HP%), chance-weighted, not stacking,
  ticking at the ally's turn start; not a hit). Interactions `retaliation` (flat DMG per attack on it or its linked summons; once per
  game attack, paid at the tally's flush points, however many `Battle.attack` calls the action makes: local fork 2026-12-13) and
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
  MonsterSkillConfig DelayRatio: the turn's natural action sets the next turn that many gauges later (local fork 2026-12-18, framework
  job as-n3-followups, recording rec-0023: every action of the turn sets it in turn, relative to the ratio before, so the last action,
  an extra action too, decides; a ratio left out is 1); `Enemies.reinforce(spec, gauge)`:
  PF respawns after `pf.battle_event.respawn_delay_ratio`, 0.3). IN-GAME CHECKs: framework assumptions SG1, KE1, ID1, ID2, PR1, SS1.
- **Apocalyptic Shadow boss traits and helpers (2026-12-06, framework ledger 56; datamine audit A1 / B2 / B3 / B6).** All as data on
  generic primitives (src/stage/interactions.ts, run by src/battle/enemyMechanics.ts): `timed-vulnerability` (SoftFrenzy, "Nightmare of
  Battlegrounds": every enemy +x% DMG taken per layer, layers by action value since the holder's phase start, reset at its phase change),
  `weakness-count-dmg` (Tenacious Resolve: DMG reduction base - per x the Weakness Types it has now, applied ones included, `appliedWeaknessTypes`),
  `enemy-count-aura` (Stellar Aegis: per other enemy, every enemy's DMG taken down and DMG dealt up), `layered-reduction` (Steam Wash:
  layers of DMG reduction only an ally helper removes), `ally-helper` (the Alloy Pommy: an ALLY battle event the holder brings; Charge from
  Punchline gains and from allies' kills of the holder's summons; an Enhanced attack at the threshold as an extra turn: True DMG by the
  target's Max HP, Toughness through Weakness Protected, a layer off), `skill-state` (stances by attack: DMG taken / dealt, SPD),
  `count-protection` (Toughness Protection while N enemies stand), `marked-summons` (Soulfreed: an ally kill of a marked summon gives the
  team DMG%), `death-blast` (a summon's death hits its own side), `leaves-on-turn`, `clear-summons`; local fork 2026-12-18 (framework job
  as-n3-calib, recording rec-0023): `skill-summons` summons' own `weaknesses` / `res_down` (in place of the spec's list, RES_PEN on those
  Types for the engine's own hits, which start from the data's 20%; the kernel prices a weak enemy at RES 0 already, = 20% - 20%, so
  its requests do not take it: 2026-12-19, rec-0023's Stardeath Verdict hits per statue, `EnemyMechanics.injectedBuffs` `weakIsZeroRes`) and line mark `slot`, `taunt-summons` (src/battle/tauntSummons.ts: the summon with mark k taunts the character at party position
  k: that character's own actions aim their primary target at it, a policy rule cannot pick another, the summon becomes weak only to the
  character's Type with RES down; ends at its defeat) and `self-shield` (`Enemies.setShield`: a Shield of Max HP x ratio, marked ratio
  with the summoner's Soulfreed mark, Stacking Replace, taking hits before HP and a barrier; HP loss that is not a hit skips it; no
  Toughness effect). Enemy DMG dealt is a probe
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
  rotation that writes its turns (`per_turn`, OneMore chains) gets no `one_more_per_turn`, unless it marks its chains `chains:
  'ai-one-more'` (local fork 2026-12-18, framework job as-n3-calib: the Silver Knight): then the chains are the AI's own OneMore links and
  the decoded per-turn extra action stays; a chain begun while holding that OneMore merges with it (OneMore is Stacking Merge, LifeTime 1:
  `GlobalModifier_Common_Specific.json`), so it is the turn's extra action and none follows (`Enemies.takeTurnActions`; recording rec-0023:
  [Skill16 + Skill12 + Skill15] alone at 241 AV, plain turns with one Extra Action: [Skill11 + Skill14] at 15, [Skill11 + Skill01] at 203). *Summon timers:* `summon-timer` gains `phases`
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
- **Dispellable DMG-taken reduction (local fork 2026-12-13, framework job pf-dmg; the Aggressive Reading Material's "Book-Smart").**
  `dmg-taken-reduction` takes `attack_types: "all"` (every hit: a StackProperty AllDamageReduce), `dmg_dealt` (its own DMG +x from the
  same modifier's AllDamageTypeAddedRatio) and `dispel { modifier, elation_dmg, punchline }`; decoded for any monster by
  `tools/gamedata/stages/dispel-reduce.mjs` (a passive modifier on itself with AllDamageReduce, removed by an inserted ability that an
  OnAfterBeingHitAll ByAttackType [ElationDamage] listener and / or a LevelEntity OnElationPointChange threshold listener queue).
  Run by `src/battle/reductionDispel.ts` (`EnemyMechanics.dispels`): an Elation DMG hit marks its holder (an ally's kernel-priced
  hit with `elation`, or the mode's `stageElationHit`; marked once the action's hits on it reach a combined chance of 0.5,
  `DISPEL_HIT_CHANCE`); a Punchline gain (at chance >= 0.5) that leaves the team at `punchline` or more marks every holder on the
  field; the marks are applied after the action (the game's insert): at the next settle, action, turn or Elation Skill start. A
  holder that appears later keeps it until a new mark. Pure Fiction's Concordant Truce emits `stageElationHit` per enemy it hit
  (expected value: chance 1 - e^-n for n expected hits; Monte Carlo: 1). The Truce itself is halved while Book-Smart holds
  (`EnemyMechanics.stageHitMultiplier`; BKS3 settled 2026-12-19, ledger 221). Not modelled: Sparxie's branch (her Skill02 turn removes it at once, without the insert). Tests:
  `src/battle/reductionDispel.test.ts`, `src/modes/modes.test.ts`; IN-GAME CHECKs BKS1-BKS5: docs/in-game-checks.md "PF 2028
  damage reductions".
- **Super armor decoded (local fork 2026-12-13, framework job pf-dmg; the Heartbreaker's "Safeguard").**
  `tools/gamedata/stages/super-armor.mjs` writes the existing `super-armor` for a monster whose passive controller adds
  `MCommon_SuperArmor` (MDF_AllDamageTypeResistance) at creation, removes it OnBeingBreak (with a ModifyActionDelay on itself and
  `MCommon_SuperArmorBreak`, MDF_AllDamageTypeTakenRatio) and adds it back OnEndBreak; visual tasks are allowed, anything else makes
  it a note. Not over a hand `super-armor` entry. Heartbreaker: DMG taken -60% while not broken, delayed 75% at the break, DMG taken
  +50% while broken (Monster_W3_Clock_01 SkillP01 [0.6, 0.75, 0.5]). Its common modifiers are in the full datamine
  (GlobalModifier_Monster.json: `MCommon_SuperArmor` StackProperty AllDamageReduce, `MCommon_SuperArmorBreak` AllDamageTypeTakenRatio,
  no attack-type filter): a DMG reduction, SFG1 settled 2026-12-20 (HSR ledger 224, rec-0151). A mode battle event's hit (the Concordant
  Truce) takes both too.
- **Revenge action (local fork 2026-12-13, framework job pf-dmg; Black Tide's Corroded Axe's "Bitter Fracture").** `revenge-action`
  (interaction `{ attack, modifier }`, decoded for any monster by `tools/gamedata/stages/revenge-action.mjs`: a passive modifier whose
  OnListenCharacterDie picks one random free holder, sets its AIFlag and `SetActionDelay 0`, blocks the others, with a skill that
  resets the flag and break / control aborts). Run by `src/battle/revengeAction.ts` (`EnemyMechanics.revenge`): at another enemy's
  defeat that is not forced, if no holder is set off, the first free holder in field order (Monte Carlo: drawn evenly; free = standing,
  not Weakness Broken or Frozen, `canActOutOfTurn`) gets `Enemies.setNextAttack` (new: a one-action override of its order that takes
  no step) and its gauge to 0; called off at its Weakness Break or at its turn start if it cannot act; the block ends when the attack
  is used or the one set off is defeated (that same defeat may set off another). The Axe's Fire of Vengeance stays its `distribute`
  fallback (aoe 3.5 each, 4 allies). Tests: `src/battle/revengeAction.test.ts`; IN-GAME CHECKs BF1-BF3: docs/in-game-checks.md
  "PF 2028 Node 2 survival".
- **Ally delay decoded (local fork 2026-12-13, framework job pf-dmg; the Everwinter Shadewalker's Frost Crush).**
  `tools/gamedata/stages/ally-delay.mjs` (like punchline.mjs, for any monster): a skill's own ability with one unconditional
  `ModifyActionDelay` on `AbilityTargetEntity`, positive `AddNormalizedValue` (fixed or one of its skill parameters), writes the
  attack's `ally_delay` (with `ally_delay_source`); a hand value (rotations.mjs: Hoolay's Barrenness of Earth Gouged) is kept. In the
  current stages only Frost Crush gets one (Skill01[1] = 0.5: each ally it hits is delayed 50%, at the chance it was hit). A
  self-check lists every attack with `ally_delay`, so a new one shows up at `--check`.
- **Enemy debuffs on allies (local fork 2026-12-13, framework job pf-dmg, audit item 8).** `EnemyAttack.allyDebuff` (data
  `ally_debuff`, decoded for any monster by tools/gamedata/stages/ally-debuff.mjs: an unguarded AddModifier of MCommon_DefenceRatioDown
  or MCommon_AllDamageTypeTakenRatio on the attack's targets, Chance / LifeTime / MDF_PropertyValue from the skill's parameters, the
  monster's effect hit rate; a PredicateTaskList whose two branches add the same modifier counts as unguarded): each ally the attack
  hits holds it with chance (hit chance) x min(1, chance x (1 + Effect Hit Rate) x (1 - its Effect RES)), in expected value (value x
  that chance; again from the same enemy: 1 - (1 - before)(1 - p)), one modifier per game modifier and enemy (summed across enemies),
  `turns` of its own turns counted at their ends, applied after the hit's DMG. DEF down: `Party.setDefReduction` / `effectiveDef`
  (enemy hits and DoTs); DMG taken up: a negative `Party.setDamageReduction`. The expected value also in the Monte Carlo (not drawn).
  On the current stages: the Illumination Dragonfish (DEF -30%, 80%) and the Slacker (DMG taken +30%, 100%) on PF 2028 n1, the
  God-Devourer Offspring (DEF -20%) on MoC 1037 n2. Tests: `src/battle/allyDebuff.test.ts`; IN-GAME CHECK ED1.
- **A charge state's turns (local fork 2026-12-13, framework job pf-dmg; the Guide's Fragrance of Death).** `ChargeState.stateAi`
  (src/stage/interactions.ts `ChargeStateAi`, data `state_ai`, hand-read in tools/gamedata/stages/interactions.mjs from the Guide's AI
  "Strengthen" groups, self-checked against the AI / ability files and the game text): per phase its order in the state from the
  entry (`Enemies.setRotation`), and at the state's end (its break) its own phase order goes on from the step the state's was at (a step
  its own order lacks: from the start); `alone`: steps of that order whose turn has no per-turn action (`Enemies.setPerTurnProbe`, new:
  a mechanic picks or drops `EnemySpec.perTurn` per turn); `restoreAttack`: the per-turn action while a linked summon is Weakness Broken,
  every other time (a toggle), ending every linked summon's break and making it act at once; `summonsAttack`: the linked summons' order
  is that attack from the entry until the break ends, and the entry ends their breaks; `spd`: a SPD modifier in the state, `spdPerTurn` added to it at
  each of its own turn ends in the state (not the turn it entered in).
  `NegativeHp.fatalAttack`: that attack downs every ally below 0 HP as it starts. Not run: UltraReadyMark (the engine enters the state
  after the whole enemy turn, so no action of that turn is left). Tests: `src/battle/chargeStateAi.test.ts`; IN-GAME CHECKs FOD1-FOD5:
  docs/in-game-checks.md "Enemy pressure".
- **Fixed DMG: the game's Atrophy DMG (local fork 2026-12-18, framework job as-n2-calib).** ExtraEffectConfig 401403002 "Atrophy DMG":
  "a fixed amount of DMG that cannot be offset by Shields or distributed"; in the data every Atrophy task (the Guide's Skill01 / 02 in
  its state, 03, 05, 06, the Long Arms' Skill02, `_Reflex`) is FinalFormulaType ByBaseDamage with DamageBehavior 2, and no ATK hit has
  either. `EnemyAttack.fixedMaxHp` (data `fixed_max_hp`): the attack's Max-HP part is not mitigated (DEF, DMG reduction, the enemy's
  outgoing multiplier) and passes redirects and shields (`Party.takeFixedDamage`: off HP, to the negative-HP floor); its ATK part is a
  hit as before. `Retaliation.fixed` the same for a retaliation. `PlannedTarget.mainFixed` / `adjacentFixed` carry the part to the
  death-risk replay. `build-stages.mjs` checks the flag sits exactly on the attacks whose ability has such a task. Settles framework
  assumption EP2; checked against two recordings (the Fragrance of Death entry took 1.05-1.44x Max HP per ally; the gauge after To Mourn
  the Departing +18% = 3 x 30% x 0.2). Tests: `src/battle/enemyPressure.test.ts`, `src/stage/stage.test.ts`, `src/battle/deathRisk.test.ts`.
- **Death Rattle ends at 0 HP (local fork 2026-12-18, framework job as-n2-calib).** A heal that brings an ally to 0 HP or more ends its
  countdown at once; a later drop below 0 starts a fresh one (before: only an own turn started at 0 HP or more cleared it). Data:
  `_NegativeBlood_Target` OnHPChange -> `NegativeBlood_Update` removes `_Target_Display`, the holder of MDF_DeathCountDown, when
  NegativeHP is 0, and adds it anew with the countdown at SkillP01[0] when it is not. HP raised without a heal (`Party.gainHp`) does not
  clear it (no kit does that on the stages that have the rule). The fatal attack skips a memosprite whose owner it downed earlier in
  the same loop. The floor (-100% Max HP, an assumption: not in the data) follows the live Max HP: a Max HP drop raises a negative HP
  past the new floor to it (`Party.setStats`). Tests: `src/battle/enemyPressure.test.ts`, `src/battle/chargeStateAi.test.ts`.
- **Passives the generator decodes nothing for are reported (local fork 2026-12-13).** `build-stages.mjs` `undecodedPassives`: a
  named passive with game text whose skill key nothing else in its enemy entry names (`<key>[`, `_<key>`, `<key>:`, `<key> `) gets
  the mechanic tag `passive-not-decoded:<name> (<key>)`; the loader turns it into a "mechanics not modelled" warning for the enemies
  the stage fields. Before, such a passive (Living Eternal Flame) was silent. A passive a kit or mode rule covers without the stage
  file naming it is reported too (the tag says only that the stage file does not model it).
- **Recorded CRIT DMG buffs (2026-12-07).** `ModifierSpec.critDmgBase`: the CRIT DMG a modifier adds to its target's game property
  `CriticalDamageBase`, summed by `ModifierStore.critDmgBase` at each modifier's presence probability. It prices nothing (the kernel gets
  CRIT DMG from the conditionals); it lets an effect that reads a unit's live `CriticalDamageBase` see buffs without knowing who gave them
  (Mem's team CRIT DMG reads Mem's; Hero of Triumphant Song records its +30%). Tests: `src/engine/modifiers.test.ts`.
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
- **MoC 1037 "Echo of Darkness" stages (local fork 2026-12-14, framework job reset-moc-1037).** Generic additions, each with tests:
  *nested branch steps*: the else of a branch step may itself be a branch ("first?a!:field<5?b:a", the Dark Sun Gryphon's step 2, from
  its AI file); only the outer branch may keep the step (`!`); `Enemies.decide` recurses, `skipStep` and `ai-rotation.mjs` `stepSkills`
  see every leaf. *`summon-timer.initial_gauge`*: a timer battle event whose OnAdd `SetActionDelay NormalizedValue` comes from the
  CreateBattleEvent's passed dynamic value (summon-events.mjs; MoC King Pom-Pom's Enforcer: 0.55) has its first turn after that share
  of a gauge (`EnemyMechanics.firstTurnAfter`); summon-events.mjs now evaluates `ByCheckCustomValueBool` against the summoner's own
  CustomValueTags (as the rage loop, MR3). *`ally-helper.with_timer`*: the helper comes with the holder's summon timer's first turn
  (MoC King Pom-Pom: the Alloy Pommy is created by the Enforcer's OnPhase1 together with the first summons), not when the holder
  appears. *An unforced Enhanced attack* (`enhanced.forced: false`, the MoC Alloy Pommy's 2003202 has no `ForceStanceDamage`) takes
  Toughness only through a Weakness to its Type, as its basic attack (before: always). *Hand `one_more_per_turn`* in rotations.mjs
  when the passive's file is outside the stage datamine (the Present 3003050, `Monster_W3_FigureBoss_00_Ability.json`). Readings that
  are inferred and IN-GAME CHECKs: docs/in-game-checks.md "MoC 1037 stages"; what is not built is each node's `unmodelled` list (run
  warnings).
- **MoC 1037 Node 2's The Giver / Savage God / Conquer or Be Conquered (local fork 2026-12-14, framework job reset-moc-1037 "Build
  Node 2 first").** Generic primitives (src/stage/interactions.ts "Hidden holders and paired summons", run by
  `src/battle/pairedSummons.ts` and `Enemies`), tests in `src/battle/pairedSummons.test.ts` from the game text and the decoded data:
  *`untargetable`*: an enemy alive but not in `Enemies.ids` (no target, no slot, not counted; `untargetableStanding()`), its wave not
  cleared while it stands, back from its phase change still off the line. *`linked-summons.followsPhase`*: its linked summons enter
  their next phase with it (`Enemies.followPhase`; War Armor full). *`turn-link`*: off the action order, a turn (`grantExtraTurn`) after
  its leader's turn `first`, then every `every`-th, per phase; a phase change does not put it back on the order. *`paired-summons`*: one
  summon per character standing (left to right), Max HP by the summoner's phase, +DMG taken from its own character and memosprite
  (`EnemyMechanics.pairInjectedBuffs`, priced in `priceWorld`), a mark (DMG taken up) until the summon falls to an ally or the `until`
  attack, whose Imprisonment lands only on mark holders (`Enemies.setImprisonFilter`). *`absorb-summons`*: an attack absorbs its living
  summons (forced) and a later (or the same) attack deals `perAbsorbed` x ATK more or `maxHpByCount[n]` x Max HP
  (`Enemies.setAttackScaler`); `recoverLinked`: the linked summons' break and crowd control end, Toughness Protection until that attack.
  *`clear-summons.summons`*: only the listed summons leave. Attack fields: *`ignoresDef`* (DEF delta -DEF), *`splitEvenly`* (the game's
  "Distribute": the total multiplier, and an `allyDebuff`, over the N units hit, N counted at the hit; every stage's distribute attack,
  the AS Guide's Skill02 and PF Corroded Axe's Skill02 too), *`allyDebuff.certain`* (a plain AddModifier: no RES roll), and an
  `ally_imprison` base chance above 100% (capped in the roll). Enemy field *`acts: false`* on a one-phase enemy: written by the
  generator when the AI's skill sequence holds only passives and the enemy has no active skill (Conquer or Be Conquered: "will not take
  action"), parsed as one phase without turns instead of the generic loop (which before this made each Conquer attack). Titanic
  Corpus / Glory / Charge, Conquered, the Praetor's break cancel and the Offspring's Devour came later (next item). IN-GAME CHECKs G37-1
  to G37-9.
- **MoC 1037's remaining enemy mechanics (local fork 2026-12-14, framework job moc1037-gaps).** Every node's `unmodelled` list is now
  only accurate generic fallbacks and two notes (below). Generic interactions (src/stage/interactions.ts), each with tests from the game
  text and the decoded data, IN-GAME CHECKs in docs/in-game-checks.md "MoC 1037":
  *`death-split`* (src/battle/deathSplit.ts; Joy Ascendant's Illwish Fission): a defeat by damage is a real defeat, then its children
  come at once beside its place (first turn after `delay` gauges, the two delays traded unless it was leftmost, HP / Toughness shares,
  Punchline per split, at most 5 on the field). *`family-assist`*: each other family member that can act adds mini hits (`ratio` of the
  multiplier and Energy) to the attack. *`ally-mark`* (src/battle/allyMarks.ts; Paramount Bliss): a chance mark per hit, in EV the
  holder's chance; a later attack on a holder costs Skill Points and delays it, the holder's Basic ATK removes it for a chance of a Skill
  Point. *`break-rotation`*: a Weakness Break (always, or only while charging) puts the enemy on `then`, then its pattern from
  `resumeAt` (the Gryphon, the Praetor's Drowned in the Crimson Sea, Joy's Euphoric Spiral, the Present's detonation).
  *`stack-shield`* (src/battle/stackShield.ts; the Savage God's Titanic Corpus / Glory / Charge): layers removed by the credited
  attacker's buff stacks, a team buff per stack (DMG / ERR, reaching the kernel), at 0 layers the after-damage and War Armor back at 0;
  the charge's Imprisonment drawn only. *`owner-attack-insert`* (src/battle/ownerInsert.ts; the Archers of the Dark Sun): summons with
  no turns of their own insert their attack after each of the summoner's listed attacks; one that cannot act is recovered instead.
  *`ally-corrosion`* (src/battle/allyCorrosion.ts; Corrosion and Carol of Heat Death): a share of the HP lost stays recoverable, ally
  attacks heal it per enemy hit (a full recovery gives the next attack +DMG), the detonation deals a multiple of each ally's Corrosion.
  *`swarm-state`* (src/battle/swarmState.ts; the Harbinger's Gene Duplication, Mortal Instinct, Whirling Carapace): SPD, the Nemesis
  holder (Break Effect, acts at once, the summons selectable only in its actions and aimed at it), the summon counters and extra hits,
  the end on the last summon's defeat (DMG taken, Weakness Break, delay, a new state), the carapace's recoverable HP and heal;
  as player play (not data, H37-6) the holder's attacks aim at the Sting with the least HP (`Enemies.primaryOverride` for that action).
  *Player picks* (local fork, 2026-12-15, framework job nemesis-pick): a choice the game asks the player during a fight (the Nemesis:
  BattleEvent 20029 `LightSelect`) is data plus a scenario field, not a special case. The stage interaction declares a pick id
  (`swarm-state.pick` = `nemesis`; `stagePicks(stage)` lists a stage's ids); a scenario team names the character by member key in
  `teams[].picks` (`{ "nemesis": "sunday" }`), checked at load against the team's members (memosprites are never members: the game
  merges servants into their owner for this pick) and against the stage's ids (an id the stage does not ask for is an error); the run
  echoes it (`player-pick`, info). The mechanic reads `Battle.picks[id]` at every time it asks (each Gene Duplication start); a pick left
  out keeps today's rule (the first standing character), and a picked character not standing then is replaced by that rule with a
  `player-pick-fallback` run warning (with a count). Default unchanged, so no stored result moved.
  *Layered DoTs on allies* (`dot.layers` / `maxLayers` / `turns`, the Juvenile Sting's Wind Shear; its LifeTime counts the holder's
  turns) and *`death-blast.dmgTakenUp`* (Entomon Eulogy: other enemies' DMG taken +x a layer; one hand read for both Sting templates, 8022012
  and PF 2028 Node 2's 8022010, local fork 2026-12-20, HSR ledger 224; the Concordant Truce takes it too). *`ally-dots`*
  (src/battle/allyDots.ts; the Present's Carousals and Wash Away All Sins): DoTs from attacks with no hits, in expected layers, and
  their detonation (a multiple of one tick, then every enemy DoT dispelled). *`devour`* (src/battle/devour.ts; the God-Devourer
  Offspring): in EV over who is devoured: flat ATK loss from the character's base ATK (`MemberSetup.stats.baseAtk`, the kernel's
  `baseATK`), unrestorable Max HP (`Party.setUnrestorable`: heals stop at the cap), the devourer's ATK, its Skill swapped while it
  devours (`Enemies.addAttackSwap`), one count per ally attack, the end's ATK reward to the closer. *`paired-summons.unrestorable`*
  (The Giver's Conquered: Max Restorable HP -x times its Conquer's HP ratio, gone at the mark's end / the Conquer's defeat by the team).
  *`aha-reaction`* (src/battle/ahaReaction.ts; the Rocking Rebel): an Aha Instant's start cancels its charge (Punchline, DMG taken, its
  turns resume), a break cancels it without the bonus; Get Hyped! is SPD for the others or, in Frenzied Rendition, an Imaginary Max HP
  blast on them. *`self-reverberation`* (src/battle/selfReverberation.ts; the Furiae Warrior at 0 War Armor): Reverberated by its own
  attack, the next ally attack skips its next turn (`SkipReason` 'shake') and delays it. Notes, not run (run warnings): Meiotic
  Division (H37-5: whether the Unselectable Stings count for AllDarkTeam is unresolved; the two readings differ a lot) and the Rebel's
  Revelry (a chance-based crowd control on enemies: the EV run has no partial lost turn, the drawn runs do not draw it yet).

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
  1 - prod(1 - p) over the sources (independent). Toughness reads it: `Battle.attack` removes a part's toughness times the chance
  (expected value; a part that `ignoresWeakness` stays whole), and so do the stage mechanics that deal toughness of a Type (an ally
  helper's hit, a death blast). A chance outside [0, 1] stops the run (fail fast).
- **What does not read it.** RES and the kernel's weakness flag (`elementalWeak`, Fribbels' RES 0) keep the enemy's own list
  (`isWeakTo`): the game's `MCommon_WeakType_<Type>` attaches the Weakness with the same `StackWeakness` as an enemy's own, but lowers
  RES only with a value the caster passes, which Anaxa does not. Weakness-count traits (`EnemyMechanics.weaknessCount`, AS's
  Tenacious Resolve) count applied Weaknesses too (`appliedWeaknessTypes`, 2026-12-19): 13 hits of the framework's rec-0041 / rec-0030
  equal the sim only with Anaxa's applied Types counted, to 4-5 digits (framework ledger 216), so the unfiltered `ByHasStanceWeak` sees them.
- **Anaxa.** His kit keeps each implant's Type as a chance per Type (`TAvatar_Anaxa_00_AddWeakness`: a uniformly random lacking
  Type; with all seven held, a uniformly random non-innate one) and registers implants and Sublimation as a source (kit header
  "APPLIED WEAKNESSES FOR TOUGHNESS"). Silver Wolf's Skill implant is not ported to it yet (its kit still refuses a list missing a
  team element).
- **Monte Carlo.** Not a draw site: under `--random` the implant Type stays expected value inside each seeded battle.
- **Tests.** `src/battle/toughness.test.ts` ("applied Weaknesses"), `src/kits/anaxa.test.ts` ("applied Weaknesses for toughness",
  including the J3 93.5 s break).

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
  worked out on expected prices before the draw (a hit's crit does not change where later bounce hits go within one action); a kernel
  hit that stands for several in-game hits on one enemy other than a bounce (a multi-hit Skill priced as one hit) draws once; states
  mixed by weight (`mixResults`) draw from the weighted mean of their crit inputs.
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
- **Not modelled.** A dispel before the lost turn (the Elation Instant's STAT_CTRL dispel, `StageAbility_Elation.json`
  `BattleEventAbility_Elation_00_Skill04_01`; the user saw Archer freed and still delayed, IN-GAME CHECK FV2): after it only the delay
  would stay. Mem's actions that its owner triggers (Mem's Support from RMC's Ultimate) are not blocked while Mem is Imprisoned.
- **Tests.** `src/battle/allyImprisonment.test.ts` (delay and lost turn, expected-value and other draws unchanged, delay 0, the
  Ultimate bar, the landing rate with Effect Hit Rate, Effect RES, rolls and bounce hits, no stacking, the runner, a downed ally,
  the drawn list), `src/stage/stage.test.ts` (the field and bad values), `src/cli/args.test.ts` (the flag).

## Ally crowd control (local fork 2026-12-13, job pf-cc; framework audit `audit-boss-mechanics-2026-12-10`, recording rec-2038)

- **One store.** Every enemy crowd control on an ally lives in `Battle.allyCc` (ally -> kind: `imprison`, `strong-reverberation`, ...):
  the ally's next turn is lost (the state ends with it), no Ultimate meanwhile (policy rules for it do not apply), cleared when the
  ally is downed or leaves. `Battle.enemyCrowdControlled()` lists the holders and `Battle.removeEnemyCrowdControl(ally)` dispels one
  (turn and Ultimate back, the delay already given stays). Every kind but Imprisonment's roll lands through `landAllyCc` (the
  delay at once). These are the names the unmerged `global-buffs` branch (Silver Wolf LV.999's Firewall, 94e5ee4) calls on the
  Imprisonment-only store: merging it means its `blocks` / `crowdControlLanded` hooks go into `landAllyCc` and `imprisonAlly`.
- **Reverberation -> Strong Reverberation.** Game data: `MCommon_Unstable` / `MCommon_Shake`, defined in
  `Monster_W2_Valkyrie01_00_Ability.json` (GlobalModifiers). Unstable (Reverberation, a debuff, no LifeStepMoment: it ticks at the
  owner's turn end) on `OnAfterBeingAttacked` adds Shake with LifeTime 1 and no Chance, then removes itself. Shake (Strong
  Reverberation): flags DisableAction, STAT_CTRL_Shake, STAT_CTRL; OnCreate `ModifyActionDelay` + the caster's
  `MDF_Shake_ActionDelayRatio`; OnStack `AttachSkillTypeDisable Ultra`. Stage field `ally_reverberation` {chance, effect_hit_rate,
  delay, turns, pick?, while_war_armor?} (`EnemyAttack.allyReverberation`): after the attack's damage, each ally it hit that holds
  neither rolls min(1, chance x (1 + EHR) x (1 - Effect RES)) (a memosprite counts Effect RES 0); `pick` draws the rollers among the
  allies holding neither (the Envoy's AoE: 2 when >= 3 qualify, else 1); `while_war_armor` scales the chance by the War Armor left
  (an expected value: read as the chance a layer is still there). A later enemy attack that hits a Reverberating ally turns it
  Strong: the delay at once, the next turn lost. Without drawn enemy targets (`--random-draw` without `ally-targets`) an ally's hits
  of a single-target attack are its aggro share: both the new Reverberation and the conversion then happen with chance min(1, hits).
  - Spectral Envoy (MoC 1036 n3, 2013020): Subdue 70% / Revert 35% (Skill0N[1]), 2 turns (Skill0N[2]), delay 0.7 (written in the
    ability). Its Soul Warrant (`strong_reverberation_lock` {held, else}; `MMonster_W2_Valkyrie02_00_RemoveOneMore`): when an ally gets
    Strong Reverberation outside the Envoy's own turn, or at the end of its turn if an ally holds it, a not-broken, not-Frozen Envoy
    without a lock locks on to a random ally holding it (the game prefers allies whose ActionDelay is above a value: not modelled);
    while locked it holds no OneMorePerTurn; its next action is Heaven's Fall (Skill04: 4 x 25% of Skill04[0] + Skill04[1] = 600%)
    on that ally, which then loses Strong Reverberation (its turn comes back, the delay stays), or Skill06 if the ally no longer holds
    it; its pattern step is not used up (the AI counter does not move). A Weakness Break ends the lock. **[Design · small]** A locked
    ally that is off the field when the Envoy acts (not targetable: Phainon's teammates during his transformation) counts as gone:
    Skill06 by aggro (alternatives: Heaven's Fall waits, or hits Khaslana; not in the data we read). A taunt (forced target) on an
    untargetable ally leaves the attack to aggro (before: every share 0, which stopped a drawn run).
  - Furiae Warrior (PF 2028 n1, 4012010): 40% (Skill01[1]), 1 turn, delay 0.4 (Skill01[3]) while it holds War Armor. At 0 layers it
    Reverberates itself (`MCommon_Unstable_Monster`): not modelled, mechanic warning `self-reverberation:at-0-war-armor`.
  - PF Spectral Envoy (201302012): its sequence AI uses only Skill01, so it inflicts nothing and never uses Heaven's Fall, but its
    passive still locks on to a Warrior's Strong Reverberation and so loses its extra action until it is Weakness Broken
    (`strong_reverberation_lock: {}`; read from the data, IN-GAME CHECK RV-PF).
- **Freeze.** Game data: `MCommon_CTRL_Frozen` (`GlobalModifier_Common_Specific.json`): DisableAction, STAT_CTRL; OnStack
  `AttachSkillTypeDisable Ultra`; Stacking ReplaceByCaster; OnPhase1 (each turn it is held) Ice DMG of the caster's
  `Modifier_Frozen_DamagePercentage` (AttackType Pursued, the caster's snapshot ATK) and `ModifyCurrentSkillDelayCost Set DelayCost`
  (the hash -905709724 is the game hash of "DelayCost"). Stage field `ally_freeze` {chance, effect_hit_rate, turns, multiplier,
  delay_cost} (`EnemyAttack.allyFreeze`): on a hit, Freeze lands at min(1, hits) x min(1, chance x (1 + EHR) x (1 - Effect RES));
  each of its `turns` frozen turns is lost, starts with `multiplier` x the attacker's ATK as Ice damage (DEF, DMG taken and the
  enemy's DMG dealt apply, as an attack; `Enemies.allyAdditionalDamage`) and costs `delay_cost` of a gauge; no delay at landing, no
  Ultimate while held; a dispel (`removeEnemyCrowdControl`) ends it. Kind `freeze` in the store.
  - Cocolia (PF 2028 n2, 100401012): Hoarfrost of Eternal Isolation (Skill04, tag "Impair": before, a no-op with its damage left out)
    is now a single-target hit of Skill04[0] = 150% that Freezes the target, Chance 1 (written in the ability), LifeTime Skill04[1] =
    2, tick Skill04[2] = 150%. Effect Hit Rate 0.28 (Lv85): it lands for certain on an ally below 21.9% Effect RES.
  - **[Design · small] DelayCost.** Cocolia does not pass `DelayCost` (a tutorial passes 1); read as 0.5, the thaw advance NouSR
    uses for a break Freeze (`THAW_ADVANCE`; the KQM speed guide's 50% advance). So her Freeze costs two lost turns worth one gauge
    together. Alternatives: 0 (both frozen turns cost nothing: only the ticks) or 1 (two full gauges). IN-GAME CHECK FZ1.
- **Happiness, Happiness Puppet, Inverted Severance (Archlotus, PF 2028 n3, 5024014).** Game data:
  `Monster_W5_Ripper_00_Ability.json`, the `_FantasticStory` branches (framework decode `.work/runs-out/pf-cc-archlotus-decode.md`);
  `src/battle/happiness.ts`. Illwish Spray (Skill04) now hits every character (not memosprites) for Skill04[0] and gives +Skill04[9]
  Happiness (max Skill04[1] + Skill04[3], lasts Skill04[2] of the ally's turns, not refreshed); +Skill04[3] at each turn start, -1 per
  attack and per kill; at 0 Inverted Severance (+Skill04[7] CRIT DMG for Skill04[8] turns, no Puppet meanwhile); at a turn end with
  >= Skill04[1] the ally becomes a Happiness Puppet for Skill06[2] turns. Euphoric Embrace (Skill06) makes every character without
  Inverted Severance a Puppet for Skill06[1] turns, only while the Archlotus holds Wicked Grin (+1 per Illwish Lotus First Bloom, up
  to 10, cleared by its Laughter's End); turns add up on a Puppet. A Puppet's turn is the enemy's: Outrage (PassiveSkill02[0], always
  with no teammate standing) for +Skill06[3] Punchline (+Skill06[5] on the Skill06[4] roll against a Minion), else Dominance on a
  random teammate for PassiveSkill02[1] (x PassiveSkill02[4] on the roll) x the Archlotus' ATK x clamp(ally ATK / team mean ATK,
  PassiveSkill02[3], PassiveSkill02[2]); no Ultimate meanwhile; a dispel ends it. Siphon Woe (Skill03: Skill03[0] of each afflicted
  ally's Max HP, 10 Energy, heals Skill03[1] of its Max HP per ally) replaces Rift Pistil while an ally holds Happiness or is a Puppet
  (pattern step `afflicted?skill03:skill01`, stage branch `afflicted`). Stage fields `ally_happiness`, `ally_puppet`, `boss_stack`,
  `siphon`, `characters_only`.
  - **[Design · big] In the expected-value run.** Unlike Reverberation and Freeze no step has a Chance and the Spray hits everyone, so
    Happiness, the Puppets, Inverted Severance and Siphon Woe run in the EV battle; only the Puppet's own turn is a draw (Outrage or
    Dominance, the 10% roll, the teammate hit), weighted by its chances in EV (Punchline and charm damage spread over the teammates)
    and drawn with `--random-draw ally-cc`. This moves PF n3 prices (Elation n3 38,040 -> 37,000 on the first smoke run).
    Alternatives: (b) Monte Carlo only, as Reverberation (EV unchanged; the Spray damage alone still in EV); (c) EV without the
    Puppet's turn loss (keeps Punchline, drops the lost turn: not faithful). **Decided (user 2026-12-14): in EV, as built.**
  - **Not modelled.** Outrage's damage on enemies; the break's AIFlag 6 branch; Charging's Protected weaknesses; Wicked Grin's DMG
    bonus (its scaling is unsettled: IN-GAME CHECK HP1); memosprite ATK in the charm's mean (characters only).
- **Recording.** rec-2038 (framework `.work/runs-out/rec-2038-herta-decode.md` Q6): the Envoy's AoE Strongly Reverberated Tribbie
  at ~158 s, her cycle-2 turn moved into cycle 3 ("70" with a down arrow: the 0.7 delay), Firewall then dispelled it and the delay
  stayed. RV1 ("lost turn vs 70% delay"): both; the data gives the lost turn, the recording the delay surviving a dispel.
- **Expected value. [Design · big]** Reverberation is chance-based and its conversion needs a second hit: it stays out of the
  expected-value run, as Imprisonment (a lost turn cannot be scaled by a chance; a chance-weighted delay would move every price for an
  effect that often does not happen). Alternatives: (b) the delay part times the landing chance in EV (moves the MoC n3 anchors; not
  built); (c) the whole CC in EV above a chance threshold (not built). Freeze stays out too, though certain on most allies: the
  expected-value run does not pick one target for a single-target attack (it spreads it by aggro share), so there is no one ally to
  freeze (alternative: freeze the ally with the largest share in EV; not built). Drawn with `--random-draw ally-cc`.
  **Decided (user 2026-12-14): chance-based CC (Strong Reverberation, Freeze) in the drawn runs only; EV pricing unchanged.**
- **Not modelled.** Attacks by allies on allies (Aha's Laughter hits on allies would count as "being attacked": IN-GAME CHECK);
  Skill02's targeting that skips Strongly Reverberating allies; the Warrior's self-Reverberation; Firewall (branch `global-buffs`).
- **Tests.** `src/battle/allyReverberation.test.ts`, `src/battle/allyFreeze.test.ts`, `src/battle/happiness.test.ts`,
  `src/stage/stage.test.ts` (fields, bad values, the generated Envoy / Warrior / Cocolia / Archlotus).

## Survival-aware play (local fork 2026-12-18; framework job as-n2-calib round 2)

Generic pieces a policy can use on any team and stage; no stage is special-cased and no default play changes (a scenario that does
not name them runs as before). Built because every scripted play on AS Node 2 (the Guide of Withering and Decay) wiped once its
Atrophy became fixed damage: the recordings (framework rec-0030 / rec-0041) show the player healing allies in Death Rattle, keeping a
Skill Point for Hyacine and aiming at an Arm whose Break heals allies below 0 HP.

- **Quantities.** `team.allies_below_zero` (characters standing below 0 HP: a `negative-hp` stage's Death Rattle); `team.lowest_hp_share`
  (the lowest HP / Max HP among standing characters, below 0 in Death Rattle, 1 with nobody standing; memosprites and summons are not
  counted); `battle.charge_gauge` (the fullest gauge, 0 to 1, of an enemy on the field charging a `ChargeState`; 0 when none is or
  once the state is entered).
- **Targeting strategy `lowest-toughness-first`.** For a policy rule (`enemy_target`): each enemy's Toughness left divided by the
  chance it is weak to the acting character's Type (`weaknessChance`: listed, lent and applied Weaknesses), lowest first; enemies the
  character cannot weaken, or whose Toughness cannot be reduced now (broken, protected, behind a barrier), are skipped; none left:
  `highest-hp`. As the scenario's `targeting` (no acting character) it is the Toughness left alone. A NaN cost throws (fail fast).
- **Kits that pick their own main target follow the rule's pick.** `Battle.ruleEnemyTarget` is the enemy a rule names while its action
  runs; The Herta's Enhanced Skill aims there instead of at the most-stacked enemy (the recordings retarget it on to the left Arm).
  Without such a rule the aim is unchanged (most-stacked, the K30 option; the Enhanced Skill's aim does not follow taunts, as before).
- **Tests.** `src/battle/stage.test.ts` ("lowest-toughness-first", "survival quantities"), `src/battle/enemyPressure.test.ts`
  (`battle.charge_gauge`), `src/kits/theHerta.test.ts` (a rule's `enemy_target` aims the Enhanced Skill).
- **Use.** The framework adds the rules (heal below 0, aim to break, keep a Skill Point for the healer) as a policy edit list
  (framework `optimizer/policy-variants`); whether Starward plays them by default is a framework decision.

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
| K17 | Enemies hit by random hits (2026-11-13) | Effects that count "per enemy hit" use the expected number of distinct enemies an action hits, not every enemy a random-target attack could reach (for 3 random hits on 5 enemies: 5 x (1 - (4/5)^3) = 2.44, not 5). Affects Tribbie's Zone instances and Pebble energy, Eternal Calculus's stacks and its 3-enemy SPD buff. **Local fork, 2026-12-13 (framework job loose-ends):** an enemy the action takes to 0 HP is an enemy hit: it waits in limbo (off `Enemies.ids`) until the action ends, so the exact count over an action's attacks (`hitProbability.ts`) takes each attack's own field (`ActionHits.fields`, recorded by `ActionFields`: the line when it was dealt). The Herta's Aloofly Honest (Energy, +1 stack, Answer) and Eternal Calculus's SPD counted only the survivors before (framework ledger 180's leftover Energy on PF 2028 node 2) |
| K14f | Swapping SPD boots away (2026-11-13) | Option A: a standard-build override that changes the Feet main stat leaves the distributed rolls as they are, runs at the resulting SPD, and reports in the run result that the SPD target was missed (by how much). SPD is never re-solved silently. **Superseded in part by K32 (2026-11-15):** the loader now re-solves SPD for the actual main stats and says so in the echo (`spdSolved`), so a Feet swap no longer misses unless no roll count reaches the target (then `spd-target-missed` as described here); an explicit `distributed` is still taken as given and still warns. **Confirmed by Smitty 2026-11-16:** keep re-solving; a user who wants "swap boots and lose the speed" gives the split explicitly |
| K18 | Schema drafts approved (2026-11-13) | Smitty approved `schema/standard-build.schema.json` with the 14 files in `data/standard-builds/`, the override proposal (`docs/proposals/scenario-standard-build-override.md`, with K14c's re-split rule) and the levels proposal (`docs/proposals/scenario-ability-trace-levels.md`) |
| K19 | Warnings are structured (2026-11-13) | Every run warning carries a severity, a short stable code (e.g. `spd-target-missed`, `undecided-tie`, `spd-may-be-understated`), the message, and where it applies (team, enemy count, member). Front ends render them: the CLI in red with a warning sign, a web UI as a warning box. Part of the results format (K8) |
| K20 | Level data in the repo (2026-11-13) | Ability max levels, per-level values (1 to 15) and trace lists are extracted by a script from the game data into a small committed file under `data/`, regenerated when the game version changes. Numbers only, no game text. Users need no game-data download |
| K21 | Thresholds on random-hit counts (2026-11-13) | A buff that needs "N or more enemies hit" is applied scaled by the chance the condition holds (P(N or more) x the buff), the expected value of the buff itself, with no cliff. First case: Eternal Calculus's SPD buff |
| K22 | Random-target debuffs (2026-11-14) | A debuff from a random-target hit is present on each enemy with the chance it landed there (expected value), not on every enemy the hit could reach. Debuff counts become expected values; thresholds on them use K21's scaled form; "once per action" triggers use the chance. Silver Wolf's random Bug is each of ATK, DEF and SPD at 1/3. Affects Silver Wolf, Welt's Skill slow, Along the Passing Shore on bounces, and every debuff consumer (Acheron's talent, Pioneer Diver, Good Night and Sleep Well, Silver Wolf E1/E4/E6) |
| K23 | Extra hits for teammates (2026-11-14) | A damage request can carry extra Additional DMG hits. A kit hands one to a teammate through its teammate state, and it is priced in that teammate's own request (the teammate's ATK, crits, element and buffs). First use: Dan Heng • Permansor Terrae's Bondmate Additional DMG (enhanced Souldragon, Sublimity, E6), which Fribbels does not price. Built 2026-11-14: Fribbels builds all hits in one pass inside `generateContext`, so the adapter adds the extra hit through Fribbels' own per-character `actionModifiers` hook (the extension point its Hidden Shadow light cone uses), for one synchronous call, restored afterwards, and reports it as ability `EXTRA`. Priced exactly as Fribbels' own Additional hits (tested against Pela with Hidden Shadow and Tribbie's Zone) **Local fork, 2026-12-04:** (1) an extra hit can also be Elation DMG (`damageType: 'ELATION'`, its Elation multiple and Punchline; built as Fribbels' Pearl builds her procs), priced on the receiving member's Elation stats; matches Fribbels' own Elation hits (Pearl's proc, her proc on an ally's Elation Skill, her Imagenate hit) exactly. First use: Pearl's procs and her Aesthetic Archetype's Ice Elation DMG. (2) An extra hit of another element than its attacker's is priced against the enemy's weakness to its own element: the battle asks the kernel once more with `elementalWeak` flipped and takes only those hits from that answer. (3) `Battle.kernelHits(attacker, ability, enemy?)` exposes the hit list (Yao Guang's Great Boon). (4) Equipment modules' attacker and teammate states can carry `injectedBuffs` (K15a), merged as a kit's (a teammate's only when aimed at the team): Flowing Nightglow's Cadenza DMG on the wearer, Dreamlit Actor's CRIT DMG on the allies that are not the ability's target |
| K24 | Break effects are debuffs (2026-11-14) | Each break effect NouSR models (Entanglement and Imprisonment delays, Imprisonment's slow, Freeze) counts as a debuff while it lasts, and one shared Imprisoned state serves both a break and Welt. Damage over time stays out (K7b) |
| K25 | Netherwing burn or hold (2026-11-15) | Both are modelled and the user picks per scenario: burn (Breath into the finisher on Netherwing's first turn, what the game's auto-battle does, the default) or hold (Breath only above 25% HP until a chosen turn 2 or 3, Claw Splits the Veil on held turns with no HP above 25%, finish on that turn). Built as Castorice's `finishOnTurn`, set from a scenario with `kit_options.netherwing_finish_turn` (K27). Purpose: the experiment under "Planned experiments" |
| K26 | Demiurge's order (2026-11-15) | Demiurge's choice turns follow a user-set order (an ally key per Ode, or attack), as part of the rotation, e.g. Hyacine, Castorice, Robin (never Cyrene herself: the Ode cannot target her, settled 2026-11-15). Every option like this has a finite, schema-declared domain so the optimizer can search it. Scenario field `kit_options.demiurge_order` / `after_order` (K27); the order's default (every other member in party order, then attack) is a placeholder that raises `kit-option-default-used`, to be replaced by a priority derived from runs before anyone outside the private beta relies on it; running past the list raises `kit-option-list-exhausted` |
| K27 | Kit options (2026-11-15) | A scenario member may carry `kit_options`, checked against `schema/kit-options/<character id>.schema.json` (`src/scenario/kitOptions.ts`). Every option has a finite domain and a default, enforced by a test, so an optimizer enumerates any kit's options from its schema; values naming members are checked against the team (`x-nousr-domain`; `exclude_self: true` also refuses the member's own key, which Cyrene's `demiurge_order` uses). Kits take them through `RegisteredKit.configure`; the run result echoes the options used and which were defaulted. Parallel search needs nothing more; branching on shared prefixes later needs kit state that can be snapshotted (kit state lives in closures today). Proposal: `docs/proposals/scenario-kit-options.md` |
| K28 | Anaxa's weaknesses (2026-11-15) | His kit counts each enemy's weakness types itself, as expected values, starting from the scenario's setting (S5): his implants and Sublimation raise the count, which drives Qualitative Disclosure, Qualitative Shift and The Great Cosmic Enterprise. Teammates' RES and toughness keep the scenario's list (a documented approximation). Under the default `"all"` every enemy has 7 types from the start, so default runs are unaffected. Per-enemy weaknesses in the engine are a roadmap item. hsr-simulator implements them per enemy. **(local fork, 2026-12-09, user decision):** implants and Sublimation now count for every attacker's toughness ("Applied Weaknesses"); RES keeps the enemy's own list (the data gives no RES change). **(local fork, 2026-12-13, framework job loose-ends; AN-R2 settled by the user's recording rec-2038):** his Technique implants the Type of the character who entered battle (`STAT_TriggerBattleCharacter`), the team's overworld leader: a scenario team's optional `leader` (a member key), `BattleSetup.leader` / `Battle.leader`, default the first member (it was always Wind). Dan Heng • Permansor Terrae's `technique_bondmate` names the same character for his Technique but keeps its own option and default (the first other member) |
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
`techniqueAttack` (Archer's Talent reacts to it). Used by the Trailblazer (Remembrance), priced on her Basic ATK request per 100% ATK,
Sparxie (50% ATK, first wave) and Silver Wolf LV.999's Technique box (every wave). Each is a game attack of its own (`standalone`, 2026-12-13):
War Armor, tally states and retaliation count it at its end, so Sparxie's hit and the box take two War Armor layers at battle entry as in
recording I1 (framework ledger 178).

**Action-scoped DMG factor (local fork, 2026-12-08):** `Battle.scaleActionDamage(factor, attacker?)`, called inside an action's body,
multiplies the multiples of every `attack` by that unit (default the actor) credited to the action: its body and the bare attacks its
`actionUsed` listeners book (another kit's proc dealt as that unit), not nested actions, True / flat DMG or Break DMG; read at each attack.
The game's pattern "modifier on the attacker for the ability's span, `OnBeforeHitAll` -> `ModifyDamageData`" (`OnBeforeHitAll` fires on
the owner's own hits, whoever's ability made them). Used by Silver Wolf LV.999's Enhanced Basic ATK (SW4, framework ledger 98).

**Not modelled yet:** the 200% ATK hit of Acheron's technique (Fribbels has no number for technique damage);
the technique's Quadrivalent Ascendance stack is modelled.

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
    Enterprise on a non-Anaxa wearer reads the scenario's count, not Anaxa's per-enemy count.
- **Next:** settle the standard-build SPD question and fix 1415.json, then one PR for the Castorice team and this one for The
  Herta and Anaxa. The period module (step 7) is built; the results report (K8) is built.
- **How waves run:** one branch per wave; Sonnet agents (medium effort) write each kit in its own files, never
  touching battle.ts or the registries; a separate Sonnet reviewer checks each kit against the text and Fribbels,
  with mutation tests; the orchestrator verifies, registers, commits, opens a PR; CI runs on the PR; Auto-fix on.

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
