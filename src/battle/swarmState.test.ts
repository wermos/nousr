import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { stageBattleSetup } from '../run/run'
import type { Element } from '../scenario/types'
import type { SkillSummons, SwarmState } from '../stage/interactions'
import { loadStage, stagePicks } from '../stage/stage'
import type { RunWarning } from '../run/warnings'
import { Battle } from './battle'
import type { MemberSetup } from './battle'
import type { EnemyMechanics } from './enemyMechanics'

// MoC 1037 Node 1 wave 2 (local fork 2026-12-14, framework job moc1037-gaps): the Harbinger of Death's Gene Duplication, from the
// generated stage file. Game data (Monster_W3_Sam_01_Ability.json; decode-n1.md section 2): Skill04 [0.5, 0.5, 2, 2] = SPD +50%, DMG
// taken +50% at its end, delay 200%, Nemesis Break Effect +200%; PassiveSkill03 [1, 5, 0.75, 0.25] = counter start / max, the Stings'
// delays 0.75 + k x 0.25; extra hits Skill01[1] 0.3, Skill02[2] 0.3 (+ adjacent), Skill03[1] 0.4, Skill05[1] 0.5 per Sting;
// Skill06 [20, 2] = Stings +20 SPD for 2 turns; PassiveSkill01 [0.01, 0.1, 0.15] = Whirling Carapace.

const HAVE = existsSync(resolve(import.meta.dirname, '../../data/stages/moc-1037-12-node1.json'))
const HARBINGER = 'harbinger-of-death-swarm-nightmare-3024030'
const STING = 'juvenile-sting-8022012'

const hit = (b: Battle, unit: string) => () => { b.attack({ attacker: unit, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 0 }] }) }
const striker = (key: string): Kit => ({
  characterId: `striker-${key}`,
  path: 'Hunt',
  element: 'Ice' as Element,
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', hit(battle, self.key)) },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

/** 1,000 per hit. */
const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 0 }] }) }

