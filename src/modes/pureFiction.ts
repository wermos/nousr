import { shareOnStanding } from '../battle/battle'
import type { Battle } from '../battle/battle'
import type { EnemySpec, WaveController } from '../battle/enemies'
import { AHA_ID } from '../battle/elation'
import { elationBasicLevelDamage, punchlineFactor } from '../battle/elationLevels'
import { drawOnStanding } from '../battle/randomDraws'
import { ACTION_GAUGE } from '../engine/timeline'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import type { Element } from '../scenario/types'
import type { Stage } from '../stage/stage'
import type { ModeModule, ModeOptions, ModeScore, PreparedMode, ScorePart, StageModeInstance } from './mode'
import { isRecord, scoreTargets, STARWARD, starwardScore } from './mode'
import { type StageBuffChoice, stageBuffNotes } from './stageBuffs'
import { StageEffects } from './stageEffects'

/**
 * Pure Fiction (local fork, 2026-12-05), as the game data has it: DimbreathBot/TurnBasedGameData @ 957e082, decoded from the ability
 * configs fetched into `.gamedata-stages/Config/ConfigAbility/BattleEvent/` (FantasticStoryHard_Scoring_Ability, FantasticStory_
 * Wave_Ability, FantasticStoryHard_Ability_6) with the stage tables (StageInfiniteWaveConfig, MazeBuff 3031221-3031224). Postfix
 * expressions were decoded and their DynamicHashes named with the game's 32-bit string hash; every rule below names its source.
 *
 * SPAWNS (TextMapEN 4152100066188604 "non-Boss enemy units will continuously respawn after being defeated"; StageInfiniteWaveConfig):
 * each wave has a spawn queue (`pf.waves[i].spawn_queue`), at most `max_on_field` (5) on the field and at most `max_monster_count`
 * units in all. A defeated non-Boss unit is replaced by the next in the queue, its first turn after `pf.battle_event.respawn_delay_ratio`
 * (0.3) of a full gauge: BattleEventAbility_SummonMonsterInfinite_Insert's SummonMonster DelayRatio = #BattleEvent[0] = BattleEvent 31001
 * ParamList[0] (datamine audit 2026-12 B7; the generator decodes it). The units on the field at a wave's start: their own
 * InitialDelayRatio (`EnemySpec.initialDelay`).
 * WAVE ABILITY (FantasticStory_Wave_Ability_0001, on every enemy of the wave): StackProperty "AttackAddedRatio" = #ADF_1 (DynamicHashes
 * 462955996) and "HPAddedRatio" = #ADF_2 (59671469), the wave's ParamList[0] / [1] (hashes named with the game's string hash; datamine
 * audit 2026-12 A5): ATK x (1 + p1), Max HP x (1 + p2). This period: [0, 4|6], [0.05, 9|12], [0.12, 42|57] (nodes 1-2 | node 3).
 * The modifier has no `KeepOnDeathrattle` flag (stage file `wave_ability.hp_kept_at_death`, decoded by the generator), so a dying enemy
 * loses the added HP before its death passives run: they read Max HP / (1 + p2) (`EnemyProfile.deathHpRatio`; framework DP1, recording
 * 2026-12-07: a Juvenile Sting's 50% blast in wave 2 (x10) hit for 50% of its base 39,394).
 * BOSS (FantasticStory_BaseAbility_2210, OnListenCharacterDie): every non-Boss unit defeated (not by the wave-clear sweep) deals True
 * DMG of 3% (MazeBuff 3031221 param 3) of the Boss's Max HP to one rank >= 3 enemy on the field (Elite, LittleBoss, BigBoss), or,
 * with none (wave 1), 1/20 of the Max HP of the "Fictional Ensemble" (monster 8003060, the first unit of every wave-1 queue,
 * unselectable: it is not on the field here). Defeating a rank >= 3 unit or the Ensemble clears the wave: every other enemy is
 * force-killed (no score, no Grit).
 * SCORE (FantasticStoryHard_Scoring_Ability_0003, ScoringGroup 203): the Ensemble is worth HPScore 8,000, a rank >= 3 enemy 16,000.
 * On each HP loss: CurrentHPPercentage = ceil(HP ratio x 400) / 400, and the points so far = HPScore x (1 - CurrentHPPercentage), in
 * whole points (int()). Minions are worth nothing directly (KillScore 0). So a node is worth at most 8,000 + 16,000 + 16,000 = 40,000;
 * the targets are for node 1 + node 2 (ChallengeStoryTargetConfig: 40k / 50k / 60k; Starward 60k / 75k / 90k over 3 nodes).
 * GRIT (FantasticStory_BaseAbility_2210 and _BaseAddOn, MazeBuff 3031221 = [100, 0.3, 0.03, 0.05, 0.05, 100], 3031222 = [2]):
 * gauge 100; +5 per non-Boss unit defeated; +2 each time Punchline is gained (outside Surging Grit). At 100: SURGING GRIT
 * (FantasticStory_BaseAbility_2210_Insert / _EnterFever, MazeBuff 3031224 = [20, 0.5, 0.5, 40]): Grit to 0; a timer battle event
 * with base SPD 100 (it lasts until its turn: 100 action value); while it lasts, enemies take +50% DMG ("AllDamageTypeTakenRatio"),
 * Aha's SPD +40, kills return 5 Grit each (capped at 30 = 100 x 0.3), which becomes the Grit when it ends; Aha immediately gains an
 * extra turn with a fixed 20 Punchline in which Elation Skill DMG is 50%.
 * CONCORDANT TRUCE (MazeBuff 3031223 = [15, 3.5, 1], _BeforeFever, battle event 30505): every enemy defeated gives 1 Punchline (any
 * team: Aha appears with Punchline); in every Aha Instant the stage's Elation Skill deals 15 hits of Imaginary Elation DMG at
 * "DamagePercentage" 3.5, each to a random enemy still above 0 HP. It takes its turn in the Instant at its Participant ID, 149 (`CONCORDANT_TRUCE_PRIORITY`, local
 * fork 2026-12-08; before: at the Instant's start), priced with the Punchline taken into account then (the live pool on a natural
 * turn, which kills earlier in the Instant have raised); its kills are settled before the next Elation Skill.
 *
 * APPROXIMATIONS (each a run note): the Concordant Truce hit is priced as Elation DMG of a unit at the stage's level (`concordantTruce`)
 * with no Elation, no CRIT and no DMG boost (base x 3.5 x Punchline factor x DEF x RES x DMG taken x broken x the holder's War Armor /
 * Book-Smart / unbroken Safeguard reductions; DMG taken and DEF / RES down include kits' registered enemy debuffs and the holder's broken
 * Safeguard and Entomon Eulogy layers); its 15 hits are shared out
 * among the enemies still above 0 HP like a stage bounce (expected value; each hit picks anew in the data, see `concordantTruce`;
 * IN-GAME CHECK PF-T1) and deal no toughness; Surging Grit starts at once when the gauge fills (the game
 * inserts it after the action); "each time Punchline is gained" is one gain event; a gain whose amount is an expected value of an
 * event that surely happened (Sparxie's gifts: one of two amounts) is one event, and a gain that only may have happened (Silver Wolf
 * LV.999's Funky Munch Bean box, `punchlineChanged.chance` < 1) is `chance` of one (local fork 2026-12-09, framework job
 * elation-pf-n1: before, every such expected box counted as a whole event, about +70 Grit over PF 2028 node 1's first 155 AV, an
 * extra Surging Grit the Monte Carlo seeds did not get).
 * KILL ENERGY (2026-12-05, datamine audit B4): the stage file's `kill_energy` (5 here: BattleEvent 31001 binds `Local_SPAdd_Modify`,
 * FantasticStoryHard_Scoring_Ability, which re-adds the characters' `Local_SPAdd` with 5 instead of 10; TextMapEN 4152100066188604
 * "50% of normal"). The engine's generic rule runs it (src/battle/battle.ts `KillEnergy`); nothing in this module.
 *
 * CACOPHONY (2026-12-05): the scenario's `enemies.stage_buff`, as data (src/modes/stageBuffs.ts, data/stage-buffs/effects.json, the
 * primitives of src/modes/stageEffects.ts). This module gives the primitives Surging Grit (`while: surging-grit`) and Grit (`grit`),
 * reads their `aha-spd` when Surging Grit starts, and adds their Elation DMG taken to the Concordant Truce hits.
 */

