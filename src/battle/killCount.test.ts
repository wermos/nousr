import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Element } from '../scenario/types'
import { parseInteractions } from '../stage/interactions'
import type { KillCountVulnerability } from '../stage/interactions'
import { loadStage } from '../stage/stage'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// Defeat-count DMG taken (the Illwish Archlotus' "Laughter's End", local fork 2026-12-13): decoded for any monster by
// tools/gamedata/stages/kill-count.mjs, run by src/battle/enemyMechanics.ts. The Archlotus' values: PassiveSkill01
// [6, 0.2, 5, 0.1, 10, 2] = count, DMG taken per layer, max layers, (Wicked Grin per layer, its max layers), turns.

const ROOT = resolve(import.meta.dirname, '../..')
const STRIKE: EnemyAttack = { id: 'strike', target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0 }

function profile(id: string, hp: number, spd: number): EnemyProfile {
  return { id, level: 95, atk: 100, spd, hp, toughness: 600, res: 0, controlRes: 0, attacks: [STRIKE], pattern: [STRIKE] }
}
const LAUGHTER: KillCountVulnerability = { kind: 'kill-count-vulnerability', count: 6, perLayer: 0.2, maxLayers: 5, turns: 2, repeats: true }
/** The holder: 1,000,000,000 HP, SPD 1 (no turn) unless given. */
const holder = (def: Partial<KillCountVulnerability> = {}, spd = 1, hp = 1e9): EnemySpec => ({
  profile: profile('H', hp, spd), name: 'H', weaknesses: ['Fire'], rank: 'boss', interactions: [{ ...LAUGHTER, ...def }],
})
/** An add that dies to one 1,000 hit. */
const add = (name: string): EnemySpec => ({ profile: profile(name, 900, 1), name, weaknesses: ['Fire'], rank: 'minion' })

/** A Fire character, SPD 100: its Basic is `calls` Battle.attack calls on `shape` (1,000 x (1 + VULNERABILITY) per enemy each). */
const striker = (shape: 'single' | 'aoe', calls = 1): Kit => ({
  characterId: `striker-${shape}`,
  path: 'Hunt',
  element: 'Fire' as Element,
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => { for (let i = 0; i < calls; i++) battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape, scaling: 1, hit: 0, toughness: 0 }] }) }) },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const kernel: DamageKernel = {
  actionDamage: (request: DamageRequest) => {
    const vuln = (request.injectedBuffs ?? []).filter((b) => b.stat === 'VULNERABILITY').reduce((s, b) => s + b.value, 0)
    return fakeResult({ BASIC: [{ damage: 1000 * (1 + vuln), scaling: 1 }], BREAK: [{ damage: 0 }] })
  },
}

const member = (kit: Kit): MemberSetup => ({
  key: 'a', kit, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 100_000, def: 0, baseSpd: 100 },
  kernel: { unit: { characterId: kit.characterId, lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
})

function battle(wave: EnemySpec[], shape: 'single' | 'aoe', over: Partial<BattleSetup> = {}, calls = 1): Battle {
  return new Battle({
    members: [member(striker(shape, calls))],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: wave[0]!.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'kill-count', waves: [wave], targeting: 'lowest-hp-first' },
    ...over,
  })
}

interface Mechanics { laughterOf(e: string): { layers: number, turns: number } | undefined }
const mechanics = (b: Battle) => (b as unknown as { enemyMechanics: Mechanics }).enemyMechanics
const counts = (b: Battle) => (b as unknown as { enemyMechanics: { killCounts: Map<string, { count: number }> } }).enemyMechanics.killCounts

/** Each of the striker's hits on the holder: [AV, damage]. */
const onHolder = (b: Battle) => {
  const out: [number, number][] = []
  b.timeline.bus.on('damageDealt', (d) => { if (d.enemy === 'enemy1') out.push([Math.round(d.at), Math.round(d.damage)]) })
  return out
}

