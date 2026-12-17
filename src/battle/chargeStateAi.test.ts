import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { ChargeState, ChargeStateAi, EnemyInteraction } from '../stage/interactions'
import { parseInteractions } from '../stage/interactions'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'
import { CHARGE_STATE_SPD } from './enemyMechanics'

// A charge state's turns (ChargeStateAi; local fork 2026-12-13, the Guide of Withering and Decay's Fragrance of Death:
// Monster_W4_Pollux_00_IF_AI "Strengthen" groups, IF_Skill04 / 05, _Strengthen, _RemoveOneMore, the Arms' _IF_Shield) and the
// negative-hp fatal attack (IF_Skill06). Generic, from the stage data.

const atk = (id: string, multiplier = 1, target: EnemyAttack['target'] = 'single'): EnemyAttack => ({ id, target, multiplier, adjacentMultiplier: 0, hits: 1, energy: 0 })
const A = atk('a')
const B = atk('b')
const S6 = atk('s6')
const P = atk('p')
const R = atk('r', 0, 'none')
const ARM1 = atk('arm1', 0)
const ARM2 = atk('arm2', 0)

function profile(id: string, hp: number, over: Partial<EnemyProfile> = {}): EnemyProfile {
  return { id, level: 95, atk: 100, spd: 100, hp, toughness: 900, res: 0.2, controlRes: 0, attacks: [A, B, S6, P, R], pattern: [A, B], ...over }
}

function enemy(name: string, hp: number, interactions: EnemyInteraction[] = [], over: Partial<EnemySpec> = {}, prof: Partial<EnemyProfile> = {}): EnemySpec {
  return { profile: profile(name, hp, prof), name, weaknesses: ['Fire'], rank: 'boss', interactions, ...over }
}

/** A Fire character: Basic, 30 toughness, 1,000 DMG, SPD 100 (first at each AV). */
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
  actionDamage: (request: DamageRequest) => {
    const sum = (stat: string) => (request.injectedBuffs ?? []).filter((b) => b.stat === stat).reduce((s, b) => s + b.value, 0)
    return fakeResult({ BASIC: [{ damage: 1000 * (1 + sum('FINAL_DMG')) * (1 + sum('VULNERABILITY')), scaling: 1 }], BREAK: [{ damage: 0 }] })
  },
}

