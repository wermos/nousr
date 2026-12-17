import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { loadStage } from '../stage/stage'
import { Battle } from './battle'
import type { MemberSetup } from './battle'
import { type DeathRiskTrace, DeathRiskRecorder, mulberry32, simulateDeathRisk, type TraceAttack, type TraceStep, type TraceUnit, wilson } from './deathRisk'
import type { EnemySpec } from './enemies'
import { EventBus, type EngineEvents } from '../engine/events'
import { Party } from './party'

// Death risk (framework ledger 68): the expected-value run's enemy attacks replayed with random targets.

const unit = (id: string, hp: number, maxHp = hp): TraceUnit => ({ unit: id, kind: 'character', maxHp, hp })

/** An attack step: `per` = one hit's damage to each ally (main; adjacent = `adjacent` x main); aggro per ally, left to right. */
function attack(
  target: TraceAttack['target'],
  per: Record<string, number>,
  aggro: Record<string, number> = {},
  over: Partial<TraceAttack> = {},
  adjacent = 1,
): TraceAttack {
  return {
    type: 'attack',
    at: 10,
    cycle: 1,
    wave: 1,
    enemy: 'enemy1',
    enemyName: 'boss',
    attack: 'skill',
    target,
    hits: 1,
    allies: Object.entries(per).map(([u, dmg], i) => ({ unit: u, position: i, aggro: aggro[u] ?? 1, main: dmg, adjacent: dmg * adjacent, mainExtra: 0, maxHp: 1e9 })),
    ...over,
  }
}

const trace = (units: TraceUnit[], steps: TraceStep[]): DeathRiskTrace => ({ units, steps, notes: [] })
const run = (t: DeathRiskTrace, trials = 20000, over: { seed?: number, bounce?: 'aggro' | 'uniform' } = {}) =>
  simulateDeathRisk(t, { trials, seed: over.seed ?? 7, ...(over.bounce !== undefined && { bounce: over.bounce }) })
const pDown = (r: ReturnType<typeof run>, u: string) => r.units.find((x) => x.unit === u)!.pDowned
const lowest = (r: ReturnType<typeof run>, u: string) => r.units.find((x) => x.unit === u)!.meanLowestHp

