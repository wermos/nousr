import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Element } from '../scenario/types'
import { parseInteractions } from '../stage/interactions'
import type { CharmEffect, FirstHitCharm } from '../stage/interactions'
import { loadStage } from '../stage/stage'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// First-hit charm (the Autonomous Wand's "Magic of Smiles" / "Happiness Charm", local fork 2026-12-13): decoded for any monster by
// tools/gamedata/stages/first-hit-charm.mjs, run by src/battle/enemyMechanics.ts. The Wand's values: SkillP01 [3] (Punchline),
// Skill02 [0.5, 0.5, 0.25, 0.33, 0.33, 0.34] = ATK up, advance, Strong Reverberation delay, the three odds.

const ROOT = resolve(import.meta.dirname, '../..')
const STRIKE: EnemyAttack = { id: 'strike', target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0 }

function profile(id: string, hp: number, spd: number): EnemyProfile {
  return { id, level: 95, atk: 100, spd, hp, toughness: 600, res: 0, controlRes: 0, attacks: [STRIKE], pattern: [STRIKE] }
}
const WAND: FirstHitCharm = {
  kind: 'first-hit-charm', punchline: 3, unless: ['Break', 'DisableAction', 'STAT_CTRL'], retriesOnAbort: true,
  effects: [
    { effect: 'atk-up', chance: 0.33, value: 0.5 },
    { effect: 'advance-enemies', chance: 0.33, value: 0.5 },
    { effect: 'stun-teammates', chance: 0.34, delay: 0.25, turns: 1 },
  ],
}
/** The Wand (enemy1): 2,000,000,000 HP (the highest: every Basic hits it), SPD 50. */
const wand = (def: Partial<FirstHitCharm> = {}): EnemySpec => ({
  profile: profile('W', 2e9, 50), name: 'W', weaknesses: ['Fire'], rank: 'minion', interactions: [{ ...WAND, ...def }],
})
/** A teammate (enemy2): 1,000,000,000 HP, SPD 50. */
const mate: EnemySpec = { profile: profile('T', 1e9, 50), name: 'T', weaknesses: ['Fire'], rank: 'minion' }

/** A Fire character, SPD 100: its Basic is one single-target hit of 1,000 on the highest-HP enemy. */
const striker: Kit = {
  characterId: 'striker',
  path: 'Hunt',
  element: 'Fire' as Element,
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 0 }] })) },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}
const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 0 }] }) }
const member: MemberSetup = {
  key: 'a', kit: striker, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 100_000, def: 0, baseSpd: 100 },
  kernel: { unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
}

function battle(wave: EnemySpec[], over: Partial<BattleSetup> = {}): Battle {
  return new Battle({
    members: [member],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: wave[0]!.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles: 2,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'charm', waves: [wave], targeting: 'highest-hp' },
    ...over,
  })
}

interface Mechanics {
  charmOf(e: string): string | undefined
  charmsRun: { enemy: string, at: number, effect: string }[]
  outgoingOf(e: string): number
}
const mechanics = (b: Battle) => (b as unknown as { enemyMechanics: Mechanics }).enemyMechanics

/** Runs the battle: each enemy's turn starts (AV, rounded to 0.1), its skipped turns, and the Punchline gains (AV, amount). */
function play(b: Battle) {
  const turns: Record<string, number[]> = {}
  const skipped: [string, number][] = []
  const punchline: [number, number][] = []
  const r = (x: number) => Math.round(x * 10) / 10
  b.timeline.bus.on('turnStart', (t) => { if (t.unit.startsWith('enemy')) (turns[t.unit] ??= []).push(r(b.timeline.now)) })
  b.timeline.bus.on('enemyTurnSkipped', (t) => { if (t.reason === 'charm-stun') skipped.push([t.enemy, r(b.timeline.now)]) })
  b.timeline.bus.on('punchlineChanged', (p) => { if (p.reason === 'gain') punchline.push([r(b.timeline.now), p.delta]) })
  b.run()
  return { turns, skipped, punchline }
}