describe('kill-count-vulnerability', () => {
  it('the 6th defeat on its side gives every enemy a layer of +20% DMG taken after the action (the killing action itself is not priced with it)', () => {
    // An AoE Basic at 100 defeats the six adds (and hits the holder at 1,000); the one at 200 hits the holder at 1,200.
    const b = battle([holder(), ...['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map(add)], 'aoe')
    const hits = onHolder(b)
    b.run()
    expect(hits.slice(0, 2)).toEqual([[100, 1000], [200, 1200]])
    expect(mechanics(b).laughterOf('enemy1')).toEqual({ layers: 1, turns: 2 })
  })

  it('five defeats are not enough', () => {
    const b = battle([holder(), ...['a1', 'a2', 'a3', 'a4', 'a5'].map(add)], 'aoe')
    const hits = onHolder(b)
    b.run()
    expect(hits.slice(0, 2)).toEqual([[100, 1000], [200, 1000]])
    expect(counts(b).get('enemy1')?.count).toBe(5)
  })

  it('defeats past the count in the same action are lost: the count starts again from 0 when the insert runs', () => {
    const b = battle([holder(), ...['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'].map(add)], 'aoe')
    b.run()
    expect(counts(b).get('enemy1')?.count).toBe(0)
    expect(mechanics(b).laughterOf('enemy1')?.layers).toBe(1)
  })

  it('stacks one layer per insert up to max_layers, each renewing the turns (count 1: every defeat)', () => {
    // Single-target Basics on the lowest HP: one add per action at 100, 200, 300.
    const b = battle([holder({ count: 1, maxLayers: 2 }), add('a1'), add('a2'), add('a3')], 'single')
    const layers: number[] = []
    b.timeline.bus.on('turnStart', (t) => { if (t.unit === 'a') layers.push(mechanics(b).laughterOf('enemy1')?.layers ?? 0) })
    const dealt: number[] = []
    b.timeline.bus.on('damageDealt', (d) => { dealt.push(Math.round(d.damage)) })
    b.run()
    // Each layer is +20% on the next hit: 1,000, 1,200, 1,400.
    expect(dealt.slice(0, 3)).toEqual([1000, 1200, 1400])
    // Before the turns at 100, 200, 300 (the run ends at 350): 0, 1, 2; then capped at 2.
    expect(layers).toEqual([0, 1, 2])
    expect(mechanics(b).laughterOf('enemy1')?.layers).toBe(2)
  })

  it('repeats false: once only', () => {
    const b = battle([holder({ count: 1, repeats: false }), add('a1'), add('a2'), add('a3')], 'single')
    b.run()
    expect(mechanics(b).laughterOf('enemy1')?.layers).toBe(1)
  })

  it('lasts `turns` of the holder\'s own turns: applied at 100, its turns end at 125 and 250, so the Basic at 300 is back to 1,000', () => {
    const b = battle([holder({}, 80), ...['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map(add)], 'aoe')
    const hits = onHolder(b)
    b.run()
    expect(hits.slice(0, 3)).toEqual([[100, 1000], [200, 1200], [300, 1000]])
    expect(mechanics(b).laughterOf('enemy1')).toBeUndefined()
  })

  it('a holder that falls in the action that defeats the sixth inserts nothing (its insert has no caster)', () => {
    // The Basic at 100 is two AoE calls: the first takes the six adds to 0 HP and the holder (1,500 HP) to 500, the second takes
    // the holder to 0. The defeats settle together, where a holder at 0 HP no longer counts. The bystander (no Laughter's End) is
    // hit at 1,000 at 200.
    const bystander: EnemySpec = { profile: profile('B', 1e9, 1), name: 'B', weaknesses: ['Fire'], rank: 'boss' }
    const b = battle([bystander, holder({}, 1, 1500), ...['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map(add)], 'aoe', {}, 2)
    const hits = onHolder(b)
    b.run()
    expect(counts(b).get('enemy2')).toBeUndefined()
    expect(hits.slice(0, 3)).toEqual([[100, 1000], [100, 1000], [200, 1000]])
    expect(mechanics(b).laughterOf('enemy1')).toBeUndefined()
  })
})

describe('kill-count-vulnerability in the stage file', () => {
  it('parses; a fractional count is a file problem', () => {
    const problems: string[] = []
    const out = parseInteractions('h', 'enemies.h', [{ kind: 'kill-count-vulnerability', count: 6, per_layer: 0.2, max_layers: 5, turns: 2, repeats: true }], problems, [], [])
    expect(problems).toEqual([])
    expect(out).toEqual([LAUGHTER])
    const bad: string[] = []
    parseInteractions('h', 'enemies.h', [{ kind: 'kill-count-vulnerability', count: 6.5, per_layer: 0.2, max_layers: 5, turns: 2 }], bad, [], [])
    expect(bad).toHaveLength(1)
  })

  it('PF 2028 node 3: the Archlotus has Laughter\'s End [6, 0.2, 5, -, -, 2]; Wicked Grin\'s removal is a note', () => {
    const s = loadStage('pf-2028-4-node3')
    expect(s.enemies['paramount-bliss-inverted-illwish-archlotus-5024014']!.interactions).toEqual([expect.objectContaining({ ...LAUGHTER })])
    expect(s.unmodelled.some((u) => /RemoveModifier Monster_W5_RipperPart_00_Buff/.test(u))).toBe(true)
  })
})

describe.skipIf(!existsSync(resolve(ROOT, '.gamedata-stages/SOURCE.txt')))('kill-count.mjs on the datamine', () => {
  it('decodes the Archlotus from its PassiveSkill01 through the passive modifier and its insert; nothing for monsters without one', async () => {
    const data = await import(pathToFileURL(resolve(ROOT, 'tools/gamedata/stages/data.mjs')).href)
    const { decodeKillCount } = await import(pathToFileURL(resolve(ROOT, 'tools/gamedata/stages/kill-count.mjs')).href)
    const d = data.loadData()
    const decode = (id: number) => {
      const e = data.enemyStats(d, id, { eliteGroup: 57, hardLevelGroup: 1, level: 85 })
      return decodeKillCount({ e, skills: data.enemySkills(d, e.monster) }).map(({ source, ...x }: Record<string, unknown>) => x)
    }
    expect(decode(5024014)).toEqual([
      { kind: 'kill-count-vulnerability', count: 6, per_layer: 0.2, max_layers: 5, turns: 2, repeats: true },
      { kind: 'note', modelled: false, text: expect.stringMatching(/RemoveModifier Monster_W5_RipperPart_00_Buff/) },
    ])
    expect(decode(5022010)).toEqual([])
  }, 60_000)
})