describe('simulateDeathRisk: targets', () => {
  it('a single-target hit picks its target by aggro share', () => {
    // a: 3 aggro, dies to one hit; b: 1 aggro, survives. P(a downed) = 3/4.
    const r = run(trace([unit('a', 100), unit('b', 1000)], [attack('single', { a: 150, b: 150 }, { a: 3, b: 1 })]))
    expect(pDown(r, 'a')).toBeCloseTo(0.75, 1)
    expect(Math.abs(pDown(r, 'a') - 0.75)).toBeLessThan(0.015)
    expect(pDown(r, 'b')).toBe(0)
    expect(r.noneDowned.p).toBeCloseTo(0.25, 1)
    expect(r.downs).toEqual([expect.objectContaining({ unit: 'a', step: 0, enemyName: 'boss', attack: 'skill' })])
  })

  it('a downed ally leaves later draws', () => {
    // Two hits of 100 on a (100 HP) and b (150 HP), equal aggro. a first: b takes the second (survives at 50). b first: the second
    // downs whoever it picks. P(a) = 1/2 + 1/4, P(b) = 1/4, never both, never neither.
    const hit = attack('single', { a: 100, b: 100 })
    const r = run(trace([unit('a', 100), unit('b', 150)], [hit, { ...hit, at: 20 }]))
    expect(Math.abs(pDown(r, 'a') - 0.75)).toBeLessThan(0.015)
    expect(Math.abs(pDown(r, 'b') - 0.25)).toBeLessThan(0.015)
    expect(r.noneDowned.p).toBe(0)
  })

  it('a forced target (taunt) takes the hit while it stands, then aggro decides', () => {
    const hit = attack('single', { a: 100, b: 100 }, {}, { forced: 'b' })
    const r = run(trace([unit('a', 1000), unit('b', 100)], [hit, { ...hit, at: 20 }]), 2000)
    expect(pDown(r, 'b')).toBe(1)
    expect(lowest(r, 'a')).toBe(900)
  })

  it('a blast hits the allies next to its main target in the line as it stands in the trial', () => {
    // l m r. m is downed by a forced hit; a blast forced on l then has r next to it.
    const kill = attack('single', { l: 1, m: 100, r: 1 }, {}, { forced: 'm' })
    const blast = attack('blast', { l: 10, m: 10, r: 10 }, {}, { forced: 'l', at: 20 }, 3)
    const r = run(trace([unit('l', 100), unit('m', 100), unit('r', 100)], [kill, blast]), 500)
    expect(pDown(r, 'm')).toBe(1)
    expect(lowest(r, 'l')).toBe(90)
    expect(lowest(r, 'r')).toBe(70)
  })

  it('a blast\'s main target is drawn by aggro and its neighbours take the adjacent hit', () => {
    // a b c, the main hit downs anyone, the adjacent hit does not. b (aggro 2 of 4) is the main target half the time.
    const r = run(trace([unit('a', 100), unit('b', 100), unit('c', 100)], [attack('blast', { a: 100, b: 100, c: 100 }, { a: 1, b: 2, c: 1 }, {}, 0.5)]))
    expect(Math.abs(pDown(r, 'b') - 0.5)).toBeLessThan(0.015)
    expect(Math.abs(pDown(r, 'a') - 0.25)).toBeLessThan(0.015)
    expect(r.noneDowned.p).toBe(0)
  })

  it("a sweep hits the allies at its end of the line (the enemy's left = the team's last slots, seen in game), every trial", () => {
    const units = ['p', 'q', 'r', 's'].map((u) => unit(u, 100))
    const per = { p: 100, q: 100, r: 100, s: 100 }
    const left = run(trace(units, [attack('blast', per, {}, { sweep: { from: 'left', count: 3 } })]), 200)
    expect(['p', 'q', 'r', 's'].map((u) => pDown(left, u))).toEqual([0, 1, 1, 1])
    const right = run(trace(units, [attack('blast', per, {}, { sweep: { from: 'right', count: 3 } })]), 200)
    expect(['p', 'q', 'r', 's'].map((u) => pDown(right, u))).toEqual([1, 1, 1, 0])
  })

  it('a sweep skips downed allies: the next ones in the line move up', () => {
    const units = ['p', 'q', 'r', 's'].map((u) => unit(u, 100))
    const kill = attack('single', { p: 0, q: 0, r: 0, s: 100 }, {}, { forced: 's' })
    const sweep = attack('blast', { p: 50, q: 50, r: 50, s: 50 }, {}, { sweep: { from: 'left', count: 3 }, at: 20 })
    const r = run(trace(units, [kill, sweep]), 200)
    expect(['p', 'q', 'r'].map((u) => lowest(r, u))).toEqual([50, 50, 50])
  })

  it('bounce hits each pick a target: by aggro by default, alike with bounce uniform', () => {
    const t = trace([unit('a', 1), unit('b', 1e6)], [attack('bounce', { a: 5, b: 5 }, { a: 1, b: 9 })])
    expect(Math.abs(pDown(run(t), 'a') - 0.1)).toBeLessThan(0.01)
    const uniform = run(t, 20000, { bounce: 'uniform' })
    expect(uniform.bounce).toBe('uniform')
    expect(Math.abs(pDown(uniform, 'a') - 0.5)).toBeLessThan(0.015)
  })

  it('a bounce of n hits lands n times; a fractional count adds one more with that chance', () => {
    const t = (hits: number) => trace([unit('a', 1e6)], [attack('bounce', { a: 10 }, {}, { hits })])
    expect(lowest(run(t(9), 50), 'a')).toBe(1e6 - 90)
    expect(Math.abs(lowest(run(t(2.5)), 'a') - (1e6 - 25))).toBeLessThan(0.2)
  })

  it('an AoE hits everyone standing; random targets hits that many different allies; a main target takes the extra', () => {
    const units = ['a', 'b', 'c', 'd'].map((u) => unit(u, 100))
    const all = run(trace(units, [attack('aoe', { a: 100, b: 100, c: 100, d: 100 })]), 100)
    expect(all.units.map((u) => u.pDowned)).toEqual([1, 1, 1, 1])
    const two = run(trace(units, [attack('aoe', { a: 100, b: 100, c: 100, d: 100 }, {}, { randomTargets: 2 })]))
    expect(two.units.reduce((s, u) => s + u.pDowned, 0)).toBeCloseTo(2, 5)
    expect(Math.abs(pDown(two, 'a') - 0.5)).toBeLessThan(0.015)
    const main = attack('aoe', { a: 10, b: 10 }, { a: 3, b: 1 })
    main.allies = main.allies.map((x) => ({ ...x, mainExtra: 95 }))
    const m = run(trace([unit('a', 100), unit('b', 100)], [main]))
    expect(Math.abs(pDown(m, 'a') - 0.75)).toBeLessThan(0.015)
    expect(pDown(m, 'a') + pDown(m, 'b')).toBeCloseTo(1, 5)
  })
})

