import { describe, expect, it } from 'vitest'
import { Timeline } from '../engine'
import type { EngineEvents } from '../engine'
import type { EnemyProfile } from '../enemy/profile'
import { loadEnemyProfile, parseEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, HitResult } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { drawnAndNot, MONTE_CARLO_ALLY_TARGETS, MONTE_CARLO_CRITS, MONTE_CARLO_DRAWS, MONTE_CARLO_NOT_DRAWN } from '../run/monteCarlo'
import { Battle } from './battle'
import type { BattleSetup, HitPart, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'
import { Enemies } from './enemies'
import { Party } from './party'
import { drawAllyHits, drawCritFactor, RandomDraws } from './randomDraws'

/**
 * Crits and enemy targets of allies drawn (local fork 2026-12-10; DESIGN.md "Crits and enemy targets drawn"). Expected values come from
 * the game's rules, not from the engine: each damage hit crits with chance CRIT Rate for (1 + CRIT DMG) times its non-crit damage, so its
 * expected damage is non-crit x (rate (1 + dmg) + 1 - rate); a single-target enemy attack lands whole on one ally, chosen by aggro.
 */

const draws = (seed: number) => new RandomDraws(seed)

describe('drawCritFactor', () => {
  it('a hit without crit inputs, or a rate of 0 or 1, keeps its price and draws nothing', () => {
    const d = draws(1)
    expect(drawCritFactor(undefined, 3, d)).toBe(1)
    expect(drawCritFactor({ rate: 0, dmg: 1.5 }, 1, d)).toBe(1)
    expect(drawCritFactor({ rate: 1, dmg: 1.5 }, 1, d)).toBe(1)
    expect(drawCritFactor({ rate: 1.3, dmg: 1.5 }, 1, d)).toBe(1) // a capped rate always crits: the expected price is the crit price
    expect(d.count).toBe(0)
  })

  it('one hit: either the non-crit or the crit damage over the expected one, crit about rate of the time, mean 1', () => {
    // Rate 60%, CRIT DMG 150%: expected multiplier 0.6 x 2.5 + 0.4 = 1.9; non-crit 1 / 1.9, crit 2.5 / 1.9.
    const d = draws(5)
    const n = 20_000
    let crits = 0
    let sum = 0
    for (let i = 0; i < n; i++) {
      const f = drawCritFactor({ rate: 0.6, dmg: 1.5 }, 1, d)
      if (Math.abs(f - 2.5 / 1.9) < 1e-12) crits++
      else expect(f).toBeCloseTo(1 / 1.9, 12)
      sum += f
    }
    expect(d.count).toBe(n)
    // Binomial sd sqrt(n x 0.24) = 69; 5 sd = 346.
    expect(Math.abs(crits - 0.6 * n)).toBeLessThan(346)
    // Per-draw sd (2.5 - 1) / 1.9 x sqrt(0.24) = 0.387; of the mean 0.0027; 5 sd = 0.014.
    expect(Math.abs(sum / n - 1)).toBeLessThan(0.014)
  })

  it('n hits: one draw per hit, factor (n + k dmg) / (n x expected) for k crits, mean 1', () => {
    const d = draws(9)
    const allowed = [0, 1, 2, 3, 4].map((k) => (4 + k * 1.0) / (4 * 1.5)) // rate 50%, CRIT DMG 100%: expected 1.5
    const seen = new Set<number>()
    let sum = 0
    const n = 10_000
    for (let i = 0; i < n; i++) {
      const f = drawCritFactor({ rate: 0.5, dmg: 1 }, 4, d)
      const k = allowed.findIndex((a) => Math.abs(a - f) < 1e-12)
      expect(k).toBeGreaterThanOrEqual(0)
      seen.add(k)
      sum += f
    }
    expect(d.count).toBe(4 * n)
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4])
    expect(Math.abs(sum / n - 1)).toBeLessThan(0.01)
    // A fractional count rounds (at least 1 hit).
    const e = draws(1)
    drawCritFactor({ rate: 0.5, dmg: 1 }, 0.3, e)
    expect(e.count).toBe(1)
    drawCritFactor({ rate: 0.5, dmg: 1 }, 2.6, e)
    expect(e.count).toBe(4)
  })

  it('refuses invalid inputs (fail fast)', () => {
    expect(() => drawCritFactor({ rate: Number.NaN, dmg: 1 }, 1, draws(1))).toThrow(/finite CRIT Rate/)
    expect(() => drawCritFactor({ rate: 0.5, dmg: -1 }, 1, draws(1))).toThrow(/above -100%/)
    expect(() => drawCritFactor({ rate: 0.5, dmg: 1 }, 0, draws(1))).toThrow(/positive hit count/)
    expect(() => drawCritFactor({ rate: 0.5, dmg: 1 }, Number.NaN, draws(1))).toThrow(/positive hit count/)
  })
})

