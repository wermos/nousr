import { describe, expect, it } from 'vitest'
import type { EngineEvents } from '../engine'
import { Timeline } from '../engine'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Rule } from '../scenario/types'
import { AHA_BIG_HELP_LV3 } from '../stage/mechanics'
import { VORACITY_PARAMS } from '../stage/stage'
import type { Corrosion } from '../stage/stage'
import { Battle, shareBounces } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import { AHA_ID } from './elation'
import { Enemies, MAX_FIELD } from './enemies'
import type { EnemySpec, TargetStrategy } from './enemies'
import { Party } from './party'

// ---------------------------------------------------------------- fixtures

const STRIKE: EnemyAttack = { id: 'strike', target: 'single', multiplier: 1, adjacentMultiplier: 0, hits: 1, energy: 10 }
const WAIT: EnemyAttack = { id: 'wait', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'charge' }
const SUMMON: EnemyAttack = { id: 'call', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'summon' }
const SWEEP: EnemyAttack = { id: 'sweep', target: 'aoe', multiplier: 1, adjacentMultiplier: 0, hits: 1, energy: 10 }

function enemyProfile(id: string, hp: number, over: Partial<EnemyProfile> = {}): EnemyProfile {
  return { id, level: 95, atk: 100, spd: 100, hp, toughness: 300, res: 0.2, controlRes: 0, attacks: [WAIT], pattern: [WAIT], ...over }
}

function spec(name: string, hp: number, over: Partial<EnemySpec> = {}, profile: Partial<EnemyProfile> = {}): EnemySpec {
  return { profile: enemyProfile(name, hp, profile), name, weaknesses: ['Fire'], rank: 'elite', ...over }
}

const L3: Corrosion = { level: 3, ...VORACITY_PARAMS[3] }

/**
 * A made-up Fire character: Basic 100% single (+1 SP), Skill 100% blast with 100% adjacent, 60 toughness (-1 SP), "double"
 * two 100% single attacks in one action, Ultimate 100% AoE, "elation" 100% single priced from an Elation-tagged hit.
 */
