import { describe, expect, it } from 'vitest'
import { repoPath } from '../../paths'
import { runScenario } from '../../run/run'
import { loadScenarioFile } from '../../scenario/load'
import { memoizeKernel } from '../memo'
import { FribbelsKernel } from './fribbelsKernel'

const EXAMPLE = 'examples/acheron-welt-vs-tribbie.scenario.json'

// Full battles through the real kernel (2 teams x 3 enemy counts x 5 cycles), three times: seconds each, more on CI's runners.
const FULL_RUN = { timeout: 120_000 }

describe('the cross-battle kernel memo (src/kernel/memo.ts) changes no number', FULL_RUN, () => {
  it('same results, bit for bit, as the bare kernel: cold memo, then warm (every request a hit)', () => {
    const scenario = loadScenarioFile(repoPath(EXAMPLE))
    const bare = runScenario(scenario, { kernel: new FribbelsKernel() })
    const memo = memoizeKernel(new FribbelsKernel())
    const cold = runScenario(scenario, { kernel: memo })
    const afterCold = memo.memoStats().actionDamage
    const warm = runScenario(scenario, { kernel: memo })
    const afterWarm = memo.memoStats().actionDamage
    // JSON text equality: every number identical (toEqual alone would not tell -0 from 0).
    expect(JSON.stringify(cold)).toBe(JSON.stringify(bare))
    expect(JSON.stringify(warm)).toBe(JSON.stringify(bare))
    expect(afterCold.misses).toBeGreaterThan(0)
    // The warm run asks nothing new.
    expect(afterWarm.misses).toBe(afterCold.misses)
    expect(afterWarm.hits - afterCold.hits).toBeGreaterThan(0)
  })
})