/** "wave 1 ATK x1, HP x7; ..." from the stage file's `pf.waves[].wave_ability.params` ([ATK ratio, HP ratio]). */
function waveMultipliers(pf: Record<string, unknown>): string {
  const waves = Array.isArray(pf.waves) ? pf.waves : []
  return waves.map((w, i) => {
    const p = isRecord(w) && isRecord(w.wave_ability) && Array.isArray(w.wave_ability.params) ? w.wave_ability.params : []
    const [atk, hp] = [Number(p[0] ?? 0), Number(p[1] ?? 0)]
    return `wave ${i + 1} ATK x${+(1 + atk).toFixed(4)}, HP x${+(1 + hp).toFixed(4)}`
  }).join('; ')
}

export const PF_SOURCE = 'pf'
export const SURGING_GRIT_ID = 'pf.surging-grit'
export const SURGING_GRIT_SOURCE = 'pf.surging-grit'
const AHA_SPD_MODIFIER = 'pf.surging-grit.aha-spd'

/** FantasticStoryHard_Scoring_Ability_0003. */
export const FICTIONAL_ENSEMBLE_ID = 8003060
export const ENSEMBLE_HP_SCORE = 8000
export const BOSS_HP_SCORE = 16000
/** CurrentHPPercentage = ceil(HP ratio x 400) / 400. */
export const HP_STEPS = 400
/** FantasticStory_BaseAbility_2210: the Ensemble loses MaxHP / 20 (+ 0.0009999999) per kill. */
export const ENSEMBLE_KILLS = 20

