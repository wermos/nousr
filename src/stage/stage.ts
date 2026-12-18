import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { EnemySpec, ExtraTurns, LockOn, OneMorePerTurn, OwnBreak, SharedState } from '../battle/enemies'
import type { PuppetTurnRules, EnemyAttack, EnemyProfile } from '../enemy/profile'
import { repoPath } from '../paths'
import type { Element } from '../scenario/types'
import { type EnemyInteraction, parseInteractions } from './interactions'
import { AHA_BIG_HELP_LV3, type BigHelp } from './mechanics'

/**
 * A real stage (local fork, 2026-12-04; framework/endgame/stage-sim-spec.md, "Stage file format", and the additions in
 * framework/endgame/data-report.md): the waves of a Memory of Chaos, Pure Fiction or Apocalyptic Shadow node (the last two get their
 * rules and score from src/modes), each enemy with its own stats, weaknesses, RES, attacks and turn pattern. Files live in `data/stages/<id>.json`, written by
 * the stage-data generator (tools/gamedata/stages/build-stages.mjs). This module reads them; the battle runs them
 * (`BattleSetup.stage`, src/battle/enemies.ts).
 *
 * Read and modelled: stats, `weaknesses`, `res_by_element`, `effect_res`, `control_res`, `rank`, `attacks` (single / blast / aoe /
 * bounce / none; sweep, multi and distribute through their `nousr_fallback`), `opening`, `pattern` (with OneMore chains "a+b" and AI
 * decisions "first?a:b" / "field<N?a:b": `EnemyAttack.branch`), `extra_actions`, `conditional`
 * (the "fewer than N units" kind), `summons` (a `kind: "summon"` attack), Voracity Corrosion (`voracity-corrosion-N` with the
 * stage's decoded `voracity.params`, `voracity_pattern` on summons), Aha's Big Help (`voracity.ally_buff`) and boss phases
 * (`phases`, decoded from the datamine by tools/gamedata/stages/phases.mjs: per phase its Max HP ratio, turn pattern, and how it is
 * entered; see `EnemyPhase`).
 * Everything else the file records (other `mechanics`, Pure Fiction / Apocalyptic Shadow rules) is collected in
 * `Stage.unmodelled`, and a run turns each line into a `stage-not-modelled` warning: never silently ignored.
 */

export type StageMode = 'moc' | 'pf' | 'as'

/** Enemy rank as the game data has it (MonsterConfig `Rank`: Minion, MinionLv2, Elite, LittleBoss, BigBoss), in three steps. */
export type EnemyRank = 'minion' | 'elite' | 'boss'

export const ELEMENTS: readonly Element[] = ['Physical', 'Fire', 'Ice', 'Lightning', 'Wind', 'Quantum', 'Imaginary']

/** The toughness given to an enemy whose file has `toughness: null` (no bar in game): more than any attack removes. */
export const UNBREAKABLE_TOUGHNESS = 1e12

/** Voracity Corrosion levels. */
export type CorrosionLevel = 1 | 2 | 3 | 4

/**
 * Voracity Corrosion's parameters (framework/endgame/data-report.md, decoded from GlobalModifier_Common_Gluttony.json and
 * StageMonsterInvasionParam; the stage file's `voracity.params` p1..p5 override these per stage):
 * - `dieAt` (p1): the enemy can die only once its suppressed Max HP is at least this share of its revived Max HP;
 * - `revive` (p2): the first killing blow revives it after the action with Max HP x this, at full HP; `reviveMultiPhase` (p5) for an
 *   enemy with more than one phase;
 * - `extra` / `extraElation` (p3 / p4): after the revive a hit of d removes d + min(d x p, HP_before x p / (1 + p)); the extra part is
 *   suppressed Max HP. A killing blow while suppression is below `dieAt` re-locks it and heals it to its unsuppressed Max HP after
 *   the action.
 */
export interface Corrosion {
  level: CorrosionLevel
  dieAt: number
  revive: number
  reviveMultiPhase: number
  extra: number
  extraElation: number
}

export const VORACITY_PARAMS: Readonly<Record<CorrosionLevel, Omit<Corrosion, 'level'>>> = {
  1: { dieAt: 0.4, revive: 0.2, extra: 1, extraElation: 1, reviveMultiPhase: 0.4 },
  2: { dieAt: 0.4, revive: 0.4, extra: 1, extraElation: 1, reviveMultiPhase: 0.72 },
  3: { dieAt: 0.6, revive: 0.8, extra: 1, extraElation: 3, reviveMultiPhase: 1.44 },
  4: { dieAt: 0.77, revive: 1.2, extra: 1, extraElation: 3, reviveMultiPhase: 1.8 },
}

/**
 * One phase of a multi-phase enemy (stage file `phases[]`, decoded from the monster's character config and ability files by
 * tools/gamedata/stages/phases.mjs; framework/endgame/data-report.md, "Boss phases"). Phase 1 is how it starts; each later phase is
 * entered when the previous one's HP reaches 0 (`enter`). Generic: nothing here is specific to one boss.
 */
export interface EnemyPhase {
  /** Max HP in this phase as a multiple of the listed (phase 1) Max HP (character config `PhaseMaxHPRatio`; 1 when not given). */
  hpRatio: number
  /**
   * The toughness bar in this phase as a multiple of the listed bar (character config `PhaseStanceRatio`; absent = 1). Break DMG
   * scales with it too (the kernel gets the phase's bar).
   */
  stanceRatio?: number
  /** Actions used once on entering, before `pattern` repeats (the AI restarts on entering a phase). */
  opening: EnemyAttack[]
  pattern: EnemyAttack[]
  /** False: it takes no turns in this phase (no action in its AI, e.g. SPD 0); it is off the action order until it leaves it. */
  acts: boolean
  /** How the phase is entered (absent for phase 1). */
  enter?: PhaseEntry
}

/**
 * What entering a phase does (the inserted phase-change ability, read task by task). The HP is always refilled to the new phase's Max
 * HP with a full, unbroken toughness bar (GlobalTaskListTemplate `Monster_ChangePhase`: ExitBreakState, SetHP 1, ResetStance).
 */
export interface PhaseEntry {
  /** `hp-zero`: the previous phase's HP reached 0 (callback OnLimboWaitHeal); the change happens after the action that did it. */
  trigger: 'hp-zero'
  /** SetActionDelay on itself as a share of a full gauge: 0 = it acts at once. Left out: its gauge is kept. */
  actionDelay?: number
  /** DispelStatus on itself: the debuffs on it are removed. */
  dispel: boolean
  /** ForceKill of its summons (CasterSummonedMinions). */
  killSummons: boolean
  /** Its own skills the change inserts, used at once, in order (not turns: no turn start or end). */
  actions: EnemyAttack[]
}

/** "fewer than N units" in a `conditional`'s `when`; the only condition kind the engine evaluates. */
export interface StageConditional {
  /** The attack used instead when the condition does not hold. */
  else: EnemyAttack
  /** The condition: fewer than this many enemies on the field. */
  fieldBelow: number
}

export interface StageEnemy {
  /** The key in the stage file's `enemies` map. */
  key: string
  name?: string
  /** Stats and attacks in NouSR's enemy-profile form (`hp` is always set). `pattern` repeats after `opening`. */
  profile: EnemyProfile & { hp: number }
  /** Actions used once, in order, before `profile.pattern` repeats. */
  opening: EnemyAttack[]
  /** After the attack with this id, the enemy acts again at once with these (`extra_actions`). */
  extraActions: Record<string, EnemyAttack[]>
  /** Attack id to the attack used instead when its condition fails. */
  conditional: Record<string, StageConditional>
  /**
   * After the attack with this id, this many more actions at once, each the next of its order (`extra_turns`; `EnemySpec.extraTurns`):
   * a count, or `{ first, other, holds_after? }` by whether the action holds OneMore (review EA-2).
   */
  extraTurns: Record<string, ExtraTurns>
  /** Using the attack with this id locks on (`lock_on`; `EnemySpec.lockOn`). */
  lockOn: Record<string, LockOn>
  /** The attack with this id on a shielded ally costs it this much Toughness instead (`shield_toughness`). */
  shieldToughness: Record<string, number>
  /** States its kind shares, by key (`shared_state`; `EnemySpec.sharedStates`). */
  sharedStates: Record<string, SharedState>
  /** An extra action every turn after its own (`per_turn`). */
  perTurn?: EnemyAttack
  /** A OneMorePerTurn holder's extra actions every turn (`one_more_per_turn`; `EnemySpec.oneMorePerTurn`). */
  oneMorePerTurn?: OneMorePerTurn
  /** Locks on to an ally under Strong Reverberation (`strong_reverberation_lock`; `EnemySpec.strongReverberationLock`). */
  strongReverberationLock?: EnemySpec['strongReverberationLock']
  /** Enemy keys a `kind: "summon"` attack brings onto the field, and how many of each per use. */
  summons: string[]
  summonCount: number
  /** For a summoned enemy that only sometimes carries Voracity: 1 / 0 per summon, in summon order, repeating. */
  voracityPattern?: number[]
  /** MonsterTemplateConfig InitialDelayRatio when not 1: its first turn after this many full action gauges (`EnemySpec.initialDelay`). */
  initialDelay?: number
  /** Toughness layers when more than 1 (`toughness_layers`, MonsterTemplateConfig StanceCount; `EnemySpec.toughnessLayers`). */
  toughnessLayers?: number
  /** Its own Break DMG for a layer its own Toughness reduction empties (`own_break`; `EnemySpec.ownBreak`). */
  ownBreak?: OwnBreak
  maxPhase: number
  /**
   * The phases (`EnemyPhase`), phase 1 first, when the file decodes them. Left out, a multi-phase enemy fights its whole life in
   * phase 1 on its listed HP (a run warning says so).
   */
  phases?: EnemyPhase[]
  /** DEF as the file gives it; the kernel derives DEF from the level (200 + 10 x level), so a different value is a warning. */
  def?: number
  weaknesses: Element[]
  /** DMG RES per element, for an element the enemy is not weak to. Elements the file leaves out use `profile.res`. */
  res: Partial<Record<Element, number>>
  /** Effect RES as a fraction, when the file gives one (passed to the kernel; Fribbels' default is 0.3). */
  effectRes?: number
  rank: EnemyRank
  monsterId?: number | string
  /** Named behaviours as the file gives them (`voracity-corrosion-3`, `summon:<key>`, ...). */
  mechanics: string[]
  /** Voracity Corrosion, from `mechanics` and the stage's `voracity.params`. */
  corrosion?: Corrosion
  /** Enemy-side mechanics that change the clear (src/stage/interactions.ts), decoded from game data by the stage generator. */
  interactions: EnemyInteraction[]
  notes?: string
}

