import { certain } from '../battle/battle'
import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { BehaviorFlag } from '../engine/modifiers'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Pela (game id 1106, ability version 0; the original kit is the only one), local fork 2026-12-11 (branch kit-pela). Sources: the 4.7
 * in-game text (`node tools/gamedata/kit-text.mjs 1106 <.gamedata-merged>`, kept in docs/kit-text/1106.txt), her ability config
 * (`Config/ConfigAbility/Avatar/Avatar_Pela_00_Ability.json` in the datamine), the level table data/levels/1106.json
 * (`node tools/gamedata/level-tables.mjs 1106`) and Fribbels' `Pela.ts` (vendor/hsr-optimizer/src/lib/conditionals/character/1100/
 * Pela.ts), whose numbers and switches the kit reuses. Nihility, Ice, 110 energy.
 *
 * Abilities (numbers at the maximum level for her eidolon; E3 Skill +2 / Basic ATK +1, E5 Ultimate +2 / Talent +2, as Fribbels'
 * `SKILL_BASIC_3_ULT_TALENT_5`; below the maximum see "Levels")
 * - Basic ATK (Frost Shot, 110601): +20 energy, +1 Skill Point, 100% ATK Ice to one enemy (E3: 110%), toughness 30 (internal units;
 *   Fribbels 10). Config: two projectile hits of 50%, one attack, priced as Fribbels' one `BASIC` hit 0.
 * - Skill (Frostbite, 110602): +30 energy, -1 Skill Point. In the config's order (`Avatar_Pela_00_Skill02_Phase02`): `DispelStatus` of 1
 *   buff (`BuffType Buff`, `Order LastAdded`) on the target, then E4's Ice RES -12% on it (`MAvatar_Pela_SkillRank04_IceResistanceDown`,
 *   100% base chance, 2 turns, `LifeStepMoment ModifierPhase1End`: counted at the enemy's turn starts), then 210% ATK Ice (E3: 231%),
 *   toughness 60, then Wipe Out (B3) and E2 if a buff was dispelled. E4 lands before the damage, so the Skill is priced with it
 *   (Fribbels' `e4SkillResShred`, Ice only, full team).
 * - Ultimate (Zone Suppression, 110603): costs 110, +5 energy. Exposed on every enemy first (`MAvatar_Pela_00_Ultra_DroneAnalysis`,
 *   `DefenceAddedRatio` -40%, E5: -42%, 100% base chance, 2 turns, default `LifeStepMoment`: counted at the enemy's turn ends), then 100% ATK
 *   Ice to every enemy (E5: 108%), toughness 60 each. Exposed is Fribbels' `ultDefPenDebuff` (DEF_PEN for the full team), given per enemy.
 * - Talent (Data Collecting, 110604): after each of her attacks, if the enemies it attacked hold at least one debuff in total
 *   (`OnAfterAttack`, `SetDynamicValueByStatusCount` summed over `AttackTargetList`), +10 energy (E5: 11), once per attack. Expected value:
 *   10 x the chance at least one attacked enemy is debuffed (enemies taken as independent), read after the attack, so the attack's own
 *   debuffs (Exposed, E4, the light cone's Ensnare) count.
 * - Technique (Preemptive Strike): with her technique on (K31), at battle entry, wave 1 only (`StageAbility_Maze_Pela_Modifier`,
 *   `ByCompareWaveCount Equal 1`): 80% ATK Ice to one random enemy (AttackType Maze, no Toughness), dealt by `Battle.techniqueAttack`, then
 *   DEF -20% on every enemy for 2 turns (`MAvatar_Pela_00_MazeSkill_DefenceRatioDown`, `ModifierPhase1End`: counted at the enemy's turn
 *   starts). Fribbels has no Technique hit or switch: the hit is priced per 100% ATK on her `BASIC` hit 0 (as Gallagher's and the
 *   Trailblazer (Remembrance)'s Techniques are; no Basic ATK DMG bonus of hers applies), the DEF reduction is injected (DEF_PEN, team).
 * - Traces: Bash (B1, +20% DMG to a debuffed enemy, checked per hit: Fribbels' `enemyDebuffed`), The Secret Strategy (B2, all allies' Effect
 *   Hit Rate +10% while she is on the field: Fribbels' `teamEhrBuff`, off once she is downed), Wipe Out (B3, +20% DMG on her next attack
 *   after a Skill that dispelled a buff: Fribbels' `skillRemovedBuff`; never on, see NOT MODELLED). Minor traces: the kernel's.
 * - E1: when an ally defeats an enemy (`Avatar_Pela_SkillRank01` on every ally, `OnTriggerDeath` of a TeamDark unit), +5 energy.
 *   E2: SPD +10% for 2 turns after a Skill that dispelled a buff (never, see NOT MODELLED). E4: above. E6: after each of her attacks, every
 *   enemy the ability attacked that holds a debuff takes 40% ATK Ice Additional DMG (`Avatar_Pela_SkillRank06`, `OnAfterAttack`,
 *   `Retarget AbilityAttackTargetList`, AttackType Pursued): Fribbels' hit 1 of the same ability (`standardAdditional`), which exists only
 *   while `enemyDebuffed` is on, so it is a part per attacked enemy weighted 1 / 0 by "holds a debuff" in each debuff state (K22).
 *
 * Debuffs are modifiers on the enemy applied with `battle.applyDebuff` inside her actions, so every debuff count sees them (Acheron's
 * talent's "a debuff inflicted during an ability", Silver Wolf's E6, Pioneer Diver, "against debuffed enemies"). The Technique's
 * reduction comes outside any action (battle entry), so it counts as a debuff on the enemy but not as one inflicted by an ability.
 * Exposed and the Technique's reduction are registered for hits no character makes (`Battle.registerEnemyDebuffs`: Aha's Let There Be
 * Laughter). E4's reduction is Ice only, so it is not (the registry holds all-type RES).
 *
 * Levels (K15, K15a): every ability and the three major traces follow the member's levels. Multiples scale by the table's ratio (Basic
 * ATK 110601 [0], Skill 110602 [0], Ultimate 110603 [3]); the Talent's energy by its ratio (110604 [0]); Exposed's DEF reduction by
 * injecting the difference (110603 [1], DEF_PEN, team) wherever Fribbels' switch is on. B1 locked: the 20% Fribbels adds with
 * `enemyDebuffed` (which must stay on for E6's hit to exist) is taken back by injecting DMG_PERCENT -20% on her own hits. B2 locked:
 * `teamEhrBuff` off. B3: see NOT MODELLED.
 *
 * IN-GAME CHECK notes (readings the text and the decoded data do not settle; ids PE-C*):
 * - PE-C1: the Talent's and E1's energy (`ModifySPNew`, no flag) is scaled by Energy Regeneration Rate (as Silver Wolf's and Gallagher's).
 * - PE-C2: Bash (B1) on a Basic ATK against an enemy with no debuff yet, when she wears Resolution Shines As Pearls of Sweat: the light
 *   cone's Ensnare lands `OnBeforeHit`, Bash checks `OnBeforeHitAll`; read as Bash NOT seeing that hit's own Ensnare (the kit prices the
 *   hit with the debuffs on the enemy before it; the Ensnare counts from the next hit on).
 * - PE-C3: E6 hits each attacked enemy that holds a debuff, once per ability (an Ultimate on 5 Exposed enemies: 5 hits of 40%).
 * - PE-C4: the Technique's DEF reduction is inflicted during one Technique entry (`Battle.techniqueEntry`; the data's `OnEnterBattle` of
 *   `StageAbility_Maze_Pela_Modifier`): Pela's Technique gives Acheron 1 stack once per Technique entry.
 * - PE-C5: E1 counts every enemy an ally defeats (a memosprite's kill included), not a forced removal (a wave sweep, a phase change).
 *
 * NOT MODELLED:
 * - The Skill's dispel of 1 enemy buff, and with it Wipe Out (B3, +20% DMG on her next attack) and E2 (SPD +10% for 2 turns). The engine
 *   holds no enemy buff it knows to be dispellable: the only non-debuff modifiers on enemies are SPD changes of stage mechanics (a rage
 *   state, a stance, a lock-on), which the stage data does not mark as dispellable, and enemy damage reductions, Toughness Protection and
 *   stage buffs are not modifiers at all. So the Skill removes nothing, Fribbels' `skillRemovedBuff` stays off and E2 never fires. On the
 *   generic enemy profile (no buffs) that is exact; on a stage it can understate her, so the first Skill on a stage run warns
 *   (`stage-not-modelled`). Design question PE-D1.
 * - The DEF reductions' game behaviour flag (`STAT_DefenceDown` on Exposed, the Technique's and the light cone's): carried as
 *   `ModifierSpec.flags` (friend-gear; added on acct-integration 2026-12-11), so effects on "DEF-reduced enemies" see them.
 * - E6's and the Talent's reading of an enemy the attack defeated (a stage): it is still on the field until the action ends, so it is
 *   counted; the game's target list may drop it.
 * - The Technique's overworld effects (the hit's Toughness, Simulated Universe).
 */

const MAX_ENERGY = 110
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const E1_ENERGY = 5

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
/** In-game hits (`HitPart.hitSplit`: the opt-in Monte Carlo crit draw only; review fixes 2026-12-11, from the ability data's HitSplitRatio in `Skill01_Phase02`): Basic ATK 0.5 / 0.5. */
const BASIC_SPLIT = [0.5, 0.5] as const
const TOUGHNESS_ULT = 60

/** Exposed (110603 [2]) and E4's Ice RES reduction (Rank04 LifeTime) last 2 turns; the Technique's DEF reduction too. */
const EXPOSED_TURNS = 2
const E4_RES_TURNS = 2
const TECHNIQUE_DEF_TURNS = 2
/** The Technique: 80% ATK to one random enemy, then DEF -20% on every enemy. */
const TECHNIQUE_ATK = 0.8
const TECHNIQUE_DEF = 0.2
/** E6: 40% ATK Ice Additional DMG; Fribbels' hit 1 of the attacking ability (hit 0 is the ability itself). */
const E6_SCALING = 0.4
const E6_HIT = 1
/** Bash (B1): +20% DMG against debuffed enemies, Fribbels' `enemyDebuffed`. */
const BASH_DMG = 0.2

export const EXPOSED_MODIFIER = 'pela.exposed'
export const E4_RES_MODIFIER = 'pela.e4_ice_res_down'
export const TECHNIQUE_DEF_MODIFIER = 'pela.technique_def_down'

/** Ability numbers by eidolon at the maximum levels, from the in-game Lv6 / Lv7 (Basic ATK) and Lv10 / Lv12 lines. */
export function pelaScalings(eidolon: number) {
  const e3 = eidolon >= 3 // Skill +2, Basic ATK +1
  const e5 = eidolon >= 5 // Ultimate +2, Talent +2
  return {
    basic: e3 ? 1.1 : 1.0,
    skill: e3 ? 2.31 : 2.1,
    ult: e5 ? 1.08 : 1.0,
    exposedDef: e5 ? 0.42 : 0.4,
    talentEnergy: e5 ? 11 : 10,
  }
}

/** Exposed and the Technique's DEF reduction carry the game's STAT_DefenceDown flag (acct-integration, 2026-12-11). */
const DEF_DOWN: readonly BehaviorFlag[] = ['STAT_DefenceDown']

export const Pela: Kit = {
  characterId: '1106',
  path: 'Nihility',
  element: 'Ice',
  maxEnergy: MAX_ENERGY,
  // Fribbels has no buffed version of her: only the original kit (K13).
  abilityVersions: [0],
  // Ability levels and major traces (K15, K15a): every ability, and Bash (B1), The Secret Strategy (B2), Wipe Out (B3: never on, header).
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const s = pelaScalings(e)
    const lv = levelsOf(self)
    const basicMultiple = s.basic * lv.ratio('basic', '110601', 0)
    const skillMultiple = s.skill * lv.ratio('skill', '110602', 0)
    const ultMultiple = s.ult * lv.ratio('ult', '110603', 3)
    const exposedDelta = lv.delta('ult', '110603', 1)
    const exposedDef = s.exposedDef + exposedDelta
    const talentEnergy = s.talentEnergy * lv.ratio('talent', '110604', 0)
    const bash = lv.major(1)
    const secretStrategy = lv.major(2)

    const alive = () => !party.get(me).downed
    const has = (enemy: UnitId, id: string) => certain(battle.presence(enemy, id))
    const debuffed = (enemy: UnitId) => certain(battle.debuffChance(enemy))

    // Hits no character makes (Aha's Let There Be Laughter) read Exposed and the Technique's DEF reduction here (expected values).
    battle.registerEnemyDebuffs(`${me} Exposed / Technique DEF`, (enemy) => ({
      defReduction: battle.presence(enemy, EXPOSED_MODIFIER) * exposedDef + battle.presence(enemy, TECHNIQUE_DEF_MODIFIER) * TECHNIQUE_DEF,
    }))

    // E1: an enemy defeated by an ally (not a forced removal: `killer` is set only for a kill), while she is on the field.
    if (e >= 1) {
      timeline.bus.on('enemyDefeated', ({ killer }) => {
        if (killer === undefined || !alive()) return
        party.gainEnergy(me, E1_ENERGY)
      })
    }

    /**
     * After one of her attacks on `targets`: the Talent's energy (once, at the chance at least one of them holds a debuff), then E6's
     * Additional DMG on each target that holds a debuff, as hit 1 of the same kernel ability.
     */
    const afterAttack = (ability: 'BASIC' | 'SKILL' | 'ULT', targets: readonly UnitId[]) => {
      const live = targets.filter((enemy) => battle.enemies.has(enemy))
      let none = 1
      for (const enemy of live) none *= 1 - battle.debuffChance(enemy)
      if (1 - none > 0) party.gainEnergy(me, talentEnergy * (1 - none))
      if (e < 6) return
      const parts: HitPart[] = live
        .filter((enemy) => battle.debuffChance(enemy) > 0)
        .map((enemy) => ({
          shape: 'single' as const,
          target: enemy,
          scaling: E6_SCALING,
          hit: E6_HIT,
          additional: true,
          worldWeight: () => (battle.debuffCount(enemy) >= 1 ? 1 : 0),
        }))
      if (parts.length > 0) battle.attack({ attacker: me, ability, parts })
    }

    let dispelWarned = false
    /** The Skill's dispel is not modelled (header): on a stage, say so once. */
    const warnDispel = () => {
      if (dispelWarned || !battle.enemies.mortal) return
      dispelWarned = true
      battle.warn({
        severity: 'warning',
        code: 'stage-not-modelled',
        member: me,
        message:
          "Pela's Skill removes 1 buff from its target in the game; the engine models no dispellable enemy buff, so her Skill removed " +
          'nothing and Wipe Out (+20% DMG on her next attack) and E2 (SPD +10% for 2 turns) never triggered. Against enemies that carry ' +
          'dispellable buffs this understates her.',
      })
    }

    /** What she adds beyond Fribbels' switches against `enemy`, for anyone's hit: Exposed at her level, the Technique's DEF reduction. */
    const teamBuffs = (enemy: UnitId): InjectedBuff[] => [
      ...(has(enemy, EXPOSED_MODIFIER) ? levelBuff('DEF_PEN', exposedDelta, 'team', 'Pela Exposed') : []),
      ...(has(enemy, TECHNIQUE_DEF_MODIFIER) ? [{ stat: 'DEF_PEN' as const, value: TECHNIQUE_DEF, target: 'team' as const, label: 'Pela Technique DEF reduction' }] : []),
    ]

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
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: basicMultiple, target, hit: 0, toughness: TOUGHNESS_BASIC, hitSplit: BASIC_SPLIT }] })
              afterAttack('BASIC', [target])
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              const target = battle.primary
              // The dispel comes first in the config; nothing to remove in the engine (header, NOT MODELLED).
              warnDispel()
              if (e >= 4) battle.applyDebuff({ id: E4_RES_MODIFIER, target, source: me, duration: { turns: E4_RES_TURNS, tick: 'turnStart' } })
              battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'single', scaling: skillMultiple, target, hit: 0, toughness: TOUGHNESS_SKILL }] })
              afterAttack('SKILL', [target])
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              const enemies = [...battle.enemies.ids]
              for (const enemy of enemies) {
                battle.applyDebuff({ id: EXPOSED_MODIFIER, target: enemy, source: me, flags: DEF_DOWN, duration: { turns: EXPOSED_TURNS, tick: 'turnEnd' } })
              }
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: ultMultiple, hit: 0, toughness: TOUGHNESS_ULT }] })
              afterAttack('ULT', enemies)
            }),
        },
      },

      quantities: {
        /** Turns left of Exposed on the primary target (0 without it). */
        exposed_turns: () => (battle.enemies.ids.length === 0 ? 0 : modifiers.get(battle.primary, EXPOSED_MODIFIER)?.turnsLeft ?? 0),
        /** Expected number of enemies on the field holding Exposed. */
        exposed_count: () => battle.enemies.ids.reduce((n, enemy) => n + battle.presence(enemy, EXPOSED_MODIFIER), 0),
        /** The chance the primary target holds at least one debuff, from any source. */
        target_debuffed: () => (battle.enemies.ids.length === 0 ? 0 : battle.debuffChance(battle.primary)),
      },

      attackerState: (enemy) => {
        const on = debuffed(enemy)
        const buffs = [
          ...teamBuffs(enemy),
          // B1 locked: `enemyDebuffed` stays on (E6's hit needs it), so its 20% is taken back on her own hits.
          ...(on && !bash ? [{ stat: 'DMG_PERCENT' as const, value: -BASH_DMG, target: 'self' as const, label: 'Pela Bash (B1) locked' }] : []),
        ]
        return {
          ...(buffs.length > 0 && { injectedBuffs: buffs }),
          characterConditionals: {
            teamEhrBuff: secretStrategy && alive(),
            enemyDebuffed: on,
            skillRemovedBuff: false,
            ultDefPenDebuff: has(enemy, EXPOSED_MODIFIER),
            e4SkillResShred: e >= 4 && has(enemy, E4_RES_MODIFIER),
          },
        }
      },

      // The debuffs are on the enemy, so a teammate's hit on this enemy is priced with exactly the ones it has (K1).
      teammateState: (_attacker, enemy) => {
        const buffs = teamBuffs(enemy)
        return {
          ...(buffs.length > 0 && { injectedBuffs: buffs }),
          characterConditionals: {
            teamEhrBuff: secretStrategy && alive(),
            ultDefPenDebuff: has(enemy, EXPOSED_MODIFIER),
            e4SkillResShred: e >= 4 && has(enemy, E4_RES_MODIFIER),
          },
        }
      },

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        // Preemptive Strike, wave 1 only: 80% ATK Ice to one random enemy (no Toughness), then DEF -20% on every enemy for 2 turns.
        // One Technique entry (`StageAbility_Maze_Pela_Modifier` `OnEnterBattle`): its DEF reduction is inflicted during it, so Acheron's
        // Talent counts it once (PE-C4; DESIGN.md "Debuffs inflicted and ability uses").
        battle.insertAtBattleStart(() => {
          if (!alive()) return
          battle.techniqueEntry(me, () => {
            battle.techniqueAttack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'bounce', scaling: TECHNIQUE_ATK, hits: 1, hit: 0, toughness: 0 }] }, 1)
            for (const enemy of battle.enemies.ids) {
              battle.applyDebuff({ id: TECHNIQUE_DEF_MODIFIER, target: enemy, source: me, flags: DEF_DOWN, duration: { turns: TECHNIQUE_DEF_TURNS, tick: 'turnStart' } })
            }
          })
        })
      },
    }
  },
}