const Striker: Kit = {
  characterId: 'striker',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => {
    const act = (name: string, kind: 'basic' | 'skill' | 'ultimate', body: () => void) => ({
      kind,
      canUse: () => true,
      use: () => battle.performAction(self.key, name, kind, body),
    })
    return {
      actions: {
        basic: act('basic', 'basic', () => {
          battle.gainSkillPoints(1)
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] })
        }),
        skill: act('skill', 'skill', () => {
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'blast', scaling: 1, adjacent: 1, hit: 0, toughness: 60 }] })
        }),
        double: act('double', 'skill', () => {
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
        }),
        bounce: act('bounce', 'skill', () => {
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'bounce', scaling: 1, hits: 10, hit: 0, toughness: 3 }] })
        }),
        killThenBounce: act('killThenBounce', 'skill', () => {
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 2, hit: 0 }] })
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'bounce', scaling: 1, hits: 10, hit: 0 }] })
        }),
        killThenSweep: act('killThenSweep', 'skill', () => {
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 2, hit: 0 }] })
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] })
        }),
        sweepAndBounce: act('sweepAndBounce', 'skill', () => {
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }, { shape: 'bounce', scaling: 1, hits: 10, hit: 0 }] })
        }),
        killThenFollowUp: act('killThenFollowUp', 'skill', () => {
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 2, hit: 0 }] })
          battle.performAction(self.key, 'follow', 'followUp', () => {
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
          })
        }),
        elation: act('elation', 'skill', () => {
          battle.attack({ attacker: self.key, ability: 'ELATION_SKILL', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
        }),
        ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

/** 1,000 damage per 100% (an Elation-tagged hit for ELATION_SKILL). Records every request. */
function fakeKernel(perHit = 1000): DamageKernel & { requests: DamageRequest[] } {
  return {
    requests: [],
    actionDamage(request) {
      this.requests.push(request)
      return fakeResult({
        BASIC: [{ damage: perHit, scaling: 1 }],
        ELATION_SKILL: [{ damage: perHit, scaling: 1, elation: true }],
        BREAK: [{ damage: 0 }],
      })
    },
  }
}

const striker = (key = 'a', baseSpd = 100): MemberSetup => ({
  key,
  kit: Striker,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd },
  kernel: {
    unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

const use = (action: string, extra: Partial<Rule> = {}): Rule[] => [{ unit: 'a', use: action, when: [], ...extra }]

function stageBattle(
  waves: EnemySpec[][],
  over: Partial<BattleSetup> = {},
  stage: { targeting?: TargetStrategy, cycleLimit?: number, bigHelp?: boolean } = {},
) {
  const kernel = fakeKernel()
  const b = new Battle({
    members: [striker()],
    policy: use('basic'),
    profile: waves[0]![0]!.profile,
    enemyCount: waves.flat().length,
    weaknesses: ['Fire'],
    cycles: 10,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: {
      id: 'test-stage',
      waves,
      targeting: stage.targeting ?? 'highest-hp',
      ...(stage.cycleLimit !== undefined && { cycleLimit: stage.cycleLimit }),
      ...(stage.bigHelp === true && { bigHelp: AHA_BIG_HELP_LV3 }),
    },
    ...over,
  })
  const events: string[] = []
  b.timeline.bus.on('enemyDefeated', (e) => events.push(`defeated ${e.enemy}`))
  b.timeline.bus.on('waveStarted', (e) => events.push(`wave ${e.wave}: ${e.enemies.join(',')}`))
  b.timeline.bus.on('stageCleared', () => events.push('cleared'))
  b.timeline.bus.on('enemyRevived', (e) => events.push(`revived ${e.enemy} ${Math.round(e.maxHp)}`))
  return { b, kernel, events }
}

// ---------------------------------------------------------------- death, waves, clear

describe('a stage: enemies die and waves follow', () => {
  it('defeats an enemy at 0 HP, brings the next wave with a full gauge, and ends the battle when the last wave is cleared', () => {
    // Striker at SPD 100 acts at AV 100, 200, 300, ...; 1,000 per Basic.
    const { b, events } = stageBattle([[spec('first', 2500)], [spec('second', 1000)]])
    const gauges: number[] = []
    b.timeline.bus.on('waveStarted', (e) => gauges.push(b.timeline.gauge(e.enemies[0]!)))
    const result = b.run()
    expect(events).toEqual(['defeated enemy1', 'wave 2: enemy2', 'defeated enemy2', 'cleared'])
    expect(gauges).toEqual([10_000])
    expect(result.actions.map((a) => a.at)).toEqual([100, 200, 300, 400])
    // Wave 2 appears at 300 (cycle 3, 250-350), which starts cycle 3 over as a fresh 150 AV (now 300-450, also in a later cycle:
    // recording 20.54.45.18, ledger row 48): the clear at 400 is still in cycle 3.
    expect(b.timeline.cycleEnd(3)).toBe(450)
    expect(result.stage).toMatchObject({
      id: 'test-stage', cleared: true, clearedAt: 400, clearCycle: 3, withinLimit: true,
      waves: [{ wave: 1, clearedAt: 300, cycle: 3 }, { wave: 2, clearedAt: 400, cycle: 3 }],
    })
    // Overkill: 3,000 into 2,500 HP.
    expect(result.stage!.overkill).toBeCloseTo(500, 9)
    expect(result.totalDamage).toBe(4000)
    expect(result.stage!.enemies.map((e) => [e.id, e.wave, e.hp, e.defeatedAt])).toEqual([['enemy1', 1, 0, 300], ['enemy2', 2, 0, 400]])
  })

  it('MoC: Aha keeps its gauge at the wave change (the 1036 Node 1 6-cost showcase), and "Let There Be Laughter" hits the new wave', () => {
    // a (SPD 100) clears wave 1 at AV 100. Aha (SPD 80, no Elation character) joined at 0 with 1 Punchline: 100 of its 125 waited.
    const { b, events } = stageBattle([[spec('first', 1000)], [spec('second', 2000)]])
    b.elation.gainPunchline(1)
    const gauges: number[] = []
    b.timeline.bus.on('waveStarted', () => gauges.push(b.timeline.gauge('a'), b.timeline.gauge(AHA_ID)), { priority: -1 })
    const laughs: number[] = []
    b.timeline.bus.on('letThereBeLaughter', (l) => laughs.push(l.at))
    const result = b.run()
    expect(gauges).toEqual([10_000, 2_000])
    // Aha acts at 125 (not 100 + 125) and its 5 expected hits (about 10,300 each at Quantum RES 20%) defeat the new wave.
    expect(laughs).toEqual([125])
    expect(events).toEqual(['defeated enemy1', 'wave 2: enemy2', 'defeated enemy2', 'cleared'])
    expect(result.stage).toMatchObject({ cleared: true, clearedAt: 125 })
  })

  it('MoC: a new wave starts every gauge and the cycle in progress over (recording 21.56.14.24, ledger row 41)', () => {
    // a (SPD 100) clears wave 1 at AV 100; b (SPD 80) has waited 100 of its 125. The wave change gives both a full gauge, and
    // cycle 1 now ends at 100 + 150 = 250: a acts at 200, b at 225 (not 125), and the clear at 225 is in cycle 1 (not 2).
    const { b } = stageBattle([[spec('first', 1000)], [spec('second', 2000)]], {
      members: [striker('a', 100), striker('b', 80)],
      policy: [{ unit: 'a', use: 'basic', when: [] }, { unit: 'b', use: 'basic', when: [] }],
    })
    const gauges: number[] = []
    b.timeline.bus.on('waveStarted', () => gauges.push(b.timeline.gauge('a'), b.timeline.gauge('b')), { priority: -1 })
    const cycleEnds: number[] = []
    b.timeline.bus.on('cycleEnd', (e) => cycleEnds.push(e.at))
    const result = b.run()
    expect(gauges).toEqual([10_000, 10_000])
    expect(result.actions.map((x) => [x.actor, x.at])).toEqual([['a', 100], ['a', 200], ['b', 225]])
    expect(cycleEnds).toEqual([])
    expect(result.stage).toMatchObject({
      cleared: true, clearedAt: 225, clearCycle: 1,
      waves: [{ wave: 1, clearedAt: 100, cycle: 1 }, { wave: 2, clearedAt: 225, cycle: 1 }],
    })
  })

  it('policies read battle.wave: the wave in progress, from 1', () => {
    // a (SPD 100) kills wave 1's 1,000 HP with its Basic at AV 100; from wave 2 on the first rule (wave >= 2) picks the blast Skill.
    const { b } = stageBattle([[spec('first', 1000)], [spec('second', 3000)]], {
      policy: [{ unit: 'a', use: 'skill', when: [{ what: 'battle.wave', min: 2 }] }, { unit: 'a', use: 'basic', when: [] }],
    })
    const result = b.run()
    expect(result.actions.map((x) => [x.action, x.at])).toEqual([['basic', 100], ['skill', 200], ['skill', 300], ['skill', 400]])
    expect(result.stage).toMatchObject({ waves: [{ wave: 1, clearedAt: 100 }, { wave: 2, clearedAt: 400 }] })
  })

  it('a defeated enemy takes no turns and leaves the field and the targeting', () => {
    const { b } = stageBattle([[spec('weak', 500), spec('strong', 5000, {}, { attacks: [STRIKE], pattern: [STRIKE] })]], { policy: use('skill') })
    const attacked: string[] = []
    b.timeline.bus.on('enemyAttack', (e) => attacked.push(e.enemy))
    b.run()
    expect(b.enemies.has('enemy1')).toBe(false)
    expect(b.enemies.known('enemy1')).toBe(true)
    expect(b.enemies.ids).toEqual([])
    expect(attacked.every((e) => e === 'enemy2')).toBe(true)
  })

  it('reports "within limit" against the stage cycle limit, and not cleared when time runs out', () => {
    const late = stageBattle([[spec('x', 3500)]], {}, { cycleLimit: 3 }).b.run()
    expect(late.stage).toMatchObject({ cleared: true, clearCycle: 4, cycleLimit: 3, withinLimit: false })
    const never = stageBattle([[spec('x', 1e9)]], { cycles: 2 }).b.run()
    expect(never.stage).toMatchObject({ cleared: false, withinLimit: false })
    expect(never.stage!.clearedAt).toBeUndefined()
    expect(never.stage!.enemies[0]!.hp).toBe(1e9 - 2000)
  })

  it('wastes the rest of an action on an enemy it has already brought to 0 HP: deaths settle after the action', () => {
    const { b, events } = stageBattle([[spec('x', 500), spec('y', 400)]], { policy: use('double') })
    const result = b.run()
    // First action: both hits on the primary (x, highest HP); 1,500 of 2,000 wasted. Second action: y.
    expect(events.slice(0, 2)).toEqual(['defeated enemy1', 'defeated enemy2'])
    expect(result.actions).toHaveLength(2)
    expect(result.stage!.overkill).toBeCloseTo(1500 + 1600, 9)
  })

  // Ledger row 45: fatal damage takes an enemy off the field at once (limbo), and a bounce's later hits land on the others.
  it('shares a bounce hit by hit among the enemies still standing: hits after a kill go to the rest, nothing is wasted', () => {
    // 10 hits of 1,000 on x (1,500) and y. Two standing: x has taken 1,500 after 3 hits (1.5 each); the other 7 all go to y.
    const { b } = stageBattle([[spec('x', 1500), spec('y', 1e6)]], { policy: use('bounce'), cycles: 1 })
    const result = b.run()
    expect(b.enemies.hp('enemy2')).toBeCloseTo(1e6 - 1500 - 7000, 6)
    expect(result.stage!.overkill).toBeCloseTo(0, 6)
    expect(b.bouncesLeft).toEqual([0])
    // Toughness follows the hits: 3 per hit, y took 8.5 of them.
    expect(b.enemies.toughness('enemy2')).toBeCloseTo(300 - 8.5 * 3, 6)
    // Enemy-profile battles still split evenly (S6); and the pure function agrees.
    const room = new Map([['x', 1500], ['y', Infinity]])
    const shared = shareBounces(10, ['x', 'y'], new Map([['x', 1000], ['y', 1000]]), room)
    expect(shared.hits.get('x')).toBeCloseTo(1.5, 12)
    expect(shared.hits.get('y')).toBeCloseTo(8.5, 12)
  })

  // Framework review SWK-R3: `Bounce_SelectTarget` (ConfigGlobalTaskListTemplate) picks among the targets with HP > 0, limbo included;
  // a boss held by its phase change's HP lock keeps HP above 0, so it stays a bounce target (its hits wasted) until its next phase.
  it('a boss that reaches its phase lock inside a bounce keeps taking its share of the later hits (wasted)', () => {
    const p2 = { hpRatio: 1, opening: [], pattern: [WAIT], acts: true }
    const boss = spec('boss', 1500, { maxPhase: 2, phases: [p2, { ...p2, enter: { trigger: 'hp-zero', dispel: false, killSummons: false, actions: [] } }] })
    const { b } = stageBattle([[boss, spec('add', 1e6)]], { policy: use('bounce'), cycles: 1 })
    let addHp = 0
    b.timeline.bus.on('actionUsed', () => { if (addHp === 0) addHp = b.enemies.hp('enemy2') })
    b.run()
    // 10 hits of 1,000: the boss's 1,500 after 3 (1.5 each); the 7 others still split: 3.5 on the add, 3.5 wasted on the locked boss.
    expect(addHp).toBeCloseTo(1e6 - 1500 - 3500, 6)
    expect(b.bouncesLeft).toEqual([0])
  })

  it('a boss already held by its phase lock when a bounce starts still takes half of it; a dead add takes none', () => {
    const p2 = { hpRatio: 1, opening: [], pattern: [WAIT], acts: true }
    const boss = spec('boss', 1500, { maxPhase: 2, phases: [p2, { ...p2, enter: { trigger: 'hp-zero', dispel: false, killSummons: false, actions: [] } }] })
    const { b } = stageBattle([[boss, spec('add', 1e6)]], { policy: use('killThenBounce'), cycles: 1 }, { targeting: 'lowest-hp-first' })
    let addHp = 0
    b.timeline.bus.on('actionUsed', () => { if (addHp === 0) addHp = b.enemies.hp('enemy2') })
    b.run()
    // The single 2,000 takes the boss to its lock; the 10 bounces split between it (wasted) and the add.
    expect(addHp).toBeCloseTo(1e6 - 5000, 6)
    // A plain enemy that died first is no target (limbo, HP 0): the same with a 1,500-HP add in place of the boss.
    const plain = stageBattle([[spec('x', 1500), spec('add', 1e6)]], { policy: use('killThenBounce'), cycles: 1 }, { targeting: 'lowest-hp-first' })
    let plainHp = 0
    plain.b.timeline.bus.on('actionUsed', () => { if (plainHp === 0) plainHp = plain.b.enemies.hp('enemy2') })
    plain.b.run()
    expect(plainHp).toBeCloseTo(1e6 - 10_000, 6)
  })

  it('ends a bounce when every enemy has taken fatal damage and reports the hits left', () => {
    // x 1,500 and y 2,500: x leaves after 3 hits (y has 1,500), y after 1 more: 6 hits find no one.
    const { b, events } = stageBattle([[spec('x', 1500), spec('y', 2500)]], { policy: use('bounce'), cycles: 1 })
    const result = b.run()
    expect(events.slice(0, 2)).toEqual(['defeated enemy1', 'defeated enemy2'])
    expect(b.bouncesLeft[0]).toBeCloseTo(6, 9)
    expect(result.stage!.overkill).toBeCloseTo(0, 6)
    expect(result.actions[0]!.damage).toBeCloseTo(4000, 6)
  })

  // The expected-value split can stop a hair short of an enemy's HP (1e-16 left from float rounding): HP within HP_ROUNDING of 0 is 0
  // (framework review SWK-R2). Real HP is kept: 1 HP left on a big enemy, or a barrier's HP floor.
  it('1 real HP left on a big enemy keeps it on the field', () => {
    const { b, events } = stageBattle([[spec('x', 1e6 + 1)]], { policy: use('basic'), cycles: 1 })
    b.enemies.takeDamage('enemy1', 1e6)
    b.enemies.settle()
    expect(b.enemies.hp('enemy1')).toBe(1)
    expect(b.enemies.has('enemy1')).toBe(true)
    expect(events).toEqual([])
  })

  it.each([1, 10, 100, 37])('bounces that take exactly the HP of every enemy (%d each) clear the wave in that action', (hp) => {
    const { b, events } = stageBattle([[spec('x', hp), spec('y', hp), spec('z', hp)], [spec('w', 1e9)]], { policy: use('bounce'), cycles: 1 })
    b.run()
    expect(events.slice(0, 4)).toEqual(['defeated enemy1', 'defeated enemy2', 'defeated enemy3', 'wave 2: enemy4'])
  })

  it('a later attack in the same action does not hit an enemy already brought to 0 HP; the action\'s own later single hits on it are wasted', () => {
    // Single 2,000 on x (1,500): 500 wasted and x leaves; the AoE that follows hits only y (old engine: x too, 1,000 more wasted).
    const { b } = stageBattle([[spec('x', 1500), spec('y', 1200)]], { policy: use('killThenSweep'), cycles: 1 })
    const result = b.run()
    expect(result.stage!.enemies.find((e) => e.id === 'enemy1')!.defeatedAt).toBe(result.actions[0]!.at)
    expect(result.stage!.overkill).toBeCloseTo(500, 6)
    expect(b.enemies.hp('enemy2')).toBe(200)
  })

  it('counts the damage the attack\'s other parts deal an enemy before sharing out its bounce', () => {
    // AoE 1,000 each first: x (1,500) has 500 left, so it leaves after the first bounce hit (0.5 of it each);
    // y takes 1,000 + 9.5 x 1,000.
    const { b } = stageBattle([[spec('x', 1500), spec('y', 1e6)]], { policy: use('sweepAndBounce'), cycles: 1 })
    const result = b.run()
    expect(b.enemies.hp('enemy2')).toBeCloseTo(1e6 - 1000 - 9500, 6)
    expect(result.stage!.overkill).toBeCloseTo(0, 6)
  })

  it('a part aimed by name at an enemy already brought to 0 HP in this action is wasted, not re-aimed', () => {
    const { b } = stageBattle([[spec('x', 1500), spec('y', 1e6)]], { cycles: 1 })
    b.run()
    const before = b.enemies.hp('enemy2')
    b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 2, hit: 0, target: 'enemy1' }] })
    expect(b.enemies.inLimbo('enemy1')).toBe(true)
    b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, target: 'enemy1' }] })
    expect(b.enemies.hp('enemy2')).toBe(before)
  })

  it('a new action inside the one that brought the primary to 0 HP (a follow-up) aims at an enemy still standing', () => {
    const { b } = stageBattle([[spec('x', 1500), spec('y', 1200)]], { policy: use('killThenFollowUp'), cycles: 1 })
    const result = b.run()
    expect(b.enemies.hp('enemy2')).toBe(200)
    expect(result.stage!.overkill).toBeCloseTo(500, 6)
  })

  it('a Voracity-Corroded enemy at 0 HP that will revive stays on the field (HP lock): the same action\'s AoE still lands on it, wasted', () => {
    const { b } = stageBattle([[spec('x', 1500, { corrosion: L3 }), spec('y', 1200)]], { policy: use('killThenSweep'), cycles: 1 })
    const result = b.run()
    expect(result.stage!.overkill).toBeCloseTo(500 + 1000, 6)
    expect(b.enemies.isRevived('enemy1')).toBe(true)
    expect(b.enemies.ids).toEqual(['enemy1', 'enemy2'])
  })

  it('re-aims a part whose explicit target was defeated at the primary, and applies no debuff to a defeated enemy', () => {
    const { b } = stageBattle([[spec('x', 500), spec('y', 1e6)]], { policy: use('basic', { enemyTarget: 'enemy1' }), cycles: 1 })
    b.run()
    expect(b.enemies.has('enemy1')).toBe(false)
    const before = b.enemies.hp('enemy2')
    b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, target: 'enemy1' }] })
    expect(b.enemies.hp('enemy2')).toBe(before - 1000)
    b.applyDebuff({ id: 'test.debuff', target: 'enemy1', source: 'a' })
    expect(b.timeline.modifiers.has('enemy1', 'test.debuff')).toBe(false)
    expect(b.adjacentEnemies('enemy1')).toEqual([])
    expect(() => b.applyDebuff({ id: 'test.debuff', target: 'nobody', source: 'a' })).toThrow(/not an enemy/)
  })

  it('stops when every character is downed', () => {
    const { b } = stageBattle([[spec('x', 1e9, {}, { atk: 1e9, attacks: [STRIKE], pattern: [STRIKE], spd: 200 })]], { cycles: 5 })
    const result = b.run()
    expect(result.downed).toEqual(['a'])
    expect(b.timeline.now).toBeLessThan(150)
  })
})