/** MazeBuff 3031221 ParamList (FantasticStory_BaseAbility_2200 hands them to _2210 as ADF_1..6). */
export const PF_GRIT = {
  /** ADF_1: DV_EnterFeverValue, the gauge. */
  gauge: 100,
  /** ADF_2: the Grit returned after Surging Grit is capped at gauge x this. */
  returnCap: 0.3,
  /** ADF_3: DV_BeforeFeverEliteDmgRatio, the Boss's Max HP lost per non-Boss kill. */
  bossHpPerKill: 0.03,
  /** ADF_4: DV_BeforeFeverKillChargeRatio, Grit per kill as a share of the gauge. */
  perKill: 0.05,
  /** ADF_5: DV_FeverKillReturnRatio, Grit returned per kill during Surging Grit. */
  returnPerKill: 0.05,
  /** ADF_6: DV_FeverBESpeed, the Surging Grit timer's base SPD (it lasts until its turn). */
  timerSpd: 100,
} as const

/** Fribbels' ElationDamageFunction base (docs/elation.md): Elation DMG = 7535.107 x multiple x ... */
export const ELATION_BASE = 7535.107
/**
 * Concordant Truce's Participant ID (local fork, 2026-12-08): FantasticStory_BaseAbility_2210_BeforeFever creates battle event 30505
 * (FantasticStoryHard_Ability_6.json `CreateBattleEvent` EventID 30505, with Skill01_P1_HitCount / Skill01_P2_DamagePercentage);
 * BattleEventData 30505 has SkillIDList [3050501], its config (BattleEvent_ChallengePeakBattle_Elation_01_Config.json) makes it Skill04,
 * SkillType Elation, AutoUse; ExcelOutput/ElationSkill.json 3050501 PriorityValue 149. So it comes after Sparxie (144) and before
 * Silver Wolf LV.999 (999) in every Aha Instant, as seen in recording I1 (framework recordings/i1-pf2028-n1-cycle1-timeline.md: the
 * Concordant Truce hits at 0:42, 2:14, 3:24, 4:15, each after Sparxie's Elation Skill and before Silver Wolf LV.999's).
 */
export const CONCORDANT_TRUCE_PRIORITY = 149
/**
 * The Concordant Truce's unit id: the attacker its War Armor layers are credited to (`Battle.stageAttack`; no character's Energy).
 */
export const CONCORDANT_TRUCE_ID = 'pf.concordant_truce'

/** Points from a scoring unit's HP (FantasticStoryHard_Scoring_Ability_0003): HPScore x (1 - ceil(ratio x 400) / 400), whole points. */
export function hpPoints(hpScore: number, hp: number, maxHp: number): number {
  if (!(maxHp > 0)) throw new Error(`maxHp must be positive, got ${maxHp}`)
  const ratio = Math.min(1, Math.max(0, hp / maxHp))
  const remaining = (Math.ceil(ratio * HP_STEPS) / HP_STEPS) * hpScore
  return Math.floor(hpScore - remaining + 1e-9)
}

export { punchlineFactor }

/**
 * One Concordant Truce hit on one enemy (see the header): the expected damage before the share of hits it gets. `ByElationDamage` with
 * `AttackType ElationDamage` (BattleEventAbility_ChallengePeakBattle.json), the formula of Aha's Laughter (`laughterHit`): the level's
 * Elation base (ElationBasicLevelDamage), DEF and RES with the enemy's debuffs, DMG taken, the not-broken 0.9, then the holder's
 * unfiltered reductions (`reduction`, War Armor / Book-Smart / Safeguard) and the Surging-turn scale. Attacker level: the stage's
 * (`concordantTruce`). Local fork 2026-12-19 (HSR ledger 221): kits' enemy debuffs and the holder's reductions added; at level 80 the base
 * is Fribbels' ElationDamageFunction 7535.107.
 */
export function concordantTruceHit(o: {
  multiple: number
  punchline: number
  attackerLevel: number
  enemyLevel: number
  res: number
  vulnerability: number
  defReduction: number
  resReduction: number
  broken: boolean
  elationSkillScale: number
  reduction: number
}): number {
  const def = (o.attackerLevel + 20) / ((o.enemyLevel + 20) * Math.max(0, 1 - o.defReduction) + o.attackerLevel + 20)
  const res = 1 - Math.min(0.9, Math.max(-1, o.res - o.resReduction))
  return elationBasicLevelDamage(o.attackerLevel) * o.multiple * punchlineFactor(o.punchline) * def * res * (1 + o.vulnerability) *
    (o.broken ? 1 : 0.9) * o.reduction * o.elationSkillScale
}

interface PfParams {
  /** A respawned unit's first turn, in full gauges (`pf.battle_event.respawn_delay_ratio`); left out, its own InitialDelayRatio. */
  respawnDelay?: number
  concordant: { hits: number, multiple: number, punchlinePerKill: number }
  surging: { fixedPunchline: number, elationSkillScale: number, dmgTaken: number, ahaSpd: number }
  gritPerPunchline: number
}

