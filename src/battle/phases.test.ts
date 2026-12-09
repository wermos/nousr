import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { EnemyPhase, PhaseEntry } from '../stage/stage'
import { VORACITY_PARAMS } from '../stage/stage'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import { phaseMaxHps } from './enemies'
import type { EnemySpec } from './enemies'

// Boss phases (EnemySpec.phases, src/stage/stage.ts EnemyPhase): the generic, data-driven phase change in Enemies.settle.

const STRIKE: EnemyAttack = { id: 'strike', target: 'single', multiplier: 1, adjacentMultiplier: 0, hits: 1, energy: 10 }
const SLAM: EnemyAttack = { id: 'slam', target: 'aoe', multiplier: 2, adjacentMultiplier: 0, hits: 1, energy: 10 }
const ROAR: EnemyAttack = { id: 'roar', target: 'aoe', multiplier: 5, adjacentMultiplier: 0, hits: 1, energy: 20 }
const SUMMON: EnemyAttack = { id: 'call', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'summon' }

function profile(id: string, hp: number, over: Partial<EnemyProfile> = {}): EnemyProfile {
  return { id, level: 95, atk: 100, spd: 100, hp, toughness: 300, res: 0.2, controlRes: 0, attacks: [STRIKE], pattern: [STRIKE], ...over }
}

const entry = (over: Partial<PhaseEntry> = {}): PhaseEntry => ({ trigger: 'hp-zero', dispel: false, killSummons: false, actions: [], ...over })
const phase = (over: Partial<EnemyPhase> = {}): EnemyPhase => ({ hpRatio: 1, opening: [], pattern: [STRIKE], acts: true, ...over })

/** A two-phase boss: phase 2 has `p2` (Max HP ratio, pattern, entry...). */
function boss(hp: number, p2: Partial<EnemyPhase> = {}, over: Partial<EnemySpec> = {}, p1: Partial<EnemyPhase> = {}, prof: Partial<EnemyProfile> = {}): EnemySpec {
  return {
    profile: profile('boss', hp, prof),
    name: 'boss',
    weaknesses: ['Fire'],
    rank: 'boss',
    maxPhase: 2,
    phases: [phase(p1), phase({ enter: entry(), ...p2 })],
    ...over,
  }
}

/** A Fire character: Basic 100% single, 30 toughness; 1,000 damage per 100%. */
const Striker: Kit = {
  characterId: 'striker',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => {
          battle.gainSkillPoints(1)
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] })
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const kernel: DamageKernel = {
  actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 0 }] }),
}

const member: MemberSetup = {
  key: 'a',
  kit: Striker,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
  kernel: {
    unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
}

function battle(waves: EnemySpec[][], over: Partial<BattleSetup> = {}) {
  const b = new Battle({
    members: [member],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: waves[0]![0]!.profile,
    enemyCount: waves.flat().length,
    weaknesses: ['Fire'],
    cycles: 12,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'phases', waves, targeting: 'highest-hp' },
    ...over,
  })
  const events: string[] = []
  b.timeline.bus.on('enemyPhaseChanged', (e) => events.push(`phase ${e.enemy} ${e.phase} ${Math.round(e.maxHp)} @${Math.round(e.at)}`))
  b.timeline.bus.on('enemyDefeated', (e) => events.push(`defeated ${e.enemy} @${Math.round(e.at)}`))
  b.timeline.bus.on('enemyRevived', (e) => events.push(`revived ${e.enemy} ${Math.round(e.maxHp)} @${Math.round(e.at)}`))
  b.timeline.bus.on('enemyAttack', (e) => events.push(`${e.enemy} ${e.attack} @${Math.round(b.timeline.now)}`))
  return { b, events }
}

