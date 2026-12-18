/**
 * Enemy-side mechanics that change how fast the player can clear (local fork, 2026-12-05): a SMALL set of generic primitives that
 * the stage generator writes as DATA (stage file `enemies.<key>.interactions`, tools/gamedata/stages/interactions.mjs: hand-read
 * structure, every number a skill parameter or table value of the monster, resolved by the generator). Nothing here is specific
 * to one boss; the engine runs them in src/battle/enemies.ts (barrier, summon-defeated HP loss) and src/battle/enemyMechanics.ts
 * (summon timer, toughness on a summon's defeat, super armor).
 *
 * - `summon-defeated`: when one of this enemy's summons (of the listed kinds) is defeated by damage, this enemy loses `hpLoss` x its
 *   Max HP (a barrier takes it first) and/or `toughness` (internal units; skipped while it is Weakness Broken when `unlessBroken`).
 * - `super-armor`: DMG taken x (1 - `dmgReduction`) while not Weakness Broken; on a break: `breakDelay` extra action delay, it takes
 *   `brokenDmgTaken` more DMG while broken, and loses `breakSelfDamage` x its Max HP.
 * - `barrier` (in phase `phase`): from the phase's start its HP cannot go below `hpFloor` x Max HP; after the action that takes it
 *   to `threshold` x Max HP or below, it gains a barrier of `shield` x Max HP that takes damage before HP, every hit x (1 - `reduction`)
 *   unless the hit is Elation DMG (`exempt: 'elation'`), and while it stands its Toughness cannot be reduced. When the barrier is
 *   gone it loses `breakHpLoss` x (1 - the share the timer finished) x Max HP (never below 1 HP) and is delayed by `breakDelay`.
 *   `timer`: a battle event (SPD `spd`, first turn after `initialGauge` of a gauge) that on each turn removes (`base` + `perCharge` x
 *   the summons defeated since its last turn) x the barrier's size, or the rest when that is less (then it ends the barrier).
 * - `summon-timer`: a battle event of this enemy (SPD `spd`; acts at once when it appears and again when the enemy changes phase when
 *   `actsOnPhaseChange`) that brings `count` of each of the enemy's `summons` on each turn, while the field has room.
 *
 * Linked parts and charge states (2026-12-05, the Guide of Withering and Decay, framework ledger row 47):
 * - `linked-summons`: the listed summons stand on the field from the moment this enemy appears, each `before` or `after` it in the
 *   line. With `sharedHp` (the game's HP shared group) a hit on a summon takes this enemy's HP, a summon never dies of damage, and it
 *   leaves with this enemy.
 * - `part-broken` (on a summon): when this summon is Weakness Broken while its summoner is not, after the action its summoner loses
 *   `toughness` (internal units, through Toughness Protection; it may break it) and `hpLoss` x its Max HP (never below 1 HP).
 * - `weakness-from-summons`: this enemy's own Weakness is `own` instead of its listed one; while one of its summons is Weakness Broken,
 *   that summon's listed Weakness is added to this enemy and to its other summons, until that summon's break ends.
 * - `super-armor` with `followsSummoner` (on a summon): the DMG reduction holds while its SUMMONER is not broken; when the summoner
 *   is broken the summon is broken too (no Break DMG) and takes `brokenDmgTaken` more DMG, until the summoner's break ends.
 * - `charge-state`: a protection state gated by a gauge. While charging (from its appearance and from each phase change): DMG taken
 *   x (1 - `dmgReduction`), and with `toughnessProtection` its Toughness cannot be reduced. Each HP an ally loses fills the gauge by
 *   `fill` x (HP lost / that ally's Max HP), up to 1, while it charges and is not Weakness Broken. Full: after the action it enters
 *   the state: protections gone, its action gauge set to `actionDelay` full gauges (0: left alone), and a counter of `counter` x its
 *   Max HP that the DMG dealt to it and to its linked summons lowers (its HP drops as well). The counter at 0, or a Weakness Break in
 *   the state, ends it: it is Weakness Broken (the counter's case: no Break DMG) and after the action loses `emptyHpLoss` x its Max
 *   HP. A Weakness Break while charging also drops the protections and empties the gauge. When its Weakness Break ends it charges
 *   again from 0; the protections come back only with a phase change. `enterAttack`: on entering the state it uses this attack of its own
 *   at once (the Guide's To Die in Aromatic Pain, Skill05).
 *
 * Enemy pressure (2026-12-05, framework ledger row 48):
 * - `retaliation`: each attack an ally makes that hits this enemy (`on: 'self'`) or one of its linked summons (`on: 'linked-summons'`)
 *   costs the attacker `damage` (a flat amount, mitigated by the attacker's DEF and DMG reductions like an enemy hit; in expected value,
 *   times the chance the attack hit it), once per attack and enemy hit, while `while` holds: 'always', or 'charging' (this enemy's
 *   `charge-state` is charging: the Guide's Long Arms' Corrosive Retaliation). `fixed` (local fork 2026-12-18): fixed DMG instead, not
 *   mitigated and past shields (the game's Atrophy DMG; Corrosive Retaliation is one: ExtraEffectConfig 401403604 / 401403002).
 * - `negative-hp` ("Overloadable" / Death Rattle, the Guide's SkillP01): while this enemy stands, DMG can take an ally's HP below 0
 *   (down to -NEGATIVE_HP_FLOOR x Max HP, src/battle/enemyMechanics.ts) without downing it. An ally below 0 HP deals `dmgDown` less DMG (a
 *   separate multiplier) and has `breakDown` less Weakness Break Efficiency;
 *   its countdown starts at `turns` when its HP first drops below 0 and goes down by 1 at the start of each of its turns; a turn that
 *   starts with the countdown at 0 and HP still below 0 downs it ("fatal damage"). Healed to 0 or more, the countdown is gone.
 *
 * Summoned squads with a protective state (2026-12-05, The Long-Suffering Conductor's Daybreak Squadron, framework ledger row 49):
 * - `phase-summons`: at the start of each listed phase (its appearance for phase 1, its phase change for later ones) it summons the
 *   listed summons, in order, while the field has room; each one's first turn comes after `delay` x a full action gauge (the game's
 *   SummonMonster DelayRatio). With `replace` the summons it brought this way leave first (forced: no "defeated" effects). With
 *   `enterState` the new summons enter their `tally-state` at once.
 * - `tally-state` (the game's attack-count shield): while in it, the enemy takes no DMG of the `immune` elements, DMG taken
 *   x (1 - `dmgReduction`), and with `toughnessProtection` its Toughness cannot be reduced. Each ally attack that hits it adds
 *   `perAttack` to a tally (`perElationAttack` when the attack deals Elation DMG; in expected value, times the chance the attack hit
 *   it); at `count`, after the attack, it leaves the state: loses `exitHpLoss` x its Max HP (never below 1 HP), takes
 *   `debuffDmgTaken` more DMG and `debuffResDown` less RES to its `immune` elements until its `debuffTurns`-th turn starts (or it
 *   enters the state again), its action gauge is set to `exitActionGauge` full gauges, and its turns follow `exitRotation` once,
 *   then `statePattern`. Its `enteredBy` attack puts it back in the state (`enterScope` 'all': every enemy on the field with a
 *   `tally-state` that is not in it and not Weakness Broken). In the state its turns follow `statePattern`.
 * - `immunity-from-summons`: while one of its summons is in its `tally-state`, this enemy takes no DMG of that summon's `immune`
 *   elements, and with `toughnessProtection` its Toughness cannot be reduced (the game's "Weakness Protected").
 *
 * Summons made by a skill (2026-12-05, datamine audit B1; decoded for any monster by tools/gamedata/stages/summons.mjs):
 * - `skill-summons`: each time this enemy uses its attack `skill` (any attack, also one that deals damage) it summons the listed
 *   summons, in order, while the field has room; each one's first turn comes after `delay` x a full action gauge (SummonMonster
 *   DelayRatio). With `replace` the summons it brought with that skill before leave first (forced: no "defeated" effects). A summon
 *   with `weaknesses` is weak to those elements instead of its spec's list, with `res_down` less RES to them; `slot` is its mark by
 *   place in the line (1 = leftmost of the summons; the game's Summon0k), read by `taunt-summons` (local fork 2026-12-18).
 * - `taunt-summons` (local fork 2026-12-18; the Silver Knight's Shield's Retribution): its attack `skill` makes each standing `summon`
 *   with `slot` k taunt the character at party position k: while that summon stands, the character's own single-target / blast picks go
 *   to it (its memosprite's do not: the Taunt is on the character), and the summon is weak only to that character's Type, with
 *   `resDown` less RES to it.
 * - `self-shield` (local fork 2026-12-18; The Shield's Diadem of the Stale and AssistSkill01): after its attacks in `onAttacks` and its
 *   summoner's in `onSummonerAttacks` it has a Shield of `ratio` x its Max HP (`markedRatio` while it holds its summoner's
 *   `marked-summons` mark), replacing what is left of the last one; the Shield takes damage before HP (Toughness unchanged).
 *
 * Apocalyptic Shadow boss traits and helpers (2026-12-06, datamine audit A1 / B2 / B3 / B6; framework ledger row 56):
 * - `timed-vulnerability` (the game's SoftFrenzy, "Nightmare of Battlegrounds"): while this enemy stands, every enemy on the field
 *   takes `perLayer` x layers more DMG; the first layer comes `first` action value after this enemy's phase started (its appearance,
 *   then each phase change), one more every `interval`, at most `maxLayers`; a phase change resets it to 0.
 * - `weakness-count-dmg` (the game's WeaknessCount, "Tenacious Resolve"): this enemy (and with `summons` its summons) has
 *   r = `base` - `perWeakness` x (the number of Weakness Types it has now); r > 0: DMG taken x (1 - r) (a separate multiplier),
 *   r < 0: DMG taken +(-r).
 * - `enemy-count-aura` (Stellar Aegis): while this enemy stands, with n = the other enemies on the field (at most `maxLayers`), every
 *   enemy takes DMG x (1 - `dmgReduction` x n) and deals `dmgDealt` x n more DMG.
 * - `layered-reduction` (Steam Wash / Lasting Antibac): its attack `enteredBy` (and, with `onPhaseChange`, each phase change) gives it
 *   the phase's `layers`, each cutting its DMG taken by `perLayer` (x (1 - perLayer x layers), a separate multiplier), and DMG dealt
 *   +`dmgDealt`. Only an `ally-helper`'s Enhanced attack removes a layer; the last one removed: it loses `emptyTrueDmg` x its Max HP.
 * - `ally-helper` (the Alloy Pommy, an ally battle event this enemy brings at its appearance, or with `withTimer` at its summon timer's
 *   first turn: MoC King Pom-Pom, local fork 2026-12-14): SPD `spd`, Max HP `maxHp`, first turn after `initialGauge` of a gauge. Charge: +`perPunchline` per Punchline the team gains, +`onSummonDefeated` when an ally defeats one
 *   of this enemy's summons. At `threshold` it takes an extra turn at once. Its turn: with `threshold` Charge the Enhanced attack on
 *   this enemy (Charge -`threshold`; True DMG `enhanced.trueDmgMaxHp` x this enemy's Max HP; `enhanced.toughness`, through Toughness
 *   Protection when `forced`, else only through a Weakness to `element` like the basic one; removes 1 `layered-reduction` layer), else
 *   the basic attack (`basic.toughness` if this enemy is weak to `element` and not protected; the team gains `basic.punchline`). Both deal `hpMultiplier` x its Max HP of `element` DMG.
 * - `skill-state` (stances): using a listed attack puts it in that state (the others end): DMG taken x (1 - `dmgReduction`), DMG dealt
 *   +`dmgDealt`, SPD +`spdPct`; it ends with an attack in `endsOn`, a new state, or (with `endsOnBreak`) a Weakness Break.
 * - `count-protection`: its attack `enteredBy` gives it Toughness Protection while at least `fieldAtLeast` enemies stand; the first
 *   time fewer stand it ends until the next `enteredBy`.
 * - `marked-summons` (Soulfreed): its attacks in `marks` mark that many of its unmarked summons (-1: all), the one furthest from its
 *   turn first; at the start of each phase in `phaseMarks` the count per mark changes to that number. An ally defeating a marked summon
 *   gives every ally DMG +`teamDmgPerKill` (stacking, for the rest of the battle). Its attacks in `collectedBy` take the marks back.
 *   A marked summon deals `markedDmgDealt` more DMG.
 * - `death-blast` (a death passive: the Speartip, Candle Flame, River of Souls' Intolerable Solitude, Entomon Eulogy): defeated by
 *   damage (any killer, also another enemy's death blast; not a forced defeat), it deals `hpRatio` (`markedHpRatio` when it is a marked
 *   summon) x its own Max HP as `element` DMG (mitigated: DEF x0.5 at equal level less any DEF reduction on the target, the target's
 *   RES, x0.9 unbroken) and `toughness` (`markedToughness`) to every other enemy weak to `element`; with `defDown`, each of them then
 *   has DEF -`value` for `turns` of its turns at the chance min(1, `chance` x (1 + `effectHitRate`) x (1 - its Effect RES)), one per
 *   blasting enemy (the game's ReplaceByCaster). A kill by the blast is a normal defeat (its own death passives, mode rules).
 * - `death-punchline` (Ugly Close-Up): defeated by damage, the team gains the Punchline of the first tier whose `below` the ratio
 *   exceeds not (ratio = the killing action's DMG on it / its Max HP when `ratio` is set; no `below`: always), and the killer gets the
 *   tier's `buff` for `buffTurns` of its turns (each kill its own, stacking; no killer: split evenly over the standing characters).
 * - `leaves-on-turn` (on a summon; The Honored): at its first turn it leaves the field (forced: no "defeated" effects).
 * - `clear-summons`: its summons leave (forced) after its attacks in `onSkills`, after the attack that Weakness Breaks it (`onBreak`),
 *   and at its phase change (`onPhaseChange`).
 *
 * War Armor (local fork, 2026-12-13; "Polis Protector", decoded for any monster by tools/gamedata/stages/war-armor.mjs; framework
 * recording PF 2028 node 2, 2026-12-12 23.55):
 * - `war-armor`: it has `layers` layers of War Armor from its appearance; while it has any, DMG taken x (1 - `dmgReduction`) (one flat
 *   reduction, not per layer). After each ally attack that hit it (once per game attack, however many hits), one layer goes. The attack
 *   that takes the last one destroys it: that attack's attacker regenerates `energyRatio` x its Max Energy (x (1 + ERR) when
 *   `energyScaled`), it is delayed `destroyDelay` of a full gauge, and it takes `destroyDamage` x its Max HP of `element` DMG from
 *   itself (mitigated like a hit). Each attack that hits it with no layer left: `afterDamage` x its Max HP of `element` DMG. At the
 *   end of each of its own turns in which it acted and is not Weakness Broken, Frozen or disabled (`refillUnless`), the layers are full
 *   again.
 *
 * Defeat-count DMG taken (local fork, 2026-12-13; the Illwish Archlotus' "Laughter's End", decoded for any monster by
 * tools/gamedata/stages/kill-count.mjs; framework recording PF 2028 Node 3 Elation 2026-12-13):
 * - `kill-count-vulnerability`: while it stands it counts the defeats on its side (every enemy defeated, forced or not); at `count`
 *   (after the action that reached it, the game's TurnInsertAbility) every enemy on the field then gains one layer (at most
 *   `maxLayers`) of DMG taken +`perLayer` per layer, for `turns` of that enemy's own turns (a new layer renews them: Stacking
 *   Replace); with `repeats` the count starts again from 0, and defeats past `count` before the insert runs are lost. Enemies that
 *   appear later do not get it. IN-GAME CHECK LE1-LE4, docs/in-game-checks.md "PF 2028 Node 3 passives".
 *
 * First-hit charm (local fork, 2026-12-13; the Autonomous Wand's "Magic of Smiles" / "Happiness Charm", decoded for any monster by
 * tools/gamedata/stages/first-hit-charm.mjs; framework recording PF 2028 Node 3 Elation 2026-12-13):
 * - `first-hit-charm`: the end of the first ally attack that hits it (chance >= 0.5, kernel-priced, not a DoT; the War Armor hit) while
 *   it is not Weakness Broken, Frozen or blocked (`unless`) gives the team `punchline` Punchline and inserts its charm after the action;
 *   the insert is aborted if it is then Weakness Broken, Frozen or blocked (with `retriesOnAbort` the next attack sets it off again,
 *   with its Punchline again). The charm runs ONE of `effects` by its chance (RandomUnique): `atk-up` (its own ATK +value, for the rest
 *   of the battle), `advance-enemies` (every enemy on the field, itself too, advanced by value of a gauge), `stun-teammates` (every other
 *   enemy on the field delayed by `delay` of a gauge and its next `turns` turn(s) pass without an action). The expected-value run
 *   applies every effect at its chance, a skipped turn as one more full gauge of delay; the Monte Carlo option draws the effect.
 *   IN-GAME CHECK WC1-WC4, docs/in-game-checks.md "PF 2028 Node 3 passives".
 *
 * Killer buff (local fork, 2026-12-13; the Furiae Philosopher's "Living Eternal Flame", decoded for any monster by
 * tools/gamedata/stages/killer-buff.mjs; framework recording PF 2028 Node 2):
 * - `killer-buff`: defeated by an ally's hit (`enemyDefeated.killer`; not a forced defeat, not its own War Armor hit), the killer
 *   gains SPD +`spdPct` of its base SPD and DMG dealt +`dmg` for `turns` of its own turns (counted at their ends, the turn it was
 *   applied in not counted); another kill whose buff is the same game modifier (`modifier`) replaces it (Stacking Replace). A
 *   memosprite's kill gives it to its owner.
 *   IN-GAME CHECK LF1-LF3, docs/in-game-checks.md "PF 2028 Node 2 passives".
 *
 * Hidden holders and paired summons (local fork, 2026-12-14; MoC 1037 Node 2, The Giver / the Savage God / Conquer or Be Conquered,
 * decoded from Monster_W4_Hearse_00 / Monster_W4_Nikadory_00 / Monster_W4_HearsePart_00; docs/in-game-checks.md "MoC 1037"):
 * - `untargetable` (the game's AttachEntityUnselectable + RemoveEntityFromTeamFormation for the whole fight): it is not in the line
 *   (no target, no AoE / Blast hit, no slot, not counted among the enemies standing), but it is alive: its wave is not cleared while
 *   it stands, and hits on its HP shared group (`linked-summons` with `sharedHp`) take its HP.
 * - `linked-summons` with `followsPhase`: when this enemy enters a phase, each linked summon enters its own next phase too (its
 *   phase's Max HP, Toughness refilled, its War Armor full again, its turn order from the start, its phase `enter` gauge).
 * - `turn-link` (the game's SetupActionDelayLink, its BaseSpeed 0): it takes no turns of its own (off the action order); it takes a
 *   turn right after the end of its linked summon `leader`'s turn number `first`, then every `every`-th, counted from the start of
 *   its current phase (`phases`, by its own phase).
 * - `paired-summons`: each `skill` brings one `summon` per character standing (memosprites not counted; its earlier ones leave first,
 *   forced), each paired with one character, left to right; its Max HP x the summoner's phase's `hpRatioByPhase` ratio. A summon
 *   takes +`pairDmgTaken` DMG from its paired character (and that character's memosprite). `mark`: the summoner's attack `mark.skill`
 *   gives every character with a summon paired to it the mark (DMG taken +`mark.dmgTaken`); an ally defeating that summon removes it;
 *   the attack `mark.until` removes every mark after its hits, and its Imprisonment (`EnemyAttack.allyImprison`) lands only on mark
 *   holders.
 * - `absorb-summons`: its attack `skill` takes up to `max` of its living `summons` (forced: no "defeated" effects) before the attack's
 *   hits; its attack `attack` (the same one when unset) then deals `perAbsorbed` x ATK more per absorbed summon and, with
 *   `maxHpByCount`, `maxHpByCount[n]` x the target's Max HP for n absorbed instead of its own `maxHpRatio`; the count is spent by
 *   that attack. `recoverLinked`: at `skill` its linked summons' Weakness Break ends (Toughness full) and their crowd control is
 *   dispelled, and they have Toughness Protection until `attack` is used.
 *
 * Splitting on death (local fork, 2026-12-14; MoC 1037 Node 3, Joy Ascendant's "Illwish Fission", Monster_XP_Elite02_03_Ability.json
 * Deathrattle_LV1 / LV2; docs/in-game-checks.md "MoC 1037"):
 * - `death-split`: defeated by damage (any killer; not a forced defeat) it splits: each of `children` comes onto the field just `before` /
 *   `after` the place it stood in (a real defeat first: kill credit and kill Energy as for any defeat), with no summoner (they stay, and
 *   the wave is not cleared until they are defeated), its first turn after `delay` full gauges (with `swapUnlessLeft` the two delays trade
 *   places when it was not the leftmost enemy standing), at `hpRatio` of its own Max HP and `toughnessRatio` of its full Toughness (a
 *   recovery from Weakness Break refills the whole bar); the team gains `punchline` Punchline per split. At most 5 enemies on the field.
 */

