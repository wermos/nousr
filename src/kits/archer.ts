import type { Battle, Member } from '../battle/battle'
import { certain } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'
import type { HitPart } from '../battle/battle'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Archer (1015), from the in-game text (`node tools/gamedata/kit-text.mjs 1015 .gamedata-merged`; the collab characters live in the
 * game's `*LD` tables). The Hunt, Quantum, 220 energy, ability version 0. Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/
 * character/1000/Archer.ts`. Fribbels prices every ability at the level the eidolon gives (`SKILL_BASIC_3_ULT_TALENT_5`, the same
 * eidolons as the text): Basic ATK Lv7 and Skill Lv12 from E3, Ultimate Lv12 and Talent Lv12 from E5.
 *
 * Levels (K15, K15a; local fork 2026-12-11, data/levels/1015.json): every ability and the three major traces follow the member's
 * levels (`levelsModelled`). Below an ability's maximum its multiple is the one below times the table's ratio (Basic ATK 101501
 * parameter 0, Skill 101502 parameter 0, Ultimate 101503 parameter 0, Talent 101504 parameter 0), and the Skill DMG per Circuit
 * Connection stack (101502 parameter 1: 100% at Lv10, 108% at Lv12), which Fribbels applies at the maximum, gets the difference
 * injected per stack (`DMG_PERCENT` on his Skill). Major traces (AvatarSkillTreeConfig 1015101..1015103, the text's order): B1
 * Projection Magecraft (the cap +2), B2 Hero of Justice (+1 Charge at the start), B3 Guardian (the CRIT DMG +120% is never applied
 * when locked, so `cdBuff` stays off). Minor traces: the kernel drops a locked one's stat.
 *
 * Abilities
 * - Basic ATK (Kanshou and Bakuya): +20 energy, +1 Skill Point, 100% (E3: 110%) ATK to one enemy, toughness 30. Not usable in Circuit
 *   Connection (the in-game button is "End" there).
 * - Skill (Caladbolg II: Fake Spiral Sword): +30 energy, -2 Skill Points, 360% (E3: 396%) ATK to one enemy, toughness 60. Enters
 *   Circuit Connection. While in it, the turn does not end after the Skill (`continuesTurn`): the battle reads the policy again for the
 *   same turn, so the policy chooses another `skill` or `end`. Each Skill used in Circuit Connection adds one stack of Skill DMG +100%
 *   (E3: 108%), 2 stacks (E6: 3), kept until he leaves it: Skill k of the state is priced with min(k - 1, cap) stacks (Fribbels'
 *   `skillEnhances`). He leaves it after 5 Skills, or when the Skill Points left after a Skill (and everything it set off: Rin Tohsaka's
 *   Joint ATK, his own follow-ups) are fewer than 2, or when the next wave's enemies appear (the Skill cleared the wave: config
 *   `MAvatar_Archer_00_BonusTrigger` OnWaveMonster). Leaving takes the stacks away and the turn ends.
 * - End (the "End" skill, id 101509): leaves Circuit Connection and ends the turn. No action, no energy, no Skill Point; it is not an
 *   attack (no `actionUsed`), so nothing that reacts to his actions sees it. Usable only in Circuit Connection.
 * - Ultimate (Unlimited Blade Works): costs 220, +5 energy, 1000% (E5: 1080%) ATK to one enemy, toughness 90, +2 Charge (max 4).
 * - Talent (Mind's Eye (True)): after a teammate attacks (an `actionUsed` of another ally character or memosprite with at least one
 *   non-Additional attack part), if he holds a Charge he spends 1 and launches a follow-up on the primary target: 200% (E5: 220%) ATK,
 *   toughness 30, +5 energy, +1 Skill Point. One follow-up per teammate action.
 * - Technique (Clairvoyance): +1 Charge at the start of battle (techniques on). Its 200% AoE is NOT MODELLED (no Fribbels hit).
 * - Projection Magecraft (trace): the Skill Point cap +2 (`Battle.raiseSkillPointCap`), from his creation.
 * - Hero of Justice (trace): +1 Charge at the start of battle.
 * - Guardian (trace): after allies gain Skill Points (`skillPointsChanged` with a positive delta), if there are 4 or more, his CRIT DMG
 *   +120% for 1 turn (his own turns; Fribbels' `cdBuff`).
 * - E1: after the 3rd Skill within one turn, +2 Skill Points (once per turn). E2: the Ultimate puts Quantum RES -20% on its target for 2
 *   of its turns (Fribbels' `e2QuantumResPen`, on every ally's hits against that enemy), and Quantum Weakness (see NOT MODELLED). E4:
 *   Ultimate DMG +150% (`e4UltDmg`). E6: +1 Skill Point when his turn starts; 3 Skill DMG stacks; the Skill ignores 20% DEF (`e6Buffs`).
 *
 * Pricing: BASIC hit 0, SKILL hit 0, ULT hit 0, FUA hit 0, and UNIQUE hit 0 for his half of Rin Tohsaka's Joint ATK (300% of his ATK,
 * dealt by `rinTohsaka.ts` as his attack inside her action; Fribbels prices it only with Rin in the team). Switches, all live:
 * `cdBuff` (Guardian), `skillEnhances` (the stacks), `e2QuantumResPen` (the E2 debuff on the priced enemy), `e4UltDmg`, `e6Buffs`.
 *
 * IN-GAME CHECK notes (the text does not settle these; Fribbels has no reading of them, so the most literal one is taken):
 * - The Skill DMG stacks: the first Skill (which enters the state) has none, the second has 1, the third and later 2 (E6: 3).
 *   Fribbels' default `skillEnhances` 2 is the third-and-later case.
 * - "When Skill Points are insufficient to use Skill again" is checked once the Skill and its reactions (Rin's Joint ATK, his talent
 *   follow-ups) have resolved, before the Ultimate window that follows: an Ultimate that recovers Skill Points (Rin's) does not keep the
 *   state up.
 * - E1 counts Skills "within one turn" (his turn), at the 3rd; its 2 Skill Points come inside the 3rd Skill's action. Rin Tohsaka's
 *   "3 or fewer Skill Points" check reads the pool from before them (in game: ledger row 19), so 5 -> 3 -> 5 still triggers her Joint.
 * - Talent: a teammate's attack is any action of another ally (character or memosprite) with a non-Additional attack part, or a
 *   teammate's Technique hit at a wave start (`techniqueAttack`). Rin Tohsaka's Joint ATK counts as her attack (one follow-up of his,
 *   if he has a Charge). An attack by a summon is credited to its owner.
 * - Guardian: "after allies gain a Skill Point" needs Skill Points actually gained: a gain at the cap (delta 0) does not trigger it.
 *   1 turn of his own, counted at the end of his turn; applied during his own turn it lasts to the end of his next one.
 * - The Joint ATK gives him no energy (it is Rin's talent).
 * - Skill Points an action recovers or consumes change before its hit (the Skill Point line comes first in each action), so the
 *   Guardian buff from a Basic ATK's own Skill Point, and Rin Tohsaka's Talent buff from a Skill's own cost, already count for that hit.
 * - E2's debuff is applied before the Ultimate's hit ("when using Ultimate"), so the Ultimate itself is priced with it.
 *
 * NOT MODELLED:
 * - The Technique's 200% AoE damage; its Charge is modelled. Config `MAvatar_Archer_00_Maze`: OnEnterBattle, first wave only
 *   (ByCompareWaveCount Equal 1), Quantum, AttackType Maze, 200% ATK, no Toughness; `Battle.techniqueAttack` could deal it, but at
 *   AS 3023 node 2 the hit on the Long Arms sets off their Corrosive Retaliation at battle entry and the recorded clear (ledger 56,
 *   game 3,293) becomes a wipe. In game that Reflex modifier comes from the Guide's PassiveSkill_Insert, likely after the
 *   OnEnterBattle hits: settle that order before adding it.
 * - E2's Quantum Weakness implant: an enemy is weak to Quantum only through the scenario's weaknesses. With weaknesses that leave out
 *   Quantum, an E2+ Archer stops with an error rather than price the hits as against a non-weak enemy.
 * - The talent's retarget, and Projection Magecraft's cap being lost when he leaves the field: a downed Archer keeps the raised cap.
 */

const MAX_ENERGY = 220
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const FUA_ENERGY = 5
const SKILL_COST = 2
const MAX_CHARGE = 4
const ULT_CHARGE = 2
const START_CHARGE = 1
const TECHNIQUE_CHARGE = 1
const CIRCUIT_MAX_SKILLS = 5
const CAP_RAISE = 2
const GUARDIAN_THRESHOLD = 4
const GUARDIAN_TURNS = 1
const E1_SKILLS = 3
const E1_SKILL_POINTS = 2
const E2_TURNS = 2
const E6_SKILL_POINTS = 1

const TOUGHNESS_BASIC = 30
/** Basic ATK: 3 in-game hits (Avatar_Archer_00_Ability.json Skill01_Phase02 HitSplitRatio 0.3, 0.35, 0.35) (`HitPart.hitSplit`, the opt-in Monte Carlo crit draw only; NouSR DESIGN.md "One crit per in-game hit"). */
const BASIC_SPLIT: readonly number[] = [0.3, 0.35, 0.35]
/** Ultimate: 15 in-game hits, 14 of 0.04 then 0.44 (Skill03_Phase02, 15 damage tasks in a row) (`HitPart.hitSplit`, the opt-in Monte Carlo crit draw only; NouSR DESIGN.md "One crit per in-game hit"). */
const ULT_SPLIT: readonly number[] = [...Array.from({ length: 14 }, () => 0.04), 0.44]
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ULT = 90
const TOUGHNESS_FUA = 30

/** Archer's game id: Rin Tohsaka's kit looks for it. */
export const ARCHER_ID = '1015'
export const GUARDIAN_MODIFIER = 'archer.guardian_crit_dmg'
export const E2_MODIFIER = 'archer.e2_quantum_res'

/** Ability numbers by eidolon (the in-game Lv6 / Lv7, Lv10 / Lv12 lines). */
export function archerScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e3 ? 1.1 : 1.0,
    skill: e3 ? 3.96 : 3.6,
    /** Skill DMG per stack, for reference: Fribbels applies it from `skillEnhances`. */
    skillStack: e3 ? 1.08 : 1.0,
    skillStackCap: eidolon >= 6 ? 3 : 2,
    ult: e5 ? 10.8 : 10.0,
    fua: e5 ? 2.2 : 2.0,
    /** His half of Rin Tohsaka's Joint ATK, by RIN's eidolon (her Talent level). */
    joint: (rinEidolon: number) => (rinEidolon >= 5 ? 3.3 : 3.0),
  }
}

export const Archer: Kit = {
  characterId: ARCHER_ID,
  path: 'Hunt',
  element: 'Quantum',
  maxEnergy: MAX_ENERGY,
  // Fribbels has no buffed version of him: only the original kit (K13).
  abilityVersions: [0],
  // Ability levels and major traces (K15, K15a): every ability, and Projection Magecraft (B1), Hero of Justice (B2), Guardian (B3).
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = archerScalings(e)
    // Below the maximum level the multiples scale by the table's ratio (1 at the maximum: nothing changes).
    const s = {
      ...base,
      basic: base.basic * lv.ratio('basic', '101501', 0),
      skill: base.skill * lv.ratio('skill', '101502', 0),
      ult: base.ult * lv.ratio('ult', '101503', 0),
      fua: base.fua * lv.ratio('talent', '101504', 0),
    }
    /** The Skill DMG per stack at his level minus Fribbels' (the maximum's): injected per stack (K15a). */
    const stackDelta = lv.delta('skill', '101502', 1)
    const magecraft = lv.major(1)
    const heroOfJustice = lv.major(2)
    const guardian = lv.major(3)
    const modifiers = timeline.modifiers

    if (e >= 2 && battle.weaknesses !== 'all' && !battle.weaknesses.includes('Quantum')) {
      throw new Error(
        `${me}: Archer E${e}'s E2 applies Quantum Weakness to his Ultimate's target, which is not modelled; this scenario's enemies are ` +
          `not weak to Quantum (weaknesses: ${battle.weaknesses.join(', ')}), so his hits after an Ultimate would be priced wrong`,
      )
    }

    // Projection Magecraft.
    if (magecraft) battle.raiseSkillPointCap(CAP_RAISE)

    let charge = 0
    let circuit = false
    /** Skills used in the current Circuit Connection (the Skill DMG stacks are one fewer, capped). */
    let circuitSkills = 0
    /** Skills used in his turn in progress (E1). */
    let turnSkills = 0
    let e1Given = false
    /** The serial of his turn in progress, or undefined between his turns. */
    let ownTurn: number | undefined
    /** The Skill DMG stacks the hit being priced has (set around his Skill's attack). */
    let pricingStacks = 0

    const stacks = () => Math.min(s.skillStackCap, Math.max(0, circuitSkills - 1))
    const exitCircuit = () => {
      circuit = false
      circuitSkills = 0
    }

    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit !== me) return
      ownTurn = turn.serial
      turnSkills = 0
      e1Given = false
      if (e >= 6) battle.gainSkillPoints(E6_SKILL_POINTS, me)
    })
    timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit !== me) return
      ownTurn = undefined
      // The turn is over: whatever kept the state up, it does not reach his next turn.
      exitCircuit()
    })
    // "After all enemy targets have been defeated in each wave, exits Circuit Connection." Config (Avatar_Archer_00_Ability.json): the
    // state is the modifier MAvatar_Archer_00_BonusTrigger (added by every Skill, Avatar_Archer_00_Skill02_Phase02); its OnWaveMonster
    // callback is RemoveSelfModifier, and its OnDestroy removes Avatar_Archer_00_BonusSkill02Ready and the Skill DMG stacks
    // (MAvatar_Archer_00_BPSkill_AddDamagePercentage) and sets MDF_Skill02UseCountInCaps / MDF_InBonus to 0: when the next wave's
    // enemies appear the chain and its stacks are gone, and the turn ends after the Skill that cleared the wave. Creator clears of MoC
    // 1036 node 1 (framework showcases archer-3cost 1:38, archer-5cost 2:04): no further Skill after the wave-1 kill.
    // Pure Fiction: a respawn is not a wave (no `waveStarted`), so the chain survives it. Data (framework review N1F-R5,
    // review-triage-2026-12-08.md): a respawn is a SummonMonster of the stage's battle event (BattleEventConfig 31001,
    // BattleEventAbility_SummonMonsterInfinite_Insert), whose ability marks the summoned enemies itself and all enemies only on
    // OnWaveMonster, so OnWaveMonster does not fire at a respawn. IN-GAME CHECK (with Herta's HE9, docs/in-game-checks.md): in PF
    // wave 1, Archer's Skill kills the last enemy on the field while respawns are queued; does the chain go on (built: yes)?
    timeline.bus.on('waveStarted', () => exitCircuit())

    // Guardian.
    timeline.bus.on('skillPointsChanged', (change) => {
      if (!guardian || !(change.delta > 0) || change.after < GUARDIAN_THRESHOLD || party.get(me).downed) return
      modifiers.apply({ id: GUARDIAN_MODIFIER, target: me, source: me, duration: { turns: GUARDIAN_TURNS, tick: 'turnEnd' } })
    })

    // Talent: per action, whether it had a non-Additional attack part.
    const attacked = new Set<number>()
    timeline.bus.on('attackResolved', (attack) => {
      const serial = battle.actionSerialInProgress
      if (serial === undefined || attack.parts.every((p) => p.additional === true)) return
      attacked.add(serial)
    })
    const followUp = () => {
      charge -= 1
      battle.performAction(me, 'talent_follow_up', 'followUp', () => {
        party.gainEnergy(me, FUA_ENERGY)
        battle.gainSkillPoints(1)
        battle.attack({ attacker: me, ability: 'FUA', parts: [{ shape: 'single', scaling: s.fua, hit: 0, toughness: TOUGHNESS_FUA }] })
      })
    }
    timeline.bus.on('actionUsed', (action: EngineEvents['actionUsed']) => {
      const hadAttack = attacked.delete(action.serial)
      if (!hadAttack || action.actor === me || !battle.isAlly(action.actor) || battle.ownerOf(action.actor) === me) return
      if (charge < 1 || party.get(me).downed || battle.isDeparted(me)) return
      followUp()
    })
    // A teammate's Technique hit at a wave start is an attack too (config: MAvatar_Archer_00_AttackListner's OnAfterAttack has no
    // attack-type filter; creator clears of MoC 1036 node 1: his follow-up right after the Trailblazer (Remembrance)'s Technique hit,
    // SP 6 -> 7 at battle start, and at wave 2).
    timeline.bus.on('techniqueAttack', ({ attacker }) => {
      if (attacker === me || !battle.isAlly(attacker) || battle.ownerOf(attacker) === me) return
      if (charge < 1 || party.get(me).downed || battle.isDeparted(me) || !timeline.has(me)) return
      followUp()
    })

    const single = (scaling: number, toughness: number, hitSplit?: readonly number[]): HitPart[] => [
        { shape: 'single', scaling, hit: 0, toughness, ...(hitSplit !== undefined && { hitSplit }) },
      ]

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => !circuit,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({ attacker: me, ability: 'BASIC', parts: single(s.basic, TOUGHNESS_BASIC, BASIC_SPLIT) })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= SKILL_COST - 1e-9,
          use: () => {
            // Only his own turn can be kept open (a Skill used from anywhere else, a test calling it directly, is a single Skill).
            const inOwnTurn = ownTurn !== undefined && timeline.activeTurn?.serial === ownTurn
            circuit = true
            circuitSkills += 1
            turnSkills += 1
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(SKILL_COST)
              party.gainEnergy(me, SKILL_ENERGY)
              pricingStacks = stacks()
              try {
                battle.attack({ attacker: me, ability: 'SKILL', parts: single(s.skill, TOUGHNESS_SKILL) })
              } finally {
                pricingStacks = 0
              }
              if (e >= 1 && turnSkills >= E1_SKILLS && !e1Given) {
                e1Given = true
                battle.gainSkillPoints(E1_SKILL_POINTS)
              }
            })
            // Everything the Skill set off has resolved: leave the state after the 5th, or without Skill Points for another.
            if (!inOwnTurn || circuitSkills >= CIRCUIT_MAX_SKILLS || battle.skillPoints < SKILL_COST - 1e-9 || party.get(me).downed) exitCircuit()
          },
        },
        end: {
          kind: 'skill',
          canUse: () => circuit,
          use: () => exitCircuit(),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              // E2 "when using Ultimate": on before the hit, so the Ultimate itself has it (Fribbels' default too).
              if (e >= 2) {
                battle.applyDebuff({ id: E2_MODIFIER, target: battle.primary, source: me, duration: { turns: E2_TURNS, tick: 'turnEnd' } })
              }
              battle.attack({ attacker: me, ability: 'ULT', parts: single(s.ult, TOUGHNESS_ULT, ULT_SPLIT) })
              charge = Math.min(MAX_CHARGE, charge + ULT_CHARGE)
            }),
        },
      },

      quantities: {
        charge: () => charge,
        circuit: () => circuit,
        /** Skills used in the current Circuit Connection (0 outside it). */
        circuit_skills: () => circuitSkills,
        /** The Skill DMG stacks the next Skill would have. */
        skill_stacks: () => (circuit ? Math.min(s.skillStackCap, circuitSkills) : 0),
        guardian: () => modifiers.has(me, GUARDIAN_MODIFIER),
      },

      continuesTurn: () => circuit,

      attackerState: (enemy: UnitId) => ({
        characterConditionals: {
          cdBuff: modifiers.has(me, GUARDIAN_MODIFIER),
          skillEnhances: pricingStacks,
          e2QuantumResPen: e >= 2 && certain(battle.presence(enemy, E2_MODIFIER)),
          e4UltDmg: e >= 4,
          e6Buffs: e >= 6,
        },
        injectedBuffs: levelBuff('DMG_PERCENT', pricingStacks * stackDelta, 'self', 'Archer Skill DMG per stack', { abilityKind: 'SKILL' }),
      }),

      teammateState: (_attacker: Member, enemy: UnitId): TeammateState => ({
        characterConditionals: { e2QuantumResPen: e >= 2 && certain(battle.presence(enemy, E2_MODIFIER)) },
      }),

      onBattleStart: ({ techniques }) => {
        charge = Math.min(MAX_CHARGE, (heroOfJustice ? START_CHARGE : 0) + (techniques ? TECHNIQUE_CHARGE : 0))
      },
    }
  },
}
