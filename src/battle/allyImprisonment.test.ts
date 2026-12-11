import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { drawnAndNot, MONTE_CARLO_ALLY_CC, runSeed } from '../run/monteCarlo'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// Enemy Imprisonment of allies (local fork 2026-12-10, framework ledger 162; DESIGN.md "Ally Imprisonment"): the Decaying Shadow's
// Fleeting Veil (MCommon_Confine). Drawn only in the Monte Carlo option with `random.allyCc`.

const atk = (id: string, over: Partial<EnemyAttack> = {}): EnemyAttack => ({ id, target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, ...over })
const quiet = (id: string): EnemyAttack => atk(id, { target: 'none' })
const imprison = (chance = 1, over: Partial<NonNullable<EnemyAttack['allyImprison']>> = {}) => ({ chance, effectHitRate: 0, delay: 0.5, rolls: 1, ...over })

function boss(pattern: EnemyAttack[], prof: Partial<EnemyProfile> = {}): EnemySpec {
  const profile: EnemyProfile = { id: 'boss', level: 95, atk: 100, spd: 125, hp: 1e9, toughness: 600, res: 0.2, controlRes: 0, attacks: pattern, pattern, ...prof }
  return { profile, name: 'boss', weaknesses: ['Fire'], rank: 'boss', interactions: [] }
}