export interface Stage {
  id: string
  mode: StageMode
  name?: string
  source?: string
  level: number
  cycles: { first: number, later: number, limit?: number, limitScope?: string }
  /** A NouSR period id, or null / absent for none. */
  period?: string | null
  /** Enemy keys per wave, in battle order (standing order left to right). */
  waves: { enemies: string[] }[]
  enemies: Record<string, StageEnemy>
  /** Aha's Big Help for this stage (Voracity-Corroded stages: `voracity.ally_buff`), when it has one. */
  bigHelp?: BigHelp
  /** Mode-specific blocks, kept as given (Pure Fiction, Apocalyptic Shadow); src/modes reads them. */
  pf?: unknown
  as?: unknown
  /** The period's stage buff as the file gives it (`period_buff`: MazeBuff id and params), for a mode module (src/modes). */
  periodBuff?: { id?: number, name?: string, params: number[] }
  /** Energy for a kill on this stage (`kill_energy`, tools/gamedata/stages/kill-energy.mjs); left out, the engine's `KILL_ENERGY`. */
  killEnergy?: { value: number, scaledByErr: boolean }
  /** One line per thing in the file the engine does not model; each becomes a run warning. */
  unmodelled: string[]
  /** Lines about modelled behaviour that rests on an inference (summon counts, ...); each becomes an info line. */
  assumptions: string[]
}

export class StageError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid stage:\n${problems.map((p) => `  - ${p}`).join('\n')}`)
    this.name = 'StageError'
  }
}

/**
 * Where stage files live (written by the stage-data generator): data/stages, or the folder in the environment variable
 * NOUSR_STAGE_DIR (for trying a stage file that is not in data/stages; the result's embedded scenario names only the stage id).
 */
export const STAGE_DIR = process.env.NOUSR_STAGE_DIR !== undefined && process.env.NOUSR_STAGE_DIR !== ''
  ? resolve(process.env.NOUSR_STAGE_DIR)
  : repoPath('data/stages')

/** Total number of enemies the stage lists over all its waves (summons not counted): a stage run's `enemyCount`. */
export function stageEnemyCount(stage: Stage): number {
  return stage.waves.reduce((n, w) => n + w.enemies.length, 0)
}

/**
 * The player picks a stage asks for (local fork 2026-12-15, framework job nemesis-pick): every `pick` id its enemies' interactions
 * declare (e.g. the Harbinger of Death's swarm state: `nemesis`), summons included, sorted. A scenario team names the member for each in
 * `teams[].picks`.
 */
export function stagePicks(stage: Stage): string[] {
  const out = new Set<string>()
  for (const e of Object.values(stage.enemies)) {
    for (const x of e.interactions ?? []) if ('pick' in x && typeof x.pick === 'string') out.add(x.pick)
  }
  return [...out].sort()
}

export function loadStage(id: string, dir: string = STAGE_DIR): Stage {
  if (!/^[a-z0-9][a-z0-9_.-]*$/.test(id)) throw new StageError([`"${id}" is not a valid stage id`])
  const path = resolve(dir, `${id}.json`)
  let json: unknown
  try {
    json = JSON.parse(readFileSync(path, 'utf8').replace(/^ï»¿/, ''))
  } catch (cause) {
    throw new StageError([`cannot read stage "${id}" at ${path}: ${(cause as Error).message}`])
  }
  const stage = parseStage(json)
  if (stage.id !== id) throw new StageError([`${path} declares id "${stage.id}", expected "${id}"`])
  return stage
}

/**
 * The generic attack loop (DESIGN.md E2: single 250%, single 250%, AoE 300%, 10 energy each) for an enemy whose file has no
 * attacks. Recorded as unmodelled.
 */
const FALLBACK_ATTACKS: EnemyAttack[] = [
  { id: 'strike', target: 'single', multiplier: 2.5, adjacentMultiplier: 0, hits: 1, energy: 10 },
  { id: 'sweep', target: 'aoe', multiplier: 3.0, adjacentMultiplier: 0, hits: 1, energy: 10 },
]
const FALLBACK_PATTERN = ['strike', 'strike', 'sweep']

/** Attack fields that only inform people (raw skill numbers, text, ids). */
const INFORMATIONAL_ATTACK_FIELDS = ['id', 'name', 'target', 'multiplier', 'adjacent_multiplier', 'hits', 'energy', 'notes', 'note', 'tag',
  'damage_type', 'skill_id', 'params', 'text', 'kind', 'nousr_fallback', 'targets', 'summon_count', 'main_target_multiplier', 'random_targets',
  'max_hp_ratio', 'adjacent_max_hp_ratio', 'max_hp_ratio_in_state', 'dot', 'source', 'delay_ratio', 'punchline', 'punchline_source', 'ally_delay', 'ally_delay_source', 'ally_imprison',
  'ally_debuff', 'ally_debuff_source', 'ally_reverberation', 'dispels_strong_reverberation', 'ally_freeze', 'ally_happiness', 'ally_puppet', 'boss_stack', 'siphon', 'characters_only', 'ignores_def', 'fixed_max_hp']

/** Enemy fields read here or only informative; anything else is reported once as not read. */
const KNOWN_ENEMY_FIELDS = ['id', 'monster_id', 'name', 'rank', 'level', 'hp', 'atk', 'def', 'spd', 'toughness', 'weaknesses', 'res',
  'res_by_element', 'control_res', 'debuff_res', 'effect_res', 'attacks', 'max_phase', 'pattern', 'rotation', 'mechanics', 'passives',
  'notes', 'source', 'summons', 'opening', 'voracity_pattern', 'conditional', 'extra_actions', 'phases', 'interactions', 'extra_turns', 'lock_on',
  'shield_toughness', 'per_turn', 'one_more_per_turn', 'traits', 'initial_delay_ratio', 'toughness_layers', 'shared_state',
  'strong_reverberation_lock', 'acts']

/** Element names as the datamine writes some of them. */
const ELEMENT_ALIASES: Record<string, Element> = { thunder: 'Lightning', phys: 'Physical', physical: 'Physical' }

function element(name: unknown): Element | undefined {
  if (typeof name !== 'string') return undefined
  const lower = name.toLowerCase()
  if (ELEMENT_ALIASES[lower]) return ELEMENT_ALIASES[lower]
  return ELEMENTS.find((e) => e.toLowerCase() === lower)
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined)

function rankOf(raw: unknown): EnemyRank | undefined {
  if (raw === undefined) return 'elite'
  if (typeof raw !== 'string') return undefined
  const r = raw.toLowerCase().replace(/[^a-z]/g, '')
  if (r.startsWith('minion') || r === 'normal') return 'minion'
  if (r === 'elite') return 'elite'
  if (r === 'boss' || r === 'littleboss' || r === 'bigboss') return 'boss'
  return undefined
}

/** Checks a parsed stage file and turns it into a `Stage`. Every problem is reported together. */
export function parseStage(input: unknown): Stage {
  const problems: string[] = []
  if (!isRecord(input)) throw new StageError(['a stage file must be a JSON object'])
  if (input.format !== 'nousr-stage') problems.push(`format must be "nousr-stage", got ${JSON.stringify(input.format)}`)
  if (input.version !== 1) problems.push(`version must be 1, got ${JSON.stringify(input.version)}`)
  const id = typeof input.id === 'string' ? input.id : ''
  if (id === '') problems.push('id is required')
  const mode = input.mode as StageMode
  if (!['moc', 'pf', 'as'].includes(mode)) problems.push(`mode must be "moc", "pf" or "as", got ${JSON.stringify(input.mode)}`)
  const level = num(input.level)
  if (level === undefined || level < 1) problems.push('level must be a positive number')

  const cyclesIn = isRecord(input.cycles) ? input.cycles : {}
  const first = num(cyclesIn.first) ?? 150
  const later = num(cyclesIn.later) ?? 100
  const limit = num(cyclesIn.limit)
  const limitScope = typeof cyclesIn.limit_scope === 'string' ? cyclesIn.limit_scope : undefined
  if (!(first > 0 && later > 0)) problems.push('cycles.first and cycles.later must be positive')

  // Voracity: the stage's decoded parameters and ally buff.
  const voracity = isRecord(input.voracity) ? input.voracity : undefined
  const vParams = voracity && isRecord(voracity.params) ? voracity.params : undefined
  const vLevel = num(voracity?.level)
  const allyBuff = voracity && isRecord(voracity.ally_buff) && Array.isArray(voracity.ally_buff.params) ? voracity.ally_buff.params : undefined
  let bigHelp: BigHelp | undefined
  if (voracity !== undefined) {
    const [atk, def, hp, spd, critDmg] = (allyBuff ?? []).map(num)
    bigHelp = atk !== undefined && def !== undefined && hp !== undefined && spd !== undefined && critDmg !== undefined
      ? { atk, def, hp, spd, critDmg }
      : AHA_BIG_HELP_LV3
  }
  const corrosionFor = (lv: CorrosionLevel): Corrosion => {
    const base = VORACITY_PARAMS[lv]
    if (vParams === undefined || vLevel !== lv) return { level: lv, ...base }
    return {
      level: lv,
      dieAt: num(vParams.p1) ?? base.dieAt,
      revive: num(vParams.p2) ?? base.revive,
      extra: num(vParams.p3) ?? base.extra,
      extraElation: num(vParams.p4) ?? base.extraElation,
      reviveMultiPhase: num(vParams.p5) ?? base.reviveMultiPhase,
    }
  }

  const unmodelled: string[] = []
  const assumptions: string[] = []
  const enemies: Record<string, StageEnemy> = {}
  if (!isRecord(input.enemies)) problems.push('enemies must be an object of enemy profiles by key')
  else {
    for (const [key, raw] of Object.entries(input.enemies)) {
      const enemy = parseStageEnemy(key, raw, level ?? 1, corrosionFor, problems, unmodelled, assumptions)
      if (enemy) enemies[key] = enemy
    }
    for (const enemy of Object.values(enemies)) {
      for (const s of enemy.summons) if (!(s in enemies)) problems.push(`enemies.${enemy.key}.summons: "${s}" is not a key of enemies`)
    }
  }

  const waves: { enemies: string[] }[] = []
  if (!Array.isArray(input.waves) || input.waves.length === 0) problems.push('waves must be a non-empty list')
  else {
    input.waves.forEach((w, i) => {
      const list = isRecord(w) && Array.isArray(w.enemies) ? w.enemies : undefined
      if (!list || list.length === 0) {
        problems.push(`waves[${i}].enemies must be a non-empty list of enemy keys`)
        return
      }
      if (list.length > 5) problems.push(`waves[${i}] has ${list.length} enemies; at most 5 stand on the field`)
      const keys: string[] = []
      list.forEach((k, j) => {
        if (typeof k !== 'string' || !(isRecord(input.enemies) && k in input.enemies)) {
          problems.push(`waves[${i}].enemies[${j}]: ${JSON.stringify(k)} is not a key of enemies`)
        } else keys.push(k)
      })
      waves.push({ enemies: keys })
      if (isRecord(w)) {
        for (const extra of Object.keys(w)) if (extra !== 'enemies' && extra !== 'notes') unmodelled.push(`waves[${i}].${extra} (wave field not read)`)
      }
    })
  }

  // Pure Fiction and Apocalyptic Shadow rules are the mode modules' (src/modes); the run adds what they model and what they do not.
  const pb = isRecord(input.period_buff) ? input.period_buff : undefined
  const periodBuff = pb === undefined ? undefined : {
    ...(typeof pb.id === 'number' && { id: pb.id }),
    ...(typeof pb.name === 'string' && { name: pb.name }),
    params: Array.isArray(pb.params) ? pb.params.filter((x): x is number => typeof x === 'number') : [],
  }

  // Energy for a kill: { value, scaled_by_err } (the characters' common passive, or what the stage's battle event changes it to).
  const ke = isRecord(input.kill_energy) ? input.kill_energy : undefined
  if (input.kill_energy !== undefined && (ke === undefined || num(ke.value) === undefined || num(ke.value)! < 0 || typeof ke.scaled_by_err !== 'boolean')) {
    problems.push('kill_energy must be { value (0 or more), scaled_by_err (boolean) }')
  }
  const killEnergy = ke !== undefined && num(ke.value) !== undefined && typeof ke.scaled_by_err === 'boolean' ? { value: num(ke.value)!, scaledByErr: ke.scaled_by_err } : undefined
  if (killEnergy !== undefined) assumptions.push(`a character whose hit defeats an enemy regenerates ${killEnergy.value} Energy${killEnergy.scaledByErr ? ' (x Energy Regeneration Rate)' : ''}; a memosprite's kill gives its owner the same (READING, IN-GAME CHECK KE2) (game data: ${typeof ke?.source === 'string' ? ke.source : 'kill_energy'})`)

  if (problems.length > 0) throw new StageError(problems)
  // Only the enemies that can appear (in a wave, or summoned by one that can) produce warnings.
  const present = new Set<string>()
  const visit = (k: string) => {
    if (present.has(k)) return
    present.add(k)
    for (const s of enemies[k]?.summons ?? []) visit(s)
  }
  for (const w of waves) for (const k of w.enemies) visit(k)
  const relevant = (line: string) => [...present].some((k) => line.startsWith(`${k}:`)) || !Object.keys(enemies).some((k) => line.startsWith(`${k}:`))
  return {
    id,
    mode,
    ...(typeof input.name === 'string' && { name: input.name }),
    ...(typeof input.source === 'string' && { source: input.source }),
    level: level!,
    cycles: { first, later, ...(limit !== undefined && { limit }), ...(limitScope !== undefined && { limitScope }) },
    ...(input.period !== undefined && { period: input.period as string | null }),
    waves,
    enemies,
    ...(bigHelp !== undefined && { bigHelp }),
    ...(input.pf !== undefined && { pf: input.pf }),
    ...(input.as !== undefined && { as: input.as }),
    ...(periodBuff !== undefined && { periodBuff }),
    ...(killEnergy !== undefined && { killEnergy }),
    unmodelled: unmodelled.filter(relevant),
    assumptions: assumptions.filter(relevant),
  }
}

