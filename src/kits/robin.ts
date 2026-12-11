import type { Battle, Member } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/*
 * Flowing Nightglow's Cadenza "increases all allies' DMG dealt by 24/28/32/36/40%" (S1–S5) — the wearer included. Fribbels
 * puts that part only in its teammate effects, so the wearer's own hits would miss it (independent review 2026-12-04). Its
 * equipment module (src/equipment/flowingNightglow.ts) injects it on any wearer's own hits while Cadenza holds; this kit used to.
 */

/**
 * Robin (the original kit, game id 1309; not Robin • Summeretto, 1512), from the 4.7.0 in-game text
 * (`node tools/gamedata/kit-text.mjs 1309`) and Fribbels' `Robin.ts` (vendor/hsr-optimizer/src/lib/conditionals/character/1300/
 * Robin.ts). Harmony, Physical, 160 energy, ability version 0. Fribbels prices every ability at the level the eidolon gives
 * (`SKILL_ULT_3_BASIC_TALENT_5`, the same eidolons as the text): Skill and Ultimate Lv12 from E3, Basic ATK Lv7 and Talent Lv12 from E5.
 *
 * Levels (K15, K15a; local fork 2026-12-11, data/levels/1309.json): every ability and the three major traces follow the member's
 * levels (`levelsModelled`). Below an ability's maximum: the Basic ATK multiple times the table's ratio (130901 parameter 0) and the
 * Concerto Additional DMG multiple times its ratio (130903 parameter 3); for the buffs Fribbels applies at the maximum, the difference
 * is injected on everyone they reach: the Skill's DMG (130902 parameter 0, `DMG_PERCENT`), the Talent's CRIT DMG (130904 parameter 0,
 * `CRIT_DMG`), and the Concerto ATK (130903 parameter 0, the share of her ATK, and parameter 2, the flat part: `ATK` and
 * `UNCONVERTIBLE_ATK`, as Fribbels adds it, the share taken of her ATK without the Concerto ATK, the value her teammates' price gets).
 * The countdown's SPD 90 (parameter 1), the fixed CRIT (parameters 4 / 5) and the Talent's energy are the same at every level. Major
 * traces (AvatarSkillTreeConfig 1309101..1309103, the text's order): B1 Coloratura Cadenza (the 25% advance at the start), B2 Impromptu
 * Flourish (`traceFuaCdBoost` off when locked), B3 Sequential Passage (the Skill's +5 energy). Minor traces: the kernel drops a locked
 * one's stat.
 *
 * Abilities
 * - Basic ATK (Wingflip White Noise): +20 energy, +1 Skill Point, 100% (E5: 110%) ATK Physical to one enemy, toughness 30. Fribbels'
 *   `BASIC` hit 0.
 * - Skill (Pinion's Aria): +30 energy (+5 more from the Sequential Passage trace), -1 Skill Point, no damage. All allies' DMG +50%
 *   (E3: 55%) for 3 turns; "this duration decreases by 1 at the start of Robin's every turn": a modifier on her, 3 of her turns
 *   counted at their starts (the turn she uses it in does not count), so a Skill in her turn N is up for turns N+1 and N+2 and gone
 *   at the start of N+3. While she is in Concerto she takes no turns, so it does not count down. Fribbels: `skillDmgBuff`.
 * - Ultimate (Vox Harmonique, Opus Cosmique): costs 160, +5 energy. Every other ally character not downed is advanced 100%; she
 *   enters "Concerto" and leaves the Action Order (`Timeline.suspend`, her gauge frozen). A countdown (`Battle.addSummon`, fixed SPD
 *   90, full gauge, so 10000 / 90 = 111.1 AV) is put on the order; when its turn begins Concerto ends and she "immediately takes
 *   action" (`Timeline.resume` with a gauge of 0: her turn comes right after the countdown's, and the gauge she had when she
 *   used the Ultimate is lost). In Concerto:
 *   - all allies' ATK + 22.8% (E3: 24.32%) of her ATK + 200 (E3: 230). Fribbels: `concertoActive` (her own conversion and flat
 *     part) and, for a teammate, `teammateATKValue` = her ATK. The kit reads her ATK with `Battle.combatStats` while pricing her
 *     WITHOUT Concerto (Fribbels marks the Concerto ATK unconvertible, so 22.8% of her ATK never includes itself), after her
 *     Ultimate and after every action and at every turn start while Concerto lasts: it follows her live ATK (IN-GAME CHECK).
 *   - after every attack by an ally target, she deals Physical Additional DMG of 120% (E3: 129.6%) of her ATK once, CRIT Rate fixed
 *     100% and CRIT DMG fixed 150%: Fribbels' `UNIQUE` hit 0 (its `crOverride` / `cdOverride`), priced as her own attack, a bare
 *     `Battle.attack` from the `actionUsed` listener (not an action, so nothing reacts to it as an attack), marked `additional`.
 *   - She cannot use the Ultimate (she "cannot take action").
 * - Talent (Tonal Resonance): all allies' CRIT DMG +20% (E5: 23%) while she is on the field (Fribbels `talentCdBuff`). After an ally
 *   attacks an enemy she regenerates 2 energy (E2: 3), scaled by her Energy Regeneration Rate (the text does not call it fixed).
 * - Traces: Coloratura Cadenza (her action advanced 25% at the start of the battle), Impromptu Flourish (in Concerto, allies' Follow-Up
 *   ATK CRIT DMG +25%: Fribbels `traceFuaCdBoost`, a teammate switch), Sequential Passage (+5 Skill energy).
 * - Technique (Overture of Inebriation): with techniques on, +5 energy at the start of every wave (a stage's later waves too), ERR-scaled.
 * - E1: in Concerto all allies' All-Type RES PEN +24% (`e1UltResPen`). E2: in Concerto all allies' SPD +16% (a timeline modifier
 *   on every ally character, removed when Concerto ends; Fribbels `e2UltSpdBuff` for the kernel's SPD), and the Talent's energy +1.
 *   E3 / E5: the levels above. E4: in Concerto all allies' Effect RES +50% (`e4TeamResBuff`; the Crowd Control dispel is NOT
 *   MODELLED). E6: in Concerto the Additional DMG's CRIT DMG +450% (Fribbels: the fixed 150% becomes 600%, `e6UltCDBoost`) for up to
 *   8 Additional DMG hits per Ultimate.
 *
 * What counts as "an attack by an ally target" (the Additional DMG, the Talent's energy): an action (`actionUsed`) of a member, one of
 * their memosprites or one of their summons (credited to its owner, as Lightning-Lord's attacks are Jing Yuan's) during which at least
 * one `Battle.attack` with a part that is not Additional DMG resolved, and that hit at least one enemy. Once per action, however many
 * attack calls it made (Rin Tohsaka's Joint ATK, which includes Archer's half, is one attack).
 *
 * The Additional DMG's target: the action's primary target if the action hit it, else the enemy with the highest HP among those it hit
 * (`Battle.highestHpAmong`). IN-GAME CHECK.
 *
 * Fribbels' switches are all live (its defaults have Concerto on, the Skill on and a 4500 ATK teammate value):
 * - her own price (`attackerState`): `concertoActive`, `skillDmgBuff`, `talentCdBuff`, `e1UltResPen`, `e2UltSpdBuff`,
 *   `e4TeamResBuff`, `e6UltCDBoost`;
 * - a teammate's price (`teammateState`): the same plus `teammateATKValue` and `traceFuaCdBoost`.
 *
 * IN-GAME CHECK notes (readings the text does not settle):
 * - The Concerto ATK follows her live ATK (re-read after every action and at every turn start), rather than a snapshot at the Ultimate.
 * - "Makes all teammates immediately take action" advances ally characters only, not memosprites or summons. The data leans the other
 *   way: the Ultimate adds `MAvatar_Robin_00_Skill03_BonusAction` on plain `AllTeammate`, and designers write `AllTeammate.RemoveServant`
 *   when they mean characters only (Bailu's revive, a Hyacine Ultimate effect; framework review N1F-R1). Check: Robin's Ultimate with
 *   Mem (or another memosprite) out; read its place on the Action Order. No fielded team has Robin with a memosprite.
 * - "Exits the Concerto state and immediately takes action": a regular turn of hers right after the countdown's turn (gauge 0), so
 *   her Skill's duration counts down at its start. The Ultimate window that opens around the countdown's turn comes after Concerto
 *   has ended.
 * - The Talent's energy counts her own attacks too ("allies"), is once per attacking action, and is scaled by ERR.
 * - The Additional DMG and the Talent's energy are once per action; a Joint ATK is one attack.
 * - The Additional DMG's target (above).
 * - The Technique's 5 energy is scaled by ERR.
 *
 * NOT MODELLED:
 * - Crowd Control immunity in Concerto and E4's dispel: allies are never crowd-controlled here.
 * - The Skill's DMG buff when she is downed: it is a modifier on her, so it leaves with her (the game's behaviour is not known).
 * - The Technique's out-of-combat dimension (only its energy is modelled).
 */

