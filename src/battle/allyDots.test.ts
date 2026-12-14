import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { stageBattleSetup } from '../run/run'
import type { Element } from '../scenario/types'
import type { AllyDots } from '../stage/interactions'
import { loadStage } from '../stage/stage'
import { Battle } from './battle'
import type { MemberSetup } from './battle'

// MoC 1037 Node 3 wave 1 (local fork 2026-12-14, framework job moc1037-gaps): the Present Inebriated in Revelry's Carousals, from the
// generated stage file. Game data (Monster_W3_Figure_01_Ability.json; decode-n3.md section 2a): Skill01 [1, 2, 1.2, 3, 3] = chance 1,
// 2 turns, 1.2 x ATK a layer, at most 3 layers of each; Skill01 one ally, one of the two (50 / 50); Skill02 every ally, one of the two;
// Skill04 every ally, both; Skill05 [1.25]: each Carousal deals 1.25 x one tick, then every ally DoT is dispelled. The Present's Effect
// Hit Rate: HardLevelGroup StatusProbability 0.36.

const HAVE = existsSync(resolve(import.meta.dirname, '../../data/stages/moc-1037-12-node3.json'))
const PRESENT = 'present-inebriated-in-revelry-3003050'
const W = 'carousal-of-wantonness'
const R = 'carousal-of-revelry'

const striker = (key: string): Kit => ({
  characterId: `striker-${key}`,
  path: 'Hunt',
  element: 'Ice' as Element,
  maxEnergy: 100,
  create: () => ({
    actions: {
      basic: { kind: 'basic', canUse: () => false, use: () => undefined },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 0 }] }) }

const member = (key: string): MemberSetup => ({
  key, kit: striker(key), eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 1_000_000, def: 1000, baseSpd: 90 },
  kernel: { unit: { characterId: `striker-${key}`, lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
})

function battle(): Battle {
  const field = stageBattleSetup({ stage: loadStage('moc-1037-12-node3'), targeting: 'highest-hp', bigHelp: false }).waves[0]!
  return new Battle({
    members: ['a', 'b'].map(member),
    policy: ['a', 'b'].map((unit) => ({ unit, use: 'basic' as const, when: [] })),
    profile: field[0]!.profile,
    enemyCount: field.length,
    weaknesses: ['Ice'],
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'moc-1037-12-node3', waves: [field], targeting: 'highest-hp' },
  })
}

const present = (b: Battle) => b.enemies.ids.find((id) => b.enemies.specOf(id).name === PRESENT)!
const layers = (b: Battle, ally: string, key: string) => b.enemies.dotLayers(ally, key)?.layers ?? 0
const tick = (b: Battle, p: string, ally: string) => {
  const atk = b.enemies.profileOf(p).atk
  return 1.2 * atk * b.enemies.defMultiplier(ally, p) * b.party.damageTakenMultiplier(ally)
}

describe.skipIf(!HAVE)('MoC 1037 Node 3: the generated Present data', () => {
  it('reads the Carousals, the detonation and the break turns; Skill05 has no hits; nothing of it left unmodelled', () => {
    const s = loadStage('moc-1037-12-node3')
    const p = s.enemies[PRESENT]!
    expect(p.interactions!.find((x): x is AllyDots => x.kind === 'ally-dots')).toMatchObject({
      dots: [{ key: W, multiplier: 1.2, layers: 1, maxLayers: 3, turns: 2 }, { key: R, multiplier: 1.2, layers: 1, maxLayers: 3, turns: 2 }],
      attacks: [{ attack: 'skill01', target: 'single', pick: 'one-of' }, { attack: 'skill02', target: 'all', pick: 'one-of' }, { attack: 'skill04', target: 'all', pick: 'each' }],
      chance: 1, effectHitRate: 0.36, detonate: { attack: 'skill05', ratio: 1.25, dispel: true },
    })
    expect(p.profile.attacks.find((a) => a.id === 'skill05')).toMatchObject({ target: 'none', multiplier: 0 })
    expect(s.unmodelled.filter((u) => u.includes(PRESENT))).toEqual([])
  })
})

describe.skipIf(!HAVE)('MoC 1037 Node 3: the Carousals in a battle', () => {
  it('Skill02: half a layer of each on every ally; Skill04: one more of each; layers stop at 3', () => {
    const b = battle()
    const p = present(b)
    b.enemies.useAttack(p, 'skill02')
    for (const ally of ['a', 'b']) for (const k of [W, R]) expect(layers(b, ally, k)).toBeCloseTo(0.5, 9)
    b.enemies.useAttack(p, 'skill04')
    expect(layers(b, 'a', W)).toBeCloseTo(1.5, 9)
    expect(b.enemies.dotLayers('a', R)?.turnsLeft).toBe(2)
    for (let i = 0; i < 3; i++) b.enemies.useAttack(p, 'skill04')
    expect(layers(b, 'b', R)).toBeCloseTo(3, 9)
  })

  it('Skill01: one ally by aggro, one of the two; Effect RES lowers the landing chance (1 x 1.36 x (1 - RES), at most 1)', () => {
    const b = battle()
    const p = present(b)
    b.enemies.setAllyEffectRes((ally) => (ally === 'b' ? 0.5 : 0))
    const shares = b.enemies.targetSharesOf(p)
    b.enemies.useAttack(p, 'skill01')
    expect(layers(b, 'a', W)).toBeCloseTo(shares.get('a')! * 0.5, 9)
    expect(layers(b, 'b', R)).toBeCloseTo(shares.get('b')! * 0.5 * 0.68, 9)
  })

  it('Skill05: each Carousal deals 1.25 x one tick at once (its layers), then every ally DoT is gone; no hit of its own', () => {
    const b = battle()
    const p = present(b)
    b.enemies.useAttack(p, 'skill02')
    b.enemies.useAttack(p, 'skill04')
    const hp = b.party.get('a').hp
    const expected = 1.25 * tick(b, p, 'a') * (layers(b, 'a', W) + layers(b, 'a', R))
    let hits = 0
    b.timeline.bus.on('allyHit', () => { hits++ })
    b.enemies.useAttack(p, 'skill05')
    expect(hp - b.party.get('a').hp).toBeCloseTo(expected, 6)
    expect(hits).toBe(0)
    for (const k of [W, R]) expect(b.enemies.dotChance('a', k)).toBe(0)
    expect(b.enemies.anyAllyDotChance()).toBe(0)
  })

  it('a Weakness Break: Skill02, Skill01, then its turns from the start (a pending Skill05 skipped)', () => {
    const b = battle()
    const p = present(b)
    // Its order walked to step 3 (Skill05 next).
    const taken = (b.enemies as unknown as { turnsTaken: Map<string, number> }).turnsTaken
    taken.set(p, 2)
    expect(b.enemies.nextAttack(p, false).id).toBe('skill05')
    b.enemies.breakNow(p)
    b.timeline.bus.emit('weaknessBroken', { enemy: p, attacker: 'a', element: 'Fire', at: b.timeline.now, cycle: 1 })
    const seen: string[] = []
    for (let i = 0; i < 4; i++) {
      seen.push(b.enemies.nextAttack(p, false).id)
      taken.set(p, taken.get(p)! + 1)
    }
    expect(seen).toEqual(['skill02', 'skill01', 'skill02', 'skill04'])
  })
})