/**
 * `one_more_per_turn` (tools/gamedata/stages/extra-actions.mjs): `{ extra: 1-4, from_phase?, ends_turn?, stops?, restarts? }`, the
 * lists naming the enemy's own attacks.
 */
function parseOneMorePerTurn(where: string, raw: unknown, resolveId: (pid: unknown, where: string) => EnemyAttack | undefined, problems: string[]): OneMorePerTurn | undefined {
  if (!isRecord(raw)) {
    problems.push(`${where} must be { extra, from_phase?, ends_turn?, stops?, restarts? }`)
    return undefined
  }
  const extra = raw.extra
  if (typeof extra !== 'number' || !Number.isInteger(extra) || extra < 1 || extra > 4) {
    problems.push(`${where}.extra must be a whole number from 1 to 4`)
    return undefined
  }
  const out: OneMorePerTurn = { extra }
  if (raw.from_phase !== undefined) {
    if (typeof raw.from_phase !== 'number' || !Number.isInteger(raw.from_phase) || raw.from_phase < 1) problems.push(`${where}.from_phase must be a whole number, 1 or more`)
    else out.fromPhase = raw.from_phase
  }
  for (const [field, name] of [['ends_turn', 'endsTurn'], ['stops', 'stops'], ['restarts', 'restarts']] as const) {
    const list = raw[field]
    if (list === undefined) continue
    if (!Array.isArray(list)) {
      problems.push(`${where}.${field} must be a list of attack ids`)
      continue
    }
    out[name] = list.map((pid, i) => resolveId(pid, `${where}.${field}[${i}]`)?.id).filter((x): x is string => x !== undefined)
  }
  return out
}

