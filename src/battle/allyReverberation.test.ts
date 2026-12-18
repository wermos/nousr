import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// Reverberation and Strong Reverberation on allies (local fork 2026-12-13, job pf-cc; DESIGN.md "Ally crowd control"): the Spectral
// Envoy (MoC 1036 n3) and the Furiae Warrior (PF 2028 n1). MCommon_Unstable -> MCommon_Shake (Monster_W2_Valkyrie01_00_Ability.json):
// the next attack on a Reverberating ally makes it Strongly Reverberating (delay at once, Ultimate barred, next turn lost); the Envoy's
// Soul Warrant locks on and Heaven's Fall dispels it. Drawn only in the Monte Carlo option with `random.allyCc`.

const atk = (id: string, over: Partial<EnemyAttack> = {}): EnemyAttack => ({ id, target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, ...over })
const quiet = (id: string): EnemyAttack => atk(id, { target: 'none' })
const rv = (over: Partial<NonNullable<EnemyAttack['allyReverberation']>> = {}): NonNullable<EnemyAttack['allyReverberation']> =>
  ({ chance: 1, effectHitRate: 0, delay: 0.7, turns: 2, ...over })

function enemy(name: string, pattern: EnemyAttack[], spd = 125, over: Partial<EnemySpec> = {}): EnemySpec {
  const profile: EnemyProfile = { id: name, level: 95, atk: 100, spd, hp: 1e9, toughness: 600, res: 0.2, controlRes: 0, attacks: pattern, pattern }
  return { profile, name, weaknesses: ['Fire'], rank: 'boss', interactions: [], ...over }
}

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

const kernel = (res = 0): DamageKernel => ({ actionDamage: () => fakeResult({ BASIC: [{ damage: 0, scaling: 1 }] }, { ...ZERO_STATS, RES: res }) })

function setup(enemies: EnemySpec[], o: Partial<BattleSetup> & { res?: number } = {}): BattleSetup {
  const { res, ...rest } = o
  const keys = (o.members ?? [member('a', 100)]).map((m) => m.key)
  return {
    members: [member('a', 100)],
    policy: keys.flatMap((k) => [{ unit: k, use: 'ultimate' as const, when: [] }, { unit: k, use: 'basic' as const, when: [] }]),
    profile: enemies[0]!.profile,
    enemyCount: enemies.length,
    weaknesses: ['Fire'],
    cycles: 5,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: kernel(res),
    stage: { id: 'reverb', waves: [enemies], targeting: 'highest-hp' },
    ...rest,
  }
}

function actions(s: BattleSetup, unit = 'a'): string[] {
  const b = new Battle(s)
  const out: string[] = []
  b.timeline.bus.on('actionUsed', (e) => { if (e.actor === unit) out.push(`${Math.round(b.timeline.now * 10) / 10} ${e.kind}`) })
  b.run()
  return out
}

const CC = { seed: 1, allyCc: true } as const
// The boss (SPD 125) acts at 80 (Reverberation), 160 (a plain hit), then waits.
const reverbThenHit = (r = rv()) => enemy('boss', [atk('subdue', { allyReverberation: r }), atk('hit'), quiet('q1'), quiet('q2'), quiet('q3')])

