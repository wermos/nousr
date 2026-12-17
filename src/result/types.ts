/**
 * The `nousr-result` file (schema/result.schema.json, version 1; docs/proposals/results-format.md). Snake_case keys, as the
 * schema writes them. `validateResult` (validate.ts) checks an object against the schema; these types only help the builder.
 */

export interface ResultStandardBuild {
  member: string
  file: string
  relic_sets?: unknown
  ornament_set?: unknown
  main_stats: Record<string, string>
  distributed: Record<string, number>
  totals: Record<string, number>
  path: 'file' | 're-split' | 'explicit'
  moves?: { from: string, to: string, rolls: number }[]
  swaps?: { slot: string, from: string, to: string }[]
  spd_solved?: { file_rolls: number, used_rolls: number, reachable: boolean, moves: { from: string, to: string, rolls: number }[] }
  spd?: { target: number | 'none', out_of_combat: number, missed_by?: number }
}

export interface ResultMember {
  key: string
  character: string
  ability_version: number
  eidolon: number
  affinitive_eidolon: boolean
  light_cone: { id: string, superimposition: number }
  relics: 'equipped' | 'standard' | 'list'
  technique: boolean
  stats: { spd: number, hp: number, def: number, err: number, effect_res: number }
}

export interface ResultTeam {
  id: string
  name?: string
  members: ResultMember[]
  standard_builds?: ResultStandardBuild[]
  kit_options?: { member: string, options: Record<string, unknown>, defaulted: string[] }[]
  /** One per member with a level table (K15): the ability levels and traces the battle ran with. */
  levels?: ResultLevels[]
}

export interface ResultLevels {
  member: string
  source: 'scan' | 'max' | 'scenario'
  /** Per ability the character has: the level used and the maximum at the member's eidolon. */
  abilities: Record<string, { level: number, max: number }>
  /** B1..B3 and S1..S10: true = unlocked. */
  major_traces: boolean[]
  minor_traces: boolean[]
}

/** 'elation_skill': an Elation Skill used in an Aha Instant (docs/elation.md). */
export type ActionKind = 'basic' | 'skill' | 'ultimate' | 'follow_up' | 'elation_skill'

export interface ResultAction {
  serial: number
  at: number
  cycle: number
  actor: string
  owner?: string
  action: string
  kind: ActionKind
  damage: number
  sp_before: number
  sp_after: number
  expected_enemies_hit: number
  debuffed: Record<string, number>
  /** Stages only: the primary target when the action started. */
  target?: string
}

export interface ResultMemberRun {
  member: string
  damage: number
  share: number
  /** `elation_skill` is present only for a member that used one. */
  actions: Record<Exclude<ActionKind, 'elation_skill'>, number> & { elation_skill?: number }
  by_ability: Record<string, number>
}

export interface ResultRun {
  team: string
  enemy_count: number
  window: { cycles: number, action_value: number }
  total: number
  /** Damage that belongs to no logged action (K35). Left out when zero. */
  unattributed?: number
  per_cycle: number[]
  by_member: ResultMemberRun[]
  downed: { member: string, at: number, cycle: number }[]
  objectives: { no_downed: boolean, cleared?: boolean, within_limit?: boolean }
  /** Stages only. */
  stage?: ResultStage
  /** `nousr run --death-risk`: the chance random enemy targeting downs an ally on this run's timeline (src/battle/deathRisk.ts). */
  death_risk?: ResultDeathRisk
  /** `nousr run --random <n>`: the run played with random enemy targets, once per seed (DESIGN.md "Random targets on crowds"). */
  monte_carlo?: ResultMonteCarlo
  actions?: ResultAction[]
  /** `--enemy-log`, stages only: every enemy action (one per part of a chain), in order. */
  enemy_actions?: { at: number, enemy: string, name: string, attack: string }[]
}

