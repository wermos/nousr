import type { Battle, HitPart, Member } from '../battle/battle'
import { ActionFields, reachedSetDistribution } from '../battle/hitProbability'
import type { EngineEvents, UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * The Herta (1401), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1401`) and Fribbels' `TheHerta.ts`
 * (`vendor/hsr-optimizer/src/lib/conditionals/character/1400/TheHerta.ts`). Erudition, Ice, 220 energy. All traces are taken as
 * unlocked, abilities at the kit text's levels (Lv10 / Lv12 with E3 for Skill and Talent, E5 for Ultimate and Basic ATK).
 *
 * Numbers (kit text; Lv10 -> Lv12): Basic 100% -> 110% (E5). Skill 70% -> 77%. Enhanced Skill 80% -> 88%, final AoE 40% -> 44%, stack
 * bonus 8% / 4% -> 8.8% / 4.4% per stack (Talent, E3). Ultimate 200% -> 220%, ATK +80% -> +88% (E5). Technique ATK +60%, 2 turns.
 * Energy: Basic +20 and +1 SP, Skill and Enhanced Skill +30 and -1 SP, Ultimate costs 220 and gives +5.
 *
 * What is kept where
 * - Interpretation (cap 42) is kit state per enemy (K1), an expected value: random-target hits add fractional stacks (K17/K22), and
 *   the cap is applied to the expectation (a threshold on an expected value, DESIGN.md "Known approximations").
 * - Answer (cap 99), Inspiration (cap 4), and the Ultimate's ATK buff / Technique buff (modifiers on her).
 * - Fribbels prices her with switches: `enhancedSkill`, `ultAtkBuff` (the +80% ATK), `interpretationStacks` and
 *   `totalInterpretationStacks` (only to scale the lumped hit, which NouSR normalises away: every part is priced per 100% of the
 *   kernel's hit, K11), `eruditionTeammate`, `e4EruditionSpdBuff`, `e6Buffs`. The one thing besides scaling that
 *   `interpretationStacks` changes is the +50% Skill DMG at the threshold, so the kit sends 42 while that boost is on and 1 otherwise.
 *   The Technique's ATK +60% is not in Fribbels: it is an injected `ATK_PERCENT` while the modifier lasts.
 *   Message From Beyond the Veil's +80% CRIT DMG (2+ Erudition) and E4's SPD reach teammates through Fribbels' own team count;
 *   the kit still sends the switches explicitly (a teammate's defaults count buffs as always on).
 *
 * Her ability configs were decoded on 2026-12-06 (`node tools/gamedata/fetch.mjs --extra Config/ConfigAbility/Avatar/Avatar_TheHerta_00_Ability.json
 * Config/ConfigCharacter/Avatar/Avatar_TheHerta_00_Config.json`, datamine 957e082; framework/validation/review-finitehsr-2026-12.md,
 * ledger 60). They settle the hit pattern, the Enhanced Skill's order and Message's rules below (confidence: decoded).
 *
 * Hit pattern of the Skill ("deals X to one designated enemy ... then to the targets hit by this instance and their adjacent targets,
 * repeating 2 times"): three waves (template `Avatar_TheHerta_00_SKL02`). Wave 1 hits the designated enemy only, wave 2 that enemy and
 * its neighbours, wave 3 those and THEIR neighbours (enemies within 2 places; `SKL02_Mark_Pre` spreads to the neighbours of the marked
 * enemies). So the designated enemy takes 3 hits, an adjacent one 2, a second neighbour (5 enemies) 1, all flat X. The Enhanced Skill
 * then ends with a final hit on EVERY enemy (below). Each wave and the final hit is its own `Battle.attack` call, so a break in wave 1
 * prices the later hits as broken, like consecutive hits in game. Ledger 22 confirms the widening (the neighbour took 2 bounces).
 *
 * Toughness (K7), internal units: 15 per hit received (every `StanceValue` in the config is 15), the Enhanced Skill's final hit
 * included: designated 3 x 15 + 15 = 60, adjacent 45, second neighbour 30, the others 15. The kit text's "toughness 60/0/30" gives
 * the designated total only; its 0 / 30 leave out the final hit's 15 (the config is the more specific source). Skill 45/0/30 (15 per
 * hit, no final hit), Basic 30/0/0, Ultimate 0/60/0.
 *
 * Enhanced Skill, in order (`Avatar_TheHerta_00_Skill21_Phase02`; K30: aimed at the enemy with the most Interpretation, ties to the one
 * nearest the middle enemy, then first in standing order; every other action and her teammates use the middle enemy)
 *   1. Consumes 1 Inspiration. N = the aimed enemy's stacks, plus (E1) 50% of the most among it and its neighbours (not rounded). N is
 *      read before the Skill changes any stack.
 *   2. +50% Ice DMG for the whole action if N >= 42 (Aloofly Honest; checked on E1's N, before the doubling below).
 *   3. 2+ Erudition (counted at battle start): N x 2.
 *   4. The aimed enemy's stacks are removed and re-added at 1 (E1: 15, even if it had fewer) BEFORE the hits; the re-add gives no Answer.
 *   5. +1 stack on it (Answer +1): it holds 2 (E1: 16) during the hits.
 *   6. The three waves of X (80% / 88% at E3), flat.
 *   7. The final hit on every enemy: 40% (44%) + N x 8% (8.8%) on the aimed enemy, + N x 4% (4.4%) on EVERY other enemy, including
 *      those 3+ places away that no wave reached; the others' bonus uses the aimed enemy's N, not their own stacks (ledger 22: 63 > 42).
 *      Fribbels lumps the whole Skill into one multiple; on the aimed enemy the sum is the same.
 *   8. Her own after-attack stacks land (below). E2: advance 35%.
 * Ledger 1 and 22 match this hit by hit (bounces 80% only; finals 40% + N x 16% / 8%). TH-C seen in game (framework ledger 90 / 99:
 * 2 -> 15 -> 16 -> 17 at E1). IN-GAME CHECK TH-A (the bonus on far enemies, 3+ places away; supported by ledger 99, not measured);
 * (d) whether E1's re-add at 15
 * applies to an enemy with fewer than 15 (config: `LayerAddWhenStack` 15 on a fresh add, read as "starts at 15", inferred).
 *
 * Aloofly Honest and Message From Beyond the Veil react to any ALLY attack (`actionUsed` of a character or memosprite; a summon's action
 * is its owner's, as in the rest of the repo; Additional DMG parts are not attacks, nor are actions with no damage part):
 *   - 1 stack on each enemy hit (scaled by the chance it was hit); in the config it lands before each enemy's first hit
 *     (`SkillTree01_Regen` OnBeforeHit), here after the action, but before Message's stacks (the only thing that reads it);
 *   - 3 fixed energy (no Energy Regeneration Rate) per enemy hit, at most 5 targets, at least 3 with 2+ Erudition. Expected value over
 *     the exact distribution of the number of distinct enemies hit (`reachedSetDistribution`). An enemy the action defeats counts
 *     (local fork 2026-12-13, framework job loose-ends: `_Hit_Count` grows in OnBeforeHit; each attack's own field, `ActionFields`;
 *     before, the defeated were left out: ledger 180's ~8.4 Energy on PF 2028 node 2), and gets its +1 before it leaves;
 *   - Message, only with 2+ Erudition at battle start (`PointB2_Ally` is added by `PointB2_Listen` only when `_Mage_Count >= 2`;
 *     `STACKS_NEED_TWO_ERUDITION`; TH-B seen in game, framework ledger 99): after the attack a loop of 1 stack (+2 more if the attacker is an Erudition
 *     CHARACTER: a memosprite is not; a summon's action is logged as its owner's, so Jing Yuan's Lightning-Lord gives the +2), each
 *     stack on the hit enemy with the most stacks BELOW 42 (ties: nearest the middle, then standing order); a stack with every hit enemy
 *     capped is lost. Exact over the random hit sets.
 *   "Ally" includes The Herta herself (the text says "ally targets", not "other"). All stacks inflicted count for Answer, those at the
 *   cap too (the config's capped branch still adds the Answer). The Skill's own stack is before its hits.
 * IN-GAME CHECK: (a) does her own attack trigger these (stacks and energy on her own Basic/Skill)? Use Basic ATK and compare the target's
 * stacks and her energy (20 + 3 per target). (d) Do memosprite and summon attacks count (built: yes, memosprites as allies, a summon as
 * its owner)? (e) Does a summon's hit count as an Erudition attacker for Message's +2 (Lightning-Lord with Jing Yuan)? Built: yes,
 * about 6 extra stacks per Jing Yuan turn; the config's +2 tests the attacking entity's path, which leans to +1 for a battle event.
 * Look: the most-stacked enemy's count before and after one Lightning-Lord action (+3 per hit, or +1). docs/in-game-checks.md, check 39.
 *
 * Talent: 1 stack on each enemy at battle start, then 25 on one enemy (with an enemy profile the middle one, K2: "a random enemy,
 * prioritizing Elite"). Both count for Answer. Stages (2026-12-04): every enemy that enters later gets 1 stack as it is created (a later
 * wave's, a Pure Fiction respawn, a summon: OnListenCharacterCreate, 2026-12-08). The 25 at every wave start, the first included, go to
 * the highest rank, then the highest current HP (`MAvatar_TheHerta_00_ExtraMark` OnEnterBattle: TargetSortByProperty CurrentHP, then
 * MonsterRank; independent of the targeting setting; standing order on a full tie, where the game shuffles; re-review 2026-12-08 items
 * 3-4, IN-GAME CHECK TH-W). A defeated enemy's stacks are transferred one at a time (`Passive_MagicMark` OnBeforeDying / OnBeforeEscape),
 * each to the first other marked enemy below 42 in that same order (rank, then current HP): a capped enemy is skipped and the rest
 * spill to the next; what nobody below 42 can take is lost; NOT counted for Answer (re-review 2026-12-08 item 1, IN-GAME CHECK TH-T;
 * also whether a transfer counts as inflicting, and whether stacks of a wave's last enemy carry into the next wave: here they are lost).
 *
 * Ultimate: Rearrangement: with an enemy profile no change (every generic enemy is Elite-level, K30). In a stage the stacks are
 * re-dealt, the highest counts to the highest ranks, then the highest current HP (`Skill03_Phase02`; re-review 2026-12-08 item 2,
 * IN-GAME CHECK TH-R). ATK +80% for 3 of HER turns, applied before the hit
 * (the text lists it first) and counted at the end of her turns, the immediate turn after the Ultimate being the first (the Ultimate is
 * cast between turns). Then: she acts at once (advance 100%), +1 Inspiration (max 4; E2 +1 more, also +1 when entering combat).
 * Multiple = 200% (+1% per Answer, Answer is kept: the text does not say the Ultimate spends it) (+ E6: 140% for 3+ enemies, 250% for 2, 400% for 1;
 * Fribbels uses 140% for 2).
 * Settled by the data: `Avatar_TheHerta_00_Skill03_Phase02` reads ExtraDamage and never removes it (framework
 * review-finitehsr-2026-12.md section 2; docs/in-game-checks.md check 37).
 *
 * Teammates: E4 SPD +12% for every Erudition character in the team (a timeline modifier on each, base-SPD percent); Fribbels'
 * switch reaches the kernel. The 80% CRIT DMG needs 2+ Erudition: the kernel counts it from the team.
 *
 * Team policy: `skill` is the Enhanced Skill while she has Inspiration and costs 1 Skill Point either way, so a rule like
 * "skill when team.skill_points >= N, else basic" works. Quantities: `inspiration`, `enhanced`, `answer`, `interpretation_target` (stacks
 * on the enemy her Enhanced Skill would aim at), `interpretation_primary`, `interpretation_1`..`_5` (by standing position), `ult_buff`.
 *
 * NOT MODELLED
 * - (Rearrangement and the transfer on death are modelled for stage runs since 2026-12-04, see above.)
 * - The Technique's Simulated Universe part; its own Attack hit (no toughness-only hit in the engine).
 * - Loss of her traces' effects when she is downed: the stack and energy reactions stop and every enemy's Interpretation is removed
 *   (`MagicMark` RemoveWhenCasterDead, re-review 2026-12-08 item 19); CRIT DMG / SPD buffs stay.
 * - Stacks are not capped per random outcome (expected value), see above.
 */

const MAX_ENERGY = 220
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const ALOOFLY_ENERGY_PER_TARGET = 3
const ALOOFLY_MAX_TARGETS = 5
const ALOOFLY_MIN_TARGETS_ERUDITION = 3

const STACK_CAP = 42
const ANSWER_CAP = 99
const INSPIRATION_CAP = 4
const START_STACKS = 1
const WAVE_STACKS = 25
const E1_RESET = 15
const NORMAL_RESET = 1
const E1_SHARE = 0.5
const MESSAGE_STACKS = 1
const MESSAGE_ERUDITION_STACKS = 2
const ANSWER_PER_STACK = 0.01
const TECHNIQUE_ATK = 0.6
const E2_ADVANCE = 0.35
const E4_SPD = 0.12
const ULT_ATK_TURNS = 3
const TECHNIQUE_TURNS = 2
const INSTANCES = 3

/**
 * Whether Message From Beyond the Veil's after-attack stacks need 2+ Erudition in the team. Yes in her ability config: the listener
 * on every ally (`MAvatar_TheHerta_00_PointB2_Ally`) is added only by `PointB2_Listen`, which `SkillTree02` adds at OnEnterBattle
 * when `_Mage_Count >= 2` (decoded 2026-12-06; IN-GAME CHECK TH-B).
 */
const STACKS_NEED_TWO_ERUDITION = true

const TOUGHNESS_BASIC = 30
const TOUGHNESS_HIT = 15
const TOUGHNESS_ULT = 60

const EPS = 1e-9

export const ULT_ATK_MODIFIER = 'theHerta.ult_atk'
export const TECHNIQUE_MODIFIER = 'theHerta.technique_atk'
export const E4_MODIFIER = 'theHerta.e4_spd'

/** Ability multiples by eidolon (E3: Skill and Talent Lv12; E5: Ultimate and Basic ATK Lv12). */
export function theHertaScalings(eidolon: number) {
  const l3 = eidolon >= 3
  const l5 = eidolon >= 5
  return {
    basic: l5 ? 1.1 : 1.0,
    skill: l3 ? 0.77 : 0.7,
    enhanced: l3 ? 0.88 : 0.8,
    enhancedAoe: l3 ? 0.44 : 0.4,
    /** Per stack, on the designated enemy; the others get half. */
    stackPrimary: l3 ? 0.088 : 0.08,
    stackOther: l3 ? 0.044 : 0.04,
    ult: l5 ? 2.2 : 2.0,
    ultAtk: l5 ? 0.88 : 0.8,
  }
}

/** The Ultimate's multiple: base + 1% per Answer + E6's bonus by enemy count (140% for 3+, 250% for 2, 400% for 1). */
export function theHertaUltMultiple(eidolon: number, answer: number, enemyCount: number): number {
  const e6 = eidolon >= 6 ? (enemyCount >= 3 ? 1.4 : enemyCount === 2 ? 2.5 : 4.0) : 0
  return theHertaScalings(eidolon).ult + answer * ANSWER_PER_STACK + e6
}

export interface SkillPartPlan {
  /** Position in standing order, from 0. */
  enemy: number
  scaling: number
  toughness: number
}

/**
 * One Skill's attack parts, in the order of her ability config. `instances` are the three waves of "repeating 2 times" (flat
 * hits, 15 toughness each); `tail` is the Enhanced Skill's final hit, one part per enemy (none for the plain Skill): the 40% plus
 * the stack bonus, `counted x 8%` on the target and `counted x 4%` on every other enemy (x2 when `eruditionBonus`), 15 toughness
 * each. `counted` is N, read before the Skill changes any stack. Source: `Avatar_TheHerta_00_Skill21_Phase02` (final hit
 * `S03_Mark_Count x SkillP01[0] + Skill21[2]` on the target, `x SkillP01[1]` on the others, `StanceValue` 15) and template
 * `Avatar_TheHerta_00_SKL02` (`DV_DamageRatio1` = `Skill21[0]` per wave hit, `StanceValue` 15), datamine 957e082 (decoded).
 */
export function theHertaSkillPlan(args: {
  eidolon: number
  enemyCount: number
  target: number
  enhanced: boolean
  counted?: number
  eruditionBonus?: boolean
}): { instances: SkillPartPlan[][], tail: SkillPartPlan[] } {
  const s = theHertaScalings(args.eidolon)
  const x = args.enhanced ? s.enhanced : s.skill
  const doubled = args.eruditionBonus === true ? 2 : 1
  const counted = args.enhanced ? (args.counted ?? 0) : 0
  const instances: SkillPartPlan[][] = []
  for (let k = 0; k < INSTANCES; k++) {
    const hits: SkillPartPlan[] = []
    for (let i = 0; i < args.enemyCount; i++) {
      if (Math.abs(i - args.target) <= k) hits.push({ enemy: i, scaling: x, toughness: TOUGHNESS_HIT })
    }
    instances.push(hits)
  }
  const tail: SkillPartPlan[] = !args.enhanced
    ? []
    : Array.from({ length: args.enemyCount }, (_, i) => ({
        enemy: i,
        scaling: s.enhancedAoe + counted * (i === args.target ? s.stackPrimary : s.stackOther) * doubled,
        toughness: TOUGHNESS_HIT,
      }))
  return { instances, tail }
}

/** Kit options (schema/kit-options/1401.schema.json). */
export interface TheHertaOptions {
  /**
   * Whom her Enhanced Skill aims at. 'most-stacks' (default, K30): the enemy with the most Interpretation, ties nearest the middle.
   * 'boss': the highest-rank enemy standing (boss > elite > minion), then the most Interpretation, then K30's tie rule. A play
   * choice (user, 2026-12-06: the optimizer searches it per node, like Pearl's Technique target).
   */
  aim?: 'most-stacks' | 'boss'
}

export const TheHerta: Kit = makeTheHerta()

export function makeTheHerta(options: TheHertaOptions = {}): Kit {
  const aimRule = options.aim ?? 'most-stacks'
  return {
  characterId: '1401',
  path: 'Erudition',
  element: 'Ice',
  maxEnergy: MAX_ENERGY,
  // Fribbels has no buffed version of her: only the original kit (K13).
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic'], majorTraces: [] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const me = self.key
    const e = self.eidolon
    // Ability levels (K15, K15a): Basic ATK's multiple scales by the table's ratio. The Skill, Ultimate and Talent are not level-aware
    // (their Fribbels-side parts are priced at the maximum level), so a lower level of those warns.
    const lv = levelsOf(self)
    const base = theHertaScalings(e)
    const s = { ...base, basic: base.basic * lv.ratio('basic', '140101', 0) }
    const ids = battle.enemies.ids
    const modifiers = timeline.modifiers

    const stacks = new Map<UnitId, number>(ids.map((id) => [id, 0]))
    let answer = 0
    let inspiration = 0
    /** What she is pricing right now, so `attackerState` sends the switches of that action. */
    let inFlight: { enhanced: boolean, boost: boolean } | undefined
    /** The attacks of each ally action in progress, by action serial (Additional DMG parts left out). */
    const pending = new Map<number, { attacks: HitPart[][], fields: UnitId[][] }>()

    const stackOf = (id: UnitId) => stacks.get(id) ?? 0
    const eruditionCount = () => battle.members.filter((m) => m.kit.path === 'Erudition').length
    const downed = () => party.get(me).downed

    /** Inflicts `amount` (expected) stacks: capped at 42, and every stack inflicted counts for Answer. */
    const inflict = (enemy: UnitId, amount: number) => {
      if (!(amount > 0)) return
      stacks.set(enemy, Math.min(STACK_CAP, stackOf(enemy) + amount))
      answer = Math.min(ANSWER_CAP, answer + amount)
    }

    /** Enemy indexes, the one with the most stacks first (`count`: the stacks now by default); ties go nearest the middle enemy, then standing order. */
    const ranking = (count: (i: number) => number = (i) => stackOf(ids[i]!)): number[] => {
      const primary = ids.indexOf(battle.primary)
      return ids
        .map((_, i) => i)
        .sort((a, b) => {
          const d = count(b) - count(a)
          if (Math.abs(d) > EPS) return d
          return Math.abs(a - primary) - Math.abs(b - primary) || a - b
        })
    }
    // A policy rule that names the main target (`enemy_target`) is the player's aim and comes first (local fork 2026-12-18, framework job
    // as-n2-calib round 2: rec-0041 / rec-0030 show five Enhanced Skills moved from the Guide to the left Arm by the player's ring,
    // decode rec-1218-n2 section 9 item 6). Otherwise the aim option (K30).
    const aim = () => battle.ruleEnemyTarget ?? (aimRule === 'boss'
      ? ids[ranking((i) => rankOf(ids[i]!) * 1000 + stackOf(ids[i]!))[0]!]!
      : ids[ranking()[0]!]!)

    // ---- stages: ranks, waves, transfers (enemies die and waves follow only in a stage run)
    const rankOf = (id: UnitId) => ({ boss: 2, elite: 1, minion: 0 })[battle.enemies.specOf(id).rank ?? 'elite']
    /**
     * Enemies in the order the config picks them for stacks (`TargetSortByProperty CurrentHP` desc, then `MonsterRank` desc: rank first,
     * then current HP), standing order on a full tie (the game's own order there is a shuffle). Used by the Rearrangement, the transfer
     * on death and the 25 stacks at a wave start (re-review 2026-12-08 items 1-4).
     */
    const byRankThenHp = (list: readonly UnitId[]): UnitId[] =>
      list.map((id, i) => ({ id, i, rank: rankOf(id), hp: battle.enemies.hp(id) }))
        .sort((a, b) => b.rank - a.rank || b.hp - a.hp || a.i - b.i)
        .map((x) => x.id)
    /** The Ultimate's Rearrangement: the highest counts to the highest ranks, then the highest current HP. */
    const rearrange = () => {
      if (!battle.enemies.mortal) return
      const counts = ids.map(stackOf).sort((a, b) => b - a)
      byRankThenHp(ids).forEach((id, k) => stacks.set(id, counts[k]!))
    }
    // A defeated enemy's stacks (`MAvatar_TheHerta_00_Passive_MagicMark` OnBeforeDying; the same loop on OnBeforeEscape): one at a time,
    // each to the first marked enemy below the cap 42 in `byRankThenHp` order. Adding one never changes that order, so in expected value
    // this fills the first one to 42, then the next; what no enemy below 42 can take is lost. No Answer (re-review 2026-12-08 item 1, TH-T).
    timeline.bus.on('enemyDefeated', ({ enemy }) => {
      let left = stackOf(enemy)
      stacks.delete(enemy)
      for (const to of byRankThenHp(ids.filter((id) => stacks.has(id)))) {
        if (!(left > EPS)) break
        const room = STACK_CAP - stackOf(to)
        if (!(room > EPS)) continue
        const moved = Math.min(room, left)
        stacks.set(to, stackOf(to) + moved)
        left -= moved
      }
    })
    // "When enemy targets enter combat": 1 stack on every enemy created after the battle starts, a new wave's, a Pure Fiction respawn
    // (the battle event's SummonMonster) or a summon. Data: MAvatar_TheHerta_00_Passive_MagicMark_Caster, OnListenCharacterCreate on
    // TeamDark: adds MagicMark (LayerAddWhenStack 1) to a new enemy that has none (framework review-harsh F-25). The opening enemies
    // are on the field before the kits are made, so this sees only later ones (battle start gives theirs, onBattleStart).
    timeline.bus.on('unitAdded', ({ unit }) => {
      if (downed() || !battle.enemies.known(unit)) return
      inflict(unit, START_STACKS)
    })
    // `MAvatar_TheHerta_00_MagicMark` has RemoveWhenCasterDead: every enemy's Interpretation goes when she is downed (re-review
    // 2026-12-08 item 19); her reactions stop too (`downed()`).
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) stacks.clear()
    })
    timeline.bus.on('waveStarted', ({ enemies }) => {
      if (downed()) return
      // `MAvatar_TheHerta_00_ExtraMark` OnEnterBattle: the highest rank, then the highest current HP (re-review 2026-12-08 item 4).
      const elite = byRankThenHp(enemies)[0]
      if (elite !== undefined) inflict(elite, WAVE_STACKS)
    })

    /** N: the stacks the Enhanced Skill's bonus counts (E1: plus half of the most among the target and its neighbours). */
    const countedStacks = (target: UnitId) => {
      const own = stackOf(target)
      if (e < 1) return own
      const most = Math.max(own, ...battle.adjacentEnemies(target).map(stackOf))
      return own + E1_SHARE * most
    }

    const ultBuffUp = () => modifiers.has(me, ULT_ATK_MODIFIER)

    const runSkill = (enhanced: boolean) => {
      const target = enhanced ? aim() : battle.primary
      const targetIndex = ids.indexOf(target)
      const counted = enhanced ? countedStacks(target) : 0
      const boost = enhanced && counted >= STACK_CAP - EPS
      const plan = theHertaSkillPlan({
        eidolon: e,
        enemyCount: ids.length,
        target: targetIndex,
        enhanced,
        counted,
        eruditionBonus: eruditionCount() >= 2,
      })
      if (enhanced) inspiration -= 1
      // Enhanced: the aimed enemy's stacks are removed and re-added at 1 (E1: 15) BEFORE the hits, with no Answer for the re-add;
      // then the Skill's +1 (both kinds), which counts for Answer.
      if (enhanced && stackOf(target) > 0) stacks.set(target, e >= 1 ? E1_RESET : NORMAL_RESET)
      inFlight = { enhanced, boost }
      try {
        inflict(target, 1)
        const parts = (hits: SkillPartPlan[]): HitPart[] =>
          hits.map((h) => ({ shape: 'single', target: ids[h.enemy]!, scaling: h.scaling, hit: 0, toughness: h.toughness }))
        for (const hits of plan.instances) battle.attack({ attacker: me, ability: 'SKILL', parts: parts(hits) })
        if (plan.tail.length > 0) battle.attack({ attacker: me, ability: 'SKILL', parts: parts(plan.tail) })
      } finally {
        inFlight = undefined
      }
      // Not when an enemy counter downed her during the Skill (drawn enemy targets; job pf-cc found it).
      if (enhanced && e >= 2 && timeline.has(me)) timeline.advance(me, E2_ADVANCE)
    }

    // Each attack's field (the line when it was dealt): an enemy the action takes to 0 HP is in limbo, off `ids`, by the time the
    // action's `actionUsed` runs, but it was hit (local fork 2026-12-13, framework job loose-ends; `ActionFields`).
    const fields = new ActionFields(battle.enemies)
    timeline.bus.on('actionStarted', ({ serial }) => fields.started(serial))
    timeline.bus.on('attackResolved', (attack) => {
      const serial = battle.actionSerialInProgress
      const field = fields.attack(serial)
      if (serial === undefined) return
      const parts = attack.parts.filter((p) => p.additional !== true)
      if (parts.length === 0) return
      const entry = pending.get(serial) ?? { attacks: [], fields: [] }
      entry.attacks.push([...parts])
      entry.fields.push(field)
      pending.set(serial, entry)
    })

    // After an ally attacked: Aloofly Honest (stacks and energy) and Message From Beyond the Veil (stacks).
    timeline.bus.on('actionUsed', (action: EngineEvents['actionUsed']) => {
      const entry = pending.get(action.serial)
      pending.delete(action.serial)
      const actionEnemies = fields.enemiesOf(action.serial)
      if (entry === undefined || !battle.isAlly(action.actor) || downed()) return
      const erudition = eruditionCount()
      // Every enemy its attacks were dealt on, those it took to 0 HP (still in limbo) included: Aloofly's +1 and its target count land
      // on each enemy's first hit (`SkillTree01_Regen` OnBeforeHit sets `_Hit_Count`), so an enemy the attack defeats counts (framework
      // ledger 180's leftover Energy: The Herta's Skill and Dan Heng PT's Souldragon defeating 5 at 96.2 AV on PF 2028 node 2 counted
      // 3 each, the game 5). Its stacks go to the others when it leaves (the transfer on death, at the settle after this).
      const list = actionEnemies ?? [...ids]
      const distribution = reachedSetDistribution({ attacks: entry.attacks, enemies: list, fields: entry.fields, primary: battle.primary, gone: (id) => battle.enemies.known(id) && !battle.enemies.has(id) })
      const attackerIsErudition = battle.isCharacter(action.actor) && battle.member(action.actor).kit.path === 'Erudition'
      const messageOn = !STACKS_NEED_TWO_ERUDITION || erudition >= 2
      const messageStacks = messageOn ? MESSAGE_STACKS + (attackerIsErudition ? MESSAGE_ERUDITION_STACKS : 0) : 0
      const now = list.map(stackOf)
      /** Per standing enemy (`ids` index), its index in `list` (Message picks among the hit enemies still standing, `ranking` order). */
      const inList = ids.map((id) => list.indexOf(id))
      /** Expected stack change per enemy, and the expected stacks inflicted (all count for Answer, at the cap too). */
      const gain = list.map(() => 0)
      let inflicted = 0
      /** P(K >= n) for the number K of distinct enemies hit. */
      const atLeast = Array<number>(list.length + 2).fill(0)
      for (const [mask, p] of distribution) {
        if (mask === 0) continue
        // Per set of enemies hit: Aloofly's +1 on each first (it lands on each enemy's first hit: `SkillTree01_Regen` OnBeforeHit),
        // then Message's stacks one at a time (`PointB2_Ally` OnAfterAttack, a loop of 1, or 1 + 2 for an Erudition attacker): each on
        // the hit enemy with the most stacks below the cap; none when every hit enemy is capped (lost, its Answer still counts).
        // Message picks among the hit enemies still standing (as before 2026-12-13: whether it can pick one the attack defeated is
        // not settled by the data; its stacks would reach the same enemy through the transfer on death in most cases).
        const after = [...now]
        let k = 0
        list.forEach((_, i) => {
          if (mask & (1 << i)) {
            after[i] = Math.min(STACK_CAP, after[i]! + 1)
            k++
          }
        })
        for (let n = 1; n <= k; n++) atLeast[n]! += p
        for (let j = 0; j < messageStacks; j++) {
          const best = ranking((s) => (inList[s]! < 0 ? -1 : after[inList[s]!]!))
            .find((s) => inList[s]! >= 0 && (mask & (1 << inList[s]!)) !== 0 && after[inList[s]!]! < STACK_CAP - EPS)
          if (best !== undefined) after[inList[best]!] = Math.min(STACK_CAP, after[inList[best]!]! + 1)
        }
        list.forEach((_, i) => {
          gain[i]! += p * (after[i]! - now[i]!)
        })
        inflicted += p * (k + messageStacks)
      }
      const floor = erudition >= 2 ? ALOOFLY_MIN_TARGETS_ERUDITION : 0
      let targets = floor
      for (let n = floor + 1; n <= ALOOFLY_MAX_TARGETS; n++) targets += atLeast[n] ?? 0
      list.forEach((id, i) => stacks.set(id, Math.min(STACK_CAP, now[i]! + gain[i]!)))
      answer = Math.min(ANSWER_CAP, answer + inflicted)
      party.gainEnergy(me, ALOOFLY_ENERGY_PER_TARGET * targets, { fixed: true })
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
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              runSkill(inspiration >= 1)
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY - EPS,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              rearrange()
              modifiers.apply({ id: ULT_ATK_MODIFIER, target: me, source: me, duration: { turns: ULT_ATK_TURNS, tick: 'turnEnd' } })
              battle.attack({
                attacker: me,
                ability: 'ULT',
                parts: [{ shape: 'aoe', scaling: theHertaUltMultiple(e, answer, ids.length), hit: 0, toughness: TOUGHNESS_ULT }],
              })
              party.gainEnergy(me, ULT_ENERGY)
              inspiration = Math.min(INSPIRATION_CAP, inspiration + (e >= 2 ? 2 : 1))
              if (timeline.has(me)) timeline.advance(me, 1)
            }),
        },
      },

      quantities: {
        inspiration: () => inspiration,
        enhanced: () => inspiration >= 1,
        answer: () => answer,
        interpretation_target: () => stackOf(aim()),
        interpretation_primary: () => stackOf(battle.primary),
        ult_buff: () => ultBuffUp(),
        // By standing position on the field now (a stage's field changes: positions 1 to 5, 0 where nobody stands).
        ...Object.fromEntries(Array.from({ length: battle.enemies.mortal ? 5 : ids.length }, (_, i) => [
          `interpretation_${i + 1}`,
          () => (ids[i] === undefined ? 0 : stackOf(ids[i]!)),
        ])),
      },

      attackerState: () => {
        const injected: InjectedBuff[] = modifiers.has(me, TECHNIQUE_MODIFIER)
          ? [{ stat: 'ATK_PERCENT', value: TECHNIQUE_ATK, target: 'self', label: "The Herta's Technique" }]
          : []
        return {
          characterConditionals: {
            enhancedSkill: inFlight?.enhanced ?? false,
            ultAtkBuff: ultBuffUp(),
            // Only the +50% Skill DMG at the threshold depends on this in the kernel once scaling is normalised away.
            interpretationStacks: inFlight?.boost === true ? STACK_CAP : 1,
            totalInterpretationStacks: Math.max(1, Math.min(ANSWER_CAP, Math.round(answer))),
            eruditionTeammate: true,
            e1BonusStacks: true,
            e4EruditionSpdBuff: true,
            e6Buffs: true,
          },
          injectedBuffs: injected,
        }
      },

      teammateState: () => ({
        characterConditionals: { eruditionTeammate: true, e4EruditionSpdBuff: true },
      }),

      onBattleStart: ({ techniques }) => {
        for (const id of ids) inflict(id, START_STACKS)
        // The 25: in a stage the config's own pick (rank, then current HP), whatever the targeting setting (re-review 2026-12-08 item 3);
        // with an enemy profile the middle enemy (K2).
        inflict(battle.enemies.mortal ? byRankThenHp(ids)[0]! : battle.primary, WAVE_STACKS)
        if (e >= 2) inspiration = Math.min(INSPIRATION_CAP, inspiration + 1)
        if (techniques) {
          modifiers.apply({ id: TECHNIQUE_MODIFIER, target: me, source: me, duration: { turns: TECHNIQUE_TURNS, tick: 'turnEnd' } })
        }
        if (e >= 4) {
          for (const m of battle.members) {
            if (m.kit.path === 'Erudition') modifiers.apply({ id: E4_MODIFIER, target: m.key, source: me, spdPct: E4_SPD })
          }
        }
      },
    }
  },
  }
}
