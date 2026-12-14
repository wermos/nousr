import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { stageBattleSetup } from '../run/run'
import type { Element } from '../scenario/types'
import type { AbsorbSummons, PairedSummons, TurnLink } from '../stage/interactions'
import { loadStage } from '../stage/stage'
import { Battle } from './battle'
import type { MemberSetup } from './battle'
import type { EnemySpec } from './enemies'
import type { EnemyMechanics } from './enemyMechanics'

// MoC 1037 Node 2 wave 2 (local fork 2026-12-14): The Giver, Master of Legions, Lance of Fury (4014020), the Savage God (4014012) and
// Conquer or Be Conquered (4012060), from the generated stage file. Game text and data (Monster_W4_Hearse_00 / Monster_W4_Nikadory_00 /
// Monster_W4_HearsePart_00): The Giver cannot be targeted and shares its HP with the Savage God; it acts after the Savage God's turns
// (every 2nd in phase 1, every one in phase 2); Skill01 summons one Conquer per character, each taking +100% DMG from its own character;
// an ally's kill of a Conquer costs The Giver 13.5% of its Max HP; Skill02's Strife-Granted Fear: DMG taken +10%; Skill04 absorbs the
// Conquers; Skill03 deals 0.30 / 0.45 / 0.60 / 0.75 / 1.20 x Max HP for 0-4 absorbed, DEF ignored, then Imprisons the Fear holders.

const HAVE = existsSync(resolve(import.meta.dirname, '../../data/stages/moc-1037-12-node2.json'))
const GIVER = 'the-giver-master-of-legions-lance-of-fury-4014020'
const SG = 'savage-god-mad-king-incarnation-of-strife-4014012'
const CONQUER = 'conquer-or-be-conquered-4012060'
const POOL = 15_502_607

/** A character whose Basic deals nothing (the fake kernel prices 0): the battle runs on the enemies' clock. */
const idle = (key: string): Kit => ({
  characterId: `idle-${key}`,
  path: 'Hunt',
  element: 'Ice' as Element,
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => undefined) },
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
    key, kit, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 100_000, def: 1000, baseSpd: 90 },
    kernel: { unit: { characterId: kit.characterId, lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
  }
}

function wave(n: number): EnemySpec[] {
  return stageBattleSetup({ stage: loadStage('moc-1037-12-node2'), targeting: 'highest-hp', bigHelp: false }).waves[n]!
}

function giverBattle(cycles = 1): { b: Battle, giver: string, sg: string } {
  const field = wave(1)
  const b = new Battle({
    members: ['a', 'b', 'c'].map(member),
    policy: ['a', 'b', 'c'].map((unit) => ({ unit, use: 'basic' as const, when: [] })),
    profile: field[0]!.profile,
    enemyCount: 1,
    weaknesses: ['Ice'],
    cycles,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'moc-1037-12-node2', waves: [field], targeting: 'highest-hp' },
  })
  const giver = b.enemies.untargetableStanding()[0]!
  const sg = b.enemies.ids[0]!
  return { b, giver, sg }
}

const mechanics = (b: Battle) => (b as unknown as { enemyMechanics: EnemyMechanics }).enemyMechanics
const conquers = (b: Battle) => b.enemies.ids.filter((id) => b.enemies.specOf(id).name === CONQUER)

describe.skipIf(!HAVE)('MoC 1037 Node 2: the generated Giver / Savage God / Conquer data', () => {
  it('reads the decoded interactions, the Giver\'s turns and the Savage God\'s hit counts', () => {
    const s = loadStage('moc-1037-12-node2')
    const g = s.enemies[GIVER]!
    expect((g.interactions ?? []).map((x) => x.kind)).toEqual(expect.arrayContaining(['untargetable', 'linked-summons', 'turn-link', 'paired-summons', 'summon-defeated', 'absorb-summons', 'clear-summons']))
    expect(g.interactions!.find((x) => x.kind === 'turn-link')).toMatchObject({ leader: SG, phases: [{ phase: 1, every: 2, first: 1 }, { phase: 2, every: 1, first: 1 }] } satisfies Partial<TurnLink>)
    expect(g.interactions!.find((x) => x.kind === 'paired-summons')).toMatchObject({ summon: CONQUER, hpRatioByPhase: [{ phase: 2, ratio: 1.2 }], pairDmgTaken: 1, mark: { skill: 'skill02', dmgTaken: 0.1, until: 'skill03' } } satisfies Partial<PairedSummons>)
    expect((g.interactions!.find((x) => x.kind === 'absorb-summons') as AbsorbSummons).maxHpByCount).toEqual([0.3, 0.45, 0.6, 0.75, 1.2])
    // One action per turn in phase 1, two (OneMore chains) in phase 2: no OneMorePerTurn on top.
    expect(g.oneMorePerTurn).toBeUndefined()
    const skill03 = g.profile.attacks.find((a) => a.id === 'skill03')!
    expect(skill03).toMatchObject({ multiplier: 0, ignoresDef: true, charactersOnly: true, allyImprison: { chance: 1.5, delay: 0.3 } })
    const sg = s.enemies[SG]!
    expect(sg.profile.attacks.find((a) => a.id === 'skill14')).toMatchObject({ target: 'bounce', multiplier: 0.9, hits: 10 })
    expect(sg.profile.attacks.find((a) => a.id === 'skill05')).toMatchObject({ target: 'aoe', multiplier: 0.8 })
    expect(sg.profile.attacks.find((a) => a.id === 'skill06')).toMatchObject({ target: 'aoe', multiplier: 14, splitEvenly: true })
    // Built: no "not run" summon note for the Giver, no distribute fallback warning.
    expect(s.unmodelled.some((u) => u.includes(GIVER) && /summons on skill01 not run/.test(u))).toBe(false)
    expect(s.unmodelled.some((u) => /"distribute"/.test(u))).toBe(false)
  })
})

