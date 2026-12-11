import type { Battle, Member } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Aventurine (1304), from the 4.7.0 in-game text (`docs/kit-text/1304.txt`, `node tools/gamedata/kit-text.mjs 1304`) and his ability
 * config (`.gamedata-full/Config/ConfigAbility/Avatar/Avatar_Aventurine_00_Ability.json`, game data 957e082). Preservation, Imaginary,
 * energy 110. Every number scales on his DEF.
 *
 * - Basic ATK (Straight Bet): +20 energy, +1 Skill Point, 100% DEF Imaginary to one enemy (110% at E3), toughness 30. E2: the
 *   target's All-Type RES -12% for 3 turns, applied before the hit (data: `MAvatar_Aventurine_Rank02_ResistanceDown` before the
 *   damage), so the Basic ATK itself gets it.
 * - Skill (Cornerstone Deluxe): -1 Skill Point, +30 energy, no damage: every ally gets Fortified Wager (FW), a Shield of 24% DEF + 320
 *   (25.6% + 356 at E5), for 3 turns.
 * - Fortified Wager (`MAvatar_Aventurine_StackableShield`, ReplaceByCaster): one Shield per holder; a new FW adds its amount to the
 *   holder's FW up to 200% of the Skill's Shield at his CURRENT DEF ("up to 200% of the current Shield Effect provided by the Skill";
 *   data `MDF_MaxShieldRatio` 2 x the Skill's `MDF_ForceShield`), and every source shares that cap (Skill, Hot Hand, E1, Bingo!). A new
 *   FW restarts the 3 turns of the whole stack (IN-GAME CHECK AV-4). While held: Effect RES +50% (talent; Fribbels `fortifiedWagerBuff`),
 *   E1's CRIT DMG +20%, and for him the crowd-control resistance (below). A FW worn to 0 by hits is gone (with all of that).
 * - Ultimate (Roulette Shark): costs 110, +5 energy. "Randomly gains 1 to 7 points of Blind Bet" (data `SetDynamicValueByRandom` Min 1,
 *   Max 8 exclusive: uniform, expected 4; drawn in the Monte Carlo option, `Battle.random`), then Unnerved on the target for 3 turns
 *   (allies' hits on it: CRIT DMG +15%; data `MAvatar_Aventurine_00_Skill03_CritDmgIncrease`, ReplaceByCaster on that enemy, so several
 *   enemies can be Unnerved), then 270% DEF to it (291.6% at E3), toughness 90. The Unnerved comes before the damage, so his own hit
 *   gets it. E1: after the damage, every ally gets FW equal to 100% of the Skill's.
 * - Talent (Shot Loaded Right): an ally holding FW that is attacked gives him 1 Blind Bet, 2 when it is him (data
 *   `MAvatar_Aventurine_Passive_OnAfterBeingAttacked`: `OnBeforeBeingAttacked` marks +1, +1 more on him, only while the owner holds FW;
 *   `OnAfterBeingAttacked` turns the mark into Blind Bet), once per attack and target, not per hit (IN-GAME CHECK AV-1). Without FW
 *   nothing, also for him. Blind Bet is capped at 10. At 7 or more he spends 7 on a Follow-Up ATK (`PassiveSkill01_InsertAbility`): 7 hits
 *   (10 at E4) of 25% DEF (27.5% at E5) Imaginary, each on a random enemy (a bounce), toughness 10 per hit, 1 energy per hit
 *   (`SPHitRatio` 1 with the talent's SP 1: IN-GAME CHECK AV-2). E4: first DEF +40% for 2 turns.
 * - Leverage (B1): +2% CRIT Rate per 100 DEF above 1,600, up to 48%: Fribbels' own DEF-to-CRIT conversion (`defToCrBoost`), on while B1 is
 *   unlocked. Hot Hand (B2): at battle start (data: `OnEnterBattle`, wave 1 only) every ally gets FW equal to 100% of the Skill's. Bingo!
 *   (B3): a teammate holding FW that launches a Follow-Up ATK gives him 1 Blind Bet, at most 3 times between two turn starts of his
 *   (`MDF_InsertAttackLimit`, reset `OnPhase1`); and after his Talent's Follow-Up every ally gets FW of 7.2% DEF + 96, plus one more of
 *   7.2% DEF + 96 on the ally chosen BEFORE those (data `SkillTree03_Trigger`): the ally with the lowest current HP among the allies
 *   holding no Shield of any kind, or, if every ally holds one, the ally whose Shield is lowest (IN-GAME CHECK AV-5).
 * - E6: his DMG +50% per teammate holding a Shield of any kind, up to 150% (Fribbels `e6ShieldStacks`, counted live).
 * - Crowd control: while he holds FW he resists a crowd-control debuff, then not again for 2 of his turns (data `ResistCtrl` /
 *   `ResistCtrlCD`, LifeStepMoment ModifierPhase1End: the cooldown ends at the start of his second turn). Through
 *   `Battle.addCrowdControlGuard`, which only the Monte Carlo's Imprisonment draw asks (`--random-draw ally-cc`; IN-GAME CHECK AV-6).
 * - Technique (The Red or the Black): with his technique used, all allies' DEF +24%, +36% or +60% for 3 turns at battle start; the
 *   overworld roll keeps the highest of repeated uses, so the scenario says which (kit option `technique_def`, default 24%, the least any
 *   use gives: schema/kit-options/1304.schema.json). Injected as DEF% on him and on every teammate's own stats while it lasts.
 *
 * Shield amounts (K11). Fribbels prices his Skill's Shield (`SKILL_SHIELD` hit 0: (24% x DEF + 320) x (1 + Shield Effect boosts, e.g.
 * Knight of Purity Palace 4-pc +20%, Self-Enshrouded Recluse +10% / +22%)). The kit reads that hit and his DEF (`Battle.combatStats`) when
 * a Shield is given, takes the Shield Effect factor from them (hit / (share x DEF + flat)), and applies it to every FW amount: the
 * Skill's at his level, Hot Hand's, E1's, the cap, and Bingo!'s 7.2% DEF + 96 (Fribbels has 7% for Bingo!'s, `traceShieldScaling` 0.07;
 * the text and the data say 7.2%: the kit follows the text, test-pinned). So a Shield Effect set reaches his shields without a module of
 * its own (Knight of Purity Palace is `setWithoutBehaviour`).
 *
 * Pricing: Basic ATK (`BASIC` hit 0), Ultimate (`ULT` hit 0), the Talent's Follow-Up (`FUA` hit 0, priced per 100% of DEF; its scaling is
 * the kernel's per-hit multiple times `fuaHitsOnTarget`, which the per-multiple pricing cancels). Fribbels' switches, live per attacker and
 * enemy: `fortifiedWagerBuff` while the attacker holds FW (him or a teammate: Effect RES, E1 CRIT DMG); `enemyUnnervedDebuff` while the
 * enemy is Unnerved (CRIT DMG +15% for every ally); `e2ResShred` while the enemy holds E2's debuff; `e4DefBuff` while E4's DEF is up;
 * `e6ShieldStacks` = teammates holding a Shield (max 3); `defToCrBoost` = B1 unlocked.
 *
 * Ability levels (K15, K15a): the Basic ATK, Ultimate and Follow-Up multiples and the Skill's share and flat amount follow the member's
 * levels (ratio to the maximum level); Unnerved's CRIT DMG below the maximum is injected as a CRIT DMG delta on hits on an Unnerved enemy.
 * Major traces B1, B2 and B3 follow the member's levels. Not followed: the Talent's Effect RES below its maximum level (no Effect RES
 * injection exists; it only changes the Monte Carlo Imprisonment roll).
 *
 * Expected value (DESIGN.md, Known approximations): an enemy attack's chance to target an ally gives that fraction of a Blind Bet point
 * (`allyHit.targeted`), so Blind Bet is an expected count and the Follow-Up comes when it reaches 7 (the threshold on an expected value).
 * With the Monte Carlo option's drawn ally targets (`--random-draw ally-targets`) every point is whole.
 *
 * When the Follow-Up comes (data: `TurnInsertAbility`, one pending insert, aborted while he cannot act): after the action that took
 * Blind Bet to 7 (an ally's action, his Ultimate, a teammate's Follow-Up for Bingo!) or after the enemy's turn whose attacks did
 * (`turnActionsDone`), never while he is Imprisoned or downed or no enemy stands; it waits for the next action or turn end then
 * (IN-GAME CHECK AV-3).
 *
 * IN-GAME CHECK (also docs/in-game-checks.md, "Aventurine"):
 * - AV-1: Blind Bet once per attack per ally holding FW (2 on him), whatever the number of hits; none without FW.
 * - AV-2: 1 energy per Follow-Up hit (7, 10 at E4), ERR-scaled.
 * - AV-3: the Follow-Up after the enemy's whole turn (not between two attacks of one enemy turn) and after the ally action that filled
 *   Blind Bet; between waves it waits for the next action (the data retries at the next wave's entry).
 * - AV-4: FW lasts 3 of the holder's turns, ending at the end of the third; a new FW restarts the whole stack's 3 turns.
 * - AV-5: Bingo!'s extra Shield: lowest HP among allies with no Shield, else lowest Shield (party order on a tie; the data picks at
 *   random among equals). 7.2% (text) and not Fribbels' 7%.
 * - AV-6: the crowd-control resistance is spent only on a debuff that would have landed (asked after the roll), and is back at the start
 *   of his second turn after.
 * - AV-7: Hot Hand's Shields come before the Technique's DEF (data `OnEnterBattle` priorities -79 and -80), so they do not include it.
 * - AV-8: Bingo! counts a teammate's action of kind Follow-Up that hit an enemy, with the teammate (its owner, for a memosprite) holding
 *   FW when the action ends.
 * - AV-9: the Technique's DEF the user's runs start with (kit option `technique_def`, default 24%).
 *
 * NOT MODELLED:
 * - The Talent's Effect RES below its maximum level (see above).
 * - DEF buffs (Technique, E4) on damage taken: an ally's DEF against enemy hits is its static stat in this engine. The Technique's DEF
 *   is on the kernel's stats (his damage and shields, a DEF-scaling teammate), not on incoming damage.
 * - FW on memosprites (the data's `AllLightTeam` includes them): characters only, so a memosprite neither holds FW nor gives Blind Bet.
 * - The data's random pick among equally low allies for Bingo!'s extra Shield (party order here).
 */

const MAX_ENERGY = 110
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
/** Energy per Follow-Up hit (`SPHitRatio` 1, IN-GAME CHECK AV-2). */
const FOLLOW_UP_HIT_ENERGY = 1

const TOUGHNESS_BASIC = 30
const TOUGHNESS_ULT = 90
/** Per Follow-Up hit ("toughness 10/0/0"; Fribbels `10 / 3` per hit in its units). */
export const TOUGHNESS_FOLLOW_UP_HIT = 10

export const BLIND_BET_CAP = 10
export const BLIND_BET_COST = 7
/** "Randomly gains 1 to 7 points": uniform, so 4 in expected value. */
export const ULT_BET_MAX = 7
export const ULT_BET_EXPECTED = (1 + ULT_BET_MAX) / 2
/** An ally holding FW attacked: 1; him: 1 more. */
const BET_PER_ATTACK = 1
const BET_EXTRA_ON_HIM = 1
const BINGO_LIMIT = 3

const FW_TURNS = 3
const FW_CAP_OF_SKILL = 2
const UNNERVED_TURNS = 3
const E2_TURNS = 3
const E4_TURNS = 2
const CC_COOLDOWN_TURNS = 2
const TECHNIQUE_TURNS = 3
const E6_MAX_STACKS = 3

/** Bingo!'s Shields: 7.2% DEF + 96 (text and data; Fribbels 7%). Not level-scaled (a trace). */
export const BINGO_SHIELD = { defShare: 0.072, flat: 96 } as const
/** Fribbels' Bingo! share, for the record (`traceShieldScaling`). */
export const FRIBBELS_BINGO_SHARE = 0.07

const EPSILON = 1e-9

/** A Shield as a share of DEF plus a flat amount, before Shield Effect boosts. */
export interface DefShield {
  defShare: number
  flat: number
}

/** Ability multiples and the Skill's Shield at the maximum level of each eidolon (Lv6/7 Basic ATK, Lv10/12 others). */
export function aventurineScalings(eidolon: number) {
  const ult12 = eidolon >= 3 // E3: Ultimate +2, Basic ATK +1
  const talent12 = eidolon >= 5 // E5: Skill +2, Talent +2
  return {
    basic: ult12 ? 1.1 : 1.0,
    ult: ult12 ? 2.916 : 2.7,
    unnervedCritDmg: ult12 ? 0.162 : 0.15,
    followUpPerHit: talent12 ? 0.275 : 0.25,
    followUpHits: eidolon >= 4 ? 10 : 7,
    skillShield: (talent12 ? { defShare: 0.256, flat: 356 } : { defShare: 0.24, flat: 320 }) as DefShield,
  }
}

export const defShieldAmount = (shield: DefShield, def: number): number => shield.defShare * def + shield.flat

/** Kit options (schema/kit-options/1304.schema.json). */
export type TechniqueDef = 'def_24' | 'def_36' | 'def_60'
export const TECHNIQUE_DEF: Record<TechniqueDef, number> = { def_24: 0.24, def_36: 0.36, def_60: 0.6 }

export interface AventurineOptions {
  /** With his technique used: the DEF the overworld roll kept (default 24%, the least one use gives). */
  techniqueDef?: TechniqueDef
}

export function makeAventurine(options: AventurineOptions = {}): Kit {
  const techniqueDef = TECHNIQUE_DEF[options.techniqueDef ?? 'def_24']
  if (techniqueDef === undefined) throw new Error(`Aventurine: unknown technique_def "${options.techniqueDef}"`)
  return {
    characterId: '1304',
    path: 'Preservation',
    element: 'Imaginary',
    maxEnergy: MAX_ENERGY,
    // Fribbels has one version of him (K13).
    abilityVersions: [0],
    // Ability levels and major traces (K15, K15a): every ability (the Talent's Effect RES excepted, see the header), B1, B2 and B3.
    levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

    create(battle: Battle, self: Member): KitInstance {
      const { timeline, party } = battle
      const me = self.key
      const e = self.eidolon
      const lv = levelsOf(self)
      const base = aventurineScalings(e)
      const s = {
        ...base,
        basic: base.basic * lv.ratio('basic', '130401', 0),
        ult: base.ult * lv.ratio('ult', '130403', 1),
        followUpPerHit: base.followUpPerHit * lv.ratio('talent', '130404', 2),
        skillShield: {
          defShare: base.skillShield.defShare * lv.ratio('skill', '130402', 0),
          flat: base.skillShield.flat * lv.ratio('skill', '130402', 1),
        },
      }
      const unnervedDelta = lv.delta('ult', '130403', 2)
      const leverage = lv.major(1)
      const hotHand = lv.major(2)
      const bingo = lv.major(3)

      const FW_KEY = `${me}.fortified_wager`
      const FW_MODIFIER = `${me}.fortified_wager`
      const UNNERVED = `${me}.unnerved`
      const E2_DEBUFF = `${me}.e2_res_down`
      const E4_BUFF = `${me}.e4_def`
      const CC_COOLDOWN = `${me}.cc_resist_cooldown`
      const TECHNIQUE = `${me}.technique_def`

      let blindBet = 0
      let bingoCount = 0
      let inFollowUp = false
      /** The last Skill Shield computed (with Shield Effect), for the policy quantity `fw_min`. */
      let lastSkillShield = 0
      /** Allies holding FW when the enemy attack being resolved began (`enemyAttack`): the data checks FW before the hits. */
      let holdersAtAttack: Set<string> | undefined

      const downed = () => party.get(me).downed
      const standingAllies = () => battle.members.map((m) => m.key).filter((key) => !party.get(key).downed)
      const holdsFw = (unit: string) => party.has(unit) && party.shieldOf(unit, FW_KEY) > EPSILON
      const addBet = (points: number) => {
        blindBet = Math.min(BLIND_BET_CAP, blindBet + points)
      }

      // ---------------------------------------------------------------- Fortified Wager

      /**
       * His DEF now and the Shield Effect factor of his shields: the kernel's Skill Shield hit over Fribbels' own formula at his DEF
       * (Knight of Purity Palace's +20%, Self-Enshrouded Recluse's, ...). Read when a Shield is given (never from attackerState).
       */
      const shieldBasis = () => {
        const def = battle.combatStats(me).DEF
        const hit = battle.kernelHits(me, 'SKILL_SHIELD')[0]
        if (hit === undefined || hit.output !== 'SHIELD') throw new Error(`${me}: the kernel's SKILL_SHIELD hit 0 is not a Shield hit`)
        const kernelBase = defShieldAmount(base.skillShield, def)
        if (!(kernelBase > 0) || !(hit.damage > 0)) throw new Error(`${me}: Skill Shield of ${hit.damage} at DEF ${def}: not a positive Shield`)
        const factor = hit.damage / kernelBase
        const skill = defShieldAmount(s.skillShield, def) * factor
        lastSkillShield = skill
        return { def, factor, skill, cap: FW_CAP_OF_SKILL * skill }
      }

      /** Adds `amount` to one ally's FW up to `cap`, and restarts the 3 turns (IN-GAME CHECK AV-4). */
      const addFw = (ally: string, amount: number, cap: number) => {
        if (party.get(ally).downed) return
        const current = party.shieldOf(ally, FW_KEY)
        party.setShield(ally, FW_KEY, Math.max(current, Math.min(current + amount, cap)), me)
        timeline.modifiers.apply({ id: FW_MODIFIER, target: ally, source: me, duration: { turns: FW_TURNS, tick: 'turnEnd' } })
      }

      /** FW equal to 100% of the Skill's on every standing ally (Skill, Hot Hand, E1). */
      const skillFwAll = () => {
        const b = shieldBasis()
        for (const ally of standingAllies()) addFw(ally, b.skill, b.cap)
      }

      timeline.bus.on('modifierRemoved', ({ modifier }) => {
        if (modifier.id === FW_MODIFIER && party.has(modifier.target)) party.setShield(modifier.target, FW_KEY, undefined)
      })

      // ---------------------------------------------------------------- Blind Bet

      // An ally holding FW attacked: the holders are read before the hits (`enemyAttack`), the points come with each ally's share.
      timeline.bus.on('enemyAttack', () => {
        holdersAtAttack = new Set(battle.members.map((m) => m.key).filter(holdsFw))
      })
      timeline.bus.on('enemyAttackDone', () => {
        holdersAtAttack = undefined
      })
      timeline.bus.on('allyHit', (hit: EngineEvents['allyHit']) => {
        if (downed() || !battle.isCharacter(hit.unit)) return
        const held = holdersAtAttack !== undefined ? holdersAtAttack.has(hit.unit) : holdsFw(hit.unit)
        if (!held) return
        const targeted = hit.targeted ?? Math.min(1, hit.hits)
        if (!(targeted > 0)) return
        addBet(targeted * (BET_PER_ATTACK + (hit.unit === me ? BET_EXTRA_ON_HIM : 0)))
      })

      // Bingo! (B3): a teammate holding FW launches a Follow-Up ATK: +1, 3 times between two turn starts of his.
      timeline.bus.on('turnStart', (turn) => {
        if (turn.unit === me) bingoCount = 0
      })
      timeline.bus.on('actionUsed', (action) => {
        if (!bingo || downed() || action.kind !== 'followUp' || bingoCount >= BINGO_LIMIT) return
        const who = action.owner ?? action.actor
        if (who === me || !battle.isCharacter(who) || !holdsFw(who)) return
        if (action.enemiesHit.length === 0 || !(action.expectedEnemiesHit > 0)) return
        bingoCount += 1
        addBet(1)
      })

      // ---------------------------------------------------------------- the Talent's Follow-Up

      const tryFollowUp = () => {
        if (inFollowUp || blindBet < BLIND_BET_COST - EPSILON || downed() || battle.isImprisoned(me) || battle.isDeparted(me) || battle.enemies.ids.length === 0) return
        followUp()
      }

      function followUp(): void {
        battle.performAction(me, 'talent', 'followUp', () => {
          inFollowUp = true
          try {
            // E4 first: DEF +40% for 2 turns, before the hits (and before Bingo!'s Shields, which read his DEF after the attack).
            if (e >= 4) timeline.modifiers.apply({ id: E4_BUFF, target: me, source: me, duration: { turns: E4_TURNS, tick: 'turnEnd' } })
            blindBet = Math.max(0, blindBet - BLIND_BET_COST)
            battle.attack({
              attacker: me,
              ability: 'FUA',
              parts: [{ shape: 'bounce', scaling: s.followUpPerHit, hits: s.followUpHits, hit: 0, toughness: TOUGHNESS_FOLLOW_UP_HIT }],
            })
            party.gainEnergy(me, FOLLOW_UP_HIT_ENERGY * s.followUpHits)
            if (bingo) bingoShields()
          } finally {
            inFollowUp = false
          }
        })
      }

      /** Bingo!'s Shields after the Follow-Up: the extra one's ally is chosen first (IN-GAME CHECK AV-5), then every ally, then it. */
      function bingoShields(): void {
        const allies = standingAllies()
        if (allies.length === 0) return
        const unshielded = allies.filter((key) => party.shield(key) <= EPSILON)
        const pick = (pool: string[], value: (key: string) => number) =>
          pool.reduce((best, key) => (value(key) < value(best) - EPSILON ? key : best), pool[0]!)
        const chosen = unshielded.length > 0 ? pick(unshielded, (key) => party.get(key).hp) : pick(allies, (key) => party.shield(key))
        const b = shieldBasis()
        const amount = defShieldAmount(BINGO_SHIELD, b.def) * b.factor
        for (const ally of allies) addFw(ally, amount, b.cap)
        addFw(chosen, amount, b.cap)
      }

      // After any action (an ally's, his Ultimate, a teammate's Follow-Up for Bingo!) and after an enemy's turn: low priority, so the
      // action's other reactions come first.
      timeline.bus.on('actionUsed', () => tryFollowUp(), { priority: -10 })
      timeline.bus.on('turnActionsDone', () => tryFollowUp(), { priority: -10 })

      // ---------------------------------------------------------------- crowd-control resistance

      battle.addCrowdControlGuard(me, `${me}.fortified_wager`, () => {
        if (downed() || !holdsFw(me) || timeline.modifiers.has(me, CC_COOLDOWN)) return false
        timeline.modifiers.apply({ id: CC_COOLDOWN, target: me, source: me, duration: { turns: CC_COOLDOWN_TURNS, tick: 'turnStart' } })
        return true
      })

      // ---------------------------------------------------------------- what the kernel needs

      const unnerved = (enemy: UnitId) => timeline.modifiers.has(enemy, UNNERVED)
      const e2Debuffed = (enemy: UnitId) => e >= 2 && timeline.modifiers.has(enemy, E2_DEBUFF)
      const teammatesShielded = () =>
        battle.members.filter((m) => m.key !== me && !party.get(m.key).downed && party.shield(m.key) > EPSILON).length
      const unnervedBuff = (enemy: UnitId, target: 'self' | 'team'): InjectedBuff[] =>
        unnerved(enemy) ? levelBuff('CRIT_DMG', unnervedDelta, target, 'Aventurine Unnerved') : []
      const techniqueBuff = (unit: string, target: 'self' | 'team'): InjectedBuff[] =>
        timeline.modifiers.has(unit, TECHNIQUE) ? [{ stat: 'DEF_PERCENT', value: techniqueDef, target, label: 'Aventurine Technique DEF' }] : []

      const quantities = {
        blind_bet: () => blindBet,
        holds_fw: () => holdsFw(me),
        /** Standing allies without FW. */
        fw_missing: () => standingAllies().filter((key) => !holdsFw(key)).length,
        /** The lowest FW among standing allies, in Skill Shields (the last one computed): 0 when someone has none. */
        fw_min: () => {
          if (!(lastSkillShield > 0)) return 0
          const allies = standingAllies()
          return allies.length === 0 ? 0 : Math.min(...allies.map((key) => party.shieldOf(key, FW_KEY))) / lastSkillShield
        },
        bingo_left: () => (bingo ? BINGO_LIMIT - bingoCount : 0),
        primary_unnerved: () => battle.enemies.ids.length > 0 && unnerved(battle.primary),
      }

      return {
        actions: {
          basic: {
            kind: 'basic',
            canUse: () => true,
            use: () =>
              battle.performAction(me, 'basic', 'basic', () => {
                battle.gainSkillPoints(1)
                party.gainEnergy(me, BASIC_ENERGY)
                const target = battle.primary
                if (e >= 2) timeline.modifiers.apply({ id: E2_DEBUFF, target, source: me, duration: { turns: E2_TURNS, tick: 'turnEnd' } })
                battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
              }),
          },
          skill: {
            kind: 'skill',
            canUse: () => battle.skillPoints >= 1,
            use: () =>
              battle.performAction(me, 'skill', 'skill', () => {
                battle.spendSkillPoints(1)
                party.gainEnergy(me, SKILL_ENERGY)
                skillFwAll()
              }),
          },
          ultimate: {
            kind: 'ultimate',
            canUse: () => party.get(me).energy >= MAX_ENERGY,
            use: () =>
              battle.performAction(me, 'ultimate', 'ultimate', () => {
                party.setEnergy(me, 0)
                // Blind Bet first, then Unnerved, then the hit (`Skill03_Phase02`: CoinAdd, CritDmgIncrease, DamageByAttackProperty).
                addBet(battle.random === undefined ? ULT_BET_EXPECTED : 1 + battle.random.index(ULT_BET_MAX))
                const target = battle.primary
                timeline.modifiers.apply({ id: UNNERVED, target, source: me, duration: { turns: UNNERVED_TURNS, tick: 'turnEnd' } })
                battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'single', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
                // E1: FW equal to the Skill's on every ally, after the damage.
                if (e >= 1) skillFwAll()
                party.gainEnergy(me, ULT_ENERGY)
              }),
          },
        },

        quantities,

        attackerState: (enemy) => ({
          characterConditionals: {
            defToCrBoost: leverage,
            fuaHitsOnTarget: s.followUpHits,
            fortifiedWagerBuff: holdsFw(me),
            enemyUnnervedDebuff: unnerved(enemy),
            e2ResShred: e2Debuffed(enemy),
            e4DefBuff: e >= 4 && timeline.modifiers.has(me, E4_BUFF),
            e6ShieldStacks: e >= 6 ? Math.min(E6_MAX_STACKS, teammatesShielded()) : 0,
          },
          injectedBuffs: [...unnervedBuff(enemy, 'self'), ...techniqueBuff(me, 'self')],
        }),

        teammateState: (attacker: Member, enemy: UnitId): TeammateState => ({
          characterConditionals: {
            fortifiedWagerBuff: holdsFw(attacker.key),
            enemyUnnervedDebuff: unnerved(enemy),
            e2ResShred: e2Debuffed(enemy),
          },
          injectedBuffs: [...unnervedBuff(enemy, 'team'), ...techniqueBuff(attacker.key, 'team')],
        }),

        onBattleStart: ({ techniques }) => {
          // Hot Hand (B2) before the Technique's DEF (data priorities -79, -80; IN-GAME CHECK AV-7).
          if (hotHand) skillFwAll()
          if (techniques) {
            for (const ally of standingAllies()) {
              timeline.modifiers.apply({ id: TECHNIQUE, target: ally, source: me, duration: { turns: TECHNIQUE_TURNS, tick: 'turnEnd' } })
            }
          }
        },
      }
    },
  }
}

export const Aventurine: Kit = makeAventurine()
