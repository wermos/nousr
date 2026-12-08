// The Starward lines live once, in mode.ts STARWARD; the node-3 stage files carry the game's own (ChallengeStory/BossTargetConfig) values.
// A new period with other lines fails here instead of drifting (framework review-harsh F-30; the optimizer reads STARWARD too).
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { STARWARD } from './mode'

const STAGES = resolve(import.meta.dirname, '../../data/stages')

describe('STARWARD matches the node-3 stage files', () => {
  const files = readdirSync(STAGES).filter((f) => /^(pf|as)-.*-node3\.json$/.test(f))
  it('has node-3 files of both modes to compare with', () => {
    expect(files.some((f) => f.startsWith('pf-'))).toBe(true)
    expect(files.some((f) => f.startsWith('as-'))).toBe(true)
  })
  for (const f of files) {
    it(f, () => {
      const mode = f.slice(0, 2) as 'pf' | 'as'
      const block = JSON.parse(readFileSync(resolve(STAGES, f), 'utf8'))[mode]
      expect(block.score_targets.map((t: { value: number }) => t.value)).toEqual([...STARWARD[mode].targets])
      expect(block.score_targets_special.map((t: { value: number }) => t.value)).toEqual([STARWARD[mode].prismatic])
    })
  }
})
