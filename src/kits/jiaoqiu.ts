import { certain } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { BehaviorFlag } from '../engine/modifiers'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Jiaoqiu (game id 1218, ability version 0), local fork 2026-12-11, from the in-game text (`node tools/gamedata/kit-text.mjs 1218`,
 * dumped in docs/kit-text/1218.txt) and the game's ability data (`Config/ConfigAbility/Avatar/Avatar_Jiaoqiu_00_Ability.json`,
 * `AvatarStatusConfig.json`). Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/character/1200/Jiaoqiu.ts`.
 *
 * - Energy 100. Basic ATK: +20 energy, +1 Skill Point, 100% ATK (Lv6; Lv7 110% at E3), toughness 30. Skill (Blast): +30 energy,
 *   -1 Skill Point, 150% / 90% ATK (Lv10; 165% / 99% at E3), toughness 60 / adjacent 30, then 1 Ashen Roast on the primary target.
 *   Ultimate (AoE): costs 100, then +5; every enemy's Ashen Roast set to the highest on the field, the Zone, then 100% ATK to all
 *   (108% at E5), toughness 60 each.
 * - Talent: each enemy hit by his Basic ATK, Skill or Ultimate gets 1 Ashen Roast (E1: 2). Ashen Roast: DMG taken +15% at 1 stack,
 *   +5% per further stack (16.5 / 5.5% at E5), capped at 5 (E6: 9), lasts 2 turns; the enemy is Burned and takes Fire DoT of 180% ATK
 *   (198% at E5; E2 +300%) at the start of each of its turns.
 * - Zone (Ultimate, 3 of his turns, -1 at the start of each; dispelled when he is downed): enemies take +15% Ultimate DMG (16.2% at E5)
 *   and get 1 Ashen Roast (60% base chance) when they take action, at most 6 times per Zone (reset at each Ultimate) and once per enemy
 *   per turn. E4: enemies' ATK -15% while it exists.
 * - Traces: Pyre Cleanse (B1) +15 energy at battle start; Hearth Kindle (B2) ATK +60% per 15% of EHR above 80%, at most +240% (Fribbels'
 *   `ehrToAtkBoost`); Seared Scent (B3) an enemy entering combat while the Zone exists gets Ashen Roast at the highest stack count any
 *   unit has had while the Zone is active, at least 1.
 * - Technique: on entering combat, 100% ATK Fire DMG to all enemies, then 1 Ashen Roast on each.
 *
 * Data, read where the text is silent:
 * - Ashen Roast is ONE debuff (`MAvatar_Jiaoqiu_00_Debuff_Flavor`, StatusType Debuff) with a stack count, flagged STAT_DOT (it is the
 *   enemy's DoT: Solitary Healing and Prisoner in Deep Confinement read the flag), STAT_DOT_Burn (its own OnStack runs
 *   AddBehaviorFlagForModifier STAT_DOT_Burn on itself: "also considered as being Burned") and KeepOnDeathrattle (no RemoveWhenCasterDead: it stays when he is downed).
 *   `LifeStepMoment ModifierPhase1End`: its DoT (`OnPhase1`) comes at the enemy's turn start and the turn count drops right after, so a
 *   2-turn Ashen Roast deals 2 ticks. The modifier ticks at 'turnStart' and the DoT listens to `turnStart` (listeners come before the
 *   countdown, `Timeline.runTurn`). Applying it again sets the new stack count and refreshes it to 2 turns.
 * - Order: Basic ATK, Skill and Ultimate put the Talent's stack on BEFORE their damage (so the hit is priced with it); the Skill's own
 *   stack on the primary comes AFTER its damage. The Ultimate first raises every enemy below the highest count to it (enemies with
 *   none included: the raise reads their count as 0), if any enemy has one; then the Zone; then the Talent's stack on all; then the
 *   damage. The data takes the highest over the enemies holding Ashen Roast with `IncludeLimbo` (enemies in limbo too); the kit
 *   reads on-field enemies only (framework review JQ #3, Info: an enemy in limbo holding the most is not counted).
 * - The Zone is an Aura on him with a halo `MAvatar_Jiaoqiu_00_Debuff_Ultra` on every enemy: StatusType Debuff, so a debuff each enemy
 *   carries (modelled as the modifier `jiaoqiu.zone:<key>` on each enemy; counted by every debuff count). Its trigger: an enemy's
 *   `OnBeforeSkillUse` / `OnInsertAbilityStart` (the engine's `enemyAction`), if its own once-per-turn flag is clear and triggers remain:
 *   +1 Ashen Roast (no E1 bonus: it is not the Talent), flag set, count - 1; the flag clears at that enemy's turn end (an action outside
 *   its own turn sets it until the end of its next turn, as the data has it). Seared Scent's count is the caster's `_Layer_Total`: reset
 *   at each Ultimate to the highest count on the field, then raised by every later stack count Ashen Roast reaches.
 * - E4's ATK -15% (`Rank04_AttackDown`) and E6's RES -3% per stack (`SkillRank06_ResistDown`) are debuffs of their own. E4's sits on
 *   every enemy while the Zone exists; E6's on every enemy with Ashen Roast.
 *
 * Pricing: Fribbels' switches per enemy from the modifiers (K1): `ashenRoastStacks` (its stack count), `ultFieldActive` (the Zone's
 * halo), `e1DmgBoost` / `e2Dot` / `e6ResShred` (always on: Fribbels gates them by eidolon and stacks), `ehrToAtkBoost` (B2), for his
 * hits and his teammates'. Below the maximum level the Talent's and Zone's vulnerabilities are corrected by injection (K15a). The DoT
 * tick is `Battle.dealDot` (DESIGN.md "Damage over time on enemies"): the kernel's DOT hit per 100% ATK, times 180% (x the Talent's
 * level ratio, + 300% at E2). The Technique hit is priced per 100% ATK on his Basic ATK request (Fribbels has no Technique hit; his
 * Basic ATK has no Basic-only bonus, so nothing extra applies).
 * The DoT tick drops Fribbels' landing factor min(1, (1 + EHR) x (1 - Effect RES)) (`Battle.dealDot` divides out
 * `HitResult.dotLanding`; review fixes 2026-12-11, framework review JQ #7): Ashen Roast is counted as landed, so its tick is whole.
 *
 * IN-GAME CHECK JQ1: Ashen Roast's DoT uses his stats when it ticks (the engine prices it live). The data leans snapshot:
 * `Debuff_Flavor` has `UseSnapshotEntity: true` and its callbacks address him as `SnapshotEntityActualOwner`, i.e. his stats when the
 * stack was (re)applied, the enemy's side read at the tick (framework review JQ #6). Not built: it needs the kernel price split into
 * attacker and defender terms (a design question for the framework).
 * IN-GAME CHECK: re-applying Ashen Roast refreshes its duration to 2 turns (read as yes, as for the game's stacking debuffs).
 * IN-GAME CHECK: the Zone's 60% base chance (62% at E5) is read as always landing (DESIGN.md: debuffs always land); the game's chance
 * is 0.6 x (1 + EHR) x (1 - Effect RES): 0.6 x 2.144 x 0.7 = 0.90 at 114.4% EHR against 30% Effect RES.
 * Pyre Cleanse's 15 energy is scaled by Energy Regeneration Rate: the data's `ModifySPNew` uses `AddValue`, whose fixed form is
 * `FixedAddValue` (framework review JQ #16; JQ4 closed).
 * IN-GAME CHECK: the Zone's halo comes back on an enemy whose debuffs were dispelled while the Zone exists (an Aura keeps its halo
 * on); the dispelled Ashen Roast does not.
 * IN-GAME CHECK: the Technique's hit removes no toughness (the Trailblazer (Remembrance)'s does not either).
 * IN-GAME CHECK (E6): a defeated enemy's stacks go to the enemy with the fewest stacks; a tie goes to the first in standing order.
 *
 * NOT MODELLED:
 * - E4's enemy ATK -15%: enemies deal damage from the profile's fixed ATK (as Silver Wolf's ATK Bug); the debuff itself is counted.
 * - "Considered as being Burned": no kit on the roster reads Burn by name.
 * - The Zone's halo on an enemy that is not the battle's (none exist).
 */

const MAX_ENERGY = 100
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const BATTLE_START_ENERGY = 15

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT = 60

const ROAST_TURNS = 2
const ZONE_TURNS = 3
const ZONE_TRIGGERS = 6
const E2_DOT = 3.0
const TECHNIQUE_ATK = 1.0

/** Ability multiples by eidolon, at the maximum level the tree allows (E3: Skill and Basic ATK; E5: Ultimate and Talent). */
export function jiaoqiuScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skill: eidolon >= 3 ? 1.65 : 1.5,
    skillAdjacent: eidolon >= 3 ? 0.99 : 0.9,
    ult: eidolon >= 5 ? 1.08 : 1.0,
    dot: eidolon >= 5 ? 1.98 : 1.8,
    talentStacks: eidolon >= 1 ? 2 : 1,
    maxStacks: eidolon >= 6 ? 9 : 5,
  }
}

export const ashenRoastId = (me: string) => `jiaoqiu.ashen_roast:${me}`
/** The Zone on Jiaoqiu himself (its 3-turn count). */
export const zoneId = (me: string) => `jiaoqiu.zone:${me}`
/** The Zone's halo on each enemy: a debuff. */
export const zoneHaloId = (me: string) => `jiaoqiu.zone_halo:${me}`
export const e4AtkDownId = (me: string) => `jiaoqiu.e4_atk_down:${me}`
export const e6ResDownId = (me: string) => `jiaoqiu.e6_res_down:${me}`

/**
 * Ashen Roast's behavior flags: `MAvatar_Jiaoqiu_00_Debuff_Flavor` carries STAT_DOT, and its OnStack adds STAT_DOT_Burn to itself
 * (`AddBehaviorFlagForModifier`), as `ModifierSpec.flags` for effects that look for DoTs (Prisoner in Deep Confinement, Solitary Healing).
 */
const ROAST_FLAGS: readonly BehaviorFlag[] = ['STAT_DOT', 'STAT_DOT_Burn']

export const Jiaoqiu: Kit = {
  characterId: '1218',
  path: 'Nihility',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = jiaoqiuScalings(e)
    const s = {
      ...base,
      basic: base.basic * lv.ratio('basic', '121801', 0),
      skill: base.skill * lv.ratio('skill', '121802', 0),
      skillAdjacent: base.skillAdjacent * lv.ratio('skill', '121802', 1),
      ult: base.ult * lv.ratio('ult', '121803', 0),
      dot: base.dot * lv.ratio('talent', '121804', 5) + (e >= 2 ? E2_DOT : 0),
    }
    const vulnBaseDelta = lv.delta('talent', '121804', 1)
    const vulnPerStackDelta = lv.delta('talent', '121804', 2)
    const zoneVulnDelta = lv.delta('ult', '121803', 2)

    const id = { roast: ashenRoastId(me), zone: zoneId(me), halo: zoneHaloId(me), e4: e4AtkDownId(me), e6: e6ResDownId(me) }
    const downed = () => party.get(me).downed

    /** Ashen Roast stacks on an enemy in the debuff state being priced (or the live count outside pricing). */
    const stacksOn = (enemy: UnitId) => (certain(battle.presence(enemy, id.roast)) ? modifiers.get(enemy, id.roast)!.stacks : 0)
    const zoneUp = () => modifiers.has(me, id.zone)

    /** Seared Scent's count (`_Layer_Total`): the highest stack count since the last Ultimate. */
    let layerTotal = 0
    let triggersLeft = 0
    /** Enemies whose Zone trigger is spent until their turn ends. */
    const triggered = new Set<UnitId>()

    /** Ashen Roast on `enemy` at `stacks` (capped), refreshed to 2 turns. Inside an action it is recorded as a debuff it inflicted. */
    const setRoast = (enemy: UnitId, stacks: number) => {
      if (!battle.enemies.has(enemy)) return
      const next = Math.min(s.maxStacks, stacks)
      battle.applyDebuff({ id: id.roast, target: enemy, source: me, stacks: next, flags: ROAST_FLAGS, duration: { turns: ROAST_TURNS, tick: 'turnStart' } })
      layerTotal = Math.max(layerTotal, next)
      if (e >= 6) battle.applyDebuff({ id: id.e6, target: enemy, source: me })
    }
    const addRoast = (enemy: UnitId, stacks: number) => setRoast(enemy, stacksOn(enemy) + stacks)
    const talentRoast = (enemy: UnitId) => addRoast(enemy, s.talentStacks)

    const putHalo = (enemy: UnitId) => {
      if (!battle.enemies.has(enemy)) return
      modifiers.apply({ id: id.halo, target: enemy, source: me, debuff: true })
      if (e >= 4) modifiers.apply({ id: id.e4, target: enemy, source: me, debuff: true })
    }
    const clearHalos = () => {
      for (const enemy of battle.enemies.ids) {
        modifiers.remove(enemy, id.halo)
        modifiers.remove(enemy, id.e4)
      }
      triggered.clear()
    }

    // The DoT: at the start of each turn of an enemy holding Ashen Roast, before its count drops (see the header).
    timeline.bus.on('turnStart', (turn) => {
      const chance = battle.presence(turn.unit, id.roast)
      if (chance > 0 && battle.enemies.has(turn.unit)) battle.dealDot({ attacker: me, enemy: turn.unit, scaling: s.dot * chance })
    })
    // E6's RES debuff goes with Ashen Roast.
    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === id.roast) modifiers.remove(modifier.target, id.e6)
      if (modifier.target === me && modifier.id === id.zone) clearHalos()
    })

    // The Zone's trigger, once per enemy per turn (flag cleared at that enemy's turn end), at most 6 per Zone.
    timeline.bus.on('enemyAction', ({ enemy }) => {
      if (!zoneUp() || triggersLeft <= 0 || triggered.has(enemy) || !modifiers.has(enemy, id.halo)) return
      triggered.add(enemy)
      triggersLeft -= 1
      addRoast(enemy, 1)
    })
    timeline.bus.on('turnEnd', (turn) => {
      triggered.delete(turn.unit)
    })
    // Dispelled when he is downed. (The engine also takes a downed unit off the timeline with its modifiers, `removeDownedFromTimeline`,
    // which ends the Zone the same way; this states the text, so the Zone does not depend on that.)
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) modifiers.remove(me, id.zone)
    })
    // An enemy entering combat (a new wave, a summon, a respawn) while the Zone exists: the halo, and with Seared Scent Ashen Roast.
    timeline.bus.on('unitAdded', ({ unit }) => {
      if (!zoneUp() || !battle.enemies.has(unit)) return
      putHalo(unit)
      if (lv.major(3)) setRoast(unit, Math.max(1, layerTotal))
    })
    // A dispel takes Ashen Roast and the halo; the Zone puts its halo back.
    timeline.bus.on('enemyDebuffsDispelled', ({ enemy }) => {
      if (zoneUp()) putHalo(enemy)
    })
    // E6: a defeated enemy's stacks go to the enemy with the fewest.
    if (e >= 6) {
      timeline.bus.on('enemyDefeated', ({ enemy }) => {
        const stacks = stacksOn(enemy)
        if (stacks <= 0) return
        const others = battle.enemies.ids.filter((other) => other !== enemy && battle.enemies.has(other))
        if (others.length === 0) return
        const fewest = others.reduce((a, b) => (stacksOn(b) < stacksOn(a) ? b : a))
        addRoast(fewest, stacks)
      })
    }

    // For hits no character makes (Aha's Laughter): Ashen Roast's vulnerability and E6's RES reduction.
    const roastVulnerability = (stacks: number) =>
      stacks <= 0 ? 0 : (e >= 5 ? 0.165 : 0.15) + vulnBaseDelta + ((e >= 5 ? 0.055 : 0.05) + vulnPerStackDelta) * (stacks - 1)
    battle.registerEnemyDebuffs(`${me} Ashen Roast`, (enemy) => {
      const stacks = stacksOn(enemy)
      return { vulnerability: roastVulnerability(stacks), resReduction: e >= 6 ? 0.03 * stacks : 0 }
    })

    /** The level corrections for an enemy (K15a): Fribbels' vulnerabilities are its maximum-level values. */
    const levelBuffs = (enemy: UnitId) => {
      const stacks = stacksOn(enemy)
      return [
        ...(stacks > 0 ? levelBuff('VULNERABILITY', vulnBaseDelta + vulnPerStackDelta * (stacks - 1), 'team', 'Jiaoqiu Ashen Roast') : []),
        ...(certain(battle.presence(enemy, id.halo)) ? levelBuff('VULNERABILITY', zoneVulnDelta, 'team', 'Jiaoqiu Zone', { damageType: 'ULT' }) : []),
      ]
    }
    const debuffState = (enemy: UnitId) => ({
      ashenRoastStacks: stacksOn(enemy),
      ultFieldActive: certain(battle.presence(enemy, id.halo)),
      e1DmgBoost: true,
      e6ResShred: true,
    })

    // One Technique entry (`StageAbility_Maze_Jiaoqiu_00_Modifier` `OnEnterBattle`): its Ashen Roast is inflicted during it (Acheron).
    const techniqueHit = (wave: number) => {
      battle.techniqueEntry(me, () => {
        battle.techniqueAttack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: TECHNIQUE_ATK, hit: 0, toughness: 0 }] }, wave)
        for (const enemy of battle.enemies.ids) addRoast(enemy, 1)
      })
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
              const target = battle.primary
              talentRoast(target)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, target, hit: 0, toughness: TOUGHNESS_BASIC }] })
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
              for (const enemy of [target, ...battle.adjacentEnemies(target)]) talentRoast(enemy)
              battle.attack({
                attacker: me,
                ability: 'SKILL',
                parts: [{ shape: 'blast', scaling: s.skill, adjacent: s.skillAdjacent, target, hit: 0, toughness: TOUGHNESS_SKILL, adjacentToughness: TOUGHNESS_SKILL_ADJACENT }],
              })
              addRoast(target, 1)
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              const enemies = battle.enemies.ids.filter((enemy) => battle.enemies.has(enemy))
              const highest = Math.max(0, ...enemies.map(stacksOn))
              layerTotal = highest
              if (highest > 0) for (const enemy of enemies) if (stacksOn(enemy) < highest) setRoast(enemy, highest)
              modifiers.apply({ id: id.zone, target: me, source: me, duration: { turns: ZONE_TURNS, tick: 'turnStart' } })
              triggersLeft = ZONE_TRIGGERS
              for (const enemy of enemies) putHalo(enemy)
              for (const enemy of enemies) talentRoast(enemy)
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
            }),
        },
      },

      quantities: {
        /** Ashen Roast stacks on the primary target. */
        ashen_roast: () => stacksOn(battle.primary),
        /** The most Ashen Roast stacks on any enemy on the field. */
        max_ashen_roast: () => Math.max(0, ...battle.enemies.ids.filter((x) => battle.enemies.has(x)).map(stacksOn)),
        /** Enemies on the field without Ashen Roast. */
        enemies_without_ashen_roast: () => battle.enemies.ids.filter((x) => battle.enemies.has(x) && stacksOn(x) === 0).length,
        zone_active: () => zoneUp(),
        /** His turns left before the Zone ends (0 without one). */
        zone_turns_left: () => modifiers.get(me, id.zone)?.turnsLeft ?? 0,
        zone_triggers_left: () => (zoneUp() ? triggersLeft : 0),
      },

      attackerState: (enemy) => ({
        characterConditionals: { ...debuffState(enemy), ehrToAtkBoost: lv.major(2), e2Dot: true },
        injectedBuffs: levelBuffs(enemy),
      }),

      teammateState: (_attacker, enemy) => ({ characterConditionals: debuffState(enemy), injectedBuffs: levelBuffs(enemy) }),

      onBattleStart: ({ techniques }) => {
        if (lv.major(1)) party.gainEnergy(me, BATTLE_START_ENERGY)
        if (!techniques) return
        battle.insertAtBattleStart(() => techniqueHit(1))
        timeline.bus.on('waveStarted', ({ wave }) => {
          if (downed() || !battle.techniqueAffectsWave(wave)) return
          techniqueHit(wave)
        })
      },
    }
  },
}
