import { certain } from '../battle/battle'
import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { BehaviorFlag } from '../engine/modifiers'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Element } from '../scenario/types'
import { ELEMENTS } from '../stage/stage'
import type { Kit, KitInstance } from './kit'
import { foldOtherSources, MAX_WEAKNESS_TYPES, registerWeaknessCounter, scenarioWeaknessTypes } from './weaknessTypes'

/**
 * Anaxa (1405), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1405`) and Fribbels' `Anaxa.ts`
 * (vendor/hsr-optimizer/src/lib/conditionals/character/1400/Anaxa.ts). All traces are taken as unlocked. hsr-simulator's Anaxa was not read for
 * this kit, so nothing is ported from it.
 *
 * - Energy 140. Basic ATK: +20 energy and Roaming Signifier's +10, +1 Skill Point. Skill: +6 energy per base instance (30 for 1 + 4;
 *   the Ode's 3 extra instances give none, data `SPHitRatio`, review AN-5), -1 Skill Point. Ultimate:
 *   costs 140, +5 energy. All energy is scaled by Energy Regeneration Rate, as the other kits' trace and battle-start energy is
 *   (DESIGN.md: Silver Wolf, Welt and Fu Xuan rows).
 * - Skill, Fractal Exiles Fallacy: 70% (E5: 77%) on the designated enemy, then 4 more instances of the same on random enemies,
 *   "prioritizing enemies not hit by this Skill", and +20% Skill DMG per attackable enemy (Fribbels prices that itself from the
 *   request's enemy count, which the battle fills from the scenario). The target distribution is exact, as expected values:
 *   the designated enemy (the primary, K3) is hit once; the next min(4, others) instances cover other enemies, each other enemy
 *   once with probability min(4, others) / others (1 with 1, 3 or 5 enemies); the instances left over (with 1 enemy: all four,
 *   with 3: two, with 5: none) each land on a uniformly random enemy. Each instance is its own `attack` call, so an instance
 *   sees the weaknesses and the DEF debuff the instances before it left (the covering instances are one call: they hit different
 *   enemies, so none sees another's state). Fribbels prices the Skill as one lumped hit (0.7 x (1 + skillHits)); the kit asks the
 *   kernel at the hit's price per 100% (K11), so the instances are priced one by one.
 * - Talent, Tetrad Wisdom Reigns Thrice: every hit he lands implants 1 Weakness of a random Type for 3 of that enemy's turns,
 *   with priority to Types the enemy lacks (below). Qualitative Disclosure: while he is on the field, an enemy with 5 or more
 *   Types takes 30% (E5: 32.4%) more DMG from him, and after his Basic ATK or Skill on it he unleashes 1 more Skill on it (below).
 * - Ultimate, Sprouting Life Sculpts Earth: Sublimation on every enemy, then 160% (E3: 176%) to all enemies, 60 toughness each.
 *   Sublimation gives all seven Types until the start of that enemy's turn. "Unable to take action in the Sublimation state"
 *   does NOT skip the enemy's turn: the state ends at the start of that turn, before the enemy acts, and the enemy then acts
 *   as usual (data and the J3 recording: SUBLIMATION ENDS BEFORE THE ACTION below).
 * - Traces: Roaming Signifier (+10 energy on Basic ATK; at his turn start, +30 energy if no enemy is in Disclosure), Imperative
 *   Hiatus (1 Erudition character on the team: his CRIT DMG +140%; 2 or more: all allies' DMG +50%; E6: both), Qualitative Shift
 *   (4% DEF ignored per Weakness Type of the target, up to 7). Fribbels counts the Erudition characters itself
 *   (`eruditionTeammateBuffs`, `countTeamPath`), from the same paths the kits declare; the kit passes the switch on and publishes
 *   the count it sees as `anaxa.erudition_members`.
 * - Technique (scenario `techniques` on): after entering battle, 1 Weakness of the attacker's Type on every enemy for 3 turns.
 * - E1: after the first Skill, +1 Skill Point; Skill hits lower the targets' DEF by 16% for 2 turns (a debuff, Fribbels' `e1DefPen`
 *   for the whole team). E2: enemies entering the battlefield get 1 implant and All-Type RES -20% (a debuff, Fribbels' `e2ResPen`
 *   for the whole team). E3, E5: levels. E4: Skill +30% ATK for 2 turns, 2 stacks. E6: his DMG x1.3 and both Hiatus effects.
 * - Cyrene's Ode to Reason (`Battle.cyreneEffect`): the SP and the 100% advance are Cyrene's kit; here his Skill has 3 more
 *   instances while the effect is up, and the next Basic ATK or Skill gives True Knowledge until the start of his next turn:
 *   every Erudition character's ATK +60% and Skill DMG +40% (Cyrene E3: 66% and 44%; Fribbels' `cyreneSpecialEffect`, which reads
 *   Cyrene's eidolon from her request entry).
 *
 * WEAKNESS TYPES (DESIGN.md, K28). The kit counts each enemy's Weakness Types itself, as expected values. The count is the
 * scenario's (7 for 'all', else the list's length) plus the implants that are alive, capped at 7: a new implant always takes a
 * Type the enemy lacks while one exists, so each live implant is exactly one more Type. Sublimation makes it 7. A hit that lands
 * at a chance (a random instance) leaves an implant present with that chance, for 3 of that enemy's turns; the distribution of
 * the number of live implants is exact (independent implants), so Disclosure's threshold is K21's scaled form: the damage bonus
 * is applied at P(5 or more Types) x 30%, the extra Skill is cast at that weight, and Roaming Signifier's 30 energy comes at
 * the chance that no enemy is in Disclosure. The Qualitative Shift DEF ignore and The Great Cosmic Enterprise read the expected
 * count (a linear DMG term for the light cone; for the DEF ignore the kernel's DEF formula is not linear in it, so this is a
 * small approximation, as is the independence of the count and Disclosure). Under the default scenario weaknesses 'all' every
 * enemy has 7 Types from the start, nothing is fractional, Disclosure is always on and the DEF ignore is 28%. The count is
 * published to equipment through `weaknessTypes.ts`. OTHER SOURCES (user ruling 2026-12-11, "Yes, count it"): every other source's applied
 * Weaknesses count too (Silver Wolf's implant; `foldOtherSources`): applied Weaknesses are disjoint (every source adds a lacking Type,
 * 2026-12-11, `Battle.weaknessChance`), so each other source adds its own number of Types (one implant: one more Type at the chance
 * it is there), folded into the distribution, and Disclosure stays P(5 or more Types); his talent's implant treats a Type another
 * source holds as held, not lacking (the template's `ByHasStanceWeak` sees every Weakness): a Type is lacking with 1 - min(1, his
 * chance + the others'). Without another source both are unchanged to the bit. Sublimation does not change RES: its modifier only stacks Weaknesses (review
 * AN-2, data `MAvatar_Anaxa_00_UltraDebuff`; until 2026-12-06 the kit removed the Wind RES while it held). IN-GAME CHECK AN-C2: a
 *   Basic ATK on a non-Wind-weak enemy in and out of Sublimation (same crit state): about 1.0 apart (the data reading, implemented)
 *   or about 1.25 (RES removed).
 *
 * APPLIED WEAKNESSES FOR TOUGHNESS (user 2026-12-09; review AN-3; DESIGN.md "Applied Weaknesses"; until then NOT MODELLED, K28).
 * The implants and Sublimation are Weaknesses for every attacker's toughness, his own included: the kit registers them with
 * `Battle.addWeaknessSource`, and a hit removes toughness times the chance its element is a Weakness there (`Battle.weaknessChance`).
 * Data: each Type's implant is `MCommon_WeakType_<Type>` (GlobalModifier_Common_Specific.json), whose `OnStack` runs `StackWeakness
 * Attach [<Type>]`, the task Sublimation uses for all seven, and lowers that Type's RES only when the caster passes `MDF_PropertyValue`
 * > 0, which neither the talent template nor the Technique does: so RES stays the enemy's own (the kernel's weakness flag reads
 * `Battle.isWeakTo`, the enemy's own list). Observed (J3, MoC 1036 node 3, ledger 142): at 93.5 s Tribbie's Quantum Basic ATK broke
 * the Aurumaton Spectral Envoy (own Weaknesses Physical / Lightning / Imaginary), and at 250 s his Wind broke the Winged Serpent
 * (Physical / Fire / Ice) with "Implant Quantum / Lightning / Imaginary Weakness" on screen.
 * Which Type (`TAvatar_Anaxa_00_AddWeakness`, run `OnAfterHit` for every hit he lands, by E2 on entering, review AN-6): per Type the
 *   odds are 1000 if the enemy lacks it, 0.000999 if it holds it but not innately (`ByHasStanceWeak` `All` yes, `AllDefault` no),
 *   0 if innate; then if TDF_NoImaginary >= 1 - (the other six odds), i.e. the odds sum to 1 or more, i.e. some Type is lacking
 *   (op codes: 0 push fixed, 1 push dynamic, 3 subtract, 16 2 = call with 2 arguments; the function hash 696029444 is `max`), every
 *   odd becomes max(odd - 1, 0): 999 for a lacking Type, 0 otherwise. So the implant is a uniformly random lacking Type (one more
 *   Type), and when the enemy holds all seven (Sublimation, or innate + implants) a uniformly random Type it lacks innately (it
 *   renews the implant of that Type, `Stacking: ReplaceByCaster`, or adds a Type that outlasts Sublimation). Lifetime: the template's
 *   3 turns. As expected values each implant keeps, per Type, the chance it is that Type; a new one weights the lacking Types by the
 *   chance each is lacking (exact when those chances are whole, or alike as they are when every implant was random); implants hold
 *   different Types, so the masses add. The Technique's implant is Wind (the attacker's Type, `MCommon_WeakType_Wind` on every enemy).
 *   A renewal (the Type picked is already implanted) gives that implant 3 turns again: the renewed share of each live segment of
 *   that Type gets 3 turns in the implant that holds it (review-anaxa-implant #2, 2026-12-09; it was dropped until then).
 *   Approximations: the extra Skill's own hits on its designated enemy read the unconditioned Type chances (not those given 5 or
 *   more Types); live implants are independent for the count (each one more Type at its chance).
 *
 * Toughness (K7), internal units (3 x the in-game number): Basic ATK 30 on the target, the Skill's designated hit 30 and each
 * further instance 15 (the text prints only 30/0/0 for the Skill; data `Anaxa_00_Skill02_SingleHit`: each added instance's
 * `StanceValue` is the designated hit's / 2, review AN-4; Fribbels' 10 + 5 per added hit agrees, so a Skill with 4 added hits removes
 * 90, Fribbels' 30), the Ultimate 60 on every enemy (text: 0/60/0; Fribbels 20).
 * The extra Skill is priced in the state that triggers it (the repo's rule for conditional hits, K22, HitPart.worldWeight): E[damage] =
 * P(cast) x E[damage | cast]. Given the cast, its designated enemy is in Disclosure for certain (no partial bonus, `exposedNature` on)
 * and its Type count is E[Types | 5 or more] (the Type distribution conditioned on the cast, moved up by the extra Skill's own
 * implants on that enemy), which Qualitative Shift and The Great Cosmic Enterprise read. Exact for the designated enemy. The other
 * enemies the extra Skill reaches keep their unconditioned state (their chance of being in Disclosure given the cast is not
 * conditioned on the designated enemy's state: an approximation, as is treating the enemies as independent). The implants it leaves are
 * saved at their unconditioned chance (land x weight), and as independent of one another although the extra Skill is all or nothing.
 *
 * Each Skill instance is priced before its own implant lands, and the next instance sees it: data, the implant is `OnAfterHit`
 *   (`TAvatar_Anaxa_00_AddWeakness`), review AN-6.
 * "Them" in the Talent's extra Skill is the designated enemy of the Basic ATK or Skill, with Disclosure read BEFORE the ability (data
 *   `MAvatar_Anaxa_00_PassiveSkill` `OnBeforeSkillUse`, review AN-1; until 2026-12-06 the kit read it after, so an enemy pushed to 5 Types
 *   by that ability got an extra Skill). IN-GAME CHECK AN-C1: a lone enemy with 3 Types, none Wind: his first Skill is NOT followed by
 *   an extra Skill (data reading, implemented); his next Basic ATK is.
 * Skill energy is 6 per hit for the designated hit and the 4 base bounces (30): data `SPHitRatio` 1 on each (review AN-5), which settles
 *   docs/in-game-checks.md check 7 for the base Skill; the Ode's 3 extra bounces carry `SPHitRatio` 0 (direction of the comparison
 *   inferred). IN-GAME CHECK AN-C4 (cheap confirmation): energy before / after one Skill on a lone enemy: 30 x ERR.
 * IN-GAME CHECK: the extra Skill is a Skill use: it gives its energy (per instance, times its chance), counts for E1's first-Skill Skill Point, E4's ATK stack and
 *   E1's DEF debuff, and a Skill-kind action for teammates' "after an ally attacks" reactions. Look: energy before and after a
 *   Basic ATK that casts the extra Skill (20 + 10 + 30, or 30 without the extra Skill's); with E4, the ATK stacks after it (2 or 1); with E1, the Skill
 *   Points after a first Basic ATK that cast the extra Skill (+1 more or not).
 * IN-GAME CHECK: the extra Skill is a Skill in the turn of an Ode to Reason too, so it also has the 3 more instances. Look: the
 *   number of hits of the extra Skill in a turn he got the Ode (8, or 5).
 * IN-GAME CHECK: True Knowledge applies to the Basic ATK or Skill that grants it (gained on use, before the damage; Fribbels'
 *   preprocessor switches it on at the start of that ability too), and E4's ATK stack likewise applies to the Skill that gives it.
 *   Look: the ATK shown on the character panel during the Skill's hits, or the damage of the first Skill after the Ode against
 *   a repeat.
 * IN-GAME CHECK: Sublimation counts as a debuff on the enemy (so teammates' "debuffed enemy" effects and Acheron's talent see it),
 *   and so does every weakness implant (as one marker per enemy: "has an implant"). Look: Acheron (or any "debuff inflicted" effect)
 *   after Anaxa's Ultimate or Skill.
 * SUBLIMATION ENDS BEFORE THE ACTION (2026-12-07; until then the kit skipped the next turn of every enemy without Control RES, K29).
 *   Data, `MAvatar_Anaxa_00_UltraDebuff`: `OnStack` adds `DisableAction` (with `STAT_CTRL`, `STAT_CTRL_Frozen_Effect`, the
 *   constellation effect and a "pause" sound) only when the enemy has Control RES 0 and no Endurance flag; `OnPhase1` (the start
 *   of the enemy's turn) runs `RemoveSelfModifier` (Control RES 0: wait 0.3 s, remove, wait 1.4 s for the "resume" effect;
 *   otherwise remove at once). The modifier, and with it `DisableAction`, is gone before the turn's action. Freeze and
 *   Entanglement, which do skip the turn, keep their modifier through phase 1 (`MCommon_Element_Frozen` has no removal in
 *   `OnPhase1`, `MCommon_Element_Entangle` ends at `ModifierPhase1End`) and Freeze advances the next turn
 *   (`ModifyCurrentSkillDelayCost`); Sublimation has neither. Recording (J3, MoC 1036 node 3, 2026-12-07): after his Ultimate at
 *   0:37 the Winged Serpent's turn opens at 0:42.3 with its constellation look, the look fades by 0:43 and it casts Hemotort Spew
 *   at 0:43.5, then its extra action; the Envoy keeps the look until its own turn (0:54), then attacks; after the Ultimate at 2:05
 *   the Serpent's turn opens in the constellation look at 2:10, it recovers from its break and casts Hemotort Whip at 2:12. No
 *   wave-1 turn is lost. So the kit no longer calls `Enemies.skipNextTurn`: Control RES changes nothing the engine models.
 * Sublimation's implant (review AN-7, decoded 2026-12-09; until then the kit read "a random Type of the 7", a new Type with
 *   (7 - E[Types without Sublimation]) / 7): with every Type held the data's odds are 0.000999 for each non-innate Type and 0 for an
 *   innate one, so the implant is a new Type (one that outlasts Sublimation) with (7 - innate - live implants) / (7 - innate): 1.0
 *   with 3 innate Types and no implant (APPLIED WEAKNESSES above). IN-GAME CHECK AN-C5 (confirmation): count the implanted icons
 *   left after Sublimation ends.
 * IN-GAME CHECK: E2 and the Technique at the start of the battle: the E2 implant comes first (both `OnEnterBattle` priority -80, the
 *   order is not in the data; review-anaxa-implant #12) and the Technique's Wind implant adds a Type only if Wind is still missing.
 *   Look: the weakness icons at the start of a battle.
 * IN-GAME CHECK AN-R2: the Technique's Type is the attacker's who entered battle (`STAT_TriggerBattleCharacter`); the engine has no
 *   input for who opened the fight, so the kit takes Anaxa (Wind) (review-anaxa-implant #9, open for the lead). Look: use his Technique, enter
 *   with another character (Tribbie: Quantum), read the implant icon at battle start.
 * IN-GAME CHECK: E1's "first time" Skill Point is once per battle.
 *
 * NOT MODELLED:
 * - Effects other than toughness and the Weakness counts that read an enemy's Weaknesses: they read its own list (RES rightly, AN-2
 *   and the data above). A stage's Weakness-count trait (AS's Tenacious Resolve, `EnemyMechanics.weaknessCount`) counts his implants
 *   and Sublimation since 2026-12-11 (DESIGN.md "Weakness-count stage traits"; IN-GAME CHECK TR-A1).
 * - E2 on enemies created mid-wave (summons): the data's `OnListenCharacterCreate` covers them; the kit covers battle start and each
 *   new wave only (review-anaxa-implant #11; this account's Anaxa is E0).
 * - A Type that becomes one of the enemy's own mid-fight (`WeaknessFromSummons`) while an implant holds it counts twice in the Type
 *   count (review-anaxa-implant #18, edge case).
 * - What "unable to take action" does block: while Sublimation holds (Control RES 0, no Endurance flag: `Endurance`,
 *   `EnduranceLogicOnly`, `EnduranceEnemyOnly`, `EnduranceEnemyLogicOnly`), the enemy has `DisableAction`, so an action it would
 *   take outside its own turn (a counter such as the Winged Serpent's Torque Counter, an inserted skill, a summon acting at once)
 *   should not happen until its turn starts: the kit registers that rule (`Enemies.addActionBlock`; out-of-turn enemy actions,
 *   `Enemies.useAttack` and stack counters, ask `canActOutOfTurn`). IN-GAME CHECK AN-C6: an enemy counter or inserted action
 *   between his Ultimate and that enemy's turn (none is expected).
 * - (Waves: since 2026-12-04 a stage's later waves get E2 on entering, `entering`; the Technique's Weakness only the first wave, data
 *   `StageAbility_Maze_Anaxa_00_Modifier` `ByCompareWaveCount` Equal 1, since 2026-12-09.)
 * - Dispelling implants by other means than an enemy's dispelling phase change (modelled since 2026-12-09: `enemyDebuffsDispelled`
 *   drops every implant on that enemy; J3 recording, the Judge's Phase II). Replacing implants. Defeated enemies (S6).
 */