describe('drawAllyHits', () => {
  // Aggro 6, 5, 4, 3 (tank, Destruction, support, Hunt): shares 6/18, 5/18, 4/18, 3/18.
  const aggro = [6, 5, 4, 3]
  const share = aggro.map((a) => a / 18)

  it('single: one ally takes the whole hit, each about its share of the time', () => {
    const d = draws(2)
    const counts = [0, 0, 0, 0]
    const n = 18_000
    for (let i = 0; i < n; i++) {
      const out = drawAllyHits('single', aggro, d)
      expect(out.reduce((t, x) => t + x.main, 0)).toBe(1)
      expect(out.every((x) => x.adjacent === 0 && !x.isMain)).toBe(true)
      counts[out.findIndex((x) => x.main === 1)]! += 1
    }
    // sd at most sqrt(18,000 x 0.33 x 0.67) = 63; 5 sd = 316.
    counts.forEach((c, i) => expect(Math.abs(c - share[i]! * n)).toBeLessThan(316))
  })

  it('bounce: each hit drawn on its own, the hits add up, each ally about hits x share', () => {
    const d = draws(3)
    const sums = [0, 0, 0, 0]
    const n = 6_000
    let split = 0
    for (let i = 0; i < n; i++) {
      const out = drawAllyHits('bounce', aggro, d, { hits: 5 })
      expect(out.reduce((t, x) => t + x.main, 0)).toBe(5)
      if (out.filter((x) => x.main > 0).length > 1) split++
      out.forEach((x, j) => { sums[j]! += x.main })
    }
    expect(split).toBeGreaterThan(n / 2) // hit by hit, not all 5 on one ally
    // 5 hits x 6,000: per ally sd at most sqrt(30,000 x 0.33 x 0.67) = 82; 5 sd = 408.
    sums.forEach((s, i) => expect(Math.abs(s - 5 * share[i]! * n)).toBeLessThan(408))
    expect(() => drawAllyHits('bounce', aggro, d, { hits: 2.5 })).toThrow(/whole number/)
  })

  it('blast: one main target by share, its neighbours in line take one adjacent hit each', () => {
    const d = draws(4)
    const mains = [0, 0, 0, 0]
    for (let i = 0; i < 4_000; i++) {
      const out = drawAllyHits('blast', aggro, d)
      const m = out.findIndex((x) => x.main === 1)
      expect(out.reduce((t, x) => t + x.main, 0)).toBe(1)
      out.forEach((x, j) => expect(x.adjacent).toBe(Math.abs(j - m) === 1 ? 1 : 0))
      mains[m]! += 1
    }
    expect(mains.every((c) => c > 0)).toBe(true)
  })

  it('aoe: every ally once; with N random targets N distinct allies; a main target drawn by share', () => {
    const d = draws(6)
    expect(drawAllyHits('aoe', aggro, d).map((x) => x.main)).toEqual([1, 1, 1, 1])
    for (let i = 0; i < 200; i++) {
      const out = drawAllyHits('aoe', aggro, d, { randomTargets: 2 })
      expect(out.filter((x) => x.main === 1)).toHaveLength(2)
      expect(out.every((x) => x.main <= 1)).toBe(true)
    }
    const mains = [0, 0, 0, 0]
    const n = 18_000
    for (let i = 0; i < n; i++) {
      const out = drawAllyHits('aoe', aggro, d, { withMain: true })
      expect(out.filter((x) => x.isMain)).toHaveLength(1)
      mains[out.findIndex((x) => x.isMain)]! += 1
    }
    mains.forEach((c, i) => expect(Math.abs(c - share[i]! * n)).toBeLessThan(316))
  })

  it('no allies: nothing; shares that sum to 0: an error', () => {
    expect(drawAllyHits('single', [], draws(1))).toEqual([])
    expect(() => drawAllyHits('single', [0, 0], draws(1))).toThrow(/sum above 0/)
  })
})

