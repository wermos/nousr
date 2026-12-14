import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EnemySpec } from '../battle/enemies'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Element } from '../scenario/types'
import type { AllyHelper } from '../stage/interactions'
import type { EnemyRank } from '../stage/stage'
import { loadStage } from '../stage/stage'
import { EchoOfDarkness, MOC_2026_12_ECHO_OF_DARKNESS, PERIODS, resolvePeriod } from './index'
import { ECHO_BASIC_DMG, ECHO_EVENT_ID, ECHO_HITS_PER_BASIC, ECHO_MAX_HITS, ECHO_TRUE_DMG_BY_RANK } from './moc202612EchoOfDarkness'

// Echo of Darkness (MoC 1037), Memory Turbulence. Game text (MazeBuff 3030150): Basic ATK DMG +50%; each ally Basic ATK adds 1 hit, up
// to 15; at the start of each Cycle each hit deals True DMG to one random enemy. Data (BattleEventAbility_Challenge_Month_50): a hit is
// BaseHP x 12% (Minion / MinionLv2), 2% (Elite), 1.2% (boss ranks); the count goes back to 0 after the hits.

const ROOT = resolve(import.meta.dirname, '../..')
const STRIKE: EnemyAttack = { id: 'strike', target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0 }
const profile = (id: string, hp: number): EnemyProfile => ({ id, level: 95, atk: 100, spd: 1, hp, toughness: 600, res: 0, controlRes: 0, attacks: [STRIKE], pattern: [STRIKE] })
const enemy = (name: string, rank: EnemyRank, hp: number): EnemySpec => ({ profile: profile(name, hp), name, weaknesses: ['Fire'], rank })

/** A Fire character whose Basic (or Skill, with `use: 'skill'`) is one single-target attack the fake kernel prices at 0 DMG. */
const striker = (key: string): Kit => ({
  characterId: `striker-${key}`,
  path: 'Hunt',
  element: 'Fire' as Element,
  maxEnergy: 100,
  create: (battle, self) => {
    const act = (kind: 'basic' | 'skill') => () => battle.performAction(self.key, kind, kind, () => {
      battle.attack({ attacker: self.key, ability: kind === 'basic' ? 'BASIC' : 'SKILL', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 0 }] })
    })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: act('basic') },
        skill: { kind: 'skill', canUse: () => true, use: act('skill') },
        ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

/** The kernel: 0 DMG, and every request's injected buffs recorded. */
function recordingKernel(): { kernel: DamageKernel, buffs: InjectedBuff[][] } {
  const buffs: InjectedBuff[][] = []
  return {
    buffs,
    kernel: {
      actionDamage: (request: DamageRequest) => {
        buffs.push([...(request.injectedBuffs ?? [])])
        return fakeResult({ BASIC: [{ damage: 0, scaling: 1 }], SKILL: [{ damage: 0, scaling: 1 }], BREAK: [{ damage: 0 }] })
      },
    },
  }
}