describe('first-hit-charm (expected value)', () => {
  it('the first hit gives 3 Punchline and, after the action, every effect at its chance', () => {
    // Both enemies would act at 200 (SPD 50). At 100: half a gauge left each; the Wand advanced 0.33 x 50% -> 3,350 gauge: 167;
    // its teammate advanced 16.5%, then delayed 0.34 x (25% + one full gauge for the stunned turn) = 42.5% -> 7,600: 252.
    const b = battle([wand(), mate], { cycles: 3 })
    const { turns, punchline } = play(b)
    expect(punchline).toEqual([[100, 3]])
    expect(mechanics(b).charmsRun).toEqual([{ enemy: 'enemy1', at: 100, effect: 'expected' }])
    expect(turns.enemy1![0]).toBe(167)
    expect(turns.enemy2![0]).toBe(252)
    // Its ATK +0.33 x 50% as an outgoing DMG factor.
    expect(mechanics(b).outgoingOf('enemy1')).toBeCloseTo(1.165, 9)
    expect(mechanics(b).outgoingOf('enemy2')).toBe(1)
  })

  it('once only: later hits give nothing', () => {
    const b = battle([wand(), mate], { cycles: 3 })
    const { punchline } = play(b)
    expect(punchline).toEqual([[100, 3]])
    expect(mechanics(b).charmsRun).toHaveLength(1)
    expect(mechanics(b).charmOf('enemy1')).toBe('done')
  })

  it('not while Frozen (no Punchline either); the first hit after its frozen turn sets it off', () => {
    const b = battle([wand(), mate], { cycles: 3 })
    let first = true
    b.timeline.bus.on('turnStart', (t) => {
      if (t.unit !== 'a' || !first) return
      first = false
      b.enemies.freeze('enemy1')
    })
    const { punchline } = play(b)
    // Frozen at the striker's first hit (100); its frozen turn (200) thaws it; a later hit sets it off.
    expect(punchline[0]?.[0]).toBeGreaterThan(100)
    expect(mechanics(b).charmsRun.map((x) => x.effect)).toEqual(['expected'])
  })

  it('an insert aborted (Frozen after it was set off) waits for the next hit, which gives its Punchline again', () => {
    const b = battle([wand(), mate], { cycles: 4 })
    let froze = false
    b.timeline.bus.on('punchlineChanged', () => {
      if (froze) return
      froze = true
      b.enemies.freeze('enemy1')
    })
    const { punchline } = play(b)
    expect(mechanics(b).charmsRun.map((x) => x.effect)).toEqual(['aborted', 'expected'])
    expect(punchline.map(([, n]) => n)).toEqual([3, 3])
  })

  it('without retries_on_abort an aborted charm is gone', () => {
    const b = battle([wand({ retriesOnAbort: false }), mate], { cycles: 4 })
    let froze = false
    b.timeline.bus.on('punchlineChanged', () => {
      if (froze) return
      froze = true
      b.enemies.freeze('enemy1')
    })
    play(b)
    expect(mechanics(b).charmsRun.map((x) => x.effect)).toEqual(['aborted'])
  })
})

describe('first-hit-charm (Monte Carlo)', () => {
  const only = (x: CharmEffect) => wand({ effects: [{ ...x, chance: 1 }] })

  it('drawn stun: its teammate is delayed 25%, its next turn passes without an action and it cannot act out of turn until then', () => {
    // The teammate: 5,000 + 2,500 gauge at 100 -> 250, skipped; the Wand is not stunned (AllTeammate: the others).
    const b = battle([only(WAND.effects[2]!), mate], { cycles: 3, random: { seed: 1 } })
    const blocked: [number, boolean][] = []
    b.timeline.bus.on('turnStart', (t) => { if (t.unit === 'a') blocked.push([Math.round(b.timeline.now), !b.enemies.canActOutOfTurn('enemy2')]) })
    const { turns, skipped } = play(b)
    expect(mechanics(b).charmsRun).toEqual([{ enemy: 'enemy1', at: 100, effect: 'stun-teammates' }])
    expect(turns.enemy2![0]).toBe(250)
    expect(skipped).toEqual([['enemy2', 250]])
    expect(blocked.slice(0, 3)).toEqual([[100, false], [200, true], [300, false]])
  })

  it('drawn advance: every enemy, the Wand too, advanced by the full 50% (not by the chance it was drawn with)', () => {
    const half = { ...WAND.effects[1]!, chance: 0.5 }
    const b = battle([wand({ effects: [half, half] }), mate], { random: { seed: 1 } })
    const { turns } = play(b)
    expect(turns.enemy1![0]).toBe(100)
    expect(turns.enemy2![0]).toBe(100)
  })

  it('drawn ATK up: the full 50%', () => {
    const b = battle([only(WAND.effects[0]!), mate], { random: { seed: 1 } })
    play(b)
    expect(mechanics(b).outgoingOf('enemy1')).toBeCloseTo(1.5, 9)
  })

  it('the draw follows the odds (0.33 / 0.33 / 0.34) over seeds', () => {
    const n: Record<string, number> = {}
    for (let seed = 1; seed <= 300; seed++) {
      const b = battle([wand(), mate], { cycles: 1, random: { seed } })
      b.run()
      for (const x of mechanics(b).charmsRun) n[x.effect] = (n[x.effect] ?? 0) + 1
    }
    expect(Object.keys(n).sort()).toEqual(['advance-enemies', 'atk-up', 'stun-teammates'])
    for (const k of Object.keys(n)) expect(n[k]).toBeGreaterThan(70)
    expect(Object.values(n).reduce((a, x) => a + x, 0)).toBe(300)
  })
})

