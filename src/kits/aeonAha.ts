import type { Battle, Member } from '../battle/battle'
import { AHA_ID } from '../battle/elation'
import type { AhaInstant } from '../battle/elation'
import type { UnitId } from '../engine/events'
import type { ExtraElationHit, InjectedBuff } from '../kernel/types'
import { EXTRA_ABILITY } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Aeon ★ Aha (game id 1511; she), an Elation character on the Elation core (src/battle/elation.ts, docs/elation.md). From the 4.7.0
 * in-game text (`node tools/gamedata/kit-text.mjs 1511`, dump in docs/kit-text/1511.txt), the ability file
 * Config/ConfigAbility/Avatar/Avatar_Nihilux_10_Ability.json (datamine 957e082) and Fribbels' `AeonAha.ts`
 * (vendor/hsr-optimizer/src/lib/conditionals/character/1500/AeonAha.ts). Elation, Quantum, base SPD 94 (AvatarPromotionConfig).
 * Level table data/levels/1511.json (E0 maxima: Basic ATK 6, Skill / Ultimate / Talent / Elation Skill 10).
 *
 * Wishpower ("energy", SPNeed 8): not Energy. The kit keeps it itself (`maxEnergy` 0, quantity `wishpower`): the Ultimate needs 8; it
 * "can still overflow up to 10" (Talent param 10), and the Ultimate takes 8 (the data sets the base to 0, then restores the overflow),
 * so what is above 8 stays. Not scaled by Energy Regeneration Rate (`ModifySpecialSP`). Starts at 0 (no initial value in the data).
 * Gains of 1: after her Basic ATK, Skill and Elation Skill (OnAfterSkillUse); at each turn start of the Emanator of Elation; the
 * Talent's trigger; A4. E1: +5 when entering combat.
 *
 * Abilities (numbers at E0 maximum levels; level ratios from the table, eidolon numbers as Fribbels)
 * - Basic ATK: 50% Quantum Elation DMG to one enemy, +1 Skill Point, toughness 30. BASIC hit 0, priced (as Fribbels) with her Certified
 *   Banger as the Punchline (`certifiedBangerStacks`). IN-GAME CHECK AA-CB.
 * - Skill (needs 1 Skill Point and a `target`: an ally character other than herself, the policy rule's "target"; left out, the
 *   current Emanator): the target becomes the Emanator of Elation for the whole battle (one at a time: it moves on re-target); while
 *   it is, its Elation +20% (Fribbels teammate `emanatorElationBuff`, read for that attacker only) and, at its turn starts, she gains 1
 *   Wishpower. Then, as an inserted ability of its own (Skill21_Phase01, TurnInsertAbility; only with an enemy on the field), a
 *   Follow-up ATK: 50% Quantum Elation DMG to all enemies, toughness 30 each (an action of kind 'followUp'; SKILL hit 0, priced with
 *   her Certified Banger). A2 "A Prank on Aeons" in it: 20% Elation DMG of the Emanator's Type to all enemies, dealt by and priced on
 *   the Emanator (OverrideAttacker / OverrideDamagePropertySource = the Emanator; "not considered as an instance of attack": parts
 *   `additional`), an Elation extra hit on the Emanator with the Emanator's Certified Banger as the Punchline (READING AA-A2,
 *   IN-GAME CHECK); and +1 Skill Point. Fribbels adds the A2 20% to her own hit instead (`traceFuaElationDmg`): the kit sends false.
 * - Ultimate (8 Wishpower): Aha's action advances 20% (when Aha is on the bar); she gains Faces of Elation for 3 turns, counted down at
 *   her turn starts (a modifier ticking at her turn starts); 200% Quantum Elation DMG to all enemies (toughness 60 each) and 5 x 60% to
 *   one random enemy each (toughness 15 each). ULT hit 0 (Fribbels folds the bounces into one hit; the per-100% price is the same).
 *   Resets A4's count.
 * - Talent: after allies' Punchline reaches 40 (a gain that leaves the pool at 40 or more) for the first time, an inserted ability
 *   after the action in progress (`_InsertTriggeredThisElationTime`): +1 Wishpower and all allies' CRIT DMG +40% for 3 turns (a
 *   modifier on each ally, counted at that ally's turn ends; MReference_CriticalDamageUp). Re-armed when an Aha turn ends (natural or
 *   extra). Fribbels `talentCdBuff` (self and teammates, per holder).
 * - Elation Skill "Yes Aha At Full Moon": always last in an Aha Instant (`PARTICIPANT_ID` 100,000); 60% Quantum Elation DMG to all
 *   enemies (toughness 30 each); then, in an Aha Instant (not in an inserted use, `Elation.useElationSkillNow`: no Elation time), True
 *   DMG of 20% (E4: 25%) of the non-True DMG every ally dealt since the Instant started (her own 60% included), split evenly over the
 *   enemies on the field (`Battle.dealFlatDamage`, kind 'TRUE'). ELATION_SKILL hit 0 with `punchlineTakenIntoAccount()`. Fribbels
 *   approximates the True DMG as a TRUE_DMG modifier on each Elation Skill hit (hers on its hit, the teammates' through
 *   `elationSkillTrueDmg`); the kit tallies it exactly, so it sends `elationSkillTrueDmg` false and cancels hers with an injected
 *   TRUE_DMG of -20% on her ELATION_SKILL hits.
 * - "The True Story of Aha", Elation Debt (151131): 25% of the HP an enemy loses to allies' DMG, capped at 10% of its Max HP, kept
 *   through phase transitions (MDF_PhaseKeepRatio 1). It is the enemy's DirtyHPRatio ("claims part of Max HP; any current HP within the
 *   claimed portion is lost immediately", glossary). Within a phase it never bites (the HP already lost is 4 times the claim). READING
 *   AA-DEBT (IN-GAME CHECK): at a phase change (a multi-phase enemy's next phase, `enemyPhaseChanged`), whose previous phase lost all
 *   its HP, the new phase loses the cap, 10% of its Max HP, at once (`Enemies.loseHp`, not damage). Only while she is on the field.
 *   `enemyRevived` is a Voracity-Corroded enemy's revival (framework review AA #15), which uses the same DirtyHPRatio: NOT MODELLED,
 *   reported once.
 *
 * Traces (major 1 to 3 in tree order)
 * - A2 A Prank on Aeons: above.
 * - A4 A Carnival in Whimsy: when she receives healing (`healed`, even at full HP: the data's `OnAfterBeingHeal` has no amount check,
 *   framework review AA #18) or a Shield (`shieldGranted`) from a teammate (a source other than herself), +1 Wishpower, once until her
 *   next Ultimate.
 * - A6 A Box of Everything: Elation +120% at SPD >= 125, +150% at >= 150 (Fribbels `traceSpdElation`, from its own SPD); at battle start
 *   her action advances 30%.
 *
 * Faces of Elation ★ Ex Nihilo (ascension 151129, level 1; E2 level 2), while she holds Faces of Elation:
 * - Her CRIT Rate +12% and DEF ignore +30% (E2: 20% / 60%): Fribbels `facesOfElation` (own).
 * - Every Elation ally's path ascends (its own Innate Trace, 15xx29): Fribbels reads her teammate `facesOfElation` in the other Elation
 *   kits (`getAhaAscension`). What those traces do outside the damage formula (Pearl's Certified Banger cap, Silver Wolf LV.999's
 *   Hidden MMR, Yao Guang's energy and Bliss, the Elation Trailblazer's Plot Armor): NOT MODELLED, reported once per battle.
 * - Punchline is "Bliss" ("gaining Bliss = gaining Punchline"): Bliss recovers 10% of the amount consumed when the Aha Instant ends.
 *   Built: the Punchline consumed (or lost) during an Instant while she holds Faces of Elation, x 10%, gained back at
 *   `ahaInstantEnded` (READING AA-BLISS).
 *
 * Technique: Aha gains 1 extra turn with a fixed 20 Punchline (`Elation.grantAhaExtraTurn`) when the battle starts.
 * Eidolons: E1 +5 Wishpower on entering combat, all allies' Elation DMG Merrymake +15% (`e1Merrymake`); E2 ascension level 2; E3 / E5
 * levels (Fribbels' numbers); E4 True DMG x1.25 and her Elation DMG takes the teammates' Certified Banger into account
 * (`e4TeammateCertifiedBangerStacks`); E6 her first Ultimate advances Aha 100% and gives 100 Punchline (built), and every enemy carries a
 * debt of at least 20% (NOT MODELLED, reported).
 *
 * IN-GAME CHECK notes (docs/in-game-checks.md):
 * - AA-CB: her Basic ATK, Follow-up and Ultimate take her own Certified Banger as their Punchline (Fribbels).
 * - AA-A2: the A2 hit takes the Emanator's Certified Banger as its Punchline.
 * - AA-DEBT: a multi-phase enemy's next phase starts at 90% of its Max HP while she is on the field.
 * - AA-BLISS: the 10% refund counts every Punchline consumed in the Instant (the natural turn's consumption at its end included).
 * - AA-TAL: the Talent's 3 turns are each ally's own turns; it re-arms at the end of any Aha turn (extra turns included).
 * - AA-WISH: Wishpower starts each battle at 0 (E0).
 *
 * NOT MODELLED:
 * - The other Elation kits' non-damage Innate Trace effects under Faces of Elation (above). E6's permanent 20% debt.
 * - Crowd Control on her (the Talent's "not controlled" check): allies are never Crowd Controlled in the expected-value run.
 * - MAvatar_Nihilux_10_Skill03_TeamBuff (an Elation DMG Merrymake modifier the file defines but no task adds).
 * - True DMG a teammate's kernel price folds into an ordinary hit (Fribbels' TRUE_DMG_MODIFIER: Cyrene's Zone, Tribbie E1, the
 *   Remembrance Trailblazer's Mem, Phainon, the Elation Trailblazer's Plot Armor hit) reaches the tally as non-True DMG, so her True DMG
 *   is over by 0.2 x that True share (framework review AA #12; a fix needs the kernel's True share per hit). Only `dealFlatDamage`
 *   'TRUE' is skipped.
 */

const ULT_COST = 8
const WISH_CAP = 10
const E1_WISH = 5
const TALENT_THRESHOLD = 40
const TALENT_TURNS = 3
const FACES_TURNS = 3
const ULT_AHA_ADVANCE = 0.2
const ULT_BOUNCES = 5
const A2_MULTIPLE = 0.2
const A6_ADVANCE = 0.3
const TECHNIQUE_PUNCHLINE = 20
const BLISS_REFUND = 0.1
const DEBT_CAP = 0.1
const E6_AHA_ADVANCE = 1
const E6_PUNCHLINE = 100

const TOUGHNESS_BASIC = 30
const TOUGHNESS_FUA = 30
const TOUGHNESS_ULT_AOE = 60
const TOUGHNESS_ULT_BOUNCE = 15
const TOUGHNESS_ELATION = 30

export const FACES_MODIFIER = 'aeonaha.faces_of_elation'
export const TALENT_CD_MODIFIER = 'aeonaha.talent_crit_dmg'
/** The extra Elation hit A2 gives the Emanator (`teammateState.extraHits`). */
export const a2HitId = (aha: string) => `${aha}.prank_on_aeons`

/** Ability numbers by eidolon at each eidolon's maximum level (the text's Lv6/Lv7, Lv10/Lv12; Fribbels' for the Elation Skill). */
export function aeonAhaScalings(eidolon: number) {
  const e3 = eidolon >= 3 // Ultimate +2, Basic ATK +1, Elation Skill +1
  const e5 = eidolon >= 5 // Skill +2, Talent +2, Elation Skill +1
  return {
    basic: e3 ? 0.55 : 0.5,
    emanatorElation: e5 ? 0.22 : 0.2,
    fua: e5 ? 0.55 : 0.5,
    ultAoe: e3 ? 2.16 : 2.0,
    ultBounce: e3 ? 0.648 : 0.6,
    talentCritDmg: e5 ? 0.44 : 0.4,
    elation: [0.6, 0.63, 0.66][(e3 ? 1 : 0) + (e5 ? 1 : 0)]!,
    trueDmg: eidolon >= 4 ? 0.25 : 0.2,
  }
}

export const AeonAha: Kit = {
  characterId: '1511',
  path: 'Elation',
  element: 'Quantum',
  maxEnergy: 0,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent', 'elation'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, elation, enemies } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = aeonAhaScalings(e)
    const s = {
      ...max,
      basic: max.basic * lv.ratio('basic', '151101', 0),
      fua: max.fua * lv.ratio('skill', '151102', 1),
      ultAoe: max.ultAoe * lv.ratio('ult', '151103', 1),
      ultBounce: max.ultBounce * lv.ratio('ult', '151103', 3),
      elation: max.elation * lv.ratio('elation', '151120', 0),
    }
    /** Level deltas the kernel's maximum-level numbers need (K15a). */
    const emanatorDelta = lv.delta('skill', '151102', 0)
    const talentDelta = lv.delta('talent', '151104', 8)
    const prank = lv.major(1)
    const carnival = lv.major(2)
    const box = lv.major(3)

    const alive = () => !party.get(me).downed && timeline.has(me)
    const facesUp = () => alive() && modifiers.has(me, FACES_MODIFIER)

    let wish = 0
    let emanator: string | undefined
    let talentArmed = true
    let talentPending = false
    let a4Left = 1
    let firstUlt = true
    /** The Aha Instant in progress: the non-True DMG allies dealt in it, and the Punchline consumed in it while Faces of Elation held. */
    let inInstant = false
    let tally = 0
    let consumedInFaces = 0
    let trueDealt = 0
    let debtHp = 0
    let a2Dealing: ExtraElationHit | undefined
    const warned = new Set<string>()
    const warnOnce = (key: string, severity: 'warning' | 'info', message: string) => {
      if (warned.has(key)) return
      warned.add(key)
      battle.warn({ severity, code: 'elation-not-modelled', member: me, message })
    }

    const gainWish = (n: number) => {
      if (!alive()) return
      wish = Math.min(WISH_CAP, wish + n)
    }

    // ---------------------------------------------------------------- Emanator of Elation
    const emanatorOn = (unit: string) => emanator === unit && alive() && !party.get(unit).downed
    timeline.bus.on('turnStart', ({ unit }) => {
      if (emanator !== undefined && unit === emanator && emanatorOn(unit)) gainWish(1)
    })
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === emanator) emanator = undefined
    })

    // ---------------------------------------------------------------- Talent
    const talentInsert = () => {
      talentPending = false
      if (!alive()) return
      gainWish(1)
      for (const m of battle.members) {
        if (!timeline.has(m.key) || party.get(m.key).downed) continue
        modifiers.apply({ id: TALENT_CD_MODIFIER, target: m.key, source: me, duration: { turns: TALENT_TURNS, tick: 'turnEnd' } })
      }
    }
    timeline.bus.on('punchlineChanged', ({ reason, after, delta }) => {
      if (reason === 'gain' && after >= TALENT_THRESHOLD - 1e-9 && talentArmed && alive()) {
        talentArmed = false
        talentPending = true
        if (battle.actionSerialInProgress === undefined) talentInsert()
      }
      if (inInstant && delta < 0 && facesUp()) consumedInFaces += -delta
    })
    timeline.bus.on('actionUsed', () => {
      if (talentPending && battle.actionSerialInProgress === undefined) talentInsert()
    })
    timeline.bus.on('turnEnd', ({ unit }) => {
      if (talentPending) talentInsert()
      if (unit === AHA_ID) talentArmed = true
    })

    // ---------------------------------------------------------------- the Aha Instant: True DMG tally, Bliss
    timeline.bus.on('ahaInstantStarted', () => {
      inInstant = true
      tally = 0
      consumedInFaces = 0
    })
    timeline.bus.on('damageDealt', ({ attacker, damage, kind }) => {
      if (!inInstant || kind === 'TRUE' || !battle.isAlly(attacker)) return
      tally += damage
    })
    timeline.bus.on('ahaInstantEnded', () => {
      inInstant = false
      const refund = consumedInFaces * BLISS_REFUND
      consumedInFaces = 0
      if (refund > 0 && alive()) elation.gainPunchline(refund, me)
    })

    // ---------------------------------------------------------------- Elation Skill
    elation.registerElationSkill(me, {
      name: 'yes_aha_at_full_moon',
      use: (instant: AhaInstant) => {
        battle.attack({ attacker: me, ability: 'ELATION_SKILL', parts: [{ shape: 'aoe', scaling: s.elation, hit: 0, toughness: TOUGHNESS_ELATION }] })
        if (instant.kind !== 'insert') {
          const standing = enemies.ids.filter((id) => enemies.has(id))
          const total = s.trueDmg * tally
          if (standing.length > 0 && total > 0) {
            for (const enemy of standing) {
              trueDealt += battle.dealFlatDamage({ attacker: me, enemy, amount: total / standing.length, kind: 'TRUE', label: 'ELATION_SKILL_TRUE_DMG' })
            }
          }
        }
        gainWish(1)
      },
    })

    // ---------------------------------------------------------------- A4
    timeline.bus.on('healed', ({ unit, source }) => {
      if (carnival && unit === me && source !== me && a4Left > 0 && alive()) {
        a4Left -= 1
        gainWish(1)
      }
    })
    timeline.bus.on('shieldGranted', ({ unit, source }) => {
      if (carnival && unit === me && source !== me && a4Left > 0 && alive()) {
        a4Left -= 1
        gainWish(1)
      }
    })

    // ---------------------------------------------------------------- Elation Debt
    const debtAtPhaseChange = (enemy: UnitId) => {
      if (!alive() || !enemies.has(enemy)) return
      if (enemies.corrosionOf(enemy) !== undefined) {
        warnOnce('debt-corrosion', 'warning', "Aeon Aha's Elation Debt on a Voracity-Corroded enemy (the same DirtyHPRatio) is not modelled.")
        return
      }
      const before = enemies.hp(enemy)
      enemies.loseHp(enemy, DEBT_CAP * enemies.maxHp(enemy))
      debtHp += before - enemies.hp(enemy)
    }
    timeline.bus.on('enemyPhaseChanged', ({ enemy }) => debtAtPhaseChange(enemy))
    timeline.bus.on('enemyRevived', ({ enemy }) => debtAtPhaseChange(enemy))

    // ---------------------------------------------------------------- actions
    const checkTarget = (target: string | undefined): string => {
      const ally = target ?? emanator
      if (ally === undefined) throw new Error(`${me}'s Skill needs a target: an ally character other than herself (the policy rule's "target")`)
      if (ally === me) throw new Error(`${me}'s Skill target must be another ally ("excluding this unit")`)
      if (!battle.isCharacter(ally)) throw new Error(`${me}'s Skill target "${ally}" is not an ally character`)
      if (party.get(ally).downed) throw new Error(`${me}'s Skill target "${ally}" is downed`)
      return ally
    }

    const followUp = () => {
      if (!alive() || enemies.ids.filter((id) => enemies.has(id)).length === 0) return
      battle.performAction(me, 'emanator_follow_up', 'followUp', () => {
        battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'aoe', scaling: s.fua, hit: 0, toughness: TOUGHNESS_FUA }] })
        if (prank) {
          const holder = emanator
          if (holder !== undefined && !party.get(holder).downed) {
            a2Dealing = { id: a2HitId(me), damageType: 'ELATION', multiple: 1, punchline: elation.certifiedBanger(holder) }
            try {
              const hit = battle.extraHitIndex(holder, a2Dealing.id)
              battle.attack({ attacker: holder, ability: EXTRA_ABILITY, parts: [{ shape: 'aoe', scaling: A2_MULTIPLE, hit, additional: true }] })
            } finally {
              a2Dealing = undefined
            }
          }
          battle.gainSkillPoints(1, me)
        }
      })
    }

    const ownBuffs = (): InjectedBuff[] => [
      // Fribbels' own approximation of the True DMG on her Elation Skill hit, taken out: the kit deals the True DMG from its tally.
      { stat: 'TRUE_DMG', value: -s.trueDmg, target: 'self', abilityKind: 'ELATION_SKILL', label: 'Aeon Aha True DMG (tallied by the kit)' },
      ...(modifiers.has(me, TALENT_CD_MODIFIER) ? levelBuff('CRIT_DMG', talentDelta, 'self', 'Aeon Aha Talent CRIT DMG') : []),
    ]

    const teammatesCb = () => (e >= 4 ? battle.members.filter((m) => m.key !== me).reduce((t, m) => t + elation.certifiedBanger(m.key), 0) : 0)

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
              gainWish(1)
            }),
        },

        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1 - 1e-9,
          use: (target?: string) => {
            const ally = checkTarget(target)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1, me)
              battle.targetAlly(me, ally)
              emanator = ally
              gainWish(1)
            })
            followUp()
          },
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => alive() && wish >= ULT_COST - 1e-9,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              wish -= ULT_COST
              a4Left = 1
              if (timeline.has(AHA_ID) && !timeline.isSuspended(AHA_ID)) timeline.advance(AHA_ID, ULT_AHA_ADVANCE)
              modifiers.apply({ id: FACES_MODIFIER, target: me, source: me, duration: { turns: FACES_TURNS, tick: 'turnStart', clock: me } })
              battle.attack({
                attacker: me,
                ability: 'ULT',
                parts: [
                  { shape: 'aoe', scaling: s.ultAoe, hit: 0, toughness: TOUGHNESS_ULT_AOE },
                  { shape: 'bounce', scaling: s.ultBounce, hits: ULT_BOUNCES, hit: 0, toughness: TOUGHNESS_ULT_BOUNCE },
                ],
              })
              if (e >= 6 && firstUlt) {
                elation.gainPunchline(E6_PUNCHLINE, me)
                if (timeline.has(AHA_ID) && !timeline.isSuspended(AHA_ID)) timeline.advance(AHA_ID, E6_AHA_ADVANCE)
              }
              firstUlt = false
              if (battle.members.some((m) => m.key !== me && m.kit.path === 'Elation')) {
                warnOnce('ascension', 'warning', "Faces of Elation: the Elation teammates' Innate Traces are priced by Fribbels, but what they do outside the damage formula (Pearl's Certified Banger cap, Silver Wolf LV.999's Hidden MMR, Yao Guang's Energy and Bliss, the Elation Trailblazer's Plot Armor) is not modelled.")
              }
            }),
        },
      },

      quantities: {
        wishpower: () => wish,
        ult_ready: () => alive() && wish >= ULT_COST - 1e-9,
        faces_of_elation: () => facesUp(),
        faces_turns: () => (facesUp() ? (modifiers.get(me, FACES_MODIFIER)?.turnsLeft ?? 0) : 0),
        has_emanator: () => emanator !== undefined,
        talent_armed: () => talentArmed,
        talent_crit_dmg: () => modifiers.has(me, TALENT_CD_MODIFIER),
        instant_tally: () => tally,
        true_dmg_dealt: () => trueDealt,
        elation_debt_hp: () => debtHp,
      },

      attackerState: () => ({
        injectedBuffs: ownBuffs(),
        characterConditionals: {
          punchlineStacks: elation.punchlineTakenIntoAccount(),
          certifiedBangerStacks: elation.certifiedBanger(me),
          talentCdBuff: modifiers.has(me, TALENT_CD_MODIFIER),
          facesOfElation: facesUp(),
          traceFuaElationDmg: false,
          traceSpdElation: box,
          e1Merrymake: e >= 1,
          e4TeammateCertifiedBangerStacks: teammatesCb(),
        },
      }),

      teammateState: (attacker: Member): TeammateState => {
        const isEmanator = emanatorOn(attacker.key)
        const cd = modifiers.has(attacker.key, TALENT_CD_MODIFIER)
        const buffs: InjectedBuff[] = [
          ...(isEmanator ? levelBuff('ELATION', emanatorDelta, 'team', 'Aeon Aha Emanator of Elation') : []),
          ...(cd ? levelBuff('CRIT_DMG', talentDelta, 'team', 'Aeon Aha Talent CRIT DMG') : []),
        ]
        return {
          ...(a2Dealing !== undefined && attacker.key === emanator && { extraHits: [a2Dealing] }),
          ...(buffs.length > 0 && { injectedBuffs: buffs }),
          characterConditionals: {
            emanatorElationBuff: isEmanator,
            talentCdBuff: cd,
            facesOfElation: facesUp(),
            elationSkillTrueDmg: false,
            e1Merrymake: e >= 1 && alive(),
          },
        }
      },

      onBattleStart: ({ techniques }) => {
        if (e >= 1) gainWish(E1_WISH)
        if (box && alive()) timeline.advance(me, A6_ADVANCE)
        if (techniques) elation.grantAhaExtraTurn({ fixedPunchline: TECHNIQUE_PUNCHLINE, source: me })
        if (e >= 6) warnOnce('e6-debt', 'warning', "Aeon Aha E6: the permanent 20% Elation Debt on every enemy is not modelled.")
      },
    }
  },
}
