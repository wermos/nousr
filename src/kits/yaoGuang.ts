import { certain } from '../battle/battle'
import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { HitResult, InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Yao Guang (game id 1502), an Elation support on the Elation core (src/battle/elation.ts, docs/elation.md). From the 4.7.0 in-game
 * text (`node tools/gamedata/kit-text.mjs 1502 .gamedata-merged`, dump in framework/kit-text-1502.txt) and Fribbels' `Yaoguang.ts`
 * (vendor/hsr-optimizer/src/lib/conditionals/character/1500/Yaoguang.ts). Elation, Physical, 180 energy.
 *
 * Abilities
 * - Basic ATK (Whistlebolt Sings Joy): +30 energy, +1 Skill Point, Physical DMG 90% ATK to the target and 30% to the adjacent (99% / 33%
 *   at E3), toughness 30 / 15. BASIC hit 0 (Fribbels prices the target only; the adjacent share is priced per 100% of the same hit, as
 *   Sparxie's Bloom). Then 3 Punchline (below).
 * - Skill (Decalight Unveils All): -1 Skill Point, +30 energy. Deploys a Zone for 3 turns, "decreases by 1 at the start of this unit's
 *   every turn" (a modifier on her ticking at her turn starts). While it lasts all allies' Elation +20% of Yao Guang's Elation (22% at
 *   E3): Fribbels' `skillZoneActive` (her own: a dynamic Elation -> Elation conversion) and, for a teammate, `skillZoneActive` with
 *   `teammateElationValue` = her Elation (see "Her Elation" below). "After Yao Guang uses Basic ATK or Skill, gains 3 Punchline": after
 *   each Basic ATK and Skill, Zone or not.
 * - Ultimate (Hexagram of Feathered Fortune): costs 180, +5 energy. Gains 5 Punchline; all allies' All-Type RES PEN +20% (22% at E5) for
 *   3 turns (a modifier on every ally, counted at that ally's turn ends; Fribbels' `ultResPenBuff`); and Aha gains 1 extra turn with a
 *   fixed 20 Punchline taken into account (40 at E1) (`Elation.grantAhaExtraTurn`, source her key). Not an attack.
 * - Elation Skill (Let Thy Fortune Burst in Flames), in every Aha Instant: inflicts "Woe's Whisper" on all enemies for 3 turns (a
 *   debuff on each enemy, their turns; the enemy takes 16% more DMG: Fribbels' `woesWhisperVulnerability`, read per enemy), then 100%
 *   Physical Elation DMG to all enemies (toughness 60) and 5 instances of 20% to one random enemy each (toughness 15 each) (105% / 21%
 *   at E3, 110% / 22% at E5, Fribbels' levels). +5 energy. ELATION_SKILL hit 0, priced with `Elation.punchlineTakenIntoAccount()`.
 *   Woe's Whisper is applied before the damage, so the skill's own hits already take +16% (the text's order; Fribbels' default).
 * - Talent (Behold Wherever Light Unfolds), "Great Boon": while she holds Certified Banger, after an ally target (herself included, as
 *   Fribbels) uses an attack, 1 instance of 20% Elation DMG (22% at E5) of the attack's Type to 1 random hit target; 2 instances if the
 *   attack consumed Skill Points. If the attacker's Elation is below hers, hers is used. Not an attack.
 *   Priced as Fribbels prices it: a hit Fribbels itself appends to the ATTACKER's ability (her `actionModifiers`, with her
 *   `teammateCertifiedBangerStacks` as the Punchline count and her Elation as `minElationOverride`), so the damage is on the attacker's
 *   stats (CRIT, DEF ignore, RES PEN, Merrymake). The kit finds that hit in the attacker's ability (see "Core API gap" below) and deals
 *   it as a bare `battle.attack` by the attacker after the action has resolved (`actionUsed`), never as an action, its parts marked
 *   `additional` so "an ally attacked" listeners skip it. The kit passes `consumesSkillPoints: false` and states the instance count in
 *   the part's multiple itself (Fribbels' double proc doubles the multiple; damage is linear in it).
 *   - "Uses an attack": an action (`actionUsed`, any kind, the Elation Skills of an Aha Instant included) during which a `Battle.attack`
 *     with a non-Additional part by the attacker (or its owner) resolved. The ability priced is that first attack's.
 *   - "Consumes Skill Points": Skill Points the attacker consumed (`skillPointsChanged` with `delta < 0` and `by` the attacker, offsets
 *     such as Sparxie's Thrill included) since its last action ended or its last turn ended. So Sparxie's Bloom after a livestream
 *     counts as consuming them, as Fribbels prices it (`skillPointsUsed` of her enhanced Basic ATK).
 *   - "1 random hit target": enemy e with chance hitChance[e] / expectedEnemiesHit (exact for an attack whose targets are certain).
 *   - The Great Boon's damage is booked to the attacker (it is priced as theirs). The kit keeps its own total: quantity
 *     `great_boon_damage`, so a damage share for her can add it back.
 *
 * Her Elation (for the Zone's share and the Great Boon's floor). Fribbels takes it as one teammate number, `teammateElationValue`. The
 * kit reads her own Elation from the kernel (`Battle.combatStats`, refreshed at her own and every action's events and when a modifier
 * on her changes; never from `teammateState`, which may not ask the kernel) and removes her own Zone's share from it: Fribbels'
 * conversion adds 20% of her convertible Elation, so with the Zone up her Elation before it is the reported value / 1.2. This is the
 * value Fribbels' own self conversion uses. IN-GAME CHECK below.
 *
 * Traces (major 1 to 3 in tree order)
 * - Amaze-In Grace: SPD >= 120: Elation +30% and +1% per SPD above 120, up to 200 above. Fribbels' `traceSpdElation`, from its own SPD
 *   (build, light cone and the buffs Fribbels knows; not the timeline's SPD).
 * - Poised and Sated: CRIT DMG +60% (Fribbels, always: injected back out when the trace is locked); +1 Skill Point after each Elation
 *   Skill.
 * - Felicity Ensemble: every Certified Banger state she gains lasts 1 turn longer (`Elation.addCertifiedBangerDuration`, from `create`,
 *   so the battle-start state has it too).
 *
 * Technique (Untethered Glimmer Sails Far): with her technique on, at battle start the Skill is triggered once without Skill Points:
 * the Zone, the Skill's 30 energy and its 3 Punchline (not logged as an action).
 *
 * Eidolons (Fribbels' keys in brackets)
 * - E1: the Ultimate's extra Aha turn takes 40 Punchline into account; all allies' Elation DMG ignores 20% DEF [`e1DefPen`].
 * - E2: while the Zone lasts, all allies SPD +12% (timeline modifiers on every ally clocked on her turn starts, as the Zone) and Elation
 *   +16% [`e2ZoneSpdBuff`, which also gives the kernel's SPD +12%].
 * - E3 / E5: ability levels (numbers above).
 * - E4: in the Aha extra turn her Ultimate grants, every ally's Elation Skill DMG x1.5 [`yaoguangAhaInstant`, true only while
 *   `Elation.instant.source` is her key; it also makes Fribbels take 20 / 40 as the Punchline of every Elation kit's Elation Skill].
 * - E6: all allies' Elation DMG Merrymake +25%; her Elation Skill's multiplier +100% [`e6Merrymaking`; the parts state the doubled
 *   multiples, as Fribbels' hit reports them].
 *
 * Where game text and Fribbels differ, and which the kit follows:
 * - Fribbels prices the Basic ATK's target only; the kit adds the adjacent 30% (text).
 * - Fribbels' Great Boon rides on every action with a direct hit and its count is decided by the attack's first hit; the kit triggers it
 *   per action and decides the count from the Skill Points consumed (text), pricing each instance with Fribbels' hit.
 * - Fribbels' Innate Trace (Faces of Elation: Great Boon +20% with Aeon Aha, 1511) is off without Aeon Aha in the team: NOT MODELLED.
 *
 * Finding the Great Boon hit: its position in the attacker's ability depends on the attacker's own hits and on other teammates that
 * append hits (e.g. Fribbels' Pearl proc), so `greatBoonHitIndex` reads the list with `Battle.kernelHits(attacker, ability, enemy)`
 * with and without her `certifiedBanger` switch and takes the first position where they differ.
 *
 * IN-GAME CHECK notes:
 * - The Zone's share and the Great Boon's floor use her Elation before the Zone's own share (Fribbels' convertible Elation); the floor may
 *   in fact use her full in-combat Elation (with the share, 1.2 times as much).
 * - The Great Boon triggers on her own attacks, on the Elation Skills of an Aha Instant, and once per action (not per attack call).
 * - "Consumes Skill Points": Sparxie's Bloom counts (the Skill Points of her livestream), as Fribbels.
 * - The random hit target is uniform over the enemies the attack hit.
 * - E4 (not on the account): a Great Boon after an Elation Skill in her Ultimate's Aha turn is priced in that skill's ability, so
 *   Fribbels' x1.5 on Elation Skill DMG reaches it too; whether the game counts the Great Boon as Elation Skill DMG is unchecked.
 * - The Ultimate's RES PEN is applied when the Ultimate is used (before Aha's extra turn), on every ally, for 3 of that ally's turns.
 * - Woe's Whisper's 3 turns are the enemy's turns; its 16% is DMG taken from every source.
 * - The technique's Skill gives the Skill's 3 Punchline and 30 energy.
 * - "After Yao Guang uses Basic ATK or Skill, gains 3 Punchline" holds with no Zone up (it is written in the Skill, not as a Zone effect).
 *
 * NOT MODELLED:
 * - Aeon Aha's ascension (no kit).
 * - "Fortune Pouch" (out of combat). The technique's Skill as an action (nothing in the roster counts it).
 *
 * Levels (K15, K15a; local fork 2026-12-12, kit-levels-acc3; data/levels/1502.json): every ability and the three major traces follow the
 * member's levels (`levelsModelled`). Below an ability's maximum each multiple is the eidolon's times the table's ratio: Basic ATK 150201
 * parameters 0 (target) and 1 (adjacent); the Great Boon 150204 parameter 0; the Elation Skill 150220 parameters 1 (all enemies) and 5
 * (each of the 5 instances). For the buffs Fribbels applies at the maximum the difference is injected: the Zone's share of her Elation
 * (150202 parameter 1) as ELATION and UNCONVERTIBLE_ELATION, as Fribbels gives it, times her Elation before the share (on her own price
 * too, where Fribbels' Elation-to-Elation conversion added the maximum share; her Elation is then read from the kernel without the
 * difference), and the Ultimate's All-Type RES PEN (150203 parameter 1) on every ally holding it. Woe's Whisper's 16% (150220
 * parameter 2), the turns, the Punchline and the fixed 20 are the same at every level. At level 1 every multiple is half of level 10
 * (Basic ATK of level 6), the Zone's share 10% (20%) and the RES PEN 10% (20%). Minor traces: the kernel drops a locked one's stat.
 * Her Elation before the share is the kernel's reported Elation / (1 + the maximum share) (as before, exact while she holds no
 * unconvertible Elation from elsewhere).
 */

const MAX_ENERGY = 180
const BASIC_ENERGY = 30
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const ELATION_SKILL_ENERGY = 5
const ACTION_PUNCHLINE = 3
const ULT_PUNCHLINE = 5
const FIXED_PUNCHLINE = 20
const E1_FIXED_PUNCHLINE = 40
const ZONE_TURNS = 3
const ULT_TURNS = 3
const WOE_TURNS = 3
const ELATION_SKILL_INSTANCES = 5
const ELATION_SKILL_SP = 1
const TRACE_CRIT_DMG = 0.6
const FELICITY_TURNS = 1
const E2_SPD = 0.12

const TOUGHNESS_BASIC = 30
/**
 * Basic ATK: 4 in-game hits of 0.25 on the target and on each adjacent enemy (Avatar_YaoGuang_00_Ability.json Skill01_Phase02:
 * GlobalTemplate `1502_Skill01_Attack` three times, then `1502_Skill01_Attack_End`) (`HitPart.hitSplit`, the opt-in Monte Carlo crit draw only; NouSR DESIGN.md "One crit per in-game hit").
 */
const BASIC_SPLIT: readonly number[] = [0.25, 0.25, 0.25, 0.25]
const TOUGHNESS_BASIC_ADJACENT = 15
const TOUGHNESS_ELATION_AOE = 60
const TOUGHNESS_ELATION_INSTANCE = 15

export const ZONE_MODIFIER = 'yaoguang.zone'
export const ULT_RES_PEN_MODIFIER = 'yaoguang.ult_res_pen'
export const WOES_WHISPER = 'yaoguang.woes_whisper'
export const E2_SPD_MODIFIER = 'yaoguang.e2_spd'

/** Ability numbers by eidolon (in-game Lv6/Lv7, Lv10/Lv12; Fribbels' Lv11 for the Elation Skill at E3 or E5 alone). */
export function yaoGuangScalings(eidolon: number) {
  const e3 = eidolon >= 3 // Skill +2, Basic ATK +1, Elation Skill +1
  const e5 = eidolon >= 5 // Ultimate +2, Talent +2, Elation Skill +1
  const elationLevels = (e3 ? 1 : 0) + (e5 ? 1 : 0)
  const e6 = eidolon >= 6 ? 2 : 1
  return {
    basic: e3 ? 0.99 : 0.9,
    basicAdjacent: e3 ? 0.33 : 0.3,
    zoneShare: e3 ? 0.22 : 0.2,
    ultResPen: e5 ? 0.22 : 0.2,
    greatBoon: e5 ? 0.22 : 0.2,
    elationAoe: [1.0, 1.05, 1.1][elationLevels]! * e6,
    elationInstance: [0.2, 0.21, 0.22][elationLevels]! * e6,
  }
}

/** The fixed Punchline of the Aha extra turn her Ultimate grants. */
export const fixedPunchlineOf = (eidolon: number): number => (eidolon >= 1 ? E1_FIXED_PUNCHLINE : FIXED_PUNCHLINE)

export const YaoGuang: Kit = {
  characterId: '1502',
  path: 'Elation',
  element: 'Physical',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  // Ability levels and major traces (K15, K15a): every ability, and Amaze-In Grace (B1), Poised and Sated (B2), Felicity Ensemble (B3).
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent', 'elation'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, elation } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = yaoGuangScalings(e)
    // Below the maximum level the multiples scale by the table's ratio (1 at the maximum: nothing changes).
    const s = {
      ...base,
      basic: base.basic * lv.ratio('basic', '150201', 0),
      basicAdjacent: base.basicAdjacent * lv.ratio('basic', '150201', 1),
      greatBoon: base.greatBoon * lv.ratio('talent', '150204', 0),
      elationAoe: base.elationAoe * lv.ratio('elation', '150220', 1),
      elationInstance: base.elationInstance * lv.ratio('elation', '150220', 5),
    }
    // The buffs Fribbels applies at the maximum level: the differences to inject (K15a; 0 at the maximum).
    /** The Zone's share of her Elation at her level minus Fribbels' (`skillElationBuff`). */
    const zoneShareDelta = lv.delta('skill', '150202', 1)
    /** The Ultimate's All-Type RES PEN at her level minus Fribbels' (`ultResPenValue`). */
    const ultResPenDelta = lv.delta('ult', '150203', 1)
    const amazeIn = lv.major(1)
    const poised = lv.major(2)
    const felicity = lv.major(3)

    if (felicity) elation.addCertifiedBangerDuration(me, FELICITY_TURNS)

    const alive = () => !party.get(me).downed
    const zoneUp = () => alive() && modifiers.has(me, ZONE_MODIFIER)
    const holdsCb = () => alive() && elation.holdsCertifiedBanger(me)
    const myInstant = () => elation.instant?.source === me
    const woe = (enemy: UnitId) => certain(battle.presence(enemy, WOES_WHISPER))

    /** While true, her conditionals leave Fribbels' Great Boon hit out (to find where it stands in an attacker's hits). */
    let withoutGreatBoon = false
    let greatBoonDamage = 0

    // ---------------------------------------------------------------- her Elation, for the teammates' price
    /** Her Elation before her own Zone's share, as last read from the kernel. */
    let elationBase = 0
    /** While true, her price leaves the Zone's level difference out (so the kernel's Elation is Fribbels' own, at the maximum share). */
    let withoutZoneDelta = false
    const refreshElation = () => {
      withoutZoneDelta = true
      let reported: number
      try {
        reported = battle.combatStats(me).elation ?? 0
      } finally {
        withoutZoneDelta = false
      }
      // Fribbels' own conversion adds the maximum share (`s.zoneShare` is the eidolon's maximum): read without the level difference.
      elationBase = zoneUp() ? reported / (1 + s.zoneShare) : reported
    }
    /**
     * Below the Skill's maximum level (K15a): the Zone's share difference on her Elation before the share, as ELATION and its unconvertible
     * companion, as Fribbels gives the share (`target` 'self' on her own price, 'team' on a teammate's).
     */
    const zoneLevelBuffs = (target: 'self' | 'team'): InjectedBuff[] =>
      zoneUp() && !withoutZoneDelta
        ? [
            ...levelBuff('ELATION', zoneShareDelta * elationBase, target, 'Yao Guang Zone Elation'),
            ...levelBuff('UNCONVERTIBLE_ELATION', zoneShareDelta * elationBase, target, 'Yao Guang Zone Elation'),
          ]
        : []
    timeline.bus.on('battleStart', refreshElation)
    timeline.bus.on('turnStart', refreshElation)
    timeline.bus.on('ahaInstantStarted', refreshElation)
    timeline.bus.on('elationSkillStarted', refreshElation)
    const onModifier = ({ modifier }: { modifier: { target: UnitId } }) => {
      if (modifier.target === me) refreshElation()
    }
    timeline.bus.on('modifierApplied', onModifier)
    timeline.bus.on('modifierRemoved', onModifier)

    // ---------------------------------------------------------------- the Zone
    const deployZone = () => {
      const zone = { turns: ZONE_TURNS, tick: 'turnStart' as const, clock: me }
      modifiers.apply({ id: ZONE_MODIFIER, target: me, source: me, duration: zone })
      if (e >= 2) {
        for (const m of battle.members) {
          if (timeline.has(m.key) && !party.get(m.key).downed) {
            modifiers.apply({ id: E2_SPD_MODIFIER, target: m.key, source: me, spdPct: E2_SPD, duration: zone })
          }
        }
      }
    }

    // ---------------------------------------------------------------- Elation Skill
    elation.registerElationSkill(me, {
      name: 'let_thy_fortune_burst',
      use: () => {
        for (const enemy of battle.enemies.ids) {
          battle.applyDebuff({ id: WOES_WHISPER, target: enemy, source: me, duration: { turns: WOE_TURNS, tick: 'turnEnd' } })
        }
        party.gainEnergy(me, ELATION_SKILL_ENERGY)
        battle.attack({
          attacker: me,
          ability: 'ELATION_SKILL',
          parts: [
            { shape: 'aoe', scaling: s.elationAoe, hit: 0, toughness: TOUGHNESS_ELATION_AOE },
            { shape: 'bounce', scaling: s.elationInstance, hits: ELATION_SKILL_INSTANCES, hit: 0, toughness: TOUGHNESS_ELATION_INSTANCE },
          ],
        })
        if (poised) battle.gainSkillPoints(ELATION_SKILL_SP, me)
      },
    })

    // ---------------------------------------------------------------- Great Boon
    /** Per action in progress (serial): the first attack's attacker and ability. */
    const firstAttack = new Map<number, { attacker: string, ability: string }>()
    /** Per member: Skill Points consumed since its last action or turn ended. */
    const consumed = new Map<string, number>()
    const warned = new Set<string>()

    timeline.bus.on('attackResolved', ({ attacker, ability, parts }) => {
      const serial = battle.actionSerialInProgress
      if (serial === undefined || firstAttack.has(serial)) return
      if (parts.every((p) => p.additional === true)) return
      firstAttack.set(serial, { attacker, ability })
    })
    timeline.bus.on('skillPointsChanged', ({ by, delta }) => {
      if (by === undefined || !(delta < 0)) return
      consumed.set(by, (consumed.get(by) ?? 0) - delta)
    })
    timeline.bus.on('turnEnd', ({ unit }) => {
      consumed.delete(unit)
    })

    /**
     * Where Fribbels' Great Boon hit stands in `attacker`'s `ability` hits against `enemy`: the hits are read with and without it
     * (her `certifiedBanger` switch), and it is the first position where they differ. Undefined when Fribbels appended none.
     */
    const greatBoonHitIndex = (attacker: string, ability: string, enemy: UnitId): number | undefined => {
      const hits = (): HitResult[] | undefined => {
        try {
          return battle.kernelHits(attacker, ability, enemy)
        } catch {
          return undefined
        }
      }
      const withIt = hits()
      withoutGreatBoon = true
      let without: HitResult[] | undefined
      try {
        without = hits()
      } finally {
        withoutGreatBoon = false
      }
      if (withIt === undefined || without === undefined || withIt.length !== without.length + 1) return undefined
      for (let i = 0; i < without.length; i++) {
        if (withIt[i]!.damage !== without[i]!.damage || withIt[i]!.scaling !== without[i]!.scaling) return i
      }
      return without.length
    }

    timeline.bus.on('actionUsed', (action) => {
      const first = firstAttack.get(action.serial)
      firstAttack.delete(action.serial)
      const attacker = action.owner ?? action.actor
      const spent = consumed.get(action.actor) ?? 0
      consumed.delete(action.actor)
      if (action.owner !== undefined) consumed.delete(action.owner)
      refreshElation()
      if (first === undefined || first.attacker !== attacker || !battle.isCharacter(attacker)) return
      if (!holdsCb() || !(action.expectedEnemiesHit > 0)) return
      const targets = action.enemiesHit.filter((enemy) => (action.hitChance[enemy] ?? 0) > 0)
      if (targets.length === 0) return
      const index = greatBoonHitIndex(attacker, first.ability, targets[0]!)
      if (index === undefined) {
        const key = `${attacker}:${first.ability}`
        if (!warned.has(key)) {
          warned.add(key)
          battle.warn({
            severity: 'warning',
            code: 'elation-not-modelled',
            member: me,
            message: `Yao Guang's Great Boon after ${attacker}'s ${first.ability} was not priced: the kernel appended no Great Boon hit to that ability.`,
          })
        }
        return
      }
      const instances = spent > 0 ? 2 : 1
      const parts: HitPart[] = targets.map((target) => {
        const chance = action.hitChance[target]! / action.expectedEnemiesHit
        return {
          shape: 'single',
          target,
          scaling: s.greatBoon * instances * chance,
          hit: index,
          additional: true,
          random: { hits: instances, chance, group: 'yaoguang.great_boon' },
        }
      })
      greatBoonDamage += battle.attack({ attacker, ability: first.ability, parts })
    })

    // ---------------------------------------------------------------- pricing
    const traceCorrection = (): InjectedBuff[] =>
      poised ? [] : [{ stat: 'CRIT_DMG', value: -TRACE_CRIT_DMG, target: 'self', label: 'Yao Guang Poised and Sated locked' }]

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
                parts: [{
                  shape: 'blast',
                  scaling: s.basic,
                  adjacent: s.basicAdjacent,
                  hit: 0,
                  toughness: TOUGHNESS_BASIC,
                  adjacentToughness: TOUGHNESS_BASIC_ADJACENT,
                  hitSplit: BASIC_SPLIT,
                }],
              })
              elation.gainPunchline(ACTION_PUNCHLINE, me)
            }),
        },

        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1 - 1e-9,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1, me)
              party.gainEnergy(me, SKILL_ENERGY)
              deployZone()
              elation.gainPunchline(ACTION_PUNCHLINE, me)
            }),
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              elation.gainPunchline(ULT_PUNCHLINE, me)
              for (const m of battle.members) {
                if (!timeline.has(m.key) || party.get(m.key).downed) continue
                modifiers.apply({ id: ULT_RES_PEN_MODIFIER, target: m.key, source: me, duration: { turns: ULT_TURNS, tick: 'turnEnd' } })
              }
              elation.grantAhaExtraTurn({ fixedPunchline: fixedPunchlineOf(e), source: me })
            }),
        },
      },

      quantities: {
        zone_active: () => zoneUp(),
        zone_turns: () => (zoneUp() ? (modifiers.get(me, ZONE_MODIFIER)?.turnsLeft ?? 0) : 0),
        ult_res_pen: () => modifiers.has(me, ULT_RES_PEN_MODIFIER),
        great_boon_damage: () => greatBoonDamage,
        elation_base: () => elationBase,
      },

      attackerState: (enemy: UnitId) => {
        const buffs = [
          ...traceCorrection(),
          ...zoneLevelBuffs('self'),
          ...(modifiers.has(me, ULT_RES_PEN_MODIFIER) ? levelBuff('RES_PEN', ultResPenDelta, 'self', 'Yao Guang Ultimate RES PEN') : []),
        ]
        return {
          ...(buffs.length > 0 && { injectedBuffs: buffs }),
          characterConditionals: {
            punchlineStacks: elation.punchlineTakenIntoAccount(),
            certifiedBangerStacks: elation.certifiedBanger(me),
            certifiedBanger: holdsCb() && !withoutGreatBoon,
            skillZoneActive: zoneUp(),
            ultResPenBuff: modifiers.has(me, ULT_RES_PEN_MODIFIER),
            yaoguangAhaInstant: myInstant(),
            woesWhisperVulnerability: woe(enemy),
            traceSpdElation: amazeIn,
            e1DefPen: e >= 1,
            e2ZoneSpdBuff: e >= 2 && zoneUp(),
            e6Merrymaking: e >= 6,
          },
        }
      },

      teammateState: (attacker: Member, enemy: UnitId): TeammateState => {
        // A teammate's buffs reach the request only as 'team' (Battle).
        const buffs = [
          ...zoneLevelBuffs('team'),
          ...(modifiers.has(attacker.key, ULT_RES_PEN_MODIFIER) ? levelBuff('RES_PEN', ultResPenDelta, 'team', 'Yao Guang Ultimate RES PEN') : []),
        ]
        return {
          ...(buffs.length > 0 && { injectedBuffs: buffs }),
          characterConditionals: {
            certifiedBanger: holdsCb() && !withoutGreatBoon,
            consumesSkillPoints: false,
            yaoguangAhaInstant: myInstant(),
            teammateCertifiedBangerStacks: elation.certifiedBanger(me),
            skillZoneActive: zoneUp(),
            teammateElationValue: elationBase,
            ultResPenBuff: modifiers.has(attacker.key, ULT_RES_PEN_MODIFIER),
            woesWhisperVulnerability: woe(enemy),
            e1DefPen: e >= 1 && alive(),
            e2ZoneSpdBuff: e >= 2 && zoneUp(),
            e6Merrymaking: e >= 6 && alive(),
          },
        }
      },

      onBattleStart: ({ techniques }) => {
        if (techniques) {
          party.gainEnergy(me, SKILL_ENERGY)
          deployZone()
          elation.gainPunchline(ACTION_PUNCHLINE, me)
        }
        refreshElation()
      },
    }
  },
}