/**
 * The stage's `pf.grit` parameters (MazeBuff 3031222-3031224, this period's ids). A missing or short entry is an error naming the stage
 * (framework review-harsh F-23: it used to fall back to this period's values in silence; a new period's ids land here first, see
 * framework/endgame/new-reset.md step 4 and F-21).
 */
function pfParams(stage: Stage): PfParams {
  const grit = isRecord(stage.pf) && isRecord(stage.pf.grit) ? stage.pf.grit : {}
  const list = Array.isArray(grit.concordant_truce_and_surging) ? grit.concordant_truce_and_surging : []
  const params = (id: number, name: string, count: number): number[] => {
    const found = list.find((b) => isRecord(b) && b.id === id)
    const p = isRecord(found) && Array.isArray(found.params) ? found.params.filter((x): x is number => typeof x === 'number') : []
    if (p.length < count) throw new Error(`Stage "${stage.id}": pf.grit.concordant_truce_and_surging has no MazeBuff ${id} (${name}) with ${count} params; decode the period's Grit buffs (framework/endgame/new-reset.md step 4)`)
    return p
  }
  const [addOn] = params(3031222, 'Punchline Acquisition', 1)
  const [hits, multiple, perKill] = params(3031223, 'Concordant Truce', 3)
  const [fixed, scale, taken, spd] = params(3031224, 'Surging Grit', 4)
  const event = isRecord(stage.pf) && isRecord(stage.pf.battle_event) ? stage.pf.battle_event : {}
  const respawn = isRecord(event.respawn_delay_ratio) && typeof event.respawn_delay_ratio.value === 'number' ? event.respawn_delay_ratio.value : undefined
  return {
    ...(respawn !== undefined && { respawnDelay: respawn }),
    gritPerPunchline: (addOn! / 100) * PF_GRIT.gauge,
    concordant: { hits: hits!, multiple: multiple!, punchlinePerKill: perKill! },
    surging: { fixedPunchline: fixed!, elationSkillScale: scale!, dmgTaken: taken!, ahaSpd: spd! },
  }
}

/** One wave as the mode runs it. */
interface PfWave {
  index: number
  /** Every unit the wave can field, in order (spawn queue less the Ensemble, cut at max_monster_count). */
  queue: EnemySpec[]
  /** How many of `queue` start on the field. */
  initial: number
  /** The rank >= 3 unit that scores 16,000 (waves 2, 3), as its spec (identity), or the Ensemble's HP pool (wave 1). */
  boss: { kind: 'unit', spec: EnemySpec, key: string } | { kind: 'ensemble', maxHp: number }
}

/** The wave ability on one enemy: ATK x (1 + atk), Max HP x (1 + hp); `hpKept` false: its death passives read the Max HP without it. */
const scaleSpec = (spec: EnemySpec, atk: number, hp: number, hpKept: boolean, cache: Map<EnemySpec, EnemySpec>): EnemySpec => {
  const known = cache.get(spec)
  if (known) return known
  const deathHpRatio = (spec.profile.deathHpRatio ?? 1) * (hpKept ? 1 : 1 / (1 + hp))
  const copy: EnemySpec = {
    ...spec,
    profile: { ...spec.profile, atk: spec.profile.atk * (1 + atk), hp: (spec.profile.hp ?? 0) * (1 + hp), ...(deathHpRatio !== 1 && { deathHpRatio }) },
  }
  cache.set(spec, copy)
  if (spec.summons) copy.summons = spec.summons.map((s) => ({ spec: scaleSpec(s.spec, atk, hp, hpKept, cache), count: s.count }))
  return copy
}