export const ANAXA_ID = '1405'

const MAX_ENERGY = 140
const BASIC_ENERGY = 20
/** Roaming Signifier: "When using Basic ATK, additionally regenerates 10 Energy". */
const BASIC_TRACE_ENERGY = 10
/** Roaming Signifier: "At the start of the turn, if there are no enemy targets in the Disclosure state, regenerates 30 Energy". */
const IDLE_ENERGY = 30
const SKILL_ENERGY = 6
const ULT_ENERGY = 5

/** The Skill's added instances: "additionally deals 4 instance(s) of DMG". Ode to Reason adds 3 for the turn. */
const SKILL_ADDED_INSTANCES = 4
const ODE_ADDED_INSTANCES = 3

const IMPLANT_TURNS = 3
const DISCLOSURE_TYPES = 5
const E1_DEF_TURNS = 2
const E4_MAX_STACKS = 2

/** Toughness in internal units (see the header). */
const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL_DESIGNATED = 30
const TOUGHNESS_SKILL_INSTANCE = 15
const TOUGHNESS_ULT = 60

/** Under this a chance is zero (float noise), over 1 minus it a chance is one. */
const EPSILON = 1e-9

const IMPLANT = 'anaxa.weakness_implant'
const SUBLIMATION = 'anaxa.sublimation'
const E1_DEF = 'anaxa.e1_def_down'
/** E1's DEF reduction is the game's `MReference_DefenceRatioDown` (STAT_DefenceDown), for "DEF-reduced enemies" effects (local fork 2026-12-10). */
const E1_DEF_FLAGS: readonly BehaviorFlag[] = ['STAT_DefenceDown']
const E2_RES = 'anaxa.e2_res_down'
const E4_ATK = 'anaxa.e4_atk'
const TRUE_KNOWLEDGE = 'anaxa.true_knowledge'

