import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { stageBattleSetup } from '../run/run'
import type { Element } from '../scenario/types'
import { loadStage } from '../stage/stage'
import { Battle } from './battle'
import type { MemberSetup } from './battle'
import type { EnemyMechanics } from './enemyMechanics'

// MoC 1037 Node 1 wave 1 (local fork 2026-12-14, framework job moc1037-gaps): the Dark Sun Gryphon's Archers of the Dark Sun and
// Corrosion, from the generated stage file. Game data (Monster_W4_Griffin_01_Ability.json, Monster_W4_Shooter_01_Ability.json,
// Monster_AML_Minion02_01_Ability.json; decode-n1.md sections 1a-1e): Icon of Evernight summons 2 Archers (HP x Skill02[0] 0.7, ATK x
// Skill02[1] 0.8) that take no turns and attack (Skill01, 2.5 x ATK AoE) after each Gryphon attack, or recover if broken; Skill01 [3,
// 0.5, 0.2, 0, 0.5] gives Corrosion (50% of HP lost recoverable, 20% healed per enemy hit per attack, +50% DMG next attack when healed
// in full); Carol of Heat Death [4.5, 1] adds 1 x the Corrosion as DMG and removes it.

const HAVE = existsSync(resolve(import.meta.dirname, '../../data/stages/moc-1037-12-node1.json'))
const GRYPHON = 'dark-sun-gryphon-4033030'
const ARCHER = 'archer-of-the-dark-sun-403205002'

/** A character whose Basic is one single-target hit (the fake kernel prices 0) on the first enemy; the policy never acts. */
const striker = (key: string): Kit => ({
  characterId: `striker-${key}`,
  path: 'Hunt',
  element: 'Ice' as Element,
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => { battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 0 }] }) }) },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 0, scaling: 1 }], BLAST: [{ damage: 0, scaling: 1 }], BREAK: [{ damage: 0 }] }) }