describe('Enemies with drawn ally targets', () => {
  const AGGRO = { tank: 6, bruiser: 5, support: 4, hunter: 3 }
  const SHARE = { tank: 6 / 18, bruiser: 5 / 18, support: 4 / 18, hunter: 3 / 18 }
  const DEF_1000 = 1 - 1000 / (1000 + 200 + 950)

  function only(attack: Record<string, unknown>): EnemyProfile {
    return parseEnemyProfile({
      format: 'nousr-enemy-profile', version: 1, id: 'test', level: 95, atk: 625.5, spd: 158.4, toughness: 360, res: 0.2,
      attacks: [{ id: 'x', energy: 10, ...attack }], pattern: ['x'],
    })
  }

  function oneAttack(attack: Record<string, unknown>, seed?: number) {
    const timeline = new Timeline()
    const party = new Party(timeline.bus, () => timeline.now)
    Object.entries(AGGRO).forEach(([id, baseAggro], position) => {
      party.add({ id, position, baseAggro, maxHp: 100_000, def: 1000, maxEnergy: 1000 })
    })
    const enemies = new Enemies(timeline, party, only(attack), 1)
    if (seed !== undefined) enemies.drawAllyTargets(new RandomDraws(seed))
    const hits: EngineEvents['allyHit'][] = []
    timeline.bus.on('allyHit', (e) => hits.push(e))
    timeline.step((turn) => enemies.takeTurn(turn))
    return { hits, party }
  }

  it('a single-target attack lands whole on one ally (damage, energy, targeted 1); over many seeds each ally takes its share', () => {
    const full = 625.5 * 2.5 * DEF_1000
    const taken: Record<string, number> = { tank: 0, bruiser: 0, support: 0, hunter: 0 }
    const n = 3_000
    for (let seed = 1; seed <= n; seed++) {
      const { hits, party } = oneAttack({ target: 'single', multiplier: 2.5 }, seed)
      expect(hits).toHaveLength(1)
      expect(hits[0]).toMatchObject({ hits: 1, targeted: 1 })
      expect(hits[0]!.damage).toBeCloseTo(full, 9)
      expect(party.get(hits[0]!.unit).energy).toBe(10)
      taken[hits[0]!.unit]! += 1
    }
    // sd at most sqrt(3,000 x 0.33 x 0.67) = 26; 5 sd = 129.
    for (const [unit, s] of Object.entries(SHARE)) expect(Math.abs(taken[unit]! - s * n)).toBeLessThan(129)
  })

  it('a bounce: whole hits per ally, 5 in all, and only allies that were hit report a hit', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const { hits } = oneAttack({ target: 'bounce', multiplier: 0.6, hits: 5, energy: 5 }, seed)
      expect(hits.every((h) => Number.isInteger(h.hits) && h.hits >= 1 && h.targeted === 1)).toBe(true)
      expect(hits.reduce((t, h) => t + h.hits, 0)).toBe(5)
      for (const h of hits) expect(h.damage).toBeCloseTo(h.hits * 625.5 * 0.6 * DEF_1000, 9)
    }
  })

  it('without the draw: every ally its share, as before', () => {
    const { hits } = oneAttack({ target: 'single', multiplier: 2.5 })
    expect(hits.map((h) => h.hits)).toEqual([SHARE.tank, SHARE.bruiser, SHARE.support, SHARE.hunter].map((x) => expect.closeTo(x, 12)))
  })
})

