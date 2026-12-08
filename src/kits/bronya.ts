import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Bronya (game id 1101, ability version 0), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1101`, framework
 * kit-text-1101.txt), her decoded ability config (`Config/ConfigAbility/Avatar/Avatar_Bronya_00_Ability.json`, fetched with
 * `node tools/gamedata/fetch.mjs --extra ...`) and Fribbels' `Bronya.ts` (vendor/hsr-optimizer/src/lib/conditionals/character/1100/
 * Bronya.ts), whose numbers and switches the kit reuses. Harmony, Wind, 120 energy. All traces unlocked and every ability at the level
 * her eidolon gives (the max traces rule; Fribbels' `ULT_TALENT_3_SKILL_BASIC_5`, the text's E3 / E5): there is no level table for her
 * (data/levels), so a member below the maximum runs at the maximum and the run warns (`levels-not-modelled`).
 *
 * Abilities
 * - Basic ATK (Windrider Bullet): +20 energy, +1 Skill Point, 100% ATK Wind to one enemy (E5: 110%), toughness 30. Fribbels' `BASIC`
 *   hit 0; the Command trace (CRIT Rate 100% on it) is Fribbels' own. Talent (Leading the Way): after it, her next action is advanced
 *   30% (E3: 33%; config `ReduceNextActionDelay` after the hit): an advance during her own action, so it shortens her next turn.
 * - Skill (Combat Redeployment): +30 energy, -1 Skill Point, no damage, aimed at one ally character (the policy rule's `target`;
 *   herself allowed). The target's DMG +66% (E5: 72.6%) for 1 turn (`SKILL_MODIFIER` on it, counted at the end of its own turns; given in
 *   her turn, so it covers the target's next turn), and a target other than herself takes action at once (config `SetActionDelay 0`:
 *   advanced 100%). Fribbels: `skillBuff` (BOOST on the single target). "Dispels a debuff": NOT MODELLED (allies carry no debuffs here
 *   but a stage enemy's DoT, which the kit leaves).
 * - Ultimate (The Belobog March): costs 120, +5 energy. All allies' ATK +55% (E3: 59.4%) and CRIT DMG + 16% (E3: 16.8%) of her CRIT DMG
 *   + 20% (E3: 21.6%) for 2 turns (`ULT_MODIFIER` on every character, counted at the end of each holder's own turns). The config adds it
 *   with `LifeStepImmediately`, so a holder whose turn is in progress (an Ultimate cast after that ally's action, before its turn ends)
 *   counts that turn. Her CRIT DMG is read when the Ultimate is used (`Bronya_00_Skill03_Phase02`: `SetDynamicValueByProperty
 *   MDF_CriticalDamageBase ReadTarget Caster Value CriticalDamageBase` at the cast: a snapshot): the member's basic CRIT DMG
 *   (`MemberSetup.stats.critDmg`, the kernel's basic stats: base, traces, light cone, relics, always-on set parts) plus the in-battle
 *   buffs that stack into the same property, as recorded on her modifiers (`ModifierStore.critDmgBase`: Broken Keel's team +10%
 *   `MRelic_310_Sub`, Sacerdos' Relived Ordeal's stacks `MRelic_121_Sub`; framework review-bronya-1101-2026-12-08 row 1: 92 of the 109
 *   CRIT DMG `StackProperty` uses in the avatar / equipment configs stack `CriticalDamageBase`). Conversions stack `CriticalDamageConvert`
 *   and are left out: her own earlier Ultimate, Sparkle's Skill (no module records them as `critDmgBase`). Fribbels: `ultBuff` + `teammateCDValue` (the snapshot) for a
 *   teammate; for herself `ultBuff` alone: Fribbels' `BronyaCdConditional` converts her own live CRIT DMG, not the snapshot. Her own
 *   damage is one Basic ATK a turn, so that difference is left (framework review BR-2).
 * - Technique (Banner of Command): with her technique on (K31), all allies' ATK +15% for 2 turns at the start of the battle (config: the
 *   first wave only; `TECHNIQUE_MODIFIER` on every character, their own turns). Fribbels `techniqueBuff`.
 * - Traces: Command (above), Battlefield (all allies' DEF +20% for 2 turns at the start of the battle: `BATTLEFIELD_MODIFIER`, Fribbels
 *   `battleStartDefBuff`; the party's DEF against enemy hits is NOT changed, see below), Military Might (all allies' DMG +10% while she
 *   is on the field: Fribbels `teamDmgBuff`; the config removes it when she leaves).
 * - E1 (Hone Your Strength): on a Skill, a 50% fixed chance of 1 Skill Point, with a 1-turn cooldown (config: a cooldown modifier on her,
 *   lifetime 1, given when it triggers). Expected value: the Skill recovers 0.5 x the chance the cooldown is off; the cooldown is on during
 *   her next turn with the chance it triggered. With a Skill every turn that settles at 1/3 Skill Point per Skill.
 * - E2 (Quick March): the Skill's target gets SPD +30% for 1 turn after it takes action (config: `OnAfterSkillUse` of the target, then a
 *   lifetime-1 SPD modifier): given after the target's next action (`actionUsed` with it as actor), counted at the end of its own turns, so
 *   it covers the rest of that turn and its next one. A timeline modifier (`E2_SPD_MODIFIER`), Fribbels `e2SkillSpdBuff` for the kernel.
 * - E3: the levels above. E4 and above: NOT MODELLED; the kit refuses them with an error.
 *
 * Fribbels' switches are always given live (its defaults have the Skill, the Ultimate and Military Might on, and a 250% CRIT DMG
 * teammate value): her own hits `teamDmgBuff`, `skillBuff`, `ultBuff`, `battleStartDefBuff`, `techniqueBuff`, `e2SkillSpdBuff`; a
 * teammate's hit the same plus `teammateCDValue`.
 *
 * IN-GAME CHECK notes (readings the text and the decoded data do not settle):
 * - What the game's `CriticalDamageBase` holds: the character screen's CRIT DMG (Fribbels' basic stats, which count a relic set's
 *   always-on 2-piece CRIT DMG as part of it) plus in-battle `CriticalDamageBase` buffs (Broken Keel, Sacerdos); a buff whose module
 *   does not record `critDmgBase` is missed. Check BR-CD (framework test plan).
 * - The Ultimate's 2 turns with `LifeStepImmediately`: the turn in progress of the holder whose turn it is counts.
 * - E1's cooldown covers her next turn (lifetime 1 given during her own turn).
 * - E2: "after taking action" is after the target's next action of any kind (its Ultimate included), whichever comes first after the
 *   Skill; on herself (the config adds the same listener to her), right after that Skill, which is an action of hers.
 * - The Skill, the Ultimate and the Technique buff characters only, not memosprites (their damage is priced as their owner's).
 *
 * NOT MODELLED:
 * - E4 and above (the kit stops with an error).
 * - The Skill's debuff dispel.
 * - Battlefield's DEF on the party (enemy hits): only the kernel's DEF (`battleStartDefBuff`) has it.
 * - The Technique and Battlefield on characters that join later.
 */

const MAX_ENERGY = 120
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5

const SKILL_TURNS = 1
const ULT_TURNS = 2
const TECHNIQUE_TURNS = 2
const BATTLEFIELD_TURNS = 2
const E1_CHANCE = 0.5
const E2_SPD = 0.3
const E2_TURNS = 1
const TOUGHNESS_BASIC = 30

export const SKILL_MODIFIER = 'bronya.skill_dmg'
export const ULT_MODIFIER = 'bronya.ult'
export const TECHNIQUE_MODIFIER = 'bronya.technique_atk'
export const BATTLEFIELD_MODIFIER = 'bronya.battlefield_def'
export const E2_SPD_MODIFIER = 'bronya.e2_spd'

/** Ability numbers by eidolon, from the in-game Lv6 / Lv7 (Basic ATK) and Lv10 / Lv12 lines. */
export function bronyaScalings(eidolon: number) {
  const e3 = eidolon >= 3 // Ultimate +2, Talent +2
  const e5 = eidolon >= 5 // Skill +2, Basic ATK +1
  return {
    basic: e5 ? 1.1 : 1.0,
    skillDmg: e5 ? 0.726 : 0.66,
    ultAtk: e3 ? 0.594 : 0.55,
    ultCdShare: e3 ? 0.168 : 0.16,
    ultCdFlat: e3 ? 0.216 : 0.2,
    talentAdvance: e3 ? 0.33 : 0.3,
  }
}

export const Bronya: Kit = {
  characterId: '1101',
  path: 'Harmony',
  element: 'Wind',
  maxEnergy: MAX_ENERGY,
  // Fribbels has no buffed version of her: only the original kit (K13).
  abilityVersions: [0],

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    if (e >= 4) {
      throw new Error(
        `NOT MODELLED: Bronya E${e} (E4's Follow-Up ATK after an ally's Basic ATK on a Wind-weak enemy, E6's longer Skill buff; E5's ` +
          `levels are in bronyaScalings, but E5 implies E4). Run her at E3 or lower.`,
      )
    }
    const s = bronyaScalings(e)

    const alive = () => !party.get(me).downed
    const holds = (who: UnitId, id: string) => modifiers.has(who, id)
    /** The CRIT DMG of hers that the Ultimate in force was given with. */
    let snapshotCd = 0

    /** E1: the chance her cooldown is on during the turn in progress, and the chance it triggered in this turn. */
    let e1Cooldown = 0
    let e1Triggered = 0
    /** E2: allies whose next action gives them the SPD boost. */
    const e2Pending = new Set<UnitId>()

    const ownTurns = (turns: number, countApplicationTurn = false) => ({ turns, tick: 'turnEnd' as const, countApplicationTurn })

    const checkTarget = (target: string | undefined): string => {
      if (target === undefined) throw new Error(`${me}'s Skill needs a target: an ally (the policy rule's "target")`)
      if (!battle.isCharacter(target)) throw new Error(`${me}'s Skill target "${target}" is not an ally character`)
      if (party.get(target).downed) throw new Error(`${me}'s Skill target "${target}" is downed`)
      return target
    }

    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit !== me) return
      e1Cooldown = e1Triggered
      e1Triggered = 0
    })

    // E2: the target's next action.
    timeline.bus.on('actionUsed', (action) => {
      if (e < 2 || !e2Pending.delete(action.actor)) return
      if (party.get(action.actor).downed) return
      modifiers.apply({ id: E2_SPD_MODIFIER, target: action.actor, source: me, spdPct: E2_SPD, duration: ownTurns(E2_TURNS) })
    })

    const giveAll = (id: string, turns: number) => {
      for (const member of battle.members) {
        if (party.get(member.key).downed) continue
        modifiers.apply({ id, target: member.key, source: me, duration: ownTurns(turns) })
      }
    }

    const conditionals = (who: UnitId) => ({
      teamDmgBuff: alive(),
      skillBuff: holds(who, SKILL_MODIFIER),
      ultBuff: holds(who, ULT_MODIFIER),
      battleStartDefBuff: holds(who, BATTLEFIELD_MODIFIER),
      techniqueBuff: holds(who, TECHNIQUE_MODIFIER),
      e2SkillSpdBuff: e >= 2 && holds(who, E2_SPD_MODIFIER),
    })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
              // Leading the Way: her next action comes sooner.
              timeline.advance(me, s.talentAdvance)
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
              if (e >= 1) {
                const chance = E1_CHANCE * (1 - e1Cooldown)
                if (chance > 0) battle.gainSkillPoints(chance, me)
                e1Triggered = chance
              }
              modifiers.apply({ id: SKILL_MODIFIER, target: ally, source: me, duration: ownTurns(SKILL_TURNS) })
              if (e >= 2) e2Pending.add(ally)
              if (ally !== me && timeline.has(ally)) timeline.advance(ally, 1)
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
              // CriticalDamageBase at the cast: her sheet CRIT DMG plus the in-battle `CriticalDamageBase` buffs on her that a modifier
              // records (Broken Keel's +10%, Sacerdos' stacks); not her own earlier Ultimate (a Convert buff, never recorded there).
              const sheet = self.stats.critDmg
              if (sheet === undefined) throw new Error(`${me}'s Ultimate reads her basic CRIT DMG, but the member has no stats.critDmg`)
              snapshotCd = sheet + modifiers.critDmgBase(me)
              for (const member of battle.members) {
                if (party.get(member.key).downed) continue
                // LifeStepImmediately: the holder's turn in progress counts.
                modifiers.apply({ id: ULT_MODIFIER, target: member.key, source: me, duration: ownTurns(ULT_TURNS, true) })
              }
              party.gainEnergy(me, ULT_ENERGY)
            }),
        },
      },

      quantities: {
        /** Whether any character holds her Ultimate's buff. */
        ult_on: () => battle.members.some((m) => modifiers.has(m.key, ULT_MODIFIER)),
        /** Her CRIT DMG the Ultimate in force was given with. */
        ult_cd: () => snapshotCd,
        ...Object.fromEntries(battle.members.map((m) => [`ult_turns.${m.key}`, () => modifiers.get(m.key, ULT_MODIFIER)?.turnsLeft ?? 0])),
      },

      attackerState: () => ({ characterConditionals: conditionals(me) }),

      teammateState: (attacker: Member): TeammateState => {
        const c = conditionals(attacker.key)
        return { characterConditionals: { ...c, teammateCDValue: c.ultBuff ? snapshotCd : 0 } }
      },

      onBattleStart: ({ techniques }) => {
        giveAll(BATTLEFIELD_MODIFIER, BATTLEFIELD_TURNS)
        if (techniques) giveAll(TECHNIQUE_MODIFIER, TECHNIQUE_TURNS)
      },
    }
  },
}
