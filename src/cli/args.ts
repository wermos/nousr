import { parseArgs } from 'node:util'

/** Exit codes (results-format.md, "The command line"). */
export const EXIT = {
  ok: 0,
  /** The scenario cannot run (ScenarioError, RunError, an unreadable file). */
  cannotRun: 1,
  badArguments: 2,
  /** `--strict` and a warning-severity warning was raised. */
  warnings: 3,
  /** A bug in NouSR (a result that breaks its own schema, say). Not a user error. */
  internal: 70,
} as const

export interface RunArgs {
  command: 'run'
  scenario: string
  out?: string
  json: boolean
  baseline?: string
  teams?: string[]
  enemies?: number[]
  log: boolean
  /** `--enemy-log`: put stage enemies' actions in the JSON (`runs[].enemy_actions`; local fork 2026-12-18, anchors of enemy turns). */
  enemyLog?: boolean
  /** `--log <team>[:<enemy count>]`: the runs whose action log is printed; no count = every run of that team. */
  logRuns: { team: string, enemyCount?: number }[]
  cycles: boolean
  noColor: boolean
  strict: boolean
  /** `--death-risk <trials>` (with `--seed`, `--bounce`): the death-risk replay (src/battle/deathRisk.ts). */
  deathRisk?: { trials: number, seed: number, bounce: 'aggro' | 'uniform' }
  /**
   * `--random <seeds>` (with `--random-seed`, `--random-draw`): the Monte Carlo option, random enemy targets drawn (src/run/monteCarlo.ts);
   * `--random-draw crits,ally-targets,ally-cc` also draws crits, which ally an enemy hits and enemy crowd control on allies.
   */
  monteCarlo?: { seeds: number, baseSeed: number, crits?: boolean, allyTargets?: boolean, allyCc?: boolean }
}

export interface ValidateArgs {
  command: 'validate'
  scenario: string
  noColor: boolean
  strict: boolean
}

export type Parsed =
  | RunArgs
  | ValidateArgs
  | { command: 'version' }
  | { command: 'help' }
  | { command: 'error', message: string }

export const USAGE = `Usage:
  nousr run <scenario.json> [options]   run a scenario and print the tables
  nousr validate <scenario.json>        check a scenario and its kit options without running it
  nousr version                         NouSR version, kernel commit, game version

Options for run:
  -o, --out <file>          write the nousr-result JSON to <file> ("-" for stdout)
      --json                print the JSON to stdout instead of the tables
      --baseline <team>     the team ratios are taken against (default: the first team)
      --teams <a,b,...>     run only these teams
      --enemies <1,3,...>   run only these enemy counts (counts the scenario lists)
      --no-log              leave the action log out of the JSON
      --enemy-log           also put the stage enemies' actions in the JSON (runs[].enemy_actions)
      --log <team>[:<count>] print a run's action log after the tables, every action (repeatable); without
                            a count, every run of that team (a stage run's count is its enemies in all)
      --cycles              add the per-cycle table
      --no-color            plain text (also when stdout is not a terminal, or NO_COLOR is set)
      --strict              exit with code 3 when any warning-severity warning was raised
      --death-risk <n>      replay each run's enemy attacks <n> times with random targets: the chance an ally is downed
      --seed <n>            the death-risk replay's seed (default 1)
      --bounce <rule>       death risk: how a bounce hit picks its target, aggro (default) or uniform
      --random <n>          also play each run <n> times with random enemy targets drawn (bounces, random hits): the spread
      --random-seed <s>     the first seed of --random (default 1; the seeds are s, s+1, ...)
      --random-draw <list>  --random also draws these (comma-separated): crits (each hit from its CRIT Rate), ally-targets
                            (which ally an enemy's attack lands on, by aggro), ally-cc (enemy crowd control on allies:
                            Imprisonment rolls, a landed one delays the ally and costs its next turn)
Options for validate: --no-color, --strict.
  -h, --help                this text

Exit codes: 0 ran, 1 the scenario cannot run, 2 bad arguments, 3 warnings with --strict.
`