import type { Element } from '../scenario/types'

export interface SummonDefeated {
  kind: 'summon-defeated'
  /** Stage enemy keys of the summons this applies to; empty = every summon of this enemy. */
  summons: string[]
  hpLoss?: number
  toughness?: number
  unlessBroken?: boolean
  source?: string
}

export interface SuperArmor {
  kind: 'super-armor'
  dmgReduction: number
  breakDelay: number
  brokenDmgTaken: number
  breakSelfDamage: number
  /** On a summon: the reduction and the broken state follow its summoner's break, not its own. */
  followsSummoner?: boolean
  source?: string
}

export interface LinkedSummons {
  kind: 'linked-summons'
  /** Stage enemy keys, in the order they appear, each before or after this enemy in the line. */
  summons: { key: string, place: 'before' | 'after' }[]
  sharedHp: boolean
  /** Each linked summon enters its own next phase when this enemy enters one (the Giver's phase-change insert on the Savage God). */
  followsPhase?: boolean
  source?: string
}

export interface PartBroken {
  kind: 'part-broken'
  toughness: number
  hpLoss: number
  /**
   * While its summoner is in its `charge-state` state: every ally is healed by a share of its own Max HP when the part's break insert
   * runs, `overloaded` for an ally below 0 HP (`negative-hp`), `other` for the rest. Absent: no heal.
   */
  stateHeal?: { other: number, overloaded: number }
  source?: string
}

export interface WeaknessFromSummons {
  kind: 'weakness-from-summons'
  own: Element[]
  source?: string
}

export interface ChargeState {
  kind: 'charge-state'
  dmgReduction: number
  toughnessProtection: boolean
  fill: number
  counter: number
  emptyHpLoss: number
  actionDelay: number
  enterAttack?: string
  /**
   * In the state: every ally is healed by this x the share of the counter an attack took x the ally's own Max HP (once per attack,
   * at its end; the whole counter heals `counterHeal` of Max HP). Absent: no heal.
   */
  counterHeal?: number
  /** Its turns and its summons' in the state (`ChargeStateAi`). Absent: the state changes none of them. */
  stateAi?: ChargeStateAi
  source?: string
}

/**
 * What the state changes in its turns (local fork 2026-12-13, the Guide's Fragrance of Death: Monster_W4_Pollux_00_IF_AI "Strengthen"
 * groups, IF_Skill05 / _Strengthen / _RemoveOneMore / _PolluxPart_00_IF_Shield):
 * - `rotations`: per phase, its own order in the state from the entry (the AIFlag the entry sets); at the state's end its own phase order
 *   goes on from the same step (a step not in it: from the start). A turn that uses one of the `alone` steps has no per-turn extra
 *   action (the game: IF_Skill05 in phase 2 and _RemoveOneMore at each of its turn ends with AIFlag 3 remove OneMorePerTurn for the
 *   Skill06 turn; it is back at the next turn end or its break). A phase not listed keeps its order. Not run: UltraReadyMark (an entry
 *   between the two actions of its own turn makes the second its per-turn attack): the engine enters the state after the whole turn.
 * - `restoreAttack`: its per-turn extra action in the state while one of its linked summons is Weakness Broken, every other time (the
 *   AIFlagSkill04 toggle: then its own per-turn action, and the toggle starts over); using it ends every linked summon's break, refills
 *   its Toughness and makes it act at once.
 * - `summonsAttack`: its linked summons use this attack in the state, until its break ends (IF_Link / IF_Shield); entering the state
 *   ends their breaks and refills their Toughness.
 * - `spd`: its SPD + this share of its base SPD in the state; `spdPerTurn`: + this share more at the end of each of its turns in the
 *   state (_Strengthen OnPhase2, the holder's turn end: MDF_ShowValue1 += MDF_SpeedUpRatio, _Strengthen_SpeedAdded re-added).
 */
export interface ChargeStateAi {
  rotations?: { phase: number, pattern: string[], alone?: string[] }[]
  restoreAttack?: string
  summonsAttack?: string
  spd?: number
  spdPerTurn?: number
}

export interface NegativeHp {
  kind: 'negative-hp'
  turns: number
  dmgDown: number
  breakDown: number
  /** Its attack that downs every ally below 0 HP as it starts (the Guide's Skill06: Pursued DMG = the negative HP, LockHP removed). */
  fatalAttack?: string
  source?: string
}

export interface Retaliation {
  kind: 'retaliation'
  damage: number
  on: 'self' | 'linked-summons'
  while: 'always' | 'charging'
  /** Fixed DMG (local fork 2026-12-18, job as-n2-calib; the game's Atrophy DMG): not mitigated, past shields (`Party.takeFixedDamage`). */
  fixed?: boolean
  source?: string
}

export interface BarrierTimer {
  spd: number
  initialGauge: number
  base: number
  perCharge: number
}

export interface Barrier {
  kind: 'barrier'
  phase: number
  threshold: number
  hpFloor: number
  shield: number
  reduction: number
  exempt?: 'elation'
  breakHpLoss: number
  breakDelay: number
  timer?: BarrierTimer
  source?: string
}

export interface SummonTimer {
  kind: 'summon-timer'
  spd: number
  count: number
  actsOnPhaseChange: boolean
  /** Its first turn at once when it appears (the battle event's SetActionDelay 0); false: after a full gauge. Default true. */
  actsAtOnce?: boolean
  /**
   * With `actsAtOnce` false: its first turn after this part of a gauge (the battle event's OnAdd SetActionDelay NormalizedValue; King
   * Pom-Pom's Venue Protocol Enforcer 0.55). Unset: a full gauge.
   */
  initialGauge?: number
  /** It summons only while its side has fewer than this many units (the game's ByCompareCharacterNumber AllDarkTeam Less N). */
  fieldBelow?: number
  /**
   * Per phase of its owner, what one turn summons (tools/gamedata/stages/summon-events.mjs), instead of `count` of each summon: each
   * slot ONE summon, one of `keys` at `odds` (the game's RandomConfig; in expected value the kind behind its share most is picked, so a
   * 50/50 slot alternates), its first turn after `delay` gauges. A phase not listed summons nothing.
   */
  phases?: readonly { phase: number, summons: readonly SummonSlot[] }[]
  source?: string
}

/** One summon of a summon timer's turn (`SummonTimer.phases`). */
export interface SummonSlot {
  keys: readonly string[]
  odds: readonly number[]
  delay: number
}

export interface PhaseSummons {
  kind: 'phase-summons'
  phases: { phase: number, summons: { key: string, delay: number }[] }[]
  replace: boolean
  enterState: boolean
  source?: string
}

export interface SkillSummons {
  kind: 'skill-summons'
  skill: string
  /**
   * `weaknesses` (local fork 2026-12-18): this summon's Weakness list from that skill, in place of its spec's (the game clears its
   * Weaknesses and sets new ones by its place in the line, as the Silver Knight's Argenti_AddWeaknessToAllSummons); `resDown`: its
   * RES to those elements is that much lower (RES_PEN on hits of them).
   */
  summons: { key: string, delay: number, weaknesses?: Element[], resDown?: number, slot?: number }[]
  replace: boolean
  /** Only while fewer than this many enemies stand (a "fewer than N units" guard with N below the field cap: review SU-1). */
  fieldBelow?: number
  source?: string
}

export interface TauntSummons {
  kind: 'taunt-summons'
  skill: string
  summon: string
  resDown: number
  source?: string
}

export interface SelfShield {
  kind: 'self-shield'
  onAttacks: string[]
  onSummonerAttacks: string[]
  ratio: number
  markedRatio?: number
  source?: string
}

export interface TallyState {
  kind: 'tally-state'
  immune: Element[]
  dmgReduction: number
  toughnessProtection: boolean
  count: number
  perAttack: number
  perElationAttack: number
  /**
   * Attack id of its own that puts it in the state; however the state is entered (that attack, a teammate's with scope 'all', a summon
   * `PhaseSummons.enterState`), the game runs that skill's abilities, so its `OneMorePerTurn.stops` / `restarts` apply.
   */
  enteredBy: string
  enterScope: 'self' | 'all'
  /** Attack id of its own whose abilities the full tally inserts (Daybreak Dispersal): its `OneMorePerTurn.stops` / `restarts` apply. */
  exitedBy?: string
  exitHpLoss: number
  exitActionGauge: number
  debuffTurns: number
  debuffDmgTaken: number
  debuffResDown: number
  /** Attack ids: its turns while in the state (repeating), and once after it leaves the state. */
  statePattern: string[]
  exitRotation: string[]
  source?: string
}

/**
 * A counter while it holds stacks (local fork 2026-12-07, framework ledger 76; the Winged Serpent's Whirl and Torque Counter): its
 * `enteredBy` attack gives it `stacks` stacks; while it holds any and is not Weakness Broken or Frozen, the first attack of each ally
 * that hits it in a unit's turn (the game's per-attacker mark, cleared at every turn start) makes it use `counter` at once after that
 * attack, one stack each. At 0 stacks, or a Weakness Break, the state ends: its `release` attack (the charge's payoff, its next step)
 * is skipped, and with `restartsExtraActions` its OneMorePerTurn comes back. Using `release` itself also ends it.
 */
export interface StackCounter {
  kind: 'stack-counter'
  enteredBy: string
  stacks: number
  counter: string
  release: string
  restartsExtraActions: boolean
  source?: string
}

/**
 * A standing DMG-taken reduction gated by the attack's type (local fork 2026-12-07; the Decaying Shadow's "Fleeting Veil",
 * tools/gamedata/stages/damage-reduce.mjs): every hit on it of the game AttackTypes `attackTypes` deals x(1 - `reduction`), a separate
 * multiplier (the game's Defender_AllDamageReduce). The engine maps the AttackTypes NOT listed to the hits it skips
 * (`DMG_TAKEN_ATTACK_TYPES`; Elation DMG when 'ElationDamage' is not listed). Memosprite skill / talent hits are AttackType `Servant`
 * in their configs (Servant_PlayerBoyServant_30 Skill01, Aglaea's, Castorice's, Evernight's, Hyacine's, Robin's servants; framework review
 * EA-8), so a list without Servant leaves them alone. Hits of a kind no AttackType names (UNIQUE) are reduced (IN-GAME CHECK DR-T1).
 */
export interface DmgTakenReduction {
  kind: 'dmg-taken-reduction'
  reduction: number
  /** The game's AttackTypes it reduces; `['all']` (stage `"all"`): every hit (a StackProperty AllDamageReduce, local fork 2026-12-13). */
  attackTypes: string[]
  /** Its own DMG dealt +`dmgDealt` while it holds the reduction (StackProperty AllDamageTypeAddedRatio of the same modifier). */
  dmgDealt?: number
  /**
   * A dispellable state (local fork 2026-12-13; the Aggressive Reading Material's "Book-Smart", tools/gamedata/stages/dispel-reduce.mjs):
   * the reduction (and `dmgDealt`) end for good on this enemy after an action in which an Elation DMG hit landed on it (`elationDmg`),
   * or in which the team gained Punchline and holds `punchline` or more (every holder on the field). `modifier`: the game modifier.
   */
  dispel?: { elationDmg: boolean, punchline?: number, modifier: string }
  source?: string
}

/** The game's AttackType names to the kernel ability kinds of their hits (src/kernel/types.ts); Pursued = Additional DMG ('EXTRA'). */
export const DMG_TAKEN_ATTACK_TYPES: Readonly<Record<string, readonly string[]>> = {
  Normal: ['BASIC'], BPSkill: ['SKILL'], Ultra: ['ULT'], Insert: ['FUA'], DOT: ['DOT'], Break: ['BREAK'], SuperBreak: ['SUPER_BREAK'], Pursued: ['EXTRA'],
  Servant: ['MEMO_SKILL', 'MEMO_TALENT'],
}

export interface ImmunityFromSummons {
  kind: 'immunity-from-summons'
  toughnessProtection: boolean
  source?: string
}

export interface TimedVulnerability {
  kind: 'timed-vulnerability'
  /** Action value after the phase start for the first layer, then for each next one. */
  first: number
  interval: number
  maxLayers: number
  perLayer: number
  source?: string
}

export interface WeaknessCountDmg {
  kind: 'weakness-count-dmg'
  base: number
  perWeakness: number
  /** Its summons have it too (the game's "Caster + CasterSummonedMinions"). */
  summons: boolean
  source?: string
}

export interface EnemyCountAura {
  kind: 'enemy-count-aura'
  dmgReduction: number
  dmgDealt: number
  maxLayers: number
  source?: string
}

export interface LayeredReduction {
  kind: 'layered-reduction'
  enteredBy: string
  onPhaseChange: boolean
  phases: { phase: number, layers: number, perLayer: number }[]
  dmgDealt: number
  emptyTrueDmg: number
  source?: string
}

export interface AllyHelper {
  kind: 'ally-helper'
  name: string
  spd: number
  maxHp: number
  initialGauge: number
  /** It comes at the first turn of this enemy's `summon-timer` (the game creates it inside the timer's summoning ability), not at its appearance. */
  withTimer?: boolean
  element: Element
  threshold: number
  perPunchline: number
  onSummonDefeated: number
  basic: { hpMultiplier: number, toughness: number, punchline: number }
  enhanced: { hpMultiplier: number, trueDmgMaxHp: number, toughness: number, forced: boolean }
  source?: string
}

export interface SkillState {
  kind: 'skill-state'
  states: { by: string, name: string, dmgReduction: number, dmgDealt: number, spdPct: number }[]
  endsOn: string[]
  endsOnBreak: boolean
  source?: string
}

export interface CountProtection {
  kind: 'count-protection'
  enteredBy: string
  fieldAtLeast: number
  source?: string
}

export interface MarkedSummons {
  kind: 'marked-summons'
  /** Attack id to the number of summons it marks (-1: all). */
  marks: Record<string, number>
  /** From this phase on, an attack that marks `n` marks this many instead (-1: all). */
  phaseMarks: { phase: number, count: number }[]
  teamDmgPerKill: number
  markedDmgDealt: number
  collectedBy: string[]
  source?: string
}

