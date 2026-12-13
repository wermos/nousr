# In-game checks

> **Players: you can contribute here without writing code.** Each check below is a question the game's text does not settle.
> Pick one, follow its steps in the game, and report what you saw with the
> [in-game check result issue template](../.github/ISSUE_TEMPLATE/in_game_check.md) (which check, what you saw, screenshots,
> game version). See [CONTRIBUTING.md](../CONTRIBUTING.md#contributing-in-game-checks-without-code). The maintainer or an agent
> applies the answer to the code.

A to-do list for Smitty, to work through in the game when there's time. Each check answers a question the game text
doesn't settle. The simulator already does one thing for each (marked `IN-GAME CHECK` in the code), and the check says
whether that's right. **You only need to write down what you see.** Claude does the arithmetic and updates the code.

How to use it:
- Work top to bottom. Tier 1 changes results the most for the teams being built now.
- Under each check, fill in **Result** with what you saw (numbers, screenshots, "yes/no"). Partial results help too.
- Then tell Claude "in-game checks are filled in". It reads this file, applies the answers, and moves each one to
  DESIGN.md as "Settled by Smitty".

Notes on the steps:
- UI steps are written from memory (Recalled), not checked against the 4.7 client. If a button or panel is somewhere else,
  use whatever shows the same thing and note it.
- **Crits:** these checks compare single damage numbers, and a crit can make one hit look bigger for no other reason.
  Compare non-crit hits with non-crit hits. Crit numbers look different on screen (bigger, with a crit marker).
- **Memory of Chaos** matters only where a check says so (its 50% starting energy). Anywhere else, any battle works:
  an overworld enemy, a Calyx, or Simulated Universe.
- A screenshot of a buff list or a damage number is a perfectly good result.

---

## Done (Smitty, 2026-11-15)

Results recorded here. Claude applies each to the code and moves it to DESIGN.md as "Settled by Smitty".

| # | Check | Result |
|---|---|---|
| 1 | Cyrene: Ode to Ego | **Always on.** Every Minuet gets bounces. "This Ode, to All Lives" **cannot target Cyrene herself** |
| 2 | Cyrene: Ultimate cost | First Ultimate **needs 24, spends 12** (leaves 12). Reunion at First Sight spends 12 |
| 3 | Cyrene: Memory of Chaos start | 0 + trace only (6 of 24 with 3 Chrysos Heir / Remembrance teammates, E0/E1). The 50% start energy adds nothing. The sim already does this |
| 4 | Castorice: overheal and Newbud | **Overheal counts.** Newbud 47% to 63% from Hyacine's Ultimate on 3 full-HP allies |
| 5 | Hyacine: Ultimate heal | **Before After Rain's buff.** 4,946 Max HP, 34.5% Outgoing Healing, Lv10: +1,073 on allies, +1,288 on Little Ica. Computed by Claude: before-Rain plus a likely +20% (her Technique) gives 1,067, after-Rain gives about 1,214; Ica is exactly 1.2x |
| 6 | Along the Passing Shore | **The applying hit already gets the bonus** (Fribbels' reading). Non-crit 2,028 then 2,842 with Sunday's +53%: 2,842 / 2,028 = 1.4014, matching 1.85 / 1.32 = 1.4015 |
| 10 | Cyrene: first Ultimate's Story | **2 Story** (1 for the Ultimate, 1 for the summon) |
| 11 | Cyrene: order | **Teammates' Ultimates come before Demiurge's extra turn** |

Also from screenshots: Demiurge is Out-of-Bounds, Netherwing is Backup, Little Ica is a normal unit (DESIGN.md, Memosprites row).

## Tier 1: big effect on results

All six Tier 1 checks are settled (the "Done" table above). Each is applied in the code and recorded in DESIGN.md (Open questions
table) as settled; their `IN-GAME CHECK` notes now read "Settled by Smitty in game, 2026-11-15".

1. Cyrene: Ode to Ego is always on, and "This Ode, to All Lives" cannot target her. Settled by Smitty in game, 2026-11-15.
2. Cyrene: the first Ultimate needs 24 and spends 12; Reunion at First Sight spends 12. Settled by Smitty in game, 2026-11-15.
3. Cyrene: Recollection at the start of a Memory of Chaos battle is 0 + trace. Settled by Smitty in game, 2026-11-15.
4. Castorice: overheal counts for Newbud. Settled by Smitty in game, 2026-11-15.
5. Hyacine: the Ultimate's heal uses her Max HP before After Rain's buff. Settled by Smitty in game, 2026-11-15.
6. Along the Passing Shore: the hit that applies Mirage Fizzle already gets the bonus. Settled by Smitty in game, 2026-11-15.

### 7. Anaxa: how much energy does his Skill give?

**Settled by the data (local fork, 2026-12-06, framework review-inherited-kits-a AN-5):** every base hit of the Skill carries
`SPHitRatio` 1 (30 for 1 + 4); the Ode's 3 extra bounces carry 0 (direction of one comparison inferred), so 30 with the Ode too, and
the kit now gives 30. A recording of step 2 (+30 x ERR) is still a cheap confirmation (AN-C4).

**Why it matters:** it sets how often he uses his Ultimate. The game data prints "+6" for the Skill. For Welt's Skill the data
also printed 6, and you measured 30 in game (6 per hit, 5 hits), so the sim gives Anaxa 6 per Skill instance: 30 for a normal
Skill (1 + 4 instances), 48 with Cyrene's Ode to Reason (3 more instances). Not checked for Anaxa himself. With 6 per Skill he
used his Ultimate only 1 to 2 times in 5 cycles in a test run. Code: `src/kits/anaxa.ts`, `SKILL_ENERGY`.

**Steps:**
1. Any battle, **one** enemy that is **not** yet weak to 5 types (so his talent's extra Skill does not come out and add
   energy): for example an enemy with 3 weaknesses, on the first Skill of the fight.
2. Write down Anaxa's energy just before his Skill and just after it (before anyone else acts).
3. If you have Cyrene: after Demiurge uses Ode to Reason on him, do the same for that Skill.

**Read it as:**
- About +30 (times his Energy Regeneration Rate): 6 per instance. The sim is right.
- About +6: 6 per Skill. The sim gives him far too much energy.
- With the Ode, about +48: per instance, the extra 3 count. About +30: the Ode's instances give none.

**Result:**

### 8. The Herta: does the Interpretation bonus apply once, or on every hit of Hear Me Out?

**Why it matters:** at 42 stacks with 2 Erudition characters the bonus is +739% of ATK on the primary target (42 x 8.8% x 2).
Added once (Fribbels, and the sim) or on each of the 3 hits on that enemy is a 3x difference on most of her damage.
Code: `src/kits/theHerta.ts` header.

**Steps:**
1. The Herta with Inspiration (after her Ultimate), **one** enemy with a known Interpretation count (the stack number on it).
2. Use Hear Me Out and look at the three hits on that enemy (not the last all-enemy hit). Use non-crit numbers.

**Read it as:**
- The first hit clearly bigger than the next two: the bonus is added once. The sim is right.
- All three about equal and large: the bonus is on every hit. The sim undercounts her.

**Result:** (local fork, 2026-12-06) neither: the three hits are equal and plain (80%); the bonus is on the last all-enemy hit
(framework ledger 1 and 22, and her ability config). See "The Herta and Phainon from their ability configs" at the end.

---

### 9. Sacerdos' Relived Ordeal: whose turns count down the stack, and does a new stack renew it?

**Why it matters:** this decides how often Jing Yuan (or Acheron) has 1 or 2 stacks of +18% CRIT DMG from Sunday's set. The sim
counts the 2 turns on the **ally holding it**, at the end of each of their turns (the turn Sunday gives it in doesn't count), and a
new stack renews the duration of both. If it counts on Sunday's turns instead, or a new stack doesn't renew the old one, the uptime
of the second stack changes. Code: `src/equipment/sacerdosRelivedOrdeal.ts` header.

**Setup:** Sunday wearing 4 pieces of Sacerdos' Relived Ordeal, plus a damage dealer that isn't Harmony (Jing Yuan or Acheron),
plus anyone else. Any battle.

**Steps:**
1. Use Sunday's **Skill** on the damage dealer. They act immediately (his Skill pulls them forward).
2. Before they act, open their buff list and find the Sacerdos' Relived Ordeal buff. Write down its stack count and turns left.
3. Let the damage dealer take that turn. Open their buff list again and write down stacks and turns left.
4. On Sunday's next turn, use his **Skill** on the same ally again. Write down stacks and turns left right after.
5. Let a few turns pass without Sunday buffing that ally (use his Basic ATK) and note when the buff disappears: after the ally's own
   turn, or after Sunday's turn?

**Read it as:**
- Turns left drop after the **ally's** turns and the buff ends after the ally's 2nd turn: the sim is right on whose turns.
- Turns left drop after **Sunday's** turns: the clock is Sunday's.
- At step 4: 2 stacks with turns left back at 2: a new stack renews both (the sim's reading). 2 stacks but the turns left stay where
  they were: no renewal.

**Result:**

## Tier 2: smaller effect

Short procedures. Same idea: write down what you see.

10. **Hyacine's Technique** (code: hyacine.ts header). Start a battle with her Technique used, then look at Little Ica's first
   Rainclouds damage. Compare it with a battle where the Technique wasn't used, and note whether allies were at full HP when
   it healed them. Question: does the Technique's battle-start heal count toward Ica's healing tally? Also, does the team's
   Max HP go up by 20% for 2 turns? **Modelled 2026-11-15 (K31), five readings to check:** (a) the heal comes first and the
   Max HP buff after (allies start at full HP, so the heal is all overheal); (b) the 2 turns count down by each ally's own
   turns; (c) only characters get the heal and the buff, no memosprite; (d) the heal takes her Outgoing Healing; (e) the
   Max HP buff does not raise current HP. **Result:**
11. **Hyacine's After Rain duration after an out-of-turn Ultimate.** Use her Ultimate between two of her turns, then count
   how many of her own actions After Rain is still up for: 2 or 3? **Result:**
12. **Take Sky in Hand during After Rain.** When it triggers, does the ally who lost HP also get the "all allies" heal (two
   heal numbers)? Does Little Ica heal herself? **Settled by the data (2026-12-06, review HY-1):** yes and yes, and one check pays
   one 4% cost and gives one team heal however many allies lost HP (the kit gave one per hurt ally until then). **Result:**
13. **Cyrene's first Ultimate: 1 or 2 Story?** Settled by Smitty in game, 2026-11-15: 2.
14. **Cyrene's Ultimate order.** Settled by Smitty in game, 2026-11-15: the teammates' Ultimates come before Demiurge's extra turn.
15. **Cyrene E6** (only if you have E6). Does the first Ode to Ego Minuet already have the enemies' DEF -20%? **Result:**
16. **Future and Ultimates.** After a teammate uses their Ultimate (or a follow-up), does Cyrene gain Recollection from it?
    The sim says only Basic ATK and Skill consume Future. **Result:**
17. **Cyrene's Max HP and current HP.** When Demiurge arrives and her Max HP goes up 24%, does her current HP go up too, or
    only the maximum? **Result:**
18. **World-Remaking Deliverer** (Robin or Cyrene wearing it). After a Skill that summons the memosprite, is the +15% team
    DMG on right away? If the memosprite leaves before her next Basic/Skill, does the buff end early? **Result:**
19. **Netherwing's last Breath and West Wind** (only matters if it ever expires at turn 3 without the finisher; today the
    sim's modes never let that happen). Skip unless convenient. **Result:**
20. **Robin with a non-heir Ode.** When Demiurge uses This Ode on Robin Summeretto, does the +40% DMG show on both Robin and
    the Songbirds? **Result:**
21. **Can enemies hit the Summer Songbirds?** They show no Backup or Out-of-Bounds tag (like Little Ica, a normal unit),
    and a screenshot showed them with 2 debuffs and lost HP. During Fever, open their details and tap the debuff list: what
    are the debuffs and who applied them? An enemy debuff means enemies can target them. Any enemy damage number on them
    settles it too. **Result (2026-11-15):** a boss's "Target Locked On" and two enemy DoTs were on them; no tag. Switched to a normal unit. Final proof, if convenient: a damage number on them when that boss's "Desmios Evangelion" (damage split across all locked-on targets) lands.

22. **Sacerdos' Relived Ordeal on Sunday himself** (code: sacerdosRelivedOrdeal.ts header). Use Sunday's Ultimate on **Sunday
    himself**. Does a Sacerdos' Relived Ordeal stack appear in **his** buff list? The sim gives none (its NOT MODELLED case).
    **Result:**
23. **Sacerdos' Relived Ordeal after Sunday is knocked down.** If Sunday goes down while an ally holds his Sacerdos stack, does the
    stack stay on the ally until it runs out? The sim keeps it. Skip unless it happens. **Result:**
24. **Two Sacerdos wearers** (only if you ever field two). Do their stacks share one cap of 2, or can an ally hold 2 from each? The sim
    keeps them apart. Skip unless convenient. **Result:**
25. **Self-Enshrouded Recluse on Dan Heng PT himself** (code: selfEnshroudedRecluse.ts header). After his Skill shields the team,
    open **his own** buff list (or his character stats in battle). Does he get the +15% CRIT DMG from his own set while he holds his
    own shield? The sim says yes. **Result:**
26. **Self-Enshrouded Recluse after Dan Heng PT is knocked down.** If he goes down while allies still hold his shield, does their
    +15% CRIT DMG stay until the shield ends? The sim keeps it. Skip unless it happens. **Result:**

27. **Anaxa's talent extra Skill gives energy and stacks?** Basic ATK on an enemy already weak to 5+ types, so the extra Skill
    comes out. Energy gained: 20 + 10 (Basic) + 30 (extra Skill) = 60, or only 30? With E4, ATK stacks after it: 2 or 1? With E1,
    one more Skill Point the first time? **Result:**
28. **Anaxa: which enemy is "them" for the extra Skill?** Basic ATK on an enemy with exactly 4 weakness types, so the Basic's hit
    adds the fifth. Does the extra Skill come out right away? **The data says no (2026-12-06, review AN-1):** Disclosure is read
    before the ability (`OnBeforeSkillUse`); the kit now follows it (AN-C1 below). **Result:**
29. **Anaxa with Ode to Reason: does the talent's extra Skill also get the 3 more instances?** Count its hits: 8 (sim) or 5.
    **Result:**
30. **Anaxa: does True Knowledge (and E4's ATK stack) already apply to the Basic/Skill that grants it?** Compare the ATK in his
    stats panel during the first Skill after the Ode with a later one. The sim: yes. **Result:**
31. **Anaxa: does an instance see the weakness it implants?** On an enemy with 4 types, the Skill's 1st instance adds the 5th.
    Is the 2nd instance on that enemy already +30% (Disclosure)? The sim: the instance itself no, the next one yes. **Settled by the
    data (2026-12-06, review AN-6): the implant is `OnAfterHit`, as the sim has it.** **Result:**
32. **Anaxa's Sublimation on a boss with 50% Control RES** (most Memory of Chaos bosses). After his Ultimate, does the boss still
    take its next turn? The sim: any Control RES means it acts. The generic enemy has none, so this only matters for real
    bosses later. **Result (2026-12-07, data + J3 recording):** every enemy takes its next turn, Control RES or not: Sublimation
    ends at the start of that turn, before the action (`MAvatar_Anaxa_00_UltraDebuff` `OnPhase1`); in J3 the Winged Serpent
    (no Control RES, constellation look on) acted at 0:43 and 2:12 right after his Ultimates. Control RES only decides whether
    the enemy gets `DisableAction` meanwhile (out-of-turn actions, AN-C6 below).
33. **Anaxa: do weakness implants and Sublimation count as debuffs?** With Acheron (or any "when a debuff is inflicted" effect):
    does his Skill or Ultimate trigger it? The sim: both count. **Result:**
34. **Anaxa's Technique and E2 at the start of battle.** Which weakness does the Technique add when someone else starts the
    fight ("the attacker's Type")? The sim assumes Anaxa's Wind. Note the weakness icons at the start. **Result:**
35. **The Herta's Skill hit spread** on 5 enemies: hits on the middle / its neighbours / the outer two. The sim: 3 / 2 / 1.
    **Result:** (local fork) 3 / 2 / 1 as built: framework ledger 22 (the neighbour took 2 bounces) and ledger 99 (PF 2028 node 2, hit
    by hit).
36. **The Herta: Interpretation right after Hear Me Out.** Note the aimed enemy's stacks just after the Skill (the sim: reset
    to 1, plus her own after-attack stacks: 5 if it is the most-stacked enemy hit, else 2). At E1, does the +50% Ice DMG come
    at 28 stacks (28 x 1.5 = 42, the sim and Fribbels) or only at 42? **Result:** (local fork, 2026-12-06) the config resets
    before the hits and adds the Skill's stack after it, and checks the +50% on E1's count: see TH-C at the end.
37. **The Herta: "Answer" after her Ultimate.** Is it kept (the sim) or spent? Does a stack put on a 42-stack enemy still give
    an Answer (the sim: yes)? **Result:** (local fork, from the data, framework review-finitehsr-2026-12.md section 2) both as built:
    `Avatar_TheHerta_00_Skill03_Phase02` reads ExtraDamage and never removes it; the capped branch of a stack still adds ExtraDamage.
38. **The Herta's trace stacks when she is the only Erudition character.** Does "after attacking, 1 stack on the
    most-stacked enemy hit" still happen? The sim: yes (only the CRIT DMG and "at least 3 targets" need 2 Erudition).
    **Result:** (local fork, 2026-12-06) the config says no (the listener exists only with 2+ Erudition); the sim now follows
    it: see TH-B at the end.
39. **The Herta with Jing Yuan: does Lightning-Lord count as an Erudition attacker?** Note the most-stacked enemy's Interpretation
    before and after one Lightning-Lord action. The sim gives +1 from Aloofly Honest and +3 from Message per hit (Jing Yuan is
    Erudition), about 6 extra stacks per Jing Yuan turn; if Lightning-Lord is not "an Erudition character", it is +1 +1. **Result:**
    open. Data (framework review-finitehsr section 2): the +2 tests `ByAvatarBaseType Mage` on the attacking entity, which a battle
    event likely fails, so +1 is the likelier reading. No account team has Jing Yuan.
40. **Messenger Traversing Hackerspace and Watchmaker: which Ultimates count as "on an ally"** (code: ultimateOnAlly.ts,
    messengerTraversingHackerspace.ts, watchmakerMasterOfDreamMachinations.ts headers). The sim counts an Ultimate that has an ally
    effect (buff, heal, energy, advance on another character) and does not attack. Check with the wearer using an Ultimate that
    targets one ally (Sunday's on another character), all allies (Hyacine's), and the wearer itself (Sunday on himself): does the set
    trigger? The sim: yes, yes, no. Also: does Fu Xuan's Ultimate (it attacks and heals) trigger it? The sim: no. **Result:**
41. **Messenger and Watchmaker durations.** After the trigger, does each ally keep the buff through its own next turn (Messenger,
    1 turn) or next two turns (Watchmaker, 2 turns), counted at the end of each ally's turn? Does the wearer itself get it? The sim:
    yes to all. **Result:**
42. **Longevous Disciple stacks** (code: longevousDisciple.ts header). After two hits, does a third hit or HP loss refresh the 2
    turns of both stacks, or does each stack time out on its own? Does a hit fully absorbed by a shield give a stack? Does damage Fu
    Xuan's Matrix moves onto the wearer count as a hit? The sim: shared timer, yes, no. **Result:**
43. **Guard of Wuthering Snow's 5 Energy** (code: guardOfWutheringSnow.ts header). With a wearer that has Energy Regeneration Rate
    above 0, start a turn at or under 50% HP and note the Energy gained: 5, or 5 times (1 + rate)? Is the 8% heal affected by
    Outgoing Healing? The sim: flat 5, no Outgoing Healing. **Result:**
44. **Eagle of Twilight Line's advance.** After the wearer's Ultimate, is the action advanced by a clean 25% (the sim), also when the
    Ultimate is used right after its own turn? **Result:**
45. **Fleet of the Ageless at exactly 120 SPD** (code: fleetOfTheAgeless.ts header). Does the team ATK +8% show with the wearer at
    SPD 120.0, and does it follow a temporary SPD buff over 120 (a Messenger Ultimate) and drop when the buff ends? The sim: yes
    at exactly 120, and yes it follows. **Result:**

---

## Tier 3: everything else

The rest are smaller or affect teams that aren't the current focus:
- Every row of DESIGN.md "Open questions" without "Settled by Smitty" (about 55: Tribbie, Acheron, Jing Yuan, Welt,
  Silver Wolf, Dan Heng PT, Fu Xuan, Sunday, Robin, equipment, break).
- Every `IN-GAME CHECK` note in the code. List them with:

```bash
grep -rn "IN-GAME CHECK" src --include=*.ts
```

When you get to these, ask Claude to write Tier-1-style steps for whichever ones you want to do. It's better to do that
when you're about to play than to write all of them now.

## Elation (local fork, 2026-12-04)

The Elation path's mechanic and Sparxie are modelled from the game text plus the HSR wiki for the numbers the text leaves out. Each
reading below is marked `IN-GAME CHECK` in `src/battle/elation.ts`, `src/kits/sparxie.ts` or the equipment modules; the full list with
what to look at is in [docs/elation.md](elation.md), "IN-GAME CHECKs". Biggest effect first:

1. Sparxie's Engagement Farming gifts: how often "Straight Fire" comes up (the kit reads the data as 3 in a pool of 28 with a pity on
   the 7th draw, about 11-14% per draw; even odds would be 50%). Count the gifts over a few livestreams of 10+ Engagement Farmings.
2. Aha's SPD (80 + 1/5, 1/10, 1/20, 1/40 of the Elation characters' SPD, fastest first) and the 1 Punchline per Elation character
   at battle start and after each Aha Instant.
3. 20 Certified Banger per Elation character at battle start; Certified Banger's 2 turns counted at the holder's turn ends.
4. Survival of the Fittest: the cycle-start Aha turn comes before anyone's turn, from the SECOND cycle on (seen 2026-12-05,
   framework ledger row 41: none at the battle's start, "Aha Instant 20" right after the first cycle marker). The +5 for an
   Ultimate comes before its hits: settled from the data (framework ledger 55), no check needed.
5. Sparxie: Thrill spent before team Skill Points; the Ultimate's Punchline gained before its damage.
6. Mushy Shroomy's Adventures: the applying Elation Skill already gets the +Vulnerability; 2 turns on the enemies' turns.
7. Pearl (`src/kits/pearl.ts`), Elation DMG priced on another member's stats (K23 Elation extra hits, 2026-12-04): the Ultimate's
   "after attacking, additionally deals 60% Ice Elation DMG ... calculated based on the Aesthetic Archetype's stats" (and E6's 240%)
   is read as: only after an Imagenate for the 60% (E6's 240% after every Enhanced Basic ATK), on every enemy, with the Punchline
   taken into account when it is dealt, credited to the Archetype. Check: with an Elation Archetype, Pearl's Enhanced Basic ATK on
   3 enemies; count the Ice Elation numbers after her own hits (one per enemy, or one on the target) and note the Punchline shown.
   Her Elation Skill's proc on an ally's next attack is priced with THAT ally's Certified Banger as the Punchline (framework ledger 75:
   matched with Yao Guang, 46,921 vs 46,859). A non-Elation ally holds none, so its proc is priced at 0 Punchline: unverified (review
   PE-1; no fielded team has Pearl with a non-Elation dealer). Check: after Pearl's Elation Skill, a non-Elation ally's attack on a known
   enemy; read the proc's number.
8. Silver Wolf LV.999's Top Loot Box effect (`LootBoxDraw` in `src/kits/silverWolfLv999.ts`): settled from her ability config
   (`SilverWolf999_00_RollItemIndex`: weights by Skill Points and Hidden MMR, the item drawn x0.01, the others reset to 1; framework
   ledger 73, checked on 36 boxes of a recording) and the Technique box is always a Funky Munch Bean. Left: the battle's first roll.
   Nothing initialises the three weights (the full datamine at 957e082: only the roll template reads or writes them; the config
   declares them with ReadInfo None = 0), so it draws with all three at 0; read as uniform, 1/3 each (seen: one Sword, one probable
   Bean). Check: her first box in a few battles (Technique off, so the first box is a rolled one): all three effects should appear.
   Her Technique box at every wave entry (local fork, 2026-12-09; framework SW999-T1): the text says "at the start of each wave" and the
   config's `OnEnterBattle` callback has no wave predicate; seen in Pure Fiction (I1: waves 2 and 3, the wave-2 box after Aha Instant
   A2). Open: a Memory of Chaos wave 2 (NouSR: yes; the Yabuli showcase's Punchline 4 -> 7 at its wave change fits, not proof). Check:
   a 2-wave MoC node with her Technique; Punchline just before and after wave 2 appears (+3 and a box animation before any turn).

9. "Let There Be Laughter" (local fork, 2026-12-09; docs/elation.md). The hit formula matches four in-game numbers (Aha at the
   stage's level 95). Open readings:
   - **EL-L1:** the 2 Energy per ally hit is scaled by Energy Regeneration Rate. Check: a character with a known ERR, the Energy
     bar before and after a Laughter turn that hit them (count the hits on them).
   - **EL-L2:** a hit on a memosprite gives its owner 2 Energy. Check: Trailblazer (Remembrance) with Mem out; her Energy across a
     Laughter turn that hits Mem but not her.
   - **EL-L3:** Aha's level is the stage's. Check: a Laughter hit on a stage whose enemies have different levels.
   - **EL-W1:** Aha keeps its gauge at a MoC wave change (seen in the 1036 Node 1 6-cost showcase). Check: note Aha's place on the bar
     just before and after a wave change.

## Trailblazer (Elation), "EMC" (8010), and Elation Brimming With Blessings (local fork, 2026-12-07)

Decoded from the ability config (`Avatar_PlayerGirl_40_Ability.json`, `Equip41.json` `Ability24006`, datamine 957e082); each reading
is marked `IN-GAME CHECK` in `src/kits/trailblazerElation.ts` or `src/equipment/elationBrimmingWithBlessings.ts`. Biggest effect first:

1. **The Ultimate's inserted Elation Skill** (`Elation.useElationSkillNow`): one Elation Skill of the target, its own action right
   after the Ultimate, priced with a fixed 20 Punchline, not an Aha Instant. Settled by the config and the showcase (review EMC-R5):
   `MAvatar_Player_40_InsertElationSkillShow` checks `ByIsInElationTime Inverse=True`; the Certified Banger for the Punchline taken into
   account is granted only in `StageAbility_Elation` OnListenElationTimeEnd; the showcase's pool went 63 -> 73 across Ultimate + insert
   (+5 Ultimate, +5 period). **Left:** the target's Certified Banger on its portrait after the insert: only the Ultimate's 10 (+2 per E1
   stack), nothing for the 20.
2. **The Talent after her Elation Skill: closed** (review EMC-R5). The showcase shows the pool +3 at her Elation Skill in every Aha
   Instant (21 -> 24, 79 -> 82, ...), and the fixed 10 energy is in the same `OnAfterAttack` callback.
3. **The Elation Skill's final split hit removes 60 toughness from every enemy** (the config's `EqualSplitInTargets` read as splitting
   the damage only; the 8 bounces remove none). Check: toughness bars of 3 enemies before / after her Elation Skill.
4. **The Ultimate's CRIT DMG (3 turns), E2's Elation (2 turns) and the light cone's Elation (2 turns) count the target's own turns.**
5. **The technique's chance of "Hearty Laughter"** (+30% instead of +20% Elation): read from the overworld roll as 40%, a floor (an
   integer 0-100 at least 60: 40.6% if the maximum is inclusive; a pity after some misses, whose count is not decoded, raises the long-run
   rate). The roll is shown in the overworld before the fight: for a recorded run set `technique_roll` to what was seen.
6. **Open, no check asked (review EMC-R7):** a teammate's Ultimate used right after hers may resolve before her inserted Elation
   Skill in game; NouSR runs the insert first. Matters only if that Ultimate buffs the insert's user.
7. **The Skill's Talent hit** uses the highest Certified Banger on the team (config: `ElationPointNum` = max `ElationEchoPoint`) and
   needs her to hold Certified Banger before the Skill's own 20 (the 20 is granted after the damage); Aha, Sic 'Em!'s 2 come first.
   Check: with no Certified Banger and no pending Sic 'Em, her Skill shows no Elation number.

## Tomorrow, Together (22007, Herta's Store) (local fork, 2026-12-12)

Decoded from the ability config (`Equip42.json` `Ability22007`, datamine 957e082); marked `IN-GAME CHECK` in
`src/equipment/tomorrowTogether.ts`.

1. **The team Elation's "1 turn" is each holder's own turn** (the Sub modifier has `LifeTime` 1 and no `LifeStepMoment`). Check: the
   wearer uses her Ultimate; on a teammate's buff list, the light cone's Elation icon should stay until that teammate's own turn ends,
   not the wearer's next turn.
2. **Not modelled:** two wearers on one team (the config's `ReplaceByCaster` keeps one per caster; NouSR keeps one in all).

## Stages (local fork, 2026-12-04)

Real stage runs (`enemies.stage`, DESIGN.md "Stages"). Each is implemented one way and marked `IN-GAME CHECK` in the code.

- **Summons and the wave.** Read as: summons (the Judge of Oblivion's Pheasants) leave when their summoner is defeated and are not
  needed to clear the wave. Check: in MoC 12 Node 3 wave 2, defeat the Judge while Pheasants stand; does the stage end?
- **Summon count.** The Judge's Execution in Place is read as 2 Pheasants per use (`params[1]`). Check: count Pheasants after its
  first summon.
- **Voracity re-lock heal.** After the revive, a killing blow below 60% suppression heals the enemy to its suppressed Max HP (not full).
  Check: the HP bar after the second "death" of the Winged Serpent (greyed part of the bar = suppressed).
- **Which hits are Elation DMG for Voracity's 400%.** Read as the hits Fribbels tags ELATION (Elation Skills, Pearl's procs, Silver
  Wolf LV.999's Top Loot Box). Check: a Top Loot Box on a revived Serpent: does the HP bar lose 4x or 2x the number shown?
- **Phainon E1's ratio.** +1.5% per enemy defeated, SETTLED 2026-12-07 (framework ledger 90; `Avatar_Phainon_00_Rank01`): a kill
  during the transformation speeds up the running countdown at once (the bar previews an advance of 1-3 on the remaining Khaslana
  entries when an enemy dies). Open: the 84% cap and forced defeats, PH-C / PH-E below.
- **The Herta: transfer and waves.** A defeated enemy's Interpretation goes to the highest-rank enemy left in its wave and does not count
  for Answer; stacks of a wave's last enemy are lost. Check: Answer before and after a kill; the new wave's stacks.
- **Anaxa's Technique on later waves.** Read as applying to each wave's enemies as they enter (like E2). Check: the weakness icons on
  wave 2 enemies after using his Technique.
- **A MoC wave change resets the action order and the cycle (seen, 2026-12-05).** Recording 2026.12.04 21.56.14.24 (framework ledger
  row 41): at the wave change every gauge is full again and the cycle in progress starts over (150 AV in the first cycle), its number
  unchanged (`Battle`, `Timeline.resetGauges` / `restartCycle`). Still to check: a wave change in a LATER cycle (read as a fresh
  100 AV); whether Pure Fiction / Apocalyptic Shadow do the same (not applied there).
- **"Cycles Used" on the results screen = cycle boundaries crossed (seen, 2026-12-05).** The same recording ended in the second cycle
  (after the bar's first cycle marker) and showed "Cycles Used: Cycle 1", 45 -> 44 remaining. So the game's "Cycle N" = NouSR's
  `clear_cycle` N + 1 (NouSR numbers the first cycle 1).

### Boss phases (2026-12-05; `phases` in the stage files, decoded by tools/gamedata/stages/phases.mjs)

- **Phase-2 HP.** Read from the character config: Max HP x `PhaseMaxHPRatio` (1 unless given; Yabuli 2, the AS Conductor 1.2).
- **Phase-2 toughness.** The bar x `PhaseStanceRatio` (1 unless given; the AS Conductor 1.75 = PassiveSkill03[1]: 2,520 internal).
  Checked on K3 (2026-12-07, frames 4:39-6:52): each Alloy Pommy Enhanced Basic ATK (300 internal) took 12% of the phase-2 bar
  (300 / 2,520 = 11.9%; on a 1,440 bar it would be 20.8%).
  Yabuli's x2 is checked against recording 21.56.14.24 (4:30-5:30: 24% of the bar for 2.46M total damage, about 10.2M). Check for
  others: the boss bar's % before and after a single-target hit of known size in phase 2.
- **Acts at once.** Read as: after the change (`SetActionDelay` 0) the boss takes its next turn right away. Check: the action order
  just after "Phase II" appears.
- **Debuffs dispelled.** Read as: every debuff on the boss is removed by the change (`DispelStatus` on itself). Check: a DEF shred or
  Implant on the boss before the change; is it still shown after?
- **The Judge of Oblivion in phase 2.** Read literally from its AI: Clamps, summon, then Clamps every turn ("OneMore", which opens
  Name the Culprit / Hemotort Decapitation, is only added by Glower, reached only after Decapitation). Check: does it ever use Name
  the Culprit in phase 2? Also: are its Pheasants killed when phase 2 starts (`ForceKill`), and does Voracity revive it only after
  phase 2's HP is gone (x1.44 of its Max HP)?
- **Hoolay in phase 2.** Read as the same 4-turn loop restarting (its phase change sets AIFlag 1); the skill04 loop is Moon Rage. First turn seen
  (framework recording 2026.12.08 20.04.39, ledger 127): at once, Fang + Severed Iron (skill01 + skill02), Moon Rage counter 0/6, the rage (killed in it) ended with its countdown entry.

## Pure Fiction and Apocalyptic Shadow (local fork, 2026-12-05; src/modes)

Rules decoded from game data are in the headers of `src/modes/pureFiction.ts` and `src/modes/apocalypticShadow.ts`. Readings:

- **PF wave ability.** `FantasticStory_Wave_Ability_0001` params read as [ATK +, Max HP +] (wave 3 of this period: Max HP x43). Check:
  a wave-3 minion's or Gepard's HP bar against 43 x the data HP (Gepard 1,444,452 -> ~62.1M).
- **PF Concordant Truce damage.** 15 Imaginary Elation hits at 350% per Aha Instant, priced as a level-80 Elation hit with no Elation
  stat and no CRIT. Check: the damage numbers of one Concordant Truce hit on a known enemy with a known Punchline count. Partly seen
  (framework ledger 67, I1 A5): 39,110 on a Cannoneer = the formula within 0.5% only with Yao Guang's Woe's Whisper (+16% DMG taken)
  counted, which the sim leaves out (it adds only Surging Grit and the Cacophony's Elation DMG taken). Its turn in the Instant
  (after Sparxie, before Silver Wolf LV.999, local fork 2026-12-08) is settled by the data and I1. Open: which enemy DMG-taken debuffs
  (Woe's Whisper, Ink Splash, Mushy Shroomy's Elation Vulnerability) it takes.
- **PF Concordant Truce targets (PF-T1, local fork 2026-12-13).** The data
  (`BattleEventAbility_ChallengePeakBattle_Elation_01_Skill01_Phase02`): a loop of 15 `Retarget` AllDarkTeam, ByCompareHP > 0,
  ByRandom, MaxNumber 1, without `IncludeLimbo` (a bounce's `Bounce_SelectTarget` has it). So each hit goes to a random enemy still
  above 0 HP; built in expected value (shared like a stage bounce; before, 15 / n hits on every enemy at the cast) and in the Monte
  Carlo (drawn one by one, as before). Conflict: framework recording I1 0:42-0:43 reads 4 hits of 32,157 on the Furbo Journalist
  (Max HP 525,255 in the sim) from ~12-18% HP, so 1-2 of them after its bar reached 0. The Furbo has a Deathrattle
  (`MMonster_W5_Limao_00_Deathrattle`, OnBeingLimbo / OnDeathrattle); a Limbo unit should fail both the HP and the Limbo filter.
  Check (60 fps): the Furbo's HP bar and the Truce hits' popups on it in one Instant where a Truce hit kills it: does a hit land on
  it after the killing one? If yes, the hit picks among units the Truce started with (or Limbo counts) and the even spread was closer.
- **PF Surging Grit start.** Starts at once when Grit reaches 100 (the game inserts it after the action). "Each time Punchline is
  gained" counts one gain event (+2 Grit). Check: Grit bar after one kill outside Surging Grit (+5 kill, +2 Punchline = +7?).
  In expected value a gain that only may have happened (Silver Wolf LV.999's Funky Munch Bean box at its chance) counts as that
  chance of an event (local fork 2026-12-09, framework job elation-pf-n1, ledger 153; before, each expected box was a whole +2). Check with it:
  the Grit bar across one Zone Top Loot Box that is a Bean (+2) and one that is not (+0).
- **AS timer size.** 2,000 action value (community calculator; not in the fetched data). Check: the timer at battle start.
- **AS Steadfast Safeguard.** Params [0.5, 1, 1.5] = [Common_Defence, WeaknessDMGUpRatio, BreakDelay] (ledger 46): DMG taken -50%
  until broken, DMG taken +100% while broken, +150% extra action delay on break; on break all Energy and Skill Points filled.
  **Settled 2026-12-08: the -50% is a DMG reduction (AllDamageReduce), not RES** (config: MCommon_SuperArmor_IF StackProperty
  AllDamageReduce; recording 2026.12.07 23.48.25: Conductor / Daybreak member = 0.2400 and 1.1200 with Yao Guang's RES PEN 20% up,
  = (0.5 x Lasting Antibac) / 0.25 exactly; framework validation/conductor-dmg-gap.md). Still open: the +100% while broken (one
  hit's damage before and after a break, same buffs) and the 150% delay (data only).
  - **Lost for the rest of the phase at the break (config, review-sw4-conductor CD-R2; built).** The controller's OnBeingBreak removes
    the 50% (`MCommon_SuperArmor_IF`), OnEndBreak removes only the +100%, and the 50% comes back only at full HP (the next phase). Check:
    any recording where an AS Boss recovers from its break before its phase ends: the same hit after the recovery should deal x2 what
    it dealt before the break (same buffs).
  - **The RES cap no longer applies to it (CD-R5; built, follows from the DMG-reduction reading).** Under the old RES reading an
    off-element hit (e.g. Ice on the Conductor: RES 60% + 50% = 110%, capped at 90%) gave x0.10; now it is x0.40 x 0.5 = x0.20, which
    doubles off-element teams on the Bosses (biggest mover: `archer-team-as-node3` 2,105 -> 2,301). Check: one off-element hit on an
    AS Boss (not broken, not Weakness), priced with the attacker's state.
- **AS Boss phases.** Each phase has the full Max HP (the bar refills); the score's Boss HP is both phases. Check: the HP bar at the
  phase change; the score after defeating phase 1 only.
- **Stage buffs (Cacophony / Finality's Axiom, docs/stage-buffs.md).** Decoded from the ability configs into data/stage-buffs/effects.json.
  Readings to check: (1) Empire of Wealth's 10 Punchline, gained as position 1's Elation Skill starts, count toward that same skill
  (check: the skill's damage with and without the buff at a known Punchline count). (2) Delirium's Grit is +3 per enemy a Basic ATK /
  Skill hits (BuffSimpleDesc) plus 2 for its 1 Punchline (check: the Grit bar after one Blast Skill hitting 3 enemies outside Surging Grit,
  no kills: +9 +2 = +11). (3) Unstoppable Momentum's CRIT DMG / Break Efficiency apply to the Ultimate's own hits (added "before skill
  use") and last 3 of the user's turns. (4) Demon City's Collapse's 10 Punchline come as the Ultimate starts (before its hits).
  Not modelled: Innervation's heal at <= 1% HP.

## Enemy mechanics (local fork, 2026-12-05; src/stage/interactions.ts, framework/endgame/data-report.md "Enemy mechanics")
- **Yabuli, Seed Germ defeated:** the boss bar should drop 2% of the current phase's Max HP per Germ (phase 2: ~204k). Watch the % on one kill.
- **Yabuli, Blood-Brain Barrier size:** 65% of the phase's Max HP; Elation DMG unreduced, other DMG x0.25 (read the barrier gauge % against one Elation-only hit). Its end: -35% Max HP (seen: 38% -> 3%). Whether Elation DMG gets more than "unreduced" against it (game text: "efficiency greatly increases").
- **Yabuli, Homeostatic Imbalance:** SPD 66 / 40 (read as unscaled), first turn after a full gauge, removes 5% / 2.5% of the barrier plus 10% / 5% per Germ defeated (an undecoded extra term read as 0).
- **Yabuli, Lysisgenesis:** SPD 132, acts at once, 2 Germs per turn; Germs are not needed to clear the wave.
- **Judge of Oblivion, Expedite Verdict:** -50% DMG unbroken; on break +200% delay, self-damage 20% of Max HP (or less if its DEF/RES apply), +50% DMG taken while broken.
- **Judge, Pheasant defeated:** -180 Toughness (60 on the bar) each, not while broken; a break this way: 25% delay, no Break DMG.
- **A barrier-ending hit:** whether that same hit removes Toughness (the sim: yes).
- **Guide of Withering and Decay (AS 3023 node 2), linked Arms (framework ledger 47):** both Long Arms stand from the start, L before and R
  after the Guide, and a hit on an Arm lowers the GUIDE's bar (the HP shared group). Check: one single-target hit on an Arm while the Guide
  charges; the boss bar drops by about that number. The Arms take 50% less DMG until the Guide is broken, then +100%.
- **Guide, an Arm's break:** -210 Toughness (70 on the bar, through Toughness Protection) and -3% of the Guide's Max HP, after the action;
  the Arm's Weakness (L: Wind / Imaginary, R: Ice / Quantum) is added to the Guide and the other Arm until that Arm recovers.
- **Guide, the charge gauge ("Desperate Bubble"):** fills by 20% of each ally's HP lost as a share of that ally's Max HP (memosprites
  included), so 5 Max HP bars in all. Full: "Fragrance of Death" after the action (its next turn 2 gauges away): the 90% DMG reduction and
  Toughness Protection go; a counter of 30% of its Max HP that hits on it OR its Arms lower; at 0 (or a break in the state) it is Weakness
  Broken (no Break DMG; Steadfast Safeguard's break effects apply) and loses 15% Max HP after the action; it charges again from 0 when the
  break ends, without the protections until the next phase.
- **Long-Suffering Conductor (AS node 1), Daybreak Squadron per phase (framework ledger 49):** at the battle start Blazeweaver (Fire) and
  Cinderborne (Physical) appear already in "Daybreak Forcefield"; when the Conductor's second HP bar starts, any squad left is removed and
  all four (+ Azurewing Quantum, Dawnlance Imaginary) appear, again in the Forcefield. Their first turns come after 1.2 / 0.6 (then 1.2 /
  0.3 / 0.6 / 0.9) of a full gauge (read as their action gauge; check the action bar at the start).
- **Conductor, immunity:** while a member is in its Forcefield the Conductor takes 0 DMG of that member's Type (check: a Quantum hit on the
  Conductor in phase 2 before Azurewing's Forcefield breaks shows no number or "Immune") and its Toughness bar does not move.
- **Daybreak Forcefield count:** 16 (Mountainous Poise; 8 without it); +1 per ATTACK that hits the member (not per hit; a multi-hit or AoE
  counts once per member), +2 if that attack has Elation DMG; an attack of the member's own Type (0 DMG) still counts. Check: the counter
  under the member's HP bar after one Basic ATK, one Skill and one Elation Skill. DoTs and Break DMG read as not counting.
- **Daybreak Forcefield DMG:** own Type 0, others x0.25 (Indestructible, AllDamageReduce 75%). On Daybreak Dispersal: -30% of its Max HP,
  +30% DMG taken and -60% own-Type RES for 2 of its turns, its next turn a full gauge away; it re-enters the Forcefield on its 4th turn
  (Skill01, Skill02, Skill02, then Daybreak Will; Blazeweaver's puts every member out of it back in).

## Enemy pressure (local fork, 2026-12-05; framework ledger 48, assumptions EP1-EP7)

- **Extra actions (OneMore):** a monster whose passive adds `OneMorePerTurn` is read as holding `OneMore` on the first action of each
  turn (seen: the Judge's Glower took 2 extra actions). Check on another boss with a "holds OneMore" branch: how many actions per turn.
- **Judge, lock-on:** after Hemotort Glower its next actions are Teethgrind (same turn), Teethgrind (next turn), Saw (the turn after),
  one per turn, at SPD +50% (Skill03[0]) until the Saw; a break ends it. Check the bar spacing of its two lock-on turns (~34 AV apart at
  SPD 297, ~51 without the SPD up). **Seen (J3 recording, MoC 1036 node 3, framework j3-wave2-decode 2026-12-09, ledger 155): ~50.5 AV apart, no
  SPD up**, in phase 1 (The Herta's turn at 86.2 and Tribbie's at ~99.7 come before its 2nd turn; its Saw turn after the cycle-5
  start) and in phase 2 (order bar after Glower). The stage still applies the data's +50%: a design call for the lead (why the
  modifier does not show is not decoded).
- **Judge, shield:** each Teethgrind / Saw on a shielded ally removes 180 of its Toughness (60 on the bar), never below 1. Check the
  Toughness bar after one Teethgrind on Khaslana's Shield (seen at 3:43: the bar dropped by about half).
- **Judge, phase 2:** Name the Culprit, then Hemotort Decapitation at once (no ally turn between; seen twice), then Glower. Who takes the
  1,400% hit is the player's choice; the sim spreads it by aggro.
- **Guide, Atrophy DMG:** a share of the TARGET's Max HP (To Mourn the Departing 30% on 3 random allies; entering Fragrance of Death 120%
  on all; the FoD extra hits 15%), read as mitigated by DEF and DMG reduction like an ATK hit. Check: one To Mourn the Departing number
  on an ally of known DEF and Max HP (unmitigated would be exactly 30% of Max HP).
- **Guide, ThirstBlood:** 80% ATK x (1 + HP%) at the start of each of the ally's turns, not removable, not stacking.
- **Guide, an extra action every turn:** To Stay the Fallen (Skill01) and To Mourn the Departing / To Bury the Slumbered in one turn
  (seen 0:35-0:37).
- **Guide, Corrosive Retaliation:** while it charges, each attack that hits an Arm costs the attacker 600 (mitigated).
- **Guide, heals in Fragrance of Death (framework as-n2-gap.md):** each attack on the Guide or an Arm in the state heals every ally 30%
  of its Max HP x the share of the counter it took (30% for the whole counter); an Arm broken in the state heals every ally 30% of its Max
  HP if in HP Overload, else 15% (an Arm broken while the Guide charges: none). The Arm-break heal is SEEN (recording 06.23.45.29 2:16.5:
  +1,329 on Archer = 0.3 x 4,432 after Rin's Ultimate). Check the counter heal: the green numbers on allies after one hit in the state
  vs that hit's share of the counter icon.
- **Lent Weakness RES (AS10, framework as-n2-gap.md):** a hit on an Arm whose Weakness to that element is lent by the other Arm is priced
  at RES 0 (Fribbels' weak = RES 0), although its data RES is 20%. Supported by Archer's three Skills on the left Arm at 2:26-2:41
  (fit within 1.6%; RES 20% would leave +17 to +20%). Check: Archer's Skill on the left Arm with the right Arm broken vs not broken.
- **HP Overload / Death Rattle:** an ally at 0 HP or below stays up with negative HP (the sim floors it at -100% Max HP: the real floor
  is not in the data), deals 90% less DMG (a separate multiplier) and has -50% Break Efficiency; it falls at the start of its third turn
  still below 0. Check: the lowest negative HP number shown, and how many turns an ally acts in Death Rattle.

## Silver Wolf LV.999: the kill continuation (local fork, 2026-12-07; `src/kits/silverWolfLv999.ts`, `fieldSettled`)

Decoded from `Avatar_SilverWolf999_00_Ability.json` (header of the kit): an Enhanced Basic ATK that leaves no enemy standing (dead, or
held by a phase change's HP lock) after a bounce segment or a box ends at once, keeps its bounces and boxes, extends her buffs by 1
turn (once per turn) and continues on an extra turn as soon as attackable enemies appear (next wave, reinforcements, next phase), before
any other turn. Seen: the user's I1 recording (PF 2028 node 1) twice, both on wave-1 reinforcements, in segment 2, the continuation
~0.5 s after the new enemies with nothing in between, the 3 boxes and one Final Hit in all, one Godmode use; a creator's MoC 12 node 2
clear (wave 2 start, Yabuli 100 -> 55%; phase change, 100 -> 87%, after phase 2's immediate action). Open:
1. **Phase change (KC1).** The engine spends the rest of the segment's bounces on an enemy held by its HP lock (`ByHaveEnemyAlive` is
   true for it). Decoded since (framework review SWK-R3): the shared `Bounce_SelectTarget` (ConfigGlobalTaskListTemplate) picks at random
   among the targets with HP > 0, limbo included, and only when none is alive among all of them; a locked boss (HP held above 0) stays a
   target, so every bounce (any kit's) after the lock may land on it, wasted. The engine does that for every stage bounce. Check: an
   Enhanced Basic ATK that ends a boss phase early in a segment with an add standing; the add's HP drop after the lock.
2. **Buff extension (KC2).** "+1 turn on all buffs" at the kill: not visible on her hourglass buff in I1 (3 -> 2 at the wipe). Check:
   a buff with a turn count on her (Pearl's, Yao Guang's) before and after a wipe.
3. **The Talent's 40% in the Enhanced Basic ATK (KC3).** The config has no such hit (only bounces, boxes and the Final Hit; the
   multiplier is used only by Skill01 / Skill02; review SWK-R1). Kit option `enhanced_basic_talent_hit`, default false (the config); true
   is Fribbels' reading. It moves the anchors (PF n1 cycle 3 with it, 4 without; MoC n2 ~54 AV). Check: with Certified Banger, on 2+
   enemies, count the damage numbers after the Final Hit, or read the TOTAL DAMAGE counter across it (Final Hit = 100% split; the
   Talent hit would add 40% on each enemy). Then set the default.
4. **A barrier's HP floor (KC4).** Yabuli's Blood-Brain Barrier floor keeps it on the field here: no kill-all. If the floor is the HP lock
   mark too, the game would continue after the barrier appears. Check: an Enhanced Basic ATK that reaches the barrier threshold.
5. **Zone box with nobody standing (KC5).** Held until enemies appear (the next wave or reinforcements), else lost at the next turn.
6. **Summons in the kill-all check (KC6).** A summon that leaves with its summoner leaves only at `settle` here, so a wipe ending on the
   summoner (Judge of Oblivion with Pheasants, MoC 1036 node 3) counts only if the summons are down too. Whether the game's
   `ByCompareCharacterNumber AllEnemy` still sees them is not decoded.
7. **Order against her other extra turns (KC7).** Her extra turns already queued (Pearl's Archetype turn, E2's) come before the
   continuation here; the game's `Character_ChainSkill` priority against them is not decoded.

## Fatal damage and bounces (local fork, 2026-12-05; framework ledger 45, assumptions EN5)

- A bounce that kills an add part-way: do the remaining bounces all land on the other enemies (engine: yes, shared hit by hit in expected value)? Cheap test: Silver Wolf LV.999 Enhanced Basic ATK (or Rin Tohsaka's Skill) on a boss plus one low-HP add; compare the boss's HP drop with and without the add.
- Steadfast Safeguard: "50% less DMG" is a DMG reduction (AllDamageReduce), not RES +50% as first read (settled 2026-12-08 by config and recording, framework validation/conductor-dmg-gap.md). The 150% break delay (SkillEX01[2]) is data only.

## Datamine audit fixes (local fork, 2026-12-05; framework ledger 51-55, assumptions SG1 / KE1 / ID1 / ID2 / PR1 / SS1)

1. **Enemy first turn (InitialDelayRatio).** The Noontide Gryphon (MoC 12 node 2 wave 1; PF node 3 wave 2), the Archlotus (PF node 3
   wave 3) have 0.5 (first turn at half a gauge), the Rocking Rebel 0.25; Yabuli, the Conductor and the Illwish Lotus have none in the
   data (read as 0: they act the moment they appear). Check on a recording: does the Gryphon act before Sparxie's first turn in MoC
   node 2 wave 1 (~32 AV at its SPD), and does Yabuli act at once when wave 2 appears?
2. **Skill DelayRatio.** After the Winged Serpent's Skill03 (1.5) or the Decaying Shadow's Skill05 (2), its next turn comes 1.5 / 2
   gauges later (only the turn's own action counts, not extra actions).
3. **Pure Fiction respawns** take their first turn after 0.3 of a gauge (BattleEvent 31001 param), not a full one.
4. **Kill Energy**: 10 (x ERR) to the character whose hit defeats an enemy, 5 in Pure Fiction; a memosprite's kill gives none
   (memosprites have no `Local_SPAdd` in the data). Check: a memosprite kill (Aglaea's Garmentmaker, Castorice's Pollux) and its
   owner's Energy before / after.
   **Revised 2026-12-08 (DESIGN.md "Memosprite kill energy"):** every memosprite config runs `Avatar_Common_PassiveSkill` (its own
   `Local_SPAdd`), so the engine now gives a memosprite's kill to its owner: 10 x (1 + owner's ERR), 5 x (1 + ERR) in Pure Fiction,
   per enemy defeated, also when the owner kills in the same action. READING: the memosprite shares its owner's energy bar. Check
   (KE2): Trailblazer (Remembrance) not at full Energy, Mem out; let Mem's Baddies! Trouble! (or her Ultimate, Mem's hit) defeat one
   enemy that her earlier hits did not; read her Energy before and after the action. Expected (engine): + Mem's skill energy (10 x
   (1 + ERR)) + 10 x (1 + ERR) for the kill (MoC / AS); without the kill credit only the skill energy. In Pure Fiction the kill part is
   5 x (1 + ERR). Same with Hyacine's Little Ica (her memosprite skill energy is 5).
5. **Seed Germ SPD** 190.08 (MonsterConfig SpeedModifyValue +12 added to the template base before the 1.32 level scaling) or 186.24
   (added after): its place on the action bar right after it appears next to a unit of known SPD.
6. **Skill summons**: the Gryphon's Heralding the Dawn summons its 4 Eagles (first turns at 0.5 / 0.8 / 1.1 / 1.5 gauge) and sends
   the earlier ones away; in Pure Fiction with a full field (5) none appear.

## Apocalyptic Shadow boss traits (local fork, 2026-12-06; framework ledger 56, assumptions AS8-AS11)

1. **Nightmare of Battlegrounds (SoftFrenzy).** Read: GlobalActionDelay x 10 = action value, so the first stack (+10% DMG taken on every
   enemy) comes 400 AV into each boss phase, then one more every 200 AV (max 4), back to 0 at the phase change. Check: the debuff icon on
   the boss (node 2 in a long phase) at ~400 AV used; if it shows at ~40 AV instead, the factor is 1 (or never: 100).
2. **Tenacious Resolve (node 2).** The Guide (no Weakness of its own) takes 20% less DMG; an Arm (2 Types) 10% less; a unit with 4
   Weakness Types (both Arms broken) 0%. Check: one hit on the Guide with no Arm broken vs one with both broken (same buffs).
   **TR-A1 applied Weaknesses (local fork, 2026-12-11; branch tenacious-resolve-applied).** Read: the count's `ByHasStanceWeak` has no
   `WeaknessFilter` and no `OnlyDefault`, whose defaults are read as the current list, attached Types (implants) included, so an
   implant counts like a lent Weakness, and no clamp: 5 Types +5% DMG taken, 7 Types +15% (`_Sub02` AllDamageTypeTakenRatio). NouSR:
   implemented (expected count). Check (any one settles it), same crit state, the Guide with no Arm broken (0 Types, -20%):
   (a) a teammate's same hit on the Guide before and after Anaxa's Basic ATK on it (one implant, no RES change; not Silver Wolf's
   Skill, whose RES cut would mix in): ratio 0.85 / 0.80 = 1.0625 (counts) or 1.0 (does not);
   (b) Anaxa's Ultimate (Sublimation, all 7 Types) before the hit: (1 + V + 0.15) / ((1 + V) x 0.80), about 1.44 with no other DMG
   taken (counts) or 1.0; the DMG-taken icon on the Guide changes with the implant (a "DMG taken" status replaces "DMG reduction" at
   5 or more Types). Also settles that the result is not clamped at 0 (b).
3. **Alloy Pommy (node 1).** Read: first turn after 0.6 gauge (PassiveSkill03_P5_DelayRatio, as a DelayRatio); SPD 145.2 (110 x 1.32); its
   Basic gains 5 Punchline; its Enhanced Basic ATK (80 Charge) takes 100 Toughness (300 internal) off the Conductor through Weakness
   Protected and removes one Lasting Antibac. Check on a recording: the Pommy's place on the bar, and the Conductor's bar after one
   Enhanced Basic ATK. Its Quantum DMG is priced without CRIT (small: ~0.3% of a bar).
   **Pommy turns per ranger death (AH2, settled 2026-12-07).** The recording has 7 Enhanced Basics in phase 2 before the break at 253 AV,
   not 4: 4:41 (175 AV), 5:13 (180), 5:48 (194), 5:58 and 6:00 (223, the second chained from surplus Charge: 191 -> 111 -> 31), 6:26
   (226), 6:50 (240); the Charge number on the Pommy's action-order icon (`ShowAttackTime` = `_CurrentEnergyBarLayer`) follows every
   Punchline gained 1:1, +80 per ranger killed (also by an Aha Instant: 27 -> 107 at 5:45, 42 -> 122 at 6:21; two at once 31 -> 191
   at 5:56), and an insert waits for the action in progress (114 shown from 6:40 through the action in progress, insert at 6:49). The
   sim's early break (225 vs 253 AV) came from the phase-2 bar: `PhaseStanceRatio` 1.75 (see "Boss phases"), not from the insert gate.
   Earlier reading (kept for the record): Data read (`Avatar_AvatarChange_W5_PamPart_00_Ability.json`): each ranger killed by
   TeamLight adds `MAvatar_W5_PamPart_ExtraAction_Mark` = +80 Charge; `MAvatar_W5_PamPart_PassiveSkill` OnDynamicValueChange queues one
   `TurnInsertAction` when Charge >= 80 and `MDF_InsertMark` is 1, setting it to 0; the Enhanced Basic (`Avatar_W5_PamPart_Skill02_Phase02(_IF)`)
   sets `MDF_InsertMark` 1 BEFORE it subtracts its 80, so that subtraction's change queues the next insert at once when 80 or more is
   left. NouSR follows this (one pending insert; surplus Charge chains), and the recording confirms each part (above).
   **Daybreak tally per attack (TS1, 2026-12-07).** `MMonster_W5_Ranger_00_Shield_IF` counts once per attack at OnAfterBeingAttackedEnd
   (+2 with any Elation hit, else +1). NouSR counts one ally action with everything booked before the next action (its bounces, Pearl's
   proc, reactions) as one attack; a follow-up action and each Silver Wolf LV.999 Zone Top Loot Box (at its chance) on its own; the 3
   boxes of her Enhanced Basic inside it. The Technique box at battle start (seen at 0:22, +2 per ranger) is not counted (its damage is
   not priced). Check: a Zone box during a teammate's Skill (does the tally move twice?).
4. **Steam Wash.** 2 x 44% (phase 1) / 4 x 22% (phase 2) DMG reduction as a separate multiplier (88% at full stacks); removing the last
   stack costs the Conductor 10% of its Max HP (True DMG).
5. **Enemy attacks that grant Punchline**: the Conductor's Skill02 / 04 / 06 give the team 3 / 2 / 8 Punchline (also for a team without
   Elation characters: Aha appears and its "Let There Be Laughter" turn is not modelled).
6. **Silver Knight (node 3).** First turn at 0.2 gauge; OneMore chains as one turn (Skill16 + Skill12 + Skill15 etc.); after Skill13 it
   still holds OneMore (Skill01 follows in the same turn, not Skill09); Sweeping Lance = 4 x 62.5% per ally; the Speartip's death blast is
   20% (40% Soulfreed) of ITS Max HP; Soul Enhancement (+5% DMG per Soulfreed statue the team defeats) lasts until the boss dies; the
   statue with the most action delay left is marked Soulfreed. Check on a recording of node 3: the order of its first turns, and the team's
   DMG after a Soulfreed statue dies.

## Herta (1013, the 4-star Erudition) and her light cones (local fork, 2026-12-06; framework ledger 57-58, assumptions HE1-HE9)

Kit `src/kits/herta.ts`. Her ability config settled the Skill's 30% / 70% split, when the HP checks happen and how Talent triggers add
up; these are what the config leaves to the game:

1. **Talent hits (HE1).** Bring 3 enemies from above to below 50% HP with one AoE from a teammate (or her Skill). Read: one Follow-Up
   with 3 AoE hits of 43%. Count the damage numbers on one enemy during that Follow-Up.
2. **Talent energy (HE2).** Note Herta's energy before and after that 3-hit Follow-Up. Read: +15 x her Energy Regeneration Rate (+5 per
   hit); +5 x ERR would mean per Follow-Up.
3. **E6 duration (HE3).** Herta uses her Skill and her energy reaches full; cast her Ultimate at once (before the next unit's turn). On
   her NEXT turn, is the ATK buff icon still there, or is her Skill hit 25% ATK higher than without it? Read: gone (the engine's
   Ultimate window after her action is inside her turn, so `LifeStepImmediately` ends it with that turn). Cast it during a teammate's
   turn instead: read as still up during her next turn.
4. **The Birth of the Self (HE4).** Her Follow-Up on two enemies, one above and one below 50% HP: the one below takes 48% more FUA DMG
   (non-crit vs non-crit).
5. **Geniuses' Repose (HE5).** After a kill in her own turn, count her turns until the CRIT DMG buff is gone. Read: 3 more turns.
6. **Sigonia (HE6).** Count its stacks after a Pure Fiction wave change: enemies removed without being killed read as no stack.
7. **Pure Fiction HP loss (HE8).** When the wave Boss falls below 50% from the -3% per kill (not an attack), does Herta follow up after
   the next ally attack? Read: no.
8. **Pure Fiction reinforcements (HE9, high for PF).** Kill one enemy from above 50% HP with a teammate's single-target attack while a
   reinforcement spawns in its place. Does Herta's Follow-Up still happen after that attack? Read: yes (only a new wave clears her
   pending triggers). If not, a reinforcement clears them (the data's `OnWaveMonster`), and most of her PF Follow-Ups are lost.
   Data (2026-12-08, framework review-triage-2026-12-08.md, N1F-R5): a PF respawn is a `SummonMonster` of the stage's battle event
   (BattleEventConfig 31001 `BattleEventAbility_SummonMonsterInfinite_Insert`, on `OnListenCharacterDie`), not a wave change; the same
   ability shows its float message on the summoned enemies itself and on `AllDarkTeam` only `OnWaveMonster`, and the wave's HP / ATK
   modifier (`FantasticStory_Wave_Ability`) is re-applied `OnListenInsertAbilityFinish` for them. So OnWaveMonster does not fire at a
   respawn: the build is supported by the data; the recording confirms. The same reading keeps Archer's Circuit Connection across a
   respawn (archer.ts, E2).

## The Herta and Phainon from their ability configs (local fork, 2026-12-06; framework ledger 60-61, assumptions TH-A to TH-C, PH-A, PH-B)

Kits `src/kits/theHerta.ts` and `src/kits/phainon.ts`. Their ability configs (`Avatar_TheHerta_00_Ability.json`,
`Avatar_Phainon_00_Ability.json`, datamine 957e082) settled how the actions run; these are what the game should still show:

1. **The Herta's bonus on far enemies (TH-A).** Hear Me Out on 4-5 enemies, aimed at an edge enemy. Read: the enemies 3-4 places
   away take one hit, about (40% + N x 4% x 2) of the per-% unit with 2 Erudition (N the target's count with E1's extra), not 40%.
   Supported by framework ledger 99, not measured.
2. **Message with one Erudition (TH-B).** The Herta with no other Erudition character: Basic ATK one enemy, read its stacks. Read:
   +1 (Aloofly Honest only). +4 would mean the stacks do not need 2 Erudition. Seen in the user's recordings (framework ledger 99).
3. **The target after Hear Me Out (TH-C).** Its Interpretation right after the Skill, before any other ally acts. Read: 3 (E1: 17)
   with her as the only Erudition; with 2 Erudition, 3 more if it is still the most-stacked enemy hit. The old model gave 2 / 16.
   Seen in the user's recordings (framework ledger 90 / 99: 2 -> 15 -> 16 -> 17 at E1).
4. **Khaslana's first extra turn (PH-A).** From the Ultimate to the final hit, count the enemy turns between the Ultimate and the
   first extra turn (read: none), between consecutive extra turns, and between the 7th and the final hit (read: equal gaps, ~23
   AV at E1). If the last gap is one enemy slot shorter, the spacing is 1/8, not 1/7.
5. **Teammates while Khaslana fights (PH-B).** A teammate's action-bar position before the Ultimate and right after the final hit.
   Read: the same (the gauges are frozen while they depart). PH-A and PH-B seen in the user's recordings (framework ledger 90).
6. **E1's cap (PH-C).** The text caps the countdown's ratio at 84% (12 kills); the config's formula (`M_Phainon_00_Rank01`:
   `CDF_SpeedConvertRatio` = 66% + kills x 1.5%) has no cap. Read: capped. Check: only after 13+ kills in one battle (the final hit
   at 10,000 / (0.84 x 94) = 126.6 AV after the Ultimate, not sooner; 0.84 x 106 = 89.04 SPD, 112.3 AV with Thus Burns the Dawn,
   see PH-H).
7. **The Souldragon with another Bondmate (PH-D).** Decoded 2026-12-07 (framework ledger 90): the transformation sends away
   `(AllTeammateWithUnselectable - Phainon_ActionableTeammember).WithBattleEvent`; Dan Heng PT's Souldragon is the Bondmate's battle
   event, so it keeps acting when Phainon is the Bondmate (seen in the recordings). Read: with Sunday or Sparkle as the Bondmate it
   is off the action bar during the transformation and back after the final hit with the gauge it had.
8. **Only kills count for E1 (PH-E).** The config counts an enemy death whose killer is a valid non-enemy unit. Read: an enemy that
   leaves with its summoner (the Judge's Pheasants) does not speed up the countdown (no advance preview on Khaslana's entries).

Re-review 2026-12-08 (local fork; framework `validation/review-phainon-1408-2026-12-08.md`, assumptions "Kit re-reviews 2026-12-08"):

9. **The countdown's base SPD (PH-H).** Built as the user decided (2026-12-08): ratio x Phainon's `BaseSpeed` property, which Thus
   Burns the Dawn raises by 12 (`EquipmentSkillConfig` 23044 `AbilityProperty BaseSpeed`). Check: Phainon E1 with the light cone,
   Ultimate, then the final-hit entry's action value on the action bar. Read: 142.9 AV (0.66 x 106); 161.2 AV would mean 94.
10. **Toughness of Khaslana's split hits (PH-F).** Three Physical-weak enemies, toughness bars before and after the final hit (or a
   4-Scourge Stardeath Verdict). Read (`Stance_All` 60 x `HitSplitRatio` 1 / targets): each loses 20 (a ninth of a 180 bar), not 60.
   One enemy and a 1-Stack Counter: 15 + 4 x 30 = 135 (each bounce `Stance_One` 30).
11. **Advances on Khaslana (PH-R8).** Built: an advance on Phainon while transformed moves the next countdown event (the data's
   `RedirectActionDelayChange`), so Eagle of Twilight Line's 25% on the Ultimate is lost; a delay on him is lost. Open: whether Eagle
   also triggers on the final hit (read: yes, his gauge 25% advanced when he comes back), and whether his own `LockActionDelayChange`
   blocks an outside advance before the redirect (no modelled source does this).
12. **The killing blow and Soulscorch per action (PH-R16, PH-R14; built 2026-12-09 from the data).** A killing blow on Khaslana
   inserts the final hit (`TurnInsertAbility` at AvatarReviveSelf) right after the attack that dealt it, so an enemy with a second
   action in that turn meets the returned team; no Counter follows even with Soulscorch up (`LimboMark`). Soulscorch gains one stack
   per enemy action. Check (one clip): Khaslana downed by a multi-action enemy (a OneMore boss) during Soulscorch: does the final hit
   come before the enemy's next action, with no Counter, and did the Soulscorch count rise by 1 per action of that turn?
13. **Targeted by a teammate's ability (PH-SD, SETTLED 2026-12-13; PH-SD2 open).** The Talent's listener
   (`Avatar_Phainon_00_PassiveSkill01`, OnListenBeforeSkillUse) counts an ally's ability when Phainon is in its
   `SkillTargetEntityList` / `SubTargetEntityList`, i.e. the skill's selection (character config `SkillList[].TargetInfo`, generated
   into `data/skill-targets.json` by `tools/gamedata/skill-targets.mjs`). Dan Heng PT's Ultimate selects `AllEnemy`: its Shield on
   Phainon gives +0 Coreflame, seen in framework recording 2026.12.04 07.16.23.11 ~0:29-0:32 (before: +1 from the Shield). Sparkle's
   Ultimate (`AllTeamMember`) +1 as before. PH-SD2: an ally action that is not a character's Basic / Skill / Ultimate (a memosprite's,
   a follow-up, an Elation Skill) still counts when it gave Phainon a buff, a Shield, a heal or energy; the listener's dynamic-target
   branch (`ByCurrentSkillTargetType IsDynamic` -> `M_Phainon_00_SkillTargetSubListener`) is not decoded. Check: Coreflame before and
   after such an action that buffs or heals Phainon without picking him.

## Dan Heng • Permansor Terrae's Technique (local fork, 2026-12-06; framework ledger 64, assumptions DH-T1 to DH-T3)

Kit `src/kits/danHengPT.ts`, kit option `technique_bondmate`. The ability config (`Avatar_DanHengPT_00_Ability.json`, datamine
957e082) settles who gets the free Skill (the overworld leader), that it costs no Skill Point and that it gives the Skill's energy.
Use his Technique, switch to the damage dealer, enter the fight:

1. **Bondmate and energy at the start (DH-T1).** Before the first turn: the leader has the Bondmate mark, every ally has his Shield,
   his energy is the start energy + 30 x his ERR, and the Skill Points are unchanged.
2. **The Souldragon's first action (DH-T2).** Read: about 60.6 AV after the start (10000 / 165), earlier by 15% of a gauge per attack of
   the Bondmate before it; it does not wait for his first turn.
3. **Order at battle entry (DH-T3).** With Yao Guang's Technique too, which comes first (her Zone or his Shield)? And can an Ultimate be
   cast before his Skill? NouSR: his Skill runs after every battle-start effect, before the first Ultimate window.

## Enemy death passives (local fork, 2026-12-06; framework ledger 67; checks DP1-DP6 below)

`death-blast` and `death-punchline` in the stage files, decoded for any monster by `tools/gamedata/stages/death-rattle.mjs` from the
monster's `OnDeathrattle` modifier and the ability it inserts; run by `src/battle/enemyMechanics.ts`. PF 2028: Dragonfish "Candle Flame"
(Fire, 40% of its Max HP, 30 Toughness, DEF -30% for 2 turns at base chance 100%), Servant of Tides "River of Souls' Intolerable
Solitude" (Ice, 15%, 30 Toughness), Furbo Journalist "Ugly Close-Up" (rating = the killing attack's DMG / its Max HP: below 30% B = 3
Punchline and the killer Elation +10%; below 100% A = 5 and +20%; else S = 10 and +50%; the buff lasts 2 turns). Also Juvenile Sting
"Entomon Eulogy" (Wind, 15%; its DMG-taken debuff is behind a condition and not run).

1. **Whose Max HP (DP1): SETTLED 2026-12-08, its Max HP at death, without the PF wave's HP.** `FormulaType ByMaxHP` is the dying
   enemy's own Max HP (the formula Tribbie's Basic ATK uses for "of Tribbie's Max HP"), read after its death: the game drops a dying
   unit's modifiers without the flag `KeepOnDeathrattle`, and the PF wave ability's HPAddedRatio modifier has none (stage file
   `wave_ability.hp_kept_at_death: false`), so the blast and the Ugly Close-Up rating see the unscaled Max HP
   (`EnemyProfile.deathHpRatio` = 1 / (1 + p2), `Enemies.maxHpAtDeath`). Seen: PF 2028 node 2 wave 2 (HP x10), a Juvenile Sting's
   Entomon Eulogy hit the Moonlit Pegasus for 10,636 = 50% x 39,394 (its base Max HP) x DEF 0.5 x RES 0.8 x 0.9 x DMG taken 1.5
   (framework recordings/h1-h2-herta.md); I1 video 1:52 (node 1 wave 2): Candle Flame 4,202 on two adds = 0.4 x 26,263 x 0.5 x 0.8
   (x10 would be 42,020). Still open: a Voracity-revived enemy's suppressed Max HP at death (DirtyHPRatio: assumed still off).
2. **Chains and respawns (DP2).** A kill by a death blast sets off the victim's own death passive (no killer condition in the data), and
   every death blast of one action resolves before Pure Fiction's respawns appear (the blasts never hit the new units). Check on the I1
   video (1:51-1:55, 2:04-2:13): do the blasts of a chain hit units that respawned during it?
3. **Toughness (DP3).** A blast's Toughness lands only on enemies weak to its Type (Fire / Ice / Wind), like an ally attack. Check: a
   Candle Flame on a Servant of Tides (not weak to Fire) leaves its bar alone.
4. **DEF reduction (DP4).** Chance min(1, 100% x (1 + the Dragonfish's effect hit rate 28%) x (1 - the target's Effect RES)); one per
   Dragonfish (Stacking ReplaceByCaster: two Dragonfish deaths give -60%); 2 of the target's turns. Priced as expected value (the
   reduction x the chance).
5. **The rating (DP5).** The killing attack's DMG on the Journalist is everything the killing action dealt to it, overkill included,
   with the hits booked in reaction to that action (the game sums `MDF_HitDamage` from its last OnBeforeBeingAttacked). Not modelled:
   the game keeps summing across a "together attack" (DamageTag 40, meaning not decoded: possibly the Aha Instant's Elation Skills as
   one attack). Check: the rating after a kill by a single Elation Skill inside an Aha Instant (the I1 video showed S at 0:44). Since DP1 the
   rating's Max HP is the unscaled one (wave 1: 1/5), so a 0.74 of the scaled HP (the whole A1 Instant summed, ledger 67: A) is 3.7 (S): the I1 S rating no longer needs the together-attack reading.
6. **Who is photographed (DP6).** The killer (a memosprite's or a battle event's hit: its creator); with no ally killer (a death blast,
   Concordant Truce) a random ally: NouSR splits the Elation buff evenly over the standing characters. Each photo's buff is its own
   (Stacking Multiple). Not modelled: in the data a True DMG or "Pursued" hit does not change who counts as the killer (the previous
   hitter stays); NouSR takes the hit that brought it to 0 HP.

## Inherited kits from their ability configs (local fork, 2026-12-06; framework ledger 70, reviews review-inherited-kits-a/b-2026-12)

Kits `anaxa.ts`, `tribbie.ts`, `hyacine.ts`, `danHengPT.ts`, `sunday.ts`, `fuXuan.ts`. The ability configs (datamine 957e082) changed
these readings; the IDs are the reviews' (framework `validation/review-inherited-kits-{a,b}-2026-12.md`, steps in more detail there).

1. **AN-C1 Anaxa's extra Skill timing.** A lone enemy with exactly 3 Weaknesses, none Wind, no other implanter. His first action = Skill.
   NouSR now: no extra Skill after it (Disclosure is read before the ability); his next Basic ATK is followed by one.
2. **AN-C2 Sublimation and RES.** Same enemy (not Wind-weak). A non-crit Basic ATK before and during Sublimation (Ultimate, then Basic
   in that turn before the enemy acts). NouSR now: ratio about 1.0 (the Ultimate adds Weaknesses only); 1.25 would mean RES is removed.
3. **AN-C5 Sublimation's implant.** Ultimate on a lone enemy with 3 innate Types and no live implants; after its turn, count the implanted
   icons left. NouSR (2026-12-09, the step decoded: `max(odd - 1, 0)`, framework ledger 149): a new Type for certain (1.0; it was 4/7
   per hit). A confirmation only.
   **AN-R1 / AN-R2 / AN-R3 / AN-R4 (local fork, 2026-12-09; framework review-anaxa-implant-2026-12.md).** R1 renewal: a lone enemy
   with 3 own Types, none Wind; Skill, then a Basic ATK every turn: the extra Skill follows each Basic and the 4 implant icons stay
   (data, implemented). R2 Technique Type: use his Technique, enter battle with another character (Tribbie, Quantum) against enemies
   not weak to it: the implant icon is that character's Type (data) or Wind (NouSR). R3 Technique waves: a two-wave stage with the
   Technique at E0 / E1: wave-2 enemies show no implant before they are hit (data, implemented). R4 Tenacious Resolve: on the AS node 2
   Guide, the same hit before and during Sublimation (same crit state): ratio (0.8 + 0.35) / (0.8 + 0.05 k) with k own Types (about
   1.21 for k = 3) means applied Weaknesses count; 1.0 means not (NouSR: not). (2026-12-11: NouSR now counts them; the exact ratio
   with k = 0 Types held is 1.15 / 0.80 = 1.44 with no other DMG taken, item TR-A1 under "Apocalyptic Shadow boss traits".)
   **AN-C6 Sublimation and out-of-turn enemy actions.** Between his Ultimate and an enemy's own turn, does that enemy (Control RES 0)
   counter or take an inserted action (e.g. the Winged Serpent's Torque Counter after an ally's attack)? Data: `DisableAction` while
   Sublimation holds, so none is expected. NouSR blocks them (`Enemies.addActionBlock`; review EA-4, 2026-12-07): the game's inserted
   ATTACKS carry `AbortBehaviorFlags` [STAT_CTRL, Break, DisableAction] (Hoolay's Lupine Chase, the Winged Serpent's Torque Counter), so a
   blocked insert is dropped, not queued; Lupine Chase is asked again at the next enemy attack (its Irate stays at the max). State changes
   inserted without those flags (the Guide's Fragrance of Death, a charge-state entry) still run. Check: Hoolay at Irate 7 under
   Sublimation, an enemy attack: no Lupine Chase until the next enemy attack after Hoolay's turn starts (Sublimation gone).
4. **TB-C1 Glass Ball.** All four characters' Max HP from the character screen (no Hyacine). Tribbie's Ultimate, then her non-crit Basic
   ATK on one enemy: NouSR now adds 9% of the sum including her own Max HP (about 5% more than without it).
5. **TB-C2 Two Ultimates in a row.** Two allies with full energy, the second Ultimate queued as the first animation starts. Count her
   talent follow-ups: NouSR 2; the data's queue check suggests 1.
6. **HY-C1 Talent stacks.** Battle with the Technique off; Hyacine's first action = Skill. Tap Little Ica: NouSR now 3 stacks (one per
   ally healed), 1 under the old reading.
7. **HY-C2 Take Sky in Hand.** In After Rain, an enemy AoE on 3-4 allies: Ica's HP drop (NouSR now 4% once) and the green numbers on an
   unhurt ally (one team heal).
8. **DH-IG2 Souldragon belongs to the Bondmate.** **SETTLED 2026-12-13** (framework recording 2026-12-07 07.16, 0:53-0:55: Sunday's Skill on Phainon moved the Souldragon to right after Phainon; the pull 1f47b19 is back on). DHPT + Sunday: DHPT Skill on X, then Sunday Skill on X: does the Souldragon jump to
   right after X? Then Sunday Skill on DHPT: does it move? NouSR since 2026-12-08 (framework review DH-2 / SU-1, Sunday's
   `SetActionDelayNearTarget` After the target on its held battle events): yes on X, right after X; no on DHPT, as the data says.
   With Phainon as X this moves the Phainon team's results (framework review-triage-2026-12-08.md: PF -9 to -12%, AS n1 -11%): when
   Phainon casts his Ultimate right after that turn, the pulled Souldragon (at 0, made ready earlier) acts BEFORE Khaslana's first
   extra turn in the sim (the engine's tie rule: made ready by an earlier ability goes first), using its action before the
   transformation. Check in the same clip: after Sunday's Skill on Phainon and Phainon's Ultimate, who acts first, the Souldragon or
   Khaslana?
9. **DH-IG3 Ultimate stacking.** Two DHPT Ultimates before the Souldragon acts: the number on its action-bar icon. NouSR now 4 (2 + 2).
10. **DH-IG4 Empyreanity is live.** DHPT Skill on Archer; Archer's ATK before and after a team ATK buff reaches DHPT (Robin's
    Ultimate): NouSR now adds 15% of DHPT's ATK gain on top of Robin's buff on Archer.
11. **DH-IG6 Shields with Self-Enshrouded Recluse.** An ally's shield after his first Skill against 0.2 x ATK + 400 and x1.22 (4-pc);
    repeat to the cap. NouSR: no Shield Effect (not modelled).
12. **SU-IG1 The Beatified's source CRIT DMG.** Sunday's CRIT DMG with and without a DHPT shield on him (SER 4-pc +15%), then his
    Ultimate on Phainon: does Phainon gain 30% of it including the +15% (NouSR) or excluding it?
13. **SU-IG2 Technique on a self-Ultimate.** Sunday's Technique used; his first ability = Ultimate on himself; then Skill an ally: NouSR
    now gives the ally no Technique buff (spent on himself, as the data says).
14. **FX-IG1 Matrix countdown.** Fu Xuan Skill, Basic, Basic; at the start of her 4th turn: is the Matrix still shown (1 turn left)?
    Then Skill: +50 x ERR (Taiyi) or +30 x ERR? NouSR now: still up, +50.
15. **FX-IG2 / FX-IG4 HP Restore timing.** Under 50% with a new count from her Ultimate: does she heal right after the Ultimate (NouSR
    now yes)? Across 50% from a multi-hit enemy attack: between the hits or after the attack (NouSR now after)?
16. **FX-IG3 HP Restore and Outgoing Healing.** HP before and after a restore: 90% of missing HP (NouSR) or 90% x (1 + OHB)?
17. **FX-R1 HP Restore between an enemy's actions (local fork, 2026-12-08; framework review-fuxuan-1208-2026-12-08 item 5).** NouSR now
    runs a queued restore when each enemy attack finishes (`enemyAttackDone`), so an enemy that acts twice in one turn (a `OneMore`
    chain, a stage's extra action) meets a healed Fu Xuan on its second action. Check: on a stage where one enemy acts twice in a turn,
    let its first action take her to 50% HP or less: does the restore animation play before its second action (NouSR) or after its turn?

## Ruan Mei (1303), Bronya (1101) and their equipment (local fork, 2026-12-06; framework assumptions RM1-RM5, BR1-BR4, EQ1-EQ3)

Kits `src/kits/ruanMei.ts` and `src/kits/bronya.ts` (game text + their decoded ability configs, `Avatar_RuanMei_00_Ability.json` /
`Avatar_Bronya_00_Ability.json`); Thanatoplum Rebloom runs on the engine's recovery hold (`Enemies.addRecoveryHold`). Settled by the
data, not listed here: Ruan Mei's Technique is her Skill inserted at battle entry with its 30 energy (as Dan Heng PT's); Rebloom stays on
an enemy after the Zone ends and goes when she is downed; a break a mechanic ends (`resetToughness`) triggers Rebloom's Break DMG and
removes it, with no delay (`OnEndBreak`); the Talent's SPD goes to memosprites too, also ones summoned later (`OnListenCharacterCreate`,
`TeamLight`); the Talent's Break DMG scales with the enemy's max Toughness; Bronya's Skill on another ally sets its action delay to 0; her
Ultimate reads her `CriticalDamageBase` at the cast and is added with `LifeStepImmediately`; E1's cooldown is a lifetime-1 modifier on
her; the Technique is first-wave only (framework review 2026-12, RM-1 / RM-2 / BR-1).

1. **Held turn (RM1).** When Rebloom keeps an enemy broken, NouSR runs the enemy's turn without an action (durations on the enemy tick,
   as at a frozen turn) and gives its next turn after (20% x her Break Effect + 10%) of a gauge counted from 0. Check: an enemy with a
   2-turn debuff, broken in the Zone; count its turns until the debuff goes, and time its next action after the Rebloom hit.
2. **Live Break Effect (RM2).** Candle Lights and the Rebloom delay follow her live Break Effect (read after her actions and at turn
   starts), not a snapshot at the Skill.
3. **Random hits (RM3).** Rebloom goes on an enemy a random-target attack hit with a chance of 50% or more (expected value cannot put it
   on part of an enemy). Matters only for bounce attackers in the Zone.
4. **Days Wane (RM4).** Its 5 energy (`ModifySPNew AddValue`) is scaled by Energy Regeneration Rate. Check: her energy at a turn start.
5. **Talent SPD (RM5).** Settled by the config (framework review RM-1): memosprites get it too, at battle start and when summoned.
   Note: Robin Summeretto's Songbirds take 180% of her buffed SPD as their base (that kit's own IN-GAME CHECK), so with Ruan Mei the
   +10% counts in both; if the Songbirds' share reads Robin's unbuffed SPD, that kit changes, not this one.
6. **Bronya's Ultimate CRIT DMG (BR1, BR-CD).** The config reads her `CriticalDamageBase` (framework review BR-1). Since 2026-12-08
   (framework review-bronya-1101-2026-12-08 row 1: in-battle CRIT DMG buffs such as Broken Keel's `MRelic_310_Sub` stack into that same
   property; conversions stack `CriticalDamageConvert`) NouSR reads her sheet CRIT DMG (Fribbels' basic stats) plus the in-battle
   `CriticalDamageBase` buffs on her that a module records (Broken Keel, Sacerdos' Relived Ordeal), not her own earlier Ultimate.
   Check: Bronya's character-screen CRIT DMG, then an ally's CRIT DMG before and after her Ultimate, once alone and once with Broken
   Keel worn by an ally at 30% Effect RES: NouSR expects 16.8% x the screen value + 21.6% alone and 16.8% x (screen + 10%) + 21.6%
   with Broken Keel (1.68 points more); equal gains would mean only the sheet counts (the 2026-12-06 reading).
7. **LifeStepImmediately (BR2).** Cast during an ally's turn (after its action), that ally's turn counts as one of the 2. Check: her
   Ultimate right after Archer's action; how many of his turns keep the buff.
8. **E2 timing (BR3).** The SPD +30% comes after the target's next action of any kind (its Ultimate included); on herself, right after
   that Skill.
9. **Party DEF (BR4).** Battlefield's DEF +20% reaches the kernel (`battleStartDefBuff`) but not the party's DEF against enemy hits.
10. **Past and Future / But the Battle Isn't Over: can a memosprite get the DMG boost?** Settled by the configs (`Ability21025` /
    `Ability23003`, framework review EQ-1, 2026-12-06): at the wearer's Skill end the boost goes at once to the ally first in the action
    order (`ByIsTopActionDelayTarget` over `AllTeammate`, wearer excluded, `MaxNumber 1`), lifetime 1, so an Ultimate that ally casts
    before its turn gets it. Open: NouSR picks characters only; `AllTeammate` may include a memosprite on the order. Check: Sunday (or
    Ruan Mei) with Past and Future, a memosprite owner (Castorice with Netherwing, Hyacine with Little Ica) whose memosprite is first in
    the order at the Skill's end: does the memosprite's buff list show the light cone's DMG boost? Also settled by the config, no check
    needed: the Skill Point comes on the 1st, 3rd, 5th... Ultimate on an ally (the cooldown ends at the wearer's next Ultimate of any
    kind), and Bronya's all-ally Ultimate counts as "on an ally" (its targets are team members).
11. **Thief of Shooting Meteor (EQ3).** The 4-piece's 3 energy is ERR-scaled and comes per enemy broken.

## Luocha (1203), Quid Pro Quo, Perfect Timing and Passerby of Wandering Cloud (local fork, 2026-12-11; checks LU-1 to LU-6, QPQ-1, QPQ-2, PT-1)

Kit `src/kits/luocha.ts` (game text + `Avatar_Luocha_00_Ability.json`), E0 to E3 (E4 and above refused). Settled by the data, not
listed here: the automatic Skill and the Zone are inserted abilities that run after the action or enemy attack in progress; the
automatic Skill picks the lowest-HP-ratio ally when it runs; no Abyss Flower is gained while the Zone is up; the Technique's 2 flowers
come on entering wave 1 only; Passerby's 4-piece Skill Point is wave 1 only.

1. **Automatic Skill energy and flower (LU-1).** It runs the same Skill effect as the manual one: 30 energy x ERR and an Abyss Flower.
   Check: his energy and flower count before and after an automatic Skill.
2. **Enemy HP loss also checks (LU-2).** The listener skips only battle events, so with an ally already at 50% or less when the cooldown
   ends, the next hit on an enemy fires it. Check: an ally left at 30% HP through the cooldown; does the heal come at the next ally attack
   (no ally losing HP)?
3. **Turn counts (LU-3).** The Zone lasts through his next 2 turns and ends at the end of the second (deployed inside his own turn, that
   turn is not counted); the automatic Skill's cooldown ends at the start of his 2nd turn after the trigger. Check: the Zone's turn
   counter, and when the cooldown icon goes.
4. **Once per attack (LU-4).** The Zone heals the attacker once per attack, not per enemy hit; a memosprite's attack heals the memosprite.
5. **Memosprites are allies (LU-5).** The automatic Skill's pick, the default Skill target and Sanctified include memosprites.
6. **Counts as a Skill (LU-6).** The automatic Skill is an action of kind Skill for other effects. Check: a teammate or light cone that
   reacts to an ally's Skill; does it react to the automatic one?
7. **Quid Pro Quo energy (QPQ-1).** Its 8-16 Energy is scaled by the receiving ally's Energy Regeneration Rate. Check: an ally with an ERR
   rope under 50% energy at the wearer's turn start.
8. **Quid Pro Quo targets (QPQ-2).** Only characters are picked (a memosprite shares its owner's bar). Expected value: every eligible
   ally gets an equal share (the random pick is not drawn by `--random`).
9. **Perfect Timing's conversion (PT-1).** The game converts the wearer's `StatusResistanceBase`; Fribbels converts in-combat Effect RES.
   They differ only under an in-combat Effect RES buff on the wearer and below the cap.

## Trailblazer (Remembrance) (8008), Fly Into a Pink Tomorrow and Hero of Triumphant Song (local fork, 2026-12-07; checks RMC-1 to RMC-13, RMC-E4M, RMC-EB)

Kit `src/kits/trailblazerRemembrance.ts` (game text + the decoded ability configs `Avatar_PlayerBoy_30_Ability.json` /
`Servant_PlayerBoyServant_30_Ability.json`, parameters through their ConfigCharacter files); modules `src/equipment/flyIntoAPinkTomorrow.ts`
(config `Equip37.json`, `MEquip_22006_*`) and `src/equipment/heroOfTriumphantSong.ts` (config `Equip30.json`, `MRelic_123_*`). Settled
by the data, not listed here: the Talent's Charge counts each whole 10 energy regenerated by any ally (after Energy Regeneration Rate and
the cap) while Mem is on the field, carries the rest, and restarts at each summon; at 100% Charge Mem is advanced to act at once
(`SetActionDelay 0`), again on every later Charge change that leaves it at 100% (framework review RMC-R2), and its next action is Lemme!
Help You!; the A6 bonus is floored to whole 10 Max Energy (RMC-R6; the kit injects it, Fribbels' switch is off); the Ultimate's 40% Charge and +5 energy come before Mem's hit and Epic after the Ultimate; Hero of Triumphant
Song's CRIT DMG covers the memosprite attack's own hit (`ModifyDamageData`) and then the wearer and the memosprite for 2 turns each; the
light cone's +100% covers Mem's half of the Enhanced Basic ATK too (Fribbels gives it to her half only; the module adds it to Mem's).

1. **Mem's energy (RMC-1).** Each Memosprite Skill's +10 energy goes to her, scaled by her Energy Regeneration Rate (as Little Ica's
   goes to Hyacine). Check: her energy before and after one Baddies! Trouble! with no enemy turn between.
2. **Mem's CRIT DMG for the team buff (RMC-2).** NouSR reads Mem's base CRIT DMG as her character-screen CRIT DMG. The config settles
   that the halo re-reads Mem's live `CriticalDamageBase` (framework review RMC-R3), so Hero of Triumphant Song's +30% on Mem adds
   13.2% x 30% = 3.96% to every ally while it lasts; NouSR adds in-battle buffs a modifier records (`ModifierSpec.critDmgBase`). Check
   (confirmation): an ally's CRIT DMG before and after Mem is summoned should grow by 13.2% x her screen CRIT DMG + 26.4% (E3+), and by
   3.96% more once Mem has attacked with the set's buff up.
3. **Mem's first turn (RMC-3).** A newly summoned Mem enters with a full action gauge (about 77 AV at 130 SPD) unless its Charge reaches
   100%. Check: the action order right after her Skill summons Mem with less than 100% Charge.
4. **Enhanced Basic ATK order (RMC-4).** Settled by the config (framework review RMC-R1): her half hits first (`Skill11_Phase02` at
   timestamp 2.83, Mem's `Skill11_Together` at 2.833), so the set's buff from Mem's attack in the same action does not cover her half,
   and a kill by her half is hers (kill energy).
5. **Mem's Support duration (RMC-5).** 3 of the holder's turns, counted at the end of each; Archer's Circuit Connection Skills are one
   turn. Check: the buff's turn counter on Archer across one Circuit Connection.
6. **Skill heal on Mem (RMC-6).** 66% of Mem's Max HP with no Outgoing Healing bonus (matters only for Mem's survival).
7. **The Support's target (RMC-7).** In game the player picks the target at each cast (config `FriendSelect`), while the timing is forced
   (the moment Charge reaches 100%). NouSR keeps one `support_target` for the run, so it can land on a turn of Archer's with no Skill
   Points (framework review RMC-R4, a policy question, open). If that member is downed, the first other standing member gets it.
8. **Light cone team DMG (RMC-8).** The +16% for all allies ends when she is downed.
9. **E4 before Lemme! Help You! (RMC-9).** The +3% that Mem's own Lemme! Help You! gives is wiped by its reset to 0 (the listener runs
   before the skill). Only from E4.
10. **Hero of Triumphant Song SPD (RMC-10).** The wearer's SPD +6% from Mem's summoning to its leaving. Check: her SPD on the character
    panel in battle before and after the summon.
11. **Mem's Support True DMG (RMC-11).** Priced by Fribbels as True DMG = 30% (+ the A6 bonus: Archer 220 Max Energy, +20%) of every
    damage instance of the holder, crits included. Check: one of Archer's Skill hits with Mem's Support: the True DMG number next to it
    should be 50% of the hit. Seen in three showcase recordings (framework/validation/showcases: Archer's Skill 324,619 + 162,309 True
    DMG), and pinned with the real kernel (x1.5): settled.
12. **The Technique at later waves (RMC-12).** Her Technique's 50% delay has no wave check in the config (`MAvatar_PlayerBoy_30_Maze`:
    OnEnterBattle, gated only by `ByIsMazeSkillAffectCurrentWave`), and two showcase recordings show it at Memory of Chaos wave 2 (Hoolay's
    first turn at 57 = 1.5 x 37.9 AV, plus a small Ice hit): NouSR delays every new enemy 50% at each later wave of a Memory of Chaos stage
    (`Battle.techniqueAffectsWave`). Open: Pure Fiction and Apocalyptic Shadow later waves (NouSR: no). Techniques whose config also checks
    `ByCompareWaveCount` (Archer's Charge, Fu Xuan's, her A2) stay first-wave only. Her Technique's hit (config `MAvatar_PlayerBoy_30_Maze_Damage`:
    100% ATK Ice on all enemies, AttackType Maze, no Toughness) comes at every wave the delay does (2026-12-07, framework
    policy-study-moc1036-n1.md E4): dealt outside any action (`Battle.techniqueAttack`) and priced on her plain Basic ATK request (Fribbels
    has no Technique hit, so Basic ATK DMG bonuses would apply: none in this kit). Archer's Talent follows up on it (the recordings: SP
    6 -> 7 at battle start, a follow-up at wave 2). Check: the hit's number (6-cost creator clear, wave 2: 1,428 on Hoolay, their build). **Settled (framework recording 2026.12.08 20.04.39, ledger 127):** 1,878 non-crit on Hoolay
    with the P46 gear = NouSR 1,878.4 (framework prediction P47's 1,622 was the account gear).
13. **Mem's place in the line (RMC-13).** Mem is targetable (aggro 100, 4 points) and stands just right of her (`MemospriteSpec.position`
    default: owner + 0.5) for blasts and sweeps. In the recordings it stood at the right end of the line (a fifth slot after Rin, with her in
    slot 3); NouSR would put it between her and Rin. With her in the last slot (the node-1 scenario) both readings agree. Check: a
    line-up with her not last, where a sweep's or blast's three units would differ.
14. **E4 on Mem's own actions (RMC-E4M; framework review-rmc-8008-2026-12-08 finding 1; local fork, 2026-12-08).** E4 gives +3% Charge
    when an ally target with `MaxSP <= 0` actively uses an ability; NouSR counts Mem (a memosprite has no energy bar in the engine), so
    each Baddies! Trouble! gives +5% (A4) +3% (E4) +1% (her 10 x ERR energy, through the tally). The data does not give Mem's `MaxSP`, and
    it hints the other way (Mem's config syncs every property except SPD; memosprites share their owner's energy). Only from E4 (the
    account is E6). Check: summon Mem, let Mem take one turn below 100% Charge with nobody else acting in between (no Ultimates); read
    Mem's Charge % on its bar just before and just after its Baddies! Trouble!. +9 (+-1 from the carried tally) = NouSR's reading; +6 =
    Mem does not count (its Max Energy is hers).
15. **Enhanced Basic ATK energy (RMC-EB; framework review-rmc-8008-2026-12-08 finding 2; local fork, 2026-12-08).** NouSR gives +30 (her
    hit's `SPHitRatio 1` x SPBase 30); Mem's half also carries `SPHitRatio 1`, read as 0 (its ability belongs to Mem's Talent skill, which
    has no SPBase). Check: with Epic and Mem on the field, note her energy, use the Enhanced Basic ATK (no kill, nobody is hit, no other
    energy source), note it again: +30 x (1 + ERR) = NouSR's reading, +60 x (1 + ERR) = Mem's hit gives her energy too.
16. **The scan's special trace (RMC-SP; local fork, 2026-12-11).** NouSR reads the account scan's `traces.special` as Unfinished Epilogue
    (her only `PointSpecial` point, 8008501): locked, she gains no Epic and never uses the Enhanced Basic ATK. Check: on an account
    whose trace screen shows Unfinished Epilogue locked, the export's `special` is false (and true once it is unlocked).

## Death risk (local fork, 2026-12-06; framework ledger 68; `nousr run --death-risk`, src/battle/deathRisk.ts)

1. **Bounce targets (DR1).** The datamine aims some enemy bounces at `TauntOrRandomEnemy` (Decaying Shadow's Liberation of the Golden
   Age) where single-target skills use `TauntOrAggroEnemy`: read as "each bounce uniformly at random unless taunted". The engine and the
   death-risk default spread bounces by aggro; `--bounce uniform` is the other reading. Check: count which ally each bounce of a 9-hit
   Liberation hits over a few casts against a team with a Preservation character (aggro 6) and a Hunt one (aggro 3).
2. **Sweep side (DR2): settled (user, 2026-12-07).** The text's left / right are the enemy's: Rocking Rebel's opener ("Starting from
   the leftmost target") hits team slots 2, 3 and 4 (the user, and visible in the ledger 68 practice recording). So 'left' starts from
   the team's last slot; downed allies are skipped. Left: Sweep the Right (expected slots 1-3).
3. **Extra action at Decaying Shadow's opener (DR3).** Settled (framework ledger 74): it attacked on its first turn (0:07.3, ~44 AV).
   The generator now reads a bare `OneMore` a skill adds to the caster as 1 extra action (`extra_turns.skill01: 1`).

## Extra actions, summon timers and Moon Rage (local fork, 2026-12-07; framework ledger 74; checks EA1-EA5, ST1-ST3, MR1-MR6)

`one_more_per_turn` (tools/gamedata/stages/extra-actions.mjs), `summon-timer` with `phases` (tools/gamedata/stages/summon-events.mjs) and
`rage-state` (tools/gamedata/stages/interactions.mjs, Hoolay) in the stage files; run by `src/battle/enemies.ts` and
`src/battle/enemyMechanics.ts`. Settled by recordings: every monster that holds `OneMorePerTurn` at its turn start takes two actions
that turn (24 holder turns in 3 videos, no exception); Hoolay's wolftroopers appear at once at the start of wave 2; Hoolay enters Moon
Rage after the 6th enemy attack of the wave and later uses Lupine Chase.

1. **Removals behind conditions (EA1).** Watchers that remove `OneMorePerTurn` only under a condition are not read (the holder keeps its
   extra action): the Aurumaton Spectral Envoy's `RemoveOneMore` (Heaven's Fall), Gepard's (AICounter 5, never reached with the PF AI),
   Cocolia's (AIFlag 3 / 5 / 6), the Guide's phase-2 one. Check: a Spectral Envoy or Cocolia turn with a single action.
2. **First-action AI branches (EA2).** Since 2026-12-07 (ledger 76) AI decisions on "holds OneMore" (= the turn's first action) and on
   "fewer than N units" are branch steps the engine evaluates per action ("first?a:b", "field<N?a:b"; below). Check: after a Weakness
   Break that resets an AI flag, the Winged Serpent's next turn.
3. **Holders through a phase change or a modifier (EA3).** Yabuli holds it from phase 2 (its phase-change insert adds it); the Conductor and
   King Pom-Pom from their phase-1 passive (read as all phases). Check: King Pom-Pom's turns in phase 2.
3a. **A holder broken during its own turn (EA5).** A `OneMorePerTurn` holder Weakness Broken between the actions of one turn (by an
   out-of-turn ally action between them: an Ultimate, a counter, an Aha Instant; ledger 77) still takes its remaining extra action here
   (`Enemies.takeTurn` loops while it stands; framework review EA-9). Data not decoded (`GlobalModifier_Common_Specific` `OneMore`).
   Check: break the Winged Serpent or the Judge with an Ultimate between its two actions; does the second action come?
4. **Summon timer kinds (ST1).** Summon the Pack picks Sableclaw or Eclipse at 50/50 (`RandomConfig`); NouSR alternates them (expected
   value), and puts each summon at the end of the line (the game: first or last by Hoolay's side). Check: the kinds in a recording. Seen (framework recording 2026.12.08 20.04.39, ledger 127): the first wave-2 wolftrooper was an Eclipse (one draw).
5. **Summon timer in phase 2 (ST2).** Two wolftroopers per turn in phase 2, the second's first turn after 0.33 of a gauge (SkillP03[2]).
   Yabuli's hand entry keeps its count of 2 with the Seed Germs' own InitialDelayRatio; the decoding gives 0.5 in phase 2 (not used).
6. **Battle event SPD (ST3; 2026-12-07, framework policy-study-moc1036-n1.md E1).** A battle event's `Speed` field is NOT scaled by
   the stage's HardLevelGroup SPD ratio; its `BaseSpeed` OverrideProperty is (tools/gamedata/stages/interactions.mjs `battleEventSpd`;
   61015 / 61016 carry BaseSpeed 75.757576 = 100 / 1.32). Summon the Pack (20008, Speed 105) acts every 95.2 AV, not 72.2 (105 x 1.32):
   three creator clears put its second turn at 96 / ~97 / ~99 AV of wave 2. Also applied to the Moon Rage countdown (20009, Speed 105:
   not seen in a recording). Lysisgenesis (20041, BaseSpeed 100) stays 132. **Check (prediction):** in wave 2, at Hoolay's first turn
   (~57 AV) the Pack's entry on the Action Order reads **~39** (95.2 - 56.8, rounded up); with scaling it would read ~16. **Countdown half seen (framework recording 2026.12.08 20.04.39, ledger 127):** at the rage start the countdown's entry first read **96** (95.2 unscaled; ~72 scaled).
   The Pack's own number was not shown; its Action Order position after Hoolay's first turn (after every ally's first turn and Mem) fits 95.2. Still open: the number.
   Also seen: at the rage start the Pack's entry moved from next after Hoolay to past the wave's cycle marker and no second wolftrooper came by phase 2;
   **Decoded 2026-12-09 (framework ledger 128):** the countdown's OnAdd (`BattleEventAbility_Monster_Lycan_Rage`) sets the Pack's
   ActionDelay to the countdown's own (a full gauge, 95.2 AV) + 0.1, so the Pack's next turn comes right after the countdown's
   (`summon_timer_after_countdown`; NouSR read it as a 0.1-gauge delay before). **Check (prediction):** after a rage start, the two wolf
   entries (countdown, then the Pack) stand side by side on the Action Order and the Pack summons right after the rage ends by its countdown.
7. **What counts toward Moon Rage (MR1).** Every enemy attack (a skill that deals DMG) while Hoolay stands and no rage is on; the count
   restarts after each rage and at Hoolay's phase change. Actions without DMG (Performance Rehearsal, a summon) do not count. Seen (framework recording 2026.12.08 20.04.39, ledger 127): Gnaw,
   Fang, Severed Iron, Gnaw, Fang, Decimation = 1/6 to 6/6, the summon and the period's Aha turn not counted, 0/6 after the phase change.
8. **Irate (MR2).** +1 per enemy attack, +1 more for Hoolay's own (the game's OnAfterAttack and OnListenAfterAttack both fire for it),
   -1 per ally action that attacks (one per action), only below the threshold 8. Lupine Chase sets it to 0 and does not count itself.
   Check: the Irate number above Hoolay's bar through one rage. Seen in part (framework recording 2026.12.08 20.04.39, ledger 127): Irate 3 at the rage start, -1 per attacking ally action
   (RMC's Ultimate, each Archer Skill), at 0 "His Toughness has been reduced!" and 4; the +1 per enemy attack half not seen (no enemy attack in the rage).
   **Hoolay's own half seen (framework recording 2026.12.10 01.38.28.12, 2026-12-13 recheck):** 3 -> 5 after his Fang, 5 -> 7 after
   his Severed Iron (+2 each = +1 per enemy attack + 1 more for his own), as built. Still open: a wolftrooper attack in the rage (+1 alone).
9. **Rage timing (MR3).** The rage starts right after the 6th attack, inside the attacker's turn (review EA-5: the controller's insert at
   MonsterChangeState priority comes before the attacker's next OneMore action); Hoolay then acts at once, and if the 6th attack was his
   first action of a turn, his extra action is already the rage loop at the rage SPD. Check: J1-type clip, which attack
   follows Hoolay's 6th. **Rage loop by phase (settled 2026-12-13, framework job recheck-fixes):** the phase-1 RageStatus's OnStack sets
   AIFlag 5 only for the tag MonsterType_W2_LycanKing_RLBoss (custom bool 1131341059) or HeiShengBei_PreAddBEModifier (an event's), else
   AIFlag 1: MoC Hoolay's phase-1 rage restarts his own loop (Fang, Severed Iron, Fang, Decimation); RageStatusPhase2 sets AIFlag 5 (the
   Barrenness loop). Seen (framework recording 2026.12.10 01.38.28.12, two HP bars = phase 1, Bloodlust 6/6 at his Decimation): his
   first rage action Broken Blades as Fang (on RMC), then Severed Iron as Claws as his Extra Action, no Barrenness. Built: the rage
   pattern is per phase (`rage-state` `pattern` by phase). Still open: a phase-2 rage (Barrenness first, by the data). Seen in part (framework recording 2026.12.08 20.04.39, ledger 127): the 6th was his Decimation (his extra action); after the rage animation the HUD still read
   "Enemy's Turn" (he acts at once), but the player inserted RMC's Ultimate (then Mem's 100% insert and Lemme!'s Archer action) and phase 1 died
   before his action, so which skill comes was not seen. The countdown (BattleEvent 20009, `Speed` 105, not scaled: ST3) ends it after one full gauge.
10. **Wolftroopers in Moon Rage (MR4).** With Hoolay standing they take an extra action every turn (RageStatusEnhance adds OneMorePerTurn);
   their Bleed (Sableclaw Massacre) and heal (Eclipse Gnaw) are not modelled (run warning).
11. **Break in Moon Rage (MR5).** Hoolay's Weakness Break ends his own rage (SPD, the rage loop, Irate); the wolftroopers keep theirs until
   the countdown. Barrenness of Earth Gouged (first action of the phase-2 rage loop) is an AoE of 50% that delays every ally 20%; its effect on
   Hoolay's own side is not modelled.
12. **Rage start while Hoolay is broken or controlled (MR6).** Data (review EA-1, 2026-12-07): at the 6th attack the count goes to 0;
   Hoolay's Skill07 is inserted only if he is not STAT_CTRL / Break / DisableAction, else the level's `BattleEventAbility_Monster_Lycan_RageStart`
   (on the attacker or a random wolf) starts the rage all the same, and RageMarkV2 lands on Hoolay too, whose RageListener gives his own
   part with no Break check (SetActionDelay 0: he acts at once, ending his break early; rage SPD, loop, Irate). NouSR follows that.
   Check: break Hoolay before the 6th enemy attack (count the wolves' and his attacks); does the rage banner come, and does Hoolay act at
   once and recover from the break?

## Toughness layers (local fork, 2026-12-07; `toughness_layers` in the stage files, `EnemySpec.toughnessLayers`; checks TL1-TL4)

The Judge of Oblivion (MonsterTemplateConfig 4064010, `StanceCount` 4) has four Toughness layers of 360 (internal; 120 on screen). Settled
by the J3 recording: the bar reads x4 -> x3 -> x2 -> x1 -> Weakness Break in both phases and refills to x4 after recovery. Settled by the
data: a layer emptied before the last deals the Break DMG of the reduction's ATTACKER, of the attacker's element, and nothing else (the
countdown event `OnTriggerStanceCountDown` goes to the attacker: an ally's `TriggerStanceCountDown_Test` from Avatar_Common_PassiveSkill,
an enemy's `TriggerStanceCountDown_Monster` from Monster_Common_PassiveSkill_StanceBreak_Action; both run GlobalTaskListTemplate
`StanceCountDown_<element>` while the target still has a layer); a phase change restores every layer (Monster_ChangePhase: ResetStance,
SetStanceCount).

1. **Carry-over (TL1), SETTLED 2026-12-07** by frame measurement of the J3 and Phainon MoC 12 node 3 recordings (framework ledger 89)
   and the user's observation. Toughness reduction past what a layer has left goes into the next layer, so one big reduction can empty
   several, each with its Break DMG (`TOUGHNESS_LAYER_CARRY_OVER = true`). 10 of the 18 layer changes in the two videos had an excess,
   and each shows the new layer already short by it in the hit's frame (the orange 'recent loss' segment at the right end); the exact
   empties show a full new bar. Ally attacks: J3 488.78 s The Herta's Ultimate (60) on 30 -> 330; J3 504.62 Anaxa's Skill (30) on 15 ->
   345; J3 673.40 Tribbie's Ultimate (60) on 30 -> 330; Phainon video 591.65 Bloodthorn Ferry (18 + 42 as the adjacent target) on 20
   -> 320. Mechanic losses of 180: J3 695.10 a Pheasant kill on 90 -> 270; Phainon 404.73 / 448.77 Pheasant kills on 99 / 74 -> 281 /
   254; Phainon 223.17 / 423.17 the Judge's shield hits on 60 / 119 -> 240 / 299. No counterexample.
2. **Pheasant kills (TL2), SETTLED 2026-12-07** (framework ledger 89; the earlier reading "no Break DMG" was wrong). The Judge's 180
   Toughness per Pheasant defeated (Monster_W4_Serpent_01_SummonDeathrattle: `DamageStance` on the Caster, the Judge itself, with
   `TriggerCountDown`) crosses layers with carry-over, and a layer it empties pops a Break: J3 recording 695.10 s (Tribbie's kill, 90 left
   -> 270, "Break 3836"); Phainon MoC 12 node 3 recording 404.73 / 448.77 s (Phainon's / Khaslana's kills, 99 / 74 -> 281 / 254,
   "Break 3672"). WHO deals it: the data says the Judge (the reduction's attacker; `TriggerStanceCountDown_Monster` on the Judge ->
   `StanceCountDown_Imaginary`, its StanceType), and the numbers agree: the Judge's own Imaginary Break DMG = AvatarBreakDamage(95)
   7,494.37 x 0.5 x 3.5 x DEF 0.5 (equal levels) x RES 1 (weak to Imaginary) x 0.5 (Expedite Verdict) x 0.9 (unbroken) = 2,951, times
   the team's Vulnerability: x1.30 (Tribbie's Ultimate zone) = 3,836 (J3, exact); x1.12 (Sparkle's 3 Figment stacks) = 3,305 (the
   Phainon video's shield hits at 223 / 242 s, exact). The killer's Break DMG does not fit: Tribbie (Quantum x0.5, level 80, RES 20%,
   with the zone) 1,435 x (1 + her Break Effect); Phainon (Physical x2, with the Figment stacks) 6,182 x (1 + his Break Effect).
   Modelled: `reduceToughness` `by` + `EnemySpec.ownBreak` (`own_break` in the stage file), priced WITHOUT the allies' debuffs
   (2,951; see TL4). Open: the Phainon video's later popups (404-449 s) are 3,672 = 3,305 x
   10/9 (an extra x1.111 from about 250 s on: the Judge's 10% unbroken DMG reduction gone, a DEF -20%, or a phase-2 rule; not found).
3. **"Not below 1" on shield hits (TL3), SETTLED 2026-12-07** (framework ledger 89; the earlier reading "current layer only, down to 1,
   never a layer" was wrong). Teethgrind / Saw on a shielded ally take 180 at once (MMonster_W4_Serpent_01_Passive OnModifierAdd of
   `_Passive_StanceDamage`: `DamageStance` on itself, attacker itself, `TriggerCountDown`) and cross layers with carry-over and a Break
   popup (the Judge's own, as in TL2): Phainon recording 223.17 s (59 left -> next layer 240, "Break 3305"), 242.6 s (an exact empty,
   "Break 3305"), 423.17 s (119 -> 299, "Break 3672"). "Will not reduce Toughness below 1" is read as the last layer only (never a
   Weakness Break by itself): `reduceToughness` `floor: 1`. Not seen yet: a shield hit on the last layer with less than 60 (on screen)
   left (does it stop at 1?). The `_Passive_StanceDamage` LockStance (StanceValueRatio 0, while it is the Judge's turn) is not modelled
   (read as what keeps the last layer from breaking).
4. **Layer Break DMG (TL4), matched for ally attacks and the Judge's own reductions.** An ally's: the kernel's Break DMG for the
   attacker against the Judge as it stands (not broken: x0.9, one layer's MaxStance in the Toughness multiplier, its 50% DMG reduction
   while not broken). The formula's divisor (an unresolved hash, read as 30 so that it is the usual 0.5 + MaxToughness / 120) is not
   decoded. J3: The Herta empties the first layer at 301.7 s and "Break 4449" pops up at 302.0 s; the sim's first layer Break DMG is
   The Herta's, 4,449 (same account export). The Judge's own (TL2 / TL3): `EnemyMechanics.ownLayerBreak`, 2,951 in the sim; the game
   adds the team's Vulnerability (x1.12-1.30 in the recordings), which the sim leaves out (the debuffs are attacker-side buffs in the
   kernel): at most ~900 per layer, under 0.1% of the Judge's HP per fight. Left: one more ally attacker or element; the 10/9 factor.

## Enemy gaps from the J3 / K3 / J1 recordings (local fork, 2026-12-07; framework ledger 76 / 77; checks BS1, TC1-TC4, RG1, PH1, RV1, FV1-FV2)

Branch steps (`EnemyAttack.branch`, tools/gamedata/stages/ai-rotation.mjs), `stack-counter` (the Winged Serpent), a tally state's
`exited_by` (the Daybreak Squadron), summon turns with their summons' own delays (tools/gamedata/stages/summons.mjs) and
`dmg-taken-reduction` (tools/gamedata/stages/damage-reduce.mjs) in the stage files; run by `src/battle/enemies.ts` and
`src/battle/enemyMechanics.ts`. Settled by recordings: the Winged Serpent never reached Hemotort Vortex in J3 (13 Torque Counters used its
Whirl up); the rangers took one Shadow Dance per turn in their Forcefield (K3); the Judge opened turns with Name the Culprit and used
Clamps after Execution in Place at 10:18; Pheasants acted ~1.5 s after being summoned.

1. **Branch steps (BS1).** The game's `OneMore` is added at the turn start of a OneMorePerTurn holder and lasts one action, so only the
   first action of such a turn "holds OneMore"; a skill that adds a bare `OneMore` to its caster (making a later action hold it) is not
   read. A stopped holder (its OneMorePerTurn removed) never holds it. Check: a Winged Serpent turn right after its charge ended by a break.
2. **Torque Counter trigger (TC1).** One counter per ally attack that hits the Serpent with a chance of at least 1/2 (expected value: an
   attack aimed elsewhere with a bounce part does not count), after that attack, once per ally per turn (memosprites are their own
   attackers; the game marks a summon through its summoner: IN-GAME CHECK). Not while Weakness Broken, Frozen or disabled (Anaxa's
   Sublimation with Control RES 0).
3. **The charge's end (TC2).** At 0 Whirl (the last counter, Skill05ToStb_Insert) or a Weakness Break the charge ends: Hemotort Vortex is
   skipped (the AI flag moves past it) and its OneMorePerTurn is back from its next turn. Vortex's per-Whirl bonus and the Corrosion
   conversion are still not modelled.
4. **Counters and the turn mark (TC3).** The per-attacker mark is cleared at every unit's turn start (OnListenTurnBegin); an Ultimate between
   turns keeps the mark of the turn before it. Check: an Ultimate right after an ally's attack that already set off a counter.
5. **Counter count (TC4).** J3 sim: 15 counters vs 13 in the recording (the sim's Herta turns bring several attackers: Tribbie's follow-ups,
   Dan Heng PT's Souldragon). Check: who sets off each counter.
6. **Rangers in the Forcefield (RG1).** Entering the Forcefield, however it comes (their summon, a teammate's Daybreak Will), removes
   OneMorePerTurn; Daybreak Dispersal (the full tally's insert, Skill05) re-adds it, so a ranger out of the state acts twice a turn
   (not seen yet: no ranger acted after a dispel in K3). Its BreakListener re-adds it on a break as well (not read: a ranger out of the
   state already holds it).
7. **Summons' first turns (PH1).** A summon turn's summons take their first turn after the skill's SummonMonster DelayRatio (the Judge's
   Pheasants: Skill02[0] = 0.1 and Skill02[3] = 0.5 of a gauge) instead of a full gauge; also the Juvenile Stings' Meiotic Division
   (0.5, MoC 1037 node 1 and PF node 2). The Judge's "fewer than 5 units" check is read as the engine's field cap of 5.
8. **Strong Reverberation (RV1), not modelled.** The Aurumaton Spectral Envoy's Subdue (70%) / Revert Yin and Yang (35%, 2 random allies)
   inflict Reverberation (`MCommon_Unstable`, 2 turns); an attack on such an ally turns it into Strong Reverberation (`MCommon_Shake`:
   `DisableAction` + `STAT_CTRL`, its action delayed by `MDF_ActionDelayRatio` 0.7, no Ultimate), and the Envoy locks on (Skill04_Insert,
   it loses OneMorePerTurn) and uses Heaven's Fall on it next, dispelling it. Allies are never crowd-controlled in NouSR (DESIGN.md, Known
   approximations), so none of this runs: J3 shows Dan Heng PT unable to act at 1:04.5 and the Lock On at 1:05.8-1:06.9, never cast.
   Check: how long Strong Reverberation lasts (a turn skipped, or only the 70% delay) and whether Heaven's Fall comes before that ally's turn.
9. **Fleeting Veil (FV1).** The Decaying Shadow takes x0.9 from Basic ATK, Skill, Ultimate, Follow-up, Additional DMG and Technique hits
   (AttackTypes Normal, BPSkill, Ultra, Insert, Pursued, Maze; PassiveSkill01[0]); DoT, Break, Super Break and Elation DMG are not reduced.
   Memosprite skill / talent hits are AttackType Servant in their configs (Mem's Skill01, framework review EA-8), so they are not reduced;
   Mem's part of the Enhanced Basic ATK is Normal and her Ultimate part Ultra (reduced). Hits of a kind no AttackType names (UNIQUE) are
   reduced (DR-T1, open). J1 per-hit values match x0.9 (Archer, Rin, Robin). Check: Mem's skill on the Decaying Shadow vs another enemy.
10. **Imprisonment (FV2): modelled as a Monte Carlo draw (2026-12-10, `--random-draw ally-cc`; DESIGN.md "Ally Imprisonment").** Its
    attacks may Imprison the target (`MCommon_Confine`, chance PassiveSkill01[1] = 20% x (1 + 36% Effect Hit Rate) x (1 - Effect RES),
    action delay PassiveSkill01[2] = 50%, no Ultimate, the next turn lost). Seen: the J1 attempt 3 recording (Mem Imprisoned 1:21,
    no wave-1 Mem turn); the user (2026-12-10, no recording): Archer Imprisoned, then freed by an effect the user tied to Silver Wolf
    LV.999 (read as the Elation Instant's STAT_CTRL dispel), and still delayed: Sparkle's Skill could not bring his turn back into the
    cycle. Open: which effect freed him and when (the dispel is not modelled: the sim loses the turn), and whether the dispel reaches
    non-Elation characters (the alias is `Elation_Character_AllLightTeamWithAllLightTeamUnselectable`). Check: in a recording, the
    action order right after an Imprisonment and at the next Aha turn.

## Shared states: Hemotort Resonance (local fork, 2026-12-08; framework ledger 122; check PS1)

1. **Pheasant Graze with assists (PS1).** Decoded (Monster_W4_Turkey_00_Ability.json Skill01_Phase02 / Assist_00 / Assist_01): a Graze
   is joined by every other Pheasant in Hemotort Resonance that can act, at most 4, each adding one hit of Skill01[1] = 120% ATK on the
   same target (SPHitRatio 0.4). Recording 06.42.19.30 shows the shared Resonance (5:48 and 7:10: both new Pheasants get it at once;
   8:04-8:10: the Pheasant still broken at the other's Resonance uses its own after recovering). Not yet checked: the size of an assisted
   Graze. Check: with two Pheasants in Resonance, read one Graze's hits on an ally whose DEF is known (expected: a 280% hit, then a 120% hit
   from the caster about 0.4 s later).

## Tengoku@Livestream's count (local fork, 2026-12-09; framework recordings/recording-checks-2026-12-09.md; check TG1)

1. **Timing and the restart (TG1): settled from two recordings.** The +32% comes at the Skill Point change that takes the count to 3,
   before that action's hit (MoC 1036 Node 1, recording 2026-12-08 20.04: Archer's Skills 1-3 with nothing inserted, x1.622 / x1.348 in
   game vs x1.620 / x1.348 in the sim). An inserted follow-up restarts the count (config `MRelic_324_Main` `OnListenTurnPhase1Begin`;
   AS node 2 recording: Rin Tohsaka's Joint ATK between Skills 1 and 2 put the buff on Skill 3).
2. **Open: does an Ultimate or a memosprite's inserted action restart it too?** The same config event; not restarted in the sim (pinned
   by the test "an Ultimate used inside the turn does not restart the count"). No existing recording can show it (framework
   recording-checks-2026-12-09.md section 5): the buff lasts 3 of Archer's turns and every turn with 2 or more Skills triggers it again, so
   a turn starts without it only at the fight's first chain (or after a one-Skill turn), and in every recorded one (MoC 1036 Node 1:
   the 2026-12-08 20.04 run and the four P46 attempts of 2026-12-09; AS node 2) the Ultimates come before Skill 1. Check: an Archer turn
   starting without the buff in which an Ultimate (Sparkle's, say) comes between his Skill 1 and Skill 2 with no Joint ATK: the buff on
   Skill 2 (no restart, Skill 2 / Skill 1 about x1.62 on one target) or on Skill 3 (restart, about x1.53).
3. **Who counts (local fork, 2026-12-10): settled, the wearer only.** The config counts a change only when `ParamEntity` =
   `ModifierOwnerEntity`, and in the AS node 2 recording (2026-12-05 06.23.45.29, 0:56) Rin Tohsaka's Enhanced Skill consumed 4 Skill Points
   in her own turn with no buff added to Archer (his buff row unchanged); at his next turn's Skill 2 two CRIT DMG buffs land together, as
   in the MoC recording where this buff is known to land at Skill 2. Changed in the sim: only the wearer's own consumption counts.

## Global passives (local fork, 2026-12-10; DESIGN.md "Global passives"; checks GP1-GP5)

1. **GP1: are the passives on in MoC, PF and AS? Settled (2026-12-11): on in every game mode.** The user: "The point of a global
   passive is to be global. All of the passives are used and available in all game modes." Seen in MoC: the 2026-12-09 07.55.55
   recording (MoC 1036 Node 1, attempt 3) shows the "McAwolfee 999" insert. The rows' blacklists stay in the data, never applied.
2. **GP2: when does an un-healed Mooncocoon down its holder?** The text: "after the action and before the start of the next turn";
   the data (DeathTime: MDF_LifeTime + 1 at each ModifierPhase1End, ForceKill at 2): at the holder's 2nd own turn start, so it plays
   one turn. Built: the data. Check: an ally in Mooncocoon (no heal, no Shield) takes its next turn or is downed first.
3. **GP3: does Firewall free the allies already Crowd Controlled? Seen (2026-12-11): yes, and the delay stays.** MoC 1036 Node 1,
   recording 2026-12-09 07.55.55, attempt 3: Imprisonment on Mem at 1:21, SW LV.999's insert queued; at ~1:23.5 "McAwolfee 999",
   "Firewall" on all four characters, "Debuff dispelled" and "Recovered from Imprisonment" on Mem, who stays behind the cycle marker.
   A Crowd Control on a memosprite triggers it. The user said the same. Built: always frees (flag 501), no switch.
4. **GP4: how long does Firewall last, and does a memosprite hold it?** "1 turn": built as each holder's own next turn, ending at its end
   (ImmuneCTRL LifeTime 1, default LifeStepMoment); memosprites get it (AllLightTeam). The recording shows "Firewall" labels on the four
   characters (two stacked at the Trailblazer / Mem position): Mem's own not settled. Check: an enemy Crowd Control on an ally after its
   own turn ended but in the same wave (lands) vs before; a Firewall icon on Mem.
5. **GP5: Mooncocoon's HP.** Built: 1 HP absolute (the insert's `SetHP FixedValue 1`; ParamList 0.1 is read and unused). Check: the HP
   bar of a cocooned ally.

## Castorice (1407) re-review fixes (local fork, 2026-12-10; framework review-castorice-1407-2026-12.md; checks IG-1 to IG-5)

The data settled rows 2-6, 8, 10, 11 and 15 of the review; the code follows the data (`src/kits/castorice.ts` header). These checks
confirm it in game, or settle what the data leaves open.

1. **IG-1, Wings Sweep's heal and Newbud.** Let Netherwing finish (Wings Sweep) with every ally at full HP and no other HP change before
   the next action; right after the heal numbers read Castorice's Newbud bar. Sim (data): 0%. Before the fix: about 12-15%.
2. **IG-2, Newbud without the Technique.** Enter a fight without Castorice's Technique; read the Newbud bar before anyone acts. Sim
   (data): 30%.
3. **IG-3, a wave cleared during the Breath loop.** In a multi-wave MoC stage, a Netherwing turn (not its third) whose first Breath kills
   the last enemy of a wave: does the turn end at once, does Netherwing keep its HP and stay into the next wave, and does it act sooner
   (SPD +100%, its next turn about 30 AV after the wave change)? Also, on its third turn: does the Breath loop go on after the wave dies,
   and does the next wave come in before the loop ends?
4. **IG-4, hold mode only.** On Netherwing's first turn, after one Breath, is Claw Splits the Veil selectable, and does using it end the
   turn? Sim: a held turn just stops after its last Breath above 25% (no Claw then).
5. **IG-5, Wings Sweep's heal size.** Is Castorice's Outgoing Healing Boost applied to the heal (Netherwing casts it)? Sim: yes,
   (6% of her Max HP + 800) x (1 + her Outgoing Healing Boost).

## Second account's light cones and sets (local fork, 2026-12-10)

Each is the reading the module builds (its header has the config it follows). None has been seen in the game yet.

1. **Before the Tutorial Mission Starts, timing (BT-1).** Built: the Energy is checked after the whole action, so a DEF Bug Silver
   Wolf's talent implants with this attack already counts. Check: before her first Ultimate, on an enemy with no DEF reduction, a Basic
   ATK that implants the DEF Bug: does her Energy rise by 4 (S1) more than the Basic's own 20 (counts) or not?
2. **Before the Tutorial Mission Starts, per ability (BT-2).** Built: one grant per ability. The config fires per attack; it matters only
   for a wearer whose ability has several attacks (not Silver Wolf).
3. **Though Worlds Apart, summons (TWA-1).** Built as Fribbels: the extra 12% goes to an attacker with a summon or memosprite, and
   (Fribbels) to the holder of Dan Heng • Permansor Terrae's Bondmate. The game checks when Redoubt is applied. Check: Redoubt's DMG
   on the Bondmate's holder with no memosprite: 24% or 36% (S1)?
4. **Though Worlds Apart, memosprites (TWA-2).** Built: memosprites are not healed. Check: does a memosprite's HP rise at the Ultimate?
5. **Though Worlds Apart, Outgoing Healing (TWA-3).** Built: the heal is 10% ATK x (1 + the wearer's Outgoing Healing Boost) (S1).
   Check: one heal number with the wearer's ATK and Outgoing Healing Boost known.
6. **Cruising in the Stellar Sea, kill buff (CS-1).** Built: "2 turns" does not count the turn of the kill. Check: Archer kills with a
   Skill; is the ATK buff still on at the start of his second turn after that one?
7. **For Tomorrow's Journey, Robin (FTJ-1).** Built: the +18% lasts until the end of her next turn, so her Concerto's Additional DMG
   has it the whole Concerto. Check: the buff is on her during her Concerto.
8. **Victory In a Blink with Hyacine (VB-1).** Built: never triggers (Little Ica's only ability hits enemies). Check: no "DMG dealt +8%"
   buff on allies at any point with Hyacine wearing it.
9. **Hunter of Glacial Forest, the Ultimate itself (HG-1).** Built: the Ultimate's own damage has the +25% CRIT DMG (the config applies it
   before the skill; the text says after). Check: a non-crit and a crit hit of the same Ultimate give the crit ratio with or without +25%.

## Silver Wolf's Weakness implant (local fork, 2026-12-10; `src/kits/silverWolf.ts` "WEAKNESS IMPLANT"; checks SW-I1 to SW-I5)

The implant's Type comes from the engine task `AddWeakByTeamAttackType` (Avatar_Advanced_Silwolf_00_Ability.json), whose rule is engine
code; the kit reads its fields and the text. Each check: what to set up, what to look at, and the reading implemented.

1. **The preferred Type already a Weakness (SW-I1).** Lineup: a character whose Type the enemy is weak to in slot 1, Silver Wolf and a
   teammate of a Type the enemy lacks. Use her Skill on that enemy and read its status list: an "Additional <Type> Weakness" of the
   teammate's (or Silver Wolf's) Type, or none. Implemented: another lacking team Type ("prioritizing").
2. **Several lacking non-preferred Types (SW-I2).** As 1 with two teammates of two lacking Types; repeat over a few battles. Implemented:
   each alike (the original version's random pick); always the same one would mean lineup order.
3. **"The first character in the team lineup" (SW-I3).** Implemented: the leftmost slot (`LightTeamLeftWithoutServant`), the
   scenario's first member, read at wave 1. Look: move Silver Wolf from slot 1 to slot 2 and see the implanted Type change.
4. **A second Skill on the same enemy (SW-I4).** Implemented: it replaces the first before choosing, so the same preferred Type again,
   3 turns from then. Look: the status's turns left after the second Skill (3).
5. **The transfer (SW-I5).** Defeat the carrier while two enemies without her implant stand (one elite, one minion; then two elites).
   Implemented: the elite (bosses count as elite), ties by standing order (left first), a fresh 3 turns, the carried Type preferred.

## Gallagher (1301) and What Is Real? (local fork, 2026-12-10; branch kit-gallagher; checks GA-C1 to GA-C5, GA-T, WIR-1, WIR-2)

Kit `src/kits/gallagher.ts` (game text + `Avatar_Gallagher_00_Ability.json`), light cone `src/equipment/whatIsReal.ts` (`Ability21035`).
Settled by the data, not listed here: the Ultimate puts Besotted on before its damage (so its own hits heal him); Besotted leaves every
enemy when he is downed (`RemoveWhenCasterDead`); Nectar Blitz's enhancement does not stack and is removed after Nectar Blitz only; the
Technique is first-wave only and its hit has no Toughness; What Is Real?'s heal follows any Basic ATK (Nectar Blitz included).

1. **Besotted's turns (GA-C1).** 2 turns (3 at E4), counted on each enemy's own turns at their ends; the turn of the application not
   counted. Check: Ultimate, then count the enemy's turns until the Besotted icon goes.
2. **E1's energy (GA-C2).** Its 20 energy (`ModifySPNew AddValue`) is scaled by Energy Regeneration Rate. Check: with an ERR rope, his
   energy at the start of wave 1.
3. **Talent heals per enemy (GA-C3).** The Talent heals once per Besotted enemy an ability hits (`OnAfterBeingAttacked` per enemy), so
   an AoE on 3 Besotted enemies heals the attacker 3 times; a follow-up is its own ability use. Check: an AoE on 3 Besotted enemies;
   count the heal numbers on the attacker.
4. **Bottoms Up (GA-C4).** Nectar Blitz on a Besotted enemy heals every ally on the field once, Gallagher included (not twice for him).
5. **ATK reduction (GA-C5).** Nectar Blitz's ATK reduction lands on its target after the damage; on a target it defeats, nothing.
   Not modelled on the enemy's damage (design question GA-ATK).
6. **Skill target (GA-T, design question).** Without a policy `target` the Skill heals the ally on the field with the lowest HP share.
7. **What Is Real? and Outgoing Healing (WIR-1).** The heal (2% of Max HP + 800 at S1) is a `HealHP` with the wearer as healer, read as
   raised by his Outgoing Healing (Novel Concoction's Break Effect share included). Check: the heal number after a Basic ATK.
8. **What Is Real?'s Max HP (WIR-2).** Read on his in-combat Max HP at the heal.

## Aventurine (1304) and Knight of Purity Palace (local fork, 2026-12-10; framework job kit-aventurine; checks AV-1 to AV-9)

Decoded from `Avatar_Aventurine_00_Ability.json` (game data 957e082); the readings below are what the data does not settle
(`src/kits/aventurine.ts`). Each check names what to look at in a recording.

1. **Blind Bet per attack (AV-1).** Read: an ally holding Fortified Wager gives 1 point per enemy attack that targets it (2 on him),
   whatever the hits; none without Fortified Wager, also for him. Check: a multi-hit single-target attack on a shielded ally moves the
   counter by 1 (by 2 on him); an attack on an ally whose Wager broke earlier moves it by 0.
2. **Energy of the Follow-Up (AV-2).** Read: 1 per hit (7, 10 at E4), ERR-scaled. Check: his energy before and after a Follow-Up that no
   other effect touches.
3. **When the Follow-Up comes (AV-3).** Read: after the enemy's whole turn (both attacks of a two-attack turn first), and right after
   the ally action that filled Blind Bet; between waves it waits for the next action. Check: an enemy with two actions in one turn
   that takes the counter past 7 with its first.
4. **Fortified Wager's duration (AV-4).** Read: 3 of the holder's turns, ending at the end of the third; a new Wager restarts the whole
   stack's 3 turns. Check: the turn counter on an ally's Wager after a second Skill.
5. **Bingo!'s extra Shield and its size (AV-5).** Read: the ally with the lowest HP among those without any Shield, else the lowest
   Shield; 7.2% DEF + 96 per Shield (the text; Fribbels uses 7%). Check: the Shield numbers on each ally after a Follow-Up, his DEF
   known.
6. **The crowd-control resistance (AV-6).** Read: spent only on a debuff that would have landed; back at the start of his second turn
   after. Check: the Decaying Shadow's Imprisonment on him while he holds a Wager, twice within 2 of his turns.
7. **Hot Hand and the Technique's DEF (AV-7).** Read: Hot Hand's Shields at battle start do not include the Technique's DEF (data
   priorities -79 then -80). Check: an ally's first Shield with and without the Technique's 60%.
8. **Bingo!'s count (AV-8).** Read: a teammate's Follow-Up that hit an enemy while the teammate holds a Wager, at most 3 between two of
   his turn starts. Check: the counter after a teammate's Follow-Up.
9. **The Technique's roll (AV-9).** Default 24% (kit option `technique_def`); a player re-rolls to keep the highest. Check: which value
   the user's runs start with.
10. **Knight of Purity Palace 4-piece (KP-1).** Read: +20% on the wearer's own Shields only (Fribbels: BOOST on SHIELD output). Reaches
    Aventurine's Shields (his kit reads the kernel's Shield hit), not Dan Heng PT's (computed in his kit). Check: an ally's Wager with and
    without the 4-piece.

## Cerydra (1412) and The Forever Victual (local fork, 2026-12-10; checks CE-IG1 to CE-IG6, TFV-1)

Kit `src/kits/cerydra.ts` (game text `docs/kit-text/1412.txt` + her decoded ability config, `Avatar_Cerydra_00_Ability.json`, and the
common `MCommon_Windfury` for Coup de Main); light cone `src/equipment/theForeverVictual.ts` (`Equip35.json` `Ability22005`). Settled by
the data, not listed here: the holder's Charge at 6 upgrades Merit after the holder's action (an inserted ability, not an action), at
once inside her Skill; Vici's 5 energy is scaled by her Energy Regeneration Rate, E1's 2 energy is not; The Forever Victual's stacks have
no duration.

1. **Coup de Main's order and Skill Point (CE-IG1).** The sim uses the holder's Skill, then its copy at once (the data's
   `TurnInsertAction` on `OnAfterSkillUse`); the original pays the Skill Point and the copy is free. The text says the copy goes first.
   Check: with Peerage on Phainon and exactly 1 Skill Point, use his Skill: both Skills happen and the Skill Point count goes to 0; which
   of the two shows the Coreflame and damage numbers first.
2. **Soulscorch Edict (CE-IG2).** Khaslana's Soulscorch Edict (no damage) neither triggers Coup de Main nor ends Peerage, and gives
   1 Charge. Check: with Peerage on Phainon, use Soulscorch Edict: no second Edict, Cerydra's Charge goes up by 1, Peerage stays.
3. **The Additional DMG count before her first Ultimate (CE-IG3).** The sim allows 20 from the start of battle (the text); the data
   sets the count to 20 only in her Ultimate. Check: before her first Ultimate, does the holder's attack give her Additional DMG (a Wind
   number after the holder's hit)?
4. **Additional DMG while she has departed (CE-IG4).** During Khaslana's transformation Cerydra has departed; the sim still deals her
   Additional DMG after Khaslana's attacks. Check: one Bloodthorn Ferry with Merit on Phainon: a Wind Additional number after it.
5. **Merit from her Ultimate (CE-IG5).** With no holder, the sim gives Merit to the first other member after the Ultimate has resolved:
   no Sacerdos' Relived Ordeal stack and no Coreflame for Phainon. Also: who gets it when Cerydra is herself first in the team (the sim:
   the next member). Check: Ultimate with no holder and Phainon first: his Coreflame count before and after.
6. **Technique (CE-IG6).** The free Skill at battle start goes to the overworld leader; the sim uses the first other member in party
   order. Check: enter a battle with Phainon second and another leader: who holds Merit at the start.
7. **The Forever Victual through a wave change (TFV-1).** The stacks stay (no duration in the data). Check: in a battle with 2 waves,
   the wearer's 3 stacks on the buff list after the wave change.

## Acheron's review fixes (local fork, 2026-12-10; framework review-acheron-1308-2026-12; checks AC-IG1, AC-IG2, AC-IG5, AC-TC)

1. **Quadrivalent Ascendance pays out every stack (AC-IG1): built from the data.** `UltraSkillSpareCount_PointB1` `OnDestroy` adds its
   layer count as Slashed Dream after her Ultimate. Check: reach 3 stacks (9 Slashed Dream, then 3 more debuffing actions without the
   Ultimate), use the Ultimate and note the Slashed Dream counter right after it: 3 (the sim) or 1.
2. **The Affinitive Eidolon on the attack that places the knot (AC-IG2): open.** Right after her Ultimate (no knots, no Quadrivalent
   Ascendance), a teammate whose attack debuffs (Silver Wolf's Skill) attacks an enemy without knots. The sim places the talent's knot
   first, so that same attack triggers her follow-up. Check: does the follow-up come on that attack or only on the next one?
3. **A debuff at 9 Slashed Dream adds no knot (AC-IG5): built from the data.** Check (optional): at 9 Slashed Dream with N knots on the
   boss, one teammate debuff on the boss: its knots stay N (the sim) or become N + 1.
4. **Thunder Core on the Rainblade that grants it (AC-TC): conflict.** The sim follows Smitty's 2026-11-15 observation (DESIGN.md: the buff
   icon appears after the slash), the ability config adds the stack before the Rainblade's damage. Check: the first Rainblade's damage
   number on a knotted enemy against an unknotted Rainblade of the same Ultimate state (x1.3 if the data is right).
5. **Knots into the next wave: built from the data** (`Acheron_LimboTransfer` at `OnWaveMonster`). Optional check: count the knots on a
   wave-2 enemy when wave 1 ended with N knots on its last enemy.

## Third account's light cones and sets (local fork, 2026-12-11)

Each is the reading the module builds (its header has the config it follows). None has been seen in the game yet.

1. **Long May Rainbows Adorn the Sky, targets (RB-1).** Built: after Little Ica's attack every enemy it hit takes the Additional DMG, each
   for the full 250% (S1) of the HP consumed (the config's `AttackTargetList`; the text says "the attacked target"). Check: one Rainclouds
   on 3 enemies after a Hyacine Skill: one Additional DMG number or three?
2. **Long May Rainbows Adorn the Sky, memosprites' HP (RB-2).** Built: Little Ica (and any memosprite) also loses 1% (S1) of its current
   HP at Hyacine's Basic ATK / Skill / Ultimate, and it counts in the total. Check: Ica's HP before and after a Hyacine Basic ATK.
3. **Long May Rainbows Adorn the Sky, whose damage (RB-3).** Built: the Additional DMG is Little Ica's (her DMG buffs, Hyacine's Talent
   stacks on Ica included, and her CRIT). Check: with Ica at 3 Talent stacks, the Additional DMG number against the HP consumed (Claude does
   the arithmetic: about x3.4 the stack-free number).
4. **We Are Wildfire, memosprites (WW-1).** Built: the start-of-battle heal and DMG reduction go to the characters only. Matters only for a
   memosprite on the field at battle entry.
5. **We Are Wildfire, Outgoing Healing (WW-2).** Built: the heal is 30% (S1) of the missing HP, not raised by the wearer's Outgoing
   Healing Boost. Check: enter a battle with an ally at a known HP below max and the wearer's Outgoing Healing known.
6. **Memories of the Past, re-arm (MP-1).** Built: the once-per-turn Energy re-arms at the end of any unit's turn, so a wearer's attack in
   an enemy's turn can give it again. No current wearer attacks out of turn.
7. **Moment of Victory, which turn ends it (MV-1).** Built: the DEF from being attacked ends at the end of any turn of the wearer, extra
   turns included.
8. **Moment of Victory, "attacked" (MV-2).** Built: any enemy attack aimed at the wearer (Aventurine) counts, from its first hit.
9. **Penacony, Land of the Dreams, memosprites (PN-1).** Built as Fribbels: a teammate's memosprite of the wearer's Type also gets DMG +10%.

## Lynx (1110) (local fork, 2026-12-11; framework job kit-lynx; checks LX-1 to LX-5)

Kit `src/kits/lynx.ts` (game text, docs/kit-text/1110.txt, and her decoded ability config `Avatar_Lynx_00_Ability.json`). Settled by
the data, not listed here: the Skill's order (Survival Response, then E4, then the heal, then the continuous healing); the continuous
healing heals at the holder's turn start before its turn is counted, its Survival Response part only while the holder holds it then;
Survival Response's aggro goes only to a Destruction or Preservation target; the Technique is first-wave only.

1. **Advance Surveying's energy (LX-1).** Its 2 energy per enemy attack on a Survival Response holder (`ModifySPNew AddValue`) is scaled
   by her Energy Regeneration Rate in the sim. Check: with an ERR Rope, her energy before and after an enemy attack on the holder (2 or
   2.39).
2. **Max HP up, current HP kept (LX-2).** Survival Response raises the holder's Max HP and leaves its current HP where it was (the
   party's rule); the Skill's heal then has the room. Check: an ally's HP bar numbers before and after her Skill.
3. **Memosprites (LX-3).** The Ultimate's heal and continuous healing reach memosprites (`AllTeamMember`); the Skill refuses a memosprite
   as target in the sim. Check: her Ultimate with a memosprite out (its HP number).
4. **Turn counting (LX-4).** Survival Response's 2 turns and E4's 1 turn count at the end of the holder's turns, the application turn not
   counted (as Fu Xuan's Matrix). On herself (cast in her own turn) it covers her next 2 turns. Check: the buff icon's turn number on an
   ally across its turns.
5. **The snapshot (LX-5).** The Max HP Survival Response's % part reads is her Max HP minus her own converted HP (`MaxHP - HPConvert`):
   a recast on herself reads her Max HP with the old Survival Response's flat part but without its % part (6000 base: 7.5% x 6200 + 200 =
   665, not 650 or 698.75). Check: her Max HP after one cast and after a recast on herself.

## Jiaoqiu (1218) and Solitary Healing (24003) (local fork, 2026-12-11; checks JQ1-JQ8)

Kit `src/kits/jiaoqiu.ts`, light cone `src/equipment/solitaryHealing.ts` (game text + the decoded ability configs
`Avatar_Jiaoqiu_00_Ability.json`, `EquipmemtAbility.json` `Ability24003`). Settled by the data, not listed here: Ashen Roast is one debuff
with a stack count that stays when he is downed; its DoT comes at the enemy's turn start, before its count drops; the Talent's stack lands
before the hit, the Skill's own stack after it; the Ultimate raises enemies with no stack too; the Zone's halo on each enemy is a debuff;
Seared Scent's count is the highest stack count reached since the last Ultimate.

1. **Snapshot (JQ1).** NouSR prices each DoT tick with his stats when it ticks; the config's `UseSnapshotEntity: true` (his callbacks
   address him as `SnapshotEntityActualOwner`) leans to his stats when Ashen Roast was (re)applied (framework review JQ #6). Check: put
   Ashen Roast on while a teammate's ATK buff is up; the buff ends before the enemy's turn. Does the tick match the buffed ATK (snapshot)
   or the plain ATK (live)?
2. **Refresh (JQ2).** A new stack refreshes Ashen Roast to 2 turns. Check: the turn counter on the enemy's Ashen Roast after a second
   Basic ATK.
3. **Zone chance (JQ3).** The Zone's 60% base chance is read as always landing (debuffs always land). Check: with EHR around 100%, count
   how often an enemy acting in the Zone gains a stack.
4. **Pyre Cleanse energy (JQ4). Closed from data (2026-12-11):** `ModifySPNew AddValue` (the fixed form is `FixedAddValue`): scaled by
   Energy Regeneration Rate.
5. **Halo after a dispel (JQ5).** The Zone's halo comes back on an enemy whose debuffs were dispelled while the Zone exists.
6. **Technique toughness (JQ6).** The Technique's 100% ATK hit removes no toughness.
7. **E6 transfer (JQ7, E6 only).** A tie for the fewest stacks goes to the first enemy in standing order.
8. **Solitary Healing energy (JQ8). Closed from data (2026-12-11):** `ModifySPNew AddValue`: its 4 energy (S1) on a kill is scaled by
   Energy Regeneration Rate.

## Evernight (1413) (local fork, 2026-12-11; checks EV-1 to EV-10)

Kit `src/kits/evernight.ts` (game text `docs/kit-text/1413.txt` + the decoded ability configs `Avatar_Evernight_00_Ability.json` /
`Servant_EvernightServant_00_Ability.json`, parameters through `Avatar_Evernight_00_Config.json`). Settled by the data, not listed here:
Memoria is kept on Evernight while Evey is away; the Talent counts every HP decrease that is not a heal, once per target per received
attack (`MAvatar_Evernight_00_HPChange`); A2's cost is the acting unit's own HP (her aura, Evey's `PointB1_Servant`); "acts at once" is an
advance to the front (`SetActionDelay 0`), again after each Dream; A6 counts Remembrance characters alive when the Skill buff is applied.

1. **Skill Point cost (EV-1).** The Skill costs none (AvatarSkillConfig 141302 has no `BPNeed`). Check: Skill Points before and after her
   Skill.
2. **Memoria per action (EV-2).** Basic ATK +3, Skill +7 (+19 in Darkest Riddle), Ultimate +3, Evey's memosprite skill +4 (self-inflicted
   HP costs count for the Talent). Check: the Memoria counter across one of each, with no enemy turn between.
3. **After a Dream (EV-3).** She holds 2 Memoria (Evey's 100% HP loss triggers the Talent after the reset), and her SPD buff is +10% +1%
   per Memoria consumed, the count including A2's and A4's gains just before the Dream. Check: Memoria and her SPD right after a Dream.
4. **Evey's energy (EV-4).** Each memosprite skill gives Evernight +20 energy (x her ERR) and the Dream +10, besides A4's +5. Check: her
   energy across one Evey turn.
5. **Ultimate order (EV-5).** Darkest Riddle (DMG +60%, vulnerability +30%) already applies to the Ultimate's own hit (config: the
   `UltraMode` modifier before the hit). Check: the Ultimate's numbers against a Fribbels price with and without `enhancedState`.
6. **Evey's aggro (EV-6).** 125 x (1 + 3): Evey draws about 5 times a Remembrance character's single-target attacks. Check: who enemies hit.
7. **Buff durations (EV-7).** The Talent's and A2's CRIT DMG buffs last 2 of the holder's turns, counted at its turn end.
8. **The Dream's second +10 energy (EV-8).** `MServant_EvernightServant_00_TriggerDeathrattle` adds 10 energy if a deathrattle triggers
   during the Dream's hits: read as an enemy defeated by the Dream; NOT MODELLED. Check: her energy after a Dream that defeats an enemy.
9. **A6's count (EV-9).** Counted when the Skill (or the Technique) applies its buff, not live. Check: a teammate's memosprite CRIT DMG
   when a Remembrance ally falls while the buff lasts.
10. **A4 on her own Ultimate (EV-10).** The +5 comes after the 240 are paid: 10 x (1 + ERR) energy right after the Ultimate, not
    5 x (1 + ERR). Check: her energy right after the Ultimate.

## Pela (1106) and Resolution Shines As Pearls of Sweat (local fork, 2026-12-11, branch kit-pela; `src/kits/pela.ts`; checks PE-C1 to PE-C6)

1. **Energy Regeneration Rate on her extra energy (PE-C1).** The Talent's 10 energy and E1's 5 (`ModifySPNew`, no fixed-energy flag) are
   read as scaled by Energy Regeneration Rate, as Silver Wolf's and Gallagher's. Check: with an ERR Rope, an attack on a debuffed enemy
   gives 10 x (1 + ERR) on top of the action's own energy.
2. **Bash against the light cone's own Ensnare (PE-C2).** With Resolution Shines As Pearls of Sweat, a Basic ATK on an enemy with no debuff
   yet: the light cone adds Ensnare `OnBeforeHit`, Bash checks `OnBeforeHitAll`. Read as Bash NOT seeing that hit's own Ensnare (+20% only
   from the next hit). Check: her first Basic ATK on a clean enemy vs the second one (Ensnare still on): about +20% DMG bonus on the
   second if this reading holds, the same if Bash already counts the first hit's Ensnare.
3. **E6 per enemy (PE-C3).** E6's 40% Ice Additional DMG is read as once per attacked enemy holding a debuff, per ability (an Ultimate on 5
   Exposed enemies: 5 hits). Check: count the Additional DMG numbers after an E6 Ultimate on 3 enemies.
4. **The Technique and Acheron (PE-C4).** Pela's Technique gives Acheron 1 stack once per Technique entry: its DEF -20% at battle entry is
   inflicted during the Technique's `OnEnterBattle` (`Battle.techniqueEntry`, AC-DT2), so Acheron starts at 6 Slashed Dream (5 from Red Oni).
   Check: Acheron's stacks at the start of the fight with and without Pela's Technique (6 / 5).
5. **E1 and forced removals (PE-C5).** E1's +5 energy is read as for every enemy an ally defeats (a memosprite's kill included), not an
   enemy removed by a wave sweep or a phase change. Check: Pela's energy when a boss phase change removes its adds.
6. **Not modelled: the Skill's dispel (design question PE-D1).** The engine holds no enemy buff it knows to be dispellable, so the Skill
   removes nothing, Wipe Out (B3) and E2 never fire, and the first Skill on a stage run warns `stage-not-modelled`.
7. **The light cone on the Technique's hit (PE-C6; review-fixes 2026-12-11, framework review PE #15).** Whether the light cone's
   `OnBeforeHit` fires for her Technique's Maze hit at battle entry is not in the data (it depends on whether the light cone's modifier is
   on her before the stage ability's hit). Built: it fires (the hit Ensnares its enemy, priced with `targetEnsnared` on). Check: Pela
   wearing Resolution Shines As Pearls of Sweat in front, Technique used, enter battle: does the hit enemy show Ensnare before anyone acts?

## Saber (1014) and A Thankless Coronation (local fork, 2026-12-11; checks SB-1 to SB-5, SB-E6; `src/kits/saber.ts`)

1. **SB-1: her own action energy comes after the hits.** Built: Basic ATK +20, Skill +30 and Enhanced Basic ATK +30 are added after
   the action's hits (the Skill's charged test adds the Skill's 30 itself, so it is not in her energy at the Skill's start). It matters
   only for a Mana Burst check inside the action. Check: with Mana Burst held and the test just short, does her Skill Point +1 come in
   the middle of a Skill (before its hits) or only after it?
2. **SB-2: the Ultimate's 360 are paid before "when using Ultimate" effects.** Built: the cost first, then A Thankless Coronation's 36
   fixed energy and the Ultimate's own +5, so she ends the Ultimate at 41 (plus any stored overflow). If the cone's 36 came before the
   cost, they would hit the full bar: with Blessing of the Lake they are stored and come back after the Ultimate, so the result is
   the same 41 unless the store is within 36 of its cap (120) or the trace is locked (then 5). Check: her energy right after an
   Ultimate with A Thankless Coronation and the store near 120 (or read the store): 36 + 5 + store (41 at no ERR, 42 at 20%: the 5 is
   scaled) or 5 + 120.
3. **SB-3: the Talent counts her own Ultimate.** Built ("any ally target uses Ultimate"; config `OnListenBeforeSkillUse` with every
   allied unit): her own Ultimate gives +3 Core Resonance and her DMG +60% before its hits. Check: the Core Resonance count before and
   after her own Ultimate (+3, and +3 more for each teammate's Ultimate).
4. **SB-4: 2-turn effects given in her own turn (Crown of the Star's CRIT DMG +50% from her Skill) count from her next turn.** The
   engine's rule. Check: after a Skill, the buff's turn count on her next two turns.
5. **SB-5: Mana Burst's "takes action immediately" as a 100% advance.** With other units also at 0 she goes after units already at 0
   (the engine's tie rule). Check: a Mana Burst that fires during an enemy's turn when an ally is also due.
6. **SB-E6: E6's "can trigger 1 time after every 3 Ultimate uses".** The config counts down a value set to 3 with an `Add` of no stated
   value; read as -1, so her 1st, 4th, 7th ... Ultimates give 300 energy. Check at E6 only (the account is E0): energy after her 1st and
   2nd Ultimate.

6. **AA-GP: Aha's base SPD when Aeon Aha is owned but not in the team.** The data: battle event 70002's `BaseSpeedOverride` reads
   1511's BaseSpeed. Built: her member's base SPD when fielded (94 + the light cone's: 106 with Upon the First Echo of "Aha" S1); when
   she is owned and not in the team, 94 + the base SPD of the light cone she wears in the account export (106 with 23065 S1; 94 with
   none or a light cone without base SPD). Check: Aha's SPD on the action bar with her owned and not fielded, light cone 23065 S1 on
   her: 106 + shares (built) or 94 + shares (her bare base SPD).

## Aeon ★ Aha (1511), Upon the First Echo of "Aha" (23065), God's Moment of Joy (329) (local fork, kit-aha 2026-12-11)

1. **AA-CB.** Her Basic ATK, Follow-up and Ultimate take her own Certified Banger as their Punchline (Fribbels' reading). Check: her
   Basic ATK's damage with Certified Banger 20 vs 40 (the same Punchline pool).
2. **AA-A2.** The A2 hit (20% Elation DMG on the Emanator's stats, in her Skill's Follow-up) takes the Emanator's Certified Banger as
   its Punchline. Built: the Emanator's. Check: the A2 number with the Emanator at 20 vs 0 Certified Banger.
3. **AA-DEBT.** Elation Debt (25% of HP lost, capped at 10% of Max HP, kept through phase transitions): built as a multi-phase enemy's
   next phase starting at 90% of its Max HP while she is on the field, and no effect within a phase (a Voracity-Corroded enemy's
   revival, `enemyRevived`: not modelled). Check: a boss's HP bar right after its phase change with her in the team.
4. **AA-BLISS.** Under Faces of Elation, "Bliss recovers 10% of its consumed amount when Aha Instant ends": built as 10% of every
   Punchline consumed (or lost) during the Instant, the natural turn's consumption at its end included. Check: the Punchline count
   right after an Instant with Faces of Elation up.
5. **AA-TAL.** The Talent's CRIT DMG +40% for 3 turns: built as each ally's own 3 turns (ends at each ally's turn end); it re-arms at
   the end of any Aha turn, extra turns included. Check: the buff's turn counter on two allies; a second trigger after a Technique extra
   turn.
6. **AA-WISH.** Wishpower starts each battle at 0 at E0 (no initial value in the data). Check: the Wishpower count at battle start.
7. **LC-AHA-1.** Upon the First Echo of "Aha": "can trigger at most once after a gap of every 1 turn(s)": built as the wearer's next turn
   end, so a Skill on another ally every turn gains Punchline every other turn. Check: the Punchline count after 3 Skills in a row.
8. **GMJ-1.** God's Moment of Joy's advance compares the wearer's Elation at battle entry with the battle-start buffs on (Aeon Aha's A6
   Elation +120% at 125 SPD included). Check: an Aeon Aha at 125 SPD or more whose Elation is below 40% before A6's +120%: advanced at battle start or not.

## The scan's ability levels are base levels (local fork, 2026-12-11; reading SCAN-BASE, src/levels/resolve.ts)

1. **Base or total (SCAN-BASE).** Built: the account scan's `skills` and `memosprite` levels are base levels, and NouSR adds the bonus
   the eidolon gives (E3 / E5: +1 or +2) to get the in-game level. Why: in the user's 2026-12-10 export no character is above its trace
   tree's maximum, and E6 characters show Skill 1 (a total of 1 is impossible at E6). Check: one E3+ character whose Skill is not at
   its maximum: the trace screen's Skill level (with the bonus) against the export's `skills.skill`. Base: they differ by the bonus.

## Acheron's Talent outside an ally action (local fork, 2026-12-11; checks AC-DT1 to AC-DT4)

Kit `src/kits/acheron.ts` header, DESIGN.md "Debuffs inflicted and ability uses". Settled by the data, not listed here: the Talent's window
is any unit's skill use or inserted ability (enemies' too), once per use; debuffs outside every window count only during a Technique's
battle entry; Seared Scent's stacks on a new wave's enemies and E4's vulnerability at battle start give nothing.

1. **Jiaoqiu's Zone on an enemy's turn (AC-DT1).** The Zone adds Ashen Roast at the enemy's own `OnBeforeSkillUse`; Acheron's window opens
   at `CallBackBefore_OnListenBeforeSkillUse`, read as before the whole skill-use event, so the stack counts (the sim). Check: Acheron +
   Jiaoqiu, Jiaoqiu's Ultimate up, Acheron below 9; watch her Slashed Dream counter while each enemy acts: +1 per enemy that gets a stack
   (the sim) or no change.
2. **Technique entries (AC-DT2).** A Technique's debuff at battle entry counts once per Technique (`OnEnterBattleFlag`). Check A: Acheron +
   Pela (or Jiaoqiu or Welt), enter with that Technique only: Slashed Dream 6 at the first turn (the sim; 5 from Red Oni) or 5. Check B:
   two debuffing Techniques (Pela and Jiaoqiu): 7 (the sim, each its own entry) or 6. Check C: Acheron on Along the Passing Shore entering
   with her own Technique: 6 (the sim: the Mirage Fizzle on her Technique hit) or 5. Check D (stages with waves): does the Technique's
   effect at a later wave count again (the sim: yes, wherever the Technique acts on that wave)?
3. **Trend of the Universal Market (AC-DT3).** Its Burn on an enemy that attacks the wearer is inflicted during that enemy's action, so it
   counts (the sim). Check: Fu Xuan on Trend, an enemy hits her and gets Burned: Acheron +1 (the sim) or nothing.
4. **Where the enemy-turn knot goes (AC-DT4, data reading).** The knot goes to the acting enemy (`AcheronPassiveSkillTarget`), not to the
   enemy with the most knots. Check: with knots on one enemy only, another enemy acts in Jiaoqiu's Zone: the knot appears on the acting
   enemy (the sim) or on the knotted one.

## Ally Crowd Control: RES, immunity, debuff blocks, dispels (local fork, 2026-12-11; framework job review-fixes; checks CC-1, CC-2)

DESIGN.md "Ally Crowd Control". Only the Monte Carlo's Imprisonment draw (`--random-draw ally-cc`) lands enemy Crowd Control on allies.
Settled by the data, not listed here: Lynx's B2 +35% and Luocha's B3 +70% are `StackStatusResistance STAT_CTRL` (Crowd Control RES);
Evey is always immune, Evernight at 16+ Memoria (that also dispels her) and in Darkest Riddle; Lynx's Ultimate, Luocha's B1 and
Gallagher's E2 dispel 1 debuff (`DispelStatus` LastAdded) before their heals.

1. **The Crowd Control RES formula (CC-1).** Read: a Crowd Control debuff lands at base x (1 + Effect Hit Rate) x (1 - Effect RES) x (1 -
   Crowd Control RES), the sources added (the game text names only Effect Hit Rate and Effect RES; the data keeps the two as separate
   properties). Check: on MoC 1036 Node 1 (the Decaying Shadow, 20% base, 36% EHR) field Luocha with B3 and count his Imprisonments over
   many hits against an ally without one: about 0.3x the other's rate at equal Effect RES (the sim) or the same.
2. **A debuff block and a missed roll (CC-2).** Lynx's E2 (`ImmuneDebuff`, removed `OnImmuneDebuff`) is read as spent only by a debuff whose
   roll landed, as Aventurine's AV-6. Check: Lynx E2's Skill on an ally, let the Decaying Shadow hit that ally until a "Resist" text
   shows: does the E2 block's icon stay through hits that showed nothing (the sim) or go with the first hit?

## Departed allies (local fork, 2026-12-11, review-fixes E1; DESIGN.md "Departed allies take no action")

1. **An insert triggered while departed (DEP-1).** During Phainon's transformation the teammates are departed (`MuteEntityAction`). Read
   as: an automatic or triggered ability of a departed teammate is dropped, not held until the transformation ends. Check: Phainon with
   Luocha, an ally (Khaslana) falls to 50% HP during the transformation: does Luocha's automatic Skill fire right after Khaslana's final
   hit (queued) or only at the next HP loss after it (dropped, the sim)? Or Tribbie: does Khaslana's Ultimate-kind attack give her
   Follow-Up when the transformation ends?

## As Navigator Isee Sees It's stacks (local fork, 2026-12-12; `src/equipment/asNavigatorIseeSeesIt.ts`; check NAV1)

Decoded from the config (Equip43 `MRelic_131_Main` / `MRelic_131_Sub`), not open: 1 stack on entering the battle (wave 1 only,
`ByCompareWaveCount` Equal 1), +1 before each Skill (`OnBeforeSkillUse`: the Skill is priced with its own stack), cap 3, -1 at the start
of the wearer's turn (`OnPhase1`) and -1 after its Ultimate (`OnAfterSkillUse` Ultra: the Ultimate is priced with the stack it removes).
Each stack is +18% DMG on hits of AttackType Ultra / BPSkill.

1. **Open (NAV1): an Ultimate used at the start of the wearer's own turn comes after that turn's removal.** The engine opens the
   Ultimate window after `turnStart`, so Archer's Ultimate pressed when his turn comes up is priced with one stack fewer than it had at the
   end of his last action. Check: Archer at 3 stacks at the end of a chain (the buff icon's count), his next turn comes up, press his
   Ultimate before any Skill: the icon should read 2 before the Ultimate's hit and 1 after it.

## Gilgamesh (1509), his Joint ATK with Saber, On the Fall of an Aeon (24000), I Am As You Behold (23062) (local fork, 2026-12-13, branch kit-gilgamesh; `src/kits/gilgamesh.ts`; checks GG-A, GG-T, GG-R, GG-U, GG-E, GG-H, GG-B1, LC24-1)

Decoded from his ability config (`Avatar_Gilgamesh_00_Ability.json`; Saber's own config has no Gilgamesh logic). What the text and
config leave open:

1. **GG-A: which teammate actions give Interest.** The text: "When another ally target takes action"; the config listens
   `OnListenBeforeAction` of an allied unit other than him. Built: a Basic ATK or Skill of another ally (a character or a memosprite);
   an Ultimate, a follow-up (the Joint ATK's Saber half is his action) or an Elation Skill gives none, nor does a summon's action. Check:
   the Interest counter on his bar before and after a teammate's Ultimate with Epic's Opening locked or accounted for (+2 from it, +1
   more if an Ultimate counts), and after a follow-up such as Saber's Joint ATK half.
2. **GG-T: his Technique's hit counts for the attack tally.** Built: yes (the tally's `OnListenBeforeAttack` has no attack-type filter,
   as Archer's Talent reacts to Technique hits in the MoC 1036 creator clears). Check: enter a fight with his Technique and Saber in the
   team: her attack-tally counter reads 1 before anyone acts (built) or 0.
3. **GG-R: the tally after the Joint ATK.** The two halves run in parallel in the config and the reset is in his half; built: 0 after
   both (neither half adds). Check: Saber's tally counter right after a Joint ATK: 0 (built) or 1.
4. **GG-U: his Ultimate before Interest Piqued.** Built: usable whenever the bar is full (the "Lazy" state only takes the AI's own
   Ultimate away and disables his Skill). Check: the Ultimate button is usable with a full bar before Interest reaches 10.
5. **GG-E: Saber's x2 Ultimate.** Built: her whole next Ultimate (the AoE and the 10 bounces) is doubled, not the Break DMG or
   Additional DMG it sets off; a second Joint ATK before it does not make x4. Check: her Ultimate's damage numbers with and without the
   factor against the same enemy (x2 on each hit), and after two Joint ATKs (still x2).
6. **GG-H: a Joint ATK due while no enemy stands.** When the attack that brings the tally to 8 defeats the last enemy of a wave, the
   config's `InsertCheckSelf` waits for the next wave (`OnWaveMonster`). Built: it comes when the field settles with enemies standing,
   before the next turn. Check: in a multi-wave stage, the tally at 8 at a wave's last kill: does the Joint ATK open the next wave?
7. **GG-B1: Epic's Opening's energy "30% of the Energy consumed this time".** Built: 30% of the teammate's Max Energy (every Ultimate
   costs its whole bar), nothing for a special-energy character (the config skips `MaxSpecialSP` > 0). Check: his energy after
   Saber's Ultimate: +108 fixed.
8. **LC24-1: On the Fall of an Aeon's stack is in the attack that adds it.** Built from `ModifyDamageData` before the layer is added:
   the k-th attack has min(k, 4) stacks; one action is one attack. Check: his first Basic ATK's damage in a fight, with no other
   buffs, against the sim's number with 1 stack (built) and with 0.

## Cosmic Life Sciences Institute (planar set 328) (local fork, 2026-12-13, branch set-328; `src/equipment/cosmicLifeSciencesInstitute.ts`; check CLSI-1)

The set's DMG% sits on the wearer (`MRelic_328_Sub`, `AllDamageTypeAddedRatio`); the config does not say whether a memosprite's damage
inherits it.

1. **CLSI-1: a memosprite's damage with the set.** Built: the memosprite gets none (the kernel prices the set on the wearer's own
   hits). Matters only for a memosprite character with Max Energy above 200 (Evernight 8%, Aglaea 30%). Check: Evernight (or Aglaea)
   with 2-pc Cosmic Life Sciences Institute against another planar set with no damage effect: does Evey's (Garmentmaker's) damage rise
   by the set's DMG%?

## War Armor (local fork, 2026-12-13; `src/battle/enemyMechanics.ts`, `tools/gamedata/stages/war-armor.mjs`; checks WA-*)

Decoded from the configs (`MMonster_Heaven_StoneShieldController` / `MMonster_Heaven_StoneShield`, Monster_W4_Claymore_00_Ability.json;
the Furiae Philosopher's values [3, 0.3, 0.1, 0.1, 0.06, 0.3] from its PassiveSkillInitiate): 3 layers, DMG taken -10% while any is
left, one layer lost after each attack that hits it, the last gives the attacker 6% of Max Energy (ERR-scaled), a 30% delay and 30%
of its Max HP as Imaginary DMG to itself; with no layer, 10% of its Max HP per attack; full again at the end of a turn it acted in.
Readings to check (PF 2028 Node 2 recording 2026-12-12 shows four "destroyed the War Armor" banners in wave 1):

1. **WA-T1: does Concordant Truce take a layer?** The sim: no (it is the mode's DMG, not an ally attack). Check: the layer count
   under the Philosopher's HP bar before and after a Truce that hits it.
2. **WA-T2: is Concordant Truce reduced by the 10%?** The sim: no (no enemy mechanic applies to it, as with super armor). Check: a Truce
   hit on a Philosopher with layers vs one without, on the same Aha Instant.
3. **WA-H: "hit" = an attack that dealt it DMG; Additional DMG and DoT do not count.** The sim counts a game attack once if any of its
   kernel-priced hits landed on it (chance >= 0.5 in the expected-value engine). Check: Tribbie's Additional DMG alone on a 1-layer
   Philosopher (no banner = right).
4. **WA-K: its own hit has no killer.** The sim gives no kill Energy when the 30% self-hit defeats it (the config's
   `CanTriggerLastKill` reads as the game's last-kill flag, not an ally kill). Check: a Philosopher defeated by the destroy hit, the
   destroyer's Energy.
5. **WA-R: the refill only after a turn it acted in, not Weakness Broken / Frozen / blocked.** Check: the layer count after its turn.
6. **WA-D: an attack that takes the last layer AND kills the holder still gives the attacker the Energy.** Data: the controller is
   `KeepOnDeathrattle`, and in its `OnAfterBeingAttacked` Layer-1 branch `ModifySPNew` (the Energy) comes before and outside the
   `ByTargetAliveState` check; that check only picks how the "Energy Regenerated" text is shown (both branches show it). Built so
   (with no delay or self-hit on a holder at 0 HP); a kill with 2+ layers left gives no War Armor Energy. Supported by the PF 2028
   Node 2 clip: an "Energy Regenerated" popup at 0:42 during The Herta's Enhanced Skill, which killed 5 (Points +2,000), and her
   ring full at ~1:07.7 (the sim, with WA-D, fills it at Tribbie's Basic at 109.0; without it, at 144.8). Check: the destroyer's
   Energy ring before and after an attack that kills a 1-layer Philosopher (+6% of its Max Energy, plus the kill Energy).

## PF 2028 Node 2 passives (local fork, 2026-12-13; framework recording PF 2028 Node 2, ledger 164)

1. **LF1, Furiae Philosopher "Living Eternal Flame": the killer's 2 turns.** Decoded (`killer-buff`: Monster_W4_Scholar_00_PassiveSkill02
   adds MModifier_Monster_W4_Scholar_00_BookKillerListener; OnBeforeDying, killer on TeamLight: AddModifier BookKiller, SPD
   (SpeedAddedRatio) +30% and DMG dealt (AllDamageTypeAddedRatio) +30%, LifeTime 2, Stacking Replace). Built as counted at the
   killer's turn ends, the turn it was applied in NOT counted (the same rule as the Furbo Journalist's killer buff). Check: the buff
   icon's turn count on a character that kills a Philosopher on its own turn, and on one that kills it with an Ultimate between turns.
2. **LF2, who counts as the killer.** Built as the character whose hit took it to 0 HP; a memosprite's kill gives the buff to its
   owner (the data's ParamEntity would be the memosprite itself); a Philosopher killed by its own War Armor hit (no ally killer) or
   by Pure Fiction's Concordant Truce gives nothing. Check: a Truce kill of a Philosopher, and the action bar after it.
3. **LF3, another kill.** Built as Replace: a second Philosopher's kill renews the 2 turns, SPD and DMG not stacked. Check: the SPD
   shown after two kills by the same character.

## PF 2028 Node 3 passives (local fork, 2026-12-13; framework recording PF 2028 Node 3 Elation 2026-12-13)

1. **FM1, Illwish Lotus "Fatal Mockery": +5 Punchline per Lotus defeated by damage.** Decoded (`death-punchline`, one tier:
   Monster_W5_RipperPart_00_Deathrattle_Phase01, Punchline PassiveSkill01[0] = 5); the Battle Over tip confirms Punchline, not the
   amount. Check: the Punchline counter right before and after a Lotus dies to a hit that kills nothing else (+5 plus Concordant
   Truce's +1 per kill when it applies).
2. **LE1, Illwish Archlotus "Laughter's End": what counts as a defeat.** Decoded (`kill-count-vulnerability`: count PassiveSkill01[0]
   = 6, OnListenCharacterDie on its own team); built as every enemy that leaves at 0 HP or is sent away, Lotuses and the Archlotus'
   other summons alike. Check: the Archlotus' passive layer icon after the 6th enemy defeat, with one of them a summon sent away by a
   phase change (if there is one) rather than killed.
3. **LE2, its duration: 2 of each enemy's own turns.** Decoded (MMonster_W5_Ripper_00_DamageTakenUp LifeTime PassiveSkill01[5] = 2,
   Stacking Replace); built as counted at the end of each affected enemy's own turn, a new layer renewing it. Check: the layer icon on
   a Lotus over its next two turns after the insert, and on the Archlotus.
4. **LE3, who gets a layer.** Built as every enemy on the field at the insert (AddModifier AllDarkTeam), none for enemies that
   appear later, at most 5 layers (PassiveSkill01[2]) at +20% DMG taken each (PassiveSkill01[1]). Check: a Lotus spawned after an
   insert has no icon; the Archlotus' icon count stops at 5.
5. **LE4, the count after the insert, and Wicked Grin.** Built as: the insert sets the count to 0, so defeats past 6 in the same
   action are lost; the insert's other task (RemoveModifier Monster_W5_RipperPart_00_Buff on the Archlotus itself, read as "Wicked
   Grin", PassiveSkill01[3..4] = 0.1 / 10 presumably its values) is a note and not run (Wicked Grin itself is not built). Check: an
   AoE kill of 7+ enemies, then count to the next insert (6 more, or fewer); and whether the Archlotus' Wicked Grin icon goes at the
   insert.
6. **WC1, Autonomous Wand "Magic of Smiles": what sets it off.** Decoded (`first-hit-charm`: MMonster_W3_TV_03_PowerUnlockListener
   OnAfterBeingAttacked while MDF_isChange is 0 and it has no STAT_CTRL / Break / DisableAction: Punchline SkillP01[0] = 3 and the
   Happiness Charm insert). Built as: the end of the first ally attack that hits it (the War Armor hit: a kernel-priced, non-DoT
   `Battle.attack` at chance >= 0.5), not if that attack broke or froze it; the +3 at the attack's end, the charm after the action.
   Check: the Punchline counter at the Wand's first hit (+3, plus anything else that hit gives) and at a second hit (nothing).
7. **WC2, an aborted charm.** Decoded: the insert aborts on STAT_CTRL / Break / DisableAction and OnInsertAbilityAbort sets
   MDF_isChange back to 0, so the next hit gives +3 Punchline again and a new insert. Check: break the Wand with the same action
   that first hits it after another unit's hit (or a follow-up that breaks it before the insert), then hit it again.
8. **WC3, the three effects.** Decoded: one of three (RandomUnique, odds Skill02[3..5] = 0.33 / 0.33 / 0.34): its own ATK +50%
   (MCommon_AttackRatioUp, Skill02[0]; the common modifier is not in the fetched files, so read by its name: ATK, no LifeTime, for
   the rest of the battle); every enemy (AllDarkTeam, the Wand too) advanced 50% (Skill02[1]); "Strong Reverberation"
   (MMonster_W3_TV_03_Shake: STAT_CTRL, DisableAction; LifeTime 1) on AllTeammate, read as the OTHER enemies, each delayed 25%
   (Skill02[2]) with its next turn passing without an action, no Effect RES roll (Chance 1). Check (clip 0:36-0:39, 1:12): which
   units show the Strong Reverberation icon (the Wand itself or not), the action bar after the advance, the Wand's damage after the
   ATK effect.
9. **WC4, pricing (not a game reading).** The expected-value run applies all three at their chances: ATK x (1 + 0.165), every enemy
   advanced 16.5%, the others delayed 0.34 x (25% + one full gauge for the skipped turn) = 42.5%. A skipped turn and a full gauge of
   delay move the next action alike, but turn-counted effects tick at a skipped turn and not at a delay. The Monte Carlo option draws
   one effect and skips the turn.