// ---------------------------------------------------------------- targeting

describe('stage targeting', () => {
  const line = () => [
    spec('minion_big', 9000, { rank: 'minion' }),
    spec('elite_small', 3000),
    spec('elite_big', 4000),
    spec('boss', 2000, { rank: 'boss' }),
  ]

  it('highest-hp: boss first, then elites by current HP; sticky until defeated', () => {
    const { b } = stageBattle([line()])
    expect(b.primary).toBe('enemy4')
    b.enemies.takeDamage('enemy4', 1500)
    expect(b.primary).toBe('enemy4')
    b.enemies.takeDamage('enemy4', 500)
    b.enemies.settle()
    expect(b.primary).toBe('enemy3')
  })

  // Regression (2026-12-05): kits pass live field arrays to highestHpAmong; a kill in the same action can empty them
  // (Silver Wolf LV.999's loot box defeating the last enemies, then its Big Flipping Sword). On a stage that is "nobody left":
  // the primary, never a throw. Off a stage an empty list is still a caller bug.
  it('highestHpAmong with an empty list on a stage returns the primary instead of throwing', () => {
    const { b } = stageBattle([line()])
    const pricing = { attacker: 'a', ability: 'BASIC', hit: 0 }
    expect(b.highestHpAmong([], pricing)).toBe(b.primary)
  })

  it('lowest-hp-first and lowest-max-hp-first', () => {
    const low = stageBattle([line()], {}, { targeting: 'lowest-hp-first' }).b
    expect(low.primary).toBe('enemy4')
    const lowMax = stageBattle([line()], {}, { targeting: 'lowest-max-hp-first' }).b
    lowMax.enemies.takeDamage('enemy2', 2900)
    expect(lowMax.primary).toBe('enemy4')
    expect(lowMax.enemies.choose('lowest-hp-first')).toBe('enemy2')
    expect(lowMax.enemies.choose('highest-hp')).toBe('enemy4')
  })

  it("a rule's enemy_target picks the primary for its own action (a strategy, a unit id or a stage key) and the log records it", () => {
    const first = (target?: string) =>
      stageBattle([line()], { cycles: 1, policy: use('basic', target === undefined ? {} : { enemyTarget: target }) }).b.run().actions[0]!.target
    expect(first('elite_small')).toBe('enemy2')
    expect(first('enemy1')).toBe('enemy1')
    expect(first('lowest-max-hp-first')).toBe('enemy4')
    expect(first('lowest-hp-first')).toBe('enemy4')
    expect(first()).toBe('enemy4')
  })

  it('the override hits that enemy and ends with the action', () => {
    const { b } = stageBattle([line()], { cycles: 1, policy: use('basic', { enemyTarget: 'enemy2' }) })
    b.run()
    expect(b.enemies.hp('enemy2')).toBe(2000)
    expect(b.primary).toBe('enemy4')
  })

  it('rejects an enemy_target that can name nothing in the battle', () => {
    expect(() => stageBattle([line()], { policy: use('basic', { enemyTarget: 'nobody' }) })).toThrow(/enemy_target "nobody"/)
    expect(() => stageBattle([line()], { policy: use('basic', { enemyTarget: 'enemy9' }) })).toThrow(/enemy_target "enemy9"/)
  })

  // Survival-aware play (local fork 2026-12-18, framework job as-n2-calib round 2; DESIGN.md "Survival-aware play").
  describe('lowest-toughness-first', () => {
    // Toughness left (internal units): e1 300 (Fire-weak), e2 120 (Ice-weak only), e3 180 (Fire-weak), e4 boss 600 (Fire-weak).
    const toughLine = () => [
      spec('t300', 5000, {}, { toughness: 300 }),
      spec('t120', 5000, { weaknesses: ['Ice'] }, { toughness: 120 }),
      spec('t180', 5000, {}, { toughness: 180 }),
      spec('boss', 9000, { rank: 'boss' }, { toughness: 600 }),
    ]
    const ruleCost = (b: Battle) => (b as unknown as { breakCostFor: (u: string) => (e: string) => number }).breakCostFor('a')

    it("a rule aims at the enemy its actor is closest to breaking: least Toughness left among those weak to the actor's Type", () => {
      // The Fire striker cannot reduce t120 (not Fire-weak): t180 is the closest Break for it; the scenario-wide choice (no actor) takes t120.
      const { b } = stageBattle([toughLine()], { cycles: 1, policy: use('basic', { enemyTarget: 'lowest-toughness-first' }) })
      expect(b.enemies.choose('lowest-toughness-first')).toBe('enemy2')
      expect(b.run().actions[0]!.target).toBe('enemy3')
    })

    it('skips broken enemies and those under Toughness Protection; with nothing breakable it picks as highest-hp', () => {
      const { b } = stageBattle([toughLine()], { cycles: 1 })
      const pick = () => b.enemies.resolveTarget('lowest-toughness-first', ruleCost(b))
      expect(pick()).toBe('enemy3')
      b.enemies.reduceToughness('enemy3', 180)
      expect(b.enemies.isBroken('enemy3')).toBe(true)
      expect(pick()).toBe('enemy1')
      b.enemies.setToughnessProtection('enemy1', true)
      expect(pick()).toBe('enemy4')
      b.enemies.reduceToughness('enemy4', 600)
      // Left: e1 protected, e2 not Fire-weak, e3 and e4 broken: nothing breakable for this actor -> highest-hp (the boss).
      expect(pick()).toBe('enemy4')
    })
  })

  it('survival quantities: allies below 0, the lowest HP share, the fullest charge gauge (0 with no charge state)', () => {
    const { b } = stageBattle([[spec('x', 9000)]], { members: [striker('a'), striker('b')], cycles: 1 })
    const q = (path: string) => (b as unknown as { quantity: (p: string) => () => number })['quantity'](path)()
    expect(q('team.allies_below_zero')).toBe(0)
    expect(q('team.lowest_hp_share')).toBe(1)
    expect(q('battle.charge_gauge')).toBe(0)
    b.party.allowNegativeHp(1)
    // 1,000,000 Max HP each: a takes 1,250,000 -> -250,000 (-25%); b takes 400,000 -> 600,000 (60%).
    b.party.takeFixedDamage('a', 1_250_000, 'enemy1')
    b.party.takeFixedDamage('b', 400_000, 'enemy1')
    expect(q('team.allies_below_zero')).toBe(1)
    expect(q('team.lowest_hp_share')).toBeCloseTo(-0.25, 9)
    b.party.knockDown('a')
    expect(q('team.allies_below_zero')).toBe(0)
    expect(q('team.lowest_hp_share')).toBeCloseTo(0.6, 9)
  })

  it('a blast reaches the neighbours on the field only', () => {
    const { b } = stageBattle([[spec('l', 500), spec('m', 9000), spec('r', 5000)]], { policy: use('skill'), cycles: 2 })
    b.run()
    // Turn 1: blast on m (highest), l and r adjacent: l dies. Turn 2: blast on m, r adjacent only.
    expect(b.enemies.hp('enemy3')).toBe(3000)
    expect(b.enemies.hp('enemy2')).toBe(7000)
  })
})