describe('Reverberation and Strong Reverberation on allies (random.allyCc)', () => {
  it('the next attack makes it Strong: 70% delay at once and the next turn lost', () => {
    // 'a' (SPD 100) acts at 100; due at 200 when the hit at 160 lands: +70 AV -> 270, that turn lost, next at 370.
    const s = setup([reverbThenHit()], { random: CC })
    expect(actions(s).slice(0, 3)).toEqual(['100 basic', '370 basic', '470 basic'])
    const b = new Battle({ ...s, cycles: 3 })
    b.run()
    expect(b.allyCcCounts).toEqual({ reverberation: 1, strongReverberation: 1, dispelled: 0 })
  })

  it('the attack that inflicts it does not turn it Strong (the modifier comes after the damage)', () => {
    const b = new Battle(setup([enemy('boss', [atk('subdue', { allyReverberation: rv() }), quiet('q1'), quiet('q2'), quiet('q3')])], { random: CC, cycles: 3 }))
    const seen: Array<[boolean, string | undefined]> = []
    b.timeline.bus.on('enemyAttackDone', () => seen.push([b.isReverberating('a'), b.allyCrowdControlOf('a')]))
    b.run()
    expect(seen[0]).toEqual([true, undefined])
  })

  it('the expected-value run and a seeded run without allyCc leave it out', () => {
    const s = setup([reverbThenHit()])
    expect(actions(s).slice(0, 3)).toEqual(['100 basic', '200 basic', '300 basic'])
    expect(actions({ ...s, random: { seed: 1, allyTargets: true, crits: true } }).slice(0, 3)).toEqual(['100 basic', '200 basic', '300 basic'])
  })

  it('it lasts `turns` of the ally\'s turns: with 1 it is gone after its turn at 100, so the hit at 160 does nothing', () => {
    expect(actions(setup([reverbThenHit(rv({ turns: 1 }))], { random: CC })).slice(0, 3)).toEqual(['100 basic', '200 basic', '300 basic'])
  })

  it('the delay is the attack\'s own (the Furiae Warrior\'s 40%)', () => {
    expect(actions(setup([reverbThenHit(rv({ delay: 0.4 }))], { random: CC })).slice(0, 2)).toEqual(['100 basic', '340 basic'])
  })

  it('no Ultimate while Strongly Reverberating: it comes after the lost turn', () => {
    // 'a' may use its Ultimate from AV 161: Strong at 160 bars it until the lost turn at 270 has passed.
    const s = setup([reverbThenHit()], { members: [member('a', 100, 161)], random: CC })
    expect(actions(s).filter((x) => x.endsWith('ultimate'))[0]).toBe('270 ultimate')
    expect(actions({ ...s, random: { seed: 1 } }).filter((x) => x.endsWith('ultimate'))[0]).toBe('200 ultimate')
  })

  it('lands at min(1, chance x (1 + Effect Hit Rate) x (1 - Effect RES))', () => {
    const rate = (r: NonNullable<EnemyAttack['allyReverberation']>, res: number) => {
      let n = 0
      const seeds = 3000
      for (let seed = 1; seed <= seeds; seed++) {
        const b = new Battle(setup([enemy('boss', [atk('subdue', { allyReverberation: r }), quiet('q1'), quiet('q2')])], { res, cycles: 1, random: { seed, allyCc: true } }))
        b.run()
        n += b.allyCcCounts.reverberation
      }
      return n / seeds
    }
    expect(Math.abs(rate(rv({ chance: 0.35, effectHitRate: 0.36 }), 0.3) - 0.35 * 1.36 * 0.7)).toBeLessThan(0.03)
    expect(rate(rv({ chance: 0.7, effectHitRate: 0.36 }), 1)).toBe(0)
    expect(rate(rv({ chance: 0.8, effectHitRate: 0.36 }), 0)).toBe(1)
  })

  it('pick: 2 random allies holding neither when at least 3 do, else 1 (the Envoy\'s AoE)', () => {
    const count = (n: number) => {
      const members = ['a', 'b', 'c', 'd'].slice(0, n).map((k) => member(k, 100))
      const aoe = atk('revert', { target: 'aoe', allyReverberation: rv({ pick: { random: 2, minEligible: 3, fallback: 1 } }) })
      const b = new Battle(setup([enemy('boss', [aoe, quiet('q1'), quiet('q2')])], { members, cycles: 1, random: CC }))
      b.run()
      return b.allyCcCounts.reverberation
    }
    expect([count(4), count(3), count(2), count(1)]).toEqual([2, 2, 1, 1])
  })

  it('an ally holding Reverberation or Strong Reverberation is not given another (its turns are not refreshed)', () => {
    // The first Subdue at 80 Reverberates; the second at 160 hits it (Strong) and does not add another to the Strongly Reverberating ally.
    const b = new Battle(setup([enemy('boss', [atk('subdue', { allyReverberation: rv() }), atk('subdue', { allyReverberation: rv() }), quiet('q1'), quiet('q2')])], { cycles: 3, random: CC }))
    b.run()
    expect(b.allyCcCounts).toMatchObject({ reverberation: 1, strongReverberation: 1 })
  })

  it('while War Armor: no War Armor, no Reverberation', () => {
    const b = new Battle(setup([enemy('boss', [atk('collide', { allyReverberation: rv({ whileWarArmor: true }) }), quiet('q1')])], { cycles: 3, random: CC }))
    b.run()
    expect(b.allyCcCounts.reverberation).toBe(0)
  })

  it('an ally already under another crowd control keeps it (one lost turn); the delay still applies', () => {
    // The hit at 160 Imprisons 'a' first (its sink runs before), then turns its Reverberation Strong: the store keeps Imprisonment.
    const imprisonHit = atk('hit', { allyImprison: { chance: 1, effectHitRate: 0, delay: 0.3, rolls: 1 } })
    const b = new Battle(setup([enemy('boss', [atk('subdue', { allyReverberation: rv() }), imprisonHit, quiet('q1'), quiet('q2')])], { cycles: 3, random: CC }))
    const seen: Array<string | undefined> = []
    b.timeline.bus.on('enemyAttackDone', ({ attack }) => { if (attack === 'hit') seen.push(b.allyCrowdControlOf('a')) })
    b.run()
    expect(seen).toEqual(['imprison'])
    expect(b.allyCcCounts.strongReverberation).toBe(1)
  })

  it('without drawn enemy targets a single-target attack hits an ally with its aggro share: Reverberation lands at share x chance', () => {
    let n = 0
    const seeds = 2000
    for (let seed = 1; seed <= seeds; seed++) {
      const b = new Battle(setup([enemy('boss', [atk('subdue', { allyReverberation: rv() }), quiet('q1'), quiet('q2')])],
        { members: [member('a', 100), member('b', 100)], cycles: 1, random: { seed, allyCc: true } }))
      b.run()
      n += b.allyCcCounts.reverberation
    }
    // Two allies of one path: share 0.5 each, chance 1 -> 1 Reverberation per attack on average (not 2).
    expect(Math.abs(n / seeds - 1)).toBeLessThan(0.06)
  })

  it('without drawn enemy targets a single-target hit on two Reverberating allies turns each Strong with its share (0.5)', () => {
    let n = 0
    const seeds = 1000
    for (let seed = 1; seed <= seeds; seed++) {
      // The AoE at 80 Reverberates both; the single-target hit at 160 hits each with share 0.5.
      const s = setup([enemy('boss', [atk('wave', { target: 'aoe', allyReverberation: rv() }), atk('hit'), quiet('q1'), quiet('q2')])],
        { members: [member('a', 100), member('b', 100)], cycles: 2, random: { seed, allyCc: true } })
      const b = new Battle(s)
      b.run()
      n += b.allyCcCounts.strongReverberation
    }
    expect(Math.abs(n / seeds - 1)).toBeLessThan(0.08)
  })

  it('a downed ally leaves both states', () => {
    const b = new Battle(setup([reverbThenHit()], { cycles: 3, random: CC }))
    const seen: Array<[boolean, string | undefined]> = []
    b.timeline.bus.on('enemyAttackDone', ({ attack }) => {
      if (attack !== 'hit') return
      seen.push([b.isReverberating('a'), b.allyCrowdControlOf('a')])
      b.party.takeDamage('a', 1e12, 'boss1')
      seen.push([b.isReverberating('a'), b.allyCrowdControlOf('a')])
    })
    b.run()
    expect(seen).toEqual([[false, 'strong-reverberation'], [false, undefined]])
  })
})