/** Ability multipliers by eidolon: E3 raises the Basic ATK and Ultimate, E5 the Skill and the Talent (Fribbels' `AbilityEidolon`). */
export function anaxaScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skill: eidolon >= 5 ? 0.77 : 0.7,
    ult: eidolon >= 3 ? 1.76 : 1.6,
    /** Qualitative Disclosure's DMG bonus. */
    disclosure: eidolon >= 5 ? 0.324 : 0.3,
  }
}

/** One call of the Skill's plan: the chance (given that the Skill is used) that it puts an instance on each enemy. */
interface Call {
  designated: boolean
  landings: Array<{ enemy: UnitId, land: number }>
}

/**
 * A weakness implant that added one more Type: its segments are, per Type, the chance that it is that Type and alive for `turnsLeft`
 * more of its enemy's turns (only Types the enemy lacks innately). A renewal splits a segment: the renewed share gets 3 turns again.
 * The implant is alive (one more Type) with the sum of its segments' masses (`implantChance`).
 */
interface Implant {
  segments: Array<{
    type: Element
    mass: number
    turnsLeft: number
    /** The serial of the turn it was applied or renewed in (the enemy's own turn does not count down at its end), if any. */
    appliedIn: number | undefined
  }>
}

/** The chance an implant is alive (one more Type). */
const implantChance = (entry: Implant): number => entry.segments.reduce((sum, seg) => sum + seg.mass, 0)