// ---------------------------------------------------------------- per-enemy kernel requests and toughness

describe('each stage enemy is priced and broken as itself', () => {
  it('asks the kernel with that enemy\'s level, toughness, RES to the attacker\'s element, weakness, effect RES and the count on the field', () => {
    const { b, kernel } = stageBattle([[
      spec('weak', 5000, { weaknesses: ['Fire'], effectRes: 0.4 }, { level: 90, toughness: 600 }),
      spec('resist', 5000, { weaknesses: ['Ice'], res: { Fire: 0.4 } }),
    ]], { cycles: 1 })
    b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] })
    const byLevel = kernel.requests.map((r) => r.enemy)
    expect(byLevel).toContainEqual({ count: 2, level: 90, maxToughness: 600, resistance: 0.2, effectResistance: 0.4, elementalWeak: true, weaknessBroken: false })
    expect(byLevel).toContainEqual({ count: 2, level: 95, maxToughness: 300, resistance: 0.4, elementalWeak: false, weaknessBroken: false })
  })

  it('the kernel enemy count is the number standing in the wave, not the stage total', () => {
    const { b, kernel } = stageBattle([[spec('x', 5000), spec('y', 5000)], [spec('z', 5000)]], { cycles: 1 })
    b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    expect(kernel.requests.at(-1)!.enemy!.count).toBe(2)
  })

  it('removes toughness only from enemies weak to the attacker\'s element', () => {
    const { b } = stageBattle([[spec('weak', 1e9, { weaknesses: ['Fire'] }), spec('not', 1e9, { weaknesses: ['Ice'] })]], { cycles: 1 })
    b.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0, toughness: 30 }] })
    expect(b.enemies.toughness('enemy1')).toBe(270)
    expect(b.enemies.toughness('enemy2')).toBe(300)
    expect(b.isWeakTo('enemy2', 'Ice')).toBe(true)
  })

  it('an enemy attacks with its own ATK and level', () => {
    const { b } = stageBattle([[spec('x', 1e9, {}, { atk: 1000, level: 50, attacks: [STRIKE], pattern: [STRIKE] })]], { cycles: 1 })
    const hits: EngineEvents['allyHit'][] = []
    b.timeline.bus.on('allyHit', (e) => hits.push(e))
    b.run()
    // 1000 ATK x 100% x (1 - 1000 / (1000 + 200 + 500)).
    expect(hits[0]!.damage).toBeCloseTo(1000 * (1 - 1000 / 1700), 6)
  })
})