/** Mean, spread and percentiles over the seeds that have the quantity (`n` of them). */
export interface ResultSpread {
  n: number
  mean: number
  sd: number
  p5: number
  p50: number
  p95: number
  min: number
  max: number
  /** `clear_cycle` only: how many seeds cleared in each cycle. */
  histogram?: { cycle: number, seeds: number }[]
}

/** One battle as the Monte Carlo summary reads it (seed null: the expected-value battle). */
export interface ResultSeedRun {
  seed: number | null
  total: number
  cleared?: boolean
  cleared_at?: number
  clear_cycle?: number
  points?: number
  waves: { wave: number, cleared_at?: number, cycle?: number }[]
  boss_hp: { cycle: number, at: number, enemy: string, hp: number }[]
  draws: number
  kept_expected: number
}

export interface ResultMonteCarlo {
  seeds: number
  base_seed: number
  drawn: string[]
  not_drawn: string[]
  total: ResultSpread
  cleared_share?: number
  clear_av?: ResultSpread
  clear_cycle?: ResultSpread & { histogram: { cycle: number, seeds: number }[] }
  points?: ResultSpread
  waves?: { wave: number, cleared_at: ResultSpread }[]
  boss_hp?: { cycle: number, enemy: string, at: ResultSpread, hp: ResultSpread }[]
  ev?: ResultSeedRun
  per_seed: ResultSeedRun[]
}

export interface ResultDeathRisk {
  trials: number
  seed: number
  bounce: 'aggro' | 'uniform'
  none_downed: { p: number, low: number, high: number }
  units: { unit: string, kind: 'character' | 'memosprite', max_hp: number, p_downed: number, mean_lowest_hp: number }[]
  downs: { unit: string, at: number, cycle: number, wave: number, enemy: string, attack: string, p: number }[]
  attacks: {
    at: number
    cycle: number
    wave: number
    enemy: string
    attack: string
    shape: string
    hits: number
    per_hit: { unit: string, aggro: number, main: number, adjacent: number, main_extra: number }[]
  }[]
  approximations: string[]
  notes: string[]
}

export interface ResultStage {
  id: string
  targeting: string
  cleared: boolean
  cleared_at?: number
  clear_cycle?: number
  cycle_limit?: number
  within_limit: boolean
  waves: { wave: number, cleared_at?: number, cycle?: number }[]
  enemies: { id: string, name: string, wave: number, max_hp: number, hp: number, defeated_at?: number, revived_at?: number, relocks?: number, summoner?: string, phase?: number }[]
  overkill: number
  big_help: boolean
  /** Pure Fiction / Apocalyptic Shadow (src/modes): the node's points. */
  score?: ResultScore
}

export interface ResultScore {
  mode: string
  points: number
  max: number
  /** Stars at this node's share of the targets (`pace_thresholds`). */
  stars: number
  pace_thresholds: number[]
  /** The game's targets for the total of `nodes` nodes. */
  targets: number[]
  nodes: number
  parts: { label: string, points: number, max: number, detail?: string }[]
  stats?: Record<string, number>
  /** Starward's Prismatic Star target, this node's share, reached or not. */
  prismatic?: { target: number, pace: number, reached: boolean }
  /** The chosen Cacophony / Finality's Axiom (`enemies.stage_buff`). */
  buff?: { id: number, name: string }
}

export interface ResultWarning {
  severity: 'warning' | 'info'
  code: string
  message: string
  team?: string
  enemy_count?: number
  member?: string
}

export interface ResultComparison {
  baseline: string
  ratios: { team: string, enemy_count: number, ratio: number | null }[]
}

export interface NousrResult {
  format: 'nousr-result'
  version: 1
  game_version: string
  generator: { nousr: string, nousr_commit: string | null, kernel: string }
  scenario: {
    path?: string
    sha256: string
    account_sha256?: string
    content: Record<string, unknown>
  }
  teams: ResultTeam[]
  runs: ResultRun[]
  comparison: ResultComparison
  warnings: ResultWarning[]
}