const MAX_ENERGY = 160
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const SEQUENTIAL_PASSAGE_ENERGY = 5
const ULT_ENERGY = 5
const TALENT_ENERGY = 2
const E2_TALENT_ENERGY = 1
const TECHNIQUE_ENERGY = 5

const SKILL_TURNS = 3
const START_ADVANCE = 0.25
const COUNTDOWN_SPD = 90
const E2_SPD = 0.16
const E6_TRIGGERS = 8

const TOUGHNESS_BASIC = 30
/** Basic ATK: 3 in-game hits (Avatar_Robin_00_Ability.json Skill01_Phase02 HitSplitRatio 0.33, 0.33, 0.34) (`HitPart.hitSplit`, the opt-in Monte Carlo crit draw only; NouSR DESIGN.md "One crit per in-game hit"). */
const BASIC_SPLIT: readonly number[] = [0.33, 0.33, 0.34]

/** Fribbels' ability kind and hit for the Concerto Additional DMG. */
export const CONCERTO_ABILITY = 'UNIQUE'

export const SKILL_MODIFIER = 'robin.skill_dmg'
export const E2_SPD_MODIFIER = 'robin.e2_spd'

/** The Concerto countdown's unit id for a member key. */
export const concertoCountdownId = (me: string): UnitId => `${me}.concerto_countdown`