// ---------------------------------------------------------------- Aha's Big Help

describe("Aha's Big Help", () => {
  it('raises SPD, Max HP and DEF on the field and gives every request the five team buffs', () => {
    const { b, kernel } = stageBattle([[spec('x', 1e9)]], { cycles: 1 }, { bigHelp: true })
    expect(b.timeline.spd('a')).toBe(112)
    expect(b.party.get('a').maxHp).toBe(1_000_600)
    expect(b.party.get('a').def).toBe(1240)
    b.run()
    expect(kernel.requests[0]!.injectedBuffs).toEqual([
      { stat: 'ATK', value: 300, target: 'team', label: "Aha's Big Help" },
      { stat: 'DEF', value: 240, target: 'team', label: "Aha's Big Help" },
      { stat: 'HP', value: 600, target: 'team', label: "Aha's Big Help" },
      { stat: 'SPD', value: 12, target: 'team', label: "Aha's Big Help" },
      { stat: 'CRIT_DMG', value: 0.3, target: 'team', label: "Aha's Big Help" },
    ])
    const off = stageBattle([[spec('x', 1e9)]], { cycles: 1 })
    off.b.run()
    expect(off.kernel.requests[0]!.injectedBuffs).toBeUndefined()
    expect(off.b.timeline.spd('a')).toBe(100)
  })
})