function parseAttack(where: string, a: unknown, problems: string[], unmodelled: string[], key: string): EnemyAttack | undefined {
  if (!isRecord(a) || typeof a.id !== 'string') {
    problems.push(`${where} must be an object with an id`)
    return undefined
  }
  let src: Record<string, unknown> = a
  const raw = a.target
  // A sweep's end of the line, from the game text ("Starting from the leftmost / rightmost target"); its length from `targets`.
  const sweepFrom = raw !== 'sweep' || typeof a.text !== 'string' ? undefined : /leftmost/i.test(a.text) ? 'left' : /rightmost/i.test(a.text) ? 'right' : undefined
  const sweep = sweepFrom !== undefined ? { from: sweepFrom, count: num(a.targets) ?? 3 } as const : undefined
  // "Distribute" (local fork 2026-12-14): its total multiplier split over the units it hits when it hits (`EnemyAttack.splitEvenly`), an
  // AoE otherwise; a file that still carries a fallback for it is read the same way (the fallback's "/4" was the stand-in).
  const distribute = raw === 'distribute'
  if (distribute) src = { ...a, target: 'aoe' }
  else if (raw === 'sweep' || raw === 'multi') {
    if (!isRecord(a.nousr_fallback)) {
      problems.push(`${where}: target "${raw}" needs a nousr_fallback`)
      return undefined
    }
    src = { ...a.nousr_fallback }
    unmodelled.push(`${key}: attack ${a.id} ("${raw}") runs as its fallback ${String(src.target)}${typeof src.note === 'string' ? ` (${src.note})` : ''}`)
  }
  const target = src.target as EnemyAttack['target']
  if (!['single', 'blast', 'aoe', 'bounce', 'none'].includes(target)) {
    problems.push(`${where}.target must be single, blast, aoe, bounce, none, sweep, multi or distribute`)
    return undefined
  }
  const multiplier = num(src.multiplier) ?? (target === 'none' ? 0 : undefined)
  if (multiplier === undefined || multiplier < 0) problems.push(`${where}.multiplier must be a number, 0 or more`)
  if (target === 'blast' && num(src.adjacent_multiplier) === undefined) problems.push(`${where}: a blast needs adjacent_multiplier`)
  if (target === 'bounce' && num(src.hits) === undefined) problems.push(`${where}: a bounce needs hits`)
  for (const extra of Object.keys(a)) {
    if (!INFORMATIONAL_ATTACK_FIELDS.includes(extra)) unmodelled.push(`${key}: attack field ${where}.${extra} is not read`)
  }
  const kind = typeof a.kind === 'string' ? a.kind : undefined
  // Stage-only fields (`EnemyAttack`), each from a decoded skill parameter (the generator cites it).
  const opt = (field: string): number | undefined => {
    if (a[field] === undefined) return undefined
    const v = num(a[field])
    if (v === undefined || v < 0) problems.push(`${where}.${field} must be a number, 0 or more`)
    return v
  }
  const mainMultiplier = opt('main_target_multiplier')
  const randomTargets = opt('random_targets')
  const maxHpRatio = opt('max_hp_ratio')
  const adjacentMaxHpRatio = opt('adjacent_max_hp_ratio')
  const maxHpRatioInState = opt('max_hp_ratio_in_state')
  const delayRatio = opt('delay_ratio')
  const punchline = opt('punchline')
  const allyDelay = opt('ally_delay')
  if ((mainMultiplier !== undefined || randomTargets !== undefined) && target !== 'aoe') problems.push(`${where}: main_target_multiplier and random_targets need an AoE`)
  let allyImprison: EnemyAttack['allyImprison']
  if (a.ally_imprison !== undefined) {
    const d = isRecord(a.ally_imprison) ? a.ally_imprison : {}
    const chance = num(d.chance)
    const effectHitRate = num(d.effect_hit_rate)
    const delay = num(d.delay)
    const rolls = d.rolls === undefined ? 1 : num(d.rolls)
    // A base chance above 100% (the Giver's Skill03: 150%) is capped in the roll, after Effect Hit Rate and RES.
    if (chance === undefined || chance < 0 || effectHitRate === undefined || effectHitRate < 0 || delay === undefined || delay < 0 ||
      rolls === undefined || !Number.isInteger(rolls) || rolls < 1) {
      problems.push(`${where}.ally_imprison must be { chance (0 or more), effect_hit_rate (0 or more), delay (0 or more), rolls? (a whole number, 1 or more) }`)
    } else allyImprison = { chance, effectHitRate, delay, rolls }
  }
  let allyReverberation: EnemyAttack['allyReverberation']
  if (a.ally_reverberation !== undefined) {
    const d = isRecord(a.ally_reverberation) ? a.ally_reverberation : {}
    const chance = num(d.chance)
    const effectHitRate = num(d.effect_hit_rate)
    const delay = num(d.delay)
    const turns = num(d.turns)
    const p = isRecord(d.pick) ? d.pick : undefined
    const pick = p === undefined ? undefined : { random: num(p.random), minEligible: num(p.min_eligible), fallback: num(p.fallback) }
    const whole = (x: number | undefined, min: number): boolean => x !== undefined && Number.isInteger(x) && x >= min
    if (chance === undefined || chance < 0 || chance > 1 || effectHitRate === undefined || effectHitRate < 0 || delay === undefined || delay < 0 ||
      !whole(turns, 1) || (d.pick !== undefined && (pick === undefined || !whole(pick.random, 1) || !whole(pick.minEligible, 0) || !whole(pick.fallback, 0))) ||
      (d.while_war_armor !== undefined && typeof d.while_war_armor !== 'boolean')) {
      problems.push(`${where}.ally_reverberation must be { chance (0 to 1), effect_hit_rate (0 or more), delay (0 or more), turns (a whole number, 1 or more), pick? { random, min_eligible, fallback }, while_war_armor? }`)
    } else {
      allyReverberation = {
        chance, effectHitRate, delay, turns: turns!,
        ...(pick !== undefined && { pick: { random: pick.random!, minEligible: pick.minEligible!, fallback: pick.fallback! } }),
        ...(d.while_war_armor === true && { whileWarArmor: true }),
      }
    }
  }
  if (a.dispels_strong_reverberation !== undefined && typeof a.dispels_strong_reverberation !== 'boolean') problems.push(`${where}.dispels_strong_reverberation must be true or false`)
  let allyFreeze: EnemyAttack['allyFreeze']
  if (a.ally_freeze !== undefined) {
    const d = isRecord(a.ally_freeze) ? a.ally_freeze : {}
    const chance = num(d.chance)
    const effectHitRate = num(d.effect_hit_rate)
    const turns = num(d.turns)
    const m = num(d.multiplier)
    const delayCost = num(d.delay_cost)
    if (chance === undefined || chance < 0 || chance > 1 || effectHitRate === undefined || effectHitRate < 0 || turns === undefined ||
      !Number.isInteger(turns) || turns < 1 || m === undefined || m < 0 || delayCost === undefined || delayCost < 0 || delayCost > 1) {
      problems.push(`${where}.ally_freeze must be { chance (0 to 1), effect_hit_rate (0 or more), turns (a whole number, 1 or more), multiplier (0 or more), delay_cost (0 to 1) }`)
    } else allyFreeze = { chance, effectHitRate, turns, multiplier: m, delayCost }
  }
  // Happiness / Puppet (job pf-cc; src/battle/happiness.ts).
  const puppetRules = (x: unknown, at: string): PuppetTurnRules | undefined => {
    const d = isRecord(x) ? x : {}
    const r = Array.isArray(d.atk_ratio) ? d.atk_ratio.map(num) : []
    const v = { outrage: num(d.outrage), crit: num(d.crit), punchline: num(d.punchline), critPunchline: num(d.crit_punchline), charm: num(d.charm), charmCrit: num(d.charm_crit) }
    const share = (y: number | undefined): boolean => y !== undefined && y >= 0 && y <= 1
    if (!share(v.outrage) || !share(v.crit) || !(v.punchline! >= 0) || !(v.critPunchline! >= 0) || !(v.charm! >= 0) || !(v.charmCrit! >= 0) ||
      r.length !== 2 || !(r[0]! > 0) || !(r[1]! >= r[0]!)) {
      problems.push(`${at}.puppet must be { outrage, crit (0 to 1), punchline, crit_punchline, charm, charm_crit (0 or more), atk_ratio [min, max] }`)
      return undefined
    }
    return { outrage: v.outrage!, crit: v.crit!, punchline: v.punchline!, critPunchline: v.critPunchline!, charm: v.charm!, charmCrit: v.charmCrit!, atkRatio: [r[0]!, r[1]!] }
  }
  const wholeAtLeast = (x: number | undefined, min: number): boolean => x !== undefined && Number.isInteger(x) && x >= min
  let allyHappiness: EnemyAttack['allyHappiness']
  if (a.ally_happiness !== undefined) {
    const d = isRecord(a.ally_happiness) ? a.ally_happiness : {}
    const h = { stacks: num(d.stacks), max: num(d.max), puppetAt: num(d.puppet_at), turnGain: num(d.turn_gain), turns: num(d.turns), puppetTurns: num(d.puppet_turns), severanceTurns: num(d.severance_turns) }
    const crit = num(d.severance_crit_dmg)
    const puppet = puppetRules(d.puppet, `${where}.ally_happiness`)
    if (!wholeAtLeast(h.stacks, 1) || !wholeAtLeast(h.max, 1) || !wholeAtLeast(h.puppetAt, 1) || !wholeAtLeast(h.turnGain, 0) || !wholeAtLeast(h.turns, 1) ||
      !wholeAtLeast(h.puppetTurns, 1) || !wholeAtLeast(h.severanceTurns, 1) || !(crit! >= 0)) {
      problems.push(`${where}.ally_happiness must be { stacks, max, puppet_at, turn_gain, turns, puppet_turns, severance_turns (whole numbers), severance_crit_dmg, puppet }`)
    } else if (puppet !== undefined) {
      allyHappiness = { stacks: h.stacks!, max: h.max!, puppetAt: h.puppetAt!, turnGain: h.turnGain!, turns: h.turns!, puppetTurns: h.puppetTurns!, severanceCritDmg: crit!, severanceTurns: h.severanceTurns!, puppet }
    }
  }
  let allyPuppet: EnemyAttack['allyPuppet']
  if (a.ally_puppet !== undefined) {
    const d = isRecord(a.ally_puppet) ? a.ally_puppet : {}
    const turns = num(d.turns)
    const puppet = puppetRules(d.puppet, `${where}.ally_puppet`)
    if (!wholeAtLeast(turns, 1) || (d.needs_stack !== undefined && typeof d.needs_stack !== 'string')) problems.push(`${where}.ally_puppet must be { turns (a whole number, 1 or more), needs_stack?, puppet }`)
    else if (puppet !== undefined) allyPuppet = { turns: turns!, ...(typeof d.needs_stack === 'string' && { needsStack: d.needs_stack }), puppet }
  }
  if (a.boss_stack !== undefined && typeof a.boss_stack !== 'string') problems.push(`${where}.boss_stack must be a name`)
  let siphon: EnemyAttack['siphon']
  if (a.siphon !== undefined) {
    const d = isRecord(a.siphon) ? a.siphon : {}
    const r = num(d.max_hp_ratio)
    const heal = num(d.heal)
    if (!(r! >= 0) || !(heal! >= 0)) problems.push(`${where}.siphon must be { max_hp_ratio, heal } (0 or more)`)
    else siphon = { maxHpRatio: r!, heal: heal! }
  }
  if (a.characters_only !== undefined && typeof a.characters_only !== 'boolean') problems.push(`${where}.characters_only must be true or false`)
  if (a.ignores_def !== undefined && typeof a.ignores_def !== 'boolean') problems.push(`${where}.ignores_def must be true or false`)
  if (a.fixed_max_hp !== undefined && typeof a.fixed_max_hp !== 'boolean') problems.push(`${where}.fixed_max_hp must be true or false`)
  let allyDebuff: EnemyAttack['allyDebuff']
  if (a.ally_debuff !== undefined) {
    const d = isRecord(a.ally_debuff) ? a.ally_debuff : {}
    const [value, turns, chance, effectHitRate] = [num(d.value), num(d.turns), num(d.chance), num(d.effect_hit_rate)]
    if ((d.stat !== 'def' && d.stat !== 'dmg-taken') || value === undefined || !(value > 0) || (d.stat === 'def' && value > 1) || turns === undefined ||
      !(turns > 0) || chance === undefined || chance < 0 || chance > 1 || effectHitRate === undefined || effectHitRate < 0 || typeof d.modifier !== 'string') {
      problems.push(`${where}.ally_debuff must be { stat ('def' / 'dmg-taken'), value (above 0; DEF at most 1), turns (above 0), chance (0 to 1), effect_hit_rate (0 or more), modifier }`)
    } else allyDebuff = { stat: d.stat, value, turns, chance, effectHitRate, modifier: d.modifier, ...(d.certain === true && { certain: true }) }
  }
  let dot: EnemyAttack['dot']
  if (a.dot !== undefined) {
    const d = isRecord(a.dot) ? a.dot : {}
    const m = num(d.multiplier)
    const h = num(d.hp_scale) ?? 0
    const layers = num(d.layers), maxLayers = num(d.max_layers), turns = num(d.turns)
    if (typeof d.key !== 'string' || m === undefined || m < 0) problems.push(`${where}.dot must be { key, multiplier, hp_scale?, layers?, max_layers?, turns? }`)
    else if (layers !== undefined && (!(layers > 0) || maxLayers === undefined || !(maxLayers >= layers) || turns === undefined || !Number.isInteger(turns) || turns < 1)) problems.push(`${where}.dot.layers needs max_layers (at least layers) and turns (a whole number)`)
    else dot = { key: d.key, multiplier: m, hpScale: h, ...(layers !== undefined && { layers, maxLayers, turns }) }
  }
  return {
    id: a.id,
    target,
    multiplier: multiplier ?? 0,
    adjacentMultiplier: num(src.adjacent_multiplier) ?? 0,
    hits: target === 'bounce' ? (num(src.hits) ?? 1) : 1,
    energy: target === 'none' ? 0 : (num(a.energy) ?? 10),
    ...(kind !== undefined && { kind }),
    ...(mainMultiplier !== undefined && { mainMultiplier }),
    ...(randomTargets !== undefined && { randomTargets }),
    ...(maxHpRatio !== undefined && { maxHpRatio }),
    ...(adjacentMaxHpRatio !== undefined && { adjacentMaxHpRatio }),
    ...(delayRatio !== undefined && delayRatio !== 1 && { delayRatio }),
    ...(maxHpRatioInState !== undefined && { maxHpRatioInState }),
    ...(dot !== undefined && { dot }),
    ...(punchline !== undefined && punchline > 0 && { punchline }),
    ...(allyDelay !== undefined && allyDelay > 0 && { allyDelay }),
    ...(allyImprison !== undefined && { allyImprison }),
    ...(allyReverberation !== undefined && { allyReverberation }),
    ...(a.dispels_strong_reverberation === true && { dispelsStrongReverberation: true }),
    ...(allyFreeze !== undefined && { allyFreeze }),
    ...(allyHappiness !== undefined && { allyHappiness }),
    ...(allyPuppet !== undefined && { allyPuppet }),
    ...(typeof a.boss_stack === 'string' && { bossStack: a.boss_stack }),
    ...(siphon !== undefined && { siphon }),
    ...(a.characters_only === true && { charactersOnly: true }),
    ...(a.ignores_def === true && { ignoresDef: true }),
    ...(a.fixed_max_hp === true && { fixedMaxHp: true }),
    ...(distribute && { splitEvenly: true }),
    ...(allyDebuff !== undefined && { allyDebuff }),
    ...(sweep !== undefined && { sweep }),
  }
}

