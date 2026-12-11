import type { Battle, HitPart, Member } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Cerydra (1412), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1412`, saved in `docs/kit-text/1412.txt`) and her
 * ability data (`Config/ConfigAbility/Avatar/Avatar_Cerydra_00_Ability.json`, `GlobalModifier_Common_Specific.json`
 * `MCommon_Windfury`, decoded 2026-12-10). Harmony, Wind, 130 energy. Original kit only (ability version 0; Fribbels has no other).
 * Her damage scales on her ATK; what matters about her is what she gives the ally holding "Military Merit".
 *
 * - Basic ATK (King's Castling): +20 energy, +1 Skill Point, 100% ATK Wind to one enemy (110% at E3), toughness 30.
 * - Skill (Pawn's Promotion): +30 energy, -1 Skill Point, no damage, aimed at one ally (the policy rule's `target`, never herself):
 *   gives it Military Merit and Cerydra 1 Charge (cap 8). At 6 Charge the Merit upgrades to Peerage (Skill DMG CRIT DMG +72%,
 *   All-Type RES PEN +10% for Skill DMG, both at Skill Lv10; Lv12 79.2% / 10.4%) and the holder's next Skill on enemies triggers Coup
 *   de Main; after it, 6 Charge are consumed and Peerage reverts to Merit.
 * - Ultimate (Scholar's Mate): 130 energy, +5 energy after, +2 Charge, 240% ATK Wind to all enemies (259.2% at E5), toughness 60 each.
 *   With no ally holding Merit, it grants Merit to the first character of the team. Resets the Additional DMG count to 20.
 * - Talent (Ave Imperator): the holder's ATK + 24% of Cerydra's ATK (25.2% at E5). The holder's Basic ATK or Skill: +1 Charge, none
 *   during Coup de Main. After the holder attacks: Cerydra deals 1 Wind Additional DMG of 60% of her ATK (66% at E5), up to 20 times
 *   (reset by her Ultimate). Merit is on the most recent target only; a new target resets Charge to 0.
 * - Technique: at battle start, a Skill on the Merit character without Skill Points.
 * - Traces: Veni (B1) CRIT DMG +18% per 100 ATK over 2000 (max +360%); Vidi (B2) CRIT Rate +100%, and the holder's Ultimate gives 1
 *   Charge while below the cap, once per battle; Vici (B3) her Skill: SPD +20 for her and the holder, 3 turns; the holder's Basic ATK or
 *   Skill regenerates 5 energy for her.
 * - E1: the holder ignores 16% DEF, +20% DEF ignored for Skill DMG with Peerage; her Skill gives the target 2 energy. E2: the holder
 *   deals 40% more DMG; she deals 160% more while a teammate has Merit. E4: Ultimate multiplier +240%. E6: the holder's All-Type RES PEN
 *   +20%, the Merit Additional DMG multiplier +300%; her RES PEN +20% while a teammate has Merit. E3: Skill +2, Basic ATK +1. E5:
 *   Ultimate +2, Talent +2.
 *
 * Damage and buffs (Fribbels' `Cerydra.ts`): her BASIC and ULT hits (E4 added by `e4UltDmg`), her own switches `spdBuff`, `crBuff`
 * (B2), `atkToCd` (B1), `e2DmgBoost` / `e6Buffs` (on while a teammate holds Merit), `e4UltDmg`. To the holder: `militaryMerit`,
 * `peerage` (Skill-DMG-only CRIT DMG and RES PEN), `teammateATKValue` (her ATK, read live from `Battle.combatStats` on her and the
 * holder's events, as Sunday's CRIT DMG), `spdBuff`, `e1DefPen`, `e2DmgBoost`, `e6Buffs`; `cyreneSpecialEffect` off (see NOT MODELLED).
 * Every teammate of hers that does not hold Merit gets every switch off and ATK value 0. A former holder that still has her SPD +20
 * gets it as an injected SPD (Fribbels ties its SPD to `militaryMerit`).
 * Her Additional DMG is not in Fribbels: it is her own extra hit (`AttackerState.extraHits`, local fork 2026-12-10, the K23 hit on the
 * attacker's own stats: Fribbels' `standardAdditional`, ATK, multiple 1), so her DMG Boost, CRIT, RES PEN and E2 apply to it, and the
 * part scales it to 60% (66%; +300% at E6).
 * Ability levels (K15, K15a): Basic ATK, Ultimate and the Additional DMG scale by the table's ratio (E4's flat +240% is not scaled);
 * the Peerage CRIT DMG and RES PEN and the Talent's ATK share are injected as the difference from the maximum level Fribbels applies.
 * Major traces: B1 turns `atkToCd` off, B2 turns `crBuff` and Vidi's Charge off, B3 turns Vici's SPD and energy off.
 *
 * Readings from the data (decoded 2026-12-10; each an IN-GAME CHECK where the text alone does not settle it):
 * - Charge from the holder's Basic ATK or Skill is gained when the action is used (`OnBeforeSkillUse` in the data). 6 Charge reached
 *   by the holder's own action upgrades Merit after that action (the data inserts `Skill02_InsertRank01`, an ability that is not an
 *   action of anyone: no turn, no energy, no Skill Point); reached by her Skill, at once inside her Skill. Here the holder's Charge is
 *   added when the action has resolved, which is the same, since the upgrade waits for the end of the action either way.
 * - Coup de Main (`MCommon_Windfury`): the holder's Skill that hit enemies (an action of kind 'skill' whose `enemiesHit` is not empty)
 *   is used a second time right after it (`TurnInsertAction` on `OnAfterSkillUse`), same action, same primary target (the sticky
 *   primary; a new one if it fell). The text says the copy goes first; for a Skill whose two uses are alike the totals are the same.
 *   One of the two costs no Skill Point (`BPNeed` 0): the original pays, the copy is free (`Battle.waiveSkillPointCost`, local fork
 *   2026-12-10). Neither gives Charge. Each is an attack: Vici's energy and the Additional DMG follow each. A copy that its kit cannot use
 *   now (`canUse` false, e.g. Khaslana's Stardeath Verdict after the original spent every Scourge) is skipped; Peerage still ends.
 *   A Skill that hits no enemy (Khaslana's Soulscorch Edict) does not trigger it and gains Charge as usual.
 * - The Additional DMG goes to one random enemy among those the attack hit (`MAvatar_Cerydra_00_Pursued`): a random part per enemy
 *   that is still on the field, weighted by its chance to have been hit (K17). It is dealt by Cerydra on her stats, outside any action
 *   of hers (so not an attack of hers), and credited to the holder's action (K35). Its count starts at 20 at battle start (the text;
 *   the data sets it to 20 only in the Ultimate: open design question CE-1) and is not used when no enemy hit is left.
 * - Merit from the Ultimate (no holder) goes to the first character of the team (`LightTeamLeftWithoutServant`, `MaxNumber` 1, no caster
 *   filter: the leftmost member in party order who is not downed, herself included; framework review CE #6). It is given BEFORE the
 *   Ultimate's damage (`Skill03_Phase02` runs the `AddModifier` before `DamageByAttackProperty`; framework review CE #5), so the Ultimate
 *   is already priced with E2's +160% and E6's RES PEN. It is not "an ability on one ally" for Sacerdos' Relived Ordeal, nor an ability
 *   targeting the holder (Phainon's Coreflame): no `targetAlly`. When she is that first member she would hold Merit herself, which is
 *   NOT MODELLED: the run stops with an error (put the member who should get Merit before her). IN-GAME CHECK CE-IG5.
 * - Technique: the Merit character is the overworld leader; NouSR has none, so it is the first other member in party order (Dan Heng
 *   PT's convention). The Skill is an action inserted at battle entry (`insertAtBattleStart`, K37) without Skill Points, so Sacerdos,
 *   The Forever Victual and Phainon's Coreflame count it.
 * - Vidi: any action of kind 'ultimate' of the holder counts (Phainon's transformation; his final hit only if Vidi has not yet fired).
 * - Vici's 5 energy is scaled by her Energy Regeneration Rate (`AddValue` in the data); E1's 2 energy is not (`FixedAddValue`).
 * - The holder's Merit and Charge end when the holder or Cerydra is downed.
 *
 * IN-GAME CHECK CE-IG1: the copy of the Skill comes after the original (data) or before it (text); which of the two costs no SP.
 * IN-GAME CHECK CE-IG2: Khaslana's Soulscorch Edict does not trigger Coup de Main and gives Charge.
 * IN-GAME CHECK CE-IG3: the Additional DMG count is 20 from the start of battle, before her first Ultimate.
 * IN-GAME CHECK CE-IG4: Cerydra deals her Additional DMG after Khaslana's attacks while she has departed.
 * IN-GAME CHECK CE-IG5: Merit from the Ultimate gives no Sacerdos stack and no Coreflame; which member gets it when she is first.
 * IN-GAME CHECK CE-IG6: the Technique's Skill goes to the leader, also when the leader is not the first member.
 * NOT MODELLED: Cerydra holding Merit herself (her Skill on herself, or her Ultimate with no holder while she is the first member, stops
 *   the run; the Technique picks a teammate).
 * NOT MODELLED: Peerage's dispel of Crowd Control (ally crowd control exists only in the Monte Carlo draw, `--random-draw ally-cc`).
 * NOT MODELLED: Cyrene's special effect for Cerydra (the run stops when it is on).
 * NOT MODELLED: a holder's Skill aimed at an ally that also hits enemies (its copy would need the ally target): the run stops.
 * Approximation: the copy and the Additional DMG run in her `actionUsed` listener, so listeners registered after hers (other kits,
 * equipment) see the original's `actionUsed` after the copy has resolved.
 */

const MAX_ENERGY = 130
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const TOUGHNESS_BASIC = 30
const TOUGHNESS_ULT = 60
const MAX_CHARGE = 8
const PEERAGE_CHARGE = 6
const COUP_COST = 6
const SKILL_CHARGE = 1
const ULT_CHARGE = 2
const ADDITIONAL_COUNT = 20
const VICI_SPD = 20
const VICI_TURNS = 3
const VICI_ENERGY = 5
const E1_ENERGY = 2
const E4_ULT = 2.4
const E6_ADDITIONAL = 3.0

/** Her own extra hit (K23 on her own stats): the Merit Additional DMG, priced per 100% of her ATK. */
export const CERYDRA_ADDITIONAL_HIT = 'cerydra.merit_additional'
/** The Merit modifier on the holder (one Cerydra per team). */
export const CERYDRA_MERIT = 'cerydra.merit'
/** Vici's SPD +20 (on her and on the holder of the moment). */
export const CERYDRA_VICI_SPD = 'cerydra.vici_spd'

/** The multiples at the maximum level for her eidolon (what Fribbels applies), for the parts and the tests. */
export function cerydraScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    ult: eidolon >= 5 ? 2.592 : 2.4,
    additional: eidolon >= 5 ? 0.66 : 0.6,
    talentAtk: eidolon >= 5 ? 0.252 : 0.24,
    peerageCd: eidolon >= 3 ? 0.792 : 0.72,
    peerageResPen: eidolon >= 3 ? 0.104 : 0.1,
  }
}

export const Cerydra: Kit = {
  characterId: '1412',
  path: 'Harmony',
  element: 'Wind',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const s = cerydraScalings(e)
    const lv = levelsOf(self)
    const basicScaling = s.basic * lv.ratio('basic', '141201', 0)
    const ultScaling = s.ult * lv.ratio('ult', '141203', 0) + (e >= 4 ? E4_ULT : 0)
    const additionalScaling = s.additional * lv.ratio('talent', '141204', 2) + (e >= 6 ? E6_ADDITIONAL : 0)
    const talentAtkDelta = lv.delta('talent', '141204', 1)
    const peerageCdDelta = lv.delta('skill', '141202', 0)
    const peerageResPenDelta = lv.delta('skill', '141202', 4)
    const veni = lv.major(1)
    const vidi = lv.major(2)
    const vici = lv.major(3)

    /** The ally holding Military Merit (Peerage included), or undefined. */
    let holder: UnitId | undefined
    let charge = 0
    let peerage = false
    let additionalLeft = ADDITIONAL_COUNT
    let vidiUsed = false
    /** Her ATK as `Battle.combatStats` last gave it, which the holder's ATK bonus is a share of. */
    let atk = 0
    /** The copy of a Skill (Coup de Main) is being used. */
    let replaying = false

    const downed = (unit: UnitId) => party.get(unit).downed
    const meritOn = (unit: UnitId) => unit === holder && !downed(me) && !downed(unit)
    const hasHolder = () => holder !== undefined && meritOn(holder)

    const refreshAtk = () => {
      if (hasHolder()) atk = battle.combatStats(me).ATK
    }

    const dropMerit = () => {
      if (holder !== undefined) modifiers.remove(holder, CERYDRA_MERIT)
      holder = undefined
      charge = 0
      peerage = false
    }

    /** Merit on `ally`: a new holder resets Charge to 0 (the old holder's Merit ends). */
    const giveMerit = (ally: UnitId) => {
      if (holder !== undefined && holder !== ally) dropMerit()
      holder = ally
      modifiers.apply({ id: CERYDRA_MERIT, target: ally, source: me })
    }

    const addCharge = (n: number) => {
      charge = Math.min(MAX_CHARGE, charge + n)
    }

    const checkTarget = (target: string | undefined): UnitId => {
      if (target === undefined) throw new Error(`${me}'s Skill needs a target: an ally (the policy rule's "target")`)
      if (!battle.isCharacter(target)) throw new Error(`${me}'s Skill target "${target}" is not an ally character`)
      if (target === me) throw new Error(`${me}'s Skill on herself: Cerydra holding Military Merit herself is not modelled`)
      if (downed(target)) throw new Error(`${me}'s Skill target "${target}" is downed`)
      return target
    }

    /** The first other member in party order that is not downed (the Technique's Merit: the overworld leader, CE-IG6). */
    const firstOther = (): UnitId | undefined => battle.members.find((m) => m.key !== me && !downed(m.key))?.key
    /** The first member in party order that is not downed, herself included (the Ultimate's Merit: `LightTeamLeftWithoutServant`). */
    const firstMember = (): UnitId | undefined => battle.members.find((m) => !downed(m.key))?.key

    const useSkill = (ally: UnitId) =>
      battle.performAction(me, 'skill', 'skill', () => {
        battle.targetAlly(me, ally)
        battle.spendSkillPoints(1)
        party.gainEnergy(me, SKILL_ENERGY)
        giveMerit(ally)
        addCharge(SKILL_CHARGE)
        if (!peerage && charge >= PEERAGE_CHARGE) peerage = true
        if (vici) {
          for (const unit of [me, ally]) {
            modifiers.apply({ id: CERYDRA_VICI_SPD, target: unit, source: me, spdFlat: VICI_SPD, duration: { turns: VICI_TURNS, tick: 'turnEnd' } })
          }
        }
        if (e >= 1) party.gainEnergy(ally, E1_ENERGY, { fixed: true })
        refreshAtk()
      })

    /** The Merit Additional DMG after the holder's attack `action`: one random enemy among those it hit and still on the field. */
    const additional = (action: EngineEvents['actionUsed']) => {
      if (additionalLeft <= 0 || downed(me)) return
      const targets = Object.entries(action.hitChance).filter(([enemy, chance]) => chance > 0 && battle.enemies.has(enemy))
      if (targets.length === 0) return
      additionalLeft -= 1
      const total = targets.reduce((sum, [, chance]) => sum + chance, 0)
      const hit = battle.extraHitIndex(me, CERYDRA_ADDITIONAL_HIT)
      const parts: HitPart[] = targets.map(([enemy, chance]) => {
        const weight = chance / total
        return {
          shape: 'single',
          target: enemy,
          scaling: additionalScaling * weight,
          hit,
          additional: true,
          ...(targets.length > 1 && { random: { hits: 1, chance: weight, group: 'cerydra.merit_additional' } }),
        }
      })
      battle.attack({ attacker: me, ability: 'EXTRA', parts })
    }

    /** Coup de Main: the holder's Skill `action` used again at once, free of Skill Points; then Peerage ends. */
    const coupDeMain = (action: EngineEvents['actionUsed']) => {
      const copy = battle.member(action.actor).instance.actions[action.action]
      if (copy === undefined || copy.kind !== 'skill') {
        throw new Error(
          `${me}: Coup de Main copies ${action.actor}'s "${action.action}", which is not an action of kind 'skill' of its kit. Not modelled.`,
        )
      }
      replaying = true
      try {
        battle.waiveSkillPointCost(1, () => {
          if (copy.canUse()) copy.use()
        })
      } finally {
        replaying = false
      }
      charge = Math.max(0, charge - COUP_COST)
      peerage = false
    }

    /** Serials of the holder's actions aimed at another ally: a copy of one would need that ally (refused below when it hits enemies). */
    const allyAimed = new Set<number>()
    timeline.bus.on('allyTargeted', ({ actor, target, serial }) => {
      if (actor === holder && target !== actor) allyAimed.add(serial)
    })

    timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me) {
        if (action.kind === 'ultimate' && !downed(me) && !peerage && hasHolder() && charge >= PEERAGE_CHARGE) peerage = true
        refreshAtk()
        return
      }
      const aimed = allyAimed.delete(action.serial)
      if (holder === undefined || action.actor !== holder || !meritOn(holder)) return
      refreshAtk()
      const attacked = action.enemiesHit.length > 0
      const coup = peerage && !replaying && action.kind === 'skill' && attacked
      if (action.kind === 'basic' || action.kind === 'skill') {
        if (vici) party.gainEnergy(me, VICI_ENERGY)
        if (!coup && !replaying) addCharge(1)
      }
      if (action.kind === 'ultimate' && vidi && !vidiUsed && charge < MAX_CHARGE) {
        vidiUsed = true
        addCharge(1)
      }
      if (attacked) additional(action)
      if (coup) {
        if (aimed) throw new Error(`${me}: Coup de Main on ${action.actor}'s "${action.action}", a Skill aimed at an ally that hits enemies: not modelled`)
        coupDeMain(action)
      }
      if (!peerage && holder !== undefined && charge >= PEERAGE_CHARGE) peerage = true
    })

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me || unit === holder) dropMerit()
    })
    timeline.bus.on('turnStart', () => refreshAtk())

    const meritBuffs = (who: UnitId): InjectedBuff[] => {
      const merit = meritOn(who)
      const buffs: InjectedBuff[] = []
      if (merit) {
        buffs.push(...levelBuff('ATK', talentAtkDelta * atk, 'team', 'Cerydra talent ATK'))
        buffs.push(...levelBuff('UNCONVERTIBLE_ATK', talentAtkDelta * atk, 'team', 'Cerydra talent ATK'))
        if (peerage) {
          buffs.push(...levelBuff('CRIT_DMG', peerageCdDelta, 'team', 'Cerydra Peerage Skill CRIT DMG', { damageType: 'SKILL' }))
          buffs.push(...levelBuff('RES_PEN', peerageResPenDelta, 'team', 'Cerydra Peerage Skill RES PEN', { damageType: 'SKILL' }))
        }
      } else if (vici && modifiers.has(who, CERYDRA_VICI_SPD)) {
        // Fribbels ties her teammate SPD to `militaryMerit`: a former holder still under Vici gets it here.
        buffs.push({ stat: 'SPD', value: VICI_SPD, target: 'team', label: 'Cerydra Vici SPD (former holder)' })
      }
      return buffs
    }

    const teamHasMerit = () => hasHolder()

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: basicScaling, hit: 0, toughness: TOUGHNESS_BASIC }] })
            }),
        },

        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => useSkill(checkTarget(target)),
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              addCharge(ULT_CHARGE)
              additionalLeft = ADDITIONAL_COUNT
              // No holder: Merit to the first member BEFORE the damage (header, CE #5 / #6).
              if (!hasHolder()) {
                const first = firstMember()
                if (first === me) {
                  throw new Error(
                    `${me}'s Ultimate with no Military Merit holder gives Merit to the first member of the team, ${me} herself: Cerydra ` +
                      'holding Merit herself is not modelled. Put the member who should get Merit before her in the team.',
                  )
                }
                if (first !== undefined) giveMerit(first)
              }
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: ultScaling, hit: 0, toughness: TOUGHNESS_ULT }] })
            }),
        },
      },

      quantities: {
        charge: () => charge,
        peerage: () => peerage && hasHolder(),
        has_merit_holder: () => hasHolder(),
        additional_left: () => additionalLeft,
        /** Charge still missing before Peerage (0 once there). */
        charge_to_peerage: () => (peerage ? 0 : Math.max(0, PEERAGE_CHARGE - charge)),
        ...Object.fromEntries(battle.members.filter((m) => m.key !== me).map((m) => [`merit_${m.key}`, () => meritOn(m.key)])),
      },

      attackerState: () => {
        if (battle.cyreneEffect(me).active) throw new Error(`${me}: Cyrene's special effect for Cerydra is not modelled`)
        const merit = teamHasMerit()
        return {
          characterConditionals: {
            spdBuff: vici && modifiers.has(me, CERYDRA_VICI_SPD),
            crBuff: vidi,
            atkToCd: veni,
            e2DmgBoost: e >= 2 && merit,
            e4UltDmg: e >= 4,
            e6Buffs: e >= 6 && merit,
          },
          extraHits: [{ id: CERYDRA_ADDITIONAL_HIT, damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }],
        }
      },

      teammateState: (attacker: Member): TeammateState => {
        const who: UnitId = attacker.key
        if (battle.cyreneEffect(me).active) throw new Error(`${me}: Cyrene's special effect for Cerydra is not modelled`)
        const merit = meritOn(who)
        const injected = meritBuffs(who)
        return {
          ...(injected.length > 0 && { injectedBuffs: injected }),
          characterConditionals: {
            militaryMerit: merit,
            peerage: merit && peerage,
            teammateATKValue: merit ? atk : 0,
            spdBuff: merit && vici && modifiers.has(who, CERYDRA_VICI_SPD),
            cyreneSpecialEffect: false,
            e1DefPen: e >= 1 && merit,
            e2DmgBoost: e >= 2 && merit,
            e6Buffs: e >= 6 && merit,
          },
        }
      },

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        battle.insertAtBattleStart(() => {
          const ally = firstOther()
          if (ally === undefined || downed(me)) return
          battle.waiveSkillPointCost(1, () => useSkill(ally))
        })
      },
    }
  },
}