function prepare(stage: Stage, specOf: (key: string) => EnemySpec, options: ModeOptions = {}): PreparedMode {
  const pf = isRecord(stage.pf) ? stage.pf : undefined
  const rawWaves = pf && Array.isArray(pf.waves) ? pf.waves.filter(isRecord) : []
  if (rawWaves.length === 0) throw new Error(`Stage "${stage.id}": a Pure Fiction stage needs pf.waves (spawn queues)`)
  const waves: PfWave[] = rawWaves.map((w, i) => {
    const queueKeys = Array.isArray(w.spawn_queue) ? w.spawn_queue.filter((k): k is string => typeof k === 'string') : []
    const unknown = queueKeys.filter((k) => !(k in stage.enemies))
    if (queueKeys.length === 0 || unknown.length > 0) throw new Error(`Stage "${stage.id}": pf.waves[${i}].spawn_queue is empty or names unknown enemies (${unknown.join(', ')})`)
    const ability = isRecord(w.wave_ability) && Array.isArray(w.wave_ability.params) ? w.wave_ability.params : []
    const atk = typeof ability[0] === 'number' ? ability[0] : 0
    const hp = typeof ability[1] === 'number' ? ability[1] : 0
    // DP1: absent = not kept (the game's default for a modifier without KeepOnDeathrattle); the generator always writes it.
    const hpKept = isRecord(w.wave_ability) && w.wave_ability.hp_kept_at_death === true
    const cache = new Map<EnemySpec, EnemySpec>()
    const max = typeof w.max_monster_count === 'number' ? w.max_monster_count : queueKeys.length
    const onField = typeof w.max_on_field === 'number' ? w.max_on_field : 5
    const isEnsemble = (k: string) => Number(stage.enemies[k]!.monsterId) === FICTIONAL_ENSEMBLE_ID
    const ensembleKey = queueKeys.find(isEnsemble)
    // Voracity's pattern (summoned / respawning units): which units of a kind carry it, in queue order.
    const seen = new Map<string, number>()
    const queue = queueKeys.slice(0, max).filter((k) => !isEnsemble(k)).map((k) => {
      let spec = scaleSpec(specOf(k), atk, hp, hpKept, cache)
      const pattern = spec.voracityPattern
      if (spec.corrosion !== undefined && pattern !== undefined && pattern.length > 0) {
        const n = seen.get(k) ?? 0
        seen.set(k, n + 1)
        if (pattern[n % pattern.length] !== 1) {
          const { corrosion: _dropped, ...plain } = spec
          spec = plain
        }
      }
      return spec
    })
    const bossKey = typeof w.boss_from_stage_config === 'string' ? w.boss_from_stage_config
      : queueKeys.find((k) => !isEnsemble(k) && stage.enemies[k]!.rank !== 'minion')
    let boss: PfWave['boss']
    if (ensembleKey !== undefined) {
      boss = { kind: 'ensemble', maxHp: stage.enemies[ensembleKey]!.profile.hp * (1 + hp) }
    } else if (bossKey !== undefined) {
      const spec = queue.find((s) => s.name === bossKey)
      if (spec === undefined) throw new Error(`Stage "${stage.id}": wave ${i + 1}'s Boss ${bossKey} is not in its spawn queue`)
      boss = { kind: 'unit', spec, key: bossKey }
    } else throw new Error(`Stage "${stage.id}": wave ${i + 1} has no Boss (rank Elite or above) and no Fictional Ensemble`)
    return { index: i + 1, queue, initial: Math.min(onField, queue.length), boss }
  })
  const limit = stage.cycles.limit ?? 4
  return {
    waves: waves.map((w) => w.queue.slice(0, w.initial)),
    cycleLimit: limit,
    setup: { id: 'pf', create: (battle) => new PureFictionRun(battle, stage, waves, limit, options.buff) },
  }
}

/** One battle's Pure Fiction state: spawns, the Boss's HP per kill, Grit and Surging Grit, Concordant Truce, the score. */
export class PureFictionRun implements StageModeInstance, WaveController {
  private readonly params: PfParams
  /** Next unit to spawn, per wave (index from 0). */
  private readonly cursor: number[]
  private readonly ensembleHp: number[]
  private readonly bossDown: boolean[]
  private readonly pending: { enemy: UnitId, wave: number }[] = []
  private readonly forced = new Set<UnitId>()
  private grit = 0
  private returned = 0
  private surging = false
  private surgingCount = 0
  private kills = 0
  private stageDamage = 0
  private readonly effects: StageEffects | undefined

  constructor(
    private readonly battle: Battle,
    stage: Stage,
    private readonly waves: PfWave[],
    private readonly limit: number,
    private readonly buff?: StageBuffChoice,
  ) {
    this.params = pfParams(stage)
    this.cursor = waves.map((w) => w.initial)
    this.ensembleHp = waves.map((w) => (w.boss.kind === 'ensemble' ? w.boss.maxHp : 0))
    this.bossDown = waves.map(() => false)
    scoreTargets(stage.pf, stage.id) // the stage file must have its targets (the score is paced at Starward's)
    const { timeline, elation } = battle
    battle.enemies.setController(this)
    elation.stageElationSkill = {
      name: 'Concordant Truce',
      priority: CONCORDANT_TRUCE_PRIORITY,
      use: (instant) => this.concordantTruce(elation.punchlineTakenIntoAccount(), instant.source === SURGING_GRIT_SOURCE),
    }
    battle.addBattleEvent({
      id: SURGING_GRIT_ID,
      baseSpd: PF_GRIT.timerSpd,
      onTimeline: false,
      takeTurn: () => this.endSurgingGrit(),
    })
    timeline.bus.on('enemyDefeated', ({ enemy, wave }) => {
      if (this.forced.has(enemy)) {
        // The wave-clear sweep: Concordant Truce's Punchline still counts ("defeated by any target"), nothing else.
        elation.gainPunchline(this.params.concordant.punchlinePerKill, PF_SOURCE)
        return
      }
      this.pending.push({ enemy, wave })
    })
    // One gain event = gritPerPunchline; a gain that only may have happened (`chance` < 1, an expected-value effect) is that share
    // of an event, so the expected Grit is right (header: APPROXIMATIONS).
    timeline.bus.on('punchlineChanged', ({ reason, chance }) => {
      if (reason !== 'gain' || this.surging) return
      this.addGrit(this.params.gritPerPunchline * chance)
    })
    // The chosen Cacophony (data/stage-buffs/effects.json): after the mode's own listeners, as the game's PlusAddOns follow its base.
    this.effects = buff !== undefined && buff.effects.length > 0
      ? new StageEffects(battle, buff.effects, buff.params, buff.name, { surging: () => this.surging, addGrit: (n) => this.addGrit(n) }, buff.id)
      : undefined
  }