describe('simulateDeathRisk: HP, heals, shields', () => {
  it('a heal is capped at Max HP and lost on a downed ally', () => {
    const hit = (n: number, at: number) => attack('single', { a: n }, {}, { at })
    const capped = run(trace([unit('a', 100)], [hit(80, 1), { type: 'heal', at: 2, unit: 'a', amount: 1000, maxHp: 100 }, hit(150, 3)]), 50)
    expect(pDown(capped, 'a')).toBe(1)
    const saved = run(trace([unit('a', 100)], [hit(80, 1), { type: 'heal', at: 2, unit: 'a', amount: 60, maxHp: 100 }, hit(70, 3)]), 50)
    expect(pDown(saved, 'a')).toBe(0)
    expect(lowest(saved, 'a')).toBe(10)
    const late = run(trace([unit('a', 100)], [hit(100, 1), { type: 'heal', at: 2, unit: 'a', amount: 60, maxHp: 100 }]), 50)
    expect(lowest(late, 'a')).toBe(0)
    expect(late.units[0]!.meanLowestHp).toBe(0)
  })

  it('shields absorb up to the largest and all lose the hit; a removed shield absorbs nothing', () => {
    const hit = attack('single', { a: 120 }, {}, { at: 3 })
    const steps: TraceStep[] = [
      { type: 'shield', at: 1, unit: 'a', key: 'x', amount: 50 },
      { type: 'shield', at: 2, unit: 'a', key: 'y', amount: 30 },
      hit,
    ]
    const r = run(trace([unit('a', 100)], steps), 50)
    expect(lowest(r, 'a')).toBe(30)
    const removed = run(trace([unit('a', 100)], [steps[0]!, { type: 'shield', at: 2, unit: 'a', key: 'x', amount: 0 }, hit]), 50)
    expect(pDown(removed, 'a')).toBe(1)
  })

  // Atrophy DMG (job as-n2-calib): the planned hit's fixed part (`mainFixed`) passes shields; the rest is absorbed as before.
  it('a hit\'s fixed part passes shields', () => {
    const hit = attack('single', { a: 120 }, {}, { at: 3 })
    hit.allies[0]!.mainFixed = 80
    const r = run(trace([unit('a', 100)], [{ type: 'shield', at: 1, unit: 'a', key: 'x', amount: 50 }, hit]), 50)
    // 40 on the 50 shield (absorbed), 80 fixed off HP: 20 left.
    expect(lowest(r, 'a')).toBe(20)
  })

  it('HP lost outside an attack is replayed as it was; HP an ally spends stops at 1', () => {
    const dot = run(trace([unit('a', 100)], [{ type: 'loss', at: 1, unit: 'a', amount: 100, cause: 'damage' }]), 20)
    expect(pDown(dot, 'a')).toBe(1)
    expect(dot.downs[0]).toEqual(expect.objectContaining({ unit: 'a', step: 0, attack: 'loss' }))
    const spent = run(trace([unit('a', 100)], [{ type: 'loss', at: 1, unit: 'a', amount: 500, cause: 'consume' }]), 20)
    expect(pDown(spent, 'a')).toBe(0)
    expect(lowest(spent, 'a')).toBe(1)
  })

  it('negative HP allowed (a negative-hp stage, AS 3023 node 2): DMG takes HP to the floor and downs no one (review DR-1)', () => {
    // 1,500 DMG on 1,000 HP: downed without the floor; with -100% Max HP allowed it stops at -1,000 and stays up. A DoT the same.
    const base = attack('single', { a: 1500 })
    const hit = { ...base, allies: base.allies.map((x) => ({ ...x, maxHp: 1000 })) }
    expect(pDown(run(trace([unit('a', 1000)], [hit]), 20), 'a')).toBe(1)
    const floored = run(trace([unit('a', 1000)], [{ ...hit, negativeHpFloor: 1 }, { ...hit, at: 20, negativeHpFloor: 1 }]), 20)
    expect(pDown(floored, 'a')).toBe(0)
    expect(lowest(floored, 'a')).toBe(-1000)
    const dot = run(trace([unit('a', 100)], [{ type: 'loss', at: 1, unit: 'a', amount: 150, cause: 'damage', negativeHpFloor: 1 }]), 20)
    expect([pDown(dot, 'a'), lowest(dot, 'a')]).toEqual([0, -50])
  })

  it('a redirect moves its share to the receiver before the hit lands', () => {
    const hit = attack('single', { a: 200, f: 200 }, {}, { forced: 'a' })
    hit.allies[0]!.redirects = [{ to: 'f', share: 0.65, factor: 0.5 }]
    const r = run(trace([unit('a', 100), unit('f', 1000)], [hit]), 50)
    expect(pDown(r, 'a')).toBe(0)
    expect(lowest(r, 'a')).toBeCloseTo(30, 9)
    expect(lowest(r, 'f')).toBeCloseTo(1000 - 65, 9)
  })

  it('memosprites do not count for "no character downed"', () => {
    const r = run(trace([unit('a', 1000), { unit: 'm', kind: 'memosprite', maxHp: 10, hp: 10 }], [attack('aoe', { a: 10, m: 10 })]), 50)
    expect(pDown(r, 'm')).toBe(1)
    expect(r.noneDowned.p).toBe(1)
  })
})

