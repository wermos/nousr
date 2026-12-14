import { describe, expect, it } from 'vitest'
import { Battle } from '../../battle/battle'
import { repoPath } from '../../paths'
import { buildBattleSetup } from '../../run/run'
import { runMonteCarlo, runSeed } from '../../run/monteCarlo'
import { loadScenarioFile } from '../../scenario/load'
import { memoizeKernel } from '../memo'
import { FribbelsKernel } from './fribbelsKernel'

const EXAMPLE = 'examples/acheron-welt-vs-tribbie.scenario.json'
const DRAW = { crits: true, allyTargets: true } as const

// Real-kernel battles (an EV battle and 2 x 12 seeded ones per team): seconds each, more on CI's runners.
const FULL_RUN = { timeout: 180_000 }

/**
 * Local fork, 2026-12-14 (framework optimizer/perf-2026-12.md): the optimizer splits a long Monte Carlo task into parts of seeds on
 * other workers, each on a setup of its own, with no expected-value battle before it and another worker's kernel memo. That is exact
 * only if a seeded battle depends on nothing but the setup's inputs and its seed: not on the battles played before it on the same
 * setup, nor on what the memo already holds, nor on the order of the seeds.
 */
describe('seeded battles: the same after the EV battle on one setup as each alone on a fresh one', FULL_RUN, () => {
  const scenario = loadScenarioFile(repoPath(EXAMPLE))

  it.each(scenario.teams.map((t) => t.id))('team %s: seeds after the EV battle with one cache = each seed on its own fresh setup', (teamId) => {
    const team = scenario.teams.find((t) => t.id === teamId)!
    // As runScenario (and the optimizer's first part) plays it: the EV battle on the setup, then the seeds on the same setup.
    const kernel = memoizeKernel(new FribbelsKernel())
    const setup = buildBattleSetup(scenario, team, 3, { kernel })
    new Battle(setup).run()
    const together = runMonteCarlo(setup, { seeds: 12, baseSeed: 7, ...DRAW }).perSeed
    // Each seed alone: a fresh setup, a bare kernel (no memo), no EV battle before it, last seed first.
    const alone = Array.from({ length: 12 }, (_, i) => 18 - i).map((seed) => runSeed(buildBattleSetup(scenario, team, 3, { kernel: new FribbelsKernel() }), seed, DRAW)).reverse()
    // JSON text equality: every number identical (toEqual alone would not tell -0 from 0).
    expect(JSON.stringify(together)).toBe(JSON.stringify(alone))
    // The draws matter here (else the check proves nothing): the seeds do not all deal the same damage.
    expect(new Set(together.map((r) => r.totalDamage)).size).toBeGreaterThan(1)
  })
})
