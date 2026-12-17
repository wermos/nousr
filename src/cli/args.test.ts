import { describe, expect, it } from 'vitest'
import { EXIT, parseCommandLine } from './args'

describe('command line parsing', () => {
  it('run takes one scenario and defaults every option off, with the log on', () => {
    expect(parseCommandLine(['run', 's.json'])).toEqual({
      command: 'run',
      scenario: 's.json',
      json: false,
      log: true,
      logRuns: [],
      cycles: false,
      noColor: false,
      strict: false,
    })
  })

  it('reads every option, and options may come before or after the scenario', () => {
    expect(parseCommandLine([
      'run', '-o', 'out.json', 's.json', '--baseline', 'b', '--teams', 'a, b,a', '--enemies', '3,1',
      '--no-log', '--log', 'a:1', '--log', 'b:3', '--cycles', '--no-color', '--strict',
    ])).toEqual({
      command: 'run',
      scenario: 's.json',
      out: 'out.json',
      json: false,
      baseline: 'b',
      teams: ['a', 'b'],
      enemies: [3, 1],
      log: false,
      logRuns: [{ team: 'a', enemyCount: 1 }, { team: 'b', enemyCount: 3 }],
      cycles: true,
      noColor: true,
      strict: true,
    })
    expect(parseCommandLine(['run', '--out=-', 's.json'])).toMatchObject({ out: '-' })
    // --enemy-log (local fork 2026-12-18): the stage enemies' actions in the JSON; absent unless asked for.
    expect(parseCommandLine(['run', 's.json', '--enemy-log'])).toMatchObject({ enemyLog: true })
    expect(parseCommandLine(['run', 's.json'])).not.toHaveProperty('enemyLog')
  })

  it('--log takes any whole enemy count (a stage run counts all its enemies: PF n1 is 7), or none for every run of the team', () => {
    expect(parseCommandLine(['run', 's.json', '--log', 'elation:7', '--log', 'a:12', '--log', 'herta_dhpt'])).toMatchObject({
      logRuns: [{ team: 'elation', enemyCount: 7 }, { team: 'a', enemyCount: 12 }, { team: 'herta_dhpt' }],
    })
  })

  it('--death-risk takes a trial count, with --seed (default 1) and --bounce (default aggro); both need it', () => {
    expect(parseCommandLine(['run', 's.json', '--death-risk', '500'])).toMatchObject({ deathRisk: { trials: 500, seed: 1, bounce: 'aggro' } })
    expect(parseCommandLine(['run', 's.json', '--death-risk', '9', '--seed=-3', '--bounce', 'uniform'])).toMatchObject({ deathRisk: { trials: 9, seed: -3, bounce: 'uniform' } })
    for (const bad of [['--death-risk', '0'], ['--death-risk', '1.5'], ['--death-risk', 'x'], ['--death-risk', '5', '--seed', '0.5'],
      ['--death-risk', '5', '--bounce', 'lowest'], ['--seed', '2'], ['--bounce', 'uniform']]) {
      expect(parseCommandLine(['run', 's.json', ...bad]).command).toBe('error')
    }
    expect(parseCommandLine(['run', 's.json'])).not.toHaveProperty('deathRisk')
  })

  it('--random takes a seed count, with --random-seed (default 1), which needs it', () => {
    expect(parseCommandLine(['run', 's.json', '--random', '200'])).toMatchObject({ monteCarlo: { seeds: 200, baseSeed: 1 } })
    expect(parseCommandLine(['run', 's.json', '--random', '3', '--random-seed=-7'])).toMatchObject({ monteCarlo: { seeds: 3, baseSeed: -7 } })
    for (const bad of [['--random', '0'], ['--random', '2.5'], ['--random', 'x'], ['--random', '5', '--random-seed', '0.5'], ['--random-seed', '2']]) {
      expect(parseCommandLine(['run', 's.json', ...bad]).command).toBe('error')
    }
    expect(parseCommandLine(['run', 's.json'])).not.toHaveProperty('monteCarlo')
    // --seed belongs to --death-risk, not to --random.
    expect(parseCommandLine(['run', 's.json', '--random', '5', '--seed', '2']).command).toBe('error')
  })

  it('--random-draw adds crits and / or ally targets to --random, and needs it', () => {
    expect(parseCommandLine(['run', 's.json', '--random', '5', '--random-draw', 'crits,ally-targets'])).toMatchObject({ monteCarlo: { seeds: 5, crits: true, allyTargets: true } })
    const crits = parseCommandLine(['run', 's.json', '--random', '5', '--random-draw', 'crits'])
    expect(crits).toMatchObject({ monteCarlo: { crits: true } })
    expect((crits as { monteCarlo: object }).monteCarlo).not.toHaveProperty('allyTargets')
    expect(parseCommandLine(['run', 's.json', '--random', '5'])).not.toHaveProperty('monteCarlo.crits')
    expect(parseCommandLine(['run', 's.json', '--random', '5', '--random-draw', 'crits,dice']).command).toBe('error')
    expect(parseCommandLine(['run', 's.json', '--random-draw', 'crits']).command).toBe('error')
    expect(parseCommandLine(['run', 's.json', '--random', '5', '--random-draw', 'ally-cc'])).toMatchObject({ monteCarlo: { allyCc: true } })
    expect((crits as { monteCarlo: object }).monteCarlo).not.toHaveProperty('allyCc')
  })

  it('validate takes a scenario, --no-color and --strict', () => {
    expect(parseCommandLine(['validate', 's.json', '--strict'])).toEqual({ command: 'validate', scenario: 's.json', noColor: false, strict: true })
    expect(parseCommandLine(['validate', '--json', 's.json'])).toMatchObject({ command: 'error' })
  })

  it('version and help', () => {
    expect(parseCommandLine(['version'])).toEqual({ command: 'version' })
    expect(parseCommandLine(['--version'])).toEqual({ command: 'version' })
    expect(parseCommandLine(['--help'])).toEqual({ command: 'help' })
    expect(parseCommandLine(['run', '-h'])).toEqual({ command: 'help' })
  })

  it.each([
    [[], /no command/],
    [['frobnicate'], /unknown command "frobnicate"/],
    [['run'], /no scenario file/],
    [['run', 'a.json', 'b.json'], /expected one scenario file, got 2/],
    [['run', 's.json', '--nope'], /nope/],
    [['run', 's.json', '--out'], /argument missing|requires an argument|--out/i],
    [['run', 's.json', '--enemies', '0'], /--enemies takes whole numbers from 1 to 5/],
    [['run', 's.json', '--enemies', '6'], /--enemies/],
    [['run', 's.json', '--enemies', 'x'], /--enemies/],
    [['run', 's.json', '--teams', ','], /--teams needs/],
    [['run', 's.json', '--log', 'a:0'], /--log takes <team>\[:<enemy count>\]/],
    [['run', 's.json', '--log', 'a:x'], /--log takes/],
    [['run', 's.json', '--log', ':3'], /--log takes/],
    [['run', 's.json', '--log', ''], /--log takes/],
    [['run', 's.json', '--json', '-o', '-'], /both print the JSON to stdout/],
    [['run', 's.json', '--json', '--log', 'a:1'], /--log prints a table/],
    [['version', 'x'], /takes no arguments/],
  ] as [string[], RegExp][])('refuses %j', (argv, message) => {
    const parsed = parseCommandLine(argv)
    expect(parsed.command).toBe('error')
    expect((parsed as { message: string }).message).toMatch(message)
  })

  it('has the exit codes the proposal lists', () => {
    expect([EXIT.ok, EXIT.cannotRun, EXIT.badArguments, EXIT.warnings]).toEqual([0, 1, 2, 3])
  })
})