describe.skipIf(!HAVE)('MoC 1037 Node 2: The Giver behind the Savage God', () => {
  it('the Giver is off the line (not targetable, not counted) but alive; the Savage God shares its HP', () => {
    const { b, giver, sg } = giverBattle()
    expect(b.enemies.ids).toEqual([sg])
    expect(b.enemies.specOf(giver).name).toBe(GIVER)
    expect(b.enemies.specOf(sg).name).toBe(SG)
    expect(b.enemies.has(giver)).toBe(true)
    expect(b.enemies.hp(sg)).toBe(POOL)
    b.enemies.takeDamage(sg, 1_000_000)
    b.enemies.settle()
    expect(b.enemies.hp(giver)).toBe(POOL - 1_000_000)
    expect(b.enemies.hp(sg)).toBe(POOL - 1_000_000)
    expect(b.timeline.isSuspended(giver)).toBe(true)
  })

  it('the Giver acts right after the Savage God\'s turns 1, 3, 5 in phase 1 (one action: Skill01)', () => {
    const { b, giver, sg } = giverBattle(5)
    const log: string[] = []
    let sgTurns = 0
    b.timeline.bus.on('turnEnd', ({ unit }) => { if (unit === sg) log.push(`sg${++sgTurns}`) })
    b.timeline.bus.on('enemyAction', ({ enemy, attack }) => { if (enemy === giver) log.push(attack) })
    // Conquer or Be Conquered "will not take action" (Skill01, its only AI skill, is a passive): never a turn of its own.
    const conquerTurns: string[] = []
    b.timeline.bus.on('turnEnd', ({ unit }) => { if (conquers(b).includes(unit)) conquerTurns.push(unit) })
    b.run()
    expect(log.slice(0, 8)).toEqual(['sg1', 'skill01', 'sg2', 'sg3', 'skill01', 'sg4', 'sg5', 'skill01'])
    expect(conquers(b)).toHaveLength(3)
    expect(conquerTurns).toEqual([])
  })

  it('Skill01 brings one Conquer per character, paired left to right; a new Skill01 replaces them without HP loss', () => {
    const { b, giver } = giverBattle()
    expect(b.enemies.useAttack(giver, 'skill01')).toBe(true)
    const first = conquers(b)
    expect(first).toHaveLength(3)
    expect(first.map((c) => mechanics(b).paired.pairOf(c))).toEqual(['a', 'b', 'c'])
    expect(b.enemies.maxHp(first[0]!)).toBeCloseTo(1_356_478, -1)
    // +100% DMG taken from its own character only.
    expect(mechanics(b).pairInjectedBuffs('a', first[0]!)).toEqual([expect.objectContaining({ stat: 'VULNERABILITY', value: 1 })])
    expect(mechanics(b).pairInjectedBuffs('b', first[0]!)).toEqual([])
    b.enemies.useAttack(giver, 'skill01')
    b.enemies.settle()
    expect(conquers(b).some((c) => first.includes(c))).toBe(false)
    expect(b.enemies.hp(giver)).toBe(POOL)
  })

  it('an ally\'s kill of a Conquer costs The Giver 13.5% of its Max HP', () => {
    const { b, giver } = giverBattle()
    b.enemies.useAttack(giver, 'skill01')
    const c = conquers(b)[1]!
    b.enemies.takeDamage(c, 2_000_000, 0, { unit: 'b', memosprite: false })
    b.enemies.settle()
    expect(b.enemies.has(c)).toBe(false)
    expect(b.enemies.hp(giver)).toBeCloseTo(POOL * (1 - 0.135), 3)
  })

  it('the pool at 0 in phase 1: both enter phase 2 at full HP, the Conquers leave (no loss), the Savage God acts at once with its phase-2 turn and full War Armor', () => {
    const { b, giver, sg } = giverBattle()
    b.enemies.useAttack(giver, 'skill01')
    b.enemies.takeDamage(sg, POOL)
    b.enemies.settle()
    expect(b.enemies.phaseOf(giver)).toBe(2)
    expect(b.enemies.phaseOf(sg)).toBe(2)
    expect(b.enemies.hp(giver)).toBe(POOL)
    expect(conquers(b)).toHaveLength(0)
    expect(b.enemies.ids).toEqual([sg])
    expect(b.enemies.cleared).toBe(false)
    expect(b.enemies.nextAttack(sg).chain?.[0]?.id ?? b.enemies.nextAttack(sg).id).toBe('skill14')
    expect(mechanics(b).warArmorOf(sg)).toBe(7)
    expect(b.timeline.gauge(sg)).toBe(0)
    // Still off the action order: its turns come only after the Savage God's.
    expect(b.timeline.isSuspended(giver)).toBe(true)
    // Phase-2 Conquers have +20% Max HP.
    b.enemies.useAttack(giver, 'skill01')
    expect(b.enemies.maxHp(conquers(b)[0]!)).toBeCloseTo(1_356_478 * 1.2, -1)
  })

  it('phase 2: Fear (+10% DMG taken) until the Conquer falls; Skill04 absorbs; Skill03 = 0.60 x Max HP for 2, DEF ignored; Imprisonment only on Fear holders', () => {
    const { b, giver, sg } = giverBattle()
    b.enemies.takeDamage(sg, POOL)
    b.enemies.settle()
    b.enemies.useAttack(giver, 'skill01')
    b.enemies.useAttack(giver, 'skill02')
    expect(b.party.damageTakenMultiplier('a')).toBeCloseTo(1.1, 12)
    const [ca] = conquers(b)
    b.enemies.takeDamage(ca!, 3_000_000, 0, { unit: 'a', memosprite: false })
    b.enemies.settle()
    expect(b.party.damageTakenMultiplier('a')).toBeCloseTo(1, 12)
    expect(b.party.damageTakenMultiplier('b')).toBeCloseTo(1.1, 12)
    // Skill04: the 2 Conquers left are absorbed (no HP loss for The Giver beyond the kill's), the Savage God is protected.
    const before = b.enemies.hp(giver)
    b.enemies.useAttack(giver, 'skill04')
    b.enemies.settle()
    expect(conquers(b)).toHaveLength(0)
    expect(b.enemies.hp(giver)).toBe(before)
    expect(b.enemies.toughnessProtection(sg)).toBe(true)
    // DEF 1,000 on every character: ignored by Skill03 (not by other hits).
    expect(b.enemies.defMultiplier('a', giver)).toBeLessThan(0.9)
    const imprisoned: string[] = []
    b.enemies.setImprisonSink((ally) => imprisoned.push(ally))
    const hp = (u: string) => b.party.get(u).hp
    const [ha, hb] = [hp('a'), hp('b')]
    b.enemies.useAttack(giver, 'skill03')
    expect(ha - hp('a')).toBeCloseTo(0.6 * 100_000, 6)
    expect(hb - hp('b')).toBeCloseTo(0.6 * 100_000 * 1.1, 6)
    expect(imprisoned).toEqual(['b', 'c'])
    expect(b.party.damageTakenMultiplier('b')).toBeCloseTo(1, 12)
    expect(b.enemies.toughnessProtection(sg)).toBe(false)
  })

  it('Skill03 with nothing absorbed is 0.30 x Max HP; with 3 absorbed 0.75', () => {
    const { b, giver, sg } = giverBattle()
    b.enemies.takeDamage(sg, POOL)
    b.enemies.settle()
    const hp = () => b.party.get('a').hp
    let h = hp()
    b.enemies.useAttack(giver, 'skill04')
    b.enemies.useAttack(giver, 'skill03')
    expect(h - hp()).toBeCloseTo(0.3 * 100_000, 6)
    b.party.heal('a', 1e9, 'a')
    b.enemies.useAttack(giver, 'skill01')
    b.enemies.useAttack(giver, 'skill04')
    h = hp()
    b.enemies.useAttack(giver, 'skill03')
    expect(h - hp()).toBeCloseTo(0.75 * 100_000, 6)
  })

  it('the pool at 0 in phase 2 defeats The Giver and the Savage God with it: the wave is over', () => {
    const { b, giver, sg } = giverBattle()
    b.enemies.takeDamage(sg, POOL)
    b.enemies.settle()
    b.enemies.takeDamage(sg, POOL)
    b.enemies.settle()
    expect(b.enemies.has(giver)).toBe(false)
    expect(b.enemies.has(sg)).toBe(false)
    expect(b.enemies.cleared).toBe(true)
  })

  it('an untargetable enemy alone keeps its wave going until it is defeated (no line, no clear)', () => {
    const giver = wave(1).find((e) => e.name === GIVER)!
    const alone: EnemySpec = { ...giver, interactions: giver.interactions!.filter((x) => x.kind === 'untargetable') }
    const b = new Battle({
      members: ['a'].map(member), policy: [{ unit: 'a', use: 'basic', when: [] }], profile: alone.profile, enemyCount: 1, weaknesses: ['Ice'], cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques: false }, kernel, stage: { id: 'alone', waves: [[alone]], targeting: 'highest-hp' },
    })
    const id = b.enemies.untargetableStanding()[0]!
    expect(b.enemies.ids).toEqual([])
    b.enemies.settle()
    expect(b.enemies.cleared).toBe(false)
    b.enemies.loseHp(id, POOL)
    b.enemies.settle()
    expect(b.enemies.phaseOf(id)).toBe(2)
    expect(b.enemies.ids).toEqual([])
    expect(b.enemies.cleared).toBe(false)
    b.enemies.loseHp(id, POOL)
    b.enemies.settle()
    expect(b.enemies.cleared).toBe(true)
  })

  it('a Distribute attack: Skill06\'s 14 x ATK split over the 3 units it hits', () => {
    const { b, sg } = giverBattle()
    const atk = b.enemies.profileOf(sg).atk
    const h = b.party.get('a').hp
    b.enemies.useAttack(sg, 'skill06')
    const expected = atk * (14 / 3) * b.enemies.defMultiplier('a', sg) * b.party.damageTakenMultiplier('a')
    expect(h - b.party.get('a').hp).toBeCloseTo(expected, 6)
  })
})