const RUN_OPTIONS = {
  out: { type: 'string', short: 'o' },
  json: { type: 'boolean' },
  baseline: { type: 'string' },
  teams: { type: 'string' },
  enemies: { type: 'string' },
  'no-log': { type: 'boolean' },
  'enemy-log': { type: 'boolean' },
  log: { type: 'string', multiple: true },
  cycles: { type: 'boolean' },
  'no-color': { type: 'boolean' },
  strict: { type: 'boolean' },
  'death-risk': { type: 'string' },
  seed: { type: 'string' },
  bounce: { type: 'string' },
  random: { type: 'string' },
  'random-seed': { type: 'string' },
  'random-draw': { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const

const VALIDATE_OPTIONS = {
  'no-color': { type: 'boolean' },
  strict: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
} as const

const error = (message: string): Parsed => ({ command: 'error', message })

/** Reads the command line (without `node` and the script). Never throws: a mistake comes back as `{ command: 'error' }`. */
export function parseCommandLine(argv: readonly string[]): Parsed {
  const [command, ...rest] = argv
  if (command === undefined) return error('no command given')
  if (command === '-h' || command === '--help' || command === 'help') return { command: 'help' }
  if (command === 'version' || command === '--version' || command === '-v') {
    return rest.length === 0 ? { command: 'version' } : error('"version" takes no arguments')
  }
  if (command === 'run') return parseRun(rest)
  if (command === 'validate') return parseValidate(rest)
  return error(`unknown command "${command}"`)
}

function parseRun(args: readonly string[]): Parsed {
  let parsed
  try {
    parsed = parseArgs({ args: [...args], options: RUN_OPTIONS, allowPositionals: true, strict: true })
  } catch (cause) {
    return error((cause as Error).message)
  }
  const { values, positionals } = parsed
  if (values.help) return { command: 'help' }
  if (positionals.length !== 1) return error(positionals.length === 0 ? 'no scenario file given' : `expected one scenario file, got ${positionals.length}`)
  if (values.json && values.out === '-') return error('--json and "-o -" both print the JSON to stdout; use one of them')
  if (values.log !== undefined && (values.json || values.out === '-')) {
    // The tables are not printed when the JSON goes to stdout, so --log would print nothing.
    return error('--log prints a table, and no tables are printed when the JSON goes to stdout')
  }

  const teams = values.teams === undefined ? undefined : splitList(values.teams)
  if (teams !== undefined && teams.length === 0) return error('--teams needs at least one team id')
  let enemies: number[] | undefined
  if (values.enemies !== undefined) {
    const parts = splitList(values.enemies)
    const numbers = parts.map(Number)
    if (parts.length === 0 || numbers.some((n) => !Number.isInteger(n) || n < 1 || n > 5)) {
      return error(`--enemies takes whole numbers from 1 to 5, separated by commas; got "${values.enemies}"`)
    }
    enemies = [...new Set(numbers)]
  }
  const logRuns: RunArgs['logRuns'] = []
  // A stage run's enemy count is the stage's enemies in all (Pure Fiction n1: 7), so the count is any whole number from 1 (local fork
  // 2026-12-13: it was capped at 5, the enemy-profile limit, which refused every larger stage run); `cli.ts` checks it names a run.
  for (const spec of values.log ?? []) {
    const at = spec.lastIndexOf(':')
    if (at < 0) {
      if (spec === '') return error(`--log takes <team>[:<enemy count>], got "${spec}"`)
      logRuns.push({ team: spec })
      continue
    }
    const count = Number(spec.slice(at + 1))
    if (at === 0 || !Number.isInteger(count) || count < 1) return error(`--log takes <team>[:<enemy count>], got "${spec}"`)
    logRuns.push({ team: spec.slice(0, at), enemyCount: count })
  }

  let deathRisk: RunArgs['deathRisk']
  if (values['death-risk'] !== undefined) {
    const trials = Number(values['death-risk'])
    if (!Number.isInteger(trials) || trials < 1) return error(`--death-risk takes a whole number of trials, 1 or more; got "${values['death-risk']}"`)
    const seed = values.seed === undefined ? 1 : Number(values.seed)
    if (!Number.isInteger(seed)) return error(`--seed takes a whole number, got "${values.seed}"`)
    const bounce = values.bounce ?? 'aggro'
    if (bounce !== 'aggro' && bounce !== 'uniform') return error(`--bounce takes aggro or uniform, got "${bounce}"`)
    deathRisk = { trials, seed, bounce }
  } else if (values.seed !== undefined || values.bounce !== undefined) {
    return error('--seed and --bounce go with --death-risk')
  }

  let monteCarlo: RunArgs['monteCarlo']
  if (values.random !== undefined) {
    const seeds = Number(values.random)
    if (!Number.isInteger(seeds) || seeds < 1) return error(`--random takes a whole number of seeds, 1 or more; got "${values.random}"`)
    const baseSeed = values['random-seed'] === undefined ? 1 : Number(values['random-seed'])
    if (!Number.isInteger(baseSeed)) return error(`--random-seed takes a whole number, got "${values['random-seed']}"`)
    const draw = values['random-draw'] === undefined ? [] : values['random-draw'].split(',').map((x) => x.trim()).filter(Boolean)
    const unknown = draw.filter((x) => x !== 'crits' && x !== 'ally-targets' && x !== 'ally-cc')
    if (unknown.length > 0) return error(`--random-draw takes crits, ally-targets and / or ally-cc, got "${unknown.join(', ')}"`)
    monteCarlo = {
      seeds, baseSeed, ...(draw.includes('crits') && { crits: true }), ...(draw.includes('ally-targets') && { allyTargets: true }),
      ...(draw.includes('ally-cc') && { allyCc: true }),
    }
  } else if (values['random-seed'] !== undefined || values['random-draw'] !== undefined) {
    return error('--random-seed and --random-draw go with --random')
  }

  return {
    command: 'run',
    scenario: positionals[0]!,
    ...(deathRisk !== undefined && { deathRisk }),
    ...(monteCarlo !== undefined && { monteCarlo }),
    ...(values.out !== undefined && { out: values.out }),
    json: values.json ?? false,
    ...(values.baseline !== undefined && { baseline: values.baseline }),
    ...(teams !== undefined && { teams }),
    ...(enemies !== undefined && { enemies }),
    log: !(values['no-log'] ?? false),
    ...(values['enemy-log'] === true && { enemyLog: true }),
    logRuns,
    cycles: values.cycles ?? false,
    noColor: values['no-color'] ?? false,
    strict: values.strict ?? false,
  }
}

function parseValidate(args: readonly string[]): Parsed {
  let parsed
  try {
    parsed = parseArgs({ args: [...args], options: VALIDATE_OPTIONS, allowPositionals: true, strict: true })
  } catch (cause) {
    return error((cause as Error).message)
  }
  const { values, positionals } = parsed
  if (values.help) return { command: 'help' }
  if (positionals.length !== 1) return error(positionals.length === 0 ? 'no scenario file given' : `expected one scenario file, got ${positionals.length}`)
  return { command: 'validate', scenario: positionals[0]!, noColor: values['no-color'] ?? false, strict: values.strict ?? false }
}

const splitList = (text: string): string[] => [...new Set(text.split(',').map((s) => s.trim()).filter((s) => s !== ''))]
