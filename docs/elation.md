# The Elation path in NouSR

Status: built 2026-12-04 in the local fork (core: `src/battle/elation.ts`; first kit: Sparxie, `src/kits/sparxie.ts`). This file
is the model, the API kits use, and what is not settled.

## What the game says

From the 4.7.0 game text (`.gamedata/TextMapEN.json`; keys in the header of `src/battle/elation.ts`) and the kit texts of Sparxie
(1501), Yao Guang (1502), Pearl (1503) and Silver Wolf LV.999 (1506):

- **Punchline** is one pool "shared by the whole team". Kits gain it (Sparxie's Ultimate and Engagement Farming, Yao Guang's Basic
  ATK and Skill, Silver Wolf LV.999's Skill, ...).
- **Aha** appears on the action bar once the team has Punchline. Its SPD "increases based on the number of Elation characters".
  On its turn it triggers an **Aha Instant**: every unit able to use an **Elation Skill** uses it once, in "Participant ID" order;
  with none, Aha uses "Let There Be Laughter" (modelled since 2026-12-09, below). After Aha acts, all Punchline is consumed.
- **Certified Banger**: when the Instant ends, each participant gains a Certified Banger state worth the Punchline taken into
  account, for 2 turns. States add up; each has its own duration. Elation characters also enter it when combat starts. Kits deal
  extra Elation DMG "while holding Certified Banger", priced with their Certified Banger total as the Punchline count.
- Extra Aha turns (Yao Guang's Ultimate, the period below) use a **fixed** Punchline amount and consume nothing.
- **Elation DMG** = 7535.107 x multiple x (1 + Elation) x (1 + Merrymake) x (1 + 5P / (P + 240)) x DEF x RES x Vulnerability x
  CRIT x broken; no DMG Boost (Fribbels' `ElationDamageFunction`, damageCalculator.ts ~819). P is the Punchline taken into account
  (Certified Banger for hits the Certified Banger state produces).
  Neither count has an upper bound in the game (Certified Banger is the stacked property `ElationEchoPoint`, added without a
  limit; only Pearl's own Certified Banger is capped, at 50). Fribbels' sliders cap `punchlineStacks` at 100 and
  `certifiedBangerStacks` at 200 for its UI; the kernel lifts those maxima (`fribbelsKernel.ts` `UNBOUNDED_COUNT_IDS`), so
  every count reaches the hit as the kit sends it.

The numbers the text leaves out are from the HSR fandom wiki pages "Aha Instant", "Punchline" and "Certified Banger" (scraped into
`tools/FiniteHSR/hsr-data/data/combat_mechanics.json`; facts only): Aha's SPD formula, 1 Punchline per Elation character at battle
start and after each natural Instant, 20 Certified Banger per Elation character at battle start. All are IN-GAME CHECKs below.

## The model

- `battle.elation` (one per battle, created before equipment and kits). A team that never gains Punchline sees nothing: no Aha, no
  events, results byte-identical (the whole pre-existing suite pins this).
- **Pool**: `punchline` (live, an expected value), `accumulatedPunchline` (gains only, for Ever-Glorious Magical Girl).
- **Aha** is a battle-event unit `AHA_ID = 'elation.aha'` (`Battle.addBattleEvent`): on the timeline, not an ally, no HP or aggro,
  run by the core. SPD = 80 + SPD_1 / 5 + SPD_2 / 10 + SPD_3 / 20 + SPD_4 / 40 over the Elation characters on the field, fastest
  first (their timeline SPD, live: the timeline reads `baseSpdFn` every time, so a SPD buff on an Elation character rescales
  Aha's remaining time like any SPD change). It joins the bar with a full gauge at the first Punchline gained, leaves it (gauge
  kept) if the pool is ever 0, and comes back on the next gain.
- **Battle start** (`Battle.run`, before kits' `onBattleStart`): each Elation character gets a 20-point Certified Banger state; the
  team gains 1 Punchline per Elation character.
- **Aha's turn** (the Ultimate window opens before and after it, never inside, so Ultimates and extra turns asked for during the
  Instant come after it): `ahaInstantStarted`; then for each participant (an Elation character on the field with a registered
  Elation Skill whose `canUse` allows it, in party order) its skill runs as `performAction(member, name, 'elationSkill', ...)`,
  which emits `elationSkillStarted` first. The Punchline taken into account is the live pool on a natural turn (it may grow during
  the Instant) or the fixed amount on an extra turn. At the end: each participant gets a Certified Banger state of that amount; on
  a natural turn the pool is consumed to 0 (`punchlineChanged` reason 'consume') and refilled with 1 per Elation character; then
  `ahaInstantEnded`.
- **Certified Banger** is modifiers on the character with id prefix `elation.cb.` and `stacks` = points, 2 turns counted at the
  holder's turn ends (a state given during the holder's own turn does not count that turn).
- **Skill Points paid from a kit resource** (Sparxie's Thrill: "considered as consuming Skill Points"):
  `Battle.consumeSkillPointOffset(n, by, resource)` emits `skillPointsChanged` with `delta: -n`, `offset: resource` and the pool
  unchanged, so every consumption counter (Tengoku@Livestream, Sparkle's Figment) counts it.
- **Kernel**: an Elation DMG hit's `HitResult.scaling` is its Elation multiple, so parts state the text's Elation DMG percentages
  and the runner prices them per 100% as any hit. An ATK hit with an Elation term (Sparxie's Ultimate, "(0.6 x Elation + 50%) of
  ATK") reports `atkScaling + elationAtkScaling x Elation` with the Elation Fribbels used for that hit. `CombatStats.elation` and
  `.merrymaking` are reported.
- **Elation DMG on another member's stats** (K23 Elation extra hits, 2026-12-04): `ExtraHit` with `damageType: 'ELATION'`,
  `multiple` (the Elation multiple), `punchline` and an optional `element`. A kit's `teammateState` gives it to the member whose stats
  price it; the kernel builds it as Fribbels' Pearl builds her procs (`HitDefinitionBuilder.elation()`, no toughness) and returns it
  as ability `EXTRA`. A hit of another element than its attacker's is priced against the enemy's weakness to its own element (the
  battle asks the kernel a second time with the weakness flag flipped). First use: Pearl's proc on each ally's next attack, and the
  Ice Elation DMG on her Aesthetic Archetype's stats (60%, E6 240%). Matches Fribbels' own Elation hits exactly
  (`src/kernel/fribbels/extraHits.integration.test.ts`, `pearl.integration.test.ts`).
- **`Battle.kernelHits(attacker, ability, enemy?)`**: the kernel's hit list for an ability (copies), for a kit that has to find a
  hit whose position depends on the state (Yao Guang's Great Boon).
- **Period** `moc-2026-11-survival-of-the-fittest` (`src/periods/`): for a team with an Elation character, +5 Punchline when an
  ally uses an Ultimate, before its body (game data: `BattleEventAbility_Challenge_Month_49` OnListenBeforeSkillUse, framework ledger 55), and an Aha extra turn with a fixed 20 at the start of every cycle from the second on (before anyone's turn; none at the battle start: seen in game 2026-12-05, framework ledger row 41). A
  team with none: unchanged (Smitty, 2026-11-16).

## API for kits

Everything is on `battle.elation` (type `Elation`, `src/battle/elation.ts`) unless noted.

| Need | Call |
|---|---|
| Register the character's Elation Skill (in `create`) | `registerElationSkill(key, { name?, canUse?(instant), use(instant) })`. `use` runs inside the action; do the attacks with `ability: 'ELATION_SKILL'` |
| Punchline for an Elation Skill hit (`punchlineStacks` in `attackerState`) | `punchlineTakenIntoAccount()` (fixed amount in an extra turn, else the live pool) |
| "Punchline currently owned" (Sparxie's Frenzy, Fribbels teammate switches) | `punchline` |
| Gain / remove Punchline | `gainPunchline(n, source?)`, `losePunchline(n, source?)` |
| Total gained in the battle | `accumulatedPunchline` |
| Certified Banger points (`certifiedBangerStacks`) / holding it (`certifiedBanger`) | `certifiedBanger(key)`, `holdsCertifiedBanger(key)` |
| Give Certified Banger | `grantCertifiedBanger(key, points, { turns?, indefinite?, id?, source? })` (a named `id` is replaced by the next grant with that id: Pearl's indefinite, capped CB) ; `removeCertifiedBanger(key, id)` |
| +N turns on every CB state a member gains (Yao Guang's Felicity Ensemble) | `addCertifiedBangerDuration(key, n)` |
| Give Aha an extra turn with a fixed amount (Yao Guang's Ultimate: 20, 40 at E1) | `grantAhaExtraTurn({ fixedPunchline, source })` |
| Make a member use its Elation Skill at once, outside any Instant, with a fixed amount (the Elation Trailblazer's Ultimate: 20) | `useElationSkillNow(member, { fixedPunchline, source })`; `hasElationSkill(member)`. Its own action of kind 'elationSkill'; `instant.kind` 'insert'; `elationSkillStarted.insertedBy`; no Instant events, no Certified Banger, no consumption |
| The Instant in progress (kind, fixed amount, source, participants, current) | `instant` |
| Elation characters on the field / count / Aha's SPD | `elationCharacters()`, `elationCount()`, `ahaSpd()` |
| Thrill-like offsets | `battle.consumeSkillPointOffset(n, by, resource)` |
| Events | `punchlineChanged`, `ahaInstantStarted`, `elationSkillStarted`, `ahaInstantEnded`, `certifiedBangerGained`; `actionUsed` kind `'elationSkill'` |
| Policy quantities | `team.punchline`, `<member>.certified_banger` (every member) |

Notes for the kits still to write:
- **Yao Guang**: Fribbels' `yaoguangAhaInstant` teammate switch overrides every Elation character's Elation Skill Punchline with
  20/40; set it true only while `instant?.source` is her key, and grant the turn with the same amount. Her Great Boon reads the
  attacker's and her own Elation: `combatStats(...).elation`. Her E4 ("Elation Skill DMG becomes 150% in Aha's extra turn
  triggered by her Ultimate") can read `instant.source`.
- **Pearl**: her Certified Banger lasts indefinitely with a cap of 50 and is spent as Repellency: keep one named state
  (`grantCertifiedBanger(me, points, { id: 'pearl', indefinite: true })`). The Archetype's 30 CB / 60 Punchline for one extra turn:
  `grantCertifiedBanger(..., { id })` then `removeCertifiedBanger`, `gainPunchline(60)` then `losePunchline(60)`.
- **Trailblazer (Elation)** (8010, 2026-12-07, `src/kits/trailblazerElation.ts`): decoded from `Avatar_PlayerGirl_40_Ability.json`. Her
  Ultimate inserts the target's Elation Skill with `useElationSkillNow` (20 Punchline) after the Ultimate resolves, and declares its
  target with `Battle.targetAlly` (event `allyTargeted`) for Elation Brimming With Blessings. Participant ID 120.
- **Silver Wolf LV.999**: "Skill Point consumed by an ally" includes offsets: listen to `skillPointsChanged` with `delta < 0`. Her
  enhanced Elation Skill is a `canUse`/`use` switch on her registered skill.

## IN-GAME CHECKs (also in docs/in-game-checks.md, "Elation")

1. Aha's SPD = 80 + 1/5, 1/10, 1/20, 1/40 of the Elation characters' SPD, fastest first (wiki). Check: one Elation character at a
   known SPD, read Aha's action value on the bar at battle start (10,000 / SPD).
2. Punchline at battle start and after a natural Instant: 1 per Elation character (wiki).
3. 20 Certified Banger per Elation character at battle start, for 2 turns (wiki; turns not stated).
4. Certified Banger's 2 turns count down at the holder's turn ends.
5. Participant order = party order.
6. Aha leaving the bar at 0 Punchline keeps its gauge (only matters for a team whose Elation characters are all downed).
7. Survival of the Fittest: the +5 for an Ultimate comes BEFORE the Ultimate's hits (settled from the data, framework ledger 55); the
   cycle-start extra turn is taken before anyone's turn, from the second cycle on.
8. Sparxie: the gift law (below), Thrill spent before team Skill Points, the Ultimate's Punchline gained before its damage, the
   Skill's own Engagement Farming included in its 1 Skill Point and in the 20.
9. Mushy Shroomy's Adventures: the Elation Skill that applies the debuff already benefits; its 2 turns are the enemies' turns.
10. Ever-Glorious Magical Girl: "accumulated" counts from battle start.

## Sparxie's gifts (expected value)

The text: "Randomly gains one of the following gifts: Straight Fire (2 Punchline, 2 Skill Points) / Unreal Banger (1 Punchline)".
The Skill's data parameters are [20, 28, 3, 7, 4]. Read as a pool of 28 gifts holding 3 Straight Fire, drawn without replacement
with a fresh pool each livestream, and a Straight Fire forced on the 7th draw since the last one (pity carried across livestreams;
the "4" is unexplained): the kit carries the exact distribution of (Straight Fire left, Unreal Banger left, pity) and gives each
Engagement Farming 1 + p Punchline and 2p Skill Points, p the chance this draw is a Straight Fire (3/28 on a fresh pool with no
pity). Tested against a brute-force enumeration. The literal alternative (even odds: 1.5 Punchline, 1 Skill Point each) would make
long chains free; an in-game count of gifts over a few livestreams settles it.

## "Let There Be Laughter" (local fork, 2026-12-09)

Aha's turn with no participant and no stage Elation Skill. This happens to a team with no Elation character once a period gives it
Punchline (Survival of the Fittest, which since 2026-12-09 applies to every team), or to an Elation team with every Elation character
downed. Decoded from `BattleEventAbility_Elation_00_Skill41_Phase2` (StageAbility_Elation.json) and BattleEventSkillConfig 7000103
`[0.02, 3, 0.5, 0.5, 2]`:
- **The hits.** 10 hits, each a 50 / 50 pick between a random ally hit and a random enemy hit. An ally hit deals a fixed 1 Quantum
  DMG and gives `ModifySPNew` 2 Energy. An enemy hit deals 300% Quantum Elation DMG (`ByElationDamage`).
- **Not an Aha Instant.** There are no `ahaInstantStarted` / `ahaInstantEnded` events and no Certified Banger; the event
  `letThereBeLaughter` replaces them. A natural turn consumes the pool after it; an extra turn uses its fixed amount and consumes
  nothing.
- **Expected values.** Each enemy on the field takes 5 / n of the enemy hits. Each ally unit alive takes 5 / m of the ally hits;
  a memosprite's Energy goes to its owner (READING, as KE2).
- **One hit** (`laughterHit`): ElationBasicLevelDamage at Aha's level x 3 x (1 + 5P / (P + 240)) x DEF x RES x (1 + DMG taken) x
  0.9 unbroken. Aha's level is read as the stage's (the target's level); at level 95 the base is 9398.516 (Fribbels' 7535.107 is the
  level-80 row). Checked against MoC 1036 Node 1 on Hoolay (Quantum RES 20%, DEF factor 0.5):

  | Run | P | DMG taken | Model | Game |
  |---|---|---|---|---|
  | User recording | 20 | 32% | 18,551 | 18,551 |
  | 3-cost showcase | 35 | 32% | 21,924 | 21,924 |
  | 6-cost showcase | 20 | 12% | 15,740 | 15,740 |
  | 5-cost showcase | 30 | 32% | 3 x 20,842 = 62,526 | 62,520 |

  P 30 is itself a reading of that run. The level-80 reading would give 13,905 for the first row.
- **Debuffs.** DMG taken, DEF and RES debuffs come from `Battle.enemyDebuffs`, the sources kits register: Sparkle's Figment,
  Rin Tohsaka's Ultimate DMG taken, and The Finale of a Lie's Umbra Devourer. Any other debuff is left out, so the hit is
  under-priced for teams that rely on one.
- **Damage tally.** The damage lowers enemy HP but is not in `totalDamage` or any member's damage.
- **Aha's gauge** is kept at a MoC wave change (`Timeline.resetGauges(keep)`).
- **IN-GAME CHECKs** (docs/in-game-checks.md, Elation, item 9): the ERR scaling of the 2 Energy; the memosprite reading; Aha's level
  on a stage whose enemies differ in level.

## NOT MODELLED

- The Rocking Rebel / any "Aha Instant starts" listener does not fire on "Let There Be Laughter" (it is not an Instant: the data
  inserts it with no StartElationTime). Random spreads of the 10 hits are priced as their expectation.
- Crowd Control dispel at the Instant's start (allies are never crowd-controlled in NouSR); waves, kills, enemies entering.
- Aeon Aha (1511) has a kit (src/kits/aeonAha.ts, 2026-12-11): what the other Elation kits' "Faces of Elation" Innate Traces do
  outside the damage formula (Fribbels prices the damage part through her teammate `facesOfElation`) is not modelled; the kit reports
  it once per battle.
- Ability levels below maximum for Sparxie (no level table for 1501 yet).