/** A kit whose Basic deals nothing; its Ultimate is usable from AV `ultFrom` once (`ultFrom` undefined: never). */
const plain = (ultFrom?: number): Kit => ({
  characterId: 'plain',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => {
    let used = false
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.gainSkillPoints(1)) },
        skill: { kind: 'skill', canUse: () => false, use: () => undefined },
        ultimate: {
          kind: 'ultimate',
          canUse: () => ultFrom !== undefined && !used && battle.timeline.now >= ultFrom,
          use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => { used = true }),
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

const member = (key: string, spd: number, ultFrom?: number): MemberSetup => ({
  key,
  kit: plain(ultFrom),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 0, baseSpd: spd },
  kernel: {
    unit: { characterId: 'plain', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

/** A kernel whose every member has Effect RES `res`. */
const kernel = (res = 0): DamageKernel => ({ actionDamage: () => fakeResult({ BASIC: [{ damage: 0, scaling: 1 }] }, { ...ZERO_STATS, RES: res }) })

function setup(enemies: EnemySpec[], o: Partial<BattleSetup> & { res?: number } = {}): BattleSetup {
  const { res, ...rest } = o
  return {
    members: [member('a', 100)],
    policy: [{ unit: 'a', use: 'ultimate', when: [] }, { unit: 'a', use: 'basic', when: [] }, { unit: 'b', use: 'ultimate', when: [] }, { unit: 'b', use: 'basic', when: [] }],
    profile: enemies[0]!.profile,
    enemyCount: enemies.length,
    weaknesses: ['Fire'],
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: kernel(res),
    stage: { id: 'imprison', waves: [enemies], targeting: 'highest-hp' },
    ...rest,
  }
}

/** The AV of each action `unit` takes (Basic or Ultimate), rounded to 0.1. */
function actions(s: BattleSetup, unit = 'a'): string[] {
  const b = new Battle(s)
  const out: string[] = []
  b.timeline.bus.on('actionUsed', (e) => { if (e.actor === unit) out.push(`${Math.round(b.timeline.now * 10) / 10} ${e.kind}`) })
  b.run()
  return out
}

const once = (attack: EnemyAttack) => boss([attack, quiet('q1'), quiet('q2'), quiet('q3'), quiet('q4')])
const policyA = [{ unit: 'a', use: 'basic' as const, when: [] }]

describe('enemy Imprisonment of allies (random.allyCc)', () => {
  it('a landed one delays the ally by half a gauge and takes its next turn; the turn after comes a full gauge later', () => {
    // Boss SPD 125 acts at 80 (Imprisons, chance 1); the ally (SPD 100) was due at 100: +50 AV -> 150, that turn lost, next at 250.
    const s = setup([once(atk('veil', { allyImprison: imprison(1) }))], { policy: policyA, random: { seed: 1, allyCc: true } })
    expect(actions(s).slice(0, 2)).toEqual(['250 basic', '350 basic'])
    expect(actions({ ...s, random: { seed: 1 } }).slice(0, 2)).toEqual(['100 basic', '200 basic'])
  })

  it('the expected-value run and a seeded run without allyCc leave it out', () => {
    const s = setup([once(atk('veil', { allyImprison: imprison(1) }))], { policy: policyA })
    expect(actions(s).slice(0, 2)).toEqual(['100 basic', '200 basic'])
    expect(actions({ ...s, random: { seed: 3, allyTargets: true, crits: true } }).slice(0, 2)).toEqual(['100 basic', '200 basic'])
    const b = new Battle({ ...s, random: { seed: 3, allyTargets: true } })
    b.run()
    expect(b.allyImprisonments).toBe(0)
  })

  it('a delay of 0 still costs the turn; a hit with no Imprisonment field changes nothing', () => {
    const s = setup([once(atk('veil', { allyImprison: imprison(1, { delay: 0 }) }))], { policy: policyA, random: { seed: 1, allyCc: true } })
    expect(actions(s).slice(0, 2)).toEqual(['200 basic', '300 basic'])
    expect(actions({ ...s, stage: { id: 'x', waves: [[once(atk('veil'))]], targeting: 'highest-hp' } }).slice(0, 1)).toEqual(['100 basic'])
  })

  it('no Ultimate while Imprisoned: it waits until the lost turn has passed', () => {
    // 'a' may use its Ultimate from AV 81 on. The boss's AoE at 80 hits both: without the draw 'b' (SPD 120) opens a window at 83.3.
    // With it both are Imprisoned: 'b' 83.3 -> 125 (lost, 'a' still barred), 'a' 100 -> 150 (lost): its Ultimate at the end of it.
    const aoe = atk('veil', { target: 'aoe', allyImprison: imprison(1) })
    const s = setup([once(aoe)], { members: [member('a', 100, 81), member('b', 120)], random: { seed: 1, allyCc: true } })
    expect(actions(s)[0]).toBe('150 ultimate')
    expect(actions({ ...s, random: { seed: 1 } })[0]).toBe('83.3 ultimate')
  })

  it('lands at min(1, chance x (1 + Effect Hit Rate) x (1 - Effect RES)) per roll, rolls x hits rolls', () => {
    const rate = (imp: NonNullable<EnemyAttack['allyImprison']>, res: number, attack: Partial<EnemyAttack> = {}) => {
      let landed = 0
      const n = 4000
      for (let seed = 1; seed <= n; seed++) {
        const b = new Battle(setup([once(atk('veil', { ...attack, allyImprison: imp }))], { policy: policyA, res, cycles: 1, random: { seed, allyCc: true } }))
        b.run()
        landed += b.allyImprisonments
      }
      return landed / n
    }
    const p = 0.2 * 1.36 * (1 - 0.082)
    expect(rate(imprison(0.2, { effectHitRate: 0.36 }), 0.082)).toBeCloseTo(p, 1)
    expect(Math.abs(rate(imprison(0.2, { effectHitRate: 0.36 }), 0.082) - p)).toBeLessThan(0.025)
    expect(Math.abs(rate(imprison(0.2, { effectHitRate: 0.36, rolls: 2 }), 0.082) - (1 - (1 - p) ** 2))).toBeLessThan(0.025)
    expect(Math.abs(rate(imprison(0.2, { effectHitRate: 0.36 }), 0.082, { target: 'bounce', hits: 3 }) - (1 - (1 - p) ** 3))).toBeLessThan(0.025)
    expect(rate(imprison(1, { effectHitRate: 0.36 }), 1)).toBe(0)
    expect(rate(imprison(0.9, { effectHitRate: 0.36 }), 0)).toBe(1)
  })

  it('not added again while the ally holds one: two Imprisoning attacks before its turn delay it once', () => {
    const two = [once(atk('veil', { allyImprison: imprison(1) })), once(atk('veil', { allyImprison: imprison(1) }))]
    const s = setup(two, { policy: policyA, random: { seed: 1, allyCc: true } })
    expect(actions(s)[0]).toBe('250 basic')
    const b = new Battle(s)
    b.run()
    expect(b.allyImprisonments).toBe(1)
  })

  it('the Monte Carlo runner passes allyCc on: the roll is a draw', () => {
    const s = setup([once(atk('veil', { allyImprison: imprison(0.5) }))], { policy: policyA, cycles: 1 })
    expect(runSeed(s, 1, { allyCc: true }).draws).toBe(1)
    expect(runSeed(s, 1, {}).draws).toBe(0)
  })

  it('an ally downed while Imprisoned leaves the Imprisoned set', () => {
    const b = new Battle(setup([once(atk('veil', { allyImprison: imprison(1) }))], { policy: policyA, cycles: 1, random: { seed: 1, allyCc: true } }))
    const seen: boolean[] = []
    b.timeline.bus.on('enemyAttackDone', () => {
      seen.push(b.isImprisoned('a'))
      b.party.takeDamage('a', 1e12, 'enemy1')
      seen.push(b.isImprisoned('a'))
    })
    b.run()
    expect(seen.slice(0, 2)).toEqual([true, false])
  })

  it('a crowd-control guard resists a landed one after the roll (the draw count is unchanged); a guard returning false lets it land', () => {
    // Battle.addCrowdControlGuard (Aventurine's Fortified Wager). Without a guard: the 250 of the first test.
    const s = setup([once(atk('veil', { allyImprison: imprison(1) }))], { policy: policyA, random: { seed: 1, allyCc: true } })
    const run = (resists: boolean) => {
      const b = new Battle(s)
      const asked: number[] = []
      b.addCrowdControlGuard('a', 'test', () => {
        asked.push(b.timeline.now)
        return resists
      })
      const out: string[] = []
      b.timeline.bus.on('actionUsed', (e) => { if (e.actor === 'a') out.push(`${Math.round(b.timeline.now * 10) / 10}`) })
      b.run()
      return { b, asked, out }
    }
    const resisted = run(true)
    expect(resisted.out.slice(0, 2)).toEqual(['100', '200'])
    expect(resisted.asked).toEqual([80])
    expect([resisted.b.allyImprisonments, resisted.b.allyCrowdControlResisted]).toEqual([0, 1])
    expect(resisted.b.random!.count).toBe(1)
    const landed = run(false)
    expect(landed.out[0]).toBe('250')
    expect([landed.b.allyImprisonments, landed.b.allyCrowdControlResisted]).toEqual([1, 0])
    // A missed roll never asks the guard (chance 0 never lands).
    const missed = new Battle(setup([once(atk('veil', { allyImprison: imprison(0) }))], { policy: policyA, random: { seed: 1, allyCc: true } }))
    let askedOnMiss = 0
    missed.addCrowdControlGuard('a', 'test', () => { askedOnMiss++; return true })
    missed.run()
    expect(askedOnMiss).toBe(0)
  })

  it('lists ally-cc as drawn only when asked', () => {
    expect(drawnAndNot({ allyCc: true }).drawn).toContain(MONTE_CARLO_ALLY_CC)
    expect(drawnAndNot({ allyCc: true }).notDrawn.some((x) => x.startsWith('enemy crowd control on allies'))).toBe(false)
    expect(drawnAndNot().drawn).not.toContain(MONTE_CARLO_ALLY_CC)
    expect(drawnAndNot().notDrawn.some((x) => x.startsWith('enemy crowd control on allies'))).toBe(true)
  })
})