describe.skipIf(!HAVE)('MoC 1037 Node 2 wave 1: the Furiae Praetor\'s Drowned in the Crimson Sea', () => {
  it('absorbs up to 2 Furiae Warriors: (12 + 4 x 2) / 3 x ATK on each of 3 units, and Vulnerability 1.2 / 3 on each (no RES roll)', () => {
    const field = wave(0).filter((e) => e.name === 'furiae-praetor-4013010')
    const b = new Battle({
      members: ['a', 'b', 'c'].map(member),
      policy: ['a', 'b', 'c'].map((unit) => ({ unit, use: 'basic' as const, when: [] })),
      profile: field[0]!.profile,
      enemyCount: 1,
      weaknesses: ['Ice'],
      cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques: false },
      kernel,
      stage: { id: 'moc-1037-12-node2', waves: [field], targeting: 'highest-hp' },
    })
    const praetor = b.enemies.ids[0]!
    // Effect RES 50% on every character: the Vulnerability (a plain AddModifier) lands anyway.
    b.enemies.setAllyEffectRes(() => 0.5)
    b.enemies.useAttack(praetor, 'skill05')
    expect(b.enemies.ids.length).toBe(3)
    const atk = b.enemies.profileOf(praetor).atk
    const mit = b.enemies.defMultiplier('a', praetor) * b.party.damageTakenMultiplier('a')
    const h = b.party.get('a').hp
    b.enemies.useAttack(praetor, 'skill04')
    b.enemies.settle()
    expect(b.enemies.ids).toEqual([praetor])
    expect(h - b.party.get('a').hp).toBeCloseTo(atk * (20 / 3) * mit, 6)
    expect(b.party.damageTakenMultiplier('a')).toBeCloseTo(1 + 1.2 / 3, 12)
  })

  it('a Weakness Break while it charges (Skill03) cancels Drowned in the Crimson Sea: its turns start over and it acts twice a turn again', () => {
    const field = wave(0).filter((e) => e.name === 'furiae-praetor-4013010')
    const b = new Battle({
      members: ['a', 'b', 'c'].map(member),
      policy: ['a', 'b', 'c'].map((unit) => ({ unit, use: 'basic' as const, when: [] })),
      profile: field[0]!.profile,
      enemyCount: 1,
      weaknesses: ['Ice'],
      cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques: false },
      kernel,
      stage: { id: 'moc-1037-12-node2', waves: [field], targeting: 'highest-hp' },
    })
    const praetor = b.enemies.ids[0]!
    const stopped = () => (b.enemies as unknown as { oneMoreStopped: Set<string> }).oneMoreStopped.has(praetor)
    // Its own turn's Skill03 (useAttack is the insert path: the OneMore stop is applied as `takeTurn` does).
    b.enemies.useAttack(praetor, 'skill03')
    b.enemies.applySkillOneMore(praetor, 'skill03')
    expect(stopped()).toBe(true)
    b.timeline.bus.emit('weaknessBroken', { enemy: praetor, attacker: 'a', element: 'Ice', at: b.timeline.now, cycle: 1 })
    expect(stopped()).toBe(false)
    expect(b.enemies.nextAttack(praetor, false).id).not.toBe('skill04')
  })
})