function parseStageEnemy(
  key: string,
  raw: unknown,
  stageLevel: number,
  corrosionFor: (level: CorrosionLevel) => Corrosion,
  problems: string[],
  unmodelled: string[],
  assumptions: string[],
): StageEnemy | undefined {
  const at = `enemies.${key}`
  if (!isRecord(raw)) {
    problems.push(`${at} must be an object`)
    return undefined
  }
  const before = problems.length
  const need = (field: string): number => {
    const v = num(raw[field])
    if (v === undefined || !(v > 0)) problems.push(`${at}.${field} must be a number above 0`)
    return v ?? 0
  }
  const hp = need('hp')
  const atk = need('atk')
  const spd = need('spd')
  // `toughness: null`: no toughness bar in game (the Pure Fiction "Fictional Ensemble", some bosses): it is never broken here.
  const noBar = raw.toughness === null
  const toughness = noBar ? UNBREAKABLE_TOUGHNESS : num(raw.toughness)
  if (toughness === undefined || toughness < 0) problems.push(`${at}.toughness must be a number, 0 or more (internal units: the in-game bar x 3)`)
  if (noBar) assumptions.push(`${key}: no toughness bar in the data; it cannot be Weakness Broken`)
  // `toughness_layers` (MonsterTemplateConfig StanceCount): that many bars of `toughness`; only emptying the last one is a break.
  const layers = raw.toughness_layers
  if (layers !== undefined && (typeof layers !== 'number' || !Number.isInteger(layers) || layers < 1)) {
    problems.push(`${at}.toughness_layers must be a whole number, 1 or more (MonsterTemplateConfig StanceCount)`)
  }
  const toughnessLayers = typeof layers === 'number' && Number.isInteger(layers) && layers > 1 ? layers : undefined
  if (toughnessLayers !== undefined) {
    assumptions.push(`${key}: ${toughnessLayers} Toughness layers of ${toughness} each; emptying one before the last deals the attacker's Break DMG and is no break (decoded from game data); Toughness reduction past a layer's rest carries into the next layer, each emptied layer its Break DMG (measured, TL1); a layer its own Toughness reduction empties deals its own Break DMG (own_break; decoded, popups measured, TL2 / TL3), without the allies' Vulnerability / DEF reduction (approximation, TL4)`)
  }
  // `own_break` { element, multiplier, base_damage }: the enemy's own Break DMG for a layer its own reduction empties.
  let ownBreak: OwnBreak | undefined
  if (raw.own_break !== undefined) {
    const o = raw.own_break
    const e = isRecord(o) ? element(o.element) : undefined
    const multiplier = isRecord(o) ? num(o.multiplier) : undefined
    const baseDamage = isRecord(o) ? num(o.base_damage) : undefined
    if (e === undefined || multiplier === undefined || !(multiplier > 0) || baseDamage === undefined || !(baseDamage > 0)) {
      problems.push(`${at}.own_break must be { element, multiplier > 0, base_damage > 0 } (MonsterTemplateConfig StanceType, StanceCountDown_<element>, AvatarBreakDamage)`)
    } else ownBreak = { element: e, multiplier, baseDamage }
  }
  const level = num(raw.level) ?? stageLevel

  const weaknesses: Element[] = []
  if (raw.weaknesses !== undefined) {
    if (!Array.isArray(raw.weaknesses)) problems.push(`${at}.weaknesses must be a list of elements`)
    else {
      for (const w of raw.weaknesses) {
        const e = element(w)
        if (e === undefined) problems.push(`${at}.weaknesses: ${JSON.stringify(w)} is not an element`)
        else if (!weaknesses.includes(e)) weaknesses.push(e)
      }
    }
  }

  // RES: `res_by_element` (the generator's), or `res` as an object per element; `res` as a number is the non-weak default.
  const res: Partial<Record<Element, number>> = {}
  const perElement = isRecord(raw.res_by_element) ? raw.res_by_element : isRecord(raw.res) ? raw.res : undefined
  if (perElement) {
    for (const [name, value] of Object.entries(perElement)) {
      const e = element(name)
      if (e === undefined) problems.push(`${at}: RES for "${name}", which is not an element`)
      else if (num(value) === undefined) problems.push(`${at}: RES for ${name} must be a number`)
      else res[e] = value as number
    }
  } else if (raw.res !== undefined && typeof raw.res !== 'number') problems.push(`${at}.res must be a number or an object of RES by element`)
  const nonWeak = ELEMENTS.filter((e) => !weaknesses.includes(e) && res[e] !== undefined).map((e) => res[e]!)
  const defaultRes = typeof raw.res === 'number' ? raw.res : nonWeak.length > 0 ? Math.min(...nonWeak) : 0.2

  const rank = rankOf(raw.rank)
  if (rank === undefined) problems.push(`${at}.rank: ${JSON.stringify(raw.rank)} is not a known rank (Minion, MinionLv2, Elite, LittleBoss, BigBoss)`)

  // Attacks and the turn order.
  let attacks: EnemyAttack[] = FALLBACK_ATTACKS
  let pattern: EnemyAttack[] = FALLBACK_PATTERN.map((id) => attacks.find((a) => a.id === id)!)
  const byId = new Map<string, EnemyAttack>()
  /** The shared states its "holds=S?a:b" branch steps read (each must be in `shared_state`). */
  const statesRead: { state: string, where: string }[] = []
  const resolve = (pid: unknown, where: string): EnemyAttack | undefined => {
    // "first?a:b" / "field<N?a:b" / "holds=S?a:b": a decision of its AI with two branches (`EnemyAttack.branch`); a `!` after a branch:
    // that branch leaves the step in place (the AI sets the same flag again). The else branch may itself be a branch step without
    // a `!` ("first?a!:field<5?b:c": the Dark Sun Gryphon's AIFlag 2, local fork 2026-12-14); the engine decides it in turn.
    const head = typeof pid === 'string' && !byId.has(pid) ? /^(first|afflicted|field<(\d+)|holds=(\w+))\?(\w+)(!?):(.+)$/.exec(pid) : null
    const tail = head ? (head[6]!.includes('?') ? [head[6]!, head[6]!, ''] : /^(\w+)(!?)$/.exec(head[6]!)) : null
    const br = head && tail ? [head[0]!, head[1], head[2], head[3], head[4], head[5], tail[1]!, tail[2]!] as const : null
    if (head && !tail) problems.push(`${where}: "${pid}" has an else branch that is neither an attack id nor a branch step`)
    if (br) {
      const then = resolve(br[4], `${where} (then)`)
      const otherwise = resolve(br[6], `${where} (else)`)
      if (then === undefined || otherwise === undefined) return undefined
      if (otherwise.kind === 'branch' && otherwise.branch?.repeat !== undefined) {
        problems.push(`${where}: "${pid}" nests a branch step that keeps the step ("!"); only the outer branch can`)
        return undefined
      }
      if (br[5] === '!' && br[7] === '!') {
        problems.push(`${where}: "${pid}" keeps the step on both branches`)
        return undefined
      }
      const made: EnemyAttack = {
        id: br[0], target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'branch',
        branch: {
          when: br[1] === 'first' ? 'first-action' : br[1] === 'afflicted' ? 'allies-afflicted' : br[3] !== undefined ? 'holds-state' : 'field-below',
          ...(br[2] !== undefined && { fieldBelow: Number(br[2]) }),
          ...(br[3] !== undefined && { state: br[3] }),
          then, else: otherwise,
          ...(br[5] === '!' ? { repeat: 'then' as const } : br[7] === '!' ? { repeat: 'else' as const } : {}),
        },
      }
      if (br[3] !== undefined) statesRead.push({ state: br[3], where })
      byId.set(br[0], made)
      return made
    }
    // "a+b+c": one turn of several actions (the game's OneMore chain), each its own action in order (`EnemyAttack.chain`).
    if (typeof pid === 'string' && pid.includes('+') && !byId.has(pid)) {
      const parts = pid.split('+').map((p, i) => resolve(p, `${where} (part ${i + 1})`))
      if (parts.some((p) => p === undefined)) return undefined
      const chain = parts as EnemyAttack[]
      // The engine runs a chain's parts as plain actions (Enemies.act): a branch inside one would do nothing (review EA-6).
      const branched = chain.find((p) => p.kind === 'branch')
      if (branched !== undefined) {
        problems.push(`${where}: "${pid}" puts a branch step ("${branched.id}") inside a OneMore chain; a branch decides a whole step`)
        return undefined
      }
      const last = chain[chain.length - 1]!
      const made: EnemyAttack = {
        id: pid, target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'chain', chain,
        ...(last.delayRatio !== undefined && { delayRatio: last.delayRatio }),
      }
      byId.set(pid, made)
      return made
    }
    const found = typeof pid === 'string' ? byId.get(pid) : undefined
    if (!found) problems.push(`${where}: ${JSON.stringify(pid)} is not one of its attacks`)
    return found
  }
  const opening: EnemyAttack[] = []
  const extraActions: Record<string, EnemyAttack[]> = {}
  const conditional: Record<string, StageConditional> = {}
  const extraTurns: Record<string, ExtraTurns> = {}
  const lockOn: Record<string, LockOn> = {}
  const shieldToughness: Record<string, number> = {}
  const sharedStates: Record<string, SharedState> = {}
  let perTurn: EnemyAttack | undefined
  let oneMorePerTurn: OneMorePerTurn | undefined
  let strongReverberationLock: EnemySpec['strongReverberationLock']
  if (Array.isArray(raw.attacks) && raw.attacks.length > 0) {
    attacks = []
    raw.attacks.forEach((a, i) => {
      const attack = parseAttack(`${at}.attacks[${i}]`, a, problems, unmodelled, key)
      if (attack) {
        attacks.push(attack)
        byId.set(attack.id, attack)
      }
    })
    const ids = Array.isArray(raw.pattern) && raw.pattern.length > 0 ? raw.pattern : attacks.map((a) => a.id)
    pattern = ids.map((pid, i) => resolve(pid, `${at}.pattern[${i}]`)).filter((x): x is EnemyAttack => x !== undefined)
    if (Array.isArray(raw.opening)) {
      raw.opening.forEach((pid, i) => {
        const a = resolve(pid, `${at}.opening[${i}]`)
        if (a) opening.push(a)
      })
    }
    if (isRecord(raw.extra_actions)) {
      for (const [after, list] of Object.entries(raw.extra_actions)) {
        if (!Array.isArray(list)) problems.push(`${at}.extra_actions.${after} must be a list of attack ids`)
        else extraActions[after] = list.map((pid, i) => resolve(pid, `${at}.extra_actions.${after}[${i}]`)).filter((x): x is EnemyAttack => x !== undefined)
      }
    }
    if (isRecord(raw.extra_turns)) {
      const count = (x: unknown, min: number): number | undefined => (num(x) !== undefined && Number.isInteger(x) && (x as number) >= min && (x as number) <= 4 ? x as number : undefined)
      for (const [after, n] of Object.entries(raw.extra_turns)) {
        resolve(after, `${at}.extra_turns`)
        if (isRecord(n)) {
          // By branch (review EA-2): { first, other } extra actions as a turn's first action (holds OneMore) or not; holds_after per branch.
          const h = n.holds_after
          const first = count(n.first, 0)
          const other = count(n.other, 0)
          const hf = isRecord(h) ? count(h.first, 0) : undefined
          const ho = isRecord(h) ? count(h.other, 0) : undefined
          if (first === undefined || other === undefined || (h !== undefined && (hf === undefined || ho === undefined))) {
            problems.push(`${at}.extra_turns.${after} must be a whole number from 1 to 4, or { first, other, holds_after?: { first, other } } with whole numbers from 0 to 4`)
          } else extraTurns[after] = { first, other, ...(h !== undefined && { holdsAfter: { first: hf!, other: ho! } }) }
        } else if (count(n, 1) === undefined) problems.push(`${at}.extra_turns.${after} must be a whole number from 1 to 4`)
        else extraTurns[after] = n as number
      }
    }
    if (isRecord(raw.lock_on)) {
      for (const [after, l] of Object.entries(raw.lock_on)) {
        resolve(after, `${at}.lock_on`)
        const list = isRecord(l) && Array.isArray(l.attacks) ? l.attacks : undefined
        const spd = isRecord(l) ? num(l.spd_pct) ?? 0 : 0
        if (list === undefined || list.length === 0) problems.push(`${at}.lock_on.${after} must be { attacks: [ids], spd_pct }`)
        else lockOn[after] = { attacks: list.map((pid, i) => resolve(pid, `${at}.lock_on.${after}.attacks[${i}]`)).filter((x): x is EnemyAttack => x !== undefined), spdPct: spd }
      }
    }
    if (isRecord(raw.shield_toughness)) {
      for (const [id, n] of Object.entries(raw.shield_toughness)) {
        resolve(id, `${at}.shield_toughness`)
        if (num(n) === undefined || (n as number) < 0) problems.push(`${at}.shield_toughness.${id} must be a number, 0 or more`)
        else shieldToughness[id] = n as number
      }
    }
    if (isRecord(raw.shared_state)) {
      for (const [key, st] of Object.entries(raw.shared_state)) {
        const w = `${at}.shared_state.${key}`
        const by = isRecord(st) && typeof st.entered_by === 'string' ? st.entered_by : undefined
        if (by === undefined || resolve(by, `${w}.entered_by`) === undefined) {
          problems.push(`${w} must be { name, entered_by: an attack id, ends_on_break, assist? }`)
          continue
        }
        const a = isRecord(st) && isRecord(st.assist) ? st.assist : undefined
        let assist: SharedState['assist']
        if (a !== undefined) {
          const attack = typeof a.attack === 'string' ? a.attack : undefined
          const multiplier = num(a.multiplier), max = num(a.max), energyRatio = num(a.energy_ratio)
          if (attack === undefined || resolve(attack, `${w}.assist.attack`) === undefined || multiplier === undefined || max === undefined || energyRatio === undefined) {
            problems.push(`${w}.assist must be { attack, multiplier, max, energy_ratio }`)
            continue
          }
          assist = { attack, multiplier, max, energyRatio }
        }
        sharedStates[key] = {
          name: isRecord(st) && typeof st.name === 'string' ? st.name : key, enteredBy: by, endsOnBreak: isRecord(st) && st.ends_on_break === true,
          ...(assist !== undefined && { assist }),
        }
      }
    }
    for (const r of statesRead) if (sharedStates[r.state] === undefined) problems.push(`${r.where}: "holds=${r.state}" names no state in its shared_state`)
    if (raw.strong_reverberation_lock !== undefined) {
      const l = isRecord(raw.strong_reverberation_lock) ? raw.strong_reverberation_lock : undefined
      if (l === undefined || (l.held === undefined && l.else !== undefined)) problems.push(`${at}.strong_reverberation_lock must be { held?: an attack id, else?: an attack id (with held) }`)
      else {
        const held = l.held === undefined ? undefined : resolve(l.held, `${at}.strong_reverberation_lock.held`)
        const otherwise = l.else === undefined ? undefined : resolve(l.else, `${at}.strong_reverberation_lock.else`)
        strongReverberationLock = { ...(held !== undefined && { held }), ...(otherwise !== undefined && { else: otherwise }) }
      }
    }
    if (raw.per_turn !== undefined) perTurn = resolve(raw.per_turn, `${at}.per_turn`)
    if (raw.one_more_per_turn !== undefined) oneMorePerTurn = parseOneMorePerTurn(`${at}.one_more_per_turn`, raw.one_more_per_turn, resolve, problems)
    if (isRecord(raw.conditional)) {
      for (const [attackId, c] of Object.entries(raw.conditional)) {
        const when = isRecord(c) && typeof c.when === 'string' ? c.when : ''
        const fewer = /fewer than (\d+) units|count < (\d+)/.exec(when)
        const otherwise = isRecord(c) ? resolve(c.else, `${at}.conditional.${attackId}.else`) : undefined
        if (fewer && otherwise) conditional[attackId] = { else: otherwise, fieldBelow: Number(fewer[1] ?? fewer[2]) }
        else unmodelled.push(`${key}: the condition on ${attackId} ("${when}") is not evaluated; ${attackId} is always used`)
      }
    }
  } else if (raw.acts !== false) {
    unmodelled.push(`${key}: no attacks in the stage file; it uses the generic loop (single 250%, single 250%, AoE 300% ATK)`)
  }

  const mechanics = Array.isArray(raw.mechanics) ? raw.mechanics.filter((m): m is string => typeof m === 'string') : []
  let corrosion: Corrosion | undefined
  const notModelled: string[] = []
  // `acts: false` on a one-phase enemy (no active skill in its AI, generator): one phase without turns, off the action order.
  const phases = Array.isArray(raw.phases) && raw.phases.length > 1
    ? parsePhases(key, at, raw.phases, { opening, pattern }, resolve, problems, unmodelled, assumptions)
    : raw.acts === false ? [{ hpRatio: 1, opening: [], pattern: [], acts: false }] : undefined
  for (const m of mechanics) {
    const vc = /^voracity-corrosion-([1-4])$/.exec(m)
    if (vc) corrosion = corrosionFor(Number(vc[1]) as CorrosionLevel)
    else if (phases !== undefined && /^boss-phases:\d+$/.test(m)) continue
    else if (!m.startsWith('summon:')) notModelled.push(m)
  }
  if (notModelled.length > 0) unmodelled.push(`${key}: mechanics not modelled: ${notModelled.join(', ')}`)
  const maxPhase = phases?.length ?? num(raw.max_phase) ?? 1
  if (maxPhase > 1 && phases === undefined) {
    unmodelled.push(`${key}: ${maxPhase} phases but no decoded phases in the file: it fights in phase 1's pattern with its listed HP for its whole life`)
  }

  const summons = Array.isArray(raw.summons) ? raw.summons.filter((s): s is string => typeof s === 'string') : []
  // How many of each per summon action: `summon_count` on the summon attack when given; else the summon skill's second parameter
  // when the enemy summons one kind and it is a small whole number (the Judge of Oblivion's [0.1, 2, ...]: "2 Pheasants per use",
  // the generator's inferred reading); else 1.
  let summonCount = 1
  const summonAttack = Array.isArray(raw.attacks) ? raw.attacks.find((a) => isRecord(a) && a.kind === 'summon') : undefined
  if (summons.length > 0) {
    const given = isRecord(summonAttack) ? num(summonAttack.summon_count) : undefined
    const param = isRecord(summonAttack) && Array.isArray(summonAttack.params) ? num(summonAttack.params[1]) : undefined
    if (given !== undefined) summonCount = given
    else if (summons.length === 1 && param !== undefined && Number.isInteger(param) && param >= 1 && param <= 4) summonCount = param
    const timer = Array.isArray(raw.interactions) && raw.interactions.some((x) => isRecord(x) && x.kind === 'summon-timer' && x.modelled !== false)
    const linked = Array.isArray(raw.interactions) && raw.interactions.some((x) => isRecord(x) && x.kind === 'linked-summons' && x.modelled !== false)
    const byPhase = Array.isArray(raw.interactions) && raw.interactions.some((x) => isRecord(x) && x.kind === 'phase-summons' && x.modelled !== false)
    const bySkill = Array.isArray(raw.interactions) && raw.interactions.some((x) => isRecord(x) && (x.kind === 'skill-summons' || x.kind === 'paired-summons') && x.modelled !== false)
    const bySplit = Array.isArray(raw.interactions) && raw.interactions.some((x) => isRecord(x) && x.kind === 'death-split' && x.modelled !== false)
    if (bySplit) assumptions.push(`${key}: its summons ${summons.join(', ')} are what it splits into when defeated (death-split, interactions); they stay on the field and must be defeated to clear the wave (IN-GAME CHECK)`)
    else if (bySkill) assumptions.push(`${key}: its summons ${summons.join(', ')} come with the skill that summons them (skill-summons / paired-summons${linked ? ', linked-summons from its appearance' : ''}, interactions); they leave when it is defeated and are not needed to clear the wave (IN-GAME CHECK)`)
    else if (summonAttack === undefined && byPhase) assumptions.push(`${key}: its summons ${summons.join(', ')} come at its phase starts (phase-summons, interactions); they leave when it is defeated and are not needed to clear the wave (IN-GAME CHECK)`)
    else if (summonAttack === undefined && !timer && !linked) unmodelled.push(`${key}: summons ${summons.join(', ')} but has no summon attack; they never appear`)
    else if (summonAttack === undefined && linked) assumptions.push(`${key}: its summons ${summons.join(', ')} stand on the field from its appearance (linked-summons); they leave when it is defeated and are not needed to clear the wave (IN-GAME CHECK)`)
    else if (summonAttack === undefined) assumptions.push(`${key}: its summons ${summons.join(', ')} come from its summon timer (interactions); they leave when it is defeated and are not needed to clear the wave (IN-GAME CHECK)`)
    else {
      assumptions.push(`${key}: each summon action brings ${summonCount} of each of ${summons.join(', ')} (at most 5 enemies on the field); ` +
        'summons leave when their summoner is defeated and are not needed to clear the wave (IN-GAME CHECK)')
    }
  }
  const readings: string[] = []
  const interactions = parseInteractions(key, at, raw.interactions, problems, unmodelled, readings)
  for (const r of readings) assumptions.push(`${r} (decoded from game data; IN-GAME CHECK)`)
  for (const x of interactions) if (x.kind === 'revenge-action' && !byId.has(x.attack)) problems.push(`${at}.interactions: revenge-action attack "${x.attack}" is not one of its attacks`)
  for (const x of interactions) {
    const ids = x.kind === 'paired-summons' ? [x.skill, ...(x.mark !== undefined ? [x.mark.skill, x.mark.until] : [])]
      : x.kind === 'absorb-summons' ? [x.skill, ...(x.attack !== undefined ? [x.attack] : [])]
      : x.kind === 'owner-attack-insert' ? x.after : x.kind === 'ally-corrosion' ? [...x.apply, ...(x.detonate !== undefined ? [x.detonate.attack] : [])]
      : x.kind === 'ally-dots' ? [...x.attacks.map((a) => a.attack), ...(x.detonate !== undefined ? [x.detonate.attack] : [])] : x.kind === 'taunt-summons' ? [x.skill] : []
    for (const id of ids) if (!byId.has(id)) problems.push(`${at}.interactions: ${x.kind} attack "${id}" is not one of its attacks`)
    const keys = x.kind === 'paired-summons' ? [x.summon] : x.kind === 'absorb-summons' ? x.summons : x.kind === 'turn-link' ? [x.leader]
      : x.kind === 'death-split' ? x.children.map((c) => c.key) : x.kind === 'owner-attack-insert' ? [x.summon] : x.kind === 'swarm-state' || x.kind === 'taunt-summons' ? [x.summon] : []
    for (const k of keys) if (!summons.includes(k)) problems.push(`${at}.interactions: ${x.kind} summon "${k}" is not one of its summons`)
  }
  const own = (kind: string, ids: readonly (string | undefined)[]) => {
    for (const id of ids) if (id !== undefined && !byId.has(id)) problems.push(`${at}.interactions: ${kind} attack "${id}" is not one of its attacks`)
  }
  for (const x of interactions) {
    if (x.kind === 'charge-state' && x.stateAi !== undefined) own('charge-state state_ai', [x.stateAi.restoreAttack, ...(x.stateAi.rotations ?? []).flatMap((r) => r.pattern)])
    if (x.kind === 'negative-hp') own('negative-hp fatal', [x.fatalAttack])
  }
  // HardLevel-gated boss traits (tools/gamedata/stages/traits.mjs): where each active one is applied, or that it is not.
  for (const t of Array.isArray(raw.traits) ? raw.traits : []) {
    if (!isRecord(t) || t.active !== true) continue
    const applies = Array.isArray(t.applies) ? t.applies.filter((a): a is string => typeof a === 'string') : []
    const name = `${key}: boss trait "${String(t.name ?? t.marker)}" (${String(t.marker)}, ${String(t.gate ?? '')})`
    const run = applies.filter((a) => !a.startsWith('not modelled'))
    if (run.length > 0) assumptions.push(`${name} applied in ${run.join(', ')} (decoded from game data; IN-GAME CHECK)`)
    for (const a of applies.filter((x) => x.startsWith('not modelled'))) unmodelled.push(`${name}: ${a}`)
  }
  const voracityPattern = Array.isArray(raw.voracity_pattern) ? raw.voracity_pattern.map((x) => (num(x) ?? 0) > 0 ? 1 : 0) : undefined

  // MonsterTemplateConfig InitialDelayRatio (datamine audit B7): its first turn after this many full action gauges.
  const initialDelay = raw.initial_delay_ratio === undefined ? undefined : num(raw.initial_delay_ratio)
  if (raw.initial_delay_ratio !== undefined && (initialDelay === undefined || initialDelay < 0)) problems.push(`${at}.initial_delay_ratio must be a number, 0 or more`)
  if (initialDelay !== undefined && initialDelay !== 1) assumptions.push(`${key}: its first turn comes after ${initialDelay} x a full action gauge (MonsterTemplateConfig InitialDelayRatio${initialDelay === 0 ? ', absent in the data = 0: it acts at once when it appears' : ''}; IN-GAME CHECK)`)

  const def = num(raw.def)
  if (def !== undefined && Math.abs(def - (200 + 10 * level)) > 0.5) {
    unmodelled.push(`${key}: DEF ${def} differs from 200 + 10 x level (${200 + 10 * level}), which the damage kernel uses`)
  }
  for (const extra of Object.keys(raw)) if (!KNOWN_ENEMY_FIELDS.includes(extra)) unmodelled.push(`${key}: field "${extra}" is not read`)

  if (problems.length > before) return undefined
  const name = typeof raw.name === 'string' ? raw.name : undefined
  return {
    key,
    ...(name !== undefined && { name }),
    profile: {
      id: key,
      ...(name !== undefined && { name }),
      level,
      atk,
      spd,
      hp,
      toughness: toughness!,
      res: defaultRes,
      controlRes: num(raw.control_res) ?? 0,
      attacks,
      pattern,
    },
    opening,
    extraActions,
    conditional,
    extraTurns,
    lockOn,
    shieldToughness,
    sharedStates,
    ...(perTurn !== undefined && { perTurn }),
    ...(oneMorePerTurn !== undefined && { oneMorePerTurn }),
    ...(strongReverberationLock !== undefined && { strongReverberationLock }),
    summons,
    summonCount,
    ...(voracityPattern !== undefined && voracityPattern.length > 0 && { voracityPattern }),
    ...(initialDelay !== undefined && initialDelay !== 1 && { initialDelay }),
    ...(toughnessLayers !== undefined && { toughnessLayers }),
    ...(ownBreak !== undefined && { ownBreak }),
    maxPhase,
    ...(phases !== undefined && { phases }),
    ...(def !== undefined && { def }),
    weaknesses,
    res,
    ...(num(raw.effect_res) !== undefined && { effectRes: num(raw.effect_res)! }),
    rank: rank!,
    ...((typeof raw.monster_id === 'number' || typeof raw.monster_id === 'string') && { monsterId: raw.monster_id }),
    mechanics,
    ...(corrosion !== undefined && { corrosion }),
    interactions,
    ...(typeof raw.notes === 'string' && { notes: raw.notes }),
  }
}