/** A one-character battle whose Basic ATK deals 1,000 expected damage per 100% (crit inputs `crit`) and whose Ultimate needs 100 energy. */
let crit: HitResult['crit']
let parts: HitPart[] = [{ shape: 'single', scaling: 1, hit: 0 }]
const kernel: DamageKernel = {
  actionDamage: () => fakeResult({
    BASIC: [{ damage: 1000, scaling: 1, ...(crit !== undefined && { crit }) }],
    ULT: [{ damage: 1000, scaling: 1 }],
    BREAK: [{ damage: 0 }],
  }),
}
const Zapper: Kit = {
  characterId: 'zapper',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (b, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => b.performAction(self.key, 'basic', 'basic', () => {
          b.party.gainEnergy(self.key, 50, { fixed: true })
          b.attack({ attacker: self.key, ability: 'BASIC', parts })
        }),
      },
      ultimate: {
        kind: 'ultimate',
        canUse: () => b.party.get(self.key).energy >= 100,
        use: () => b.performAction(self.key, 'ultimate', 'ultimate', () => {
          b.party.setEnergy(self.key, 0)
          b.attack({ attacker: self.key, ability: 'ULT', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
        }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}
const zapper = (key: string): MemberSetup => ({
  key,
  kit: Zapper,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: {
    unit: { characterId: 'zapper', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

function stageSpec(name: string, hp: number): EnemySpec {
  const p: EnemyProfile = {
    id: name, level: 95, atk: 100, spd: 1, hp, toughness: 300, res: 0, controlRes: 0,
    attacks: [{ id: 'wait', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'charge' }],
    pattern: [{ id: 'wait', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'charge' }],
  }
  return { profile: p, name, weaknesses: ['Fire'], rank: 'elite' }
}

function setup(o: Partial<BattleSetup> = {}): BattleSetup {
  return {
    members: [zapper('a')],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: loadEnemyProfile('generic-moc'),
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: true },
    kernel,
    ...o,
  }
}

/** The first Basic ATK's damage. */
function firstBasic(o: Partial<BattleSetup>): number {
  return new Battle(setup(o)).run().actions.find((x) => x.action === 'basic')!.damage
}

describe('crits drawn in a battle (BattleSetup.random.crits)', () => {
  it('a single hit deals the non-crit or the crit damage; the mean over seeds is the expected value', () => {
    // Rate 50%, CRIT DMG 100%: expected 1.5 x non-crit = 1,000, so non-crit 666.7 and crit 1,333.3.
    crit = { rate: 0.5, dmg: 1 }
    parts = [{ shape: 'single', scaling: 1, hit: 0 }]
    let sum = 0
    const n = 400
    for (let seed = 1; seed <= n; seed++) {
      const d = firstBasic({ random: { seed, crits: true } })
      expect([1000 / 1.5, 2000 / 1.5].some((v) => Math.abs(v - d) < 1e-6)).toBe(true)
      sum += d
    }
    // Per-seed sd 333; of the mean 16.7; 5 sd = 83.
    expect(Math.abs(sum / n - 1000)).toBeLessThan(83)
  })

  it('off: the expected value, also with a seed (random targets only) and for a hit without crit inputs', () => {
    crit = { rate: 0.5, dmg: 1 }
    parts = [{ shape: 'single', scaling: 1, hit: 0 }]
    expect(firstBasic({})).toBeCloseTo(1000, 9)
    expect(firstBasic({ random: { seed: 3 } })).toBeCloseTo(1000, 9)
    crit = undefined
    expect(firstBasic({ random: { seed: 3, crits: true } })).toBeCloseTo(1000, 9)
  })

  it('a bounce of 4 hits on one enemy draws each of the 4 hits: 5 possible totals', () => {
    crit = { rate: 0.5, dmg: 1 }
    parts = [{ shape: 'bounce', scaling: 1, hits: 4, hit: 0 }]
    const allowed = [0, 1, 2, 3, 4].map((k) => 4000 * (4 + k) / (4 * 1.5))
    const seen = new Set<number>()
    for (let seed = 1; seed <= 200; seed++) {
      const d = firstBasic({ random: { seed, crits: true } })
      const k = allowed.findIndex((a) => Math.abs(a - d) < 1e-6)
      expect(k).toBeGreaterThanOrEqual(0)
      seen.add(k)
    }
    expect(seen.size).toBe(5)
  })

  it('on a stage (bounce hits drawn among the enemies still standing): the same 5 totals for 4 hits on one enemy', () => {
    crit = { rate: 0.5, dmg: 1 }
    parts = [{ shape: 'bounce', scaling: 1, hits: 4, hit: 0 }]
    const allowed = [0, 1, 2, 3, 4].map((k) => 4000 * (4 + k) / (4 * 1.5))
    const seen = new Set<number>()
    for (let seed = 1; seed <= 200; seed++) {
      const d = firstBasic({ random: { seed, crits: true }, stage: { id: 'one', waves: [[stageSpec('tank', 1e12)]], targeting: 'highest-hp' } })
      const k = allowed.findIndex((a) => Math.abs(a - d) < 1e-6)
      expect(k).toBeGreaterThanOrEqual(0)
      seen.add(k)
    }
    expect(seen.size).toBe(5)
  })
})

describe('enemy targets of allies drawn in a battle (BattleSetup.random.allyTargets)', () => {
  it('each single-target hit lands whole on one of two equal allies; off, each takes half', () => {
    crit = undefined
    parts = [{ shape: 'single', scaling: 1, hit: 0 }]
    const hits = (o: Partial<BattleSetup>) => {
      const battle = new Battle(setup({ members: [zapper('a'), zapper('b')], policy: [{ unit: 'a', use: 'basic', when: [] }, { unit: 'b', use: 'basic', when: [] }], cycles: 3, ...o }))
      const out: EngineEvents['allyHit'][] = []
      battle.timeline.bus.on('allyHit', (e) => out.push(e))
      battle.run()
      return out
    }
    // The generic enemy's single-target 'strike' (its AoE 'sweep' hits both allies either way).
    const strikes = (o: Partial<BattleSetup>) => hits(o).filter((h) => h.attack === 'strike')
    const ev = strikes({})
    expect(ev.length).toBeGreaterThan(0)
    expect(ev.every((h) => Math.abs(h.hits - 0.5) < 1e-12)).toBe(true)
    const drawn = strikes({ random: { seed: 2, allyTargets: true } })
    expect(drawn.length).toBe(ev.length / 2)
    expect(drawn.every((h) => h.hits === 1)).toBe(true)
    // Random targets alone leave the enemy side in expected value.
    expect(strikes({ random: { seed: 2 } }).map((h) => h.hits)).toEqual(ev.map((h) => h.hits))
  })
})

describe('<member>.ultimates_this_wave (local fork, 2026-12-10)', () => {
  const capped = [{ unit: 'a', use: 'ultimate' as const, when: [{ what: 'a.ultimates_this_wave', max: 0 }] }, { unit: 'a', use: 'basic' as const, when: [] }]

  it('one Ultimate per wave: on a one-wave stage only the first, however much energy comes later', () => {
    crit = undefined
    parts = [{ shape: 'single', scaling: 1, hit: 0 }]
    const uncapped = new Battle(setup({ cycles: 5, policy: [{ unit: 'a', use: 'ultimate', when: [] }, { unit: 'a', use: 'basic', when: [] }] })).run().actions
    expect(uncapped.filter((x) => x.action === 'ultimate').length).toBeGreaterThan(1)
    const actions = new Battle(setup({ cycles: 5, policy: capped })).run().actions
    expect(actions.filter((x) => x.action === 'ultimate')).toHaveLength(1)
  })

  it('counts again from 0 when a new wave begins', () => {
    crit = undefined
    parts = [{ shape: 'single', scaling: 1, hit: 0 }]
    // Wave 1 (1 HP) falls to the Ultimate at battle entry; wave 2 (endless HP) gets one more Ultimate once 2 Basic ATKs refill the energy.
    const battle = new Battle(setup({
      cycles: 5,
      policy: capped,
      start: { energy: 1, skillPoints: 3, techniques: true },
      stage: { id: 'two-waves', waves: [[stageSpec('w1', 1)], [stageSpec('w2', 1e12)]], targeting: 'highest-hp' },
    }))
    let waveTwoAt: number | undefined
    battle.timeline.bus.on('waveStarted', (e) => { if (e.wave === 2) waveTwoAt = battle.timeline.now })
    const ults = battle.run().actions.filter((x) => x.action === 'ultimate')
    expect(ults).toHaveLength(2)
    expect(waveTwoAt).toBeDefined()
    expect(ults[0]!.at).toBeLessThanOrEqual(waveTwoAt!)
    expect(ults[1]!.at).toBeGreaterThan(waveTwoAt!)
  })
})

describe('--random-draw bookkeeping (drawnAndNot)', () => {
  it('lists the asked extras as drawn and takes them off the not-drawn list', () => {
    expect(drawnAndNot()).toEqual({ drawn: [...MONTE_CARLO_DRAWS], notDrawn: [...MONTE_CARLO_NOT_DRAWN] })
    const both = drawnAndNot({ crits: true, allyTargets: true })
    expect(both.drawn).toEqual([...MONTE_CARLO_DRAWS, MONTE_CARLO_CRITS, MONTE_CARLO_ALLY_TARGETS])
    expect(both.notDrawn).toHaveLength(MONTE_CARLO_NOT_DRAWN.length - 2)
    expect(both.notDrawn.some((x) => x.startsWith('crits') || x.startsWith('enemy targeting of allies'))).toBe(false)
    expect(drawnAndNot({ crits: true }).notDrawn.some((x) => x.startsWith('enemy targeting of allies'))).toBe(true)
  })
})