/** The ally: 100,000 HP (an enemy hit of multiplier 1 takes 100), no DEF. */
const member = (maxHp = 100_000, key = 'a'): MemberSetup => ({
  key,
  kit: Striker,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp, def: 0, baseSpd: 100 },
  kernel: {
    unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

function battle(boss: EnemySpec, over: Partial<BattleSetup> = {}, target?: string): Battle {
  return new Battle({
    members: [member()],
    policy: [{ unit: 'a', use: 'basic', when: [], ...(target !== undefined && { enemyTarget: target }) }],
    profile: boss.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles: 20,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'state-ai', waves: [[boss]], targeting: 'highest-hp' },
    ...over,
  })
}

/** Full after its first turn (two hits of 0.1% Max HP x fill 1,000 = 2: full at the first); counter `counter` x its Max HP. */
const charge = (stateAi: ChargeStateAi | undefined, counter = 0.3): ChargeState => ({
  kind: 'charge-state', dmgReduction: 0, toughnessProtection: true, fill: 1000, counter, emptyHpLoss: 0, actionDelay: 0, ...(stateAi !== undefined && { stateAi }),
})
const arm = (name: string, weak: EnemySpec['weaknesses'], spd = 1): EnemySpec =>
  enemy(name, 600_000, [], { rank: 'minion', weaknesses: weak }, { toughness: 30, spd, attacks: [ARM1, ARM2], pattern: [ARM1] })
const linked: EnemyInteraction = { kind: 'linked-summons', summons: [{ key: 'armL', place: 'before' }, { key: 'armR', place: 'after' }], sharedHp: true }

const actions = (b: Battle) => {
  const out: string[] = []
  b.timeline.bus.on('enemyAction', (e) => out.push(`${Math.round(b.timeline.now)} ${e.enemy} ${e.attack}`))
  b.timeline.bus.on('enemyChargeState', (e) => out.push(`${Math.round(e.at)} ${e.state}`))
  return out
}

describe('charge-state stateAi: its turns in the state', () => {
  it('rotations: its phase order in the state from the entry; no per-turn action in a turn of an alone step; at the end its own order goes on', () => {
    // Its AV-100 turn: a, then its per-turn p; full -> the state after the turn: (s6 a b) from s6; s6 alone (no p), a with p. The
    // ally's 1,000 per AV empties the 3,000 counter at AV 400 (before its turn): broken; the last state step was a (AV 300): its own
    // order goes on with b.
    const boss = enemy('boss', 10_000, [charge({ rotations: [{ phase: 1, pattern: ['s6', 'a', 'b'], alone: ['s6'] }] })], { perTurn: P })
    const b = battle(boss, { cycles: 6 })
    const log = actions(b)
    b.run()
    expect(log.slice(0, 8)).toEqual(['100 enemy1 a', '100 enemy1 p', '100 active', '200 enemy1 s6', '300 enemy1 a', '300 enemy1 p', '400 spent', '425 charging'])
    // After its break: b first (the order goes on), with its per-turn action back.
    const after = log.slice(8).filter((l) => l.includes('enemy1'))
    expect(after.slice(0, 2).map((l) => l.split(' ')[2])).toEqual(['b', 'p'])
  })

  it('a step its own order lacks starts it over at the end; a phase not listed keeps its order and its per-turn action', () => {
    // Counter 2,000: empty at AV 300, after s6 (AV 200): the next state step is r, not in its own order -> its own order from a.
    const boss = enemy('boss', 10_000, [charge({ rotations: [{ phase: 1, pattern: ['s6', 'r', 'b'], alone: ['s6'] }] }, 0.2)], { perTurn: P })
    const b = battle(boss, { cycles: 5 })
    const all = actions(b)
    b.run()
    expect(all.slice(0, 6)).toEqual(['100 enemy1 a', '100 enemy1 p', '100 active', '200 enemy1 s6', '300 spent', '325 charging'])
    // Its break-delayed turn: a (from the start of its own order), then p.
    expect(all.filter((l) => /enemy1 /.test(l)).slice(3, 5).map((l) => l.split(' ')[2])).toEqual(['a', 'p'])
    const other = enemy('boss', 10_000, [charge({ rotations: [{ phase: 2, pattern: ['s6'], alone: ['s6'] }] })], { perTurn: P })
    const c = battle(other, { cycles: 3 })
    const raw = actions(c)
    c.run()
    expect(raw.filter((l) => /enemy1 /.test(l)).map((l) => l.split(' ')[2]).slice(0, 6)).toEqual(['a', 'p', 'b', 'p', 'a', 'p'])
  })

  it('spd: its SPD + the share of its base SPD in the state, gone at its break', () => {
    const b = battle(enemy('boss', 10_000, [charge({ spd: 0.05 })], { perTurn: P }), { cycles: 6 })
    // Read at its pattern actions: AV 100 charging; in the state; after its break.
    const spd: string[] = []
    b.timeline.bus.on('enemyChargeState', (e) => spd.push(e.state))
    b.timeline.bus.on('enemyAction', (e) => { if (e.attack !== 'p') spd.push(`${b.timeline.spd('enemy1').toFixed(2)} ${String(b.timeline.modifiers.has('enemy1', CHARGE_STATE_SPD))}`) })
    const log = actions(b)
    b.run()
    // Its next turn comes sooner at SPD 105 (AV 195 instead of 200).
    expect(log.slice(0, 6)).toEqual(['100 enemy1 a', '100 enemy1 p', '100 active', '195 enemy1 b', '195 enemy1 p', '290 enemy1 a'])
    expect(spd.slice(0, 4)).toEqual(['100.00 false', 'active', '105.00 true', '105.00 true'])
    const after = spd.indexOf('charging')
    expect(spd[after - 1]).toBe('spent')
    expect(spd[after + 1]).toBe('100.00 false')
  })

  it('spdPerTurn: + that share more at the end of each of its turns in the state, not the turn it entered it in', () => {
    // Entered after its AV-100 turn (that turn's end adds nothing): 105 at its AV-195 turn, 110 at the next (195.2 + 100 / 1.1 = 286.1), 115 after (+ 100 / 1.15).
    const b = battle(enemy('boss', 10_000, [charge({ spd: 0.05, spdPerTurn: 0.05 }, 0.5)], { perTurn: P }), { cycles: 7 })
    const spd: string[] = []
    b.timeline.bus.on('enemyChargeState', (e) => spd.push(e.state))
    b.timeline.bus.on('enemyAction', (e) => { if (e.attack !== 'p') spd.push(`${Math.round(b.timeline.now * 10) / 10} ${b.timeline.spd('enemy1').toFixed(2)}`) })
    b.run()
    expect(spd.filter((l) => / /.test(l)).slice(0, 4)).toEqual(['100 100.00', '195.2 105.00', '286.1 110.00', '373.1 115.00'])
    // After its break: back to its own SPD.
    const after = spd.slice(spd.indexOf('charging') + 1).filter((l) => / /.test(l))
    expect(after[0]?.split(' ')[1]).toBe('100.00')
    // Its turns while it charges add nothing (fill 250: two turns to fill; the state from its AV-200 turn's end).
    const c = battle(enemy('boss', 10_000, [{ ...charge({ spd: 0.05, spdPerTurn: 0.05 }, 0.5), fill: 250 }], { perTurn: P }), { cycles: 3 })
    const slow: string[] = []
    c.timeline.bus.on('enemyAction', (e) => { if (e.attack !== 'p') slow.push(`${Math.round(c.timeline.now * 10) / 10} ${c.timeline.spd('enemy1').toFixed(2)}`) })
    c.run()
    expect(slow.slice(0, 3)).toEqual(['100 100.00', '200 100.00', '295.2 105.00'])
  })
})

describe('charge-state stateAi: restore and summons', () => {
  // The ally breaks the L Arm (Fire, a 30 bar) with every Basic; the Arms (SPD 1) act only when made to.
  const guide = (ai: ChargeStateAi) => enemy('boss', 1_000_000, [linked, charge(ai, 0.9)], {
    perTurn: P, summons: [{ spec: arm('armL', ['Fire']), count: 1 }, { spec: arm('armR', ['Ice']), count: 1 }],
  })

  it('restoreAttack: its per-turn action every other time an Arm is broken; the restore ends the break and the Arm acts at once with its state attack', () => {
    const b = battle(guide({ restoreAttack: 'r', summonsAttack: 'arm2' }), { cycles: 4 }, 'armL')
    const log = actions(b)
    const brokenAtRestore: boolean[] = []
    b.timeline.bus.on('enemyAction', (e) => { if (e.attack === 'r') brokenAtRestore.push(b.enemies.isBroken('enemy2')) })
    b.run()
    expect(brokenAtRestore.length).toBeGreaterThan(0)
    expect(brokenAtRestore.every((x) => !x)).toBe(true)
    // AV 100: the ally breaks the L Arm first (still charging: no restore: p), then the state. AV 200 / 300 / 400: the Arm broken
    // again each time: r (the Arm acts at once: arm2), p, r.
    const per = log.filter((l) => / enemy1 (p|r)$/.test(l)).map((l) => l.split(' ')[0] + ' ' + l.split(' ')[2])
    expect(per.slice(0, 4)).toEqual(['100 p', '200 r', '300 p', '400 r'])
    const arms = log.filter((l) => / enemy2 /.test(l)).map((l) => l.split(' ')[0] + ' ' + l.split(' ')[2])
    expect(arms.slice(0, 2)).toEqual(['200 arm2', '400 arm2'])
  })

  it('summonsAttack: entering the state ends the Arms\' breaks; they use it until its break ends, then their own attack', () => {
    // The Arms act (SPD 350: every ~28.6 AV). Fill 250: four boss hits (two turns) fill the gauge; counter 0.0025 x 1,000,000 = 2,500:
    // the ally's 1,000 per AV on the boss empties it at AV 500; its break ends at its AV-525 turn.
    const boss = enemy('boss', 1_000_000, [linked, { ...charge({ summonsAttack: 'arm2' }, 0.0025), fill: 250 }], {
      perTurn: P, summons: [{ spec: arm('armL', ['Fire'], 350), count: 1 }, { spec: arm('armR', ['Ice'], 350), count: 1 }],
    })
    const b = battle(boss, { cycles: 6 }, 'boss')
    const log = actions(b)
    b.run()
    const armL = log.filter((l) => / enemy2 /.test(l) || /spent|charging|active/.test(l)).map((l) => l.replace(' enemy2', ''))
    const between = (from: string, to: string) => armL.slice(armL.indexOf(from) + 1, armL.indexOf(to)).map((l) => l.split(' ')[1])
    expect(new Set(between(armL[0]!, '200 active'))).toEqual(new Set(['arm1']))
    expect(new Set(between('200 active', '500 spent'))).toEqual(new Set(['arm2']))
    // Still arm2 while the boss is broken (until its break ends), arm1 once it charges again.
    expect(between('500 spent', '525 charging')).toEqual(['arm2'])
    expect(armL[armL.indexOf('525 charging') + 1]).toMatch(/arm1$/)
  })

  it('the Arms\' breaks end at the entry (their Toughness refilled)', () => {
    // The L Arm broken at AV 100 by the ally (before the boss's turn); the state after the boss's turn ends the break.
    const b = battle(guide({ summonsAttack: 'arm2' }), { cycles: 1 }, 'armL')
    const seen: string[] = []
    b.timeline.bus.on('enemyChargeState', (e) => { if (e.state === 'active') seen.push(`${String(b.enemies.isBroken('enemy2'))}`) })
    b.timeline.bus.on('toughnessRecovered', (e) => seen.push(`recovered ${e.enemy}`))
    b.run()
    expect(seen).toEqual(['true', 'recovered enemy2'])
    expect(b.enemies.isBroken('enemy2')).toBe(false)
  })
})

describe('negative-hp fatalAttack', () => {
  // The boss's AoE x takes 1,100 of each ally's HP: a (1,000 HP) goes to -100 (allowed), z (100,000) stands above 0; its AV-200 b
  // starts with a below 0 too (not the fatal one); its AV-300 turn uses s6.
  const X = atk('x', 1, 'aoe')
  const fight = (fatal: string | undefined) => {
    const boss = enemy('boss', 1_000_000, [{ kind: 'negative-hp', turns: 5, dmgDown: 0, breakDown: 0, ...(fatal !== undefined && { fatalAttack: fatal }) }], {}, { atk: 1100, pattern: [X, B, S6], attacks: [X, B, S6] })
    const b = battle(boss, { cycles: 3, members: [member(1000), member(100_000, 'z')], policy: [{ unit: 'a', use: 'basic', when: [] }, { unit: 'z', use: 'basic', when: [] }] })
    const downs: string[] = []
    b.timeline.bus.on('unitDowned', (e) => downs.push(`${Math.round(b.timeline.now)} ${e.unit}`))
    return { b, downs }
  }

  it('its attack downs every ally below 0 HP as it starts', () => {
    const { b, downs } = fight('s6')
    b.run()
    expect(downs).toEqual(['300 a'])
  })

  // Job as-n2-calib: Hyacine and Little Ica both below 0 crashed the fatal loop ("No combatant hyacine.little_ica in the party").
  it('a memosprite whose owner it downs has left the party: skipped, no error', () => {
    const { b, downs } = fight('s6')
    b.addMemosprite({ id: 'a.m', owner: 'a', name: 'm', maxHp: 1000, baseAggro: 4, baseSpd: 1, suspended: true, takeTurn: () => undefined })
    b.run()
    expect(downs[0]).toBe('300 a')
    expect(b.party.has('a.m')).toBe(false)
  })

  it('without it the ally below 0 HP stands until its countdown', () => {
    const { b, downs } = fight(undefined)
    b.run()
    expect(downs).toEqual([])
  })
})

describe('parse', () => {
  it('reads state_ai and fatal_attack; bad values are problems', () => {
    const problems: string[] = []
    const out = parseInteractions('g', 'enemies.g', [
      { kind: 'charge-state', dmg_reduction: 0.9, fill: 0.2, counter: 0.3, empty_hp_loss: 0.15, action_delay: 2,
        state_ai: { rotations: [{ phase: 2, pattern: ['skill06', 'skill03', 'skill02'], alone: ['skill06'] }], restore_attack: 'skill04', summons_attack: 'skill02', spd: 0.05, spd_per_turn: 0.05 } },
      { kind: 'negative-hp', turns: 2, dmg_down: 0.9, fatal_attack: 'skill06' },
    ], problems, [], [])
    expect(problems).toEqual([])
    expect((out[0] as ChargeState).stateAi).toEqual({ rotations: [{ phase: 2, pattern: ['skill06', 'skill03', 'skill02'], alone: ['skill06'] }], restoreAttack: 'skill04', summonsAttack: 'skill02', spd: 0.05, spdPerTurn: 0.05 })
    expect(out[1]).toMatchObject({ fatalAttack: 'skill06' })
    const bad: string[] = []
    parseInteractions('g', 'enemies.g', [
      { kind: 'charge-state', dmg_reduction: 0.9, fill: 0.2, counter: 0.3, empty_hp_loss: 0.15, action_delay: 2,
        state_ai: { rotations: [{ phase: 2, pattern: [] }, { phase: 1, pattern: ['a'], alone: ['b'] }], spd: -1, restore_attack: 4 } },
    ], bad, [], [])
    expect(bad.join('\n')).toMatch(/rotations\[0\]/)
    expect(bad.join('\n')).toMatch(/rotations\[1\]\.alone/)
    expect(bad.join('\n')).toMatch(/spd/)
    expect(bad.join('\n')).toMatch(/restore_attack/)
  })
})
