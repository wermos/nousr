import { certain } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Gallagher (game id 1301, ability version 0; the original kit is the only one), local fork 2026-12-10. Sources: the 4.7 in-game text
 * (`node tools/gamedata/kit-text.mjs 1301 <.gamedata-merged>`, kept in docs/kit-text/1301.txt), his ability config
 * (`Config/ConfigAbility/Avatar/Avatar_Gallagher_00_Ability.json` in the datamine), the level table data/levels/1301.json
 * (`node tools/gamedata/level-tables.mjs 1301`) and Fribbels' `Gallagher.ts` (vendor/hsr-optimizer/src/lib/conditionals/character/
 * 1300/Gallagher.ts), whose numbers and switches the kit reuses. Abundance, Fire, 110 energy.
 *
 * Abilities (numbers at the maximum level for his eidolon; E3 Skill +2 / Basic ATK +1, E5 Ultimate +2 / Talent +2, as Fribbels'
 * `SKILL_BASIC_3_ULT_TALENT_5`; below the maximum see "Levels")
 * - Basic ATK (Corkage Fee, 130101): +20 energy, +1 Skill Point, 100% ATK Fire to one enemy (E3: 110%), toughness 30 (internal units;
 *   Fribbels 10). Config: two hits of 50% each, priced as Fribbels' one `BASIC` hit 0 (`basicEnhanced` false).
 * - Nectar Blitz (130108, the Enhanced Basic ATK): +20 energy, +1 Skill Point, 250% ATK Fire to one enemy (E3: 275%), toughness 90, then
 *   the target's ATK -15% (E3: 16%) for 2 turns (`MWAvatar_Gallagher_00_Skill11_AttackDownModifier`, `AttackAddedRatio`, a debuff on
 *   the enemy, `ATK_DOWN_MODIFIER`). Config: three hits 25 / 15 / 60%, priced as Fribbels' `BASIC` hit 0 with `basicEnhanced` true. It
 *   is a Basic ATK (action kind 'basic'): the Basic ATK button is mapped to it (`SetControlSkillMapping Skill11`) from the Ultimate until
 *   it is used (`MAvatar_Gallagher_00_NormalAttckAlter_Enable`, removed `OnAfterSkillUse` of Skill11), so the kit's `basic` action IS
 *   Nectar Blitz while it is enhanced (`nectar_blitz` quantity). A second Ultimate before it is used does not stack it (Stacking Refresh).
 * - Skill (Special Brew, 130102): +30 energy, -1 Skill Point, heals one ally for 1,600 (E3: 1,768), a flat amount: Fribbels' `SKILL_HEAL`
 *   (its Outgoing Healing included), read with `Battle.healAmount`. Target: the policy rule's `target` (a member or a memosprite on the
 *   field); without one, the ally on the field with the lowest HP share (party order on a tie; reading GA-T, design question).
 * - Ultimate (Champagne Etiquette, 130103): costs 110, +5 energy. In the config's order: Besotted on all enemies for 2 turns (E4 +1,
 *   `Rank04_AddLifeTime`), then 150% ATK Fire to all enemies (E5: 165%), toughness 60 each, then the next Basic ATK is Nectar Blitz, then
 *   (B2) his action is advanced 100%. Besotted lands before the damage, so a break by the Ultimate itself is priced with it.
 * - Talent (Tipsy Tussle, 130104): Besotted (`MWAvatar_Gallagher_00_Skill03_DeBuffModifier`, a debuff on the enemy, `BESOTTED_MODIFIER`,
 *   counted on the enemy's turns at their ends, `RemoveWhenCasterDead`):
 *   - "receive 12% more Break DMG" (E5: 13.2%): `OnBeforeBeingHitAll` + `ByAttackType ElementDamage` -> `Defender_AllDamageTypeTakenRatio`.
 *     Fribbels' `targetBesotted` (Vulnerability on BREAK damage, full team), given per enemy: on against an enemy that holds Besotted, for
 *     every attacker (his own requests too). Every Break DMG the engine prices is the kernel's `BREAK` against that enemy (a Weakness
 *     Break, a layer break, Ruan Mei's Talent / Thanatoplum Break DMG), so all of them see it.
 *   - "Every time a Besotted target gets attacked by an ally, the attacking ally's HP is restored by 640" (E5: 707.2): `OnAfterBeingAttacked`
 *     with the attacker on TeamLight -> `HealHP` on the attacker. Per enemy per attack (ability use): the kit heals after each ally action
 *     (`actionUsed`) that attacked, once per enemy that held Besotted when it was hit, times the chance it was hit (`hitChance`, expected
 *     value) and the chance it held Besotted. Amount: Fribbels' `TALENT_HEAL` (flat x (1 + Outgoing Healing)). The attacking ally is the
 *     entity that dealt the hit (`ParamEntity`): the memosprite an attack names (`AttackSpec.dealtBy`: the Trailblazer (Remembrance)'s
 *     Ultimate is Mem's attack, priced as hers; framework review GA #13), else the action's actor (a memosprite acting heals itself); a
 *     summon or battle event (no HP) gets nothing. Break DMG and flat amounts are not attacks.
 * - Technique (Artisan Elixir): with his technique on (K31), at battle entry, wave 1 only (`ByCompareWaveCount Equal 1` and
 *   `ByIsMazeSkillAffectCurrentWave`): Besotted on all enemies for 2 turns and 50% ATK Fire to each enemy (AttackType Maze, no Toughness in
 *   the config), dealt by `Battle.techniqueAttack` after every battle-start effect. Fribbels has no Technique hit: priced per 100% ATK on his
 *   plain Basic ATK request (`BASIC` hit 0, as the Trailblazer (Remembrance)'s Technique is; Basic ATK DMG bonuses would wrongly apply,
 *   none in his kit).
 * - Traces: Novel Concoction (B1, Outgoing Healing +50% of Break Effect, at most 75%: Fribbels' `breakEffectToOhbBoost`), Organic Yeast
 *   (B2, the 100% advance after the Ultimate), Bottoms Up (B3: Nectar Blitz on a Besotted enemy heals every ally on the field, Gallagher
 *   included, with the Talent's heal instead of the attacker alone: `Retarget AllLightTeam` -> `HealHP`). Minor traces: the kernel's.
 * - E1: at the battle's first wave, +20 energy (ERR-scaled, IN-GAME CHECK GA-C2) and Effect RES +50% for the rest of the battle (Fribbels'
 *   `e1ResBuff`). E2: the Skill's target gets Effect RES +30% for 2 of its turns (`E2_RES_MODIFIER`, Fribbels' `e2ResBuff`, given to the
 *   holder); its dispel of 1 debuff (before the RES, `DispelStatus` LastAdded) removes an enemy Crowd Control the target holds
 *   (`Battle.removeEnemyCrowdControl`: the Monte Carlo's Imprisonment, `--random-draw ally-cc`; the delay stays). E4: Besotted from the Ultimate +1 turn. E6: Break Effect +20% and Weakness
 *   Break Efficiency +20% (Fribbels' `e6BeBuff`; the battle multiplies his toughness by 1 + the kernel's `breakEfficiency`, K7).
 *
 * Levels (K15, K15a): every ability and the three major traces follow the member's levels. Multiples scale by the table's ratio (Basic ATK
 * 130101 [0], Nectar Blitz 130108 [0], Ultimate 130103 [0]); the heals by the ratio of their flat amount (Skill 130102 [0], Talent 130104
 * [1]) on the kernel's maximum-level heal; Besotted's Break DMG taken by injecting the difference (Talent 130104 [0], VULNERABILITY on
 * BREAK damage) where Fribbels' switch is on. B1 locked turns `breakEffectToOhbBoost` off; B2 and B3 locked drop the advance / team heal.
 *
 * Fribbels' switches are always given live: own requests `basicEnhanced`, `breakEffectToOhbBoost`, `e1ResBuff`, `e2ResBuff` (he holds
 * E2's buff), `e6BeBuff`, `targetBesotted`; a teammate's `targetBesotted` and `e2ResBuff` (the attacker holds E2's buff). `healAbility`
 * (a menu for which heal the optimizer sorts by) changes no hit and is left at Fribbels' default.
 *
 * IN-GAME CHECK notes (readings the text and the decoded data do not settle; ids GA-C*):
 * - GA-C1: Besotted's 2 turns (3 at E4) count on each enemy's own turns at their ends, the turn of the application not counted.
 * - GA-C2: E1's 20 energy (`ModifySPNew AddValue`) is scaled by Energy Regeneration Rate.
 * - GA-C3: the Talent heals once per enemy per ability use (`OnAfterBeingAttacked`), so an AoE on 5 Besotted enemies heals the attacker 5
 *   times; a follow-up is its own ability use.
 * - GA-C4: Bottoms Up heals each ally once per Besotted enemy Nectar Blitz hits (one: it is single target), Gallagher included.
 * - GA-C5: Nectar Blitz's ATK reduction lands on the main target after the damage, also when the target was defeated by it (then nothing).
 * - GA-T (design question): the Skill without a policy `target` heals the ally on the field with the lowest HP share.
 *
 * NOT MODELLED:
 * - Nectar Blitz's ATK -15% / -16% on the enemy's damage: the enemy deals damage from its profile's fixed ATK (as Silver Wolf's ATK Bug).
 *   The debuff is on the enemy (debuff counts see it) and does nothing else (design question GA-ATK).
 * - Besotted on Super Break DMG and on the break damage over time (Burn, ...): the engine prices neither.
 * - The Talent heal for the Technique's hit (an attack outside any action; allies are at full HP at battle entry anyway).
 * - The Technique's overworld hit Toughness (the generic "Attack" 130106) and its Simulated / Divergent Universe effects.
 */

const MAX_ENERGY = 110
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const E1_ENERGY = 20

const TOUGHNESS_BASIC = 30
const TOUGHNESS_NECTAR_BLITZ = 90
/** In-game hits (`HitPart.hitSplit`: the opt-in Monte Carlo crit draw only; review fixes 2026-12-11, from the ability data's HitSplitRatio in `Skill01_Phase02`): Basic ATK 0.5 / 0.5. */
const BASIC_SPLIT = [0.5, 0.5] as const
/** In-game hits (`HitPart.hitSplit`: the opt-in Monte Carlo crit draw only; review fixes 2026-12-11, from the ability data's HitSplitRatio in `Skill11_Phase02`): Nectar Blitz 0.25 / 0.15 / 0.6. */
const NECTAR_BLITZ_SPLIT = [0.25, 0.15, 0.6] as const
const TOUGHNESS_ULT = 60

/** Besotted from the Ultimate and the Technique (130103 [1]); E4 +1 (Rank04). Nectar Blitz's ATK reduction (130108 [2]). E2's buff. */
const BESOTTED_TURNS = 2
const E4_EXTRA_TURNS = 1
const TECHNIQUE_BESOTTED_TURNS = 2
const ATK_DOWN_TURNS = 2
const E2_RES_TURNS = 2
/** Organic Yeast: the Ultimate advances him 100% (`ModifyActionDelay AddNormalizedValue -1`). */
const B2_ADVANCE = 1
/** The Technique's damage: 50% ATK to each enemy. */
const TECHNIQUE_ATK = 0.5

export const BESOTTED_MODIFIER = 'gallagher.besotted'
export const ATK_DOWN_MODIFIER = 'gallagher.nectar_blitz_atk_down'
export const E2_RES_MODIFIER = 'gallagher.e2_effect_res'
/** The action name of Nectar Blitz in the log (its kind is 'basic'). */
export const NECTAR_BLITZ = 'nectar_blitz'

/** Ability numbers by eidolon at the maximum levels, from the in-game Lv6 / Lv7 (Basic ATK) and Lv10 / Lv12 lines. */
export function gallagherScalings(eidolon: number) {
  const e3 = eidolon >= 3 // Skill +2, Basic ATK +1
  const e5 = eidolon >= 5 // Ultimate +2, Talent +2
  return {
    basic: e3 ? 1.1 : 1.0,
    nectarBlitz: e3 ? 2.75 : 2.5,
    atkDown: e3 ? 0.16 : 0.15,
    skillHeal: e3 ? 1768 : 1600,
    ult: e5 ? 1.65 : 1.5,
    besottedBreakTaken: e5 ? 0.132 : 0.12,
    talentHeal: e5 ? 707.2 : 640,
    besottedTurns: BESOTTED_TURNS + (eidolon >= 4 ? E4_EXTRA_TURNS : 0),
  }
}

export const Gallagher: Kit = {
  characterId: '1301',
  path: 'Abundance',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  // Fribbels has no buffed version of him: only the original kit (K13).
  abilityVersions: [0],
  // Ability levels and major traces (K15, K15a): every ability, and Novel Concoction (B1), Organic Yeast (B2), Bottoms Up (B3).
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const s = gallagherScalings(e)
    const lv = levelsOf(self)
    const basicMultiple = s.basic * lv.ratio('basic', '130101', 0)
    const nectarMultiple = s.nectarBlitz * lv.ratio('basic', '130108', 0)
    const ultMultiple = s.ult * lv.ratio('ult', '130103', 0)
    const skillHealRatio = lv.ratio('skill', '130102', 0)
    const talentHealRatio = lv.ratio('talent', '130104', 1)
    const besottedDelta = lv.delta('talent', '130104', 0)
    const novelConcoction = lv.major(1)
    const organicYeast = lv.major(2)
    const bottomsUp = lv.major(3)

    /** The next Basic ATK is Nectar Blitz (`MAvatar_Gallagher_00_NormalAttckAlter_Enable`). */
    let enhanced = false

    const alive = () => !party.get(me).downed
    const besottedOn = (enemy: UnitId) => certain(battle.presence(enemy, BESOTTED_MODIFIER))
    const holdsE2 = (unit: UnitId) => e >= 2 && modifiers.has(unit, E2_RES_MODIFIER)

    /** Every ally on the field that can be healed: the characters not downed and their memosprites. */
    const alliesOnField = (): UnitId[] =>
      battle.members.flatMap((m) => (party.get(m.key).downed ? [] : [m.key, ...battle.memospritesOf(m.key).filter((id) => party.has(id))]))

    const besot = (enemy: UnitId, turns: number) =>
      battle.applyDebuff({ id: BESOTTED_MODIFIER, target: enemy, source: me, duration: { turns, tick: 'turnEnd' } })

    // RemoveWhenCasterDead: Besotted leaves every enemy when he is downed.
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit !== me) return
      for (const enemy of battle.enemies.ids) modifiers.remove(enemy, BESOTTED_MODIFIER)
    })

    // ---------------------------------------------------------------- Talent: heals for attacking Besotted enemies
    /**
     * Per action in progress (serial) and attacking entity (the attack's `dealtBy` memosprite, or '' for the action's actor): each Besotted
     * enemy its attacks hit, with the chance it held Besotted then.
     */
    const besottedHits = new Map<number, Map<UnitId, Map<UnitId, number>>>()
    timeline.bus.on('damageDealt', (hit) => {
      const serial = battle.actionSerialInProgress
      // Break DMG and flat amounts are not attacks; an attack outside any action (a Technique hit) is not counted (header).
      if (serial === undefined || hit.kind !== undefined || hit.ability === 'BREAK' || !(hit.chance > 0)) return
      const presence = battle.presence(hit.enemy, BESOTTED_MODIFIER)
      if (!(presence > 0)) return
      const byDealer = besottedHits.get(serial) ?? new Map<UnitId, Map<UnitId, number>>()
      const dealer = battle.attackInProgress?.dealtBy ?? ''
      const seen = byDealer.get(dealer) ?? new Map<UnitId, number>()
      seen.set(hit.enemy, Math.max(seen.get(hit.enemy) ?? 0, presence))
      byDealer.set(dealer, seen)
      besottedHits.set(serial, byDealer)
    })
    timeline.bus.on('actionUsed', (action) => {
      const byDealer = besottedHits.get(action.serial)
      if (byDealer === undefined) return
      besottedHits.delete(action.serial)
      if (!alive()) return
      for (const [dealer, seen] of byDealer) {
        // Expected number of Besotted enemies this entity's attacks hit (each: chance hit x chance Besotted).
        let count = 0
        for (const [enemy, presence] of seen) count += (action.hitChance[enemy] ?? 0) * presence
        if (!(count > 0)) continue
        const heal = battle.healAmount(me, 'TALENT_HEAL') * talentHealRatio
        const attacker = dealer === '' ? action.actor : dealer
        // Bottoms Up: Nectar Blitz on a Besotted enemy heals every ally instead of the attacker alone.
        const everyone = bottomsUp && attacker === me && action.action === NECTAR_BLITZ
        const targets = everyone ? alliesOnField() : [attacker]
        for (const unit of targets) {
          if (!party.has(unit) || party.get(unit).downed) continue
          party.heal(unit, heal * count, me)
        }
      }
    })

    // ---------------------------------------------------------------- actions
    const pickTarget = (target: string | undefined): UnitId => {
      if (target !== undefined) {
        if (!party.has(target) || party.get(target).downed) throw new Error(`${me}'s Skill target "${target}" is not an ally on the field`)
        return target
      }
      // GA-T: the ally on the field with the lowest HP share; party order on a tie.
      let best: UnitId | undefined
      let bestShare = Infinity
      for (const unit of alliesOnField()) {
        const c = party.get(unit)
        const share = c.hp / c.maxHp
        if (share < bestShare - 1e-12) {
          best = unit
          bestShare = share
        }
      }
      if (best === undefined) throw new Error(`${me}'s Skill has no ally to heal`)
      return best
    }

    /** What he adds beyond Fribbels' switches: Besotted's Break DMG taken at the member's Talent level (K15a). */
    const injected = (enemy: UnitId): InjectedBuff[] =>
      besottedOn(enemy) ? levelBuff('VULNERABILITY', besottedDelta, 'team', 'Gallagher Besotted', { damageType: 'BREAK' }) : []

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => {
            if (!enhanced) {
              battle.performAction(me, 'basic', 'basic', () => {
                battle.gainSkillPoints(1)
                party.gainEnergy(me, BASIC_ENERGY)
                battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: basicMultiple, hit: 0, toughness: TOUGHNESS_BASIC, hitSplit: BASIC_SPLIT }] })
              })
              return
            }
            battle.performAction(me, NECTAR_BLITZ, 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              const target = battle.primary
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: nectarMultiple, hit: 0, toughness: TOUGHNESS_NECTAR_BLITZ, hitSplit: NECTAR_BLITZ_SPLIT }] })
              battle.applyDebuff({ id: ATK_DOWN_MODIFIER, target, source: me, duration: { turns: ATK_DOWN_TURNS, tick: 'turnEnd' } })
              // OnAfterSkillUse of Skill11 removes the enhancement; the body's pricing above still saw it.
              enhanced = false
            })
          },
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => {
            const ally = pickTarget(target)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.targetAlly(me, ally)
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              // E2 first (the config: dispel and Effect RES, then HealHP). The dispel frees an Imprisoned ally (`--random-draw ally-cc`).
              if (e >= 2) {
                battle.removeEnemyCrowdControl(ally)
                modifiers.apply({ id: E2_RES_MODIFIER, target: ally, source: me, duration: { turns: E2_RES_TURNS, tick: 'turnEnd' } })
              }
              party.heal(ally, battle.healAmount(me, 'SKILL_HEAL') * skillHealRatio, me)
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () => {
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              for (const enemy of battle.enemies.ids) besot(enemy, s.besottedTurns)
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: ultMultiple, hit: 0, toughness: TOUGHNESS_ULT }] })
              enhanced = true
              party.gainEnergy(me, ULT_ENERGY)
              if (organicYeast) timeline.advance(me, B2_ADVANCE)
            })
          },
        },
      },

      quantities: {
        /** The next Basic ATK is Nectar Blitz. */
        nectar_blitz: () => enhanced,
        /** Expected number of enemies on the field holding Besotted. */
        besotted_count: () => battle.enemies.ids.reduce((n, enemy) => n + battle.presence(enemy, BESOTTED_MODIFIER), 0),
        /** Turns left of Besotted on the primary target (0 without it). */
        besotted_turns: () => {
          if (battle.enemies.ids.length === 0) return 0
          return modifiers.get(battle.primary, BESOTTED_MODIFIER)?.turnsLeft ?? 0
        },
        /** The lowest HP share (HP / Max HP) of the allies on the field: the Skill's default target has it. */
        lowest_ally_hp_share: () => alliesOnField().reduce((low, unit) => Math.min(low, party.get(unit).hp / party.get(unit).maxHp), 1),
      },

      attackerState: (enemy) => {
        const buffs = injected(enemy)
        return {
          ...(buffs.length > 0 && { injectedBuffs: buffs }),
          characterConditionals: {
            basicEnhanced: enhanced,
            breakEffectToOhbBoost: novelConcoction,
            e1ResBuff: e >= 1,
            e2ResBuff: holdsE2(me),
            e6BeBuff: e >= 6,
            targetBesotted: besottedOn(enemy),
          },
        }
      },

      teammateState: (attacker: Member, enemy: UnitId): TeammateState => {
        const buffs = injected(enemy)
        return {
          ...(buffs.length > 0 && { injectedBuffs: buffs }),
          characterConditionals: {
            targetBesotted: besottedOn(enemy),
            e2ResBuff: holdsE2(attacker.key),
          },
        }
      },

      onBattleStart: ({ techniques }) => {
        // E1 (Rank01, OnEnterBattle at wave 1): 20 energy; its Effect RES is Fribbels' `e1ResBuff` for the whole battle.
        if (e >= 1) party.gainEnergy(me, E1_ENERGY)
        if (!techniques) return
        // Artisan Elixir, wave 1 only: Besotted on all enemies, then 50% ATK Fire to each (no Toughness).
        // One Technique entry (the Technique's `OnEnterBattle`, `ByIsMazeSkillAffectCurrentWave` and wave 1): Besotted is inflicted during
        // it, so Acheron's Talent counts it once (DESIGN.md "Debuffs inflicted and ability uses").
        battle.insertAtBattleStart(() => {
          if (!alive()) return
          battle.techniqueEntry(me, () => {
            for (const enemy of battle.enemies.ids) besot(enemy, TECHNIQUE_BESOTTED_TURNS)
            battle.techniqueAttack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: TECHNIQUE_ATK, hit: 0, toughness: 0 }] }, 1)
          })
        })
      },
    }
  },
}
