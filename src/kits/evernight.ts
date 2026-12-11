import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Evernight (1413), Remembrance, Ice, 240 energy, ability version 0 (local fork, 2026-12-11). From the in-game text
 * (`node tools/gamedata/kit-text.mjs 1413`, dump in docs/kit-text/1413.txt) and the datamine at 957e082 (4.7.0): the skill tables
 * (`.gamedata-full/ExcelOutput`: AvatarSkillConfig, AvatarServantSkillConfig, AvatarServantConfig 11413) and the ability configs
 * (`.gamedata-full/Config/`:
 * ConfigAbility/Avatar/Avatar_Evernight_00_Ability.json, ConfigAbility/Servant/Servant_EvernightServant_00_Ability.json, their
 * parameters through ConfigCharacter/Avatar/Avatar_Evernight_00_Config.json). Fribbels:
 * `vendor/hsr-optimizer/src/lib/conditionals/character/1400/Evernight.ts` (entities Evernight and Evey; BASIC, ULT and MEMO_SKILL).
 * Levels: data/levels/1413.json (`levelsModelled` below; the Skill's level is not followed, see NOT MODELLED).
 *
 * Abilities (E0 at the maximum levels; `evernightScalings` has the E3 / E5 numbers)
 * - Basic ATK (Time Thence Blurs): +20 energy, +1 Skill Point, 50% of her Max HP Ice to one enemy (Lv6; the level table follows
 *   lower levels: Lv2 30%), toughness 30.
 * - Skill (Day Gently Slips): +30 energy, NO Skill Point (AvatarSkillConfig 141302 has no `BPNeed`; the Basic's is -1 there and
 *   Robin Summeretto's Skill 151202 has 1). Config order (`Skill02_Phase02`): she consumes 10% of her current HP, summons Evey if it
 *   is absent (else heals Evey 50% of its Max HP: the config's Skill21, 141309), +2 Memoria, +12 more in Darkest Riddle, +30 energy,
 *   then the Skill buff (`SKILL_MODIFIER`, 2 of her turns, counted down at the start of each of her turns: `LifeStepMoment
 *   ModifierPhase1End`): every ally memosprite's CRIT DMG + 24% of her `CriticalDamageBase` (Fribbels' dynamic `skillMemoCdBuff`
 *   for Evey; `evernightCombatCD` for a teammate's memosprite) and A6's CRIT DMG by the Remembrance count (below).
 * - Ultimate (O Wakeful World, Goodnight): costs 240, +5 energy. Summons Evey if absent, enters Darkest Riddle (config: the
 *   `UltraMode` modifier and its Charges come before the hit), then Evey deals 200% of Evey's Max HP Ice to all enemies (toughness 90
 *   each; Fribbels' ULT, a ULT | MEMO hit of Evey; `dealtBy` Evey). Darkest Riddle: all enemies take +30% DMG (`VULNERABILITY`,
 *   Fribbels' `enhancedState` for everyone), Evernight and Evey +60% DMG; 2 Charges, added to those left when used again in it; each
 *   Dream spends 1; at the start of her turn with 0 Charges it ends.
 * - Talent (With Me, This Night): at battle start (first wave) summons Evey. Each time Evernight or Evey loses HP: +2 Memoria and
 *   CRIT DMG +60% for both for 2 turns (`TALENT_MODIFIER`), once per target per received attack (below). At 16 Memoria or more Evey,
 *   if on the field, acts at once and its next action is Dream; that "acts at once" comes again only after a Dream.
 * - Technique: at battle start (first wave), the Skill buff for 2 turns and +1 Memoria.
 * - Evey (memosprite 11413): SPD 160 (no inheritance), Max HP 50% of hers, DEF hers, aggro 125 (5 points) x (1 + 3): Solitude,
 *   Drifting's `AggroAddedRatio` 3 (SkillP01 1141303 param 1). Summoned: it acts at once (BattleCry `SetActionDelay 0`).
 *   - Remembrance, Whirling, Like Rain (memosprite skill): 50% + 10% per whole 4 Memoria of Evey's Max HP to one enemy, toughness 30;
 *     +1 Memoria after. +20 energy for Evernight (its SPBase 20, the hits' SPHitRatio summing to 1; a memosprite's energy goes to its
 *     owner as for Hyacine's Ica and the Trailblazer's Mem).
 *   - Dream, Dissolving, as Dew: per Memoria held 12% of Evey's Max HP to the primary target (toughness 90) and 6% to every other
 *     enemy (toughness 60). Priced as an AoE part of 6% x M plus a single part of the difference on the primary. Then all Memoria is
 *     consumed, A2's +1 Skill Point, one Darkest Riddle Charge spent, Evey loses all its HP (the Talent: +2 Memoria and its CRIT DMG
 *     buff on Evernight) and is removed. +10 energy for Evernight (SPBase 10 on the primary hit).
 *   - Solitude, Drifting, In Murk: while Evey is on the field Evernight and Evey +50% DMG (Fribbels' `memoTalentDmgBuff`).
 *   - You, Parting, Beyond Reach: when Evey leaves, her SPD +10%, +1% per Memoria the Dream consumed (at most 40; 0 when Evey left
 *     another way: the layer is reset at each summon), until the start of her next turn (`SPD_MODIFIER`).
 * - A2 (Dark the Night, Still the Moon): CRIT Rate +35% for both (permanent: `PointB1_Crit` on her at battle start and on Evey at each
 *   summon). When Evernight or Evey uses an ability, that unit consumes 5% of its own current HP (`PointB1_Aura` on her,
 *   `PointB1_Servant` on Evey: OnBeforeSkillUse of the modifier's owner), and both get CRIT DMG +15% for 2 turns (`A2_MODIFIER`).
 * - A4 (Rouse the Flame, Lull the Light): battle start (first wave) +70 energy, +1 Memoria; when Evernight or any ally memosprite
 *   uses an ability (OnListenBeforeSkillUse of her or `ServantEntityList`), +5 energy and +1 Memoria for her. Read from
 *   `actionStarted`: a memosprite's out-of-turn ability goes through `Battle.performAction` too (an inserted action), so it starts
 *   an action and is seen (framework review EV #22: no separate ability-use event needed).
 * - A6 (Kindle the Morn, Drop the Rain): while the Skill buff lasts, every ally memosprite's CRIT DMG +5% / 15% / 50% / 65% with 1 /
 *   2 / 3 / 4+ Remembrance characters alive in the team, counted when the buff is applied (config `SetDynamicValueByCharacterCount`
 *   `ByAvatarBaseType Memory`, AliveOnly, memosprites excluded).
 * - E1: ally memosprites' DMG x1.5 / 1.3 / 1.25 / 1.2 by 1 / 2 / 3 / 4+ enemies (Fribbels' `e1FinalDmg`, by the request's enemy count).
 *   E2: CRIT DMG +40% for both (`e2CdBuff`), +2 to every Memoria gain, +2 Darkest Riddle Charges per Ultimate. E4: ally memosprites'
 *   Weakness Break Efficiency +25%, Evey +25% more (data: `StanceBreakAddedRatio` 0.25 on every ally servant, 0.5 on Evey): Fribbels'
 *   `e4Buffs` gives the memosprite entity 0.25 as her own and 0.25 as a teammate's (both run for her), so Evey's hits carry 0.5 through
 *   the hit's own Break Efficiency (`HitResult.breakEfficiency`, framework review EV #26); her own hits none. E6: all allies' RES PEN +20% (`e6ResPen`);
 *   after a Dream, 30% of the Memoria it consumed comes back (rounded down: the call's hash is the game hash of `floor`, framework review EV #11).
 *
 * Memoria per action (E0, every trace): Basic ATK +3 (A2's cost +2, A4 +1); Skill +7 (A2 +2, A4 +1, its 10% cost +2, +2), +19 in
 * Darkest Riddle, which always readies a Dream; Ultimate +3; Evey's memosprite skill +4 (A2 +2, A4 +1, +1 after); Dream: +3 before it
 * (counted in its hit), 2 after; an enemy attack that takes HP from Evernight or Evey: +2 per target hit.
 *
 * Readings where the text does not say and the config is followed:
 * - Self-inflicted HP costs trigger the Talent ("loses HP"): `MAvatar_Evernight_00_HPChange` adds Memoria on any HP decrease that is
 *   not a heal while `MDF_Check_isAttack` < 1; the attack flag is set only by a received attack's hits (after its first HP loss), so
 *   the Skill's 10%, A2's 5% and the Dream's 100% each count once, and within one received attack only the first loss counts. The same
 *   modifier is put on Evey at each summon (with Evernight as caster), so Evey's losses add to her Memoria and buff both.
 * - "This unit" in A2 is the one that uses the ability: her own aura on her, `PointB1_Servant` on Evey.
 * - Memoria lives on Evernight (`_Partner_Count_Show`) and is kept while Evey is away; a summoned Evey takes it over (`Init_Count`).
 *   An Evey defeated by HP takes nothing with it. A summon with 16 or more readies the Dream at once (`InsertControl`).
 * - "Acts at once" is an advance to the front (`SetActionDelay 0`), as for the Trailblazer's Mem; reached during Evey's own action it
 *   acts again right after (`ModifyCurrentSkillDelayCost -1`). The Dream needs Evernight and Evey free of Crowd Control (the
 *   `TriggerNormal` mapping falls back to the memosprite skill); both are then immune (below), so no check is made.
 * - Crowd Control (data; framework review EV #13): Evey is always immune (`InsertControl` `EnduranceLogicOnly`, "immune to Crowd Control
 *   debuffs"); Evernight is immune while she holds 16 or more Memoria (`Passive_Endurance_Control` adds `Passive_Endurance`, entering
 *   the range also dispels her `STAT_CTRL` / `DisableAction` debuffs, silently) and in Darkest Riddle (`UltraMode`, `EnduranceLogicOnly`,
 *   no dispel). Built with `Battle.setCrowdControlImmunity` and `Battle.removeEnemyCrowdControl`; only the Monte Carlo's Imprisonment
 *   draw (`--random-draw ally-cc`) lands Crowd Control on allies.
 * - The Ultimate's hit is the servant's `TriggerAbility` inside her action, not an ability use of Evey's: no A2 or A4 for Evey.
 * - The Talent's and A2's buffs are per unit (the config adds them to Evernight and Evey separately). Fribbels has one switch each for
 *   both entities, so the switches follow the unit that deals the hit: an Evey summoned by the Ultimate has neither for that hit.
 *   Fribbels' `traceCritBuffs` holds A2's CRIT Rate (permanent) and its CRIT DMG (2 turns): with A2 unlocked and the CRIT DMG part off,
 *   the switch is off and the CRIT Rate is injected (`CRIT_RATE` +35%).
 * - Fribbels applies A6 always (`precomputeMutualEffectsContainer`, by the team's Remembrance count): the kit injects the difference
 *   to the game's value (the Skill buff's snapshot while it lasts, else 0) as CRIT DMG limited to MEMO hits (memosprite hits only).
 *
 * IN-GAME CHECK notes (also in docs/in-game-checks.md, "Evernight", EV-1 to EV-10):
 * - EV-1: the Skill costs no Skill Point (table: no `BPNeed`).
 * - EV-2: Memoria per action as listed above (self-inflicted HP costs count for the Talent).
 * - EV-3: after a Dream, Evernight holds 2 Memoria (Evey's 100% HP loss triggers the Talent after the Memoria is reset) and her SPD buff
 *   is +10% +1% per Memoria consumed, the consumed count including A2's and A4's gains before the Dream.
 * - EV-4: Evey's memosprite skill gives Evernight +20 energy (x her ERR) and the Dream +10.
 * - EV-5: the Ultimate's DMG +60% and +30% vulnerability already apply to its own hit (config order).
 * - EV-6: Evey's aggro is 4x its base (+300%), so it draws most single-target attacks.
 * - EV-7: the Talent and A2 CRIT DMG buffs last 2 of the holder's turns, counted at its turn end (engine default for "LifeTime").
 * - EV-8: Evey's Dream `TriggerDeathrattle` +10 energy (`MServant_EvernightServant_00_TriggerDeathrattle`, during the Dream's hits): read
 *   as an enemy defeated by the Dream; NOT MODELLED.
 * - EV-9: A6 counts Remembrance characters alive when the Skill (or Technique) is used, not live.
 * - EV-10: A4's +5 energy on her own Ultimate is kept (given after the 240 are paid: energy 10 after an Ultimate at 0% ERR, not 5).
 *
 * NOT MODELLED:
 * - Memoria from HP lost to DoT ticks or other damage outside an enemy attack (the engine's DoT ticks are chance-weighted with no
 *   per-target event). A hit a shield takes whole does not trigger the Talent (`allyHit.lost`, review fixes 2026-12-11: EV #7); in
 *   the expected-value run a shield that takes part of the expected hit still lets it trigger at the hit's full chance.
 * - The Skill's level (its CRIT DMG share is Fribbels' dynamic conversion at the maximum level; a run warns below it).
 * - Evey's target choice ("Evernight's last target"): the battle's primary target.
 * - Evey's Max HP is fixed at the summon (50% of her out-of-combat Max HP); in-battle Max HP buffs on Evernight do not follow.
 * - EV-8's energy.
 */

export const EVERNIGHT_ID = '1413'
export const eveyId = (me: string): UnitId => `${me}.evey`
export const TALENT_MODIFIER = 'evernight.talent_crit_dmg'
export const A2_MODIFIER = 'evernight.a2_crit_dmg'
export const SKILL_MODIFIER = 'evernight.skill_buff'
export const SPD_MODIFIER = 'evernight.parting_spd'

const MAX_ENERGY = 240
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const MEMO_SKILL_ENERGY = 20
const DREAM_ENERGY = 10
const A4_ENERGY = 5
const A4_START_ENERGY = 70

const TALENT_MEMORIA = 2
const SKILL_MEMORIA = 2
const RIDDLE_MEMORIA = 12
const A4_MEMORIA = 1
const A4_START_MEMORIA = 1
const MEMO_SKILL_MEMORIA = 1
const TECHNIQUE_MEMORIA = 1
const E2_EXTRA_MEMORIA = 2
/** Talent SkillP01 param 5. */
export const DREAM_THRESHOLD = 16
/** You, Parting, Beyond Reach: SkillP04 [0.1, 0.01, 40]. */
const PARTING_SPD = 0.1
const PARTING_SPD_PER_MEMORIA = 0.01
const PARTING_MAX_MEMORIA = 40
const E6_REFUND = 0.3

const SKILL_HP_COST = 0.1
const A2_HP_COST = 0.05
const SKILL_HEAL = 0.5
const BUFF_TURNS = 2
const RIDDLE_CHARGES = 2
const E2_CHARGES = 2

const EVEY_SPD = 160
const EVEY_HP = 0.5
/** 125 aggro over 25 per point. */
const EVEY_AGGRO = 5
/** Solitude, Drifting, In Murk: AggroAddedRatio 3. */
const EVEY_AGGRO_RATIO = 3

const A2_CRIT_RATE = 0.35
const A2_CRIT_DMG = 0.15
/** Talent CRIT DMG at the maximum level for E0 (Lv10); E5 Lv12 0.66. */
const TALENT_CRIT_DMG = { e0: 0.6, e5: 0.66 }
const E2_CRIT_DMG = 0.4
/** A6 by the number of Remembrance characters (0, 1, 2, 3, 4+): PointB3 [0.05, 0.15, 0.5, 0.65]. */
const A6_CRIT_DMG = [0, 0.05, 0.15, 0.5, 0.65] as const

const TOUGHNESS_BASIC = 30
const TOUGHNESS_MEMO_SKILL = 30
/** In-game hits (`HitPart.hitSplit`: the opt-in Monte Carlo crit draw only; review fixes 2026-12-11, from the ability data's HitSplitRatio in `Servant_EvernightServant_00_Skill01_Phase02`): Evey's memosprite skill 0.1 x 5 then 0.5. */
const MEMO_SKILL_SPLIT = [0.1, 0.1, 0.1, 0.1, 0.1, 0.5] as const
const TOUGHNESS_ULT = 90
const TOUGHNESS_DREAM_PRIMARY = 90
const TOUGHNESS_DREAM_OTHER = 60

const EPSILON = 1e-9

/** Ability numbers at the maximum level for an eidolon (Fribbels' `SKILL_BASIC_MEMO_TALENT_3_ULT_TALENT_MEMO_SKILL_5`). */
export function evernightScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e3 ? 0.55 : 0.5,
    ult: e5 ? 2.2 : 2.0,
    memoBase: e5 ? 0.55 : 0.5,
    memoPer4: e5 ? 0.11 : 0.1,
    dreamPrimary: e5 ? 0.132 : 0.12,
    dreamOther: e5 ? 0.066 : 0.06,
    talentCritDmg: e5 ? TALENT_CRIT_DMG.e5 : TALENT_CRIT_DMG.e0,
  }
}

export const Evernight: Kit = {
  characterId: EVERNIGHT_ID,
  path: 'Remembrance',
  element: 'Ice',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'ult', 'talent', 'memo_skill', 'memo_talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const modifiers = timeline.modifiers
    const me = self.key
    const e = self.eidolon
    const evey = eveyId(me)
    const lv = levelsOf(self)
    const base = evernightScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '141301', 0),
      ult: base.ult * lv.ratio('ult', '141303', 0),
      memoBase: base.memoBase * lv.ratio('memo_skill', '1141301', 0),
      memoPer4: base.memoPer4 * lv.ratio('memo_skill', '1141301', 1),
      dreamPrimary: base.dreamPrimary * lv.ratio('memo_skill', '1141307', 0),
      dreamOther: base.dreamOther * lv.ratio('memo_skill', '1141307', 1),
      talentCritDmg: base.talentCritDmg + lv.delta('talent', '141304', 1),
    }
    const delta = {
      talentCritDmg: lv.delta('talent', '141304', 1),
      ultDmg: lv.delta('ult', '141303', 2),
      ultVuln: lv.delta('ult', '141303', 3),
      memoTalentDmg: lv.delta('memo_talent', '1141303', 0),
    }
    const a2 = lv.major(1)
    const a4 = lv.major(2)
    const a6 = lv.major(3)

    let present = false
    let memoria = 0
    /** Evey's next action is a Dream (config: `MServant_EvernightServant_00_TriggerNormal` on Evey). */
    let dreamReady = false
    let riddle = false
    let charges = 0
    // Crowd Control immunity (header): Evey always, Evernight at 16+ Memoria or in Darkest Riddle.
    battle.setCrowdControlImmunity(evey, 'evernight.evey', true)
    battle.setCrowdControlImmunity(me, 'evernight.endurance', () => riddle || memoria >= DREAM_THRESHOLD - EPSILON)
    /** A6's value in the Skill buff now up (snapshot at its application). */
    let a6Value = 0
    /** The Memoria a Dream consumed, for the SPD buff when Evey leaves (0 for any other leaving). */
    let partingLayer = 0
    /** Which unit deals the hit being priced: the Talent and A2 switches are per unit. */
    let dealer: 'me' | 'evey' = 'me'
    /** A4's energy for her own Ultimate, given after its cost. */
    let ultA4Pending = false

    const standing = () => !party.get(me).downed
    const onField = () => present && battle.isMemosprite(evey)
    const skillBuffUp = () => standing() && modifiers.has(me, SKILL_MODIFIER)

    // ---------------------------------------------------------------- Memoria

    const checkThreshold = () => {
      if (!onField() || dreamReady || memoria < DREAM_THRESHOLD - EPSILON) return
      dreamReady = true
      // "Evey immediately takes action": to the front, also during its own action (it then acts again right after).
      if (timeline.has(evey)) timeline.advance(evey, 1)
    }

    /** One Memoria gain of `amount`, at `chance` (an enemy hit's chance of hitting): E2 adds 2 to each gain. */
    const gainMemoria = (amount: number, chance = 1) => {
      if (!standing() || !(chance > 0)) return
      memoria += (amount + (e >= 2 ? E2_EXTRA_MEMORIA : 0)) * chance
      // Entering 16+ Memoria dispels her Crowd Control (`Passive_Endurance_Control` OnEnterRange / OnChange); she is immune from then on.
      if (memoria >= DREAM_THRESHOLD - EPSILON) battle.removeEnemyCrowdControl(me)
      checkThreshold()
    }

    const buffBoth = (id: string, critDmgBase: number) => {
      for (const target of onField() ? [me, evey] : [me]) {
        modifiers.apply({ id, target, source: me, critDmgBase, duration: { turns: BUFF_TURNS, tick: 'turnEnd' } })
      }
    }

    /** The Talent: Evernight or Evey lost HP. `chance` < 1 for an enemy attack that hits with that chance. */
    const talentTrigger = (chance = 1) => {
      if (!standing() || !(chance > 0)) return
      gainMemoria(TALENT_MEMORIA, chance)
      buffBoth(TALENT_MODIFIER, s.talentCritDmg)
    }

    // HP an ability or effect consumes (the Skill's 10%, A2's 5%, anyone's HP cost on them): once per loss.
    timeline.bus.on('hpLost', ({ unit, amount, cause }) => {
      if (cause !== 'consume' || !(amount > 0)) return
      if (unit === me || (unit === evey && onField())) talentTrigger()
    })

    // A received enemy attack: once per target hit, at the chance it hit that target at all. Only when it cost HP (`lost`, after
    // shields): a hit a shield takes whole is no HP lost (framework review EV #7; the Talent listens to `OnHPChange` with a loss).
    // The expected-value hit is one amount: a shield that takes part of it still lets the Talent trigger at the hit's full chance.
    timeline.bus.on('allyHit', ({ unit, hits, damage, targeted, lost }) => {
      if ((unit !== me && unit !== evey) || !(damage > 0) || !((lost ?? damage) > 0)) return
      talentTrigger(targeted ?? Math.min(1, hits))
    })

    // A2 (the acting unit's own cost) before A4, both before the ability's own effects (OnBeforeSkillUse / OnListenBeforeSkillUse).
    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (!standing()) return
      const isEvey = actor === evey && onField()
      if (a2 && (actor === me || isEvey)) {
        party.consumeHp(actor, A2_HP_COST * party.get(actor).hp, actor)
        buffBoth(A2_MODIFIER, A2_CRIT_DMG)
      }
      if (a4 && (actor === me || (battle.isMemosprite(actor) && battle.isAlly(actor)))) {
        // Her own Ultimate: the 240 are paid as it starts, so A4's energy comes after the cost (IN-GAME CHECK EV-10).
        if (actor === me && kind === 'ultimate') ultA4Pending = true
        else party.gainEnergy(me, A4_ENERGY)
        gainMemoria(A4_MEMORIA)
      }
    })

    // ---------------------------------------------------------------- Evey

    const summon = () => {
      if (onField()) return
      battle.addMemosprite({
        id: evey,
        owner: me,
        name: 'evey',
        maxHp: EVEY_HP * party.get(me).maxHp,
        baseAggro: EVEY_AGGRO,
        baseSpd: EVEY_SPD,
        takeTurn: eveyTurn,
      })
      party.setAggroModifier(evey, 'evernight.solitude', EVEY_AGGRO_RATIO)
      present = true
      dreamReady = false
      partingLayer = 0
      // Night, Trailing, In Step: acts at once.
      timeline.advance(evey, 1)
      checkThreshold()
    }

    timeline.bus.on('memospriteRemoved', ({ unit, reason }) => {
      if (unit !== evey) return
      present = false
      dreamReady = false
      const layer = partingLayer
      partingLayer = 0
      if (reason === 'ownerDowned' || !standing()) return
      // You, Parting, Beyond Reach: does not stack (replaced), removed at the start of her next turn.
      modifiers.apply({ id: SPD_MODIFIER, target: me, source: evey, spdPct: PARTING_SPD + PARTING_SPD_PER_MEMORIA * layer })
    })

    const eveyAttack = (ability: 'MEMO_SKILL' | 'ULT', parts: HitPart[]) => {
      dealer = 'evey'
      try {
        battle.attack({ attacker: me, ability, dealtBy: evey, parts })
      } finally {
        dealer = 'me'
      }
    }

    const memoSkill = () => {
      battle.performAction(evey, 'remembrance_whirling', 'skill', () => {
        const scaling = s.memoBase + Math.floor(memoria / 4 + EPSILON) * s.memoPer4
        eveyAttack('MEMO_SKILL', [{ shape: 'single', scaling, hit: 0, toughness: TOUGHNESS_MEMO_SKILL, hitSplit: MEMO_SKILL_SPLIT }])
        party.gainEnergy(me, MEMO_SKILL_ENERGY)
        gainMemoria(MEMO_SKILL_MEMORIA)
      })
    }

    const dream = () => {
      battle.performAction(evey, 'dream_dissolving', 'skill', () => {
        const held = memoria
        const other = s.dreamOther * held
        const primary = s.dreamPrimary * held
        eveyAttack('MEMO_SKILL', [
          { shape: 'aoe', scaling: other, hit: 0, toughness: TOUGHNESS_DREAM_OTHER },
          { shape: 'single', scaling: Math.max(0, primary - other), hit: 0, toughness: TOUGHNESS_DREAM_PRIMARY - TOUGHNESS_DREAM_OTHER },
        ])
        party.gainEnergy(me, DREAM_ENERGY)
        partingLayer = Math.min(held, PARTING_MAX_MEMORIA)
        memoria = 0
        dreamReady = false
        if (e >= 6) gainMemoria(Math.floor(E6_REFUND * held + EPSILON))
        if (a2) battle.gainSkillPoints(1, evey)
        if (riddle && charges > 0) charges -= 1
        // Evey loses all its HP (the Talent), then leaves.
        talentTrigger()
      })
      battle.removeMemosprite(evey, 'removed')
    }

    function eveyTurn(): void {
      if (!onField()) return
      if (dreamReady && memoria >= DREAM_THRESHOLD - EPSILON) dream()
      else memoSkill()
    }

    // ---------------------------------------------------------------- buffs

    const remembranceAlive = () =>
      battle.members.filter((m) => m.kit.path === 'Remembrance' && !party.get(m.key).downed).length
    /** What Fribbels applies for A6 whatever the state: by the team's Remembrance count. */
    const a6Fribbels = A6_CRIT_DMG[Math.min(4, battle.members.filter((m) => m.kit.path === 'Remembrance').length)]!

    const applySkillBuff = () => {
      a6Value = a6 ? A6_CRIT_DMG[Math.min(4, remembranceAlive())]! : 0
      modifiers.apply({ id: SKILL_MODIFIER, target: me, source: me, duration: { turns: BUFF_TURNS, tick: 'turnStart' } })
    }

    timeline.bus.on('turnStart', ({ unit }) => {
      if (unit !== me) return
      modifiers.remove(me, SPD_MODIFIER)
      if (riddle && charges <= 0) {
        riddle = false
        charges = 0
      }
    })

    /** A6's correction on MEMO hits: the game's value now minus Fribbels' always-on one. */
    const a6Fix = (target: 'selfAndMemosprite' | 'team'): InjectedBuff[] => {
      const value = (skillBuffUp() ? a6Value : 0) - a6Fribbels
      return Math.abs(value) < 1e-12 ? [] : [{ stat: 'CRIT_DMG', value, target, damageType: 'MEMO', label: 'Evernight A6 (Skill buff state)' }]
    }

    /** Her `CriticalDamageBase` for a teammate's memosprite: basic CRIT DMG plus the in-battle buffs recorded on her (Talent, A2, others). */
    const combatCritDmg = (): number => {
      const sheet = self.stats.critDmg
      if (sheet === undefined) throw new Error(`${me}: Evernight needs the member's basic CRIT DMG (stats.critDmg) for her Skill's memosprite buff`)
      return sheet + (e >= 2 ? E2_CRIT_DMG : 0) + modifiers.critDmgBase(me)
    }

    // ---------------------------------------------------------------- actions

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
              party.gainEnergy(me, BASIC_ENERGY)
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              party.consumeHp(me, SKILL_HP_COST * party.get(me).hp, me)
              if (onField()) party.heal(evey, SKILL_HEAL * party.get(evey).maxHp, me)
              else summon()
              gainMemoria(SKILL_MEMORIA)
              if (riddle) gainMemoria(RIDDLE_MEMORIA)
              party.gainEnergy(me, SKILL_ENERGY)
              applySkillBuff()
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY - EPSILON,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, party.get(me).energy - MAX_ENERGY)
              if (ultA4Pending) party.gainEnergy(me, A4_ENERGY)
              ultA4Pending = false
              summon()
              riddle = true
              charges += RIDDLE_CHARGES + (e >= 2 ? E2_CHARGES : 0)
              party.gainEnergy(me, ULT_ENERGY)
              eveyAttack('ULT', [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }])
            }),
        },
      },

      quantities: {
        memoria: () => memoria,
        evey: () => onField(),
        evey_hp: () => (onField() ? party.get(evey).hp : 0),
        dream_ready: () => onField() && dreamReady,
        darkest_riddle: () => riddle,
        riddle_charges: () => charges,
        skill_buff: () => skillBuffUp(),
        skill_buff_turns: () => (skillBuffUp() ? modifiers.get(me, SKILL_MODIFIER)!.turnsLeft ?? 0 : 0),
      },

      attackerState: () => {
        const holder = dealer === 'evey' ? evey : me
        const talentOn = modifiers.has(holder, TALENT_MODIFIER)
        const a2On = a2 && modifiers.has(holder, A2_MODIFIER)
        const eveyOn = onField()
        return {
          characterConditionals: {
            memoTalentDmgBuff: eveyOn,
            traceCritBuffs: a2On,
            talentMemoCdBuff: talentOn,
            skillMemoCdBuff: skillBuffUp(),
            memoriaStacks: Math.min(PARTING_MAX_MEMORIA, Math.max(0, Math.floor(memoria + EPSILON))),
            enhancedState: riddle,
            cyreneSpecialEffect: battle.cyreneEffect(me).active,
            e1FinalDmg: e >= 1,
            e2CdBuff: e >= 2,
            e4Buffs: e >= 4,
            e6ResPen: e >= 6,
          },
          injectedBuffs: [
            ...(a2 && !a2On ? [{ stat: 'CRIT_RATE' as const, value: A2_CRIT_RATE, target: 'selfAndMemosprite' as const, label: 'Evernight A2 CRIT Rate' }] : []),
            ...(talentOn ? levelBuff('CRIT_DMG', delta.talentCritDmg, 'selfAndMemosprite', 'Evernight Talent CRIT DMG') : []),
            ...(riddle ? levelBuff('DMG_PERCENT', delta.ultDmg, 'selfAndMemosprite', 'Evernight Darkest Riddle DMG') : []),
            ...(riddle ? levelBuff('VULNERABILITY', delta.ultVuln, 'team', 'Evernight Darkest Riddle vulnerability') : []),
            ...(eveyOn ? levelBuff('DMG_PERCENT', delta.memoTalentDmg, 'selfAndMemosprite', 'Evey Solitude, Drifting DMG') : []),
            ...a6Fix('selfAndMemosprite'),
          ],
        }
      },

      teammateState: (): TeammateState => {
        const up = standing()
        const buff = skillBuffUp()
        return {
          characterConditionals: {
            enhancedState: riddle && up,
            cyreneSpecialEffect: battle.cyreneEffect(me).active,
            skillMemoCdBuff: buff,
            evernightCombatCD: buff ? combatCritDmg() : 0,
            e1FinalDmg: e >= 1 && up,
            e4Buffs: e >= 4 && up,
            e6ResPen: e >= 6 && up,
          },
          injectedBuffs: [
            ...(riddle && up ? levelBuff('VULNERABILITY', delta.ultVuln, 'team', 'Evernight Darkest Riddle vulnerability') : []),
            ...a6Fix('team'),
          ],
        }
      },

      onBattleStart: ({ techniques }) => {
        // Talent (first wave): Evey enters and acts at once; A4 and the Technique after.
        summon()
        if (a4) {
          party.gainEnergy(me, A4_START_ENERGY)
          gainMemoria(A4_START_MEMORIA)
        }
        if (techniques) {
          gainMemoria(TECHNIQUE_MEMORIA)
          applySkillBuff()
        }
      },
    }
  },
}