// ---------------------------------------------------------------- Voracity Corrosion (Enemies directly)

function bareEnemies(waves: EnemySpec[][], targeting: TargetStrategy = 'highest-hp') {
  const timeline = new Timeline()
  const party = new Party(timeline.bus, () => timeline.now)
  party.add({ id: 'ally', position: 0, baseAggro: 4, maxHp: 1e9, def: 1000, maxEnergy: 100 })
  timeline.addUnit({ id: 'ally', baseSpd: 1 })
  const enemies = new Enemies(timeline, party, waves[0]![0]!.profile, 1, { waves, targeting })
  const events: string[] = []
  timeline.bus.on('enemyRevived', (e) => events.push(`revived ${Math.round(e.maxHp)}`))
  timeline.bus.on('enemyDefeated', (e) => events.push(`defeated ${e.enemy}`))
  return { timeline, enemies, events }
}

describe('Voracity Corrosion (decoded rules, level 3)', () => {
  // SWK-R2: the dust that moved Phainon MoC n3 (a revived Judge of Oblivion left 1.16e-10 HP of 7,258,991): `damageToFatal` divides by
  // (1 + p) and the hit takes hp - d - d x p, which can stop ~1e-17 x Max HP above 0.
  it.each([7_258_991, 672_129, 1234.567, 5000.3])('a revived enemy hit by exactly its damage to fatal is defeated (Max HP %d)', (hp) => {
    for (const share of [0.25, 1 / 3, 0.5, 0.7]) {
      const { enemies, events } = bareEnemies([[spec('x', hp, { corrosion: L3 })]])
      enemies.takeDamage('enemy1', hp)
      enemies.settle()
      // Revived at 0.8 x Max HP = H. 0.5 H removes all (0.5 H suppressed, < 60%): re-locked at 0.5 H. Then 0.05 H and 0.06 H (each
      // suppressing as much) leave 0.28 H with 0.61 H suppressed (>= 60%: the next killing blow defeats it).
      const h = enemies.maxHp('enemy1')
      enemies.takeDamage('enemy1', 0.5 * h)
      enemies.settle()
      enemies.takeDamage('enemy1', 0.05 * h)
      enemies.takeDamage('enemy1', 0.06 * h)
      expect(enemies.damageToFatal('enemy1', share)).toBeLessThan(Infinity)
      enemies.takeDamage('enemy1', enemies.damageToFatal('enemy1', share), share)
      expect(enemies.has('enemy1')).toBe(false)
      enemies.settle()
      expect(events.at(-1)).toBe('defeated enemy1')
    }
  })

  it('the first killing blow revives it after the action at Max HP x 0.8, full HP; the rest of that action is wasted', () => {
    const { enemies, events } = bareEnemies([[spec('x', 1000, { corrosion: L3 })]])
    enemies.takeDamage('enemy1', 1200)
    enemies.takeDamage('enemy1', 300)
    expect(enemies.overkill).toBe(500)
    enemies.settle()
    expect(events).toEqual(['revived 800'])
    expect(enemies.hp('enemy1')).toBe(800)
    expect(enemies.maxHp('enemy1')).toBe(800)
    expect(enemies.isRevived('enemy1')).toBe(true)
  })

  it('a multi-phase enemy revives at x1.44', () => {
    const { enemies, events } = bareEnemies([[spec('x', 1000, { corrosion: L3, maxPhase: 2 })]])
    enemies.takeDamage('enemy1', 1000)
    enemies.settle()
    expect(events).toEqual(['revived 1440'])
  })

  it('after the revive a hit of d removes d + min(d, HP/2) and suppresses the extra part (Elation: p 3, HP x 3/4)', () => {
    const { enemies } = bareEnemies([[spec('x', 1000, { corrosion: L3 })], [spec('y', 1000, { corrosion: L3 })]])
    enemies.takeDamage('enemy1', 1000)
    enemies.settle()
    enemies.takeDamage('enemy1', 100)
    expect(enemies.hp('enemy1')).toBe(600)
    expect(enemies.maxHp('enemy1')).toBe(700)
    // The cap: min(d x 1, HP_before x 1/2) = min(500, 300).
    enemies.takeDamage('enemy1', 500)
    expect(enemies.maxHp('enemy1')).toBe(400)
    expect(enemies.hp('enemy1')).toBe(-200)
    // Elation: p = 3.
    const elation = bareEnemies([[spec('x', 1000, { corrosion: L3 })]]).enemies
    elation.takeDamage('enemy1', 1000)
    elation.settle()
    elation.takeDamage('enemy1', 100, 1)
    expect(elation.hp('enemy1')).toBe(400)
    expect(elation.maxHp('enemy1')).toBe(500)
    elation.takeDamage('enemy1', 100, 0.5)
    // p = 2: extra min(200, 400 x 2/3); loss 300.
    expect(elation.hp('enemy1')).toBe(100)
  })

  it('below 60% suppression a killing blow re-locks and heals it to its unsuppressed Max HP; from 60% it dies', () => {
    const { enemies, events } = bareEnemies([[spec('x', 1000, { corrosion: L3 })]])
    enemies.takeDamage('enemy1', 1000)
    enemies.settle()
    // 800 HP: 400 of damage removes 800 (suppression 400 = 50% < 60%).
    enemies.takeDamage('enemy1', 400)
    expect(enemies.hp('enemy1')).toBe(0)
    enemies.settle()
    expect(events).toEqual(['revived 800', 'revived 400'])
    expect(enemies.hp('enemy1')).toBe(400)
    // 400 HP, 400 suppressed of 800: 80 more suppression reaches 60%.
    enemies.takeDamage('enemy1', 50)
    enemies.takeDamage('enemy1', 40)
    expect(enemies.hp('enemy1')).toBe(220)
    expect(enemies.maxHp('enemy1')).toBe(310)
    enemies.settle()
    expect(enemies.has('enemy1')).toBe(true)
    enemies.takeDamage('enemy1', 300)
    enemies.settle()
    expect(events.at(-1)).toBe('defeated enemy1')
    expect(enemies.report()[0]).toMatchObject({ revivedAt: 0, relocks: 1, hp: 0 })
  })

  it('an enemy without it dies at once', () => {
    const { enemies, events } = bareEnemies([[spec('x', 1000)]])
    enemies.takeDamage('enemy1', 1000)
    enemies.settle()
    expect(events).toEqual(['defeated enemy1'])
    expect(enemies.cleared).toBe(true)
  })
})