const member = (key: string, spd: number): MemberSetup => {
  const kit = striker(key)
  return {
    key, kit, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 100_000, def: 0, baseSpd: spd },
    kernel: { unit: { characterId: kit.characterId, lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
  }
}

const BOSS = 1e9
const ELITE = 1e8
const MINION = 1e7
const threeRanks = (): EnemySpec[] => [enemy('B', 'boss', BOSS), enemy('E', 'elite', ELITE), enemy('M', 'minion', MINION)]

function battle(o: { spd?: number, use?: 'basic' | 'skill', wave?: EnemySpec[], cycles?: number, kernel?: DamageKernel, random?: BattleSetup['random'] } = {}): Battle {
  const wave = o.wave ?? threeRanks()
  return new Battle({
    members: [member('a', o.spd ?? 100)],
    policy: [{ unit: 'a', use: o.use ?? 'basic', when: [] }],
    profile: wave[0]!.profile,
    enemyCount: wave.length,
    weaknesses: ['Fire'],
    cycles: o.cycles ?? 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: o.kernel ?? recordingKernel().kernel,
    stage: { id: 'echo', waves: [wave], targeting: 'highest-hp' },
    period: EchoOfDarkness,
    ...(o.random && { random: o.random }),
  })
}

const hitsOf = (b: Battle) => {
  const out: { hits: number, at: number, enemyDamage: Record<string, number> }[] = []
  b.timeline.bus.on('periodHits', (e) => out.push({ hits: e.hits, at: e.at, enemyDamage: e.enemyDamage }))
  return out
}

describe('Echo of Darkness: registry and data', () => {
  it('is registered under the id the 1037 stage files name', () => {
    expect(resolvePeriod(MOC_2026_12_ECHO_OF_DARKNESS, PERIODS)).toBe(EchoOfDarkness)
    expect(MOC_2026_12_ECHO_OF_DARKNESS).toBe('moc-2026-12-echo-of-darkness')
  })

  const files = [1, 2, 3].map((n) => resolve(ROOT, `data/stages/moc-1037-12-node${n}.json`))
  it.skipIf(!files.every((f) => existsSync(f)))('uses the numbers of the stage files\' period buff (MazeBuff 3030150 ParamList)', () => {
    for (const f of files) {
      const s = JSON.parse(readFileSync(f, 'utf8')) as { period: string, period_buff: { id: number, params: number[] } }
      expect(s.period).toBe(MOC_2026_12_ECHO_OF_DARKNESS)
      expect(s.period_buff.id).toBe(3030150)
      expect(s.period_buff.params).toEqual([ECHO_BASIC_DMG, ECHO_HITS_PER_BASIC, ECHO_MAX_HITS, ECHO_TRUE_DMG_BY_RANK.minion, ECHO_TRUE_DMG_BY_RANK.elite, ECHO_TRUE_DMG_BY_RANK.boss])
    }
  })
})

describe('Echo of Darkness: Basic ATK DMG +50%', () => {
  it('adds a team DMG% of 0.5 on Basic ATK DMG hits to every ally kernel request', () => {
    const { kernel, buffs } = recordingKernel()
    battle({ kernel, cycles: 1 }).run()
    expect(buffs.length).toBeGreaterThan(0)
    for (const b of buffs) expect(b).toContainEqual({ stat: 'DMG_PERCENT', value: 0.5, target: 'team', damageType: 'BASIC', label: 'Memory Turbulence (Basic ATK DMG)' })
  })

  it('refuses a field buff not aimed at the team', () => {
    const b = battle({ cycles: 1 })
    expect(() => b.addFieldBuffs([{ stat: 'DMG_PERCENT', value: 0.1, target: 'self' }])).toThrow(/target must be 'team'/)
  })
})

describe('Echo of Darkness: the cycle-start hits', () => {
  it('a Basic ATK in cycle 1 gives 1 hit at the start of cycle 2, split over the 3 enemies by rank share', () => {
    // SPD 100: turns at 100 AV (cycle 1, ends at 150) and 200 AV (cycle 2, ends at 250).
    const b = battle({ cycles: 2 })
    const hits = hitsOf(b)
    b.run()
    // Expected value: 1 hit / 3 enemies. Boss 1e9 x 1.2% / 3 = 4,000,000; Elite 1e8 x 2% / 3 = 666,666.7; Minion 1e7 x 12% / 3 = 400,000.
    expect(hits).toHaveLength(1)
    expect(hits[0]!.hits).toBe(1)
    expect(hits[0]!.at).toBeCloseTo(150, 9)
    expect(hits[0]!.enemyDamage.enemy1).toBeCloseTo(4_000_000, 3)
    expect(hits[0]!.enemyDamage.enemy2).toBeCloseTo(666_666.667, 2)
    expect(hits[0]!.enemyDamage.enemy3).toBeCloseTo(400_000, 3)
    expect(b.enemies.hp('enemy1')).toBeCloseTo(BOSS - 4_000_000, 2)
    expect(b.enemies.hp('enemy3')).toBeCloseTo(MINION - 400_000, 2)
  })

  it('counts again from 0 after the hits: one more Basic ATK in cycle 2 is 1 hit at the start of cycle 3', () => {
    const b = battle({ cycles: 3 })
    const hits = hitsOf(b)
    b.run()
    expect(hits.map((h) => [h.hits, Math.round(h.at)])).toEqual([[1, 150], [1, 250]])
  })

  it('stops at 15 hits however many Basic ATKs (SPD 2,000: 30 in cycle 1)', () => {
    const b = battle({ spd: 2000, cycles: 2, wave: [enemy('B', 'boss', BOSS)] })
    const hits = hitsOf(b)
    b.run()
    expect(hits[0]!.hits).toBe(15)
    // 15 x 1.2% of 1e9 = 180,000,000 on the only enemy.
    expect(hits[0]!.enemyDamage.enemy1).toBeCloseTo(180_000_000, 2)
  })

  it('a Skill adds no hit, and with no hit the battle event takes no turn', () => {
    const b = battle({ use: 'skill', cycles: 3 })
    const hits = hitsOf(b)
    const eventTurns: number[] = []
    b.timeline.bus.on('turnStart', (t) => { if (t.unit === ECHO_EVENT_ID) eventTurns.push(t.at) })
    b.run()
    expect(hits).toEqual([])
    expect(eventTurns).toEqual([])
    expect(b.enemies.hp('enemy1')).toBe(BOSS)
  })

  it('its kills settle at once: 15 hits of 12% defeat a lone minion at the start of cycle 2 and clear the stage, with no kill Energy', () => {
    const b = battle({ spd: 2000, cycles: 3, wave: [enemy('M', 'minion', MINION)] })
    const energyBefore: number[] = []
    b.timeline.bus.on('periodHits', () => energyBefore.push(b.party.get('a').energy))
    const result = b.run()
    expect(result.stage?.cleared).toBe(true)
    expect(result.stage?.clearedAt).toBeCloseTo(150, 9)
    expect(b.party.get('a').energy).toBe(energyBefore[0])
  })

  it('the Monte Carlo option draws each hit onto one enemy', () => {
    const b = battle({ spd: 2000, cycles: 2, random: { seed: 7 } })
    const hits = hitsOf(b)
    b.run()
    const per: Record<string, number> = { enemy1: BOSS * 0.012, enemy2: ELITE * 0.02, enemy3: MINION * 0.12 }
    const counts = Object.entries(hits[0]!.enemyDamage).map(([id, d]) => d / per[id]!)
    for (const c of counts) expect(c).toBeCloseTo(Math.round(c), 9)
    expect(counts.reduce((s, c) => s + c, 0)).toBeCloseTo(15, 9)
    // 15 uniform draws over 3 enemies: all on one has chance 3 / 3^15; seed 7 spreads them.
    expect(Object.keys(hits[0]!.enemyDamage).length).toBeGreaterThan(1)
  })

  it('is a battle event off the action order', () => {
    const b = battle({ cycles: 1 })
    b.run()
    expect(b.isBattleEvent(ECHO_EVENT_ID)).toBe(true)
    expect(b.timeline.has(ECHO_EVENT_ID)).toBe(false)
  })

  it('stops on an enemy without a rank (an enemy profile battle): the share is by rank', () => {
    const generic = loadEnemyProfile('generic-moc')
    const b = new Battle({
      members: [member('a', 100)], policy: [{ unit: 'a', use: 'basic', when: [] }], profile: generic, enemyCount: 1, weaknesses: 'all', cycles: 2,
      start: { energy: 0, skillPoints: 3, techniques: false }, kernel: recordingKernel().kernel, period: EchoOfDarkness,
    })
    expect(() => b.run()).toThrow(/has no rank/)
  })
})

// The generated MoC 1037 stage files (tools/gamedata/stages: rotations.mjs, interactions.mjs, summon-events.mjs; framework job reset-moc-1037).
describe('the generated MoC 1037 stage files', () => {
  const have = (n: number) => existsSync(resolve(import.meta.dirname, `../../data/stages/moc-1037-12-node${n}.json`))
  it.skipIf(!have(1))('node 1: the Dark Sun Gryphon\'s nested branch step; the Harbinger\'s opening Skill01Pre at Skill01\'s 240%', () => {
    const s = loadStage('moc-1037-12-node1')
    const gryphon = s.enemies['dark-sun-gryphon-4033030']!
    const step = gryphon.profile.pattern[1]!
    expect(step.branch).toMatchObject({ when: 'first-action', repeat: 'then' })
    expect(step.branch!.else.branch).toMatchObject({ when: 'field-below', fieldBelow: 5 })
    expect(s.enemies['harbinger-of-death-swarm-nightmare-3024030']!.profile.attacks.find((a) => a.id === 'skill01pre')!.multiplier).toBe(2.4)
  })
  it.skipIf(!have(3))('node 3: King Pom-Pom\'s Steam Wash, the ally Alloy Pommy at the Enforcer\'s first turn, the Enforcer at 0.55; the Present\'s extra action', () => {
    const s = loadStage('moc-1037-12-node3')
    const pom = s.enemies['alloy-mechatron-king-pom-pom-5014020']!
    const kinds = (pom.interactions ?? []).map((i) => i.kind)
    expect(kinds).toEqual(expect.arrayContaining(['layered-reduction', 'ally-helper', 'summon-timer']))
    const helper = pom.interactions!.find((i) => i.kind === 'ally-helper') as AllyHelper
    expect(helper).toMatchObject({ threshold: 20, withTimer: true, initialGauge: 1 })
    expect(helper.enhanced.forced).toBe(false)
    expect(pom.interactions!.find((i) => i.kind === 'summon-timer')).toMatchObject({ actsAtOnce: false, initialGauge: 0.55 })
    expect(s.enemies['present-inebriated-in-revelry-3003050']!.oneMorePerTurn).toMatchObject({ extra: 1 })
  })
})