  // ---------------------------------------------------------------- the wave controller

  afterSettle(): boolean {
    let changed = false
    const { enemies, elation } = this.battle
    for (const { enemy, wave } of this.pending.splice(0)) {
      elation.gainPunchline(this.params.concordant.punchlinePerKill, PF_SOURCE)
      const w = this.waves[wave - 1]
      if (w === undefined) continue
      if (w.boss.kind === 'unit' && enemies.specOf(enemy) === w.boss.spec) {
        this.clearWave(wave)
        changed = true
        continue
      }
      // A non-Boss unit the same attack defeated (not the sweep): its Grit counts.
      this.kills += 1
      if (this.surging) this.returned = Math.min(PF_GRIT.gauge * PF_GRIT.returnCap, this.returned + PF_GRIT.gauge * PF_GRIT.returnPerKill)
      else this.addGrit(PF_GRIT.gauge * PF_GRIT.perKill)
      if (this.bossDown[wave - 1]) continue
      // The Boss loses 3% of its Max HP; with none on the field (wave 1), the Ensemble loses 1/20.
      const boss = enemies.ids.find((id) => enemies.specOf(id).rank === 'boss' || enemies.specOf(id).rank === 'elite')
      if (boss !== undefined) {
        enemies.takeDamage(boss, enemies.maxHp(boss) * PF_GRIT.bossHpPerKill)
      } else if (w.boss.kind === 'ensemble') {
        this.ensembleHp[wave - 1] = Math.max(0, this.ensembleHp[wave - 1]! - (w.boss.maxHp / ENSEMBLE_KILLS + 0.0009999999))
        if (this.ensembleHp[wave - 1]! <= 0) {
          this.clearWave(wave)
          changed = true
          continue
        }
      }
      // The next unit of the queue takes its place.
      const next = w.queue[this.cursor[wave - 1]!]
      if (next !== undefined && enemies.wave === wave && enemies.reinforce(next, this.params.respawnDelay) !== undefined) this.cursor[wave - 1]! += 1
      changed = true
    }
    return changed
  }

  /** The wave's Boss (or the Ensemble) is down: every other enemy of the wave is force-killed, and the next wave follows. */
  private clearWave(wave: number): void {
    if (this.bossDown[wave - 1]) return
    this.bossDown[wave - 1] = true
    const { enemies } = this.battle
    if (enemies.wave !== wave) return
    for (const id of [...enemies.ids]) {
      this.forced.add(id)
      enemies.forceDefeat(id)
    }
  }

  // ---------------------------------------------------------------- Grit and Surging Grit

  private addGrit(n: number): void {
    this.grit += n
    if (!this.surging && this.grit >= PF_GRIT.gauge - 1e-9) this.startSurgingGrit()
  }

  private startSurgingGrit(): void {
    const { battle } = this
    const { timeline } = battle
    this.surging = true
    this.surgingCount += 1
    this.grit = 0
    this.returned = 0
    if (!timeline.has(SURGING_GRIT_ID)) battle.showBattleEvent(SURGING_GRIT_ID)
    else timeline.resume(SURGING_GRIT_ID, { gauge: ACTION_GAUGE })
    if (timeline.has(AHA_ID)) timeline.modifiers.apply({ id: AHA_SPD_MODIFIER, target: AHA_ID, source: AHA_ID, spdFlat: this.params.surging.ahaSpd + (this.effects?.ahaSpd() ?? 0) })
    battle.elation.grantAhaExtraTurn({ fixedPunchline: this.params.surging.fixedPunchline, source: SURGING_GRIT_SOURCE })
  }

  private endSurgingGrit(): void {
    const { timeline } = this.battle
    this.surging = false
    if (timeline.has(AHA_ID) && timeline.modifiers.has(AHA_ID, AHA_SPD_MODIFIER)) timeline.modifiers.remove(AHA_ID, AHA_SPD_MODIFIER)
    timeline.suspend(SURGING_GRIT_ID)
    this.grit = this.returned
    this.returned = 0
  }

  /** Whether Surging Grit is on now. */
  get surgingGrit(): boolean {
    return this.surging
  }

  /** The Grit gauge now. */
  get gritValue(): number {
    return this.grit
  }

  // ---------------------------------------------------------------- Concordant Truce

