import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Ruan Mei (game id 1303, ability version 0), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1303`, framework
 * kit-text-1303.txt), her decoded ability config (`Config/ConfigAbility/Avatar/Avatar_RuanMei_00_Ability.json`, fetched with
 * `node tools/gamedata/fetch.mjs --extra ...`) and Fribbels' `RuanMei.ts` (vendor/hsr-optimizer/src/lib/conditionals/character/1300/
 * RuanMei.ts), whose numbers and switches the kit reuses. Harmony, Ice, 130 energy. Fribbels prices every ability at the level her
 * eidolon gives (`ULT_TALENT_3_SKILL_BASIC_5`, the text's E3 / E5).
 *
 * Levels (K15, K15a; local fork 2026-12-12, kit-levels-acc3; data/levels/1303.json): every ability and the three major traces follow
 * the member's levels (`levelsModelled`). Below an ability's maximum: the Basic ATK multiple (130301 parameter 0), Thanatoplum
 * Rebloom's Break DMG multiple (130303 parameter 4) and the Talent's Break DMG multiple (130304 parameter 1) times the table's ratio;
 * the Talent's SPD on the timeline is the level's (130304 parameter 0); for the buffs Fribbels applies at the maximum the difference is
 * injected on the attacker priced: Overtone's DMG (130302 parameter 0, `DMG_PERCENT`, on her and every ally while Overtone holds), the
 * Zone's All-Type RES PEN (130303 parameter 0, `RES_PEN`, while the Zone is up) and the Talent's SPD in the kernel (`SPD_PERCENT`, on
 * teammates while she is on the field). Overtone's Weakness Break Efficiency +50% (130302 parameter 1), the turns and the Rebloom delay
 * (130303 parameters 2 / 3) are the same at every level. Major traces (AvatarSkillTreeConfig 1303101..1303103, the text's order): B1
 * Inert Respiration (`teamBEBuff` off when locked, on her and the team), B2 Days Wane, Thoughts Wax (no 5 energy), B3 Candle Lights on
 * Still Waters (`teamDmgBuff` 0, and the value Fribbels' finalize adds to her own DMG taken back). Minor traces: the kernel drops a
 * locked one's stat. Her E2 and above are refused (below), so the levels E3 / E5 add are never reached here.
 *
 * Abilities
 * - Basic ATK (Threading Fragrance): +20 energy, +1 Skill Point, 100% ATK Ice to one enemy (E5: 110%), toughness 30. Fribbels' `BASIC`
 *   hit 0.
 * - Skill (String Sings Slow Swirls): +30 energy, -1 Skill Point, no damage. She gains Overtone for 3 turns, counted at the start of her
 *   own turns (a modifier on her, `OVERTONE_MODIFIER`; the turn she uses it in does not count, so a Skill in turn N lasts through
 *   N+2 and is gone at the start of N+3). With Overtone all allies' DMG +32% (E5: 35.2%) and Weakness Break Efficiency +50%:
 *   Fribbels' `skillOvertoneBuff` (BOOST and BREAK_EFFICIENCY_BOOST on the full team). The battle multiplies every part's toughness
 *   by 1 + the kernel's `breakEfficiency` (K7), so the +50% reaches every teammate's toughness damage from that one switch.
 *   Candle Lights on Still Waters (B3): "for every 10% of Ruan Mei's Break Effect that exceeds 120%, her Skill additionally increases
 *   allies' DMG by 6%, up to 36%": Fribbels' teammate slider `teamDmgBuff`, given floor((BE - 120%) / 10%) x 6% (Fribbels' own formula,
 *   `finalizeCalculations`), only while Overtone holds ("her Skill additionally"), with her Break Effect as last read (it is read again
 *   right before her Basic ATK, so her own hit sees her current Break Effect, as Fribbels' finalize does).
 * - Ultimate (Petals to Stream, Repose in Dream): costs 130, +5 energy. A Zone for 2 turns, counted at the start of her turns
 *   (`ZONE_MODIFIER` on her): all allies' All-Type RES PEN +25% (E3: 27%), Fribbels' `ultFieldActive` (and E1's DEF ignore, which
 *   Fribbels gates on the same switch), and allies' attacks apply Thanatoplum Rebloom to the enemies hit (below).
 * - Talent (Somatotypical Helix): every teammate's SPD +10% (E3: 10.4%) while she is on the field (a timeline modifier on each other
 *   character and on every memosprite, `SPD_MODIFIER`; Fribbels `teamSpdBuff` for the kernel's SPD). Decoded config:
 *   `MAvatar_RuanMei_Passive` `OnStack` -> `MAvatar_RuanMei_Passive_SpeedUp` on `AllTeammate`, and `OnListenCharacterCreate` with
 *   `ByTargetTeam TeamLight` -> the same on an ally entity created later, so a memosprite summoned during the battle gets it when it is
 *   added (`memospriteAdded`). The engine has no character revive; a revived ally would get it the same way. Robin Summeretto's
 *   Songbirds take 180% of her (buffed) SPD as their base, so this +10% counts in both there (that kit's IN-GAME CHECK). When an ally breaks an enemy's Weakness she deals Break
 *   DMG of 120% (E3: 132%) of her Ice Break DMG to it: her own kernel `BREAK` number against that enemy (the toughness factor and the
 *   broken state included, as for every Break DMG here), times the multiple, booked as `TALENT_BREAK` (`Battle.dealFlatDamage`).
 * - Thanatoplum Rebloom (decoded config: `MAvatar_RuanMei_PassiveArea` applies it `OnListenAfterAttack` of any ally to the attack's
 *   targets; `MAvatar_RuanMei_PassiveArea_Enemy` carries `BreakExtend` and `RemoveWhenCasterDead`; `..._EnemyCD` blocks a new one until
 *   the break ends): after an ally action that attacked while the Zone is up, each enemy it hit gets Rebloom unless it is blocked. It
 *   stays on the enemy after the Zone ends (the config gives it no lifetime) and goes when she is downed. When a broken enemy with
 *   Rebloom would recover at its turn start, the engine's recovery hold (`Enemies.addRecoveryHold`) keeps it broken: the turn passes
 *   without an action, she deals 50% (E3: 54%) of her Ice Break DMG to it (`THANATOPLUM_BREAK`), and its next turn comes after
 *   20% x her Break Effect + 10% of a full gauge (the config's `MDF_BreakAttackToDelay`, `ModifyActionDelay`). Rebloom is then used
 *   up and the enemy is blocked until it recovers (`toughnessRecovered`). A break that a mechanic ends (`Enemies.resetToughness`) also
 *   triggers it (`MAvatar_RuanMei_PassiveArea_Enemy` `OnEndBreak` -> `Avatar_RuanMei_TriggerImprintEffect`, then `RemoveSelfModifier`):
 *   the same Break DMG at once, Rebloom gone, no delay (`MDF_BreakAttackToDelay` is only set on the break-extend path).
 * - Technique (Silken Serenade): with her technique on (K31), her Skill is inserted at battle entry (K37, `Battle.insertAtBattleStart`;
 *   decoded config: `TurnInsertAction ControlSkill02 AutoCast`, `BPNeed` x 0): an action of hers of kind 'skill' with no Skill Point,
 *   the Skill's 30 energy (the Skill's `ModifySPNew AddRatio 1`) and Overtone, counted down from her first turn. Equipment that reacts to
 *   her Skill sees it (Past and Future). Its Simulated Universe part is not modelled (no such mode).
 * - Traces: Inert Respiration (all allies' Break Effect +20%, Fribbels `teamBEBuff`, while she is on the field), Days Wane, Thoughts
 *   Wax (5 energy at the start of her turn, ERR-scaled), Candle Lights on Still Waters (above).
 * - E1 (Zone: allies ignore 20% DEF): Fribbels applies it under `ultFieldActive` for her eidolon, so it needs nothing here. E3 / E5:
 *   the levels above. E2, E4, E6: NOT MODELLED; the kit refuses E2 and above with an error.
 *
 * Fribbels' switches are always given live (its defaults have Overtone, the Zone and the team BE on, and the slider at 36%):
 * - her own hits (`attackerState`): `skillOvertoneBuff`, `teamBEBuff`, `ultFieldActive`, `e2AtkBoost` false, `e4BeBuff` false;
 * - a teammate's hit (`teammateState`): `skillOvertoneBuff`, `teamSpdBuff`, `teamBEBuff`, `ultFieldActive`, `teamDmgBuff` (the Candle
 *   Lights value while Overtone holds, else 0), `e2AtkBoost` false.
 * Her own hits: Fribbels adds Candle Lights to her own DMG in its `finalizeCalculations` whatever the switches; while Overtone is down
 * the kit injects the opposite (`DMG_PERCENT`) so it holds only with Overtone, as for her teammates.
 *
 * IN-GAME CHECK notes (readings the text and the decoded data do not settle):
 * - Candle Lights and the Rebloom delay follow her live Break Effect, read after each action of hers and at each turn start (not a
 *   snapshot at the Skill).
 * - "Enemies hit" by a random-target part: Rebloom goes on an enemy whose chance of having been hit by the action is 50% or more (a
 *   threshold on an expected value: the engine cannot put Rebloom on part of an enemy). Every single, blast and AoE hit is certain.
 * - The held turn (Rebloom) counts as a turn of the enemy's: durations on it tick, as at a frozen turn (`Enemies.addRecoveryHold`).
 * - Days Wane's 5 energy (`ModifySPNew AddValue`) is scaled by Energy Regeneration Rate.
 *
 * NOT MODELLED:
 * - E2 and above (the kit stops with an error).
 * - The Technique's Simulated Universe / Divergent Universe effect.
 */

const MAX_ENERGY = 130
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const DAYS_WANE_ENERGY = 5

const OVERTONE_TURNS = 3
const ZONE_TURNS = 2
const TOUGHNESS_BASIC = 30

/** Candle Lights: 6% per 10% of Break Effect above 120%, at most 36% (the text; Fribbels' `finalizeCalculations`). */
const CANDLE_THRESHOLD = 1.2
const CANDLE_STEP = 0.1
const CANDLE_PER_STEP = 0.06
const CANDLE_CAP = 0.36
/** Thanatoplum Rebloom's delay: 20% of her Break Effect + 10% of a full gauge. */
const REBLOOM_DELAY_PER_BE = 0.2
const REBLOOM_DELAY_FLAT = 0.1
/** A random-target hit puts Rebloom on an enemy at this chance of having hit it, or more (IN-GAME CHECK above). */
const REBLOOM_MIN_CHANCE = 0.5

export const OVERTONE_MODIFIER = 'ruanmei.overtone'
export const ZONE_MODIFIER = 'ruanmei.zone'
export const SPD_MODIFIER = 'ruanmei.talent_spd'
/** Labels (ability names in the result) of her two Break DMG instances that are not a break of her own. */
export const TALENT_BREAK = 'TALENT_BREAK'
export const THANATOPLUM_BREAK = 'THANATOPLUM_BREAK'

/** Ability numbers by eidolon, from the in-game Lv6 / Lv7 (Basic ATK) and Lv10 / Lv12 lines. */
export function ruanMeiScalings(eidolon: number) {
  const e3 = eidolon >= 3 // Ultimate +2, Talent +2
  const e5 = eidolon >= 5 // Skill +2, Basic ATK +1
  return {
    basic: e5 ? 1.1 : 1.0,
    overtoneDmg: e5 ? 0.352 : 0.32,
    zoneResPen: e3 ? 0.27 : 0.25,
    rebloomBreak: e3 ? 0.54 : 0.5,
    talentSpd: e3 ? 0.104 : 0.1,
    talentBreak: e3 ? 1.32 : 1.2,
  }
}

/** Candle Lights' extra DMG for a Break Effect (a fraction: 1.8 is 180%): Fribbels' formula, with its float guard. */
export function candleLightsDmg(be: number): number {
  const steps = Math.floor((be * 100 - CANDLE_THRESHOLD * 100) / (CANDLE_STEP * 100) + 1e-9)
  return Math.min(CANDLE_CAP, Math.max(0, steps) * CANDLE_PER_STEP)
}

/** Thanatoplum Rebloom's action delay for a Break Effect, as a share of a full gauge. */
export function rebloomDelay(be: number): number {
  return REBLOOM_DELAY_PER_BE * be + REBLOOM_DELAY_FLAT
}

export const RuanMei: Kit = {
  characterId: '1303',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: MAX_ENERGY,
  // Fribbels has no buffed version of her: only the original kit (K13).
  abilityVersions: [0],
  // Ability levels and major traces (K15, K15a): every ability, and Inert Respiration (B1), Days Wane, Thoughts Wax (B2), Candle Lights
  // on Still Waters (B3).
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    if (e >= 2) {
      throw new Error(
        `NOT MODELLED: Ruan Mei E${e} (E2's ATK against Weakness Broken enemies, E4's Break Effect after a break, E6's longer Zone and ` +
          `Talent multiple). Run her at E0 or E1.`,
      )
    }
    const lv = levelsOf(self)
    const base = ruanMeiScalings(e)
    // Below the maximum level the multiples scale by the table's ratio (1 at the maximum: nothing changes); the Talent's SPD is the
    // timeline's own number, so it takes the level's value.
    const s = {
      ...base,
      basic: base.basic * lv.ratio('basic', '130301', 0),
      rebloomBreak: base.rebloomBreak * lv.ratio('ult', '130303', 4),
      talentBreak: base.talentBreak * lv.ratio('talent', '130304', 1),
      talentSpd: base.talentSpd + lv.delta('talent', '130304', 0),
    }
    // The buffs Fribbels applies at the maximum level: the differences to inject (K15a; 0 at the maximum).
    const overtoneDelta = lv.delta('skill', '130302', 0)
    const zoneResPenDelta = lv.delta('ult', '130303', 0)
    const talentSpdDelta = lv.delta('talent', '130304', 0)
    const inertRespiration = lv.major(1)
    const daysWane = lv.major(2)
    const candleLights = lv.major(3)

    const alive = () => !party.get(me).downed
    const overtone = () => modifiers.has(me, OVERTONE_MODIFIER)
    const zone = () => modifiers.has(me, ZONE_MODIFIER)

    /** Enemies carrying Thanatoplum Rebloom. */
    const rebloom = new Set<UnitId>()
    /** Enemies that cannot get Rebloom again until they recover from Weakness Break. */
    const blocked = new Set<UnitId>()

    /** Her in-battle Break Effect, as last read (Candle Lights, the Rebloom delay). */
    let be = 0
    const readBe = () => {
      if (alive()) be = battle.combatStats(me).BE
    }

    // ---------------------------------------------------------------- Talent: teammates' SPD
    const giveSpd = (unit: UnitId) => modifiers.apply({ id: SPD_MODIFIER, target: unit, source: me, spdPct: s.talentSpd })
    const setSpd = (on: boolean) => {
      for (const member of battle.members) {
        if (member.key !== me) {
          if (on && !party.get(member.key).downed) giveSpd(member.key)
          else modifiers.remove(member.key, SPD_MODIFIER)
        }
        for (const memosprite of battle.memospritesOf(member.key)) {
          if (on) giveSpd(memosprite)
          else modifiers.remove(memosprite, SPD_MODIFIER)
        }
      }
    }
    // OnListenCharacterCreate (TeamLight): a memosprite put on the field later gets it too, while she is on the field.
    let started = false
    timeline.bus.on('memospriteAdded', ({ unit }) => {
      if (started && alive()) giveSpd(unit)
    })

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit !== me) return
      // Rebloom goes with her (RemoveWhenCasterDead): the recovery hold checks that she is on the field.
      setSpd(false)
    })

    // ---------------------------------------------------------------- Break DMG of hers
    const dealBreak = (enemy: UnitId, multiple: number, label: string) => {
      const base = battle.kernelHits(me, 'BREAK', enemy).reduce((sum, hit) => sum + hit.damage, 0)
      battle.dealFlatDamage({ attacker: me, enemy, amount: base * multiple, kind: 'FLAT', label })
    }

    // Talent: an ally's break.
    timeline.bus.on('weaknessBroken', ({ enemy, attacker }) => {
      if (!alive() || !battle.isCharacter(attacker) || !battle.enemies.has(enemy)) return
      dealBreak(enemy, s.talentBreak, TALENT_BREAK)
    })

    // ---------------------------------------------------------------- Thanatoplum Rebloom
    /** Serials of actions in progress during which an attack with a part that is not Additional DMG resolved (Robin's rule). */
    const attacked = new Set<number>()
    timeline.bus.on('attackResolved', (attack) => {
      const serial = battle.actionSerialInProgress
      if (serial === undefined || attack.parts.every((p) => p.additional === true)) return
      attacked.add(serial)
    })
    timeline.bus.on('actionUsed', (action) => {
      const wasAttack = attacked.delete(action.serial)
      if (!alive()) return
      if (action.actor === me || battle.ownerOf(action.actor) === me) readBe()
      if (!wasAttack || !zone() || battle.ownerOf(action.actor) === undefined) return
      for (const [enemy, chance] of Object.entries(action.hitChance)) {
        if (chance + 1e-12 < REBLOOM_MIN_CHANCE || blocked.has(enemy) || !battle.enemies.has(enemy)) continue
        rebloom.add(enemy)
        blocked.add(enemy)
      }
    })

    battle.enemies.addRecoveryHold((enemy) => {
      if (!rebloom.has(enemy) || !alive()) return undefined
      rebloom.delete(enemy)
      readBe()
      dealBreak(enemy, s.rebloomBreak, THANATOPLUM_BREAK)
      return rebloomDelay(be)
    })
    timeline.bus.on('toughnessRecovered', ({ enemy }) => {
      blocked.delete(enemy)
      // A break a mechanic ended (`resetToughness`; a recovery at the enemy's turn only happens when no hold fired, so Rebloom is
      // gone by then): OnEndBreak triggers Rebloom's Break DMG and removes it, without a delay.
      if (!rebloom.delete(enemy) || !alive() || !battle.enemies.has(enemy)) return
      readBe()
      dealBreak(enemy, s.rebloomBreak, THANATOPLUM_BREAK)
    })
    timeline.bus.on('enemyDefeated', ({ enemy }) => {
      rebloom.delete(enemy)
      blocked.delete(enemy)
    })

    // ---------------------------------------------------------------- her turns
    timeline.bus.on('turnStart', (turn) => {
      if (!alive()) return
      readBe()
      if (turn.unit === me && daysWane) party.gainEnergy(me, DAYS_WANE_ENERGY)
    })

    const ownTurnsAtStart = (turns: number) => ({ turns, tick: 'turnStart' as const })

    /** The Skill's body: Overtone and energy. `paid`: false for the Technique's free Skill. */
    const skillBody = (paid: boolean) => {
      if (paid) battle.spendSkillPoints(1)
      party.gainEnergy(me, SKILL_ENERGY)
      modifiers.apply({ id: OVERTONE_MODIFIER, target: me, source: me, duration: ownTurnsAtStart(OVERTONE_TURNS) })
    }

    /**
     * Below the maximum level (K15a): the differences for the buffs that are on in this price (Fribbels applied the maximum), on the
     * attacker priced ('self' on her own price, 'team' on a teammate's: a teammate's buffs reach the request only as 'team').
     */
    const levelBuffs = (target: 'self' | 'team', teammate: boolean): InjectedBuff[] => [
      ...(overtone() ? levelBuff('DMG_PERCENT', overtoneDelta, target, 'Ruan Mei Overtone DMG') : []),
      ...(zone() ? levelBuff('RES_PEN', zoneResPenDelta, target, 'Ruan Mei Zone RES PEN') : []),
      ...(teammate && alive() ? levelBuff('SPD_PERCENT', talentSpdDelta, target, 'Ruan Mei Talent SPD') : []),
    ]

    /**
     * What she gives her own hits beyond Fribbels' switches: Candle Lights taken back off while Overtone is down or the trace is locked
     * (Fribbels' finalize adds it to her own DMG whatever the switches), and the level differences.
     */
    const ownInjected = (): InjectedBuff[] => {
      const candle = candleLightsDmg(be)
      const out = levelBuffs('self', false)
      if ((overtone() && candleLights) || candle === 0) return out
      return [...out, { stat: 'DMG_PERCENT', value: -candle, target: 'self', label: 'Ruan Mei Candle Lights without Overtone or the trace' }]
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
              // Candle Lights on her own hit follows her Break Effect now (Fribbels' finalize reads it live).
              readBe()
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () => battle.performAction(me, 'skill', 'skill', () => skillBody(true)),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              modifiers.apply({ id: ZONE_MODIFIER, target: me, source: me, duration: ownTurnsAtStart(ZONE_TURNS) })
              party.gainEnergy(me, ULT_ENERGY)
            }),
        },
      },

      quantities: {
        /** Turns of hers left on Overtone (0 when it is down). */
        overtone_turns: () => modifiers.get(me, OVERTONE_MODIFIER)?.turnsLeft ?? 0,
        /** Turns of hers left on the Zone (0 when it is down). */
        zone_turns: () => modifiers.get(me, ZONE_MODIFIER)?.turnsLeft ?? 0,
        /** Enemies carrying Thanatoplum Rebloom. */
        rebloom_count: () => rebloom.size,
        /** Her Break Effect as last read. */
        break_effect: () => be,
      },

      attackerState: () => {
        const buffs = ownInjected()
        return {
          ...(buffs.length > 0 && { injectedBuffs: buffs }),
          characterConditionals: {
            skillOvertoneBuff: overtone(),
            teamBEBuff: inertRespiration,
            ultFieldActive: zone(),
            e2AtkBoost: false,
            e4BeBuff: false,
          },
        }
      },

      teammateState: (): TeammateState => {
        const on = alive()
        const buffs = levelBuffs('team', true)
        return {
          ...(buffs.length > 0 && { injectedBuffs: buffs }),
          characterConditionals: {
            skillOvertoneBuff: overtone(),
            teamSpdBuff: on,
            teamBEBuff: on && inertRespiration,
            ultFieldActive: zone(),
            teamDmgBuff: overtone() && candleLights ? candleLightsDmg(be) : 0,
            e2AtkBoost: false,
          },
        }
      },

      onBattleStart: ({ techniques }) => {
        started = true
        setSpd(true)
        readBe()
        if (techniques) {
          battle.insertAtBattleStart(() => {
            if (alive()) battle.performAction(me, 'skill', 'skill', () => skillBody(false))
          })
        }
      },
    }
  },
}