describe('simulateDeathRisk: reproducibility and statistics', () => {
  const t = trace([unit('a', 100), unit('b', 100)], [attack('single', { a: 100, b: 100 }), attack('single', { a: 60, b: 60 }, {}, { at: 20 })])

  it('the same seed gives the same report; another seed another sample', () => {
    expect(run(t, 3000, { seed: 3 })).toEqual(run(t, 3000, { seed: 3 }))
    expect(run(t, 3000, { seed: 3 }).units[0]!.pDowned).not.toBe(run(t, 3000, { seed: 4 }).units[0]!.pDowned)
  })

  it('the interval is a 95% Wilson interval around the share', () => {
    expect(wilson(50, 100).low).toBeCloseTo(0.4038, 3)
    expect(wilson(50, 100).high).toBeCloseTo(0.5962, 3)
    expect(wilson(0, 10).low).toBe(0)
    const r = run(trace([unit('a', 100), unit('b', 1000)], [attack('single', { a: 100, b: 100 })]), 4000)
    expect(Math.abs(r.noneDowned.p - 0.5)).toBeLessThan(0.03)
    expect(r.noneDowned).toEqual(expect.objectContaining(wilson(Math.round(r.noneDowned.p * 4000), 4000)))
    expect(r.noneDowned.low).toBeLessThan(r.noneDowned.p)
    expect(r.noneDowned.high).toBeGreaterThan(r.noneDowned.p)
  })

  it('mulberry32 gives numbers in [0, 1)', () => {
    const rng = mulberry32(1)
    const xs = Array.from({ length: 1000 }, rng)
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...xs)).toBeLessThan(1)
    expect(Math.abs(xs.reduce((s, x) => s + x, 0) / 1000 - 0.5)).toBeLessThan(0.05)
  })

  it('rejects a trial count that is not a positive whole number', () => {
    expect(() => run(t, 0)).toThrow(/trials/)
    expect(() => run(t, 1.5)).toThrow(/trials/)
  })
})