  private concordantTruce(punchline: number, surgingTurn: boolean): void {
    const { enemies } = this.battle
    const ids = [...enemies.ids]
    if (ids.length === 0) return
    const { hits, multiple } = this.params.concordant
    const element: Element = 'Imaginary'
    const perHit = (id: UnitId): number => {
      const spec = enemies.specOf(id)
      const weak = spec.weaknesses?.includes(element) ?? false
      const res = spec.res?.[element] ?? (weak ? 0 : spec.profile.res)
      // Kits' debuffs on the enemy (Tribbie's Zone, Sparkle's Figment, ...: `Battle.registerEnemyDebuffs`) reach it as they reach
      // Laughter: the Truce is ElationDamage with no filter on them (ledger 221).
      const debuffs = this.battle.enemyDebuffs(id)
      const per = concordantTruceHit({
        multiple,
        punchline,
        // The Concordant Truce hits' attacker level (base and DEF): the stage's level, read as the enemy's (`spec.profile.level`), as
        // for Aha's Laughter (`laughterHit`; battle event 30505 names no level of its own, so it takes the battle's). Settled by
        // IN-GAME CHECK PF-T2 (local fork 2026-12-20, HSR ledger 224, user: "change the level to 85 because that matches exactly"):
        // rec-0151's 21 legible Truce hits (PF 2028 Node 2, level 85) are level 85 to the unit (game / price 0.99992-1.00000; at level
        // 80 each is x1.0947 off), as rec-0933's six were (ledger 219). Recording I1 A5 (ledger 67, fitted at level 80 with Woe's
        // Whisper) is the one outlier, not re-read. Before: a fixed level 80 (fixes-pending F5).
        attackerLevel: spec.profile.level,
        enemyLevel: spec.profile.level,
        res,
        // The holder's own DMG taken (a broken Safeguard, Entomon Eulogy layers: `Battle.stageHitVulnerability`, ledger 224).
        vulnerability: (this.surging ? this.params.surging.dmgTaken : 0) + (this.effects?.vulnerability('ELATION') ?? 0) + debuffs.vulnerability +
          this.battle.stageHitVulnerability(id),
        defReduction: debuffs.defReduction,
        resReduction: debuffs.resReduction,
        broken: enemies.isBroken(id),
        elationSkillScale: surgingTurn ? this.params.surging.elationSkillScale : 1,
        reduction: this.battle.stageHitMultiplier(id),
      })
      return per
    }
    // The game picks each hit anew (BattleEventAbility_ChallengePeakBattle_Elation_01_Skill01_Phase02: a loop of `Retarget` AllDarkTeam,
    // ByCompareHP > 0, ByRandom, MaxNumber 1, no IncludeLimbo): a random enemy still above 0 HP. So hits a defeated enemy would have
    // taken go to the others, as a bounce's do. The hit deals no toughness, so its price on each enemy is fixed for the whole Instant.
    // Expected value: shared out like a stage bounce (`shareBounces`, room = fatal damage, an enemy its phase change's HP lock holds
    // stays a target); the Monte Carlo option (DESIGN.md "Random targets on crowds"): drawn one by one (`drawOnStanding`). Local fork
    // 2026-12-13 (framework job recheck-fixes): the expected value spread the 15 hits evenly over the enemies at the cast, so a
    // defeated enemy's share was wasted. IN-GAME CHECK PF-T1: the user's recording I1 (0:42-0:43) may show 1-2 hits on a Furbo
    // Journalist already at 0 HP, which the data rules out.
    const price = new Map(ids.map((id) => [id, perHit(id)]))
    const draws = this.battle.random
    const landed = draws !== undefined
      ? drawOnStanding(hits, ids, price, enemies, draws)
      : shareOnStanding(hits, ids, price, enemies)
    const hitChance = new Map<UnitId, number>()
    for (const id of ids) {
      const n = landed.get(id) ?? 0
      if (!(n > 0)) continue
      const amount = price.get(id)! * n
      this.stageDamage += amount
      enemies.takeDamage(id, amount, 1)
      // Its hits are Elation DMG (AttackType ElationDamage): the chance one landed, drawn exactly or, in expected value, 1 - e^-n
      // (n hits spread at random, a Poisson reading of "at least one"; local fork 2026-12-13).
      const chance = draws !== undefined ? 1 : 1 - Math.exp(-n)
      hitChance.set(id, chance)
      this.battle.timeline.bus.emit('stageElationHit', { enemy: id, chance, at: this.battle.timeline.now })
    }
    // One attack: each War Armor holder it hit loses a layer afterwards (ledger 221).
    this.battle.stageAttack(CONCORDANT_TRUCE_ID, hitChance)
  }

  // ---------------------------------------------------------------- what the battle reads

  injectedBuffs(_attacker: string, _enemy: UnitId): InjectedBuff[] {
    const out: InjectedBuff[] = []
    if (this.surging) {
      out.push({ stat: 'VULNERABILITY', value: this.params.surging.dmgTaken, target: 'team', label: 'Surging Grit (Pure Fiction)' })
    }
    if (this.effects) out.push(...this.effects.injectedBuffs(_attacker))
    if (this.battle.elation.instant?.source === SURGING_GRIT_SOURCE) {
      // "Elation Skill DMG dealt is 50% of the original DMG" in the Surging Grit Aha turn (Attacker_BaseDamageMultiRatio 0.5).
      out.push({ stat: 'FINAL_DMG', value: this.params.surging.elationSkillScale - 1, target: 'team', abilityKind: 'ELATION_SKILL', label: 'Surging Grit Aha turn' })
    }
    return out
  }