/** Ability numbers by eidolon, from the in-game Lv6 / Lv7 (Basic ATK) and Lv10 / Lv12 (Skill, Ultimate, Talent) lines. */
export function robinScalings(eidolon: number) {
  const e3 = eidolon >= 3 // Skill +2, Ultimate +2
  const e5 = eidolon >= 5 // Basic ATK +1, Talent +2
  return {
    basic: e5 ? 1.1 : 1.0,
    skillDmg: e3 ? 0.55 : 0.5,
    concertoAtkShare: e3 ? 0.2432 : 0.228,
    concertoAtkFlat: e3 ? 230 : 200,
    concertoAdditional: e3 ? 1.296 : 1.2,
    talentCd: e5 ? 0.23 : 0.2,
    talentEnergy: TALENT_ENERGY + (eidolon >= 2 ? E2_TALENT_ENERGY : 0),
  }
}

export const Robin: Kit = {
  characterId: '1309',
  path: 'Harmony',
  element: 'Physical',
  maxEnergy: MAX_ENERGY,
  // Fribbels has no buffed version of her: only the original kit (K13).
  abilityVersions: [0],
  // Ability levels and major traces (K15, K15a): every ability, and Coloratura Cadenza (B1), Impromptu Flourish (B2), Sequential
  // Passage (B3).
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = robinScalings(e)
    // Below the maximum level the multiples scale by the table's ratio (1 at the maximum: nothing changes).
    const s = {
      ...base,
      basic: base.basic * lv.ratio('basic', '130901', 0),
      concertoAdditional: base.concertoAdditional * lv.ratio('ult', '130903', 3),
    }
    // The buffs Fribbels applies at the maximum level: the differences to inject (K15a; 0 at the maximum).
    const skillDmgDelta = lv.delta('skill', '130902', 0)
    const talentCdDelta = lv.delta('talent', '130904', 0)
    const concertoShareDelta = lv.delta('ult', '130903', 0)
    const concertoFlatDelta = lv.delta('ult', '130903', 2)
    const coloratura = lv.major(1)
    const impromptu = lv.major(2)
    const sequentialPassage = lv.major(3)
    const countdown = concertoCountdownId(me)

    let concerto = false
    /** E6: Additional DMG hits with the raised CRIT DMG left in this Concerto. */
    let e6Left = 0
    /** Her ATK without the Concerto ATK, as last read (the teammates' `teammateATKValue`). */
    let atk = 0
    /** True while her ATK is being read: her own price leaves Concerto out. */
    let reading = false

    const alive = () => !party.get(me).downed

    const readAtk = () => {
      if (!alive()) return
      reading = true
      try {
        atk = battle.combatStats(me).ATK
      } finally {
        reading = false
      }
    }

    // ---------------------------------------------------------------- Concerto

    const setE2Spd = (on: boolean) => {
      if (e < 2) return
      for (const member of battle.members) {
        if (on && !party.get(member.key).downed) {
          modifiers.apply({ id: E2_SPD_MODIFIER, target: member.key, source: me, spdPct: E2_SPD })
        } else {
          modifiers.remove(member.key, E2_SPD_MODIFIER)
        }
      }
    }

    const endConcerto = () => {
      if (!concerto) return
      concerto = false
      e6Left = 0
      setE2Spd(false)
      // "Exits the Concerto state and immediately takes action": back in the order with an empty gauge.
      if (alive() && timeline.has(me)) timeline.resume(me, { gauge: 0 })
    }

    // The countdown's turn begins: Concerto ends before anything else in that turn (its Ultimate window included).
    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === countdown) endConcerto()
      else if (concerto) readAtk()
    })

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit !== me) return
      concerto = false
      e6Left = 0
      setE2Spd(false)
      battle.removeSummon(countdown)
    })

    // ---------------------------------------------------------------- reactions to allies' attacks

    /** Serials of actions in progress during which an attack with a non-Additional part resolved. */
    const attacked = new Set<number>()
    timeline.bus.on('attackResolved', (attack) => {
      const serial = battle.actionSerialInProgress
      if (serial === undefined || attack.parts.every((p) => p.additional === true)) return
      attacked.add(serial)
    })

    const concertoAdditional = (action: EngineEvents['actionUsed']) => {
      const hit = action.enemiesHit
      const target = hit.includes(battle.primary)
        ? battle.primary
        : battle.highestHpAmong(hit, { attacker: me, ability: CONCERTO_ABILITY, hit: 0 })
      battle.attack({
        attacker: me,
        ability: CONCERTO_ABILITY,
        parts: [{ shape: 'single', target, scaling: s.concertoAdditional, hit: 0, additional: true }],
      })
      if (e6Left > 0) e6Left -= 1
    }

    timeline.bus.on('actionUsed', (action) => {
      const wasAttack = attacked.delete(action.serial)
      if (!alive()) return
      if (concerto) readAtk()
      if (!wasAttack || battle.ownerOf(action.actor) === undefined || !(action.expectedEnemiesHit > 0)) return
      party.gainEnergy(me, s.talentEnergy)
      if (concerto) concertoAdditional(action)
    })

    /** Below the maximum level (K15a): the differences for the buffs that are on in this price (Fribbels applied the maximum). */
    const levelBuffs = (concertoOn: boolean, skillOn: boolean, talentOn: boolean): InjectedBuff[] => [
      ...(skillOn ? levelBuff('DMG_PERCENT', skillDmgDelta, 'team', 'Robin Skill DMG') : []),
      ...(talentOn ? levelBuff('CRIT_DMG', talentCdDelta, 'team', 'Robin Talent CRIT DMG') : []),
      ...(concertoOn ? levelBuff('ATK', concertoShareDelta * atk + concertoFlatDelta, 'team', 'Robin Concerto ATK') : []),
      ...(concertoOn ? levelBuff('UNCONVERTIBLE_ATK', concertoShareDelta * atk + concertoFlatDelta, 'team', 'Robin Concerto ATK') : []),
    ]

    // ---------------------------------------------------------------- the kit

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC, hitSplit: BASIC_SPLIT }],
              })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY + (sequentialPassage ? SEQUENTIAL_PASSAGE_ENERGY : 0))
              modifiers.apply({ id: SKILL_MODIFIER, target: me, source: me, duration: { turns: SKILL_TURNS, tick: 'turnStart' } })
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => !concerto && party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              readAtk()
              concerto = true
              e6Left = e >= 6 ? E6_TRIGGERS : 0
              for (const member of battle.members) {
                if (member.key === me || party.get(member.key).downed || !timeline.has(member.key)) continue
                timeline.advance(member.key, 1)
              }
              setE2Spd(true)
              // She leaves the order; the countdown takes her place.
              if (timeline.has(me)) timeline.suspend(me)
              battle.removeSummon(countdown)
              battle.addSummon({ id: countdown, owner: me, baseSpd: COUNTDOWN_SPD, takeTurn: () => battle.removeSummon(countdown) })
              party.gainEnergy(me, ULT_ENERGY)
            }),
        },
      },

      quantities: {
        concerto: () => concerto,
        /** Turns of hers left on the Skill's DMG buff (0 when it is not up). */
        skill_turns: () => modifiers.get(me, SKILL_MODIFIER)?.turnsLeft ?? 0,
        /** Action value until the Concerto countdown's turn (0 outside Concerto). */
        concerto_av: () => (concerto && timeline.has(countdown) ? timeline.av(countdown) : 0),
        /** Her ATK without the Concerto ATK, as last read. */
        concerto_atk: () => atk,
      },

      attackerState: () => ({
        characterConditionals: {
          concertoActive: concerto && !reading,
          skillDmgBuff: modifiers.has(me, SKILL_MODIFIER),
          talentCdBuff: true,
          e1UltResPen: e >= 1 && concerto,
          e2UltSpdBuff: e >= 2 && concerto,
          e4TeamResBuff: e >= 4 && concerto,
          e6UltCDBoost: e >= 6 && concerto && e6Left > 0,
        },
        injectedBuffs: levelBuffs(concerto && !reading, modifiers.has(me, SKILL_MODIFIER), true),
      }),

      teammateState: (): TeammateState => ({
        characterConditionals: {
          concertoActive: concerto,
          teammateATKValue: concerto ? atk : 0,
          skillDmgBuff: modifiers.has(me, SKILL_MODIFIER),
          talentCdBuff: alive(),
          traceFuaCdBoost: impromptu && concerto,
          e1UltResPen: e >= 1 && concerto,
          e2UltSpdBuff: e >= 2 && concerto,
          e4TeamResBuff: e >= 4 && concerto,
        },
        injectedBuffs: levelBuffs(concerto, modifiers.has(me, SKILL_MODIFIER), alive()),
      }),

      onBattleStart: ({ techniques }) => {
        // Coloratura Cadenza.
        if (coloratura) timeline.advance(me, START_ADVANCE)
        if (techniques) party.gainEnergy(me, TECHNIQUE_ENERGY)
        // "regenerates 5 Energy at the start of each wave": a stage's later waves too.
        if (techniques) {
          timeline.bus.on('waveStarted', () => {
            if (!party.get(me).downed) party.gainEnergy(me, TECHNIQUE_ENERGY)
          })
        }
      },
    }
  },
}
