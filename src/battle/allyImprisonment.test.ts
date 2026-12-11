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

// Ally Crowd Control primitives (local fork 2026-12-11, framework job review-fixes; DESIGN.md "Ally Crowd Control"): Crowd Control RES,
// immunity, debuff blocks and the dispel, read only by the Monte Carlo's Imprisonment draw.
describe('ally Crowd Control: RES, immunity, debuff blocks, dispel (random.allyCc)', () => {
  const veil = (chance = 1) => setup([once(atk('veil', { allyImprison: imprison(chance) }))], { policy: policyA, random: { seed: 1, allyCc: true } })
  /** The AVs of 'a''s first two actions and the battle, with `prepare` run on the new battle first. */
  const play = (s: BattleSetup, prepare: (b: Battle) => void = () => {}) => {
    const b = new Battle(s)
    prepare(b)
    const out: string[] = []
    b.timeline.bus.on('actionUsed', (e) => { if (e.actor === 'a') out.push(`${Math.round(b.timeline.now * 10) / 10}`) })
    b.run()
    return { b, out: out.slice(0, 2) }
  }

  it('Crowd Control RES multiplies the chance: 0.2 x 1.36 x (1 - 0.082) x (1 - 0.35 - 0.35) per roll; 100% never draws', () => {
    // Lynx's B2 (0.35) twice as two sources: they add (0.7, Luocha's B3 value). Effect RES 0.082 as the base test.
    let landed = 0
    const n = 4000
    for (let seed = 1; seed <= n; seed++) {
      const b = new Battle(setup([once(atk('veil', { allyImprison: imprison(0.2, { effectHitRate: 0.36 }) }))], { policy: policyA, res: 0.082, cycles: 1, random: { seed, allyCc: true } }))
      b.addCrowdControlRes('a', 'one', 0.35)
      b.addCrowdControlRes('a', 'two', () => 0.35)
      b.run()
      landed += b.allyImprisonments
    }
    expect(Math.abs(landed / n - 0.2 * 1.36 * 0.918 * 0.3)).toBeLessThan(0.012)
    const full = play(veil(), (b) => b.addCrowdControlRes('a', 'all', 1))
    expect(full.out).toEqual(['100', '200'])
    expect(full.b.random!.count).toBe(0)
  })

  it('Crowd Control RES: a source can be removed and replaced; a value outside [0, 1] stops the run when read', () => {
    const b = new Battle(veil())
    b.addCrowdControlRes('a', 'x', 0.35)
    b.addCrowdControlRes('a', 'x', 0.7)
    expect(b.crowdControlResOf('a')).toBeCloseTo(0.7, 12)
    b.addCrowdControlRes('a', 'x', undefined)
    expect(b.crowdControlResOf('a')).toBe(0)
    b.addCrowdControlRes('a', 'bad', () => 1.2)
    expect(() => b.crowdControlResOf('a')).toThrow(/Crowd Control RES source "bad" on a is 1.2/)
    expect(() => play(veil(), (x) => x.addCrowdControlRes('a', 'nan', Number.NaN))).toThrow(/between 0 and 1/)
  })

  it('immunity: a landed roll is resisted (drawn, no delay, no lost turn); a live condition is read at the roll; undefined clears it', () => {
    const immune = play(veil(), (b) => b.setCrowdControlImmunity('a', 'test', true))
    expect(immune.out).toEqual(['100', '200'])
    expect([immune.b.allyImprisonments, immune.b.allyCrowdControlResisted, immune.b.random!.count]).toEqual([0, 1, 1])
    const off = play(veil(), (b) => b.setCrowdControlImmunity('a', 'test', () => b.timeline.now > 90))
    expect(off.out[0]).toBe('250')
    const cleared = play(veil(), (b) => { b.setCrowdControlImmunity('a', 'test', true); b.setCrowdControlImmunity('a', 'test', undefined) })
    expect(cleared.out[0]).toBe('250')
  })

  it('a debuff block resists the next landed ones, one each, then they land; a missed roll does not spend it (READING CC-2)', () => {
    // Three bosses at 80 / 83.3 / 86.2 (SPD 125 / 120 / 116) each Imprison 'a' with chance 1, before its turn at 100.
    const three = [boss([atk('veil', { allyImprison: imprison(1) }), quiet('q')], { spd: 125 }), boss([atk('veil', { allyImprison: imprison(1) }), quiet('q')], { spd: 120 }), boss([atk('veil', { allyImprison: imprison(1) }), quiet('q')], { spd: 116 })]
    const s = setup(three, { policy: policyA, cycles: 1, random: { seed: 1, allyCc: true } })
    const blocked = play(s, (b) => b.setDebuffBlock('a', 'block', 2))
    // The first two are resisted (the block 2 -> 1 -> 0), the third lands.
    expect([blocked.b.allyCrowdControlResisted, blocked.b.allyImprisonments, blocked.b.debuffBlocksLeft('a', 'block')]).toEqual([2, 1, 0])
    const missed = new Battle({ ...veil(0), cycles: 1 })
    missed.setDebuffBlock('a', 'block', 1)
    missed.run()
    expect(missed.debuffBlocksLeft('a', 'block')).toBe(1)
    const b = new Battle(veil())
    b.setDebuffBlock('a', 'x', 3)
    b.setDebuffBlock('a', 'x', 1)
    expect(b.debuffBlocksLeft('a', 'x')).toBe(1)
    b.setDebuffBlock('a', 'x', 0)
    expect(b.debuffBlocksLeft('a', 'x')).toBe(0)
    expect(() => b.setDebuffBlock('a', 'x', 1.5)).toThrow(/not a whole number/)
    expect(() => b.setDebuffBlock('a', 'x', -1)).toThrow(/not a whole number/)
  })

  it('order: immunity spends no debuff block, a debuff block spends no guard', () => {
    const asked: number[] = []
    const immune = play(veil(), (b) => { b.setCrowdControlImmunity('a', 'i', true); b.setDebuffBlock('a', 'block', 1); b.addCrowdControlGuard('a', 'g', () => { asked.push(1); return true }) })
    expect(immune.b.debuffBlocksLeft('a', 'block')).toBe(1)
    expect(asked).toEqual([])
    const block = play(veil(), (b) => { b.setDebuffBlock('a', 'block', 1); b.addCrowdControlGuard('a', 'g', () => { asked.push(1); return true }) })
    expect(block.b.debuffBlocksLeft('a', 'block')).toBe(0)
    expect(asked).toEqual([])
    expect(block.b.allyCrowdControlResisted).toBe(1)
  })

  it('a dispel after it landed gives back the lost turn; the delay stays (100 + 50 = 150, played); counted as dispelled', () => {
    const freed = play(veil(), (b) => b.timeline.bus.on('enemyAttackDone', () => { b.removeEnemyCrowdControl('a') }))
    expect(freed.out).toEqual(['150', '250'])
    expect([freed.b.allyImprisonments, freed.b.allyCrowdControlDispelled]).toEqual([1, 1])
    expect(freed.b.removeEnemyCrowdControl('a')).toBe(false)
    expect(freed.b.allyCrowdControlDispelled).toBe(1)
    const result = new Battle(veil()).run()
    expect(result.allyCrowdControl).toEqual({ landed: 1, blocked: 0, resisted: 0, dispelled: 0 })
  })

  it('the expected-value run is unchanged by every primitive (no draw, nothing lands)', () => {
    const ev = setup([once(atk('veil', { allyImprison: imprison(1) }))], { policy: policyA })
    const base = play(ev)
    const all = play(ev, (b) => { b.addCrowdControlRes('a', 'r', 0.5); b.setCrowdControlImmunity('a', 'i', true); b.setDebuffBlock('a', 'block', 1) })
    expect(all.out).toEqual(base.out)
    expect(all.b.debuffBlocksLeft('a', 'block')).toBe(1)
    expect(new Battle(ev).run().allyCrowdControl).toBeUndefined()
  })
})
