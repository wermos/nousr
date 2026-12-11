import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { type AbilityKey, levelBuff, levelsOf, type LevelView } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Trailblazer (Remembrance) (8008, Stelle; Caelus 8007 runs this kit through data/character-aliases.json, characterAliases.ts), from
 * the 4.7.0 in-game text
 * (`node tools/gamedata/kit-text.mjs 8008`) and the ability configs of the datamine at 957e082 (`.gamedata-full/Config/`:
 * ConfigAbility/Avatar/Avatar_PlayerBoy_30_Ability.json, ConfigAbility/Servant/Servant_PlayerBoyServant_30_Ability.json, their
 * parameters through ConfigCharacter/Avatar/Avatar_PlayerBoy_30_Config.json and ConfigCharacter/Servant/
 * Servant_PlayerBoyServant_30_Config.json; Stelle's Avatar_PlayerGirl_30 file only re-plays the same abilities). Remembrance, Ice,
 * 160 energy, ability version 0. Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/character/8000/TrailblazerRemembrance.ts`.
 * All traces are taken as unlocked (the project's max-traces rule; Fribbels does the same) and every ability is at the level the
 * eidolon gives (Fribbels' `SKILL_TALENT_MEMO_TALENT_3_ULT_BASIC_MEMO_SKILL_5`, the same eidolons as the text): Skill, Talent Lv12 and
 * the Memosprite Talent Lv7 from E3; Ultimate Lv12, Basic ATK Lv7 and the Memosprite Skill Lv7 from E5.
 * Levels (local fork 2026-12-11; data/levels/8008.json, and 8007.json for Caelus): the kit follows every ability level and A2 / A4 / A6
 * (`levelsModelled`), and the special trace (the scan's `special`). Below an ability's maximum, its numbers come from the member's own
 * table row (`trailblazerRemembranceLevelled`): Basic ATK 100% and the Enhanced Basic ATK's 120% per part (Basic ATK row, param 0), the
 * Skill's heal on Mem 60% (Skill, 0), the Ultimate's 240% (Ultimate, 0), Mem's Max HP 80% + 640 (Talent, 1 and 3), Baddies! Trouble!
 * 36% x 4 + 90% (Memosprite Skill 1800701, 0 and 2), Mem's Support 28% (1800707, 0), Friends! Together! 12% + 24% (Memosprite Talent
 * 1800703, 0 and 1) (numbers at the trace tree's maximum). The other parameters of those rows (Charges, turns, the 100% advance, Mem's
 * SPD 130, energy per Charge) are the same at every level. Fribbels applies Mem's Support and the team CRIT DMG at the maximum level
 * itself, so below it the difference is injected (`supportLevelBuff`, `teamCdLevelBuff`). Traces: B1 = A2 Rhapsode's Scepter (point
 * 8008101, ascension 2, [30%, 40%]), B2 = A4 Petite Parable (8008102, ascension 4, [5%]), B3 = A6 Magnets and Long Chains (8008103,
 * ascension 6, [100, 10, 2%, 20%]); the special trace Unfinished Epilogue is point 8008501 (`PointSpecial1`, [2], not in any level
 * table): locked, she gains no Epic, so the Enhanced Basic ATK never comes. Locked minor traces: the kernel drops their stats.
 *
 * Abilities (numbers at E6; the E0 values are in `trailblazerRemembranceScalings`)
 * - Basic ATK (Leave It to Me!): +20 energy, +1 Skill Point, 110% ATK Ice to one enemy, toughness 30.
 * - Enhanced Basic ATK (Together, We Script Tomorrow!): replaces the Basic ATK while she holds "Epic" and Mem is on the field. +30
 *   energy, +1 Skill Point, consumes 1 Epic; a Joint ATK on all enemies: 132% of her ATK and 132% of Mem's ATK, toughness 30 in all,
 *   half from each part (config: each part's StanceValue is the ability's /2); then Mem +10% Charge. Fribbels' BASIC hits 0 (hers) and
 *   1 (Mem's, `BASIC | MEMO`) with `enhancedBasic`. Her part is dealt first (config: `Skill11_Phase02` hits at timestamp 2.83, Mem's `Skill11_Together` at 2.833); Mem's carries
 *   `dealtBy` (a Mem kill).
 * - Skill (I Choose You!): +30 energy, -1 Skill Point. Summons Mem; with Mem on the field instead heals Mem 66% of Mem's Max HP and
 *   gives it 10% Charge (config Skill21).
 * - Ultimate (Together, Mem!): costs 160, +5 energy. Summons Mem if needed, gives it 40% Charge (and the +5 energy, config
 *   `Skill03_Phase02_Charge`, both BEFORE the hit), then Mem deals 264% of its ATK Ice to all enemies, toughness 60 each (Fribbels' ULT
 *   hit 0, a Mem hit; `dealtBy` Mem). E6: CRIT Rate 100% for it (`e6UltCrBoost`). Afterwards she gains 1 Epic (max 2; trace below).
 * - Talent (Almighty Companion): Mem's base SPD 130 and Max HP 86% of hers + 688. Charge from energy: every positive energy change of
 *   any ally (after Energy Regeneration Rate and the cap: the engine's `energyGained`) adds to a tally while Mem is on the field; each
 *   whole 10 of the tally is 1% Charge, the remainder kept (config `MAvatar_PlayerBoy_30_Halo_ListenSPChange` + the passive's
 *   `floor(TeamAddSP / 10)`). The tally restarts at 0 whenever Mem is summoned.
 * - Mem (memosprite 18007): SPD 130 (no inheritance), aggro 100 (4 points), targetable, DEF = hers.
 *   - Charge (config `CurEnergy`, max 100). At 100 Mem takes action at once (`SetActionDelay 0`: advanced 100%) and its next action is
 *     "Lemme! Help You!"; below 100 it uses "Baddies! Trouble!". Charge above 100 is lost.
 *   - Baddies! Trouble! (Memosprite Skill): 4 bounces of 39.6% of Mem's ATK on random enemies (toughness 15 each) and 99% on all
 *     enemies (toughness 30); +10 energy for her (see IN-GAME CHECKs). Fribbels' MEMO_SKILL hit 0 for both, priced per 100%.
 *   - Lemme! Help You! (Memosprite Skill): Charge to 0, then advances one ally 100% (not Mem itself) and grants it "Mem's Support" for
 *     3 turns; +10 energy for her. The ally is the kit option `support_target` (default: the first other member in party order; the
 *     user plays it on Archer). In game the player picks the target at each cast (config `FriendSelect`), while its timing is forced
 *     (it comes the moment Charge reaches 100%); NouSR keeps one target for the run, so it can land on a turn with no Skill Points
 *     (framework review RMC-R4, a policy question, open). The cast declares its target (`Battle.targetAlly(mem, target)`, first in
 *     the action: the config's Skill11 is `UseType SelectEntity` / `TargetType FriendSelect`, an ability on one ally, which equipment
 *     listening to `OnBeforeSkillUse` sees, e.g. Victory In a Blink worn by her).
 *   - Mem's Support: each DMG instance the holder deals adds True DMG of 30% of it (A6: +2% per 10 Max Energy above 100, at most
 *     +20%; E4: +6% for a holder with 0 Max Energy). Fribbels' teammate `memsSupport` / `energyTrueDmgValue` / `e4TrueDmgBoost`
 *     (TRUE_DMG_MODIFIER). The A6 bonus is the kit's, injected as TRUE_DMG: `min(floor((Max Energy - 100) / 10) x 2%, 20%)` in the
 *     config (`TServant_PlayerBoyServant_30_RefreshDamagePercentage`), on the holder's Max Energy (Archer 220: +20%). Fribbels'
 *     `energyTrueDmgValue` is left off: it has no floor and reads its metadata Max Energy, which for a character with no energy can be
 *     wrong (Castorice's `max_sp` is 120 there: +4%, where the config's `MaxSP` 0 gives 0; computed with the real kernel). The injection
 *     is a 'team' buff (a teammate's buff reaches the attacker only that way), so at E0 it also reaches the holder's memosprite, which
 *     Fribbels' own 30% does not; the same as E1's copy from E1 on. E1: the holder's CRIT Rate +10% (`e1CrBuff`), and the Support is copied to
 *     the holder's memosprite / memomaster (a memosprite's damage is priced as its owner's, so holding it on the member covers both).
 *   - Friends! Together! (Memosprite Talent): while Mem is on the field, every ally's CRIT DMG +13.2% of Mem's CRIT DMG + 26.4%
 *     (`teamCdBuff`, the teammate value `memCDValue` = Mem's live `CriticalDamageBase`: her basic CRIT DMG plus the in-battle
 *     `CriticalDamageBase` buffs recorded on Mem's modifiers, `ModifierStore.critDmgBase`, such as Hero of Triumphant Song's +30%;
 *     config `OnAbilityPropertyChange CriticalDamageBase` re-adds the buff with the live value).
 *   - Go, Mem, Go!: summoned, +50% Charge. No... Regrets: when Mem disappears (HP to 0), her action advances 25%.
 * - Technique (Memories Back as Echoes): at the start of battle all enemies are delayed 50%, and again at the start of each later wave
 *   a Technique reaches (`Battle.techniqueAffectsWave`: every wave of a Memory of Chaos stage). Config `MAvatar_PlayerBoy_30_Maze` /
 *   `_Maze_Damage`: OnEnterBattle (every wave entry) gated only by `ByIsMazeSkillAffectCurrentWave`, no wave-count check (unlike her A2
 *   or Archer's Technique); seen at wave 2 in two showcase recordings. Its 100% ATK Ice AoE at each such wave is dealt outside any
 *   action (`Battle.techniqueAttack`, no Toughness), priced on her plain Basic ATK request (Fribbels has no Technique hit).
 * - Traces: Rhapsode's Scepter (battle start, first wave only: her action advances 30%; the first summon +40% Charge, config
 *   `ListenFirstSummon`), Petite Parable (Baddies! Trouble! +5% Charge, before its hits), Magnets and Long Chains (the A6 above),
 *   Unfinished Epilogue (special trace, PointSpecial1: Epic after each Ultimate, max 2, and the Enhanced Basic ATK).
 * - E1 above. E2: when an ally memosprite other than Mem uses an ability, +8 energy for her, once per her turn (reset at her turn start).
 *   E3 / E5 levels. E4: +3% Charge when an ally target with 0 Max Energy uses an ability (Mem itself counted: an unverified reading, below), and
 *   the +6% above. E6: the Ultimate's CRIT Rate 100%.
 *
 * Text against config (the config is followed):
 * - E4: `M_PlayerBoy_30_Rank04` listens to `OnListenBeforeSkillUse` of `AllTeamMemberWithUnselectable.WithServantAndDummyCharacter` with
 *   `ByCompareAbilityProperty MaxSP <= 0`. The kit counts Mem as such an ally (a memosprite has `maxEnergy` 0 in the engine), so each of
 *   Mem's own actions gives +3% (before the action; Lemme! Help You! then sets Charge to 0, so only Baddies! Trouble! keeps it).
 *   UNVERIFIED (framework review-rmc-8008-2026-12-08 finding 1, RMC-E4M; re-read 2026-12-08): no table or config gives Mem's `MaxSP`.
 *   Against the reading: Mem's config syncs every property except the SPD ones (`SyncPropertyExceptList`; Castorice's and Cyrene's also
 *   exclude HP), so Mem may carry her 160; every memosprite config runs `Avatar_Common_PassiveSkill` (the kill-energy `Local_SPAdd`), and
 *   the engine's `AllTeammateOnlyAddSPOnceForServant` alias exists so a team-wide energy gain is not given twice through a memosprite,
 *   both hints that a memosprite shares its owner's energy bar; "WithServant" would then be there for the memosprite of a 0-energy owner
 *   (Castorice's Pollux). For: the engine gives memosprites no energy bar. IN-GAME CHECK RMC-E4M (Baddies! Trouble! +9% kit, +6% if not).
 * - Enhanced Basic ATK energy +30: her hit (`Avatar_PlayerBoy_30_Skill11_Phase02`) carries `SPHitRatio 1` of the skill's SPBase 30 (table
 *   800808, text "energy +30"). Mem's half (`Servant_PlayerBoyServant_30_Skill11_Together`) carries `SPHitRatio 1` too, but that ability
 *   belongs to Mem's SkillP01 (Friends! Together!, 1800703, no SPBase in AvatarServantSkillConfig), and the same design gives her the
 *   Ultimate's +5 by an explicit `ModifySPNew` in her own `Skill03_Phase02_Charge` with no SPHitRatio on Mem's Ultimate hit: read as 0
 *   from Mem's hit (framework review-rmc-8008-2026-12-08 finding 2, re-read 2026-12-08). Which SPBase a hit's ratio multiplies is engine
 *   code, not data: IN-GAME CHECK RMC-EB (+30 x (1 + ERR) kit, +60 x (1 + ERR) if Mem's hit counts).
 * - The Talent's "every 10 Energy" counts each whole 10 and carries the rest, and counts only while Mem is on the field (the halo's
 *   `ByCompareTargetCount CasterServant >= 1`); the text says neither.
 * - The Ultimate's 40% Charge and its +5 energy come before Mem's hit, and Epic after the whole Ultimate (`OnAfterSkillUse`).
 * - "Mem immediately takes action" at 100%: `SetActionDelay 0` (an advance to the front), not an extra turn, and on every Charge change
 *   that leaves it at 100% (a ready Mem whose gauge was reset at a wave change goes to the front again at the next Charge gain).
 * - The Enhanced Basic ATK's halves: hers first (timestamps above), so Hero of Triumphant Song's buff from Mem's attack in the same action
 *   does not cover her half (the earlier attacks' buff usually does).
 *
 * IN-GAME CHECK notes (also in docs/in-game-checks.md, "Trailblazer (Remembrance)", RMC-1 to RMC-13):
 * - Mem's own energy (+10 for each Memosprite Skill in the skill table) goes to her, scaled by her Energy Regeneration Rate, as Hyacine's
 *   Little Ica's does (the config's `ModifySPNew` on the servant does not say where it lands). It feeds the Talent's tally.
 * - Mem's base CRIT DMG for the team buff = her out-of-combat CRIT DMG (`stats.critDmg`, the kernel's basic stats: base, traces, light
 *   cone, relics, always-on set parts). Assumes Mem's CRIT DMG equals hers. In-battle `CriticalDamageBase` buffs on Mem count when a
 *   modifier records them (`critDmgBase`); a buff whose module does not record it is missed.
 * - A newly summoned Mem enters with a full action gauge (no text gives it an advance), unless its Charge reaches 100%.
 * - Mem's Support lasts 3 of the holder's turns, counted at the end of each (Archer's Circuit Connection Skills are one turn).
 * - The Skill's heal on Mem is 66% of Mem's Max HP with no Outgoing Healing bonus.
 * - A downed `support_target` is replaced by the first other standing member (then herself). In game the player picks at each cast.
 * - Mem stands just right of her for blasts and sweeps (`MemospriteSpec.position` default); the recordings show it at the line's right end.
 * - The Technique at later Pure Fiction / Apocalyptic Shadow waves (`Battle.techniqueAffectsWave`: no).
 * - The Technique's hit: its DMG bonuses read as her Basic ATK's (Fribbels has no Technique hit). Check: the 6-cost creator clear's
 *   wave-2 hit of 1,428 on Hoolay (their build); the account's own number at battle start.
 * - E4's +3% before Lemme! Help You! is wiped by its reset (config order: the listener runs before the skill's own tasks).
 * - RMC-E4M: E4 counts Mem's own actions (Mem as an ally with 0 Max Energy; above). RMC-EB: the Enhanced Basic ATK gives +30, not +60.
 * - RMC-SP: the scan's `traces.special` is Unfinished Epilogue (her only `PointSpecial` point, 8008501; true on the user's fully built
 *   8008). Locked: no Epic and no Enhanced Basic ATK.
 *
 * NOT MODELLED:
 * - The Enhanced Basic ATK's "dispel all Crowd Control debuffs on Mem" and the Skill's dispel (allies carry no debuffs here).
 * - Lemme! Help You! on Mem itself, or on a memosprite (the option names party members only).
 * - E2's trigger by "insert abilities" of memosprites that are not actions in this engine.
 * - The team CRIT DMG's injected difference below the Memosprite Talent's maximum is plain CRIT DMG, where Fribbels books its own as
 *   unconvertible too (only a CRIT DMG conversion would see it), and for her own hits it uses `memCritDmg`, not Fribbels' live Mem.
 * - A target chosen per cast for Lemme! Help You! (the option is one member for the run; review RMC-R4).
 */

const MAX_ENERGY = 160
const BASIC_ENERGY = 20
const ENHANCED_ENERGY = 30
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const MEM_SKILL_ENERGY = 10

export const MAX_CHARGE = 100
const SUMMON_CHARGE = 50
const FIRST_SUMMON_CHARGE = 40
const SKILL_CHARGE = 10
const ULT_CHARGE = 40
const ENHANCED_CHARGE = 10
const PARABLE_CHARGE = 5
const E4_CHARGE = 3
/** Energy per 1% Charge (SkillP01 param 2). */
const ENERGY_PER_CHARGE = 10
/** The config's `SetDynamicValueByAdsorption` threshold: a tally within this of a whole number is that number. */
const ADSORPTION = 1e-4

const MEM_SPD = 130
/** 100 aggro in the game data, over 25 per point. */
const MEM_AGGRO = 4
const MEM_BOUNCES = 4
const SUPPORT_TURNS = 3
const SUPPORT_ADVANCE = 1
const DEATH_ADVANCE = 0.25
const BATTLE_START_ADVANCE = 0.3
const TECHNIQUE_DELAY = 0.5
/** The Technique's hit: 100% of her ATK to all enemies (text; config DamagePercentage). */
const TECHNIQUE_ATK = 1
const MAX_EPIC = 2
const E2_ENERGY = 8
/** A6 (PointB3 [100, 10, 0.02, 0.2]): above 100 Max Energy, per whole 10, up to the cap. */
const A6 = { base: 100, step: 10, per: 0.02, max: 0.2 }
const EPSILON = 1e-9

const TOUGHNESS_BASIC = 30
/** Each part of the Enhanced Basic ATK: the ability's 30 over 2. */
const TOUGHNESS_ENHANCED_PART = 15
const TOUGHNESS_ULT = 60
const TOUGHNESS_BOUNCE = 15
const TOUGHNESS_MEM_AOE = 30

export const TRAILBLAZER_REMEMBRANCE_ID = '8008'
export const SUPPORT_MODIFIER = 'trailblazerRemembrance.mems_support'
export const memId = (me: string): UnitId => `${me}.mem`

/** Ability numbers by eidolon (the in-game Lv6 / Lv7 and Lv10 / Lv12 lines). */
export function trailblazerRemembranceScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e5 ? 1.1 : 1.0,
    /** Each part of the Enhanced Basic ATK (hers and Mem's). */
    enhanced: e5 ? 1.32 : 1.2,
    skillHeal: e3 ? 0.66 : 0.6,
    ult: e5 ? 2.64 : 2.4,
    memHp: e3 ? { pct: 0.86, flat: 688 } : { pct: 0.8, flat: 640 },
    bounce: e5 ? 0.396 : 0.36,
    memAoe: e5 ? 0.99 : 0.9,
    /** Mem's Support True DMG share (Memosprite Skill level). */
    trueDmg: e5 ? 0.3 : 0.28,
    /** Friends! Together!: share of Mem's CRIT DMG and flat part. */
    teamCd: e3 ? { pct: 0.132, flat: 0.264 } : { pct: 0.12, flat: 0.24 },
  }
}

/** Mem's skill rows (servant 18007, shared by Caelus and Stelle): Baddies! Trouble!, Lemme! Help You!, Friends! Together!. */
const MEM_SKILL_ID = '1800701'
const MEM_SUPPORT_ID = '1800707'
const MEM_TALENT_ID = '1800703'

/**
 * The ability numbers at the member's own levels (K15a, local fork 2026-12-11): an ability below its maximum takes the level table's
 * row at the member's level (data/levels/<her id>.json; her rows are her own id's, 8008xx or Caelus' 8007xx); at the maximum it is
 * `trailblazerRemembranceScalings(eidolon)`, the same numbers (the tests check the table against them), so a member at the maximum runs
 * exactly as before. `delta`: what Fribbels' two level-dependent buffs, which it applies at the eidolon's maximum level itself, are off
 * by: Mem's Support True DMG (`memsSupport`, trueDmgScaling) and the team CRIT DMG (`teamCdBuff`: share x Mem's CRIT DMG + flat). All 0
 * at the maximum.
 */
export function trailblazerRemembranceLevelled(eidolon: number, lv: LevelView) {
  const top = trailblazerRemembranceScalings(eidolon)
  const own = (n: string) => `${lv.table?.character ?? TRAILBLAZER_REMEMBRANCE_ID}${n}`
  const at = (key: AbilityKey, skill: string, param: number, max: number) => (lv.below(key) ? lv.value(key, skill, param) : max)
  const trueDmg = at('memo_skill', MEM_SUPPORT_ID, 0, top.trueDmg)
  const teamCd = { pct: at('memo_talent', MEM_TALENT_ID, 0, top.teamCd.pct), flat: at('memo_talent', MEM_TALENT_ID, 1, top.teamCd.flat) }
  return {
    basic: at('basic', own('01'), 0, top.basic),
    enhanced: at('basic', own('08'), 0, top.enhanced),
    skillHeal: at('skill', own('02'), 0, top.skillHeal),
    ult: at('ult', own('03'), 0, top.ult),
    memHp: { pct: at('talent', own('04'), 1, top.memHp.pct), flat: at('talent', own('04'), 3, top.memHp.flat) },
    bounce: at('memo_skill', MEM_SKILL_ID, 0, top.bounce),
    memAoe: at('memo_skill', MEM_SKILL_ID, 2, top.memAoe),
    trueDmg,
    teamCd,
    delta: { trueDmg: trueDmg - top.trueDmg, teamCdPct: teamCd.pct - top.teamCd.pct, teamCdFlat: teamCd.flat - top.teamCd.flat },
  }
}

export interface TrailblazerRemembranceOptions {
  /** The member Mem gives "Mem's Support" to with Lemme! Help You!. Left out: the first other member in party order. */
  supportTarget?: string
}

export function makeTrailblazerRemembrance(options: TrailblazerRemembranceOptions = {}): Kit {
  return {
    characterId: TRAILBLAZER_REMEMBRANCE_ID,
    path: 'Remembrance',
    element: 'Ice',
    maxEnergy: MAX_ENERGY,
    // Fribbels has no buffed version: only the original kit (K13).
    abilityVersions: [0],
    levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent', 'memo_skill', 'memo_talent'], majorTraces: [1, 2, 3] },

    create(battle: Battle, self: Member): KitInstance {
      const { timeline, party } = battle
      const me = self.key
      const e = self.eidolon
      const lv = levelsOf(self)
      const s = trailblazerRemembranceLevelled(e, lv)
      const mem = memId(me)
      /** A2 Rhapsode's Scepter (B1), A4 Petite Parable (B2), A6 Magnets and Long Chains (B3); the special trace Unfinished Epilogue. */
      const traces = { a2: lv.major(1), a4: lv.major(2), a6: lv.major(3), epilogue: lv.special() }
      const modifiers = timeline.modifiers

      if (options.supportTarget !== undefined && !battle.members.some((m) => m.key === options.supportTarget)) {
        throw new Error(`${me}: support_target "${options.supportTarget}" is not a member of this team`)
      }

      let present = false
      let charge = 0
      /** The Talent's tally of energy (config `TeamAddSP`). */
      let tally = 0
      /** Charge reached 100%: Mem's next action is Lemme! Help You! (config `M_PlayerBoyServant_30_EnableSkill`). */
      let ready = false
      let firstSummonDone = false
      let epic = 0
      /** True while the Enhanced Basic ATK resolves (the kernel's `enhancedBasic`, the light cone's boost). */
      let enhancing = false
      /** E2: triggers left this turn of hers. */
      let e2Left = 1

      const onField = () => present && battle.isMemosprite(mem)

      // ---------------------------------------------------------------- Charge

      const addCharge = (n: number) => {
        if (!onField() || !(n > 0)) return
        const reached = charge < MAX_CHARGE - EPSILON
        charge = Math.min(MAX_CHARGE, charge + n)
        if (charge >= MAX_CHARGE - EPSILON) {
          charge = MAX_CHARGE
          ready = true
          // "When the Charge reaches 100%, Mem immediately takes action": the config's `CurEnergy` change callback runs
          // `SetActionDelay 0` on EVERY change that leaves Charge at 100%, so a Mem already ready is put at the front again (after a wave
          // change resets its gauge, say). Not during Mem's own turn once ready (its Lemme! Help You!): the skill's delay cost overwrites
          // it there. Reached during its own Baddies! Trouble!, it acts again at once (`ModifyCurrentSkillDelayCost 0`).
          if (timeline.has(mem) && (reached || timeline.activeTurn?.unit !== mem)) timeline.advance(mem, 1)
        }
      }

      timeline.bus.on('energyGained', ({ unit, amount }) => {
        if (!onField() || !battle.isAlly(unit) || !(amount > 0)) return
        tally += amount
        const near = Math.round(tally)
        if (Math.abs(tally - near) < ADSORPTION) tally = near
        const whole = Math.floor(tally / ENERGY_PER_CHARGE)
        if (whole <= 0) return
        tally -= whole * ENERGY_PER_CHARGE
        addCharge(whole)
      })

      // ---------------------------------------------------------------- Mem

      const summon = () => {
        if (onField()) return
        battle.addMemosprite({
          id: mem,
          owner: me,
          name: 'mem',
          maxHp: s.memHp.pct * party.get(me).maxHp + s.memHp.flat,
          baseAggro: MEM_AGGRO,
          baseSpd: MEM_SPD,
          takeTurn: memTurn,
        })
        present = true
        charge = 0
        ready = false
        tally = 0
        addCharge(SUMMON_CHARGE)
        if (!firstSummonDone) {
          firstSummonDone = true
          if (traces.a2) addCharge(FIRST_SUMMON_CHARGE)
        }
      }

      timeline.bus.on('memospriteRemoved', ({ unit, reason }) => {
        if (unit !== mem) return
        present = false
        ready = false
        charge = 0
        // No... Regrets (a Deathrattle: not when the owner's downing force-kills it).
        if (reason === 'hp' && !party.get(me).downed && timeline.has(me)) timeline.advance(me, DEATH_ADVANCE)
      })

      /** The member that receives Mem's Support: the option, else the first other member; a downed one is replaced. */
      const supportTarget = (): string => {
        const standing = (key: string) => !party.get(key).downed
        const named = options.supportTarget
        if (named !== undefined && standing(named)) return named
        const other = battle.members.find((m) => m.key !== me && standing(m.key))
        return other?.key ?? me
      }

      const baddiesTrouble = () => {
        battle.performAction(mem, 'baddies_trouble', 'skill', () => {
          if (traces.a4) addCharge(PARABLE_CHARGE)
          const parts: HitPart[] = [
            { shape: 'bounce', scaling: s.bounce, hits: MEM_BOUNCES, hit: 0, toughness: TOUGHNESS_BOUNCE },
            { shape: 'aoe', scaling: s.memAoe, hit: 0, toughness: TOUGHNESS_MEM_AOE },
          ]
          battle.attack({ attacker: me, ability: 'MEMO_SKILL', parts })
          party.gainEnergy(me, MEM_SKILL_ENERGY)
        })
      }

      const lemmeHelpYou = () => {
        battle.performAction(mem, 'lemme_help_you', 'skill', () => {
          const target = supportTarget()
          // An ability aimed at one ally (Servant_PlayerBoyServant_30_Config Skill11: UseType SelectEntity, TargetType
          // FriendSelect): declared first, as the game's OnBeforeSkillUse listeners see it (Victory In a Blink's MEquip_21050_Sub1).
          battle.targetAlly(mem, target)
          charge = 0
          ready = false
          if (timeline.has(target)) timeline.advance(target, SUPPORT_ADVANCE)
          modifiers.apply({ id: SUPPORT_MODIFIER, target, source: me, duration: { turns: SUPPORT_TURNS, tick: 'turnEnd' } })
          party.gainEnergy(me, MEM_SKILL_ENERGY)
        })
      }

      function memTurn(): void {
        if (!onField()) return
        if (ready) lemmeHelpYou()
        else baddiesTrouble()
      }

      // ---------------------------------------------------------------- eidolons

      timeline.bus.on('turnStart', ({ unit }) => {
        if (unit === me) e2Left = 1
      })

      timeline.bus.on('actionStarted', ({ actor, kind }) => {
        // E2: an ally memosprite other than Mem uses an ability, a follow-up included (M_PlayerBoy_30_Rank02: OnListenBeforeSkillUse
        // and OnListenInsertAbilityStart of `ServantEntityList - Caster.GetServant`, TeamLight; a summon is no servant; review RMC-R5).
        if (e >= 2 && battle.isMemosprite(actor) && actor !== mem && battle.isAlly(actor) && e2Left > 0 && !party.get(me).downed) {
          e2Left -= 1
          party.gainEnergy(me, E2_ENERGY)
        }
        if (kind === 'followUp' || kind === 'elationSkill') return
        // E4: an ally target with 0 Max Energy actively uses an ability (Mem included, by the config).
        if (e >= 4 && party.has(actor) && battle.isAlly(actor) && party.get(actor).maxEnergy <= 0) addCharge(E4_CHARGE)
      })

      // ---------------------------------------------------------------- pricing

      const holds = (key: string) => modifiers.has(key, SUPPORT_MODIFIER)
      /**
       * Mem's live `CriticalDamageBase` as the team buff reads it: her basic CRIT DMG (IN-GAME CHECK RMC-2) plus every in-battle
       * `CriticalDamageBase` buff on Mem that a modifier records (`ModifierStore.critDmgBase`: Hero of Triumphant Song's +30%).
       */
      const memCritDmg = (): number => {
        const sheet = self.stats.critDmg
        if (sheet === undefined) throw new Error(`${me}: Trailblazer (Remembrance) needs the member's basic CRIT DMG (stats.critDmg) for Mem's team buff`)
        return sheet + (onField() ? modifiers.critDmgBase(mem) : 0)
      }
      const supportSwitches = (key: string) => {
        const on = holds(key)
        return {
          memsSupport: on,
          // The A6 bonus is the kit's own (`a6Buff`): Fribbels' switch would read its metadata Max Energy without the config's floor.
          energyTrueDmgValue: false,
          e1CrBuff: e >= 1 && on,
          e4TrueDmgBoost: e >= 4 && on && party.get(key).maxEnergy <= 0,
        }
      }

      /**
       * Magnets and Long Chains (A6) for the holder `key`, as the config computes it: min(floor((Max Energy - 100) / 10) x 2%, 20%), on the
       * holder's Max Energy in the party (0 for a character with no energy). Injected as TRUE_DMG, added to Fribbels' 30% (+ E4's 6%).
       */
      const a6Buff = (key: string, target: 'self' | 'team'): InjectedBuff[] => {
        if (!traces.a6 || !holds(key)) return []
        const steps = Math.floor(Math.max(0, party.get(key).maxEnergy - A6.base) / A6.step + EPSILON)
        const value = Math.min(A6.max, steps * A6.per)
        return value > 0 ? [{ stat: 'TRUE_DMG', value, target, label: "Mem's Support: Magnets and Long Chains (A6)" }] : []
      }

      /**
       * K15a: Fribbels prices Mem's Support at the Memosprite Skill's maximum level for the eidolon (28%, E5 30%); below it, the difference
       * to the member's level (Lemme! Help You!'s row, parameter 0) for the holder `key`. Nothing at the maximum.
       */
      const supportLevelBuff = (key: string, target: 'self' | 'team'): InjectedBuff[] =>
        holds(key) ? levelBuff('TRUE_DMG', s.delta.trueDmg, target, "Mem's Support") : []

      /**
       * K15a: Fribbels gives the team CRIT DMG at the Memosprite Talent's maximum level (12% of Mem's CRIT DMG + 24%, E3 13.2% + 26.4%);
       * below it, the difference: (share at the level - share at the maximum) x Mem's CRIT DMG + (flat at the level - flat at the
       * maximum). Mem's CRIT DMG as `memCritDmg` (the teammate value Fribbels is told); for her own hits Fribbels reads Mem's live CRIT
       * DMG itself, so the share's difference there uses the same reading. Fribbels also books the team buff as unconvertible CRIT DMG;
       * the injected difference is plain CRIT DMG (it matters only for a CRIT DMG conversion). Nothing at the maximum.
       */
      const teamCdLevelBuff = (target: 'self' | 'team'): InjectedBuff[] =>
        onField() && (s.delta.teamCdPct !== 0 || s.delta.teamCdFlat !== 0) ? levelBuff('CRIT_DMG', s.delta.teamCdPct * memCritDmg() + s.delta.teamCdFlat, target, 'Friends! Together!') : []

      /**
       * The Technique's hit at a wave it reaches. Config `MAvatar_PlayerBoy_30_Maze_Damage` (OnEnterBattle, behind
       * ByIsMazeSkillAffectCurrentWave like the delay): `DamageByAttackProperty` on AllEnemy, Ice, AttackType Maze, DamagePercentage =
       * the Technique's 100% ATK, no Toughness. Fribbels has no Technique hit, so it is priced per 100% ATK on her plain Basic ATK
       * request (hit 0, `enhancedBasic` off): Basic ATK DMG bonuses would wrongly apply (none in her kit). A teammate's attack for
       * Archer's Talent (`techniqueAttack`): creator clears show his follow-up at battle start (SP 6 -> 7) and at wave 2.
       */
      const techniqueHit = (wave: number) => {
        battle.techniqueAttack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: TECHNIQUE_ATK, hit: 0, toughness: 0 }] }, wave)
      }

      // ---------------------------------------------------------------- actions

      return {
        actions: {
          basic: {
            kind: 'basic',
            canUse: () => true,
            use: () => {
              if (epic > 0 && onField()) {
                battle.performAction(me, 'enhanced_basic', 'basic', () => {
                  epic -= 1
                  battle.gainSkillPoints(1)
                  enhancing = true
                  try {
                    // Her half first: config `Skill11_Phase02` hits at timestamp 2.83, Mem's `Skill11_Together` at 2.833.
                    battle.attack({
                      attacker: me,
                      ability: 'BASIC',
                      parts: [{ shape: 'aoe', scaling: s.enhanced, hit: 0, toughness: TOUGHNESS_ENHANCED_PART }],
                    })
                    battle.attack({
                      attacker: me,
                      ability: 'BASIC',
                      dealtBy: mem,
                      parts: [{ shape: 'aoe', scaling: s.enhanced, hit: 1, toughness: TOUGHNESS_ENHANCED_PART }],
                    })
                  } finally {
                    enhancing = false
                  }
                  party.gainEnergy(me, ENHANCED_ENERGY)
                  addCharge(ENHANCED_CHARGE)
                })
                return
              }
              battle.performAction(me, 'basic', 'basic', () => {
                battle.gainSkillPoints(1)
                battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
                party.gainEnergy(me, BASIC_ENERGY)
              })
            },
          },
          skill: {
            kind: 'skill',
            canUse: () => battle.skillPoints >= 1,
            use: () =>
              battle.performAction(me, 'skill', 'skill', () => {
                battle.spendSkillPoints(1)
                if (onField()) {
                  party.heal(mem, s.skillHeal * party.get(mem).maxHp, me)
                  addCharge(SKILL_CHARGE)
                } else summon()
                party.gainEnergy(me, SKILL_ENERGY)
              }),
          },
          ultimate: {
            kind: 'ultimate',
            canUse: () => party.get(me).energy >= MAX_ENERGY - EPSILON,
            use: () =>
              battle.performAction(me, 'ultimate', 'ultimate', () => {
                party.setEnergy(me, party.get(me).energy - MAX_ENERGY)
                summon()
                addCharge(ULT_CHARGE)
                party.gainEnergy(me, ULT_ENERGY)
                battle.attack({
                  attacker: me,
                  ability: 'ULT',
                  dealtBy: mem,
                  parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }],
                })
                if (traces.epilogue) epic = Math.min(MAX_EPIC, epic + 1)
              }),
          },
        },

        quantities: {
          mem: () => onField(),
          charge: () => (onField() ? charge : 0),
          mem_ready: () => onField() && ready,
          epic: () => epic,
          /** The next Basic ATK is the Enhanced one. */
          enhanced_basic: () => epic > 0 && onField(),
          /** True only while the Enhanced Basic ATK resolves (read by Fly Into a Pink Tomorrow). */
          enhanced_basic_active: () => enhancing,
          mem_hp: () => (onField() ? party.get(mem).hp : 0),
        },

        attackerState: () => {
          const fix = [...a6Buff(me, 'self'), ...supportLevelBuff(me, 'self'), ...teamCdLevelBuff('self')]
          return {
            characterConditionals: {
              enhancedBasic: enhancing,
              teamCdBuff: onField(),
              e6UltCrBoost: e >= 6,
              ...supportSwitches(me),
            },
            ...(fix.length > 0 && { injectedBuffs: fix }),
          }
        },

        teammateState: (attacker: Member): TeammateState => {
          const fix = [...a6Buff(attacker.key, 'team'), ...supportLevelBuff(attacker.key, 'team'), ...teamCdLevelBuff('team')]
          return {
            characterConditionals: {
              teamCdBuff: onField(),
              memCDValue: memCritDmg(),
              ...supportSwitches(attacker.key),
            },
            ...(fix.length > 0 && { injectedBuffs: fix }),
          }
        },

        onBattleStart: ({ techniques }) => {
          // Rhapsode's Scepter: first wave only, which the battle start is (config `ByCompareWaveCount Equal 1`).
          if (traces.a2 && timeline.has(me)) timeline.advance(me, BATTLE_START_ADVANCE)
          if (!techniques) return
          for (const enemy of battle.enemies.ids) if (timeline.has(enemy)) timeline.delay(enemy, TECHNIQUE_DELAY)
          // Its 100% ATK Ice hit on all enemies, after every battle-start effect (Archer's Charges are set by then).
          battle.insertAtBattleStart(() => techniqueHit(1))
          // The Technique's delay has no wave check of its own (`MAvatar_PlayerBoy_30_Maze`: OnEnterBattle -> only
          // ByIsMazeSkillAffectCurrentWave), so it comes again at each later wave the engine says a Technique reaches. After the
          // battle's own wave-start listener (priority 1000: the Memory of Chaos gauge reset and the enemies' first-turn delay).
          timeline.bus.on('waveStarted', ({ wave, enemies }) => {
            if (party.get(me).downed || !battle.techniqueAffectsWave(wave)) return
            for (const enemy of enemies) if (timeline.has(enemy)) timeline.delay(enemy, TECHNIQUE_DELAY)
            techniqueHit(wave)
          })
        },
      }
    },
  }
}

export const TrailblazerRemembrance: Kit = makeTrailblazerRemembrance()
