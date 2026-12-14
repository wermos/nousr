import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { stageBattleSetup } from '../run/run'
import type { Element } from '../scenario/types'
import type { AhaReaction } from '../stage/interactions'
import { loadStage } from '../stage/stage'
import { Battle } from './battle'
import type { MemberSetup } from './battle'
import type { EnemyMechanics } from './enemyMechanics'

// MoC 1037 Node 1 wave 1 (local fork 2026-12-14, framework job moc1037-gaps): the Rocking Rebel's reactions to an Aha Instant, from the
// generated stage file. Game data (Monster_W4_Claymore_02_Ability.json; decode-n1.md section 3): Skill03 [6, 10, 0.4, 2] = Punchline +10,
// DMG taken +40% for 2 turns at a cancel; Skill05 [0.5, 0.5, 2, 1, 1, 0.1, 120, 10] = the others SPD +50% for 1 turn, or in Frenzied
// Rendition 10% of its Max HP as Imaginary DMG to the others (120 Toughness through a Weakness) and Punchline +10.

const HAVE = existsSync(resolve(import.meta.dirname, '../../data/stages/moc-1037-12-node1.json'))
const REBEL = 'rocking-rebel-5013010'

const idle = (key: string): Kit => ({
  characterId: `idle-${key}`,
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

const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 0, scaling: 1 }], BREAK: [{ damage: 0 }] }) }

const member = (key: string): MemberSetup => {
  const kit = idle(key)
  return {
    key, kit, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 1_000_000, def: 1000, baseSpd: 90 },
    kernel: { unit: { characterId: kit.characterId, lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
  }
}

function battle(): Battle {
  const field = stageBattleSetup({ stage: loadStage('moc-1037-12-node1'), targeting: 'highest-hp', bigHelp: false }).waves[0]!
  return new Battle({
    members: ['a', 'b'].map(member),
    policy: ['a', 'b'].map((unit) => ({ unit, use: 'basic' as const, when: [] })),
    profile: field[0]!.profile,
    enemyCount: field.length,
    weaknesses: ['Ice'],
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'moc-1037-12-node1', waves: [field], targeting: 'highest-hp' },
  })
}

const mechanics = (b: Battle) => (b as unknown as { enemyMechanics: EnemyMechanics }).enemyMechanics
const instant = (b: Battle) => b.timeline.bus.emit('ahaInstantStarted', { serial: 1, kind: 'natural', fixedPunchline: undefined, source: undefined, participants: [], punchline: 0, at: b.timeline.now })
const taken = (b: Battle) => (b.enemies as unknown as { turnsTaken: Map<string, number> }).turnsTaken

describe.skipIf(!HAVE)('MoC 1037 Node 1: the generated Rocking Rebel data', () => {
  it('reads its Aha Instant reactions; only Revelry left unmodelled', () => {
    const s = loadStage('moc-1037-12-node1')
    expect(s.enemies[REBEL]!.interactions!.find((x): x is AhaReaction => x.kind === 'aha-reaction')).toMatchObject({
      charge: { attack: 'skill03', release: 'skill04', punchline: 10, dmgTaken: 0.4, turns: 2, then: [], resumeAt: 3, restartOneMore: true },
      hype: { attack: 'skill05', spdPct: 0.5, spdTurns: 1, frenzied: { hpRatio: 0.1, element: 'Imaginary', toughness: 120, punchline: 10 } },
    })
    expect(s.unmodelled.filter((u) => u.includes(REBEL) && !u.includes('("sweep")')).map((u) => /Revelry/.test(u))).toEqual([true])
  })
})

describe.skipIf(!HAVE)('MoC 1037 Node 1: the Rocking Rebel and an Aha Instant', () => {
  it('an Aha Instant while it charges: Punchline +10, DMG taken +40%, Time to Rock! skipped (Sweep the Right next)', () => {
    const b = battle()
    const r = b.enemies.ids.find((id) => b.enemies.specOf(id).name === REBEL)!
    taken(b).set(r, 2)
    b.enemies.useAttack(r, 'skill03')
    expect(mechanics(b).ahaReactions.isCharging(r)).toBe(true)
    expect(b.enemies.nextAttack(r, false).id).toBe('skill04')
    const before = b.elation.punchline
    instant(b)
    expect(mechanics(b).ahaReactions.isCharging(r)).toBe(false)
    expect(b.elation.punchline - before).toBe(10)
    expect(mechanics(b).injectedBuffs(r)).toContainEqual(expect.objectContaining({ stat: 'VULNERABILITY', value: 0.4 }))
    expect(b.enemies.nextAttack(r, false).id).toBe('skill02')
  })

  it('a Weakness Break while it charges cancels it with no bonus', () => {
    const b = battle()
    const r = b.enemies.ids.find((id) => b.enemies.specOf(id).name === REBEL)!
    taken(b).set(r, 2)
    b.enemies.useAttack(r, 'skill03')
    const before = b.elation.punchline
    b.enemies.breakNow(r)
    b.timeline.bus.emit('weaknessBroken', { enemy: r, attacker: 'a', element: 'Ice', at: b.timeline.now, cycle: 1 })
    expect(mechanics(b).ahaReactions.isCharging(r)).toBe(false)
    expect(b.elation.punchline).toBe(before)
    expect(mechanics(b).injectedBuffs(r).some((x) => x.label?.startsWith('Performance') === true)).toBe(false)
    expect(b.enemies.nextAttack(r, false).id).toBe('skill02')
  })

  it('Get Hyped!: the others SPD +50%; after an Aha Instant (Frenzied Rendition) 10% of its Max HP to the others and Punchline +10 instead', () => {
    const b = battle()
    const r = b.enemies.ids.find((id) => b.enemies.specOf(id).name === REBEL)!
    const g = b.enemies.ids.find((id) => id !== r)!
    const spd = b.timeline.spd(g)
    b.enemies.useAttack(r, 'skill05')
    expect(b.timeline.spd(g)).toBeCloseTo(spd * 1.5, 6)
    instant(b)
    expect(mechanics(b).ahaReactions.isFrenzied(r)).toBe(true)
    const hp = b.enemies.hp(g)
    const before = b.elation.punchline
    b.enemies.useAttack(r, 'skill05')
    b.enemies.settle()
    expect(hp - b.enemies.hp(g)).toBeGreaterThan(0)
    expect(hp - b.enemies.hp(g)).toBeLessThanOrEqual(0.1 * b.enemies.maxHp(r) + 1e-6)
    // Mitigated like any enemy-on-enemy hit (`plainHit`: DEF, RES, the unbroken reduction): 0.36 of the 10% here.
    expect((hp - b.enemies.hp(g)) / (0.1 * b.enemies.maxHp(r))).toBeCloseTo(0.36, 2)
    expect(b.elation.punchline - before).toBe(10)
    expect(mechanics(b).ahaReactions.isFrenzied(r)).toBe(false)
  })
})