export interface DeathBlast {
  kind: 'death-blast'
  element: Element
  hpRatio: number
  toughness: number
  markedHpRatio: number
  markedToughness: number
  defDown?: { chance: number, effectHitRate: number, value: number, turns: number }
  /** Then each other enemy's DMG taken +`perLayer` a layer (+1 per blast, at most `maxLayers`) for `turns` of its turns (certain). */
  dmgTakenUp?: { perLayer: number, maxLayers: number, turns: number }
  source?: string
}

export interface DeathPunchline {
  kind: 'death-punchline'
  /** Set: tiers by the killing action's DMG on it / its Max HP. */
  ratio?: 'killing-attack-dmg/max-hp'
  /** In order; the first whose `below` exceeds the ratio (the last has none). */
  tiers: { below?: number, punchline: number, buff?: { stat: 'ELATION', value: number } }[]
  buffTurns: number
  source?: string
}

export interface LeavesOnTurn {
  kind: 'leaves-on-turn'
  source?: string
}

export interface ClearSummons {
  kind: 'clear-summons'
  onSkills: string[]
  onBreak: boolean
  onPhaseChange: boolean
  /** Stage enemy keys of the summons that leave; unset: every summon of this enemy. */
  summons?: string[]
  source?: string
}

/**
 * `rage-state` (2026-12-07, framework ledger 74; Hoolay's "Warhead Moon Rage" / "Moonhowl Lupus"): the enemies' attacks are counted while
 * it stands and no rage is on; after the `triggerAttacks`-th, after that action, it enters the rage: it acts at once, its SPD is up by
 * `spdPct` (by its phase; the last entry for later phases), its turns follow its phase's `patterns` entry from the start (by phase like
 * `spdPct`; local fork 2026-12-13, framework job recheck-fixes, MR3: Hoolay's phase-1 rage restarts his own loop), its summons on the field (and
 * those that come during the rage) take `summonsExtraActions` more actions every turn, and a countdown battle event (SPD `countdownSpd`,
 * first turn after a full gauge) ends the rage at its turn; its summon timer's next turn is then SET to `summonTimerAfterCountdown` AV
 * after the countdown's first turn (local fork 2026-12-09, framework ledger 128: the countdown's OnAdd sets the Pack's ActionDelay to its
 * own + 0.1; before, read as a 0.1-gauge delay). It is a set, not a delay: a timer that was due later still comes then. Its Weakness Break ends its own part (SPD, pattern, counter); its phase change ends the rage and restarts the
 * count; its defeat ends it. `counter` (Irate): starts at `start` in the rage; each enemy attack adds `perEnemyAttack` (`perOwnAttack`
 * more for its own), each ally action that attacks takes `perAllyAttack` off while it is below `max`; at `max`, after the action, it
 * uses `attack` at once and the counter is 0; taken to 0 by an ally from above 0, after the action: it is delayed `atZero.delay` of a
 * gauge, loses `atZero.toughness` (internal units, may break it) and the counter is `atZero.reset`.
 */
export interface RageState {
  kind: 'rage-state'
  triggerAttacks: number
  spdPct: readonly number[]
  /** Its turns in the rage by phase (the last entry for later phases), from the start at each rage. */
  patterns: readonly (readonly string[])[]
  countdownSpd: number
  summonTimerAfterCountdown: number
  summonsExtraActions: number
  counter?: {
    start: number
    max: number
    perEnemyAttack: number
    perOwnAttack: number
    perAllyAttack: number
    attack: string
    atZero: { toughness: number, delay: number, reset: number }
  }
  source?: string
}

/** Defeat-count DMG taken ("Laughter's End"; see the header). */
export interface KillCountVulnerability {
  kind: 'kill-count-vulnerability'
  count: number
  perLayer: number
  maxLayers: number
  turns: number
  repeats: boolean
  source?: string
}

/** One effect of a `first-hit-charm` (see the header): `chance` is its share of the random pick. */
export type CharmEffect =
  | { effect: 'atk-up', chance: number, value: number }
  | { effect: 'advance-enemies', chance: number, value: number }
  | { effect: 'stun-teammates', chance: number, delay: number, turns: number }

/** Killer buff ("Living Eternal Flame"; see the header). */
export interface KillerBuff {
  kind: 'killer-buff'
  spdPct: number
  dmg: number
  turns: number
  /** The game's buff modifier: a kill that gives the same one again replaces it (Stacking Replace). */
  modifier?: string
  source?: string
}

/**
 * Revenge action (local fork 2026-12-13, framework job pf-dmg; Black Tide's Corroded Axe's "Bitter Fracture",
 * tools/gamedata/stages/revenge-action.mjs, run by src/battle/revengeAction.ts): another enemy's defeat (not forced) sets off one free
 * holder (not Weakness Broken, Frozen or blocked), which acts at once with `attack`; the other holders wait until that attack is used,
 * it is called off (its Weakness Break or control) or the one set off is defeated.
 */
export interface RevengeAction {
  kind: 'revenge-action'
  /** Its attack id (one of its attacks). */
  attack: string
  /** The game modifier (for reports). */
  modifier?: string
  source?: string
}

/** First-hit charm ("Magic of Smiles"; see the header). */
export interface FirstHitCharm {
  kind: 'first-hit-charm'
  punchline: number
  /** The game's behaviour flags that keep it from being set off and abort its insert (read for the reading line; the engine checks them). */
  unless: string[]
  retriesOnAbort: boolean
  effects: CharmEffect[]
  source?: string
}

/** War Armor ("Polis Protector"; see the header). */
export interface WarArmor {
  kind: 'war-armor'
  layers: number
  dmgReduction: number
  /** Share of the destroying attacker's Max Energy it regenerates; x (1 + ERR) when `energyScaled` (the game's AddMaxSPRatio). */
  energyRatio: number
  energyScaled: boolean
  /** Share of a full action gauge it is delayed when destroyed. */
  destroyDelay: number
  /** Shares of its Max HP it deals itself as `element` DMG: when destroyed, and per attack while it has no layer. */
  destroyDamage: number
  afterDamage: number
  element: Element
  /** The game's behaviour flags that keep the end-of-turn refill from happening (read for the reading line; the engine checks them). */
  refillUnless: string[]
  source?: string
}

export interface Untargetable {
  kind: 'untargetable'
  source?: string
}

export interface TurnLink {
  kind: 'turn-link'
  /** Stage enemy key of its linked summon whose turns it follows. */
  leader: string
  /** Per phase of its own: a turn after the leader's turn `first` of the phase, then after every `every`-th. A phase not listed: none. */
  phases: { phase: number, every: number, first: number }[]
  source?: string
}

export interface PairedSummons {
  kind: 'paired-summons'
  skill: string
  summon: string
  /** The summon's first turn after this share of a full gauge (SummonMonster DelayRatio). */
  delay: number
  /** The summon's Max HP x `ratio` while its summoner is in `phase` (unlisted phases: x1). */
  hpRatioByPhase: { phase: number, ratio: number }[]
  pairDmgTaken: number
  mark?: { skill: string, dmgTaken: number, until: string }
  /**
   * Conquered (the game's DirtyHPRatio): each paired character's Max HP x `unrestorable` x its summon's HP fraction cannot be healed back
   * (kept at a forced defeat; gone at a defeat by the players, at `mark.until` and at the summoner's phase change or defeat).
   */
  unrestorable?: number
  source?: string
}

export interface AbsorbSummons {
  kind: 'absorb-summons'
  skill: string
  summons: string[]
  max?: number
  /** The attack the absorbed count changes; unset: `skill`. */
  attack?: string
  perAbsorbed?: number
  maxHpByCount?: number[]
  recoverLinked?: boolean
  source?: string
}

export interface DeathSplit {
  kind: 'death-split'
  /**
   * The units it splits into, in order: each a stage enemy key (one of its summons), placed just `before` or `after` where it stood,
   * its first turn after `delay` full gauges. Empty: it does not split (the last member of the family).
   */
  children: { key: string, place: 'before' | 'after', delay: number }[]
  /** The two delays trade places when it was not the leftmost enemy standing (the game's ByIsTeamLocationIndexType Left). */
  swapUnlessLeft: boolean
  /** Each child enters with this share of its own Max HP, and `toughnessRatio` of its full bar. */
  hpRatio: number
  toughnessRatio: number
  /** The team's Punchline per split. */
  punchline: number
  source?: string
}

export interface FamilyAssist {
  kind: 'family-assist'
  /** Its attack the others join. */
  attack: string
  /** Stage enemy keys of its family (itself included). */
  family: string[]
  /** Per other family member on the field that can act (not Weakness Broken, not Frozen, not under crowd control): this many mini hits per main hit, at most `max`. */
  perMember: number
  max: number
  /** A mini hit deals `ratio` x the attack's multiplier and gives the ally `ratio` x its Energy. */
  ratio: number
  source?: string
}

export interface AllyMark {
  kind: 'ally-mark'
  /** The mark's name (one mark per name on an ally, whoever gave it). */
  mark: string
  /** Its attack `apply.attack` gives the mark at `apply.chance` per hit (its `family-assist` mini hits at `apply.chance` x their ratio). */
  apply: { attack: string, chance: number }
  /** Its attack `consume.attack` on a holder: the team loses `spLoss` Skill Points, the holder is delayed `delay` of a gauge; the mark goes. */
  consume: { attack: string, spLoss: number, delay: number }
  /** The holder's Basic ATK removes it and, at `chance`, the team gains `sp` Skill Points. */
  onBasic: { sp: number, chance: number }
  source?: string
}

export interface BreakRotation {
  kind: 'break-rotation'
  /** 'always': every Weakness Break; 'charging': only one while it charges (from its attack `charge` until its attack `release`). */
  when: 'always' | 'charging'
  charge?: string
  release?: string
  /** From its next action: these attacks (plain ids) once, then its pattern from step `resumeAt` (0: the start), then the pattern. */
  then: string[]
  resumeAt: number
  /** Its own OneMorePerTurn comes back (a `stops` attack had ended it). */
  restartOneMore: boolean
  source?: string
}

export interface StackShield {
  kind: 'stack-shield'
  /** Its attack that raises it (after the attack's hits). */
  skill: string
  layers: number
  /**
   * DMG taken x (1 - dmgReduction) while it stands (one flat value); its War Armor is off meanwhile (no layers, no reduction, no refill).
   * It ends (without its break effects) after its next own action.
   */
  dmgReduction: number
  /** The buff every ally gets at the raise (memosprites share their owner's), removed by its attack `buff.removedBy` and its defeat. */
  buff: {
    name: string, start: number, max: number, dmgPerStack: number, errPerStack: number,
    /** +1 stack before each Skill and each Ultimate of the holder. */
    gainOnSkill: boolean, gainOnUltimate: boolean, removedBy: string,
  }
  /** Each ally attack that hits it removes as many layers as the attacker's `buff` stacks (none: nothing). At 0 layers: */
  breakDelay: number
  /** Every character regenerates `energyRatio` x its Max Energy (its Energy Regeneration Rate applies). */
  energyRatio: number
  /** It takes `selfDamage` x its Max HP of `element` DMG. */
  selfDamage: number
  element: Element
  /** Its charge from the raise: DMG dealt +`dmgDealt` and its attack `attack` may Imprison its targets; the shield's break cancels it. */
  charge: { attack: string, dmgDealt: number, imprison: { chance: number, effectHitRate: number, delay: number } }
  source?: string
}

/**
 * Summons that attack only after their summoner's attacks (the Dark Sun Gryphon's Archers): the `summon` never takes a turn of its own;
 * after each of the holder's `after` attacks each standing one inserts its `attack`; one that cannot act (Weakness Broken, crowd
 * control) instead has its control dispelled and its break ended when `recover` (src/battle/ownerInsert.ts).
 */
export interface OwnerAttackInsert {
  kind: 'owner-attack-insert'
  summon: string
  after: string[]
  attack: string
  recover: boolean
  source?: string
}

/**
 * Corrosion on allies (the game's "RallyHP"): its `apply` attacks give the allies they target the controller before their hits; while
 * held, `transfer` of the HP each enemy hit takes stays recoverable; each attack of the ally heals `heal` x it per distinct enemy hit;
 * healed to the line: the ally's next attack +`dmgBonus` DMG; `detonate.attack` deals `detonate.ratio` x each ally's Corrosion as extra
 * DMG and removes it (src/battle/allyCorrosion.ts).
 */
export interface AllyCorrosion {
  kind: 'ally-corrosion'
  apply: string[]
  transfer: number
  heal: number
  dmgBonus: number
  detonate?: { attack: string, ratio: number }
  source?: string
}

/**
 * A summoned swarm state with a player pick (the Harbinger's Gene Duplication; src/battle/swarmState.ts): `skill` starts it (its
 * `skill-summons` bring the summons `summon`): SPD +`spdPct`; the Nemesis holder (a character: the player pick `pick`, a scenario team's
 * `picks[pick]`, else the first standing character) gains Break Effect +`nemesis.breakEffect`
 * and acts at once; the summons are selectable only in the holder's actions and target it; the holder's own single-target attacks avoid
 * it. Each summon attack +1 on `counter` (from `start`); at `max` it acts at once with `counter.attack`; `extraHits` per summon standing;
 * `summonSpd`; every summon defeated: `end`; `carapace`: its own recoverable HP and the heal at `healOn`.
 */
export interface SwarmState {
  kind: 'swarm-state'
  skill: string
  summon: string
  spdPct: number
  /** The player pick's id (`stagePicks`; local fork 2026-12-15): a scenario team names the Nemesis holder in `picks[pick]`. */
  pick: string
  nemesis: { breakEffect: number }
  counter: { start: number, max: number, attack: string }
  extraHits: { attack: string, multiplier: number, adjacent: number }[]
  summonSpd: { attack: string, flat: number, turns: number }
  end: { dmgTaken: number, delay: number }
  carapace: { perAttack: number, cap: number, healOn: string, healCap: number }
  source?: string
}

/** One enemy DoT an `ally-dots` attack may inflict (a layered `EnemyAttack.dot`: +`layers` an application, at most `maxLayers`, `turns`). */
export interface AllyDotKind {
  key: string
  multiplier: number
  layers: number
  maxLayers: number
  turns: number
}

/**
 * Enemy DoTs inflicted by attacks with no hits of their own (the Present Inebriated in Revelry's Carousals; src/battle/allyDots.ts): each
 * `attacks` entry gives its `target` ('single': one ally by aggro; 'all': every ally) its `dots` ('one-of': one of them at random, each
 * equally likely; 'each': all of them), landing with `chance` x (1 + `effectHitRate`) x (1 - Effect RES); `detonate.attack` makes each
 * of the listed DoTs on every ally deal `detonate.ratio` x one tick at once, then (`dispel`) removes every enemy DoT on the allies.
 */
export interface AllyDots {
  kind: 'ally-dots'
  dots: AllyDotKind[]
  attacks: { attack: string, target: 'single' | 'all', pick: 'one-of' | 'each' }[]
  chance: number
  effectHitRate: number
  detonate?: { attack: string, ratio: number, dispel: boolean }
  source?: string
}

/**
 * Devour (MoC 1037's God-Devourer Offspring; src/battle/devour.ts): `skill` devours one character (aggro, not a memosprite; while it
 * devours, `skill` becomes `instead`): its ATK -min(BaseAttack x `atkLoss.ratio`, `atkLoss.max`), `unrestorable` of its Max HP cannot
 * be healed back; the devourer's ATK +`selfAtk`. Each ally attack on the devourer takes 1 from `count`: the character is healed
 * `unrestorable` / `count` of its Max HP and both effects shrink by 1 / `count`. At 0, at the devourer's Weakness Break or its defeat:
 * the closer (the attacker, breaker or killer) gains flat ATK `reward.ratio` x the stolen ATK for `reward.turns` turns; the character's
 * defeat ends it with no reward.
 */
export interface Devour {
  kind: 'devour'
  skill: string
  instead: string
  atkLoss: { ratio: number, max: number }
  unrestorable: number
  count: number
  selfAtk: number
  reward: { ratio: number, turns: number }
  source?: string
}

/**
 * Reactions to an Aha Instant (MoC 1037's Rocking Rebel; src/battle/ahaReaction.ts). `charge`: while it charges (after `attack`, before
 * `release`) an Aha Instant's start cancels the charge: the player team gains `punchline` Punchline, it takes +`dmgTaken` DMG for
 * `turns` of its turns, and its turns go on with `then` and its pattern from step `resumeAt` (`restartOneMore`: its OneMorePerTurn
 * back); a Weakness Break during the charge cancels it the same way, without the bonus. `hype`: `attack` gives the other enemies SPD
 * +`spdPct` for `spdTurns` turns; after any Aha Instant since its last `attack` (Frenzied Rendition) it instead deals `frenzied.hpRatio`
 * x its Max HP as `frenzied.element` DMG (`frenzied.toughness` Toughness through a Weakness) to each other enemy and the player team
 * gains `frenzied.punchline` Punchline.
 */
export interface AhaReaction {
  kind: 'aha-reaction'
  charge?: { attack: string, release: string, punchline: number, dmgTaken: number, turns: number, then: string[], resumeAt: number, restartOneMore: boolean }
  hype?: { attack: string, spdPct: number, spdTurns: number, frenzied: { hpRatio: number, element: Element, toughness: number, punchline: number } }
  source?: string
}

/**
 * An enemy's Reverberation on itself (MoC 1037's Furiae Warrior at 0 War Armor; src/battle/selfReverberation.ts): its `attack` with no
 * War Armor layer left gives it Reverberation for `turns` of its turns; the next ally attack on it turns it into Shake: its next turn
 * is lost and its action is delayed by `delay`.
 */
export interface SelfReverberation {
  kind: 'self-reverberation'
  attack: string
  turns: number
  delay: number
  source?: string
}