const member = (key: string): MemberSetup => ({
  key, kit: striker(key), eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 100_000, def: 1000, baseSpd: 90 },
  kernel: { unit: { characterId: `striker-${key}`, lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
})

function battle(): Battle {
  const field = stageBattleSetup({ stage: loadStage('moc-1037-12-node1'), targeting: 'highest-hp', bigHelp: false }).waves[0]!
  return new Battle({
    members: ['a', 'b', 'c'].map(member),
    policy: ['a', 'b', 'c'].map((unit) => ({ unit, use: 'basic' as const, when: [] })),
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
const byName = (b: Battle, name: string) => b.enemies.ids.filter((id) => b.enemies.specOf(id).name === name)

describe.skipIf(!HAVE)('MoC 1037 Node 1: the generated Gryphon / Archer data', () => {
  it('reads 2 Archers per Icon of Evernight at x0.7 HP / x0.8 ATK with no turns, their insert and Corrosion', () => {
    const s = loadStage('moc-1037-12-node1')
    const a = s.enemies[ARCHER]!
    expect(a.profile.hp).toBe(520_594)
    expect(a.profile.atk).toBe(500.41)
    expect(a.phases?.[0]?.acts).toBe(false)
    const g = s.enemies[GRYPHON]!
    expect(g.summonCount).toBe(2)
    expect(g.interactions).toContainEqual(expect.objectContaining({ kind: 'owner-attack-insert', summon: ARCHER, after: ['skill01', 'skill04'], attack: 'skill01', recover: true }))
    expect(g.interactions).toContainEqual(expect.objectContaining({ kind: 'ally-corrosion', apply: ['skill01'], transfer: 0.5, heal: 0.2, dmgBonus: 0.5, detonate: { attack: 'skill04', ratio: 1 } }))
    expect(a.interactions).toContainEqual(expect.objectContaining({ kind: 'ally-corrosion', apply: ['skill01'], transfer: 0.5, heal: 0.2, dmgBonus: 0.5 }))
    expect(s.unmodelled.some((u) => /summons-attack-after-owner|corrosion-hp-conversion|Fated End/.test(u))).toBe(false)
  })
})

describe.skipIf(!HAVE)('MoC 1037 Node 1: the Archers of the Dark Sun', () => {
  it('Icon of Evernight brings 2 Archers that never take turns; each Gryphon attack makes each attack once (not its summon)', () => {
    const b = battle()
    const g = byName(b, GRYPHON)[0]!
    b.enemies.useAttack(g, 'skill02')
    const archers = byName(b, ARCHER)
    expect(archers).toHaveLength(2)
    for (const id of archers) expect(b.timeline.isSuspended(id)).toBe(true)
    const acted: string[] = []
    b.timeline.bus.on('enemyAction', ({ enemy, attack }) => { if (archers.includes(enemy)) acted.push(`${enemy}:${attack}`) })
    b.enemies.useAttack(g, 'skill01')
    expect(acted).toEqual(archers.map((id) => `${id}:skill01`))
    b.enemies.useAttack(g, 'skill03')
    expect(acted).toHaveLength(2)
    b.enemies.useAttack(g, 'skill04')
    expect(acted).toHaveLength(4)
  })

  it('a broken Archer does not attack: the next Gryphon attack ends its break instead', () => {
    const b = battle()
    const g = byName(b, GRYPHON)[0]!
    b.enemies.useAttack(g, 'skill02')
    const [x, y] = byName(b, ARCHER) as [string, string]
    b.enemies.breakNow(x)
    expect(b.enemies.isBroken(x)).toBe(true)
    b.enemies.useAttack(g, 'skill01')
    expect(b.enemies.isBroken(x)).toBe(false)
    expect(mechanics(b).ownerInserts.log.map((l) => [l.summon, l.event])).toEqual([[x, 'recovered'], [y, 'attacked']])
  })

  it('a Frozen Archer does not attack: the next Gryphon attack dispels its Freeze instead (Skill01_Abort: DispelStatus STAT_CTRL)', () => {
    const b = battle()
    const g = byName(b, GRYPHON)[0]!
    b.enemies.useAttack(g, 'skill02')
    const [x, y] = byName(b, ARCHER) as [string, string]
    b.enemies.freeze(x)
    b.enemies.useAttack(g, 'skill01')
    expect(b.enemies.isFrozen(x)).toBe(false)
    expect(mechanics(b).ownerInserts.log.map((l) => [l.summon, l.event])).toEqual([[x, 'recovered'], [y, 'attacked']])
  })
})

describe.skipIf(!HAVE)('MoC 1037 Node 1: Corrosion', () => {
  it('Skill01 gives every ally Corrosion before its hit: 50% of the HP each enemy hit takes stays recoverable', () => {
    const b = battle()
    const g = byName(b, GRYPHON)[0]!
    const c = mechanics(b).corrosion
    const lost = 100_000 - (() => { b.enemies.useAttack(g, 'skill01'); return b.party.get('a').hp })()
    expect(lost).toBeGreaterThan(0)
    expect(c.amountOf('a')).toBeCloseTo(0.5 * lost, 6)
    // A later hit from another enemy converts too.
    const rebel = b.enemies.ids.find((id) => id !== g)!
    const before = b.party.get('a').hp
    b.enemies.useAttack(rebel, 'skill04')
    expect(c.amountOf('a')).toBeCloseTo(0.5 * lost + 0.5 * (before - b.party.get('a').hp), 6)
  })

  it('an attack heals 20% of it per enemy hit; healed in full, the next attack has +50% DMG (then gone)', () => {
    const b = battle()
    const g = byName(b, GRYPHON)[0]!
    const m = mechanics(b)
    b.enemies.useAttack(g, 'skill01')
    const amount = m.corrosion.amountOf('a')
    const hp = b.party.get('a').hp
    b.performAction('a', 'basic', 'basic', () => { b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 0 }] }) })
    expect(b.party.get('a').hp - hp).toBeCloseTo(0.2 * amount, 6)
    expect(m.corrosion.amountOf('a')).toBeCloseTo(0.8 * amount, 6)
    b.party.heal('a', 1e9, 'a')
    expect(m.corrosion.holds('a')).toBe(false)
    expect(m.attackerInjectedBuffs('a')).toContainEqual(expect.objectContaining({ stat: 'DMG_PERCENT', value: 0.5 }))
    b.performAction('a', 'basic', 'basic', () => { b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 0 }] }) })
    expect(m.attackerInjectedBuffs('a').some((x) => x.label?.startsWith('Corrosion') === true)).toBe(false)
  })

  it('the heal counts each distinct enemy hit: a Blast on both enemies heals 2 x 20%', () => {
    const b = battle()
    const g = byName(b, GRYPHON)[0]!
    const m = mechanics(b)
    b.enemies.useAttack(g, 'skill01')
    const amount = m.corrosion.amountOf('a')
    const [left, right] = b.enemies.ids as [string, string]
    b.performAction('a', 'basic', 'basic', () => { b.attack({ attacker: 'a', ability: 'BLAST', parts: [{ shape: 'blast', scaling: 1, adjacent: 1, target: left, hit: 0, toughness: 0 }] }) })
    expect(right).toBeDefined()
    expect(m.corrosion.amountOf('a')).toBeCloseTo(0.6 * amount, 6)
  })

  it('DoT damage is not an attack hit (no heal: IN-GAME CHECK C37-2); a memosprite\'s attack heals its owner\'s Corrosion (C37-3)', () => {
    const b = battle()
    const g = byName(b, GRYPHON)[0]!
    const m = mechanics(b)
    b.enemies.useAttack(g, 'skill01')
    const amount = m.corrosion.amountOf('a')
    const bus = b.timeline.bus
    const ev = { at: b.timeline.now, cycle: 1 }
    bus.emit('damageDealt', { attacker: 'a', enemy: g, ability: 'DOT', scaling: 1, damage: 1, chance: 1, ...ev })
    bus.emit('actionUsed', { actor: 'a', action: 'basic', kind: 'basic', serial: 900, ...ev } as never)
    expect(m.corrosion.amountOf('a')).toBeCloseTo(amount, 6)
    // A memosprite 'm' of 'a': its hit and its action end are credited to 'a'.
    const ownerOf = b.ownerOf.bind(b)
    ;(b as unknown as { ownerOf: (u: string) => string | undefined }).ownerOf = (u) => (u === 'm' ? 'a' : ownerOf(u))
    bus.emit('damageDealt', { attacker: 'm', enemy: g, ability: 'BASIC', scaling: 1, damage: 1, chance: 1, ...ev })
    bus.emit('actionUsed', { actor: 'm', owner: 'a', action: 'basic', kind: 'basic', serial: 901, ...ev } as never)
    expect(m.corrosion.amountOf('a')).toBeCloseTo(0.8 * amount, 6)
  })

  it('Carol of Heat Death deals 1 x each ally\'s Corrosion as extra DMG (DEF and DMG taken apply) and removes it', () => {
    const b = battle()
    const g = byName(b, GRYPHON)[0]!
    const c = mechanics(b).corrosion
    b.enemies.useAttack(g, 'skill01')
    const amount = c.amountOf('a')
    b.enemies.useAttack(g, 'skill04')
    expect(c.holds('a')).toBe(false)
    expect(c.log.find((l) => l.ally === 'a' && l.event === 'detonated')?.amount).toBeCloseTo(amount, 6)
  })
})