// ---------------------------------------------------------------- enemy turns from a stage file

describe('stage enemy turns: opening, conditional, extra actions, summons', () => {
  const pheasant = spec('pheasant', 100, { rank: 'minion', corrosion: L3, voracityPattern: [1, 0] })

  function turns(enemySpec: EnemySpec, n: number) {
    const { timeline, enemies } = bareEnemies([[enemySpec]])
    const used: string[] = []
    timeline.bus.on('enemyAttack', (e) => used.push(e.attack))
    for (let i = 0; i < n; i++) {
      const id = enemies.ids.find((x) => enemies.specOf(x).name === enemySpec.name)!
      const attack = enemies.nextAttack(id)
      used.push(`(${attack.id})`)
      enemies.takeTurn({ unit: id, serial: i + 1, index: i + 1, at: 0, cycle: 1 })
    }
    return { used, enemies }
  }

  it('uses the opening once, then the pattern; extra actions follow at once', () => {
    const boss = spec('boss', 1e6, { opening: [WAIT], extraActions: { strike: [SWEEP] } }, { attacks: [WAIT, STRIKE, SWEEP], pattern: [STRIKE] })
    expect(turns(boss, 3).used).toEqual(['(wait)', '(strike)', 'strike', 'sweep', '(strike)', 'strike', 'sweep'])
  })

  it('a summon turn brings its summons (count each, at most 5 on the field), Voracity on every other one; the conditional swaps when full', () => {
    const judge = spec('judge', 1e6, {
      rank: 'boss',
      summons: [{ spec: pheasant, count: 2 }],
      conditional: { call: { else: SWEEP, fieldBelow: MAX_FIELD } },
    }, { attacks: [SUMMON, SWEEP], pattern: [SUMMON] })
    const { used, enemies } = turns(judge, 3)
    expect(enemies.ids).toHaveLength(5)
    expect(used).toEqual(['(call)', '(call)', '(sweep)', 'sweep'])
    const corroded = enemies.ids.slice(1).map((id) => enemies.corrosionOf(id) !== undefined)
    expect(corroded).toEqual([true, false, true, false])
    expect(enemies.report()[1]).toMatchObject({ summoner: 'enemy1' })
  })

  it('never puts more than 5 enemies on the field', () => {
    const caller = spec('caller', 1e6, { summons: [{ spec: pheasant, count: 3 }] }, { attacks: [SUMMON], pattern: [SUMMON] })
    const { enemies } = turns(caller, 3)
    expect(enemies.ids).toHaveLength(MAX_FIELD)
  })

  it('summons leave with their summoner, and the wave is cleared without them', () => {
    const judge = spec('judge', 1000, { summons: [{ spec: pheasant, count: 2 }] }, { attacks: [SUMMON], pattern: [SUMMON] })
    const { enemies } = turns(judge, 1)
    expect(enemies.ids).toEqual(['enemy1', 'enemy2', 'enemy3'])
    enemies.takeDamage('enemy1', 1000)
    enemies.settle()
    expect(enemies.ids).toEqual([])
    expect(enemies.cleared).toBe(true)
  })
})

describe('Elation DMG on a corroded enemy', () => {
  it('a hit the kernel tags as Elation DMG removes at the Elation rate', () => {
    const corroded = spec('x', 1000, { corrosion: L3 })
    const { b } = stageBattle([[corroded]], { cycles: 1 })
    b.enemies.takeDamage('enemy1', 1000)
    b.enemies.settle()
    b.member('a').instance.actions.elation!.use()
    // 800 HP, 1,000 of Elation: extra min(3,000, 800 x 3/4) = 600 (75% suppressed, past 60%): 1,600 removed, so it is defeated.
    expect(b.enemies.has('enemy1')).toBe(false)
    // The same hit priced as non-Elation: extra min(1,000, 400) = 400 (50%): re-locked at 400.
    const plain = stageBattle([[spec('x', 1000, { corrosion: L3 })]], { cycles: 1 }).b
    plain.enemies.takeDamage('enemy1', 1000)
    plain.enemies.settle()
    plain.member('a').instance.actions.basic!.use()
    expect(plain.enemies.hp('enemy1')).toBe(400)
  })
})