describe('first-hit-charm in the stage file', () => {
  it('parses; chances above 1 or an unknown effect are file problems', () => {
    const raw = {
      kind: 'first-hit-charm', punchline: 3, unless: ['Break', 'DisableAction', 'STAT_CTRL'], retries_on_abort: true,
      effects: [{ effect: 'atk-up', chance: 0.33, value: 0.5 }, { effect: 'advance-enemies', chance: 0.33, value: 0.5 }, { effect: 'stun-teammates', chance: 0.34, delay: 0.25, turns: 1 }],
    }
    const problems: string[] = []
    expect(parseInteractions('w', 'enemies.w', [raw], problems, [], [])).toEqual([WAND])
    expect(problems).toEqual([])
    const bad: string[] = []
    parseInteractions('w', 'enemies.w', [{ ...raw, effects: [{ effect: 'atk-up', chance: 0.7, value: 0.5 }, { effect: 'advance-enemies', chance: 0.4, value: 0.5 }, { effect: 'heal', chance: 0 }] }], bad, [], [])
    expect(bad).toHaveLength(2)
  })

  it('PF 2028 node 3: the Autonomous Wand', () => {
    const s = loadStage('pf-2028-4-node3')
    expect(s.enemies['autonomous-wand-5012010']!.interactions).toEqual([expect.objectContaining({ ...WAND })])
  })
})

describe.skipIf(!existsSync(resolve(ROOT, '.gamedata-stages/SOURCE.txt')))('first-hit-charm.mjs on the datamine', () => {
  it('decodes the Wand (SkillP01 [3], Skill02 [0.5, 0.5, 0.25, 0.33, 0.33, 0.34]); nothing for monsters without one', async () => {
    const data = await import(pathToFileURL(resolve(ROOT, 'tools/gamedata/stages/data.mjs')).href)
    const { decodeFirstHitCharm } = await import(pathToFileURL(resolve(ROOT, 'tools/gamedata/stages/first-hit-charm.mjs')).href)
    const d = data.loadData()
    const decode = (id: number) => {
      const e = data.enemyStats(d, id, { eliteGroup: 57, hardLevelGroup: 1, level: 85 })
      return decodeFirstHitCharm({ e, skills: data.enemySkills(d, e.monster) }).map(({ source, ...x }: Record<string, unknown>) => x)
    }
    expect(decode(5012010)).toEqual([{
      kind: 'first-hit-charm', punchline: 3, unless: ['Break', 'DisableAction', 'STAT_CTRL'], retries_on_abort: true,
      effects: [{ effect: 'atk-up', chance: 0.33, value: 0.5 }, { effect: 'advance-enemies', chance: 0.33, value: 0.5 }, { effect: 'stun-teammates', chance: 0.34, delay: 0.25, turns: 1 }],
    }])
    expect(decode(5024014)).toEqual([])
    expect(decode(5012020)).toEqual([])
  }, 60_000)
})