// ---------------------------------------------------------------- the recorder on a real battle

const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1, scaling: 1 }], BREAK: [{ damage: 0 }] }) }

const idle: Kit = {
  characterId: 'idle',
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
          if (self.key === 'b') battle.party.heal('b', 5000, 'b')
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const member = (key: string, path: Kit['path'], def = 0): MemberSetup => ({
  key,
  kit: { ...idle, path },
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1000, def, baseSpd: 100 },
  kernel: {
    unit: { characterId: 'idle', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

function recorded(attacks: EnemyAttack[], members: MemberSetup[]): { b: Battle, t: DeathRiskTrace } {
  const profile: EnemyProfile = { id: 'boss', level: 95, atk: 100, spd: 150, hp: 1e12, toughness: 600, res: 0.2, controlRes: 0, attacks, pattern: attacks }
  const spec: EnemySpec = { profile, name: 'the-boss', weaknesses: ['Fire'], rank: 'boss' }
  const b = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'risk', waves: [[spec]], targeting: 'highest-hp' },
  })
  const rec = new DeathRiskRecorder(b)
  b.run()
  return { b, t: rec.trace() }
}

const atk = (id: string, over: Partial<EnemyAttack> = {}): EnemyAttack => ({ id, target: 'single', multiplier: 1, adjacentMultiplier: 0, hits: 1, energy: 0, ...over })

describe('DeathRiskRecorder', () => {
  it('records each enemy attack with one hit per ally after DEF and aggro, and leaves the battle\'s numbers alone', () => {
    const members = [member('a', 'Hunt'), member('b', 'Preservation', 1150)]
    const { b, t } = recorded([atk('blast', { target: 'blast', multiplier: 2, adjacentMultiplier: 1 })], members)
    const attacks = t.steps.filter((s): s is TraceAttack => s.type === 'attack')
    expect(attacks.length).toBeGreaterThan(0)
    const first = attacks[0]!
    expect(first).toEqual(expect.objectContaining({ enemy: 'enemy1', enemyName: 'the-boss', attack: 'blast', target: 'blast', wave: 1, cycle: 1 }))
    const def = 1 - 1150 / (1150 + 200 + 950)
    expect(first.allies.map((x) => x.unit)).toEqual(['a', 'b'])
    expect(first.allies[0]).toEqual(expect.objectContaining({ aggro: 3, main: 200, adjacent: 100, mainExtra: 0, position: 0, maxHp: 1000 }))
    expect(first.allies[1]!.aggro).toBe(6)
    expect(first.allies[1]!.main).toBeCloseTo(200 * def, 9)
    expect(first.allies[1]!.adjacent).toBeCloseTo(100 * def, 9)
    // The expected-value HP after the first attack: a takes 200 x 3/9 + 100 x 6/9 (the adjacent hit when b is the main target).
    expect(t.units).toEqual([{ unit: 'a', kind: 'character', maxHp: 1000, hp: 1000 }, { unit: 'b', kind: 'character', maxHp: 1000, hp: 1000 }])
    expect(b.party.get('a').hp).toBeLessThan(1000)
  })

  it('records heals (the amount asked for) and HP lost outside attacks; HP lost inside an attack is the attack\'s', () => {
    const members = [member('a', 'Hunt'), member('b', 'Hunt')]
    const { t } = recorded([atk('hit', { multiplier: 1 })], members)
    const heals = t.steps.filter((s) => s.type === 'heal')
    expect(heals.length).toBeGreaterThan(0)
    expect(heals[0]).toEqual(expect.objectContaining({ unit: 'b', amount: 5000, maxHp: 1000 }))
    expect(t.steps.some((s) => s.type === 'loss')).toBe(false)
  })

  it('records the negative-HP floor on attacks while the party allows it, with a note (review DR-1)', () => {
    const members = [member('a', 'Hunt')]
    const plain = recorded([atk('hit')], members)
    expect(plain.t.steps.some((s) => s.type === 'attack' && s.negativeHpFloor !== undefined)).toBe(false)
    const profile: EnemyProfile = { id: 'boss', level: 95, atk: 100, spd: 150, hp: 1e12, toughness: 600, res: 0.2, controlRes: 0, attacks: [atk('hit')], pattern: [atk('hit')] }
    const b = new Battle({
      members, policy: [{ unit: 'a', use: 'basic', when: [] }], profile, enemyCount: 1, weaknesses: ['Fire'], cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques: false }, kernel,
      stage: { id: 'risk', waves: [[{ profile, name: 'boss', weaknesses: ['Fire'], rank: 'boss' }]], targeting: 'highest-hp' },
    })
    const rec = new DeathRiskRecorder(b)
    b.party.allowNegativeHp(1)
    b.run()
    const t = rec.trace()
    const attacks = t.steps.filter((s): s is TraceAttack => s.type === 'attack')
    expect(attacks.length).toBeGreaterThan(0)
    expect(attacks.every((x) => x.negativeHpFloor === 1)).toBe(true)
    expect(t.notes.join(' ')).toMatch(/negative HP allowed/)
  })

  it('records shields set and removed', () => {
    const members = [member('a', 'Hunt')]
    const profile: EnemyProfile = { id: 'boss', level: 95, atk: 100, spd: 1, hp: 1e12, toughness: 600, res: 0.2, controlRes: 0, attacks: [], pattern: [] }
    const b = new Battle({
      members, policy: [{ unit: 'a', use: 'basic', when: [] }], profile, enemyCount: 1, weaknesses: ['Fire'], cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques: false }, kernel,
      stage: { id: 'risk', waves: [[{ profile, name: 'boss', weaknesses: ['Fire'], rank: 'boss' }]], targeting: 'highest-hp' },
    })
    const rec = new DeathRiskRecorder(b)
    b.party.setShield('a', 'k', 300)
    b.party.setShield('a', 'k', 300)
    b.party.setShield('a', 'k', undefined)
    b.party.setShield('a', 'never', undefined)
    expect(rec.trace().steps).toEqual([
      { type: 'shield', at: 0, unit: 'a', key: 'k', amount: 300 },
      { type: 'shield', at: 0, unit: 'a', key: 'k', amount: 0 },
    ])
  })

  it('Party.activeRedirects lists the rules a hit would go through, with the receiver reductions when the rule says so', () => {
    const bus = new EventBus<EngineEvents>()
    const party = new Party(bus)
    for (const [i, id] of ['a', 'f', 'g'].entries()) party.add({ id, maxHp: 1000, def: 0, baseAggro: 3, position: i })
    party.setDamageReduction('f', 'own', 0.2)
    party.addRedirect({ id: 'matrix', to: 'f', share: 0.65, targetReductions: true })
    party.addRedirect({ id: 'off', to: 'g', share: 0.5, active: () => false })
    expect(party.activeRedirects('a')).toEqual([{ to: 'f', share: 0.65, factor: 0.8 }])
    expect(party.activeRedirects('f')).toEqual([])
  })

  it('a stage sweep keeps its end of the line from the game text (MoC 1036 node 1, Rocking Rebel)', () => {
    const stage = loadStage('moc-1036-12-node1')
    const rebel = stage.enemies['rocking-rebel-5013010']!.profile.attacks
    expect(rebel.find((a) => a.id === 'skill01')!.sweep).toEqual({ from: 'left', count: 3 })
    expect(rebel.find((a) => a.id === 'skill02')!.sweep).toEqual({ from: 'right', count: 3 })
    // Still the blast fallback for the expected-value engine.
    expect(rebel.find((a) => a.id === 'skill01')!.target).toBe('blast')
    expect(rebel.find((a) => a.id === 'skill04')!.sweep).toBeUndefined()
  })
})