const member = (key: string): MemberSetup => ({
  key, kit: striker(key), eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 1_000_000, def: 1000, baseSpd: 90 },
  kernel: { unit: { characterId: `striker-${key}`, lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
})

function battle(picks?: Record<string, string>): Battle {
  const field = stageBattleSetup({ stage: loadStage('moc-1037-12-node1'), targeting: 'highest-hp', bigHelp: false }).waves[1]!
  return new Battle({
    ...(picks !== undefined && { picks }),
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
const stings = (b: Battle) => [...b.enemies.ids, ...b.enemies.offLineStanding()].filter((id) => b.enemies.specOf(id).name === STING)

describe.skipIf(!HAVE)('MoC 1037 Node 1: the generated Harbinger data', () => {
  it('reads 4 Stings at 0.75 / 1.0 / 1.25 / 1.5 and Gene Duplication\'s numbers, with no unmodelled passive left', () => {
    const s = loadStage('moc-1037-12-node1')
    const h = s.enemies[HARBINGER]!
    const summons = h.interactions!.find((x): x is SkillSummons => x.kind === 'skill-summons')!
    expect(summons.summons.map((x) => [x.key, x.delay])).toEqual([0.75, 1, 1.25, 1.5].map((d) => [STING, d]))
    expect(h.interactions!.find((x): x is SwarmState => x.kind === 'swarm-state')).toMatchObject({
      skill: 'skill04', summon: STING, spdPct: 0.5, nemesis: { breakEffect: 2 }, counter: { start: 1, max: 5, attack: 'skill05' },
      summonSpd: { attack: 'skill06', flat: 20, turns: 2 }, end: { dmgTaken: 0.5, delay: 2 }, carapace: { perAttack: 0.01, cap: 0.15, healOn: 'skill05', healCap: 0.1 },
    })
    expect(s.unmodelled.some((u) => u.includes(HARBINGER) && /passive|summons on skill04 not run|never appear/.test(u))).toBe(false)
  })
})

describe.skipIf(!HAVE)('MoC 1037 Node 1: Gene Duplication in a battle', () => {
  it('Skill04: 4 Stings off the line, SPD +50%, the first character picked for Nemesis (Break Effect +200%, acts at once)', () => {
    const b = battle()
    const h = b.enemies.ids[0]!
    const spd = b.timeline.spd(h)
    b.enemies.useAttack(h, 'skill04')
    const m = mechanics(b)
    expect(stings(b)).toHaveLength(4)
    expect(b.enemies.ids).toEqual([h])
    expect(b.timeline.spd(h)).toBeCloseTo(spd * 1.5, 6)
    expect(m.swarms.nemesisOf(h)).toBe('a')
    expect(b.timeline.av('a')).toBeCloseTo(0, 9)
    expect(m.attackerInjectedBuffs('a')).toContainEqual(expect.objectContaining({ stat: 'BREAK_EFFECT', value: 2 }))
    expect(m.attackerInjectedBuffs('b').some((x) => x.stat === 'BREAK_EFFECT')).toBe(false)
  })

  it('the Stings are on the line only in the Nemesis holder\'s actions; they target it; the Harbinger\'s single-target attacks avoid it', () => {
    const b = battle()
    const h = b.enemies.ids[0]!
    b.enemies.useAttack(h, 'skill04')
    let seen = 0
    b.performAction('a', 'basic', 'basic', () => { seen = b.enemies.ids.length })
    expect(seen).toBe(5)
    b.performAction('b', 'basic', 'basic', () => { seen = b.enemies.ids.length })
    expect(seen).toBe(1)
    const forced: (string | undefined)[] = []
    b.timeline.bus.on('enemyAttackPlanned', ({ forced: f }) => forced.push(f))
    b.enemies.useAttack(stings(b)[0]!, 'skill01')
    expect(forced).toEqual(['a'])
    const hp = b.party.get('a').hp
    b.enemies.useAttack(h, 'skill03')
    expect(b.party.get('a').hp).toBe(hp)
    expect(b.party.get('b').hp).toBeLessThan(1_000_000)
  })

  it('player play (H37-6): in the holder\'s actions the primary target is the Sting with the least HP; after it, the Harbinger again', () => {
    const b = battle()
    const h = b.enemies.ids[0]!
    b.enemies.useAttack(h, 'skill04')
    const [s1, s2] = stings(b) as [string, string]
    b.enemies.takeDamage(s2, 1000, 0, { unit: 'a', memosprite: false })
    let aimed = ''
    b.performAction('a', 'basic', 'basic', () => { aimed = b.enemies.primary })
    expect(aimed).toBe(s2)
    expect(s1).not.toBe(s2)
    b.performAction('b', 'basic', 'basic', () => { aimed = b.enemies.primary })
    expect(aimed).toBe(h)
    // A policy rule's own override in the holder's action is kept.
    b.enemies.setPrimaryOverride(h)
    b.performAction('a', 'basic', 'basic', () => { aimed = b.enemies.primary })
    expect(aimed).toBe(h)
  })

  it('Mortal Instinct: from 1, each Sting attack +1; at 5 the Harbinger acts at once with Primordial Tide, then Skill01', () => {
    const b = battle()
    const h = b.enemies.ids[0]!
    const m = mechanics(b)
    b.enemies.useAttack(h, 'skill04')
    expect(m.swarms.countOf(h)).toBe(1)
    const [s1, s2] = stings(b) as [string, string]
    for (const s of [s1, s2, s1]) b.enemies.useAttack(s, 'skill01')
    expect(m.swarms.countOf(h)).toBe(4)
    b.enemies.useAttack(s2, 'skill01')
    expect(m.swarms.log.at(-1)).toMatchObject({ enemy: h, event: 'counter' })
    expect(b.timeline.av(h)).toBeCloseTo(0, 9)
    expect(b.enemies.nextAttack(h, false).id).toBe('skill05')
    b.enemies.useAttack(h, 'skill05')
    expect(m.swarms.countOf(h)).toBe(0)
  })

  it('extra hits per Sting standing: Skill03 3.0 + 4 x 0.4 with 4 Stings', () => {
    const b = battle()
    const h = b.enemies.ids[0]!
    const main: number[] = []
    b.timeline.bus.on('enemyAttackPlanned', ({ enemy, allies }) => { if (enemy === h) main.push(allies.find((x) => x.unit === 'b')!.main) })
    b.enemies.useAttack(h, 'skill03')
    b.enemies.useAttack(h, 'skill04')
    b.enemies.useAttack(h, 'skill03')
    expect(main).toHaveLength(2)
    expect(main[1]! / main[0]!).toBeCloseTo((3 + 4 * 0.4) / 3, 9)
  })

  it('every Sting defeated: the state ends: Weakness Broken, DMG taken +50% until the break ends, delayed 200%, SPD back, opening again', () => {
    const b = battle()
    const h = b.enemies.ids[0]!
    const m = mechanics(b)
    const spd = b.timeline.spd(h)
    b.enemies.useAttack(h, 'skill04')
    const all = stings(b)
    for (const s of all.slice(0, -1)) {
      b.enemies.takeDamage(s, b.enemies.hp(s) + 1, 0, { unit: 'a', memosprite: false })
      b.enemies.settle()
    }
    const gauge = b.timeline.gauge(h)
    b.enemies.takeDamage(all.at(-1)!, b.enemies.hp(all.at(-1)!) + 1, 0, { unit: 'a', memosprite: false })
    b.enemies.settle()
    expect(m.swarms.isActive(h)).toBe(false)
    // Delayed 200% of a gauge (on top of the Weakness Break's own 25%).
    expect(b.timeline.gauge(h) - gauge).toBeGreaterThanOrEqual(2 * 10_000 - 1)
    expect(b.enemies.isBroken(h)).toBe(true)
    expect(b.timeline.spd(h)).toBeCloseTo(spd, 6)
    expect(m.injectedBuffs(h)).toContainEqual(expect.objectContaining({ stat: 'VULNERABILITY', value: 0.5 }))
    expect(m.swarms.nemesisOf(h)).toBeUndefined()
    expect(b.enemies.nextAttack(h, false).id).toBe('skill01pre')
    b.enemies.resetToughness(h)
    expect(m.injectedBuffs(h).some((x) => x.label === 'Swarm state ended (DMG taken)')).toBe(false)
  })

  it('Whirling Carapace: each ally attack leaves up to 1% Max HP recoverable; Primordial Tide heals it', () => {
    const b = battle()
    const h = b.enemies.ids[0]!
    const m = mechanics(b)
    b.performAction('b', 'basic', 'basic', hit(b, 'b'))
    b.enemies.settle()
    const c = m.swarms.carapaceOf(h)
    expect(c).toBeGreaterThan(0)
    const hp = b.enemies.hp(h)
    b.enemies.useAttack(h, 'skill05')
    expect(b.enemies.hp(h) - hp).toBeCloseTo(c, 6)
    expect(m.swarms.carapaceOf(h)).toBe(0)
  })

  it('Primordial Tide heals at most 10% of its Max HP; the rest stays recoverable', () => {
    const b = battle()
    const h = b.enemies.ids[0]!
    const m = mechanics(b)
    b.performAction('b', 'basic', 'basic', hit(b, 'b'))
    b.enemies.settle()
    const max = b.enemies.maxHp(h)
    const run = (m.swarms as unknown as { runs: Map<string, { carapace: number }> }).runs.get(h)!
    b.enemies.takeDamage(h, 0.3 * max, 0, { unit: 'a', memosprite: false })
    run.carapace = 0.15 * max
    const hp = b.enemies.hp(h)
    b.enemies.useAttack(h, 'skill05')
    expect(b.enemies.hp(h) - hp).toBeCloseTo(0.1 * max, 3)
    expect(m.swarms.carapaceOf(h)).toBeCloseTo(0.05 * max, 3)
  })
})

// The Nemesis pick as the player's choice (local fork 2026-12-15, framework job nemesis-pick). Game data: BattleEvent 20029 Skill03
// `TargetType LightSelect` (the player picks one character, servants merged to their owner); BattleEvent20029_Phase01 puts
// Skill04Target (Break Effect + Skill04[3] = +200%) and SetActionDelay 0 on the PICK. A new Gene Duplication asks again (decode-n1.md 2b,
// 2f). The scenario's pick (`teams[].picks.nemesis`, a member key) replaces today's rule (the first standing character) when standing.
const warningsOf = (b: Battle) => [...(b as unknown as { kitWarnings: Map<string, RunWarning> }).kitWarnings.values()]
const killStings = (b: Battle) => {
  for (const s of stings(b)) {
    b.enemies.takeDamage(s, b.enemies.hp(s) + 1, 0, { unit: 'a', memosprite: false })
    b.enemies.settle()
  }
}

describe.skipIf(!HAVE)('MoC 1037 Node 1: the Nemesis pick (teams[].picks.nemesis)', () => {
  it('the stage declares one player pick, "nemesis"; a stage without a swarm state declares none', () => {
    expect(loadStage('moc-1037-12-node1').enemies[HARBINGER]!.interactions!.find((x): x is SwarmState => x.kind === 'swarm-state')!.pick).toBe('nemesis')
    expect(stagePicks(loadStage('moc-1037-12-node1'))).toEqual(['nemesis'])
    expect(stagePicks(loadStage('moc-1037-12-node2'))).toEqual([])
  })

  it('picked "c": c holds Nemesis (Break Effect +200%, acts at once), the Stings are on the line only in c\'s actions and target c; a, b get nothing', () => {
    const b = battle({ nemesis: 'c' })
    const h = b.enemies.ids[0]!
    const m = mechanics(b)
    b.enemies.useAttack(h, 'skill04')
    expect(m.swarms.nemesisOf(h)).toBe('c')
    expect(b.timeline.av('c')).toBeCloseTo(0, 9)
    expect(b.timeline.av('a')).toBeGreaterThan(0)
    expect(m.attackerInjectedBuffs('c')).toContainEqual(expect.objectContaining({ stat: 'BREAK_EFFECT', value: 2 }))
    expect(m.attackerInjectedBuffs('a').some((x) => x.stat === 'BREAK_EFFECT')).toBe(false)
    let seen = 0
    b.performAction('a', 'basic', 'basic', () => { seen = b.enemies.ids.length })
    expect(seen).toBe(1)
    b.performAction('c', 'basic', 'basic', () => { seen = b.enemies.ids.length })
    expect(seen).toBe(5)
    const forced: (string | undefined)[] = []
    b.timeline.bus.on('enemyAttackPlanned', ({ forced: f }) => forced.push(f))
    b.enemies.useAttack(stings(b)[0]!, 'skill01')
    expect(forced).toEqual(['c'])
    expect(warningsOf(b)).toEqual([])
  })

  it('the pick applies at every Gene Duplication start: the second start picks "c" again', () => {
    const b = battle({ nemesis: 'c' })
    const h = b.enemies.ids[0]!
    const m = mechanics(b)
    b.enemies.useAttack(h, 'skill04')
    killStings(b)
    expect(m.swarms.isActive(h)).toBe(false)
    expect(m.swarms.nemesisOf(h)).toBeUndefined()
    b.enemies.useAttack(h, 'skill04')
    expect(m.swarms.nemesisOf(h)).toBe('c')
    expect(m.swarms.log.filter((x) => x.event === 'start').map((x) => x.value)).toEqual(['c', 'c'])
  })

  it('the picked character downed at a start: the first standing character takes it, and the run says so (count 2 after two starts)', () => {
    const b = battle({ nemesis: 'b' })
    const h = b.enemies.ids[0]!
    const m = mechanics(b)
    b.party.knockDown('b')
    b.enemies.useAttack(h, 'skill04')
    expect(m.swarms.nemesisOf(h)).toBe('a')
    expect(b.timeline.av('a')).toBeCloseTo(0, 9)
    let w = warningsOf(b)
    expect(w).toHaveLength(1)
    expect(w[0]).toMatchObject({ severity: 'warning', code: 'player-pick-fallback' })
    expect(w[0]!.message).toContain('"b" could not be picked (downed, or not targetable')
    expect(w[0]!.message).toContain('"a" took it')
    expect(w[0]!.message).toContain('1 time in this battle')
    killStings(b)
    b.enemies.useAttack(h, 'skill04')
    w = warningsOf(b)
    expect(w).toHaveLength(1)
    expect(w[0]!.message).toContain('2 times in this battle')
  })

  it('the picked character off the field (not targetable, as Phainon\'s teammates in his Transcendence): the first standing character takes it', () => {
    const b = battle({ nemesis: 'c' })
    const h = b.enemies.ids[0]!
    b.party.setTargetable('b', false)
    b.party.setTargetable('c', false)
    b.enemies.useAttack(h, 'skill04')
    expect(mechanics(b).swarms.nemesisOf(h)).toBe('a')
    expect(warningsOf(b).map((w) => w.code)).toEqual(['player-pick-fallback'])
    // Back on the field at the next start: picked.
    b.party.setTargetable('c', true)
    killStings(b)
    b.enemies.useAttack(h, 'skill04')
    expect(mechanics(b).swarms.nemesisOf(h)).toBe('c')
  })

  it('the first slot downed and no pick given: today\'s rule, the first STANDING character ("b"), with no warning', () => {
    const b = battle()
    const h = b.enemies.ids[0]!
    b.party.knockDown('a')
    b.enemies.useAttack(h, 'skill04')
    expect(mechanics(b).swarms.nemesisOf(h)).toBe('b')
    expect(warningsOf(b)).toEqual([])
  })

  it('a pick naming no member of the team stops the battle before it starts', () => {
    expect(() => battle({ nemesis: 'zed' })).toThrow(/player pick "nemesis" names "zed", which is not a member/)
  })
})

// The Juvenile Sting (Monster_SW_Minion01_00_Ability.json; decode-n1.md 2h / D): Wingflap's Wind Shear Skill01 [_, 1, 0.5, 3, 5] = +1
// layer a hit, 0.5 x ATK a layer at the holder's turn start, 3 turns, at most 5 layers; Entomon Eulogy PassiveSkill01 [0.15, _, 0.1, 3,
// 10, 30] = Wind 15% of its Max HP and 30 Toughness to the other enemies, then DMG taken +10% a layer (max 10, 3 turns), certain.
describe.skipIf(!HAVE)('MoC 1037 Node 1: the Juvenile Sting', () => {
  it('Wingflap stacks Wind Shear: one layer a hit up to 5, 0.5 x ATK a layer at the turn start, gone after 3 of the holder\'s turns', () => {
    const b = battle()
    const h = b.enemies.ids[0]!
    b.enemies.useAttack(h, 'skill04')
    const s = stings(b)[0]!
    for (let i = 0; i < 6; i++) b.enemies.useAttack(s, 'skill01')
    expect(b.enemies.dotLayers('a', 'wind-shear')).toEqual({ layers: 5, turnsLeft: 3 })
    const tick = () => (b.enemies as unknown as { tickDots: (u: string) => void }).tickDots('a')
    const hp = b.party.get('a').hp
    tick()
    const { atk, level } = (b.enemies as unknown as { profileOf: (id: string) => { atk: number, level: number } }).profileOf(s)
    const def = b.party.effectiveDef('a')
    const expected = 5 * atk * 0.5 * (1 - def / (def + 200 + 10 * level)) * b.party.damageTakenMultiplier('a')
    expect(hp - b.party.get('a').hp).toBeCloseTo(expected, 6)
    tick()
    tick()
    expect(b.enemies.dotLayers('a', 'wind-shear')).toBeUndefined()
    expect(b.enemies.dotChance('a', 'wind-shear')).toBe(0)
  })

  it('Entomon Eulogy: each Sting defeated adds a DMG taken +10% layer on the other enemies, at most 10', () => {
    const b = battle()
    const h = b.enemies.ids[0]!
    const m = mechanics(b)
    b.enemies.useAttack(h, 'skill04')
    const taken = () => m.injectedBuffs(h).filter((x) => x.label === 'Death blast DMG taken').reduce((t, x) => t + x.value, 0)
    expect(taken()).toBe(0)
    const [s1, s2] = stings(b) as [string, string]
    for (const s of [s1, s2]) {
      b.enemies.takeDamage(s, b.enemies.hp(s) + 1, 0, { unit: 'a', memosprite: false })
      b.enemies.settle()
    }
    expect(taken()).toBeCloseTo(0.2, 9)
  })
})