export type EnemyInteraction = SelfReverberation | AhaReaction | Devour | AllyDots | SummonDefeated | SuperArmor | Barrier | SummonTimer | LinkedSummons | PartBroken | WeaknessFromSummons | ChargeState | Retaliation | NegativeHp |
  PhaseSummons | TallyState | StackCounter | DmgTakenReduction | ImmunityFromSummons | SkillSummons | TimedVulnerability | KillCountVulnerability | WeaknessCountDmg | EnemyCountAura | LayeredReduction | AllyHelper |
  SkillState | CountProtection | MarkedSummons | DeathBlast | DeathPunchline | LeavesOnTurn | ClearSummons | TauntSummons | SelfShield | RageState | WarArmor | FirstHitCharm | KillerBuff | RevengeAction |
  Untargetable | TurnLink | PairedSummons | AbsorbSummons | DeathSplit | FamilyAssist | AllyMark | BreakRotation | StackShield | OwnerAttackInsert | AllyCorrosion | SwarmState

/** The game behaviour flags a `war-armor` refill may name that the engine checks (Weakness Broken, crowd control, a disabled action). */
export const WAR_ARMOR_REFILL_FLAGS: readonly string[] = ['Break', 'STAT_CTRL', 'DisableAction']

const ELEMENTS: readonly Element[] = ['Physical', 'Fire', 'Ice', 'Lightning', 'Wind', 'Quantum', 'Imaginary']
const element = (x: unknown): Element | undefined =>
  typeof x === 'string' ? ELEMENTS.find((e) => e.toLowerCase() === x.toLowerCase()) : undefined

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined)

/**
 * Reads an enemy's `interactions` (stage file). A problem with a known kind is a file error; an unknown kind, or one the generator
 * marks `modelled: false`, becomes an `unmodelled` line (a run warning) with its text. `readings` gets one info line per entry.
 */
