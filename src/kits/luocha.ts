import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Luocha (1203), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1203`, kept as docs/kit-text/1203.txt) and his ability
 * config (`Config/ConfigAbility/Avatar/Avatar_Luocha_00_Ability.json`, in the datamine's `.gamedata-full`). Abundance, Imaginary, 100
 * energy, no buffed version. Fribbels file: `vendor/hsr-optimizer/src/lib/conditionals/character/1200/Luocha.ts`. Runs E0 to E3; E4 and
 * above stop with an error (NOT MODELLED below).
 *
 * Abilities
 * - Basic ATK (Thorns of the Abyss): +20 energy, +1 Skill Point, 100% of his ATK Imaginary to one enemy (110% at E3), toughness 30.
 *   Fribbels `BASIC` hit 0.
 * - Skill (Prayer of Abyss Flower): +30 energy, -1 Skill Point. Heals the target ally by 60% of his ATK + 800 (64% + 890 at E3), then
 *   1 Abyss Flower unless the Zone is up. Data order (`Skill02_Phase02`): the B1 dispel, E2's branch, `HealHP`, `ModifySPNew` (the
 *   energy), then `ByIsContainModifier HealHPArea` (the Zone) Failed -> `Passive01Modifier` (a flower). So no flower while the Zone is up.
 *   Target: the policy rule's `target` (an ally character); without one, the ally with the lowest HP ratio (the same pick as the
 *   automatic trigger below; a reading, design question LU-D1 in the report).
 * - Automatic Skill (the Skill text's second sentence). Data: `PassiveSkill01` puts `MAvatar_Luocha_00_Passive01_QuickHealthHP` on him.
 *   On `OnListenHPChange` with a negative change (`ByCompareParamValue Less 0`) of ANY unit that is not a battle event (enemies are not
 *   excluded), when he holds no `Passive01_HealHPCD` and is not crowd-controlled (`STAT_CTRL` / `DisableAction`): if the ally with the
 *   lowest HP ratio (`ByIsPropertyValueMinOrMax HPRatio` over `AllTeammate` + himself, HP above 0) is at 50% or less (`Skill02[2]`), the
 *   Skill is inserted (`TurnInsertAbility Skill02_InsertAbility`, priority AvatarHealOthers). When it runs it picks the lowest-HP-ratio
 *   ally again; if that ally is at 50% or less it adds the cooldown (`HealHPCD`, LifeTime `Skill02[3]` = 2, `LifeStepMoment
 *   ModifierPhase1End`: counted at the START of his turns) and runs the same `Skill02_Phase02` on it (heal, E2, energy, flower); else
 *   nothing and no cooldown. Built: any ally's HP loss (`hpLost`, damage or HP spent) or any enemy's HP loss (`enemyHpChanged`) checks
 *   the condition; a met check queues the insert, which runs after the action or enemy attack in progress (when the outermost action
 *   ends, `enemyAttackDone`, or the turn ends; at once outside any turn and action), as Phainon's and Fu Xuan's inserts do. It is an
 *   action of his (`performAction(me, 'auto_skill', 'skill')`), aimed at the ally (`targetAlly`), with no Skill Point.
 * - Ultimate (Death Wish): costs 100, +5 energy. 200% of his ATK Imaginary to all enemies (216% at E5), toughness 60 on each, then 1
 *   Abyss Flower unless the Zone is up (data: the flower check comes before the damage; the Zone, if the flower completes it, is an
 *   insert after the Ultimate). "Removes 1 buff from all enemies": NOT MODELLED. Fribbels `ULT` hit 0.
 * - Talent (Cycle of Life): at 2 Abyss Flowers (`MaxLayer 2`) the flowers are spent and the Zone is deployed by an inserted ability
 *   (`Passive01_InsertAbility`, priority AvatarBuffSelf; it runs after the action that gave the second flower, like the automatic Skill;
 *   when he is crowd-controlled it waits, `DisableActionInsertMark`). The Zone (`MAvatar_Luocha_00_Passive01_HealHPArea` on him, LifeTime
 *   `SkillP01[2]` = 2, no `LifeStepMoment`: counted at the END of his turns, the deploying turn not counted, the engine's default as for
 *   Fu Xuan's Matrix) lasts 2 of his turns and ends when he is knocked down. While it is up, after every attack of an ally (`OnAfterAttack`
 *   of `Passive01_HealHP` on every teammate, `Passive01_HealHPSelf` on him), the attacker is healed by 18% of his ATK + 240 (19.2% + 267 at
 *   E5): here every action of an ally (a character or a memosprite) that hits an enemy (`actionUsed.expectedEnemiesHit > 0`). Fribbels
 *   `TALENT_HEAL` hit 0.
 * - Technique (Mercy of a Fool): with the member's `technique` on (K31), 2 flowers when wave 1 is entered (`SkillMazeInLevel`
 *   `OnEnterBattle` `ByCompareWaveCount 1`, `LayerAddWhenStack 2`), so the Zone is deployed at battle entry (`insertAtBattleStart`).
 * - Traces: B1 Cleansing Revival (the Skill, manual or automatic, dispels 1 debuff from its target first, `DispelStatus` LastAdded): an
 *   enemy Crowd Control the target holds is removed (`Battle.removeEnemyCrowdControl`: the Monte Carlo's Imprisonment; the delay stays).
 *   B2 Sanctified (`PointB2` [0.07, 93]): with the Zone up, every ally other than the attacker is also healed by 7% of his ATK + 93 per
 *   attack (`ModifierOwnerEntityAllTeammate`). B3 Through the Valley (`M_Luocha_SkillTree03` `StackStatusResistance STAT_CTRL` 0.7):
 *   his Crowd Control RES +70% (`Battle.addCrowdControlRes`, read by the Monte Carlo's Imprisonment roll). All three follow the member's
 *   traces (`levelsModelled.majorTraces` [1, 2, 3]).
 * - E1: while the Zone is up all allies' ATK +20%: Fribbels' `fieldActive` switch (team ATK% from E1), given as the live Zone state as
 *   attacker and as teammate. E2: when the Skill (manual or automatic) heals an ally under 50% HP (`ByCompareHPRatio Less 0.5`), that heal
 *   has +30% Outgoing Healing (`Skill02_AddHealRatio`, removed after one heal); at 50% or more the ally gets a Shield of 18% of his ATK +
 *   240 (`ShieldByCasterAttack`) for 2 turns (the ally's own, counted at the end of its turns). E3: Skill +2, Basic ATK +1 levels.
 *
 * Pricing. Damage: Fribbels' `BASIC` and `ULT` hits (K11). Heals: Fribbels prices the Skill heal (`SKILL_HEAL`) and the Zone heal
 * (`TALENT_HEAL`) at its own level for the eidolon (Skill Lv10, Lv12 from E3; Talent Lv10, Lv12 from E5), which is the maximum level the
 * level table gives (K15). A heal of his is `(pct x ATK + flat) x m`, where ATK is the kernel's (`combatStats`) and `m` is the kernel's own
 * multiplier for that heal hit in the same state: its amount over its base at the maximum level (Fribbels: `(1 + OHB) x (1 + heal
 * boost)`). So a member below the maximum level is priced with the level's percentage and flat value (`levelsOf`), and Sanctified (no
 * Fribbels hit) with the Zone heal's multiplier. E2's +30% is added to the Outgoing Healing inside that multiplier: `m x (1 + OHB + 0.3) /
 * (1 + OHB)`, OHB from the kernel's stats.
 *
 * Toughness (K7): Basic ATK 30 on the target, Ultimate 60 on every enemy (kit text "toughness a/b/c"; Fribbels 10 / 20 in its units).
 *
 * IN-GAME CHECK notes (also in docs/in-game-checks.md "Luocha"):
 * - LU-1: the automatic Skill gives him 30 energy x ERR and an Abyss Flower like the manual one (the data runs the same `Skill02_Phase02`
 *   with `ModifySPNew AddRatio 1`; whose `SPBase` that ratio reads inside the inserted ability is not settled by the data).
 * - LU-2: the automatic Skill's check runs on any enemy losing HP too (data: the listener excludes only battle events), so an ally
 *   already at 50% or less when the cooldown ends is healed after the next hit on an enemy, not only after the next HP loss of an ally.
 * - LU-3: the Zone lasts through his next 2 turns after it is deployed and ends at the end of the second (a deploy inside his own turn not
 *   counted); the automatic Skill's 2-turn cooldown ends at the start of his 2nd turn after the trigger.
 * - LU-4: the Zone heals once per attack (an ability that hits enemies), not per enemy hit; a memosprite's attack heals the memosprite.
 * - LU-5: "allies" for the automatic Skill's pick, the default Skill target and Sanctified include memosprites on the field (`AllTeammate`).
 * - LU-6: the automatic Skill counts as using his Skill for other effects: here it is an action of kind 'skill' (equipment or a
 *   teammate's kit that reacts to a Skill sees it; none of his own gear does). If the game does not count it, other units' Skill
 *   reactions to it are extra.
 *
 * NOT MODELLED:
 * - E4 and above (E4's Weaken on enemies in the Zone needs an engine primitive for enemy DMG dealt; E6's RES reduction): the kit refuses.
 * - The Ultimate's buff removal on enemies (stage buffs are not dispellable objects in NouSR).
 * - Ties for the lowest HP ratio are broken by position (the game picks at random among them).
 * - An E2 Shield on a memosprite with no turns of its own never expires.
 */

const MAX_ENERGY = 100
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5

const TOUGHNESS_BASIC = 30
/** In-game hits (`HitPart.hitSplit`: the opt-in Monte Carlo crit draw only; review fixes 2026-12-11, from the ability data's HitSplitRatio in `Skill01_Phase02`): Basic ATK 0.3 / 0.3 / 0.4. */
const BASIC_SPLIT = [0.3, 0.3, 0.4] as const
const TOUGHNESS_ULT = 60

/** `Skill02[2]`: the automatic Skill fires for an ally at this HP ratio or lower. */
const LOW_HP_RATIO = 0.5
/** `Skill02[3]`: turns of the automatic Skill's cooldown (counted at the start of his turns). */
const AUTO_COOLDOWN_TURNS = 2
/** `SkillP01[0]` / `MaxLayer 2`: Abyss Flowers that deploy the Zone. */
const FLOWERS_FOR_ZONE = 2
/** `SkillP01[2]`: the Zone's turns (counted at the end of his turns). */
const ZONE_TURNS = 2
/** B2 Sanctified (`PointB2` ParamList). */
const SANCTIFIED = { pct: 0.07, flat: 93 }
/** B3 Through the Valley (`PointB3` [0.7]): his Crowd Control RES. */
const B3_CC_RES = 0.7
/** E2 (`AvatarRankConfig` 120302: [0.3, 0.18, 240, 2]). */
const E2_HEAL_BOOST = 0.3
const E2_SHIELD = { pct: 0.18, flat: 240 }
const E2_SHIELD_TURNS = 2

const EPSILON = 1e-9

export const ZONE_MODIFIER = 'luocha.zone'
export const AUTO_COOLDOWN_MODIFIER = 'luocha.auto_skill_cooldown'
export const E2_SHIELD_KEY = 'luocha.e2_shield'

/** Ability numbers by eidolon, from the in-game Lv lines (E3: Skill +2 and Basic ATK +1 levels; E5: Ultimate and Talent +2). */
export function luochaScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e3 ? 1.1 : 1.0,
    skillHeal: e3 ? { pct: 0.64, flat: 890 } : { pct: 0.6, flat: 800 },
    ult: e5 ? 2.16 : 2.0,
    zoneHeal: e5 ? { pct: 0.192, flat: 267 } : { pct: 0.18, flat: 240 },
  }
}

export const Luocha: Kit = {
  characterId: '1203',
  path: 'Abundance',
  element: 'Imaginary',
  maxEnergy: MAX_ENERGY,
  // AvatarConfigEnhanced has no buffed version of him (kit-text.mjs names none).
  abilityVersions: [0],
  // Basic ATK and Ultimate multiples scale by the table's ratio; the Skill and Talent heals take the level's percentage and flat value.
  // B1 (dispel) and B3 (Crowd Control RES) act only in the Monte Carlo's Imprisonment draw; B2 Sanctified in every run.
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const modifiers = timeline.modifiers
    const me = self.key
    const e = self.eidolon
    if (e >= 4) {
      throw new Error(
        `NOT MODELLED: Luocha E${e} (E4's Weaken on enemies while the Zone is up needs an engine primitive for enemy DMG dealt; E6's ` +
          'RES reduction after the Ultimate). The kit runs E0 to E3.',
      )
    }

    const lv = levelsOf(self)
    /** Fribbels' numbers (the maximum level for the eidolon) and the member's own. */
    const max = luochaScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '120301', 0),
      ult: max.ult * lv.ratio('ult', '120303', 0),
      skillHeal: { pct: max.skillHeal.pct * lv.ratio('skill', '120302', 0), flat: max.skillHeal.flat * lv.ratio('skill', '120302', 1) },
      zoneHeal: { pct: max.zoneHeal.pct * lv.ratio('talent', '120304', 1), flat: max.zoneHeal.flat * lv.ratio('talent', '120304', 3) },
    }
    const sanctified = lv.major(2)
    const cleansing = lv.major(1)
    if (lv.major(3)) battle.addCrowdControlRes(me, 'luocha.b3', B3_CC_RES)

    let flowers = 0
    let zonePending = false
    let autoPending = false
    let resolving = false
    /** Actions in progress (nested ones included): inserts wait for the outermost to end. */
    let actionDepth = 0

    const alive = (unit: UnitId) => party.has(unit) && !party.get(unit).downed
    const zoneUp = () => modifiers.has(me, ZONE_MODIFIER)
    const cooldownUp = () => modifiers.has(me, AUTO_COOLDOWN_MODIFIER)
    /** He cannot act: knocked down, or Imprisoned (the data's `STAT_CTRL` / `DisableAction` checks). */
    // Departed (Phainon's transformation, `Battle.setDeparted`): MuteEntityAction, so no insert either (READING DEP-1, review-fixes E1).
    const disabled = () => !alive(me) || battle.isImprisoned(me) || battle.isDeparted(me)

    /** Every ally: the party's characters and the memosprites on the field (IN-GAME CHECK LU-5). */
    const allies = (): UnitId[] => battle.members.flatMap((m) => [m.key, ...battle.memospritesOf(m.key)]).filter(alive)
    const hpRatio = (unit: UnitId) => party.get(unit).hp / party.get(unit).maxHp
    /** The ally with the lowest HP ratio (first by position on a tie), or undefined when none is standing. */
    const lowestAlly = (): UnitId | undefined => {
      let best: UnitId | undefined
      for (const unit of allies()) if (best === undefined || hpRatio(unit) < hpRatio(best) - EPSILON) best = unit
      return best
    }

    // ---------------------------------------------------------------- heals priced by the kernel

    /** The kernel's multiplier on one of his heal hits now: its amount over the hit's base at Fribbels' level. */
    const healMultiplier = (ability: 'SKILL_HEAL' | 'TALENT_HEAL', atk: number): number => {
      const at = ability === 'SKILL_HEAL' ? max.skillHeal : max.zoneHeal
      return battle.healAmount(me, ability) / (at.pct * atk + at.flat)
    }

    /** `Skill02_Phase02` on `target`: E2's branch, the heal, the energy, a flower when the Zone is down. Inside an action of his. */
    const skillEffect = (target: UnitId) => {
      // B1 first (`PointB1` DispelStatus 1, LastAdded, on the target).
      if (cleansing) battle.removeEnemyCrowdControl(target)
      const atk = battle.combatStats(me).ATK
      let m = healMultiplier('SKILL_HEAL', atk)
      if (e >= 2) {
        if (hpRatio(target) < LOW_HP_RATIO - EPSILON) {
          const ohb = battle.combatStats(me).OHB
          m = (m * (1 + ohb + E2_HEAL_BOOST)) / (1 + ohb)
        } else {
          party.setShield(target, E2_SHIELD_KEY, E2_SHIELD.pct * atk + E2_SHIELD.flat, me)
          modifiers.apply({ id: E2_SHIELD_KEY, target, source: me, duration: { turns: E2_SHIELD_TURNS, tick: 'turnEnd' } })
        }
      }
      party.heal(target, (s.skillHeal.pct * atk + s.skillHeal.flat) * m, me)
      party.gainEnergy(me, SKILL_ENERGY)
      if (!zoneUp()) addFlower()
    }

    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === E2_SHIELD_KEY && modifier.source === me && party.has(modifier.target)) party.setShield(modifier.target, E2_SHIELD_KEY, 0, me)
    })

    // ---------------------------------------------------------------- Abyss Flower and the Zone

    function addFlower(): void {
      flowers = Math.min(FLOWERS_FOR_ZONE, flowers + 1)
      if (flowers >= FLOWERS_FOR_ZONE) queue('zone')
    }

    const deployZone = () => {
      flowers = 0
      modifiers.apply({ id: ZONE_MODIFIER, target: me, source: me, duration: { turns: ZONE_TURNS, tick: 'turnEnd' } })
    }

    /** The Zone heals after each attack of an ally (LU-4): the attacker, and with B2 every other ally. */
    const zoneHeal = (attacker: UnitId) => {
      const atk = battle.combatStats(me).ATK
      const m = healMultiplier('TALENT_HEAL', atk)
      party.heal(attacker, (s.zoneHeal.pct * atk + s.zoneHeal.flat) * m, me)
      if (!sanctified) return
      for (const other of allies()) if (other !== attacker) party.heal(other, (SANCTIFIED.pct * atk + SANCTIFIED.flat) * m, me)
    }

    // ---------------------------------------------------------------- inserted abilities: the automatic Skill and the Zone

    const idle = () => timeline.activeTurn === undefined && battle.actionSerialInProgress === undefined

    function queue(what: 'auto' | 'zone'): void {
      if (what === 'auto') autoPending = true
      else zonePending = true
      if (idle()) resolve()
    }

    /** The automatic Skill's condition (data: no cooldown, he can act, the lowest-HP-ratio ally at 50% or less). */
    const autoDue = () => {
      if (disabled() || cooldownUp()) return undefined
      const target = lowestAlly()
      return target !== undefined && hpRatio(target) <= LOW_HP_RATIO + EPSILON ? target : undefined
    }

    const check = () => {
      if (!autoPending && autoDue() !== undefined) queue('auto')
    }

    function resolve(): void {
      if (resolving) return
      resolving = true
      try {
        if (autoPending) {
          autoPending = false
          const target = autoDue()
          if (target !== undefined) {
            modifiers.apply({ id: AUTO_COOLDOWN_MODIFIER, target: me, source: me, duration: { turns: AUTO_COOLDOWN_TURNS, tick: 'turnStart' } })
            battle.performAction(me, 'auto_skill', 'skill', () => {
              battle.targetAlly(me, target)
              skillEffect(target)
            })
          }
        }
        // The Zone's insert waits while he is crowd-controlled (`DisableActionInsertMark`); knocked down, the flowers are gone.
        if (zonePending && !disabled()) {
          zonePending = false
          deployZone()
        }
      } finally {
        resolving = false
      }
    }

    timeline.bus.on('hpLost', () => check())
    timeline.bus.on('enemyHpChanged', ({ before, after }) => {
      if (after < before) check()
    })

    timeline.bus.on('actionStarted', () => {
      actionDepth += 1
    })
    timeline.bus.on('actionUsed', (action) => {
      if (zoneUp() && alive(me) && battle.isAlly(action.actor) && action.expectedEnemiesHit > 0 && alive(action.actor)) zoneHeal(action.actor)
    })
    // The inserts come after the action has fully resolved, other units' reactions to it included (a low priority, as Herta's
    // Follow-Up): every listener at the default priority has seen the action before his inserted ability starts.
    timeline.bus.on('actionUsed', () => {
      actionDepth = Math.max(0, actionDepth - 1)
      if (actionDepth === 0) resolve()
    }, { priority: -10 })
    timeline.bus.on('enemyAttackDone', () => {
      if (actionDepth === 0) resolve()
    })
    timeline.bus.on('turnEnd', () => resolve())
    // Departed: an automatic Skill triggered while he is away is dropped (READING DEP-1), the next HP loss checks again. His Zone insert
    // cannot be pending then: his flowers come only from his own actions, which a departed unit does not take.

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit !== me) return
      // "When Luocha is knocked down, the Zone will be dispelled"; the flowers and any queued insert go with him.
      modifiers.remove(me, ZONE_MODIFIER)
      flowers = 0
      zonePending = false
      autoPending = false
    })

    // ---------------------------------------------------------------- the kit

    const checkTarget = (target: string | undefined): UnitId => {
      if (target === undefined) {
        const pick = lowestAlly()
        if (pick === undefined) throw new Error(`${me}'s Skill has no ally to heal`)
        return pick
      }
      if (!battle.isAlly(target)) throw new Error(`${me}'s Skill target "${target}" is not an ally`)
      if (!alive(target)) throw new Error(`${me}'s Skill target "${target}" is downed`)
      return target
    }

    const kernelState = () => ({ fieldActive: zoneUp(), e6ResReduction: false })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC, hitSplit: BASIC_SPLIT }] })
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
              skillEffect(ally)
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, party.get(me).energy - MAX_ENERGY)
              // Data order (`Skill03_Phase02`): the buff removal (not modelled), the flower, then the damage; the Zone's insert after.
              if (!zoneUp()) addFlower()
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              party.gainEnergy(me, ULT_ENERGY)
            }),
        },
      },

      quantities: {
        abyss_flower: () => flowers,
        zone: () => zoneUp(),
        zone_turns_left: () => modifiers.get(me, ZONE_MODIFIER)?.turnsLeft ?? 0,
        auto_skill_ready: () => !cooldownUp(),
        lowest_hp_ratio: () => {
          const unit = lowestAlly()
          return unit === undefined ? 0 : hpRatio(unit)
        },
      },

      attackerState: () => ({ characterConditionals: kernelState() }),
      teammateState: (): TeammateState => ({ characterConditionals: kernelState() }),

      onBattleStart: ({ techniques }) => {
        // Technique: 2 flowers on entering wave 1, so the Zone's insert runs at battle entry.
        if (techniques) {
          battle.insertAtBattleStart(() => {
            if (!disabled()) deployZone()
          })
        }
      },
    }
  },
}