export const Anaxa: Kit = {
  characterId: ANAXA_ID,
  path: 'Erudition',
  element: 'Wind',
  maxEnergy: MAX_ENERGY,
  // Fribbels has no buffed version of him: only the original kit (K13).
  abilityVersions: [0],
  // Ability levels (K15, K15a): every ability. No major trace is modelled: a locked one warns.
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    // Ability levels (K15, K15a): multiples and Qualitative Disclosure's DMG bonus scale by the table's ratio. Fribbels applies the
    // bonus at the maximum level when the Disclosure is certain (`exposedNature`), so that case injects the difference.
    const lv = levelsOf(self)
    const base = anaxaScalings(e)
    const s = {
      ...base,
      basic: base.basic * lv.ratio('basic', '140501', 0),
      skill: base.skill * lv.ratio('skill', '140502', 0),
      ult: base.ult * lv.ratio('ult', '140503', 0),
      disclosure: base.disclosure * lv.ratio('talent', '140504', 0),
    }
    const disclosureDelta = lv.delta('talent', '140504', 0)

    /** The scenario's count of Weakness Types, the same for every enemy. */
    // The enemy's own Types before implants: the scenario's list for an enemy profile, each enemy's own in a stage.
    const baseTypes = (enemy: UnitId) => scenarioWeaknessTypes(battle, enemy)
    const scenarioHasWind = (enemy: UnitId) => battle.isWeakTo(enemy, 'Wind')
    const implants = new Map<UnitId, Implant[]>()
    /** The Skill Point of E1 not yet given (a share of 1, K21: the first Skill may be an extra Skill that happened at a chance). */
    let firstSkillPoint = 1
    /** The Skill's added instances now in the kernel's request (`skillHits`). Pricing is per 100%, so it moves no number. */
    let kernelSkillHits = SKILL_ADDED_INSTANCES
    /** The serial of the turn True Knowledge was gained in for the Ode window now open (undefined: not gained yet). */
    let trueKnowledgeTurn: number | undefined

    // ---------------------------------------------------------------- Weakness Types (K28)

    const sublimated = (enemy: UnitId) => timeline.modifiers.has(enemy, SUBLIMATION)
    /** The chance that a live implant holds `element` on `enemy` (implants hold different Types, so their masses add). */
    const implanted = (enemy: UnitId, element: Element): number => {
      let held = 0
      for (const entry of implants.get(enemy) ?? []) for (const seg of entry.segments) if (seg.type === element) held += seg.mass
      return Math.min(1, held)
    }
    // Applied Weaknesses count for toughness, for every attacker (`Battle.weaknessChance`): Sublimation gives every Type until the
    // start of the enemy's turn; an implant gives its Type at the chance it is that Type and alive (review AN-3, J3 93.5 s and 250 s).
    battle.addWeaknessSource(me, (enemy, element) => (sublimated(enemy) ? 1 : implanted(enemy, element)))
    // "Unable to take action" (`DisableAction`, Control RES 0): no action outside its own turn until that turn starts (a counter, an
    // inserted skill: `Enemies.canActOutOfTurn`). The Endurance flags are not modelled (header). IN-GAME CHECK AN-C6.
    battle.enemies.addActionBlock((enemy) => sublimated(enemy) && battle.enemies.profileOf(enemy).controlRes <= 0)
    /**
     * The extra Skill is cast only in the states where its designated enemy has 5 or more Types, so while it resolves that enemy's
     * Type distribution is the one conditioned on that (E[damage] = P(cast) x E[damage | cast], K21/K22): `dist` is P(k Types |
     * 5 or more), moved up by the implants the extra Skill itself lands on it (at their chance given the cast, `landed / weight`).
     * Every other enemy keeps its unconditioned state. Undefined outside the extra Skill, and when the cast is certain.
     */
    let conditioned: { enemy: UnitId, dist: number[], weight: number } | undefined

    /** P(an enemy has exactly k Types), k = 0 to 7. */
    const typeDistribution = (enemy: UnitId): number[] => {
      const distribution = new Array<number>(MAX_WEAKNESS_TYPES + 1).fill(0)
      if (sublimated(enemy)) {
        distribution[MAX_WEAKNESS_TYPES] = 1
        return distribution
      }
      if (conditioned !== undefined && conditioned.enemy === enemy) return [...conditioned.dist]
      // The number of live implants: independent, each present with its own chance (a Poisson-binomial).
      let live = [1]
      for (const entry of implants.get(enemy) ?? []) {
        const chance = implantChance(entry)
        const next = new Array<number>(live.length + 1).fill(0)
        live.forEach((q, k) => {
          next[k]! += q * (1 - chance)
          next[k + 1]! += q * chance
        })
        live = next
      }
      live.forEach((q, k) => {
        distribution[Math.min(MAX_WEAKNESS_TYPES, baseTypes(enemy) + k)]! += q
      })
      // Every other source's applied Weaknesses (Silver Wolf's implant): disjoint from his, each live implant one more Type.
      return foldOtherSources(battle, enemy, distribution, me)
    }
    /** The expected Type count, with float noise from the sums taken out (a whole number stays whole). */
    const expectedTypes = (enemy: UnitId): number => {
      const mean = typeDistribution(enemy).reduce((sum, p, k) => sum + p * k, 0)
      return Math.abs(mean - Math.round(mean)) < EPSILON ? Math.round(mean) : mean
    }
    /**
     * An enemy entering the battlefield: E2's implant and All-Type RES -20%. At battle start for the first wave; in a stage also for
     * each later wave's enemies.
     */
    const entering = (enemy: UnitId) => {
      // E2: enemies entering the battlefield get 1 implant and All-Type RES -20% (a debuff, for as long as the enemy is there).
      if (e >= 2) {
        implant(enemy, 1)
        battle.applyDebuff({ id: E2_RES, target: enemy, source: me })
      }
    }
    /**
     * The Technique (first wave only): 1 Weakness of the attacker's Type (Anaxa's, Wind) for 3 turns. It adds a Type only if Wind is
     * not already one, and with E2's random implant first (`entering` runs before it), only if that implant did not take Wind.
     */
    const techniqueWeakness = (enemy: UnitId) => {
      const base = baseTypes(enemy)
      if (!scenarioHasWind(enemy) && base < MAX_WEAKNESS_TYPES) implant(enemy, 1, 'Wind')
    }
    // Later waves: E2 only. The Technique's Weakness is for the first wave (data `StageAbility_Maze_Anaxa_00_Modifier`: `OnEnterBattle`
    // with `ByCompareWaveCount` Equal 1; review-anaxa-implant #10, 2026-12-09; until then every wave got it).
    battle.timeline.bus.on('waveStarted', ({ enemies }) => {
      if (battle.party.get(me).downed) return
      for (const enemy of enemies) entering(enemy)
    })

    /** The chance the enemy is in Qualitative Disclosure: 5 or more Types, while Anaxa is on the field. */
    const disclosure = (enemy: UnitId): number => {
      if (battle.party.get(me).downed) return 0
      const chance = typeDistribution(enemy)
        .slice(DISCLOSURE_TYPES)
        .reduce((sum, p) => sum + p, 0)
      return chance >= 1 - EPSILON ? 1 : chance <= EPSILON ? 0 : chance
    }
    registerWeaknessCounter(battle, me, expectedTypes)

    /**
     * An implant on `enemy`, alive with `chance` (`TAvatar_Anaxa_00_AddWeakness`; the Technique passes its Type, `element`). The
     * talent's Type is drawn by the template's odds: per Type, 1000 if the enemy lacks it, 0.000999 if it holds it but not innately
     * (an implant or Sublimation), 0 if innate; then, when some Type is lacking, every odd becomes max(odd - 1, 0) (999 / 0 / 0). So
     * outside Sublimation the implant is a uniformly random Type the enemy lacks (one more Type), and when it holds all seven
     * (Sublimation) a uniformly random Type it lacks innately, which is one more Type only where no implant holds it (the rest
     * renews the live implant of that Type, `ReplaceByCaster`: 3 turns again). As expected values the lacking Types are weighted by
     * the chance each is lacking (exact when the chances are whole or alike), and a renewal gives the renewed share of that Type's
     * live mass 3 turns again in the implant that holds it (the count of Types unchanged now, its life longer). The marker debuff
     * stands for "has an implant" (one id per enemy).
     */
    const implant = (enemy: UnitId, chance: number, element?: Element) => {
      const landed = Math.min(1, chance)
      if (landed <= EPSILON) return
      const types = new Map<Element, number>()
      /** Per Type, the chance this implant renews a live implant of that Type (`ReplaceByCaster`: 3 turns again). */
      const renews = new Map<Element, number>()
      const open = ELEMENTS.filter((t) => !battle.isWeakTo(enemy, t))
      /** The chance another source's applied Weakness holds `t` (Silver Wolf's implant): held, so not lacking (`ByHasStanceWeak`). */
      const other = (t: Element) => battle.weaknessChance(enemy, t, me)
      /** The chance `t` is lacking: neither his implants nor another source hold it (disjoint, `Battle.weaknessChance`). */
      const lack = (t: Element) => 1 - Math.min(1, implanted(enemy, t) + other(t))
      if (element !== undefined) {
        if (open.includes(element)) {
          types.set(element, landed * lack(element))
          renews.set(element, landed * implanted(enemy, element))
        }
      } else if (sublimated(enemy)) {
        for (const t of open) {
          types.set(t, (landed * lack(t)) / open.length)
          renews.set(t, (landed * implanted(enemy, t)) / open.length)
        }
      } else {
        const lacking = open.reduce((sum, t) => sum + lack(t), 0)
        if (lacking > EPSILON) for (const t of open) types.set(t, (landed * Math.min(1, lacking) * lack(t)) / lacking)
        // With no Type lacking (chance 1 - min(1, lacking)), every Type is held: a uniformly random non-innate one, implanted.
        const full = 1 - Math.min(1, lacking)
        if (full > EPSILON) for (const t of open) renews.set(t, (landed * full) / open.length)
      }
      const added = [...types.values()].reduce((sum, m) => sum + m, 0)
      // A renewal gives that share of the Type's live mass 3 turns again (it stays in its implant: the count of Types is unchanged).
      const appliedIn = timeline.activeTurn?.serial
      for (const [t, renewal] of renews) {
        const held = (implants.get(enemy) ?? []).reduce((sum, entry) => sum + entry.segments.reduce((m, seg) => m + (seg.type === t ? seg.mass : 0), 0), 0)
        if (!(renewal > EPSILON) || !(held > EPSILON)) continue
        const share = Math.min(1, renewal / held)
        for (const entry of implants.get(enemy) ?? []) {
          for (const seg of [...entry.segments]) {
            if (seg.type !== t || seg.mass <= 0) continue
            const renewed = seg.mass * share
            seg.mass -= renewed
            const same = entry.segments.find((x) => x.type === t && x.turnsLeft === IMPLANT_TURNS && x.appliedIn === appliedIn)
            if (same !== undefined && same !== seg) same.mass += renewed
            else if (same === seg) seg.mass += renewed
            else entry.segments.push({ type: t, mass: renewed, turnsLeft: IMPLANT_TURNS, appliedIn })
          }
        }
      }
      if (conditioned !== undefined && conditioned.enemy === enemy) {
        // Inside the extra Skill: the implant lands with its chance given the cast.
        const given = Math.min(1, landed / conditioned.weight) * (added / landed)
        const next = new Array<number>(MAX_WEAKNESS_TYPES + 1).fill(0)
        conditioned.dist.forEach((q, k) => {
          next[k]! += q * (1 - given)
          next[Math.min(MAX_WEAKNESS_TYPES, k + 1)]! += q * given
        })
        conditioned.dist = next
      }
      const list = implants.get(enemy) ?? []
      if (added > EPSILON) {
        list.push({ segments: [...types].filter(([, mass]) => mass > 0).map(([type, mass]) => ({ type, mass, turnsLeft: IMPLANT_TURNS, appliedIn })) })
      }
      implants.set(enemy, list)
      battle.applyDebuff({ id: IMPLANT, target: enemy, source: me, chance: landed, duration: { turns: IMPLANT_TURNS, tick: 'turnEnd' } })
    }

    // A dispel on the enemy (a phase change that dispels) removes every implant on it: J3 recording (MoC 1036 node 3, 2026-12-07,
    // ~425 s), the Judge of Oblivion's Phase II shows only its own three Weakness icons right after implants were shown in phase 1
    // (framework j3-wave2-decode, 2026-12-09). The marker debuff goes with the battle's own dispel.
    timeline.bus.on('enemyDebuffsDispelled', ({ enemy }) => {
      implants.delete(enemy)
    })

    // An implant lasts for 3 of its enemy's turns, counted at the end of each (not the turn it was applied in).
    timeline.bus.on('turnEnd', (turn) => {
      if (!battle.enemies.has(turn.unit)) return
      const list = implants.get(turn.unit)
      if (list === undefined) return
      for (const entry of list) {
        for (const seg of entry.segments) if (seg.appliedIn !== turn.serial) seg.turnsLeft -= 1
        entry.segments = entry.segments.filter((seg) => seg.turnsLeft > 0 && seg.mass > EPSILON)
      }
      implants.set(
        turn.unit,
        list.filter((entry) => entry.segments.length > 0),
      )
    })

    // ---------------------------------------------------------------- Cyrene's Ode to Reason

    /** Whether Ode to Reason's effect is up; a closed window lets the next one give True Knowledge again. */
    const odeActive = (): boolean => {
      const on = battle.cyreneEffect(me).active
      if (!on) trueKnowledgeTurn = undefined
      return on
    }
    const trueKnowledge = () => timeline.modifiers.has(me, TRUE_KNOWLEDGE)
    /** "The next time Anaxa uses Basic ATK or Skill, he gains True Knowledge": once per Ode window, until the start of his next turn. */
    const grantTrueKnowledge = () => {
      if (!odeActive()) return
      const serial = timeline.activeTurn?.serial ?? -1
      if (trueKnowledgeTurn === serial) return
      trueKnowledgeTurn = serial
      timeline.modifiers.apply({ id: TRUE_KNOWLEDGE, target: me, source: me, duration: { turns: 1, tick: 'turnStart' } })
    }

    // ---------------------------------------------------------------- the Skill

    const e4Stacks = () => timeline.modifiers.get(me, E4_ATK)?.stacks ?? 0

    /** The plan of one Skill: a call for the designated hit, one for the covering instances, one per instance left over. */
    const planSkill = (added: number): Call[] => {
      const ids = battle.enemies.ids
      const primary = battle.primary
      const calls: Call[] = [{ designated: true, landings: [{ enemy: primary, land: 1 }] }]
      const others = ids.filter((id) => id !== primary)
      const cover = Math.min(added, others.length)
      if (cover > 0) calls.push({ designated: false, landings: others.map((enemy) => ({ enemy, land: cover / others.length })) })
      for (let i = 0; i < added - cover; i++) calls.push({ designated: false, landings: ids.map((enemy) => ({ enemy, land: 1 / ids.length })) })
      return calls
    }

    /**
     * One Skill. `weight` is the chance it happens at all: 1 for the Skill itself, the Disclosure chance for the extra Skill
     * the Talent unleashes (K21: the damage, toughness, implants, debuffs and energy all scale by it, and no Skill Point is spent).
     */
    const castSkill = (weight: number, extra: boolean) => {
      if (!extra) battle.spendSkillPoints(1)
      grantTrueKnowledge()
      if (e >= 4) {
        timeline.modifiers.apply({
          id: E4_ATK,
          target: me,
          source: me,
          stacks: Math.min(E4_MAX_STACKS, e4Stacks() + weight),
          duration: { turns: 2, tick: 'turnEnd' },
        })
      }
      const added = SKILL_ADDED_INSTANCES + (odeActive() ? ODE_ADDED_INSTANCES : 0)
      // +6 energy per hit (`SPHitRatio` 1) for the designated hit and the 4 base bounces: 30. The Ode's 3 extra bounces give none
      // (data: each bounce's `SPHitRatio` is `(bounce count ? base count) ? 1 : 0`, review AN-5; the comparison's direction is inferred).
      battle.party.gainEnergy(me, SKILL_ENERGY * (1 + SKILL_ADDED_INSTANCES) * weight)
      kernelSkillHits = added
      const calls = planSkill(added)
      /** The chance each enemy is hit at least once by the Skill (given that it happens). */
      const reached = new Map<UnitId, number>()
      for (const call of calls) for (const { enemy, land } of call.landings) reached.set(enemy, 1 - (1 - (reached.get(enemy) ?? 0)) * (1 - land))
      const carried = new Set<UnitId>()
      for (const call of calls) {
        const parts: HitPart[] = call.landings.map(({ enemy, land }): HitPart => {
          // At full weight the calls' independent misses multiply to the true miss chance. A Skill that happens at a chance is
          // all or nothing, so one part per enemy carries its hit chance (weight x the chance the Skill reaches it) and the
          // others carry none (K17).
          let random: HitPart['random']
          if (weight >= 1 - EPSILON) random = call.designated ? undefined : { hits: 1, chance: land, group: 'skill' }
          else {
            random = { hits: 1, chance: carried.has(enemy) ? 0 : weight * reached.get(enemy)!, group: 'skill' }
            carried.add(enemy)
          }
          return {
            shape: 'single',
            target: enemy,
            scaling: s.skill * land * weight,
            hit: 0,
            toughness: (call.designated ? TOUGHNESS_SKILL_DESIGNATED : TOUGHNESS_SKILL_INSTANCE) * land * weight,
            ...(random !== undefined && { random }),
          }
        })
        battle.attack({ attacker: me, ability: 'SKILL', parts })
        // The talent implants a Type with every hit; E1 lowers the DEF of every enemy the Skill hits, 2 of its turns.
        for (const { enemy, land } of call.landings) {
          implant(enemy, land * weight)
          if (e >= 1 && land * weight > EPSILON) {
            battle.applyDebuff({ id: E1_DEF, target: enemy, source: me, flags: E1_DEF_FLAGS, chance: Math.min(1, land * weight), duration: { turns: E1_DEF_TURNS, tick: 'turnEnd' } })
          }
        }
      }
      // E1: after using Skill for the first time, +1 Skill Point (once per battle; a share of it when the first Skill was an extra one).
      if (e >= 1 && firstSkillPoint > EPSILON) {
        const gain = firstSkillPoint * weight
        battle.gainSkillPoints(gain)
        firstSkillPoint -= gain
      }
    }

    /**
     * The Talent's extra Skill, read BEFORE a Basic ATK or Skill (data: `MAvatar_Anaxa_00_PassiveSkill` `OnBeforeSkillUse`: the
     * designated enemy already holds the Disclosure mark when the ability starts, and the ability is not the free Skill; then
     * `TurnInsertAction ControlSkill02` on that enemy, cast after the ability). So the implants the Basic ATK or Skill itself lands
     * do not count for this cast (review AN-1). Returns the read, for `afterAction`.
     */
    const readDisclosure = () => {
      const target = battle.primary
      const chance = disclosure(target)
      if (chance <= EPSILON) return undefined
      // Given the cast (5 or more Types before the ability), P(k Types); the ability's own implants are folded in after it.
      const given = chance < 1 ? typeDistribution(target).map((p, k) => (k >= DISCLOSURE_TYPES ? p / chance : 0)) : undefined
      return { target, chance, given, implantsBefore: (implants.get(target) ?? []).length }
    }

    /** Casts the extra Skill that the read before the ability decided, at its chance (see the header). */
    const afterAction = (read: ReturnType<typeof readDisclosure>) => {
      if (read === undefined || battle.enemies.ids.length === 0) return
      const { target, chance, given } = read
      // Priced in the state that triggers it: the designated enemy was in Disclosure for certain before the ability, with the Types
      // conditioned on 5 or more, moved up by the implants the ability itself landed on it (independent of that state). A target the
      // ability defeated is replaced by a random enemy ("cast on one random enemy instead": the battle's primary), unconditioned.
      if (given !== undefined && battle.enemies.has(target)) {
        let dist = given
        for (const landed of (implants.get(target) ?? []).slice(read.implantsBefore).map(implantChance)) {
          const next = new Array<number>(MAX_WEAKNESS_TYPES + 1).fill(0)
          dist.forEach((q, k) => {
            next[k]! += q * (1 - landed)
            next[Math.min(MAX_WEAKNESS_TYPES, k + 1)]! += q * landed
          })
          dist = next
        }
        conditioned = { enemy: target, dist, weight: chance }
      }
      try {
        battle.performAction(me, 'skill_extra', 'skill', () => castSkill(chance, true))
      } finally {
        conditioned = undefined
      }
    }

    // Roaming Signifier: at the start of his turn, +30 energy if no enemy is in Disclosure (the chance none is, enemies independent).
    // ERR-scaled: MAvatar_Anaxa_00_PassiveSkill uses ModifySPNew AddValue (framework review AN-9, 2026-12-08).
    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit !== me) return
      const none = battle.enemies.ids.reduce((product, enemy) => product * (1 - disclosure(enemy)), 1)
      if (none > EPSILON) battle.party.gainEnergy(me, IDLE_ENERGY * none)
    })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => {
            const read = readDisclosure()
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.party.gainEnergy(me, BASIC_ENERGY + BASIC_TRACE_ENERGY)
              grantTrueKnowledge()
              const target = battle.primary
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, target, hit: 0, toughness: TOUGHNESS_BASIC }] })
              implant(target, 1)
            })
            afterAction(read)
          },
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () => {
            const read = readDisclosure()
            battle.performAction(me, 'skill', 'skill', () => castSkill(1, false))
            afterAction(read)
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(me).energy >= MAX_ENERGY - EPSILON,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              battle.party.setEnergy(me, 0)
              // Sublimation first: every enemy has all seven Types before the hit, until the start of its turn. It ends before
              // the enemy acts, so the turn is not skipped (header: SUBLIMATION ENDS BEFORE THE ACTION).
              for (const enemy of battle.enemies.ids) {
                battle.applyDebuff({ id: SUBLIMATION, target: enemy, source: me, duration: { turns: 1, tick: 'turnStart' } })
              }
              // Every Type is a weakness in Sublimation, Wind included, so the toughness is removed whatever the scenario's list says.
              battle.attack({
                attacker: me,
                ability: 'ULT',
                parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT, ignoresWeakness: true }],
              })
              for (const enemy of battle.enemies.ids) implant(enemy, 1)
              battle.party.gainEnergy(me, ULT_ENERGY)
            }),
        },
      },

      quantities: {
        weakness_types: () => expectedTypes(battle.primary),
        disclosure: () => disclosure(battle.primary),
        true_knowledge: () => trueKnowledge(),
        e4_stacks: () => e4Stacks(),
        erudition_members: () => battle.members.filter((m) => m.kit.path === 'Erudition').length,
      },

      attackerState: (enemy: UnitId) => {
        const chance = disclosure(enemy)
        const injected: InjectedBuff[] = chance >= 1 ? levelBuff('DMG_PERCENT', disclosureDelta, 'self', 'Anaxa Qualitative Disclosure') : []
        // A partial Disclosure is its DMG bonus times the chance (DMG% is additive in the kernel, so this is its expected value).
        if (chance > 0 && chance < 1) injected.push({ stat: 'DMG_PERCENT', value: chance * s.disclosure, target: 'self', label: 'Qualitative Disclosure' })
        // Sublimation adds Weaknesses only: its modifier (`MAvatar_Anaxa_00_UltraDebuff`) has `StackWeakness` and no RES task, so the
        // enemy's Wind RES stays (review AN-2; a weakness does not lower RES by itself: Silver Wolf's implant states its RES cut apart).
        return {
          characterConditionals: {
            skillHits: kernelSkillHits,
            exposedNature: chance >= 1,
            eruditionTeammateBuffs: true,
            enemyWeaknessTypes: expectedTypes(enemy),
            cyreneSpecialEffect: trueKnowledge(),
            e1DefPen: e >= 1 && certain(battle.presence(enemy, E1_DEF)),
            e2ResPen: e >= 2 && certain(battle.presence(enemy, E2_RES)),
            e4AtkBuffStacks: e >= 4 ? e4Stacks() : 0,
            e6Buffs: e >= 6,
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      // Imperative Hiatus and E6 reach every ally; E1's and E2's debuffs are on the enemy, so they reach every ally's price; True
      // Knowledge reaches the Erudition characters (Fribbels filters by the attacker's path itself).
      teammateState: (_attacker: Member, enemy: UnitId) => ({
        characterConditionals: {
          eruditionTeammateBuffs: true,
          cyreneSpecialEffect: trueKnowledge(),
          e1DefPen: e >= 1 && certain(battle.presence(enemy, E1_DEF)),
          e2ResPen: e >= 2 && certain(battle.presence(enemy, E2_RES)),
          e6Buffs: e >= 6,
        },
      }),

      onBattleStart: ({ techniques }) => {
        for (const enemy of battle.enemies.ids) entering(enemy)
        // One Technique entry (`StageAbility_Maze_Anaxa_00_Modifier` `OnEnterBattle`): its Weakness implants are inflicted during it
        // (Acheron's Talent; DESIGN.md "Debuffs inflicted and ability uses"). Per enemy still after E2's implant.
        if (techniques) battle.techniqueEntry(me, () => { for (const enemy of battle.enemies.ids) techniqueWeakness(enemy) })
      },
    }
  },
}
