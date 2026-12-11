import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Lynx (1110, ability version 0), Abundance, Quantum, 100 energy (local fork, 2026-12-11; framework job kit-lynx). Sources: the 4.7.0
 * in-game text (`node tools/gamedata/kit-text.mjs 1110 ../../tools/nousr/.gamedata-merged`, kept as docs/kit-text/1110.txt), her
 * ability config (`.gamedata-full/Config/ConfigAbility/Avatar/Avatar_Lynx_00_Ability.json`, decoded below), the level table
 * (data/levels/1110.json: `AvatarSkillConfig` params per level), `AvatarRankConfig` 111001-111006 and `AvatarSkillTreeConfig` 1110101-3,
 * and Fribbels' `Lynx.ts` (vendor/hsr-optimizer/src/lib/conditionals/character/1100/Lynx.ts), whose hits and switches the kit uses.
 *
 * Abilities (Lv10 / Lv12 of the text; the level table for any other level)
 * - Basic ATK (Ice Crampon Technique): +20 energy, +1 Skill Point, 50% of her Max HP Quantum to one enemy (55% at E3: Lv7), toughness 30.
 *   Fribbels' `BASIC` hit 0 (`hpScaling`); the kit asks for its multiple times the level ratio.
 * - Skill (Salted Camping Cans): -1 Skill Point, +30 energy, on one ally character (the policy rule's `target`, herself allowed). In the
 *   data's order (`Skill02_Phase02`):
 *   1. "Survival Response" (SR) on the target for 2 turns (`MAvatar_Lynx_00_HPAddedRatio01`, `HPAddedRatio02` from E6; LifeTime param 2,
 *      default LifeStepMoment: counted at the END of the holder's turns, the application turn not counted; Stacking ReplaceByCaster: a
 *      recast replaces it). Max HP + 7.5% (8% at E3) of Lynx's Max HP + 200 (222.5), and at E6 + 6% more: the data's value is
 *      `(MaxHP - HPConvert) x ratio` of Lynx read at the Skill's start (`SetDynamicValueByProperty MDF_Lynx_MaxHpValue / MaxHpConvert`),
 *      stacked as the target's `HPConvert`, plus the flat part as `HPDelta`. So the % part is a snapshot of her Max HP without her own
 *      converted HP, and it is itself converted HP (other conversions do not read it). A Destruction or Preservation target also gets
 *      `AggroAddedRatio` +500% (param 5; "greatly increase"), any other none (the FailedTaskList passes `MDF_AggroUp` 0). E6: the target's
 *      Effect RES +30% (`StatusResistanceBase`, rank param 1).
 *   2. E2 (`Rank02_Resist`), E4 (`Rank04_AddAttackRatio`: the target's ATK + 3% of the same `MaxHP - HPConvert`, 1 turn, `AttackDelta`).
 *   3. Heal: 12% (12.8%) of Lynx's Max HP + 320 (356), `HealByHealerMaxHP` at that moment (after SR, so her own SR counts when she is
 *      the target, and the target's raised Max HP leaves room).
 *   4. The Talent's continuous healing on the target (below).
 * - Ultimate (Snowfield First Aid): costs 100, +5 energy. Dispels 1 debuff from all allies (before the heal, `DispelStatus` LastAdded:
 *   an enemy Crowd Control an ally holds, `Battle.removeEnemyCrowdControl`, the Monte Carlo's Imprisonment), heals all allies 13.5% (14.4%
 *   at E5) of her Max HP + 360 (400.5), then gives all of them the Talent's continuous healing. No Survival Response. "All allies" is the
 *   data's `AllTeamMember`: characters and memosprites.
 * - Talent (Outdoor Survival Experience): continuous healing `MAvatar_Lynx_00_HOT_HealByMaxHp` for 2 turns (3 with Survival in the
 *   Extreme), `LifeStepMoment ModifierPhase1End`: at the start of each of the holder's turns (`OnPhase1`) it heals 3.6% (3.84% at E5) of
 *   Lynx's Max HP + 96 (106.8), and if the holder has Survival Response AT THAT MOMENT (`ByIsContainModifier`), 4.5% (4.8%) + 120 (133.5)
 *   more; then the turn is counted. So it heals at the holder's next 2 (3) turn starts. `UseSnapshotEntity`: Lynx's stats are taken
 *   when it is applied (a recast replaces it, ReplaceByCaster). Fribbels' `TALENT_HEAL` hit is the first part.
 * - Technique (Chocolate Energy Bar): with her technique on (K31), at the start of the battle (data: `OnEnterBattle`, wave 1 only) every
 *   ally gets the Talent's continuous healing for 2 turns (3 with Survival in the Extreme).
 * - Traces: Advance Surveying (B1, A2): after an ally holding Survival Response is attacked by an enemy (`OnAfterBeingAttacked`, once per
 *   attack), Lynx gains 2 energy (`ModifySPNew AddValue`). Exploration Techniques (B2, A4): her own Crowd Control RES +35% (`StackStatusResistance STAT_CTRL`,
 *   `Battle.addCrowdControlRes`: read by the Monte Carlo's Imprisonment roll).
 *   Survival in the Extreme (B3, A6): +1 turn of continuous healing (the Skill, the Ultimate and the Technique all add `PointB3`'s 1).
 * - E1: her Outgoing Healing +20% when healing an ally at 50% HP or less (`OnBeforeDealHeal` `ByCompareHPRatio LessEqual` on the healed
 *   one, `ModifyHealData Healer_HealRatio`), also on continuous healing (the snapshot carries the listener). Applied as
 *   (1 + OHB + 0.2) / (1 + OHB) on the kernel's heal, OHB being her Outgoing Healing Boost when the heal is priced.
 *   E2 (`Rank02_Resist`, `ImmuneDebuff`, removed `OnImmuneDebuff` and with Survival Response): the holder resists 1 debuff
 *   (`Battle.setDebuffBlock`, 1; set again by each Skill, cleared when Survival Response ends). Only the Monte Carlo's Imprisonment draw
 *   lands debuffs on allies; the block is spent by a landed roll (READING CC-2, IN-GAME CHECK CC-2). E3 / E5: levels. E4, E6: above.
 *
 * Pricing (K3). Her own hits through `attackerState`, a teammate's through `teammateState`, with Fribbels' switches given live:
 * - `skillBuff`: whether the priced unit holds her Survival Response now. For a teammate also `teammateHPValue`: the snapshot S of that
 *   application. Fribbels then gives the holder HP + pct x S + flat (+ 6% x S at E6), ATK + 3% x S at E4, Effect RES +30% at E6.
 * - Injected (K15a), each named: the Skill level below the maximum (the pct and flat differences, Fribbels using the eidolon's maximum);
 *   E4's buff when it has expired while Survival Response is still on (E4 lasts 1 turn, SR 2: -3% x S); and the HP that is converted
 *   (the % part) as `UNCONVERTIBLE_HP` for a teammate, which Fribbels' teammate path leaves convertible (the data stacks it as
 *   `HPConvert`: we follow the data). For herself Fribbels' own path (a conversion of her live HP, flat part unconvertible) is kept: her
 *   Basic ATK is the only damage it prices, and the snapshot and her live convertible HP differ only when her HP moved between.
 * - Heals: `Battle.healAmount` of Fribbels' `SKILL_HEAL`, `ULT_HEAL` and `TALENT_HEAL` hit 0 (her live Max HP and Outgoing Healing in
 *   them). Each is (ratio x HP + flat) x m; the kit divides by the maximum-level (ratio x HP + flat) Fribbels used, with HP her kernel
 *   HP, and multiplies by the member's level values. The Survival Response part of the continuous healing has no Fribbels hit: the same m
 *   as the Talent's hit, with its own ratio and flat.
 * - S (her Max HP minus HPConvert) is read from the kernel with her own Survival Response switched off, plus its flat part when she holds
 *   it (HPDelta is not converted). HPConvert from other sources on her is not subtracted (no module records one).
 * - Survival Response's Max HP is added to the party's Max HP of the holder (current HP unchanged: the party's rule) and taken off when it
 *   ends; its aggro is a party aggro modifier.
 *
 * Levels (K15, K15a): Basic ATK (multiple), Skill (SR's pct and flat, the heal), Ultimate (heal), Talent (both parts of the continuous
 * healing) follow the member's level table; Survival in the Extreme (B3), Advance Surveying (B1) and Exploration Techniques (B2, the
 * Monte Carlo's Imprisonment only) follow the member's traces. Minor traces: the kernel.
 *
 * IN-GAME CHECK notes (also in docs/in-game-checks.md, "Lynx"):
 * - LX-1 Advance Surveying's 2 energy is scaled by her Energy Regeneration Rate (as Fu Xuan's E4 reading: `ModifySPNew AddValue`).
 * - LX-2 Raising Max HP with Survival Response leaves current HP where it was (the party's rule; the data stacks HPConvert / HPDelta).
 * - LX-3 The Ultimate's heal and continuous healing reach memosprites (`AllTeamMember`); the Skill refuses a memosprite target.
 * - LX-4 Survival Response's 2 turns and E4's 1 turn count at the END of the holder's turns, the application turn not counted (default
 *   LifeStepMoment, as Fu Xuan's Matrix, review FX-1). On herself (cast in her own turn) SR covers her next 2 turns.
 * - LX-5 S excludes only her own Survival Response's converted part (HPConvert from other sources on her is not subtracted).
 *
 * NOT MODELLED:
 * - The Ultimate's dispel, E2's block and B2's Crowd Control RES act only in the Monte Carlo's Imprisonment draw (allies carry no
 *   debuffs in the expected-value run). E6's Effect RES +30% reaches it too (Fribbels' Effect RES of the holder).
 * - The Survival Response and E4 Max HP / ATK on a memosprite (the Skill refuses one as target).
 * - The aggro of a memosprite (no path).
 */

const MAX_ENERGY = 100
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
/** Advance Surveying (B1): energy per enemy attack on a Survival Response holder (`AvatarSkillTreeConfig` 1110101 param 0). */
const B1_ENERGY = 2
/** Exploration Techniques (B2, `AvatarSkillTreeConfig` 1110102 [0.35]): her Crowd Control RES. */
const B2_CC_RES = 0.35
const TOUGHNESS_BASIC = 30

/** Survival Response: 2 turns (skill param 2, every level). */
const SR_TURNS = 2
/** Its aggro for a Destruction or Preservation target: +500% (skill param 5, every level). */
const SR_AGGRO = 5
/** Continuous healing: 2 turns (talent param 0), +1 with Survival in the Extreme (B3: 1110103 param 0). Technique: 2 (111007 param 0). */
const HOT_TURNS = 2
const TECHNIQUE_HOT_TURNS = 2
const B3_EXTRA_TURNS = 1
/** E1: +20% Outgoing Healing on an ally at 50% HP or less (rank 111001 params). */
const E1_HP_SHARE = 0.5
const E1_HEAL = 0.2
/** E4: ATK + 3% of S for 1 turn (rank 111004). E6: SR + 6% of S, Effect RES +30% (rank 111006). */
const E4_ATK_SHARE = 0.03
const E4_TURNS = 1
const E6_HP_SHARE = 0.06

/** Fribbels' `teammateHPValue` slider maximum (Lynx.ts teammateContent): it clamps larger values. */
const TEAMMATE_HP_SLIDER_MAX = 10_000

export const SR_MODIFIER = 'lynx.survival_response'
export const E4_MODIFIER = 'lynx.e4_atk'
export const HOT_MODIFIER = 'lynx.continuous_healing'
/** E2's debuff block on the Survival Response holder (`Battle.setDebuffBlock`). */
export const E2_BLOCK = 'lynx.e2_resist'
const AGGRO_KEY = 'lynx.survival_response'

const BASIC_ID = '111001'
const SKILL_ID = '111002'
const ULT_ID = '111003'
const TALENT_ID = '111004'

/** Ability values at the level her eidolon gives (Lv10 / Lv12, Basic ATK Lv6 / Lv7), from the in-game text. */
export function lynxScalings(eidolon: number) {
  const skillBasicUp = eidolon >= 3 // Skill +2, Basic ATK +1
  const ultTalentUp = eidolon >= 5 // Ultimate +2, Talent +2
  return {
    basic: skillBasicUp ? 0.55 : 0.5,
    srPct: skillBasicUp ? 0.08 : 0.075,
    srFlat: skillBasicUp ? 222.5 : 200,
    skillHealPct: skillBasicUp ? 0.128 : 0.12,
    skillHealFlat: skillBasicUp ? 356 : 320,
    ultHealPct: ultTalentUp ? 0.144 : 0.135,
    ultHealFlat: ultTalentUp ? 400.5 : 360,
    hotPct: ultTalentUp ? 0.0384 : 0.036,
    hotFlat: ultTalentUp ? 106.8 : 96,
    hotSrPct: ultTalentUp ? 0.048 : 0.045,
    hotSrFlat: ultTalentUp ? 133.5 : 120,
  }
}

/** One Survival Response in force: the snapshot S and the Max HP it added to the holder. */
interface SrState {
  s: number
  maxHpAdded: number
}

/** One continuous healing in force: per tick, the Talent part and the Survival Response part, and her OHB then (E1). */
interface HotState {
  base: number
  sr: number
  ohb: number
}

export const Lynx: Kit = {
  characterId: '1110',
  path: 'Abundance',
  element: 'Quantum',
  maxEnergy: MAX_ENERGY,
  // Fribbels has no buffed version of her: only the original kit (K13).
  abilityVersions: [0],
  // B2 (her CC RES) acts only in the Monte Carlo's Imprisonment roll.
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = lynxScalings(e)
    /** The value at the member's level: the level table's row below the maximum, the text's number at it. */
    const level = (value: number, key: 'basic' | 'skill' | 'ult' | 'talent', id: string, param: number) =>
      lv.below(key) ? lv.value(key, id, param) : value
    const at = {
      basic: level(max.basic, 'basic', BASIC_ID, 0),
      srPct: level(max.srPct, 'skill', SKILL_ID, 0),
      srFlat: level(max.srFlat, 'skill', SKILL_ID, 1),
      skillHealPct: level(max.skillHealPct, 'skill', SKILL_ID, 3),
      skillHealFlat: level(max.skillHealFlat, 'skill', SKILL_ID, 4),
      ultHealPct: level(max.ultHealPct, 'ult', ULT_ID, 1),
      ultHealFlat: level(max.ultHealFlat, 'ult', ULT_ID, 2),
      hotPct: level(max.hotPct, 'talent', TALENT_ID, 1),
      hotFlat: level(max.hotFlat, 'talent', TALENT_ID, 2),
      hotSrPct: level(max.hotSrPct, 'talent', TALENT_ID, 3),
      hotSrFlat: level(max.hotSrFlat, 'talent', TALENT_ID, 4),
    }
    const b1 = lv.major(1)
    // Exploration Techniques (B2): her own Crowd Control RES +35% (`MAvatar_Lynx_Tree02_Resistance`: `StackStatusResistance
    // STAT_CTRL` 0.35).
    if (lv.major(2)) battle.addCrowdControlRes(me, 'lynx.b2', B2_CC_RES)
    const hotExtra = lv.major(3) ? B3_EXTRA_TURNS : 0
    const srShare = at.srPct + (e >= 6 ? E6_HP_SHARE : 0)

    const sr = new Map<UnitId, SrState>()
    const hot = new Map<UnitId, HotState>()
    /** True while the kernel is asked for her HP with her own Survival Response off (`snapshotHp`). */
    let probing = false

    const holdsSr = (who: UnitId) => modifiers.has(who, SR_MODIFIER) && sr.has(who)
    const allies = (): UnitId[] => battle.members.flatMap((m) => [m.key, ...battle.memospritesOf(m.key)]).filter((id) => party.has(id))

    // ---------------------------------------------------------------- her Max HP and heals

    /** S: her Max HP minus her own Survival Response's converted part (its flat part stays). Call from an action or a listener. */
    const snapshotHp = (): number => {
      probing = true
      let hp: number
      try {
        hp = battle.combatStats(me).HP
      } finally {
        probing = false
      }
      const s = hp + (holdsSr(me) ? at.srFlat : 0)
      // Fribbels clamps a slider to its maximum before any hit reads it (comboInitializers.ts `generateComboConditionals`; framework
      // ledger 160), so a larger S would be priced at the cap without a trace (fail fast, ledger 112).
      if (!(s > 0 && s <= TEAMMATE_HP_SLIDER_MAX)) {
        throw new Error(`${me}: her Max HP for Survival Response is ${s}; Fribbels' teammateHPValue slider holds 0 to ${TEAMMATE_HP_SLIDER_MAX}`)
      }
      return s
    }

    /** The heal per (ratio x HP + flat) unit: the kernel's heal hit over the maximum-level base Fribbels priced it with. */
    const healUnit = (ability: string, pct: number, flat: number, hp: number): number => battle.healAmount(me, ability) / (pct * hp + flat)

    /** E1: x (1 + OHB + 20%) / (1 + OHB) on a heal of an ally at 50% HP or less, checked before the heal. */
    const e1Factor = (unit: UnitId, ohb: number): number => {
      if (e < 1) return 1
      const c = party.get(unit)
      return c.hp <= E1_HP_SHARE * c.maxHp + 1e-9 ? (1 + ohb + E1_HEAL) / (1 + ohb) : 1
    }

    const heal = (unit: UnitId, amount: number, ohb: number) => {
      if (!party.has(unit) || party.get(unit).downed) return
      party.heal(unit, amount * e1Factor(unit, ohb), me)
    }

    /** The Talent's continuous healing on `units` for `turns`, with her stats now (UseSnapshotEntity). Replaces one in force. */
    const giveHot = (units: UnitId[], turns: number) => {
      const stats = battle.combatStats(me)
      const unit = healUnit('TALENT_HEAL', max.hotPct, max.hotFlat, stats.HP)
      const state: HotState = {
        base: (at.hotPct * stats.HP + at.hotFlat) * unit,
        sr: (at.hotSrPct * stats.HP + at.hotSrFlat) * unit,
        ohb: stats.OHB,
      }
      for (const id of units) {
        if (!party.has(id) || party.get(id).downed) continue
        hot.set(id, state)
        modifiers.apply({ id: HOT_MODIFIER, target: id, source: me, duration: { turns: turns + hotExtra, tick: 'turnStart' } })
      }
    }

    // At the start of the holder's turn, before the turn is counted (listeners run before the countdown, `Timeline`).
    timeline.bus.on('turnStart', (turn) => {
      const state = hot.get(turn.unit)
      if (state === undefined || !modifiers.has(turn.unit, HOT_MODIFIER)) return
      heal(turn.unit, state.base + (holdsSr(turn.unit) ? state.sr : 0), state.ohb)
    })

    // ---------------------------------------------------------------- Survival Response

    const setSrHp = (who: UnitId, add: number) => {
      const previous = sr.get(who)?.maxHpAdded ?? 0
      if (!party.has(who)) return
      party.setStats(who, { maxHp: party.get(who).maxHp - previous + add })
    }

    const giveSr = (target: string) => {
      const s = snapshotHp()
      const add = srShare * s + at.srFlat
      setSrHp(target, add)
      sr.set(target, { s, maxHpAdded: add })
      const path = battle.member(target).kit.path
      party.setAggroModifier(target, AGGRO_KEY, path === 'Destruction' || path === 'Preservation' ? SR_AGGRO : undefined)
      modifiers.apply({ id: SR_MODIFIER, target, source: me, duration: { turns: SR_TURNS, tick: 'turnEnd' } })
      // E2 after Survival Response, before E4 (`Skill02_Phase02` order): the holder resists the next debuff.
      if (e >= 2) battle.setDebuffBlock(target, E2_BLOCK, 1)
      if (e >= 4) modifiers.apply({ id: E4_MODIFIER, target, source: me, duration: { turns: E4_TURNS, tick: 'turnEnd' } })
    }

    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === HOT_MODIFIER && modifier.source === me) hot.delete(modifier.target)
      if (modifier.id !== SR_MODIFIER || modifier.source !== me) return
      const who = modifier.target
      setSrHp(who, 0)
      sr.delete(who)
      // `HPAddedRatio01/02` OnDestroy removes `Rank02_Resist`.
      battle.setDebuffBlock(who, E2_BLOCK, undefined)
      if (party.has(who)) party.setAggroModifier(who, AGGRO_KEY, undefined)
    })

    // Advance Surveying (B1): an enemy attack on a holder, once per attack, at the chance it targeted the holder.
    if (b1) {
      timeline.bus.on('allyHit', ({ unit, hits, targeted }) => {
        if (!holdsSr(unit) || party.get(me).downed) return
        party.gainEnergy(me, B1_ENERGY * (targeted ?? Math.min(1, hits)))
      })
    }

    const checkTarget = (target: string | undefined): string => {
      if (target === undefined) throw new Error(`${me}'s Skill needs a target: an ally character (the policy rule's "target")`)
      if (!battle.isCharacter(target)) {
        throw new Error(`${me}'s Skill target "${target}" is not an ally character (NOT MODELLED: Survival Response on a memosprite)`)
      }
      if (party.get(target).downed) throw new Error(`${me}'s Skill target "${target}" is downed`)
      return target
    }

    // ---------------------------------------------------------------- the kernel

    /** Buffs on the holder `who` beyond what Fribbels' switch gives (see the header). */
    const srInjected = (who: UnitId, own: boolean): InjectedBuff[] => {
      const state = sr.get(who)
      if (state === undefined || !holdsSr(who)) return []
      const target = own ? 'self' : 'team'
      const hpDelta = (at.srPct - max.srPct) * state.s + (at.srFlat - max.srFlat)
      const out: InjectedBuff[] = [...levelBuff('HP', hpDelta, target, 'Lynx Survival Response Max HP')]
      if (own) out.push(...levelBuff('UNCONVERTIBLE_HP', hpDelta, target, 'Lynx Survival Response Max HP'))
      else out.push({ stat: 'UNCONVERTIBLE_HP', value: srShare * state.s, target, label: 'Lynx Survival Response Max HP (HPConvert)' })
      if (e >= 4 && !modifiers.has(who, E4_MODIFIER)) {
        out.push({ stat: 'ATK', value: -E4_ATK_SHARE * state.s, target, label: 'Lynx E4 ATK (expired, Survival Response still on)' })
      }
      return out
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
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: at.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            }),
        },

        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => {
            const ally = checkTarget(target)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.targetAlly(me, ally)
              battle.spendSkillPoints(1)
              giveSr(ally)
              const stats = battle.combatStats(me)
              const unit = healUnit('SKILL_HEAL', max.skillHealPct, max.skillHealFlat, stats.HP)
              heal(ally, (at.skillHealPct * stats.HP + at.skillHealFlat) * unit, stats.OHB)
              giveHot([ally], HOT_TURNS)
              party.gainEnergy(me, SKILL_ENERGY)
            })
          },
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              const stats = battle.combatStats(me)
              const unit = healUnit('ULT_HEAL', max.ultHealPct, max.ultHealFlat, stats.HP)
              const amount = (at.ultHealPct * stats.HP + at.ultHealFlat) * unit
              const targets = allies()
              // `Skill03_Phase02`: `DispelStatus` 1 (LastAdded) on every ally, then `HealHP`.
              for (const id of targets) if (!party.get(id).downed) battle.removeEnemyCrowdControl(id)
              for (const id of targets) heal(id, amount, stats.OHB)
              giveHot(targets, HOT_TURNS)
              party.gainEnergy(me, ULT_ENERGY)
            }),
        },
      },

      quantities: {
        /** How many allies hold her Survival Response now. */
        sr_holders: () => battle.members.filter((m) => holdsSr(m.key)).length,
        ...Object.fromEntries(battle.members.flatMap((m) => [
          [`sr_turns.${m.key}`, () => (holdsSr(m.key) ? modifiers.get(m.key, SR_MODIFIER)!.turnsLeft ?? 0 : 0)],
          [`hot_turns.${m.key}`, () => modifiers.get(m.key, HOT_MODIFIER)?.turnsLeft ?? 0],
          [`e4_turns.${m.key}`, () => modifiers.get(m.key, E4_MODIFIER)?.turnsLeft ?? 0],
        ])),
      },

      attackerState: () => {
        const own = holdsSr(me) && !probing
        const injected = own ? srInjected(me, true) : []
        return {
          characterConditionals: { skillBuff: own },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: (attacker: Member): TeammateState => {
        const who = attacker.key
        const on = holdsSr(who)
        const injected = on ? srInjected(who, false) : []
        return {
          characterConditionals: { skillBuff: on, teammateHPValue: on ? sr.get(who)!.s : 0 },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      onBattleStart: ({ techniques }) => {
        if (techniques) giveHot(allies(), TECHNIQUE_HOT_TURNS)
      },
    }
  },
}