describe('the Envoy\'s Soul Warrant lock and Heaven\'s Fall (strongReverberationLock)', () => {
  const fall = atk('fall', { multiplier: 6, dispelsStrongReverberation: true })
  const six = atk('six', { multiplier: 4 })
  const envoyLog = (s: BattleSetup) => {
    const b = new Battle(s)
    const log: string[] = []
    b.timeline.bus.on('enemyAction', (e) => log.push(`${Math.round(b.timeline.now * 10) / 10} ${e.enemy}:${e.attack}`))
    const acts: string[] = []
    b.timeline.bus.on('actionUsed', (e) => { if (e.actor === 'a') acts.push(`${Math.round(b.timeline.now * 10) / 10}`) })
    b.run()
    return { b, log, acts }
  }

  it('locks on when Strong lands, uses Heaven\'s Fall on that ally next, which dispels it: the ally gets its turn back, the delay stays', () => {
    // Boss (SPD 125): Reverberation at 80, hit at 160 -> 'a' Strong, 200 -> 270. The Envoy (SPD 100) acts at 100 (its pattern), then
    // at 200 Heaven's Fall on 'a' (dispel): 'a' acts at 270 (delayed, not lost).
    const envoy = enemy('envoy', [quiet('e1')], 100, { strongReverberationLock: { held: fall, else: six } })
    const { b, log, acts } = envoyLog(setup([reverbThenHit(), envoy], { random: CC }))
    expect(log).toContain('200 enemy2:fall')
    expect(acts.slice(0, 3)).toEqual(['100', '270', '370'])
    expect(b.allyCcCounts.dispelled).toBe(1)
  })

  it('Heaven\'s Fall\'s own DelayRatio sets the Envoy\'s next turn', () => {
    // As above: Heaven's Fall at 200 with DelayRatio 1.5 -> the Envoy's next action at 350 (not 300).
    const slowFall = { ...fall, delayRatio: 1.5 }
    const envoy = enemy('envoy', [quiet('e1')], 100, { strongReverberationLock: { held: slowFall, else: six } })
    const { log } = envoyLog(setup([reverbThenHit(), envoy], { random: CC }))
    const envoyActs = log.filter((x) => x.includes('enemy2:'))
    expect(envoyActs.slice(0, 3), log.join(' | ')).toEqual(['100 enemy2:e1', '200 enemy2:fall', '350 enemy2:e1'])
  })

  it('if the ally lost the state before the Envoy acts, it uses the other attack (Skill06)', () => {
    // 'a' at SPD 300 acts at 33.3, 66.7, 100, 133.3, then the hit at 160 -> Strong: due 166.7 + 23.3 -> 190 (lost). Envoy (SPD 50) at 200.
    const envoy = enemy('envoy', [quiet('e1')], 50, { strongReverberationLock: { held: fall, else: six } })
    const s = setup([reverbThenHit(rv({ turns: 5 })), envoy], { members: [member('a', 300)], random: CC, cycles: 3 })
    const { log } = envoyLog(s)
    expect(log, log.join(' | ')).toContain('200 enemy2:six')
    expect(log.some((x) => x.endsWith(':fall'))).toBe(false)
  })

  it('no lock in the expected-value run (no Strong Reverberation there)', () => {
    const envoy = enemy('envoy', [quiet('e1')], 100, { strongReverberationLock: { held: fall, else: six } })
    const { log } = envoyLog(setup([reverbThenHit(), envoy]))
    expect(log.some((x) => x.endsWith(':fall') || x.endsWith(':six'))).toBe(false)
  })

  it('no lock during its own turn: Strong landed by its own first action, its second action is still its pattern; the lock comes at its turn end', () => {
    // Boss (SPD 125) Reverberates 'a' at 80. The Envoy (SPD 100, 2 actions a turn) hits 'a' at 100 (Strong), then 'e2' (not Heaven's
    // Fall), locks on at its turn end, and uses Heaven's Fall at its next turn (200).
    const envoy = enemy('envoy', [atk('hit'), quiet('e2'), quiet('e3'), quiet('e4')], 100, { strongReverberationLock: { held: fall, else: six }, oneMorePerTurn: { extra: 1 } })
    const boss = enemy('boss', [atk('subdue', { allyReverberation: rv() }), quiet('q1'), quiet('q2'), quiet('q3')])
    const { log } = envoyLog(setup([boss, envoy], { random: CC, cycles: 3 }))
    const envoyActs = log.filter((x) => x.includes('enemy2:'))
    expect(envoyActs.slice(0, 3), log.join(' | ')).toEqual(['100 enemy2:hit', '100 enemy2:e2', '200 enemy2:fall'])
  })

  it('Heaven\'s Fall hits the ally it is locked on to (drawn targets, two allies)', () => {
    let falls = 0
    for (let seed = 1; seed <= 12; seed++) {
      const envoy = enemy('envoy', [quiet('e1')], 100, { strongReverberationLock: { held: fall, else: six } })
      const s = setup([reverbThenHit(), envoy], { members: [member('a', 100), member('b', 100)], random: { seed, allyCc: true, allyTargets: true }, cycles: 3 })
      const b = new Battle(s)
      b.timeline.bus.on('allyHit', ({ unit, attack, hits }) => {
        if (attack !== 'fall' || !(hits > 0)) return
        falls++
        expect(b.allyCrowdControlOf(unit), `seed ${seed}`).toBe('strong-reverberation')
      })
      b.run()
    }
    expect(falls).toBeGreaterThan(0)
  })

  it('a locked ally that leaves the field (untargetable, as Phainon\'s teammates) gets no Heaven\'s Fall: Skill06 by aggro, no crash', () => {
    let sixes = 0
    for (let seed = 1; seed <= 12; seed++) {
      const envoy = enemy('envoy', [quiet('e1')], 100, { strongReverberationLock: { held: fall, else: six } })
      const s = setup([reverbThenHit(), envoy], { members: [member('a', 100), member('b', 100)], random: { seed, allyCc: true, allyTargets: true }, cycles: 3 })
      const b = new Battle(s)
      b.timeline.bus.on('enemyAttackDone', ({ enemy }) => {
        const locked = b.enemies.ccLockOf('enemy2')
        if (enemy === 'enemy1' && locked !== undefined) b.party.setTargetable(locked, false)
      })
      b.timeline.bus.on('enemyAction', ({ attack }) => { if (attack === 'six') sixes++; expect(attack).not.toBe('fall') })
      b.timeline.bus.on('allyHit', ({ unit, attack, hits }) => { if (attack === 'six' && hits > 0) expect(b.party.standing()).toContain(unit) })
      b.run()
    }
    expect(sixes).toBeGreaterThan(0)
  })

  it('a taunt (forced target) on an untargetable ally leaves the attack to aggro: the other ally takes it, drawn or not', () => {
    for (const random of [undefined, { seed: 3, allyTargets: true }]) {
      const s = setup([enemy('boss', [atk('hit', { multiplier: 1 }), quiet('q1')])], { members: [member('a', 100), member('b', 100)], cycles: 1, ...(random && { random }) })
      const b = new Battle(s)
      b.enemies.setForcedTarget('enemy1', 'a')
      b.party.setTargetable('a', false)
      const hit: string[] = []
      b.timeline.bus.on('allyHit', ({ unit, hits }) => { if (hits > 0) hit.push(unit) })
      b.run()
      expect(hit).toEqual(['b'])
    }
  })

  it('while locked it has no extra action per turn; without a held attack (sequence AI) the lock lasts, a Weakness Break ends it', () => {
    const envoy = enemy('envoy', [quiet('e1')], 100, { strongReverberationLock: {}, oneMorePerTurn: { extra: 1 } })
    const s = setup([reverbThenHit(), envoy], { random: CC })
    const b = new Battle(s)
    const perTurn: number[] = []
    b.timeline.bus.on('turnStart', (t) => { if (t.unit === 'enemy2') perTurn.push(0) })
    b.timeline.bus.on('enemyAction', (e) => { if (e.enemy === 'enemy2') perTurn[perTurn.length - 1]! += 1 })
    b.run()
    // Turns at 100 (2 actions), 200 / 300 ... (1 action: locked since 160).
    expect(perTurn.slice(0, 3)).toEqual([2, 1, 1])
    expect(b.enemies.ccLockOf('enemy2')).toBe('a')
    b.timeline.bus.emit('weaknessBroken', { enemy: 'enemy2', attacker: 'a', element: 'Fire', at: 0, cycle: 1 })
    expect(b.enemies.ccLockOf('enemy2')).toBeUndefined()
  })
})