describe('boss phases: the next phase at 0 HP (generic, from the stage data)', () => {
  it('does not die at 0 HP before its last phase: after the action it enters phase 2 with Max HP x ratio at full HP', () => {
    // Striker hits 1,000 at AV 100, 200, ... The boss (SPD 1: never acts) has 2,500 HP, phase 2 x2 = 5,000.
    const { b, events } = battle([[boss(2500, { hpRatio: 2 }, {}, {}, { spd: 1 })]])
    const result = b.run()
    expect(events.filter((e) => !e.includes('strike'))).toEqual(['phase enemy1 2 5000 @300', 'defeated enemy1 @800'])
    expect(result.stage).toMatchObject({ cleared: true, clearedAt: 800 })
    expect(result.stage!.enemies[0]).toMatchObject({ phase: 2, maxHp: 5000, hp: 0 })
    // The 3rd hit's 500 past 0 HP is wasted, as for a death.
    expect(result.stage!.overkill).toBeCloseTo(500, 9)
  })

  it('refills the toughness bar and ends a Weakness Break on the change', () => {
    const { b } = battle([[boss(2500, {}, {}, {}, { spd: 1, toughness: 60 })]], { cycles: 3 })
    b.run()
    // Two Basics (30 each) broke it in phase 1; the 3rd (AV 300, the last in 3 cycles) took phase 1's HP to 0: a full, unbroken bar.
    expect(b.enemies.phaseOf('enemy1')).toBe(2)
    expect(b.enemies.isBroken('enemy1')).toBe(false)
    expect(b.enemies.toughness('enemy1')).toBe(60)
  })

  it('refills to the phase\'s toughness bar (stanceRatio, PhaseStanceRatio) and gives the kernel that bar for Break DMG', () => {
    // Listed bar 60, phase 2 x1.75 = 105: three Basics (30 each) after the change leave 15 of it, not a break at the 2nd.
    const seen: number[] = []
    const spy: DamageKernel = { actionDamage: (req) => { seen.push(req.enemy?.maxToughness ?? Number.NaN); return kernel.actionDamage(req) } }
    const { b } = battle([[boss(2500, { stanceRatio: 1.75, hpRatio: 2 }, {}, {}, { spd: 1, toughness: 60 })]], { cycles: 6, kernel: spy })
    expect(b.enemies.maxToughness('enemy1')).toBe(60)
    b.run()
    expect(b.enemies.phaseOf('enemy1')).toBe(2)
    expect(b.enemies.maxToughness('enemy1')).toBeCloseTo(105, 9)
    // Hits 4-6 (AV 400-600) land in phase 2: 105 - 3 x 30 = 15 left, unbroken.
    expect(b.enemies.isBroken('enemy1')).toBe(false)
    expect(b.enemies.toughness('enemy1')).toBeCloseTo(15, 9)
    // The kernel saw the listed bar in phase 1 and the phase's bar after the change.
    expect(seen[0]).toBe(60)
    expect(seen.at(-1)).toBeCloseTo(105, 9)
  })

  it('restarts its turns on the new phase\'s opening and pattern', () => {
    // Boss SPD 100 (the ally first on ties): turns at AV 100, 200, ... Phase 1 (2,000 HP) ends with the ally's 2nd Basic at AV 200,
    // so the boss's AV-200 turn is phase 2's first: the opening roar, then slam repeating (phase 2 has 6,000 HP).
    const { b, events } = battle([[boss(2000, { hpRatio: 3, opening: [ROAR], pattern: [SLAM] }, {}, { pattern: [STRIKE, SLAM] })]], { cycles: 5 })
    b.run()
    expect(events.filter((e) => e.startsWith('enemy1 ')).map((e) => e.split(' ')[1])).toEqual(['strike', 'roar', 'slam', 'slam', 'slam'])
  })

  it('actionDelay 0: it acts at once after the change; without it, its gauge is kept', () => {
    // Boss SPD 80: its turns at AV 125, 250, ... Phase 1 ends at AV 300 (3 Basics).
    const fast = battle([[boss(2500, { enter: entry({ actionDelay: 0 }) }, {}, {}, { spd: 80 })]], { cycles: 4 })
    fast.b.run()
    const kept = battle([[boss(2500, {}, {}, {}, { spd: 80 })]], { cycles: 4 })
    kept.b.run()
    const at = (ev: string[]) => ev.filter((e) => e.startsWith('enemy1 strike')).map((e) => Number(e.split('@')[1]))
    expect(at(fast.events)).toEqual([125, 250, 300, 425])
    expect(at(kept.events)).toEqual([125, 250, 375])
  })

  it('a phase without actions takes no turns (off the action order); the next phase brings it back', () => {
    // Phase 1: no actions (Yabuli's ceremony). Phase 2: acts at once, then every 100 AV.
    const { b, events } = battle([[boss(2000, { hpRatio: 5, enter: entry({ actionDelay: 0 }) }, {}, { pattern: [], acts: false })]], { cycles: 4 })
    const turns: number[] = []
    b.timeline.bus.on('turnStart', (t) => { if (t.unit === 'enemy1') turns.push(Math.round(t.at)) })
    expect(b.timeline.isSuspended('enemy1')).toBe(true)
    b.run()
    // No turn at all in phase 1 (AV 100 would be its first), not even an idle one.
    expect(turns).toEqual([200, 300, 400])
    expect(events.filter((e) => e.startsWith('enemy1 ')).map((e) => Number(e.split('@')[1]))).toEqual([200, 300, 400])
  })

  it('uses the skills the change inserts at once, before its next turn', () => {
    const { b, events } = battle([[boss(2500, { enter: entry({ actions: [ROAR] }) }, {}, {}, { spd: 1 })]], { cycles: 4 })
    b.run()
    expect(events).toContain('enemy1 roar @300')
    expect(events.indexOf('phase enemy1 2 2500 @300')).toBeLessThan(events.indexOf('enemy1 roar @300'))
  })

  it('dispel: the debuffs on it are removed; its other modifiers stay', () => {
    const run = (dispel: boolean) => {
      const { b } = battle([[boss(2500, { enter: entry({ dispel }) }, {}, {}, { spd: 1 })]], { cycles: 1 })
      b.run()
      b.applyDebuff({ id: 'test.shred', target: 'enemy1', source: 'a' })
      b.timeline.modifiers.apply({ id: 'test.mark', target: 'enemy1', source: 'a' })
      const dispelled: string[] = []
      b.timeline.bus.on('enemyDebuffsDispelled', (e) => dispelled.push(e.enemy))
      b.enemies.takeDamage('enemy1', 2500)
      b.enemies.settle()
      return [b.timeline.modifiers.has('enemy1', 'test.shred'), b.timeline.modifiers.has('enemy1', 'test.mark'), dispelled]
    }
    // The event tells kits that keep a debuff as their own state (Anaxa's implants; j3-wave2-decode, 2026-12-09).
    expect(run(true)).toEqual([false, true, ['enemy1']])
    expect(run(false)).toEqual([true, true, []])
  })

  it('killSummons: its summons are defeated at the change (a ForceKill, no Voracity revive)', () => {
    const add: EnemySpec = { profile: profile('add', 1e6, { spd: 1 }), name: 'add', weaknesses: ['Fire'], rank: 'minion', corrosion: { level: 3, ...VORACITY_PARAMS[3] } }
    const run = (killSummons: boolean) => {
      // Boss SPD 101: one turn (a summon of 2) in the first 150 AV.
      const { b, events } = battle([[boss(1e9, { enter: entry({ killSummons }) }, { summons: [{ spec: add, count: 2 }] }, { pattern: [SUMMON] }, { spd: 101 })]], { cycles: 1 })
      b.run()
      expect(b.enemies.ids).toHaveLength(3)
      b.enemies.takeDamage('enemy1', 1e9)
      b.enemies.settle()
      return { field: [...b.enemies.ids], events: events.filter((e) => e.startsWith('defeated') || e.startsWith('revived')).map((e) => e.split(' @')[0]) }
    }
    expect(run(true)).toEqual({ field: ['enemy1'], events: ['defeated enemy2', 'defeated enemy3'] })
    expect(run(false).field).toHaveLength(3)
  })

  it('Voracity Corrosion works in the last phase only: phase 1 at 0 HP changes phase, phase 2 at 0 HP revives (x p5)', () => {
    const c = { level: 3 as const, ...VORACITY_PARAMS[3] }
    const { b, events } = battle([[boss(2000, {}, { corrosion: c }, {}, { spd: 1 })]], { cycles: 5 })
    b.run()
    expect(events.filter((e) => !e.includes('strike'))).toEqual(['phase enemy1 2 2000 @200', `revived enemy1 ${Math.round(2000 * c.reviveMultiPhase)} @400`])
  })

  it('without phases a phaseRefill enemy keeps the old behaviour (listed HP each phase, pattern continues)', () => {
    const legacy: EnemySpec = { profile: profile('old', 2000, { spd: 100, pattern: [STRIKE, SLAM] }), name: 'old', weaknesses: ['Fire'], rank: 'boss', maxPhase: 2, phaseRefill: true }
    const { b, events } = battle([[legacy]], { cycles: 5 })
    b.run()
    expect(events.filter((e) => e.startsWith('enemy1 ')).map((e) => e.split(' ')[1])).toEqual(['strike', 'slam', 'strike'])
    expect(b.enemies.report()[0]).toMatchObject({ phase: 2 })
  })

  it('with phases, phaseRefill is not read: after its last listed phase it dies (an AS boss carries both)', () => {
    const both = boss(1000, {}, { phaseRefill: true, maxPhase: 3 }, {}, { spd: 1 })
    const { b, events } = battle([[both]], { cycles: 4 })
    b.run()
    expect(events.filter((e) => !e.includes('strike'))).toEqual(['phase enemy1 2 1000 @100', 'defeated enemy1 @200'])
  })

  it('phaseMaxHps: each phase\'s Max HP (phases), the listed HP per phase (phaseRefill), or the listed HP once', () => {
    expect(phaseMaxHps(boss(1000, { hpRatio: 2 }))).toEqual([1000, 2000])
    expect(phaseMaxHps({ profile: profile('x', 1000), name: 'x', maxPhase: 2, phaseRefill: true })).toEqual([1000, 1000])
    expect(phaseMaxHps({ profile: profile('x', 1000), name: 'x', maxPhase: 2 })).toEqual([1000])
  })
})