  stop(): boolean {
    return this.battle.timeline.cycle > this.limit
  }

  score(): ModeScore {
    const { enemies } = this.battle
    const report = enemies.report()
    const pct = (hp: number, max: number) => `${Math.round((hp / max) * 1000) / 10}% HP left`
    const parts: ScorePart[] = this.waves.map((w, i) => {
      const boss = w.boss
      if (boss.kind === 'ensemble') {
        const points = this.bossDown[i] ? ENSEMBLE_HP_SCORE : hpPoints(ENSEMBLE_HP_SCORE, this.ensembleHp[i]!, boss.maxHp)
        return { label: `wave ${w.index} Ensemble`, points, max: ENSEMBLE_HP_SCORE, detail: pct(this.ensembleHp[i]!, boss.maxHp) }
      }
      const label = `wave ${w.index} Boss`
      const unit = report.find((e) => e.wave === w.index && e.name === boss.key)
      if (unit === undefined) return { label, points: 0, max: BOSS_HP_SCORE, detail: 'not reached' }
      const points = this.bossDown[i] ? BOSS_HP_SCORE : hpPoints(BOSS_HP_SCORE, unit.hp, unit.maxHp)
      return { label, points, max: BOSS_HP_SCORE, detail: this.bossDown[i] ? 'defeated' : pct(unit.hp, unit.maxHp) }
    })
    const points = parts.reduce((s, p) => s + p.points, 0)
    return {
      mode: 'pf',
      points,
      max: parts.reduce((s, p) => s + p.max, 0),
      parts,
      ...starwardScore('pf', points),
      ...(this.buff !== undefined && { buff: { id: this.buff.id, name: this.buff.name } }),
      stats: { kills: this.kills, surging_grit: this.surgingCount, grit_left: this.grit, concordant_truce_damage: this.stageDamage },
    }
  }
}

export const PureFiction: ModeModule = {
  mode: 'pf',
  periods: ['pf-2026-11-fiction-made-truth'],
  prepare,
  notes(stage: Stage, options: ModeOptions = {}) {
    const pf = isRecord(stage.pf) ? stage.pf : {}
    const buff = options.buff
    const chosen = stageBuffNotes(stage, buff)
    const modelled = [
      'Pure Fiction rules decoded from game data (src/modes/pureFiction.ts): respawning spawn queues (5 on the field), the wave ATK/HP ' +
        'ability, the Boss losing 3% Max HP per non-Boss kill (wave 1: the Fictional Ensemble 1/20 per kill), the score (8,000 / 16,000 per ' +
        'wave Boss in steps of 1/400 HP), Grit (+5 per kill, +2 per Punchline gain), Surging Grit (100 AV: DMG taken +50%, Aha SPD +40, Aha ' +
        'extra turn at 20 Punchline with Elation Skill DMG 50%, 5 Grit back per kill up to 30) and Concordant Truce (1 Punchline per kill; ' +
        '15 Imaginary Elation hits at 350% per Aha Instant)',
      `The wave ability gives ATK +p1 and Max HP +p2 (FantasticStory_Wave_Ability_0001 #ADF_1 AttackAddedRatio, #ADF_2 HPAddedRatio; this node: ${waveMultipliers(pf)}); a dying enemy's death passives read its Max HP without the wave's added HP (DP1)`,
      'The Concordant Truce hit is priced as an Elation DMG hit at the stage\'s level with no Elation stat or CRIT (8047 x 3.5 per hit at ' +
        'level 85 before the Punchline factor, DEF and RES; rec-0151 to the unit, ledger 224); Surging Grit starts at once when Grit reaches 100',
      `Score stars are shown at Starward pace: this node's share of ${STARWARD.pf.targets.join(' / ')} (Prismatic ${STARWARD.pf.prismatic}) over 3 nodes`,
    ]
    modelled.push(...chosen.modelled)
    // A respawn is created by the battle event's SummonMonster, so the kits' "when an enemy enters battle" effects
    // (`OnListenCharacterCreate` on TeamDark: The Herta's stack, Anaxa's E2, Acheron's E4, Silver Wolf's E2) reach it through
    // `unitAdded` (local fork 2026-12-13: the warning that they did not was stale since The Herta's TH-D, framework ledger 165).
    const notModelled: string[] = []
    notModelled.push(...chosen.notModelled)
    if (stage.cycles.limit === undefined) notModelled.push(`the stage file has no cycle limit for this node (${String((pf as Record<string, unknown>).clear_score ?? '')}); 4 cycles are used, as for the other nodes`)
    return { modelled, notModelled }
  },
}