/**
 * Reads a stage enemy's `phases` (tools/gamedata/stages/phases.mjs writes them). A phase without its own `opening` / `pattern`
 * keeps the previous phase's (phase 1: the enemy's own). What the engine runs differently from the file is a run warning; the
 * readings that rest on the data are info lines (IN-GAME CHECK).
 */
function parsePhases(
  key: string,
  at: string,
  list: unknown[],
  first: { opening: EnemyAttack[], pattern: EnemyAttack[] },
  resolve: (pid: unknown, where: string) => EnemyAttack | undefined,
  problems: string[],
  unmodelled: string[],
  assumptions: string[],
): EnemyPhase[] {
  const out: EnemyPhase[] = []
  let prev = first
  list.forEach((raw, i) => {
    const where = `${at}.phases[${i}]`
    if (!isRecord(raw)) {
      problems.push(`${where} must be an object`)
      return
    }
    if (num(raw.phase) !== undefined && raw.phase !== i + 1) problems.push(`${where}.phase must be ${i + 1} (phases in order from 1)`)
    let hpRatio = num(raw.hp_ratio)
    if (hpRatio === undefined || !(hpRatio > 0)) {
      unmodelled.push(`${key}: phase ${i + 1}'s Max HP ratio is not decoded (${String(raw.hp_ratio_source ?? 'no hp_ratio')}); it uses the listed Max HP`)
      hpRatio = 1
    }
    let stanceRatio: number | undefined
    if (raw.stance_ratio !== undefined) {
      stanceRatio = num(raw.stance_ratio)
      if (stanceRatio === undefined || !(stanceRatio > 0)) {
        unmodelled.push(`${key}: phase ${i + 1}'s toughness ratio is not decoded (${String(raw.stance_ratio_source ?? 'stance_ratio')}); it uses the listed toughness`)
        stanceRatio = undefined
      }
    }
    const ids = (field: string): EnemyAttack[] | undefined => {
      const v = raw[field]
      if (v === undefined) return undefined
      if (!Array.isArray(v)) {
        problems.push(`${where}.${field} must be a list of attack ids`)
        return []
      }
      return v.map((pid, j) => resolve(pid, `${where}.${field}[${j}]`)).filter((x): x is EnemyAttack => x !== undefined)
    }
    const opening = ids('opening') ?? (i === 0 ? first.opening : prev.opening)
    const pattern = ids('pattern') ?? (i === 0 ? first.pattern : prev.pattern)
    // `acts: false`, or nothing to use: no turns in this phase.
    const acts = raw.acts !== false && opening.length + pattern.length > 0
    prev = { opening, pattern }
    const phase: EnemyPhase = { hpRatio, ...(stanceRatio !== undefined && stanceRatio !== 1 && { stanceRatio }), opening, pattern, acts }
    if (i > 0) {
      const e = isRecord(raw.enter) ? raw.enter : {}
      if (e.trigger !== 'hp-zero') {
        unmodelled.push(`${key}: phase ${i + 1} is entered by "${String(e.trigger ?? 'unknown')}" in the data; the engine changes phase when phase ${i}'s HP reaches 0`)
      }
      if (e.refill === false) {
        unmodelled.push(`${key}: phase ${i + 1}'s change does not run Monster_ChangePhase in the data; the engine still refills its HP and toughness`)
      }
      const actionDelay = num(e.action_delay)
      const actions = Array.isArray(e.actions)
        ? e.actions.map((pid, j) => resolve(pid, `${where}.enter.actions[${j}]`)).filter((x): x is EnemyAttack => x !== undefined)
        : []
      phase.enter = { trigger: 'hp-zero', ...(actionDelay !== undefined && { actionDelay }), dispel: e.dispel === true, killSummons: e.kill_summons === true, actions }
      const what = [
        `Max HP x${hpRatio}`,
        ...(phase.stanceRatio !== undefined ? [`toughness x${phase.stanceRatio}`] : []),
        'full HP and a full, unbroken toughness bar',
        actionDelay === 0 ? 'it acts at once' : actionDelay !== undefined ? `its gauge set to ${actionDelay * 100}%` : 'its gauge kept',
        ...(e.dispel === true ? ['the debuffs on it removed'] : []),
        ...(e.kill_summons === true ? ['its summons killed'] : []),
        ...(actions.length > 0 ? [`uses ${actions.map((a) => a.id).join(', ')} at once`] : []),
        acts ? `then ${[...opening.map((a) => a.id), `(${pattern.map((a) => a.id).join(' ')}) repeating`].join(' ')}` : 'no turns',
      ]
      assumptions.push(`${key}: phase ${i + 1} (decoded from game data: ${String(e.source ?? 'stage file')}) starts after the action that takes phase ${i}'s HP to 0: ` +
        `${what.join('; ')}. Voracity Corrosion, if any, works in the last phase only. IN-GAME CHECK: phase ${i + 1}'s HP bar and the first action after the change`)
    } else if (!acts) {
      assumptions.push(`${key}: phase 1 has no action in its AI: it takes no turns (off the action order) until phase 2`)
    }
    out.push(phase)
  })
  return out
}