export function parseInteractions(
  key: string,
  at: string,
  list: unknown,
  problems: string[],
  unmodelled: string[],
  readings: string[],
): EnemyInteraction[] {
  if (list === undefined) return []
  if (!Array.isArray(list)) {
    problems.push(`${at}.interactions must be a list`)
    return []
  }
  const out: EnemyInteraction[] = []
  list.forEach((raw, i) => {
    const where = `${at}.interactions[${i}]`
    if (!isRecord(raw) || typeof raw.kind !== 'string') {
      problems.push(`${where} must be an object with a kind`)
      return
    }
    const source = typeof raw.source === 'string' ? raw.source : undefined
    const text = typeof raw.text === 'string' ? raw.text : raw.kind
    if (raw.modelled === false) {
      unmodelled.push(`${key}: ${text}${source !== undefined ? ` (${source})` : ''}`)
      return
    }
    const need = (field: string, min = 0): number => {
      const v = num(raw[field])
      if (v === undefined || v < min) problems.push(`${where}.${field} must be a number, ${min} or more`)
      return v ?? 0
    }
    const src = source !== undefined ? { source } : {}
    switch (raw.kind) {
      case 'summon-defeated': {
        const summons = Array.isArray(raw.summons) ? raw.summons.filter((s): s is string => typeof s === 'string') : []
        const hpLoss = num(raw.hp_loss)
        const toughness = num(raw.toughness)
        if (hpLoss === undefined && toughness === undefined) problems.push(`${where}: a summon-defeated entry needs hp_loss or toughness`)
        if ((hpLoss !== undefined && hpLoss < 0) || (toughness !== undefined && toughness < 0)) problems.push(`${where}: hp_loss and toughness must not be negative`)
        out.push({ kind: 'summon-defeated', summons, ...(hpLoss !== undefined && { hpLoss }), ...(toughness !== undefined && { toughness }), ...(raw.unless_broken === true && { unlessBroken: true }), ...src })
        readings.push(`${key}: when ${summons.length > 0 ? summons.join(' / ') : 'one of its summons'} is defeated it loses ` +
          [hpLoss !== undefined ? `${round(hpLoss * 100)}% of its Max HP` : '', toughness !== undefined ? `${toughness} Toughness (${round(toughness / 3)} on the bar)${raw.unless_broken === true ? ' unless it is Weakness Broken' : ''}` : '']
            .filter(Boolean).join(' and '))
        break
      }
      case 'super-armor': {
        const e: SuperArmor = {
          kind: 'super-armor', dmgReduction: need('dmg_reduction'), breakDelay: need('break_delay'), brokenDmgTaken: need('broken_dmg_taken'),
          breakSelfDamage: need('break_self_damage'), ...(raw.follows_summoner === true && { followsSummoner: true }), ...src,
        }
        if (e.dmgReduction >= 1) problems.push(`${where}.dmg_reduction must be below 1`)
        out.push(e)
        readings.push(e.followsSummoner === true
          ? `${key}: DMG taken -${round(e.dmgReduction * 100)}% while its summoner is not Weakness Broken; while the summoner is broken it is broken too ` +
            `and takes +${round(e.brokenDmgTaken * 100)}% DMG`
          : `${key}: DMG taken -${round(e.dmgReduction * 100)}% while not Weakness Broken; on a break +${round(e.breakDelay * 100)}% action delay, ` +
            `-${round(e.breakSelfDamage * 100)}% of its Max HP, and +${round(e.brokenDmgTaken * 100)}% DMG taken while broken`)
        break
      }
      case 'linked-summons': {
        const list = Array.isArray(raw.summons) ? raw.summons : []
        const summons = list.flatMap((s, j) => {
          if (isRecord(s) && typeof s.key === 'string' && (s.place === 'before' || s.place === 'after')) return [{ key: s.key, place: s.place as 'before' | 'after' }]
          problems.push(`${where}.summons[${j}] must be { key, place: "before" | "after" }`)
          return []
        })
        if (summons.length === 0) problems.push(`${where}.summons must list at least one summon`)
        const e: LinkedSummons = { kind: 'linked-summons', summons, sharedHp: raw.shared_hp === true, ...(raw.follows_phase === true && { followsPhase: true }), ...src }
        out.push(e)
        readings.push(`${key}: ${summons.map((s) => `${s.key} (${s.place} it)`).join(' and ')} stand on the field from the start` +
          `${e.sharedHp ? '; they share its HP (a hit on one takes its HP), never die of damage and leave with it' : ''}` +
          `${e.followsPhase === true ? '; each enters its next phase when this enemy does' : ''}`)
        break
      }
      case 'part-broken': {
        const heal = raw.state_heal === undefined && raw.state_heal_overloaded === undefined
          ? undefined
          : { other: need('state_heal'), overloaded: need('state_heal_overloaded') }
        const e: PartBroken = { kind: 'part-broken', toughness: need('toughness'), hpLoss: need('hp_loss'), ...(heal !== undefined && { stateHeal: heal }), ...src }
        out.push(e)
        readings.push(`${key}: when it is Weakness Broken while its summoner is not, the summoner loses ${e.toughness} Toughness (${round(e.toughness / 3)} on ` +
          `the bar, through Toughness Protection) and ${round(e.hpLoss * 100)}% of its Max HP after the action` +
          (heal !== undefined ? `; while the summoner is in its charge state, every ally first restores ${round(heal.overloaded * 100)}% of its Max HP if below 0 HP, else ${round(heal.other * 100)}%` : ''))
        break
      }
      case 'weakness-from-summons': {
        const own = Array.isArray(raw.own) ? raw.own.map(element) : undefined
        if (own === undefined || own.some((x) => x === undefined)) problems.push(`${where}.own must be a list of elements`)
        const e: WeaknessFromSummons = { kind: 'weakness-from-summons', own: (own ?? []).filter((x): x is Element => x !== undefined), ...src }
        out.push(e)
        readings.push(`${key}: its own Weakness is ${e.own.length > 0 ? e.own.join(' / ') : 'none'}; a Weakness Broken summon lends its Weakness to it and ` +
          'to its other summons until the break ends')
        break
      }
      case 'charge-state': {
        const e: ChargeState = {
          kind: 'charge-state', dmgReduction: need('dmg_reduction'), toughnessProtection: raw.toughness_protection === true, fill: need('fill'),
          counter: need('counter'), emptyHpLoss: need('empty_hp_loss'), actionDelay: need('action_delay'),
          ...(typeof raw.enter_attack === 'string' && { enterAttack: raw.enter_attack }),
          ...(raw.counter_heal !== undefined && { counterHeal: need('counter_heal') }), ...src,
        }
        if (raw.state_ai !== undefined) {
          const ai = isRecord(raw.state_ai) ? raw.state_ai : {}
          if (!isRecord(raw.state_ai)) problems.push(`${where}.state_ai must be an object`)
          const id = (k: string): string | undefined => {
            if (ai[k] === undefined) return undefined
            if (typeof ai[k] !== 'string') problems.push(`${where}.state_ai.${k} must be an attack id`)
            return typeof ai[k] === 'string' ? ai[k] : undefined
          }
          const rotations = ai.rotations === undefined ? undefined : Array.isArray(ai.rotations)
            ? ai.rotations.map((r, i) => {
              const ids = (x: unknown): x is string[] => Array.isArray(x) && x.every((y) => typeof y === 'string')
              const ok = isRecord(r) && Number.isInteger(r.phase) && ids(r.pattern) && r.pattern.length > 0 && (r.alone === undefined || ids(r.alone))
              if (!ok) problems.push(`${where}.state_ai.rotations[${i}] must be {phase, pattern: [attack ids], alone?: [attack ids]}`)
              if (!ok) return undefined
              const alone = r.alone as string[] | undefined
              if (alone?.some((x) => !(r.pattern as string[]).includes(x)) === true) problems.push(`${where}.state_ai.rotations[${i}].alone must be steps of its pattern`)
              return { phase: r.phase as number, pattern: r.pattern as string[], ...(alone !== undefined && alone.length > 0 && { alone }) }
            }).filter((r): r is { phase: number, pattern: string[], alone?: string[] } => r !== undefined)
            : (problems.push(`${where}.state_ai.rotations must be a list`), undefined)
          const ratio = (k: string): number | undefined => {
            const v = ai[k] === undefined ? undefined : num(ai[k])
            if (ai[k] !== undefined && !(v !== undefined && v > 0)) problems.push(`${where}.state_ai.${k} must be above 0`)
            return v !== undefined && v > 0 ? v : undefined
          }
          const spd = ratio('spd')
          const spdPerTurn = ratio('spd_per_turn')
          const restoreAttack = id('restore_attack')
          const summonsAttack = id('summons_attack')
          e.stateAi = {
            ...(rotations !== undefined && { rotations }), ...(restoreAttack !== undefined && { restoreAttack }),
            ...(summonsAttack !== undefined && { summonsAttack }), ...(spd !== undefined && { spd }), ...(spdPerTurn !== undefined && { spdPerTurn }),
          }
        }
        if (e.dmgReduction >= 1) problems.push(`${where}.dmg_reduction must be below 1`)
        if (!(e.fill > 0)) problems.push(`${where}.fill must be above 0`)
        out.push(e)
        const ai = e.stateAi
        if (ai !== undefined) {
          readings.push(`${key}: in its state ${[
            ...(ai.rotations ?? []).map((r) => `in phase ${r.phase} it uses (${r.pattern.join(' ')}) from the entry${r.alone !== undefined ? `, without its per-turn extra action in a turn of ${r.alone.join(' / ')}` : ''}`),
            ...(ai.restoreAttack !== undefined ? [`its per-turn extra action is ${ai.restoreAttack} (its linked summons' breaks end, they act at once) every other time one of them is Weakness Broken`] : []),
            ...(ai.summonsAttack !== undefined ? [`its linked summons use ${ai.summonsAttack} until its break ends (their breaks end at the entry)`] : []),
            ...(ai.spd !== undefined ? [`SPD +${round(ai.spd * 100)}%${ai.spdPerTurn !== undefined ? `, +${round(ai.spdPerTurn * 100)}% more at the end of each of its turns` : ''}`] : []),
          ].join('; ')}`)
        }
        readings.push(`${key}: while charging DMG taken -${round(e.dmgReduction * 100)}%${e.toughnessProtection ? ' and Toughness Protection' : ''}; ` +
          `allies' HP loss fills a gauge by ${round(e.fill * 100)}% of the share of Max HP lost; full: after the action the protections go and a ` +
          `counter of ${round(e.counter * 100)}% of its Max HP is lowered by DMG on it and its linked summons; at 0 it is Weakness Broken and ` +
          `loses ${round(e.emptyHpLoss * 100)}% of its Max HP${e.actionDelay > 0 ? `; entering the state sets its action gauge to ${round(e.actionDelay)} full gauges` : ''}` +
          (e.counterHeal !== undefined ? `; each attack heals every ally ${round(e.counterHeal * 100)}% of its Max HP x the share of the counter it took` : ''))
        break
      }
      case 'retaliation': {
        const w = raw.while ?? 'always'
        const on = raw.on ?? 'self'
        if (w !== 'always' && w !== 'charging') problems.push(`${where}.while must be "always" or "charging"`)
        if (on !== 'self' && on !== 'linked-summons') problems.push(`${where}.on must be "self" or "linked-summons"`)
        if (raw.fixed !== undefined && typeof raw.fixed !== 'boolean') problems.push(`${where}.fixed must be true or false`)
        const e: Retaliation = {
          kind: 'retaliation', damage: need('damage'), on: on === 'linked-summons' ? 'linked-summons' : 'self', while: w === 'charging' ? 'charging' : 'always',
          ...(raw.fixed === true && { fixed: true }), ...src,
        }
        out.push(e)
        readings.push(`${key}: each ally attack that hits ${e.on === 'self' ? 'it' : 'one of its linked summons'} costs the attacker ${round(e.damage)} DMG ${e.fixed === true ? '(fixed: not mitigated, past shields)' : '(mitigated)'}${e.while === 'charging' ? ' while it charges' : ''}`)
        break
      }
      case 'negative-hp': {
        const e: NegativeHp = {
          kind: 'negative-hp', turns: need('turns'), dmgDown: need('dmg_down'), breakDown: num(raw.break_down) ?? 0,
          ...(typeof raw.fatal_attack === 'string' && { fatalAttack: raw.fatal_attack }), ...src,
        }
        if (raw.fatal_attack !== undefined && typeof raw.fatal_attack !== 'string') problems.push(`${where}.fatal_attack must be an attack id`)
        if (e.dmgDown > 1) problems.push(`${where}.dmg_down must be 1 or less`)
        out.push(e)
        readings.push(`${key}: allies' HP can go below 0 without falling; below 0 they deal ${round(e.dmgDown * 100)}% less DMG, -${round(e.breakDown * 100)}% Break Efficiency, and fall at the start of their turn ` +
          `after ${round(e.turns)} turns still below 0${e.fatalAttack !== undefined ? `; its ${e.fatalAttack} downs every ally below 0 HP` : ''}`)
        break
      }
      case 'barrier': {
        const t = isRecord(raw.timer) ? raw.timer : undefined
        const timer: BarrierTimer | undefined = t === undefined ? undefined : {
          spd: num(t.spd) ?? 0, initialGauge: num(t.initial_gauge) ?? 1, base: num(t.base) ?? 0, perCharge: num(t.per_charge) ?? 0,
        }
        if (timer !== undefined && !(timer.spd > 0)) problems.push(`${where}.timer.spd must be above 0`)
        const e: Barrier = {
          kind: 'barrier', phase: need('phase', 1), threshold: need('threshold'), hpFloor: need('hp_floor'), shield: need('shield'),
          reduction: need('reduction'), ...(raw.exempt === 'elation' && { exempt: 'elation' as const }), breakHpLoss: need('break_hp_loss'),
          breakDelay: need('break_delay'), ...(timer !== undefined && { timer }), ...src,
        }
        if (e.reduction >= 1) problems.push(`${where}.reduction must be below 1`)
        if (e.hpFloor > e.threshold) problems.push(`${where}: hp_floor must not be above threshold`)
        out.push(e)
        readings.push(`${key}: phase ${e.phase} barrier: HP cannot go below ${round(e.hpFloor * 100)}% until, after the action that takes it to ` +
          `${round(e.threshold * 100)}%, it gains a barrier of ${round(e.shield * 100)}% of its Max HP (hits x${round(1 - e.reduction, 4)}` +
          `${e.exempt === 'elation' ? ' except Elation DMG' : ''}, no Toughness loss); when the barrier is gone it loses ${round(e.breakHpLoss * 100)}% of its Max HP` +
          `${e.breakDelay > 0 ? ` and is delayed ${round(e.breakDelay * 100)}%` : ''}` +
          `${timer !== undefined ? `; a timer (SPD ${round(timer.spd)}) removes ${round(timer.base * 100)}% (+${round(timer.perCharge * 100)}% per summon defeated) of the barrier per turn` : ''}`)
        break
      }
      case 'summon-timer': {
        const fieldBelow = num(raw.field_below)
        const initialGauge = raw.initial_gauge === undefined ? undefined : num(raw.initial_gauge)
        if (raw.initial_gauge !== undefined && (initialGauge === undefined || initialGauge < 0)) problems.push(`${where}.initial_gauge must be a number, 0 or more`)
        if (raw.initial_gauge !== undefined && raw.acts_at_once !== false) problems.push(`${where}.initial_gauge needs acts_at_once: false`)
        const phases = raw.phases === undefined ? undefined : (Array.isArray(raw.phases) ? raw.phases : []).flatMap((p, j) => {
          const phase = isRecord(p) ? num(p.phase) : undefined
          const list = isRecord(p) && Array.isArray(p.summons) ? p.summons : undefined
          if (phase === undefined || !Number.isInteger(phase) || phase < 1 || list === undefined) {
            problems.push(`${where}.phases[${j}] must be { phase, summons: [{ keys, odds, delay }] }`)
            return []
          }
          const summons = list.flatMap((x, k) => {
            const keys = isRecord(x) && Array.isArray(x.keys) ? x.keys.filter((y): y is string => typeof y === 'string') : []
            const odds = isRecord(x) && Array.isArray(x.odds) ? x.odds.map(num) : []
            const delay = isRecord(x) ? num(x.delay) : undefined
            if (keys.length === 0 || odds.length !== keys.length || odds.some((o) => o === undefined || o < 0) || delay === undefined || delay < 0) {
              problems.push(`${where}.phases[${j}].summons[${k}] must be { keys, odds (one per key, 0 or more), delay (0 or more) }`)
              return []
            }
            return [{ keys, odds: odds as number[], delay }]
          })
          return [{ phase, summons }]
        })
        const e: SummonTimer = {
          kind: 'summon-timer', spd: need('spd'), count: need('count', 1), actsOnPhaseChange: raw.acts_on_phase_change === true,
          ...(raw.acts_at_once === false && { actsAtOnce: false }), ...(initialGauge !== undefined && { initialGauge }), ...(fieldBelow !== undefined && { fieldBelow }), ...(phases !== undefined && { phases }), ...src,
        }
        if (!(e.spd > 0)) problems.push(`${where}.spd must be above 0`)
        out.push(e)
        const per = phases === undefined
          ? `${e.count} of each of its summons per turn`
          : phases.map((p) => `in phase ${p.phase} ${p.summons.length} per turn (${p.summons.map((x) => `${x.keys.map((k, i) => `${k}${x.keys.length > 1 ? ` ${round(x.odds[i]! * 100)}%` : ''}`).join(' or ')}, first turn after ${round(x.delay * 100)}% of a gauge`).join('; ')})`).join(', ')
        readings.push(`${key}: a summon timer (SPD ${round(e.spd)}, ${e.actsAtOnce === false ? `first turn after ${e.initialGauge !== undefined ? `${round(e.initialGauge * 100)}% of a gauge` : 'a full gauge'}` : 'acts at once'}) brings ${per}` +
          `${fieldBelow !== undefined ? ` while its side has fewer than ${fieldBelow} units` : ''}${e.actsOnPhaseChange ? ', and acts at once again when it changes phase' : ''}`)
        break
      }
      case 'phase-summons': {
        const phases = (Array.isArray(raw.phases) ? raw.phases : []).flatMap((p, j) => {
          const list = isRecord(p) && Array.isArray(p.summons) ? p.summons : undefined
          const phase = isRecord(p) ? num(p.phase) : undefined
          if (list === undefined || phase === undefined || !Number.isInteger(phase) || phase < 1) {
            problems.push(`${where}.phases[${j}] must be { phase, summons: [{ key, delay }] }`)
            return []
          }
          const summons = list.flatMap((s, k) => {
            const delay = isRecord(s) ? num(s.delay) : undefined
            if (isRecord(s) && typeof s.key === 'string' && delay !== undefined && delay >= 0) return [{ key: s.key, delay }]
            problems.push(`${where}.phases[${j}].summons[${k}] must be { key, delay (0 or more) }`)
            return []
          })
          return [{ phase, summons }]
        })
        if (phases.length === 0) problems.push(`${where}.phases must list at least one phase`)
        const e: PhaseSummons = { kind: 'phase-summons', phases, replace: raw.replace === true, enterState: raw.enter_state === true, ...src }
        out.push(e)
        readings.push(`${key}: ${phases.map((p) => `at the start of phase ${p.phase} it summons ${p.summons.map((s) => `${s.key} (first turn after ${round(s.delay)} gauge)`).join(', ')}`).join('; ')}` +
          `${e.replace ? '; the ones it brought before leave first' : ''}${e.enterState ? '; they enter their tally state at once' : ''}`)
        break
      }
      case 'skill-summons': {
        const skill = typeof raw.skill === 'string' ? raw.skill : undefined
        if (skill === undefined) problems.push(`${where}.skill must be an attack id`)
        const summons = (Array.isArray(raw.summons) ? raw.summons : []).flatMap((s, k) => {
          const delay = isRecord(s) ? num(s.delay) : undefined
          if (!(isRecord(s) && typeof s.key === 'string' && delay !== undefined && delay >= 0)) {
            problems.push(`${where}.summons[${k}] must be { key, delay (0 or more) }`)
            return []
          }
          const weaknesses = s.weaknesses === undefined ? undefined : Array.isArray(s.weaknesses) ? s.weaknesses.map(element) : undefined
          if (s.weaknesses !== undefined && (weaknesses === undefined || weaknesses.some((x) => x === undefined))) problems.push(`${where}.summons[${k}].weaknesses must be a list of elements`)
          const resDown = s.res_down === undefined ? undefined : num(s.res_down)
          if (s.res_down !== undefined && (resDown === undefined || resDown < 0 || resDown > 1)) problems.push(`${where}.summons[${k}].res_down must be a number from 0 to 1`)
          if (resDown !== undefined && weaknesses === undefined) problems.push(`${where}.summons[${k}].res_down needs its weaknesses`)
          const slot = s.slot === undefined ? undefined : num(s.slot)
          if (s.slot !== undefined && (slot === undefined || !Number.isInteger(slot) || slot < 1)) problems.push(`${where}.summons[${k}].slot must be a whole number, 1 or more`)
          return [{
            key: s.key, delay, ...(weaknesses !== undefined && { weaknesses: weaknesses.filter((x): x is Element => x !== undefined) }), ...(resDown !== undefined && resDown > 0 && { resDown }),
            ...(slot !== undefined && { slot }),
          }]
        })
        if (summons.length === 0) problems.push(`${where}.summons must list at least one summon`)
        const fieldBelow = raw.field_below === undefined ? undefined : num(raw.field_below)
        if (raw.field_below !== undefined && (fieldBelow === undefined || !Number.isInteger(fieldBelow) || fieldBelow < 1)) problems.push(`${where}.field_below must be a whole number, 1 or more`)
        const e: SkillSummons = { kind: 'skill-summons', skill: skill ?? '', summons, replace: raw.replace === true, ...(fieldBelow !== undefined && { fieldBelow }), ...src }
        out.push(e)
        readings.push(`${key}: each ${e.skill} summons ${summons.map((s) => `${s.key} (first turn after ${round(s.delay)} gauge${s.weaknesses !== undefined ? `; weak to ${s.weaknesses.join(' + ') || 'nothing'}${s.resDown !== undefined ? `, RES -${round(s.resDown * 100)}% to them` : ''}` : ''}${s.slot !== undefined ? `; line mark ${s.slot}` : ''})`).join(', ')}` +
          `${e.replace ? '; the ones it brought with it before leave first' : ''}${fieldBelow !== undefined ? `, only while fewer than ${fieldBelow} enemies stand` : ''}`)
        break
      }
      case 'taunt-summons': {
        if (typeof raw.skill !== 'string') problems.push(`${where}.skill must be an attack id`)
        if (typeof raw.summon_key !== 'string') problems.push(`${where}.summon_key must be a stage enemy key`)
        const resDown = num(raw.res_down ?? 0)
        if (resDown === undefined || resDown < 0 || resDown > 1) problems.push(`${where}.res_down must be a number from 0 to 1`)
        const e: TauntSummons = { kind: 'taunt-summons', skill: String(raw.skill ?? ''), summon: String(raw.summon_key ?? ''), resDown: resDown ?? 0, ...src }
        out.push(e)
        readings.push(`${key}: ${e.skill}: each standing ${e.summon} with line mark k taunts the character at party position k (that character's own single-target picks go to it while it stands); it becomes weak only to that character's Type${e.resDown > 0 ? `, RES -${round(e.resDown * 100)}% to it` : ''}`)
        break
      }
      case 'self-shield': {
        const ids = (f: string): string[] => (Array.isArray(raw[f]) ? (raw[f] as unknown[]).filter((x): x is string => typeof x === 'string') : [])
        const markedRatio = raw.marked_ratio === undefined ? undefined : num(raw.marked_ratio)
        if (raw.marked_ratio !== undefined && (markedRatio === undefined || markedRatio < 0)) problems.push(`${where}.marked_ratio must be a number, 0 or more`)
        const e: SelfShield = { kind: 'self-shield', onAttacks: ids('on_attacks'), onSummonerAttacks: ids('on_summoner_attacks'), ratio: need('ratio'), ...(markedRatio !== undefined && { markedRatio }), ...src }
        if (e.onAttacks.length + e.onSummonerAttacks.length === 0) problems.push(`${where} needs on_attacks or on_summoner_attacks`)
        out.push(e)
        readings.push(`${key}: after ${[...e.onAttacks, ...e.onSummonerAttacks.map((a) => `its summoner's ${a}`)].join(', ')} it has a Shield of ${round(e.ratio * 100)}% of its Max HP` +
          `${e.markedRatio !== undefined ? ` (${round(e.markedRatio * 100)}% with its summoner's mark)` : ''}, replacing the last one; it takes damage before HP`)
        break
      }
      case 'tally-state': {
        const immune = Array.isArray(raw.immune) ? raw.immune.map(element) : undefined
        if (immune === undefined || immune.some((x) => x === undefined)) problems.push(`${where}.immune must be a list of elements`)
        const ids = (field: string): string[] => {
          const v = raw[field]
          if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v as string[]
          problems.push(`${where}.${field} must be a list of attack ids`)
          return []
        }
        const scope = raw.enter_scope ?? 'self'
        if (scope !== 'self' && scope !== 'all') problems.push(`${where}.enter_scope must be "self" or "all"`)
        if (typeof raw.entered_by !== 'string') problems.push(`${where}.entered_by must be an attack id`)
        const e: TallyState = {
          kind: 'tally-state', immune: (immune ?? []).filter((x): x is Element => x !== undefined), dmgReduction: need('dmg_reduction'),
          toughnessProtection: raw.toughness_protection === true, count: need('count'), perAttack: need('per_attack'),
          perElationAttack: need('per_elation_attack'), enteredBy: typeof raw.entered_by === 'string' ? raw.entered_by : '',
          enterScope: scope === 'all' ? 'all' : 'self', exitHpLoss: need('exit_hp_loss'), exitActionGauge: need('exit_action_gauge'),
          debuffTurns: need('debuff_turns'), debuffDmgTaken: need('debuff_dmg_taken'), debuffResDown: need('debuff_res_down'),
          statePattern: ids('state_pattern'), exitRotation: ids('exit_rotation'),
          ...(typeof raw.exited_by === 'string' && { exitedBy: raw.exited_by }), ...src,
        }
        if (!(e.count > 0)) problems.push(`${where}.count must be above 0`)
        if (e.dmgReduction >= 1) problems.push(`${where}.dmg_reduction must be below 1`)
        out.push(e)
        readings.push(`${key}: in its tally state (entered by ${e.enteredBy}${e.enterScope === 'all' ? ', for every squad member not in it' : ''}) it takes no ` +
          `${e.immune.join(' / ')} DMG, DMG taken -${round(e.dmgReduction * 100)}%${e.toughnessProtection ? ', no Toughness loss' : ''}; it leaves after ` +
          `${round(e.count)} tallies (${round(e.perAttack)} per attack that hits it, ${round(e.perElationAttack)} with Elation DMG): -${round(e.exitHpLoss * 100)}% Max HP, ` +
          `+${round(e.debuffDmgTaken * 100)}% DMG taken and -${round(e.debuffResDown * 100)}% ${e.immune.join(' / ')} RES for ${round(e.debuffTurns)} turns, ` +
          `action gauge ${round(e.exitActionGauge)}, then ${e.exitRotation.join(', ')}; in the state it uses (${e.statePattern.join(' ')}) repeating`)
        break
      }
      case 'stack-counter': {
        const ids = ['entered_by', 'counter', 'release'].map((f) => {
          if (typeof raw[f] !== 'string') problems.push(`${where}.${f} must be an attack id`)
          return typeof raw[f] === 'string' ? raw[f] as string : ''
        })
        const e: StackCounter = {
          kind: 'stack-counter', enteredBy: ids[0]!, stacks: need('stacks', 1), counter: ids[1]!, release: ids[2]!,
          restartsExtraActions: raw.restarts_extra_actions === true, ...src,
        }
        out.push(e)
        readings.push(`${key}: ${e.enteredBy} gives it ${round(e.stacks)} stacks; while it holds any (not Weakness Broken or Frozen), the first attack of each ` +
          `ally that hits it in a turn makes it use ${e.counter} at once (one stack); at 0 stacks or a break the state ends and ${e.release} is skipped` +
          `${e.restartsExtraActions ? ', and its extra action every turn comes back' : ''}`)
        break
      }
      case 'dmg-taken-reduction': {
        const types = raw.attack_types === 'all' ? ['all']
          : Array.isArray(raw.attack_types) ? raw.attack_types.filter((x): x is string => typeof x === 'string' && x !== 'all') : []
        if (types.length === 0) problems.push(`${where}.attack_types must list the game's AttackTypes or be "all"`)
        const dmgDealt = raw.dmg_dealt === undefined ? undefined : need('dmg_dealt')
        let dispel: DmgTakenReduction['dispel']
        if (raw.dispel !== undefined) {
          const d = raw.dispel
          const punchline = isRecord(d) ? num(d.punchline) : undefined
          if (!isRecord(d) || typeof d.modifier !== 'string' || (d.elation_dmg !== true && punchline === undefined) ||
            (d.punchline !== undefined && !(punchline !== undefined && punchline > 0))) {
            problems.push(`${where}.dispel must be { modifier, elation_dmg: true and / or punchline > 0 }`)
          } else dispel = { elationDmg: d.elation_dmg === true, ...(punchline !== undefined && { punchline }), modifier: d.modifier }
        }
        const e: DmgTakenReduction = {
          kind: 'dmg-taken-reduction', reduction: need('reduction'), attackTypes: types,
          ...(dmgDealt !== undefined && { dmgDealt }), ...(dispel !== undefined && { dispel }), ...src,
        }
        if (e.reduction >= 1) problems.push(`${where}.reduction must be below 1`)
        out.push(e)
        readings.push(`${key}: DMG taken -${round(e.reduction * 100)}% from ${types[0] === 'all' ? 'every hit' : `${types.join(' / ')} attacks`} (a separate multiplier)` +
          (dmgDealt !== undefined ? `, its DMG dealt +${round(dmgDealt * 100)}%` : '') +
          (dispel !== undefined ? `; dispelled after an action ${[dispel.elationDmg ? 'in which Elation DMG hit it' : '', dispel.punchline !== undefined ? `in which the team gained Punchline to ${round(dispel.punchline)} or more` : ''].filter(Boolean).join(' or ')}` : ''))
        break
      }
      case 'immunity-from-summons': {
        const e: ImmunityFromSummons = { kind: 'immunity-from-summons', toughnessProtection: raw.toughness_protection === true, ...src }
        out.push(e)
        readings.push(`${key}: while one of its summons is in its tally state it takes no DMG of that summon's immune Type${e.toughnessProtection ? ' and its Toughness cannot be reduced (Weakness Protected)' : ''}`)
        break
      }
      case 'timed-vulnerability': {
        const e: TimedVulnerability = { kind: 'timed-vulnerability', first: need('first'), interval: need('interval'), maxLayers: need('max_layers'), perLayer: need('per_layer'), ...src }
        if (!(e.interval > 0)) problems.push(`${where}.interval must be above 0`)
        out.push(e)
        readings.push(`${key}: while it stands every enemy takes +${round(e.perLayer * 100)}% DMG per layer: the first ${round(e.first)} AV after each of its phases starts, ` +
          `one more every ${round(e.interval)} AV, at most ${round(e.maxLayers)}; reset at its phase change`)
        break
      }
      case 'weakness-count-dmg': {
        const e: WeaknessCountDmg = { kind: 'weakness-count-dmg', base: need('base'), perWeakness: need('per_weakness'), summons: raw.summons === true, ...src }
        out.push(e)
        readings.push(`${key}${e.summons ? ' and its summons' : ''}: DMG taken -${round(e.base * 100)}%, ${round(e.perWeakness * 100)}% less per Weakness Type it has now (below 0: DMG taken up)`)
        break
      }
      case 'enemy-count-aura': {
        const e: EnemyCountAura = { kind: 'enemy-count-aura', dmgReduction: need('dmg_reduction'), dmgDealt: need('dmg_dealt'), maxLayers: need('max_layers'), ...src }
        out.push(e)
        readings.push(`${key}: per other enemy on the field (at most ${round(e.maxLayers)}) every enemy takes ${round(e.dmgReduction * 100)}% less DMG and deals ${round(e.dmgDealt * 100)}% more`)
        break
      }
      case 'layered-reduction': {
        const phases = (Array.isArray(raw.phases) ? raw.phases : []).flatMap((p, j) => {
          const phase = isRecord(p) ? num(p.phase) : undefined
          const layers = isRecord(p) ? num(p.layers) : undefined
          const perLayer = isRecord(p) ? num(p.per_layer) : undefined
          if (phase === undefined || layers === undefined || perLayer === undefined || layers * perLayer >= 1) {
            problems.push(`${where}.phases[${j}] must be { phase, layers, per_layer } with layers x per_layer below 1`)
            return []
          }
          return [{ phase, layers, perLayer }]
        })
        if (typeof raw.entered_by !== 'string') problems.push(`${where}.entered_by must be an attack id`)
        const e: LayeredReduction = {
          kind: 'layered-reduction', enteredBy: typeof raw.entered_by === 'string' ? raw.entered_by : '', onPhaseChange: raw.on_phase_change === true, phases,
          dmgDealt: need('dmg_dealt'), emptyTrueDmg: need('empty_true_dmg'), ...src,
        }
        out.push(e)
        readings.push(`${key}: ${e.enteredBy}${e.onPhaseChange ? ' (and each phase change)' : ''} gives it ${phases.map((p) => `${p.layers} x -${round(p.perLayer * 100)}% DMG taken in phase ${p.phase}`).join(', ')} ` +
          `and DMG dealt +${round(e.dmgDealt * 100)}%; only the ally helper removes layers; the last one gone: -${round(e.emptyTrueDmg * 100)}% of its Max HP`)
        break
      }
      case 'ally-helper': {
        const b = isRecord(raw.basic) ? raw.basic : {}
        const h = isRecord(raw.enhanced) ? raw.enhanced : {}
        const n = (o: Record<string, unknown>, f: string, w: string): number => {
          const v = num(o[f])
          if (v === undefined || v < 0) problems.push(`${where}.${w}.${f} must be a number, 0 or more`)
          return v ?? 0
        }
        const el = element(raw.element)
        if (el === undefined) problems.push(`${where}.element must be an element`)
        const e: AllyHelper = {
          kind: 'ally-helper', name: typeof raw.name === 'string' ? raw.name : 'ally helper', spd: need('spd'), maxHp: need('max_hp'), initialGauge: need('initial_gauge'),
          element: el ?? 'Physical', threshold: need('threshold'), perPunchline: need('per_punchline'), onSummonDefeated: need('on_summon_defeated'),
          basic: { hpMultiplier: n(b, 'hp_multiplier', 'basic'), toughness: n(b, 'toughness', 'basic'), punchline: n(b, 'punchline', 'basic') },
          enhanced: { hpMultiplier: n(h, 'hp_multiplier', 'enhanced'), trueDmgMaxHp: n(h, 'true_dmg_max_hp', 'enhanced'), toughness: n(h, 'toughness', 'enhanced'), forced: h.forced === true },
          ...(raw.with_timer === true && { withTimer: true }),
          ...src,
        }
        if (!(e.spd > 0) || !(e.threshold > 0)) problems.push(`${where}: spd and threshold must be above 0`)
        out.push(e)
        readings.push(`${key}: brings${e.withTimer === true ? ' at its summon timer\'s first turn' : ''} the ally "${e.name}" (SPD ${round(e.spd)}, Max HP ${round(e.maxHp)}): +${round(e.perPunchline)} Charge per Punchline, +${round(e.onSummonDefeated)} when an ally ` +
          `defeats one of its summons; at ${round(e.threshold)} an extra turn and an Enhanced attack on it (${round(e.enhanced.toughness)} Toughness${e.enhanced.forced ? ' through Weakness Protected' : ' if weak to its Type'}, ` +
          `True DMG ${round(e.enhanced.trueDmgMaxHp * 100, 3)}% of its Max HP, one Steam Wash layer); else a basic attack (${round(e.basic.toughness)} Toughness, +${round(e.basic.punchline)} Punchline)`)
        break
      }
      case 'skill-state': {
        const states = (Array.isArray(raw.states) ? raw.states : []).flatMap((s, j) => {
          if (!isRecord(s) || typeof s.by !== 'string') {
            problems.push(`${where}.states[${j}] must be { by, name, dmg_reduction?, dmg_dealt?, spd_pct? }`)
            return []
          }
          const dmgReduction = num(s.dmg_reduction) ?? 0
          if (dmgReduction >= 1) problems.push(`${where}.states[${j}].dmg_reduction must be below 1`)
          return [{ by: s.by, name: typeof s.name === 'string' ? s.name : s.by, dmgReduction, dmgDealt: num(s.dmg_dealt) ?? 0, spdPct: num(s.spd_pct) ?? 0 }]
        })
        const endsOn = Array.isArray(raw.ends_on) ? raw.ends_on.filter((x): x is string => typeof x === 'string') : []
        const e: SkillState = { kind: 'skill-state', states, endsOn, endsOnBreak: raw.ends_on_break === true, ...src }
        out.push(e)
        readings.push(`${key}: states by attack: ${states.map((s) => `${s.by} "${s.name}" (DMG taken -${round(s.dmgReduction * 100)}%, DMG dealt +${round(s.dmgDealt * 100)}%, SPD +${round(s.spdPct * 100)}%)`).join('; ')}` +
          `; ends with ${[...endsOn, ...(e.endsOnBreak ? ['a Weakness Break'] : [])].join(' / ') || 'the next state'}`)
        break
      }
      case 'count-protection': {
        if (typeof raw.entered_by !== 'string') problems.push(`${where}.entered_by must be an attack id`)
        const e: CountProtection = { kind: 'count-protection', enteredBy: typeof raw.entered_by === 'string' ? raw.entered_by : '', fieldAtLeast: need('field_at_least', 1), ...src }
        out.push(e)
        readings.push(`${key}: after ${e.enteredBy} it has Toughness Protection while ${round(e.fieldAtLeast)} or more enemies stand; it ends the first time fewer do`)
        break
      }
      case 'marked-summons': {
        const marks: Record<string, number> = {}
        if (isRecord(raw.marks)) for (const [k, v] of Object.entries(raw.marks)) { const x = num(v); if (x === undefined) problems.push(`${where}.marks.${k} must be a number`); else marks[k] = x }
        const phaseMarks = (Array.isArray(raw.phase_marks) ? raw.phase_marks : []).flatMap((p) => isRecord(p) && num(p.phase) !== undefined && num(p.count) !== undefined ? [{ phase: num(p.phase)!, count: num(p.count)! }] : [])
        const e: MarkedSummons = {
          kind: 'marked-summons', marks, phaseMarks, teamDmgPerKill: need('team_dmg_per_kill'), markedDmgDealt: num(raw.marked_dmg_dealt) ?? 0,
          collectedBy: Array.isArray(raw.collected_by) ? raw.collected_by.filter((x): x is string => typeof x === 'string') : [], ...src,
        }
        out.push(e)
        readings.push(`${key}: ${Object.entries(marks).map(([k, v]) => `${k} marks ${v < 0 ? 'all' : v}`).join(', ')} of its summons${phaseMarks.map((p) => ` (from phase ${p.phase}: ${p.count < 0 ? 'all' : p.count})`).join('')}; ` +
          `an ally defeating a marked one gives the team DMG +${round(e.teamDmgPerKill * 100)}% (stacking); ${e.collectedBy.join(' / ')} take the marks back`)
        break
      }
      case 'death-blast': {
        const el = element(raw.element)
        if (el === undefined) problems.push(`${where}.element must be an element`)
        let defDown: DeathBlast['defDown']
        if (raw.def_down !== undefined) {
          const d = isRecord(raw.def_down) ? raw.def_down : {}
          const f = (k: string): number => {
            const x = num(d[k])
            if (x === undefined || x < 0) problems.push(`${where}.def_down.${k} must be a number, 0 or more`)
            return x ?? 0
          }
          defDown = { chance: f('chance'), effectHitRate: f('effect_hit_rate'), value: f('value'), turns: f('turns') }
          if (defDown.value > 1) problems.push(`${where}.def_down.value must be at most 1`)
        }
        let dmgTakenUp: DeathBlast['dmgTakenUp']
        if (raw.dmg_taken_up !== undefined) {
          const d = isRecord(raw.dmg_taken_up) ? raw.dmg_taken_up : {}
          const f = (k: string): number => {
            const x = num(d[k])
            if (x === undefined || x < 0) problems.push(`${where}.dmg_taken_up.${k} must be a number, 0 or more`)
            return x ?? 0
          }
          dmgTakenUp = { perLayer: f('per_layer'), maxLayers: f('max_layers'), turns: f('turns') }
        }
        const e: DeathBlast = {
          kind: 'death-blast', element: el ?? 'Physical', hpRatio: need('hp_ratio'), toughness: need('toughness'),
          markedHpRatio: num(raw.marked_hp_ratio) ?? need('hp_ratio'), markedToughness: num(raw.marked_toughness) ?? need('toughness'),
          ...(defDown !== undefined && { defDown }), ...(dmgTakenUp !== undefined && { dmgTakenUp }), ...src,
        }
        out.push(e)
        readings.push(`${key}: defeated by damage it deals ${round(e.hpRatio * 100)}% of its Max HP as ${e.element} DMG and ${round(e.toughness)} Toughness (if weak) to every other enemy` +
          (e.markedHpRatio !== e.hpRatio || e.markedToughness !== e.toughness ? ` (${round(e.markedHpRatio * 100)}% / ${round(e.markedToughness)} when marked)` : '') +
          (defDown !== undefined ? `, then DEF -${round(defDown.value * 100)}% for ${round(defDown.turns)} turn(s) (base chance ${round(defDown.chance * 100)}%, effect hit rate ${round(defDown.effectHitRate * 100)}%)` : '') +
          (dmgTakenUp !== undefined ? `, then DMG taken +${round(dmgTakenUp.perLayer * 100)}% a layer (+1 per blast, at most ${dmgTakenUp.maxLayers}) for ${dmgTakenUp.turns} turn(s)` : ''))
        break
      }
      case 'death-punchline': {
        const tiers = (Array.isArray(raw.tiers) ? raw.tiers : []).flatMap((t, j) => {
          const punchline = isRecord(t) ? num(t.punchline) : undefined
          const below = isRecord(t) ? num(t.below) : undefined
          const b = isRecord(t) && isRecord(t.buff) ? t.buff : undefined
          const buffValue = b !== undefined ? num(b.value) : undefined
          if (punchline === undefined || punchline < 0 || (b !== undefined && (b.stat !== 'ELATION' || buffValue === undefined))) {
            problems.push(`${where}.tiers[${j}] must be { below?, punchline, buff?: { stat: 'ELATION', value } }`)
            return []
          }
          return [{ ...(below !== undefined && { below }), punchline, ...(buffValue !== undefined && { buff: { stat: 'ELATION' as const, value: buffValue } }) }]
        })
        if (tiers.length === 0 || tiers.slice(0, -1).some((t) => t.below === undefined) || tiers.at(-1)?.below !== undefined) {
          problems.push(`${where}.tiers must list tiers with \`below\` in order and a last one without`)
        }
        if (tiers.length > 1 && raw.ratio !== 'killing-attack-dmg/max-hp') problems.push(`${where}.ratio must be "killing-attack-dmg/max-hp" for more than one tier`)
        const e: DeathPunchline = {
          kind: 'death-punchline', ...(raw.ratio === 'killing-attack-dmg/max-hp' && { ratio: raw.ratio }), tiers, buffTurns: num(raw.buff_turns) ?? 0, ...src,
        }
        out.push(e)
        readings.push(`${key}: defeated by damage, the team gains ${tiers.map((t) => `${round(t.punchline)} Punchline` + (t.buff !== undefined ? ` and the killer Elation +${round(t.buff.value * 100)}%` : '') +
          (t.below !== undefined ? ` below ${round(t.below * 100)}%` : tiers.length > 1 ? ' otherwise' : '')).join('; ')}` +
          (e.ratio !== undefined ? ' (of its Max HP dealt by the killing action)' : '') + (e.buffTurns > 0 ? `; the buff lasts ${round(e.buffTurns)} turn(s) of the killer` : ''))
        break
      }
      case 'leaves-on-turn': {
        out.push({ kind: 'leaves-on-turn', ...src })
        readings.push(`${key}: leaves the field at its first turn`)
        break
      }
      case 'clear-summons': {
        const e: ClearSummons = {
          kind: 'clear-summons', onSkills: Array.isArray(raw.on_skills) ? raw.on_skills.filter((x): x is string => typeof x === 'string') : [],
          onBreak: raw.on_break === true, onPhaseChange: raw.on_phase_change === true,
          ...(Array.isArray(raw.summons) && { summons: raw.summons.filter((x): x is string => typeof x === 'string') }), ...src,
        }
        out.push(e)
        readings.push(`${key}: ${e.summons !== undefined ? e.summons.join(' / ') : 'its summons'} leave (no rewards) after ${[...e.onSkills, ...(e.onBreak ? ['the attack that breaks it'] : []), ...(e.onPhaseChange ? ['its phase change'] : [])].join(', ')}`)
        break
      }
      case 'rage-state': {
        const spdPct = Array.isArray(raw.spd_pct) ? raw.spd_pct.map(num) : []
        // `pattern`: one list of attack ids for every phase, or a list of them by phase (the last for later phases; MR3, 2026-12-13).
        const rawPattern: unknown[] = Array.isArray(raw.pattern) ? raw.pattern : []
        const byPhase = rawPattern.length > 0 && rawPattern.every(Array.isArray)
        const patterns = (byPhase ? rawPattern as unknown[][] : [rawPattern]).map((p) => p.filter((x): x is string => typeof x === 'string'))
        if (spdPct.length === 0 || spdPct.some((x) => x === undefined || x < 0)) problems.push(`${where}.spd_pct must be a list of numbers, 0 or more (one per phase)`)
        if (patterns.some((p, i) => p.length === 0 || p.length !== (byPhase ? (rawPattern[i] as unknown[]) : rawPattern).length)) {
          problems.push(`${where}.pattern must list its attacks in the rage (attack ids, or one list of them per phase)`)
        }
        let counter: RageState['counter']
        if (raw.counter !== undefined) {
          const c = isRecord(raw.counter) ? raw.counter : {}
          const z = isRecord(c.at_zero) ? c.at_zero : {}
          const n = (x: unknown, what: string, min = 0): number => {
            const v = num(x)
            if (v === undefined || v < min) problems.push(`${where}.counter.${what} must be a number, ${min} or more`)
            return v ?? 0
          }
          if (typeof c.attack !== 'string') problems.push(`${where}.counter.attack must name its attack`)
          counter = {
            start: n(c.start, 'start'), max: n(c.max, 'max', 1), perEnemyAttack: n(c.per_enemy_attack, 'per_enemy_attack'), perOwnAttack: n(c.per_own_attack, 'per_own_attack'),
            perAllyAttack: n(c.per_ally_attack, 'per_ally_attack'), attack: String(c.attack),
            atZero: { toughness: n(z.toughness, 'at_zero.toughness'), delay: n(z.delay, 'at_zero.delay'), reset: n(z.reset, 'at_zero.reset') },
          }
          if (counter.start > counter.max || counter.atZero.reset > counter.max) problems.push(`${where}.counter: start and at_zero.reset must not be above max`)
        }
        const e: RageState = {
          kind: 'rage-state', triggerAttacks: need('trigger_attacks', 1), spdPct: spdPct.map((x) => x ?? 0), patterns, countdownSpd: need('countdown_spd'),
          summonTimerAfterCountdown: need('summon_timer_after_countdown'), summonsExtraActions: need('summons_extra_actions'), ...(counter !== undefined && { counter }), ...src,
        }
        if (!(e.countdownSpd > 0)) problems.push(`${where}.countdown_spd must be above 0`)
        out.push(e)
        readings.push(`${key}: after the ${e.triggerAttacks}th enemy attack it enters its rage: acts at once, SPD +${e.spdPct.map((x) => `${round(x * 100)}%`).join(' / ')} (by phase), ` +
          `turns ${e.patterns.map((p) => p.join(', ')).join(' / ')}${e.patterns.length > 1 ? ' (by phase)' : ''}; its summons take ${e.summonsExtraActions} extra action(s) a turn; a countdown (SPD ${round(e.countdownSpd)}) ends it ` +
          `and its summon timer's next turn comes ${round(e.summonTimerAfterCountdown)} AV after the countdown's` +
          (counter !== undefined ? `; Irate ${counter.start} -> ${counter.max}: +${counter.perEnemyAttack} per enemy attack (+${counter.perOwnAttack} its own), -${counter.perAllyAttack} per ally attack; ` +
            `at ${counter.max} it uses ${counter.attack} at once; at 0 by an ally it loses ${counter.atZero.toughness} Toughness, is delayed ${round(counter.atZero.delay * 100)}% and Irate is ${counter.atZero.reset}` : ''))
        break
      }
      case 'kill-count-vulnerability': {
        const e: KillCountVulnerability = {
          kind: 'kill-count-vulnerability', count: need('count', 1), perLayer: need('per_layer'), maxLayers: need('max_layers', 1), turns: need('turns', 1),
          repeats: raw.repeats === true, ...src,
        }
        if (!Number.isInteger(e.count) || !Number.isInteger(e.maxLayers) || !Number.isInteger(e.turns)) problems.push(`${where}: count, max_layers and turns must be whole numbers`)
        out.push(e)
        readings.push(`${key}: while it stands, every ${e.count} defeats on its side${e.repeats ? '' : ' (once)'} give every enemy on the field a layer of DMG taken ` +
          `+${round(e.perLayer * 100)}% (at most ${e.maxLayers}) for ${e.turns} of its own turns`)
        break
      }
      case 'war-armor': {
        const el = element(raw.element)
        if (el === undefined) problems.push(`${where}.element must be an element`)
        const unless = Array.isArray(raw.refill_unless) ? raw.refill_unless.filter((x): x is string => typeof x === 'string') : []
        // The engine checks these three (Weakness Broken, Frozen / crowd control, a disabled action); another flag would be unchecked.
        for (const f of unless) if (!WAR_ARMOR_REFILL_FLAGS.includes(f)) problems.push(`${where}.refill_unless: the engine does not check "${f}"`)
        const e: WarArmor = {
          kind: 'war-armor', layers: need('layers', 1), dmgReduction: need('dmg_reduction'), energyRatio: need('energy_ratio'), energyScaled: raw.energy_scaled === true,
          destroyDelay: need('destroy_delay'), destroyDamage: need('destroy_damage'), afterDamage: need('after_damage'), element: el ?? 'Imaginary', refillUnless: unless, ...src,
        }
        if (!Number.isInteger(e.layers)) problems.push(`${where}.layers must be a whole number`)
        if (e.dmgReduction >= 1) problems.push(`${where}.dmg_reduction must be below 1`)
        out.push(e)
        readings.push(`${key}: War Armor, ${e.layers} layers (DMG taken -${round(e.dmgReduction * 100)}% while any is left), one lost after each ally attack that ` +
          `hits it; the attack that takes the last one: its attacker regenerates ${round(e.energyRatio * 100)}% of Max Energy${e.energyScaled ? ' (x (1 + ERR))' : ''}, ` +
          `it is delayed ${round(e.destroyDelay * 100)}% and takes ${round(e.destroyDamage * 100)}% of its Max HP as ${e.element} DMG; with no layer, ` +
          `${round(e.afterDamage * 100)}% per attack; full again at the end of its own turn (not if ${unless.join(' / ') || 'nothing'})`)
        break
      }
      case 'killer-buff': {
        const e: KillerBuff = {
          kind: 'killer-buff', spdPct: need('spd_pct'), dmg: need('dmg'), turns: need('turns', 1),
          ...(typeof raw.modifier === 'string' && { modifier: raw.modifier }), ...src,
        }
        if (!Number.isInteger(e.turns)) problems.push(`${where}.turns must be a whole number`)
        if (!(e.spdPct > 0 || e.dmg > 0)) problems.push(`${where}: a killer-buff needs spd_pct or dmg above 0`)
        out.push(e)
        readings.push(`${key}: defeated by an ally's hit, the killer gains SPD +${round(e.spdPct * 100)}% and DMG dealt +${round(e.dmg * 100)}% for ` +
          `${e.turns} of its own turns (a new kill replaces it)`)
        break
      }
      case 'revenge-action': {
        if (typeof raw.attack !== 'string' || raw.attack === '') {
          problems.push(`${where}: a revenge-action needs attack (one of its attack ids)`)
          break
        }
        const e: RevengeAction = { kind: 'revenge-action', attack: raw.attack, ...(typeof raw.modifier === 'string' && { modifier: raw.modifier }), ...src }
        out.push(e)
        readings.push(`${key}: another enemy defeated, one free holder acts at once with ${e.attack} (one at a time; called off by its Weakness Break or control)`)
        break
      }
      case 'first-hit-charm': {
        const unless = Array.isArray(raw.unless) ? raw.unless.filter((x): x is string => typeof x === 'string') : []
        // The engine checks the same three as for War Armor (Weakness Broken, Frozen / crowd control, a disabled action).
        for (const f of unless) if (!WAR_ARMOR_REFILL_FLAGS.includes(f)) problems.push(`${where}.unless: the engine does not check "${f}"`)
        const effects: CharmEffect[] = []
        const list = Array.isArray(raw.effects) ? raw.effects : []
        if (list.length === 0) problems.push(`${where}.effects must be a non-empty list`)
        list.forEach((x, j) => {
          const at = `${where}.effects[${j}]`
          const val = (r: Record<string, unknown>, f: string, min = 0): number => {
            const n = num(r[f])
            if (n === undefined || n < min) problems.push(`${at}.${f} must be a number, ${min} or more`)
            return n ?? 0
          }
          if (!isRecord(x)) { problems.push(`${at} must be an object`); return }
          const chance = val(x, 'chance')
          if (x.effect === 'atk-up') effects.push({ effect: 'atk-up', chance, value: val(x, 'value') })
          else if (x.effect === 'advance-enemies') effects.push({ effect: 'advance-enemies', chance, value: val(x, 'value') })
          else if (x.effect === 'stun-teammates') {
            const turns = val(x, 'turns', 1)
            if (!Number.isInteger(turns)) problems.push(`${at}.turns must be a whole number`)
            effects.push({ effect: 'stun-teammates', chance, delay: val(x, 'delay'), turns })
          } else problems.push(`${at}.effect must be atk-up, advance-enemies or stun-teammates`)
        })
        if (effects.reduce((t, x) => t + x.chance, 0) > 1 + 1e-9) problems.push(`${where}.effects: the chances sum above 1`)
        const e: FirstHitCharm = { kind: 'first-hit-charm', punchline: need('punchline'), unless, retriesOnAbort: raw.retries_on_abort === true, effects, ...src }
        out.push(e)
        const said = effects.map((x) => `${round(x.chance * 100)}%: ` + (x.effect === 'atk-up' ? `its ATK +${round(x.value * 100)}%`
          : x.effect === 'advance-enemies' ? `every enemy advanced ${round(x.value * 100)}%`
          : `the other enemies delayed ${round(x.delay * 100)}% and stunned for ${x.turns} turn(s)`))
        readings.push(`${key}: the first ally attack that hits it (not if ${unless.join(' / ') || 'nothing'}) gives the team ${e.punchline} Punchline and, after ` +
          `the action, one random effect (${said.join('; ')})${e.retriesOnAbort ? '; an aborted charm waits for the next attack' : ''}; priced at the chances ` +
          '(a stunned turn as one more full gauge of delay), drawn in the Monte Carlo option')
        break
      }
      case 'untargetable': {
        out.push({ kind: 'untargetable', ...src })
        readings.push(`${key}: not targetable and not in the line (no slot, not counted among the enemies standing); its wave is not cleared while it stands`)
        break
      }
      case 'turn-link': {
        const leader = typeof raw.leader === 'string' ? raw.leader : undefined
        if (leader === undefined) problems.push(`${where}.leader must be a stage enemy key`)
        const phases = (Array.isArray(raw.phases) ? raw.phases : []).flatMap((x, j) => {
          const r = isRecord(x) ? x : {}
          const phase = num(r.phase), every = num(r.every), first = num(r.first)
          const whole = (v: number | undefined): v is number => v !== undefined && Number.isInteger(v) && v >= 1
          if (whole(phase) && whole(every) && whole(first)) return [{ phase, every, first }]
          problems.push(`${where}.phases[${j}] must be { phase, every, first } (whole numbers, 1 or more)`)
          return []
        })
        if (phases.length === 0) problems.push(`${where}.phases must list at least one phase`)
        const e: TurnLink = { kind: 'turn-link', leader: leader ?? '', phases, ...src }
        out.push(e)
        readings.push(`${key}: no turns of its own; it acts right after ${e.leader}'s turns: ` +
          phases.map((p) => `phase ${p.phase}: after its turn ${p.first}${p.every > 1 ? `, then every ${p.every}th` : ' and every one after'}`).join('; '))
        break
      }
      case 'paired-summons': {
        const skill = typeof raw.skill === 'string' ? raw.skill : undefined
        const summon = typeof raw.summon_key === 'string' ? raw.summon_key : undefined
        if (skill === undefined || summon === undefined) problems.push(`${where} needs skill (an attack id) and summon_key (a stage enemy key)`)
        const hpRatioByPhase = (Array.isArray(raw.hp_ratio_by_phase) ? raw.hp_ratio_by_phase : []).flatMap((x, j) => {
          const r = isRecord(x) ? x : {}
          const phase = num(r.phase), ratio = num(r.ratio)
          if (phase !== undefined && Number.isInteger(phase) && phase >= 1 && ratio !== undefined && ratio > 0) return [{ phase, ratio }]
          problems.push(`${where}.hp_ratio_by_phase[${j}] must be { phase (a whole number), ratio (above 0) }`)
          return []
        })
        let mark: PairedSummons['mark']
        if (raw.mark !== undefined) {
          const m = isRecord(raw.mark) ? raw.mark : {}
          const dmgTaken = num(m.dmg_taken)
          if (typeof m.skill !== 'string' || typeof m.until !== 'string' || dmgTaken === undefined || dmgTaken < 0) {
            problems.push(`${where}.mark must be { skill, until (attack ids), dmg_taken (0 or more) }`)
          } else mark = { skill: m.skill, dmgTaken, until: m.until }
        }
        const e: PairedSummons = {
          kind: 'paired-summons', skill: skill ?? '', summon: summon ?? '', delay: need('delay'), hpRatioByPhase, pairDmgTaken: need('pair_dmg_taken'),
          ...(mark !== undefined && { mark }), ...(num(raw.unrestorable) !== undefined && { unrestorable: num(raw.unrestorable)! }), ...src,
        }
        if (e.unrestorable !== undefined && !(e.unrestorable >= 0 && e.unrestorable <= 1)) problems.push(`${where}.unrestorable must be a share (0 to 1)`)
        out.push(e)
        readings.push(`${key}: each ${e.skill} brings one ${e.summon} per character standing (the earlier ones leave first), paired left to right` +
          `${hpRatioByPhase.length > 0 ? ` (Max HP ${hpRatioByPhase.map((h) => `x${round(h.ratio)} in phase ${h.phase}`).join(', ')})` : ''}; ` +
          `each takes +${round(e.pairDmgTaken * 100)}% DMG from its paired character and their memosprite` +
          `${mark !== undefined ? `; ${mark.skill} marks each paired character (DMG taken +${round(mark.dmgTaken * 100)}%) until its summon is defeated or ${mark.until} is used; ${mark.until}'s Imprisonment lands only on marked characters` : ''}`)
        if (e.unrestorable !== undefined) readings.push(`${key}: Conquered: each paired character's Max HP x ${round(e.unrestorable * 100)}% x its summon's HP fraction cannot be healed back (current HP is not cut)`)
        break
      }
      case 'absorb-summons': {
        const skill = typeof raw.skill === 'string' ? raw.skill : undefined
        if (skill === undefined) problems.push(`${where}.skill must be an attack id`)
        const summons = Array.isArray(raw.summons) ? raw.summons.filter((x): x is string => typeof x === 'string') : []
        if (summons.length === 0) problems.push(`${where}.summons must list at least one stage enemy key`)
        const max = raw.max === undefined ? undefined : num(raw.max)
        if (raw.max !== undefined && (max === undefined || !Number.isInteger(max) || max < 1)) problems.push(`${where}.max must be a whole number, 1 or more`)
        const perAbsorbed = raw.per_absorbed === undefined ? undefined : num(raw.per_absorbed)
        if (raw.per_absorbed !== undefined && (perAbsorbed === undefined || perAbsorbed < 0)) problems.push(`${where}.per_absorbed must be a number, 0 or more`)
        const table = raw.max_hp_by_count === undefined ? undefined : Array.isArray(raw.max_hp_by_count) ? raw.max_hp_by_count.map(num) : []
        if (table !== undefined && (table.length === 0 || table.some((x) => x === undefined || x < 0))) problems.push(`${where}.max_hp_by_count must be a list of numbers, 0 or more`)
        const attack = typeof raw.attack === 'string' ? raw.attack : undefined
        const e: AbsorbSummons = {
          kind: 'absorb-summons', skill: skill ?? '', summons, ...(max !== undefined && { max }), ...(attack !== undefined && { attack }),
          ...(perAbsorbed !== undefined && { perAbsorbed }), ...(table !== undefined && { maxHpByCount: table.map((x) => x ?? 0) }),
          ...(raw.recover_linked === true && { recoverLinked: true }), ...src,
        }
        out.push(e)
        const by = e.attack ?? e.skill
        readings.push(`${key}: ${e.skill} absorbs ${e.max !== undefined ? `up to ${e.max} of ` : ''}its living ${summons.join(' / ')} (no rewards); ` +
          `${by} then deals` +
          `${perAbsorbed !== undefined ? ` +${round(perAbsorbed)} x ATK per summon absorbed` : ''}` +
          `${e.maxHpByCount !== undefined ? ` ${e.maxHpByCount.map((x) => `${round(x * 100)}%`).join(' / ')} of the target's Max HP for ${e.maxHpByCount.map((_, n) => n).join(' / ')} absorbed` : ''}` +
          `${e.recoverLinked === true ? `; at ${e.skill} its linked summons recover from Weakness Break and crowd control and have Toughness Protection until ${by}` : ''}`)
        break
      }
      case 'death-split': {
        const children = (Array.isArray(raw.children) ? raw.children : []).flatMap((x, j) => {
          const r = isRecord(x) ? x : {}
          const delay = num(r.delay)
          if (typeof r.key === 'string' && (r.place === 'before' || r.place === 'after') && delay !== undefined && delay >= 0) {
            return [{ key: r.key, place: r.place as 'before' | 'after', delay }]
          }
          problems.push(`${where}.children[${j}] must be { key (a stage enemy key), place ('before' | 'after'), delay (0 or more) }`)
          return []
        })
        const e: DeathSplit = {
          kind: 'death-split', children, swapUnlessLeft: raw.swap_unless_left === true, hpRatio: need('hp_ratio'), toughnessRatio: need('toughness_ratio'),
          punchline: need('punchline'), ...src,
        }
        if (e.hpRatio <= 0 || e.hpRatio > 1 || e.toughnessRatio > 1) problems.push(`${where}: hp_ratio must be above 0 and toughness_ratio 1 or less`)
        out.push(e)
        readings.push(children.length === 0
          ? `${key}: does not split when defeated`
          : `${key}: defeated by damage (not a forced defeat), it splits into ${children.map((c) => `${c.key} ${c.place} its place (first turn after ${round(c.delay * 100)}% of a gauge)`).join(' and ')}` +
            `${e.swapUnlessLeft ? ' (the two delays swap when it was not the leftmost enemy)' : ''}; each enters at ${round(e.hpRatio * 100)}% of its own Max HP and ` +
            `${round(e.toughnessRatio * 100)}% of its Toughness, and the team gains ${e.punchline} Punchline; the children must be defeated to clear the wave`)
        break
      }
      case 'family-assist': {
        const attack = typeof raw.attack === 'string' ? raw.attack : undefined
        const family = Array.isArray(raw.family) ? raw.family.filter((x): x is string => typeof x === 'string') : []
        if (attack === undefined || family.length === 0) problems.push(`${where} needs attack (an attack id) and family (stage enemy keys)`)
        const e: FamilyAssist = { kind: 'family-assist', attack: attack ?? '', family, perMember: need('per_member'), max: need('max'), ratio: need('ratio'), ...src }
        out.push(e)
        readings.push(`${key}: when it uses ${e.attack}, every other one of ${family.join(' / ')} on the field that can act joins: ${e.perMember} mini hit(s) each per main hit ` +
          `(at most ${e.max}), each ${round(e.ratio * 100)}% of the hit (and of its Energy), on the main hit's target in expected value`)
        break
      }
      case 'ally-mark': {
        const r = (x: unknown): Record<string, unknown> => (isRecord(x) ? x : {})
        const apply = r(raw.apply), consume = r(raw.consume), onBasic = r(raw.on_basic)
        const n = (o: Record<string, unknown>, f: string): number => {
          const v = num(o[f])
          if (v === undefined || v < 0) problems.push(`${where}: ${f} must be a number, 0 or more`)
          return v ?? 0
        }
        if (typeof raw.mark !== 'string' || typeof apply.attack !== 'string' || typeof consume.attack !== 'string') problems.push(`${where} needs mark, apply.attack and consume.attack`)
        const e: AllyMark = {
          kind: 'ally-mark', mark: typeof raw.mark === 'string' ? raw.mark : '', apply: { attack: String(apply.attack ?? ''), chance: n(apply, 'chance') },
          consume: { attack: String(consume.attack ?? ''), spLoss: n(consume, 'sp_loss'), delay: n(consume, 'delay') },
          onBasic: { sp: n(onBasic, 'sp'), chance: n(onBasic, 'chance') }, ...src,
        }
        out.push(e)
        readings.push(`${key}: ${e.apply.attack} marks an ally with "${e.mark}" at ${round(e.apply.chance * 100)}% per hit; ${e.consume.attack} on a holder costs the team ` +
          `${e.consume.spLoss} Skill Point(s) and delays it ${round(e.consume.delay * 100)}%; the holder's Basic ATK removes it with a ${round(e.onBasic.chance * 100)}% chance of +${e.onBasic.sp} Skill Point(s) ` +
          '(expected value: an ally holds it when its chance is 1/2 or more)')
        break
      }
      case 'stack-shield': {
        const r = (x: unknown): Record<string, unknown> => (isRecord(x) ? x : {})
        const b = r(raw.buff), c = r(raw.charge), imp = r(c.imprison)
        const n = (o: Record<string, unknown>, f: string, what: string): number => {
          const v = num(o[f])
          if (v === undefined || v < 0) problems.push(`${where}.${what}${f} must be a number, 0 or more`)
          return v ?? 0
        }
        const el = element(raw.element)
        if (typeof raw.skill !== 'string' || typeof b.name !== 'string' || typeof b.removed_by !== 'string' || typeof c.attack !== 'string' || el === undefined) {
          problems.push(`${where} needs skill, element, buff.name, buff.removed_by and charge.attack`)
        }
        const e: StackShield = {
          kind: 'stack-shield', skill: String(raw.skill ?? ''), layers: need('layers', 1), dmgReduction: need('dmg_reduction'),
          buff: {
            name: String(b.name ?? ''), start: n(b, 'start', 'buff.'), max: n(b, 'max', 'buff.'), dmgPerStack: n(b, 'dmg_per_stack', 'buff.'),
            errPerStack: n(b, 'err_per_stack', 'buff.'), gainOnSkill: b.gain_on_skill === true, gainOnUltimate: b.gain_on_ultimate === true, removedBy: String(b.removed_by ?? ''),
          },
          breakDelay: need('break_delay'), energyRatio: need('energy_ratio'), selfDamage: need('self_damage'), element: el ?? 'Physical',
          charge: {
            attack: String(c.attack ?? ''), dmgDealt: n(c, 'dmg_dealt', 'charge.'),
            imprison: { chance: n(imp, 'chance', 'charge.imprison.'), effectHitRate: n(imp, 'effect_hit_rate', 'charge.imprison.'), delay: n(imp, 'delay', 'charge.imprison.') },
          },
          ...src,
        }
        if (e.dmgReduction >= 1) problems.push(`${where}.dmg_reduction must be below 1`)
        out.push(e)
        readings.push(`${key}: ${e.skill} raises ${e.layers} layers (DMG taken -${round(e.dmgReduction * 100)}%, its War Armor off) until after its next action, and gives every ally ` +
          `${e.buff.name} (${e.buff.start} stack(s), at most ${e.buff.max}: DMG +${round(e.buff.dmgPerStack * 100)}% and Energy Regeneration Rate +${round(e.buff.errPerStack * 100)}% a stack, ` +
          `+1 before each ${[e.buff.gainOnSkill ? 'Skill' : '', e.buff.gainOnUltimate ? 'Ultimate' : ''].filter(Boolean).join(' / ')}; removed by ${e.buff.removedBy}); each ally attack on it ` +
          `removes the attacker's stacks in layers; at 0: delayed ${round(e.breakDelay * 100)}%, every character +${round(e.energyRatio * 100)}% of its Max Energy, ` +
          `${round(e.selfDamage * 100)}% of its Max HP as ${e.element} DMG on itself, and its charge (DMG +${round(e.charge.dmgDealt * 100)}%, a ${round(e.charge.imprison.chance * 100)}% ` +
          `Imprisonment on ${e.charge.attack}'s targets, drawn in the Monte Carlo option only) is cancelled`)
        break
      }
      case 'break-rotation': {
        const when = raw.when === 'always' || raw.when === 'charging' ? raw.when : undefined
        const charge = typeof raw.charge === 'string' ? raw.charge : undefined
        const release = typeof raw.release === 'string' ? raw.release : undefined
        if (when === undefined || (when === 'charging' && (charge === undefined || release === undefined))) problems.push(`${where} needs when ('always' | 'charging'; charging needs charge and release attack ids)`)
        const then = Array.isArray(raw.then) ? raw.then.filter((x): x is string => typeof x === 'string') : []
        const resumeAt = need('resume_at')
        if (!Number.isInteger(resumeAt)) problems.push(`${where}.resume_at must be a whole number`)
        const e: BreakRotation = {
          kind: 'break-rotation', when: when ?? 'always', ...(charge !== undefined && { charge }), ...(release !== undefined && { release }), then, resumeAt,
          restartOneMore: raw.restart_one_more === true, ...src,
        }
        out.push(e)
        readings.push(`${key}: a Weakness Break${e.when === 'charging' ? ` while it charges (after ${charge}, before ${release}) cancels the charge and` : ''} moves its turns: ` +
          `${then.length > 0 ? `${then.join(', ')}, then ` : ''}its pattern from step ${resumeAt + 1}${e.restartOneMore ? '; its OneMorePerTurn comes back' : ''}`)
        break
      }
      case 'owner-attack-insert': {
        const after = Array.isArray(raw.after) ? raw.after.filter((x): x is string => typeof x === 'string') : []
        if (typeof raw.summon_key !== 'string' || typeof raw.attack !== 'string' || after.length === 0) problems.push(`${where} needs summon_key, attack and after (attack ids)`)
        const e: OwnerAttackInsert = { kind: 'owner-attack-insert', summon: String(raw.summon_key ?? ''), after, attack: String(raw.attack ?? ''), recover: raw.recover === true, ...src }
        out.push(e)
        readings.push(`${key}: its ${e.summon} take no turns of their own; after each of its ${after.join(' / ')} each standing one attacks with ${e.attack}` +
          `${e.recover ? ' (one that cannot act instead loses its crowd control and its Weakness Break)' : ''}`)
        break
      }
      case 'ally-corrosion': {
        const apply = Array.isArray(raw.apply) ? raw.apply.filter((x): x is string => typeof x === 'string') : []
        if (apply.length === 0) problems.push(`${where} needs apply (attack ids)`)
        const det = isRecord(raw.detonate) ? raw.detonate : undefined
        const ratio = det !== undefined ? num(det.ratio) : undefined
        if (det !== undefined && (typeof det.attack !== 'string' || ratio === undefined || ratio < 0)) problems.push(`${where}.detonate needs attack and ratio (0 or more)`)
        const e: AllyCorrosion = {
          kind: 'ally-corrosion', apply, transfer: need('transfer'), heal: need('heal'), dmgBonus: need('dmg_bonus'),
          ...(det !== undefined && { detonate: { attack: String(det.attack ?? ''), ratio: ratio ?? 0 } }), ...src,
        }
        if (e.transfer > 1 || e.heal > 1) problems.push(`${where}: transfer and heal are shares (at most 1)`)
        out.push(e)
        readings.push(`${key}: ${apply.join(' / ')} give Corrosion: ${round(e.transfer * 100)}% of the HP each enemy hit takes stays recoverable; each attack of the ally ` +
          `heals ${round(e.heal * 100)}% of it per enemy hit; healed in full: its next attack +${round(e.dmgBonus * 100)}% DMG` +
          `${e.detonate !== undefined ? `; ${e.detonate.attack} deals ${round(e.detonate.ratio * 100)}% of each ally's Corrosion as extra DMG and removes it` : ''}`)
        break
      }
      case 'swarm-state': {
        const r = (x: unknown): Record<string, unknown> => (isRecord(x) ? x : {})
        const n = (o: Record<string, unknown>, f: string, what: string): number => {
          const v = num(o[f])
          if (v === undefined || v < 0) problems.push(`${where}.${what}${f} must be a number, 0 or more`)
          return v ?? 0
        }
        const str = (o: Record<string, unknown>, f: string, what: string): string => {
          if (typeof o[f] !== 'string') problems.push(`${where}.${what}${f} must be an attack id`)
          return String(o[f] ?? '')
        }
        const c = r(raw.counter), ss = r(raw.summon_spd), en = r(raw.end), cp = r(raw.carapace)
        const extra = Array.isArray(raw.extra_hits) ? raw.extra_hits.map((x, i) => ({ attack: str(r(x), 'attack', `extra_hits[${i}].`), multiplier: n(r(x), 'multiplier', `extra_hits[${i}].`), adjacent: n(r(x), 'adjacent', `extra_hits[${i}].`) })) : []
        if (typeof raw.pick !== 'string' || !/^[a-z][a-z0-9_]*$/.test(raw.pick)) problems.push(`${where}.pick must be a pick id (lower-case letters, digits, underscores)`)
        const e: SwarmState = {
          kind: 'swarm-state', skill: str(raw, 'skill', ''), summon: str(raw, 'summon_key', ''), spdPct: need('spd_pct'), pick: String(raw.pick ?? ''),
          nemesis: { breakEffect: n(r(raw.nemesis), 'break_effect', 'nemesis.') },
          counter: { start: n(c, 'start', 'counter.'), max: n(c, 'max', 'counter.'), attack: str(c, 'attack', 'counter.') },
          extraHits: extra,
          summonSpd: { attack: str(ss, 'attack', 'summon_spd.'), flat: n(ss, 'flat', 'summon_spd.'), turns: n(ss, 'turns', 'summon_spd.') },
          end: { dmgTaken: n(en, 'dmg_taken', 'end.'), delay: n(en, 'delay', 'end.') },
          carapace: { perAttack: n(cp, 'per_attack', 'carapace.'), cap: n(cp, 'cap', 'carapace.'), healOn: str(cp, 'heal_on', 'carapace.'), healCap: n(cp, 'heal_cap', 'carapace.') },
          ...src,
        }
        out.push(e)
        readings.push(`${key}: ${e.skill} starts its swarm state (SPD +${round(e.spdPct * 100)}%; the Nemesis holder (player pick "${e.pick}": teams[].picks, else the first standing character), Break Effect +${round(e.nemesis.breakEffect * 100)}% and acts at once; ` +
          `${e.summon} selectable only in the holder's actions and target it; its own single-target attacks avoid the holder); each summon attack +1 from ${e.counter.start}, at ${e.counter.max} it acts at once with ${e.counter.attack}; ` +
          `${extra.map((x) => `${x.attack} +${x.multiplier}${x.adjacent > 0 ? ` (adjacent +${x.adjacent})` : ''}`).join(', ')} x ATK per summon standing; ${e.summonSpd.attack}: summons +${e.summonSpd.flat} SPD for ${e.summonSpd.turns} turns; ` +
          `every summon defeated: DMG taken +${round(e.end.dmgTaken * 100)}% until its break ends, a Weakness Break, delayed ${round(e.end.delay * 100)}%, its opening again; ` +
          `up to ${round(e.carapace.perAttack * 100)}% Max HP recoverable per ally attack (at most ${round(e.carapace.cap * 100)}%), ${e.carapace.healOn} heals it (at most ${round(e.carapace.healCap * 100)}%)`)
        break
      }
      case 'self-reverberation': {
        if (typeof raw.attack !== 'string') problems.push(`${where} needs attack (an attack id)`)
        const e: SelfReverberation = { kind: 'self-reverberation', attack: String(raw.attack ?? ''), turns: need('turns'), delay: need('delay'), ...src }
        out.push(e)
        readings.push(`${key}: ${e.attack} with no War Armor layer left Reverberates itself for ${e.turns} turn(s); the next ally attack on it: Shake, its next turn lost and its action delayed ${round(e.delay * 100)}%`)
        break
      }
      case 'aha-reaction': {
        const r = (x: unknown): Record<string, unknown> => (isRecord(x) ? x : {})
        const n = (o: Record<string, unknown>, f: string, what: string): number => {
          const v = num(o[f])
          if (v === undefined || v < 0) problems.push(`${where}.${what}${f} must be a number, 0 or more`)
          return v ?? 0
        }
        const str = (o: Record<string, unknown>, f: string, what: string): string => {
          if (typeof o[f] !== 'string') problems.push(`${where}.${what}${f} must be an attack id`)
          return String(o[f] ?? '')
        }
        const e: AhaReaction = { kind: 'aha-reaction', ...src }
        if (raw.charge !== undefined) {
          const c = r(raw.charge)
          const resumeAt = n(c, 'resume_at', 'charge.')
          if (!Number.isInteger(resumeAt)) problems.push(`${where}.charge.resume_at must be a whole number`)
          e.charge = {
            attack: str(c, 'attack', 'charge.'), release: str(c, 'release', 'charge.'), punchline: n(c, 'punchline', 'charge.'), dmgTaken: n(c, 'dmg_taken', 'charge.'),
            turns: n(c, 'turns', 'charge.'), then: Array.isArray(c.then) ? c.then.filter((x): x is string => typeof x === 'string') : [], resumeAt, restartOneMore: c.restart_one_more === true,
          }
        }
        if (raw.hype !== undefined) {
          const h = r(raw.hype), f = r(h.frenzied)
          const el = element(f.element)
          if (el === undefined) problems.push(`${where}.hype.frenzied.element must be a Type`)
          e.hype = {
            attack: str(h, 'attack', 'hype.'), spdPct: n(h, 'spd_pct', 'hype.'), spdTurns: n(h, 'spd_turns', 'hype.'),
            frenzied: { hpRatio: n(f, 'hp_ratio', 'hype.frenzied.'), element: el ?? 'Physical', toughness: n(f, 'toughness', 'hype.frenzied.'), punchline: n(f, 'punchline', 'hype.frenzied.') },
          }
        }
        if (e.charge === undefined && e.hype === undefined) problems.push(`${where} needs charge or hype`)
        out.push(e)
        if (e.charge !== undefined) {
          readings.push(`${key}: an Aha Instant while it charges (${e.charge.attack} until ${e.charge.release}) cancels the charge: Punchline +${e.charge.punchline}, its DMG taken +${round(e.charge.dmgTaken * 100)}% ` +
            `for ${e.charge.turns} turns, its turns go on from step ${e.charge.resumeAt}; a Weakness Break during the charge cancels it without the bonus`)
        }
        if (e.hype !== undefined) {
          readings.push(`${key}: ${e.hype.attack} gives the other enemies SPD +${round(e.hype.spdPct * 100)}% for ${e.hype.spdTurns} turns; after an Aha Instant it instead deals ` +
            `${round(e.hype.frenzied.hpRatio * 100)}% of its Max HP as ${e.hype.frenzied.element} DMG to each other enemy and gives Punchline +${e.hype.frenzied.punchline}`)
        }
        break
      }
      case 'devour': {
        const r = (x: unknown): Record<string, unknown> => (isRecord(x) ? x : {})
        const n = (o: Record<string, unknown>, f: string, what: string): number => {
          const v = num(o[f])
          if (v === undefined || v < 0) problems.push(`${where}.${what}${f} must be a number, 0 or more`)
          return v ?? 0
        }
        if (typeof raw.skill !== 'string' || typeof raw.instead !== 'string') problems.push(`${where} needs skill and instead (attack ids)`)
        const loss = r(raw.atk_loss), reward = r(raw.reward)
        const e: Devour = {
          kind: 'devour', skill: String(raw.skill ?? ''), instead: String(raw.instead ?? ''),
          atkLoss: { ratio: n(loss, 'ratio', 'atk_loss.'), max: n(loss, 'max', 'atk_loss.') },
          unrestorable: need('unrestorable'), count: need('count'), selfAtk: need('self_atk'),
          reward: { ratio: n(reward, 'ratio', 'reward.'), turns: n(reward, 'turns', 'reward.') }, ...src,
        }
        if (!Number.isInteger(e.count) || e.count < 1) problems.push(`${where}.count must be a whole number, 1 or more`)
        if (e.unrestorable > 1) problems.push(`${where}.unrestorable must be a share (at most 1)`)
        out.push(e)
        readings.push(`${key}: ${e.skill} devours one character (aggro; while devouring, ${e.skill} becomes ${e.instead}): ATK -min(base ATK x ${round(e.atkLoss.ratio)}, ${e.atkLoss.max}), ` +
          `${round(e.unrestorable * 100)}% of its Max HP unrestorable, its own ATK +${round(e.selfAtk * 100)}%; each ally attack on it: 1 of ${e.count} off, the character healed ` +
          `${round((e.unrestorable / Math.max(1, e.count)) * 100)}% of its Max HP and both effects 1/${e.count} smaller; at 0, its Weakness Break or defeat: the closer +${round(e.reward.ratio * 100)}% of the stolen ATK as flat ATK for ${e.reward.turns} turns`)
        break
      }
      case 'ally-dots': {
        const r = (x: unknown): Record<string, unknown> => (isRecord(x) ? x : {})
        const n = (o: Record<string, unknown>, f: string, what: string): number => {
          const v = num(o[f])
          if (v === undefined || v < 0) problems.push(`${where}.${what}${f} must be a number, 0 or more`)
          return v ?? 0
        }
        const dots: AllyDotKind[] = (Array.isArray(raw.dots) ? raw.dots : []).map((x, i) => {
          const o = r(x), w = `dots[${i}].`
          if (typeof o.key !== 'string' || o.key === '') problems.push(`${where}.${w}key must be a name`)
          return { key: String(o.key ?? ''), multiplier: n(o, 'multiplier', w), layers: n(o, 'layers', w), maxLayers: n(o, 'max_layers', w), turns: n(o, 'turns', w) }
        })
        if (dots.length === 0) problems.push(`${where} needs dots`)
        const attacks: AllyDots['attacks'] = (Array.isArray(raw.attacks) ? raw.attacks : []).map((x, i) => {
          const o = r(x)
          const target = o.target === 'single' || o.target === 'all' ? o.target : undefined
          const pick = o.pick === 'one-of' || o.pick === 'each' ? o.pick : undefined
          if (typeof o.attack !== 'string' || target === undefined || pick === undefined) problems.push(`${where}.attacks[${i}] needs attack, target ('single' | 'all') and pick ('one-of' | 'each')`)
          return { attack: String(o.attack ?? ''), target: target ?? 'all', pick: pick ?? 'each' }
        })
        if (attacks.length === 0) problems.push(`${where} needs attacks`)
        const det = isRecord(raw.detonate) ? raw.detonate : undefined
        if (det !== undefined && typeof det.attack !== 'string') problems.push(`${where}.detonate.attack must be an attack id`)
        const e: AllyDots = {
          kind: 'ally-dots', dots, attacks, chance: need('chance'), effectHitRate: need('effect_hit_rate'),
          ...(det !== undefined && { detonate: { attack: String(det.attack ?? ''), ratio: n(det, 'ratio', 'detonate.'), dispel: det.dispel === true } }), ...src,
        }
        out.push(e)
        readings.push(`${key}: ${attacks.map((a) => `${a.attack} gives ${a.target === 'single' ? 'one ally (aggro)' : 'every ally'} ${a.pick === 'one-of' ? 'one of' : 'each of'} ${dots.map((d) => d.key).join(' / ')}`).join('; ')} ` +
          `(${round(e.chance * 100)}% base chance, Effect Hit Rate ${round(e.effectHitRate * 100)}%; ${dots.map((d) => `${d.key} ${round(d.multiplier * 100)}% ATK a layer, +${d.layers} a time, at most ${d.maxLayers}, ${d.turns} turns`).join('; ')})` +
          `${e.detonate !== undefined ? `; ${e.detonate.attack}: each of them deals ${round(e.detonate.ratio * 100)}% of one tick at once${e.detonate.dispel ? ', then every enemy DoT on the allies is dispelled' : ''}` : ''}`)
        break
      }
      default:
        unmodelled.push(`${key}: interaction "${raw.kind}" is not a known kind: ${text}`)
    }
  })
  return out
}

function round(x: number, digits = 2): number {
  return Math.round(x * 10 ** digits) / 10 ** digits
}
