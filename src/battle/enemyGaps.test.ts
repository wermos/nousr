import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { DmgTakenReduction, StackCounter } from '../stage/interactions'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// Enemy-side gaps found in the J3 / K3 / J1 recordings (local fork, 2026-12-07, framework ledger 76 / 77): AI decisions that branch on
// the first action of a turn or on the field (branch steps), a counter while holding stacks (the Winged Serpent's Torque Counter),
// summons acting soon after a summon turn, a DMG-taken reduction gated by the hit's kind (the Decaying Shadow's Fleeting Veil).

const atk = (id: string, over: Partial<EnemyAttack> = {}): EnemyAttack => ({ id, target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, ...over })
const branch = (when: 'first-action' | 'field-below', then: EnemyAttack, otherwise: EnemyAttack, repeat?: 'then' | 'else', fieldBelow?: number): EnemyAttack =>
  atk(`${when}?${then.id}:${otherwise.id}`, { target: 'none', kind: 'branch', branch: { when, then, else: otherwise, ...(repeat && { repeat }), ...(fieldBelow !== undefined && { fieldBelow }) } })

function profile(id: string, attacks: EnemyAttack[], over: Partial<EnemyProfile> = {}): EnemyProfile {
  return { id, level: 95, atk: 100, spd: 100, hp: 1e9, toughness: 600, res: 0.2, controlRes: 0, attacks, pattern: attacks, ...over }
}

function boss(attacks: EnemyAttack[], over: Partial<EnemySpec> = {}, prof: Partial<EnemyProfile> = {}): EnemySpec {
  return { profile: profile('boss', attacks, prof), name: 'boss', weaknesses: ['Fire'], rank: 'boss', ...over }
}

/** A Fire character whose Basic is `attacks` single-target attacks (30 Toughness each) of kernel kind `kind`. */
const striker = (attacks = 1, kind = 'BASIC'): Kit => ({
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
          for (let i = 0; i < attacks; i++) battle.attack({ attacker: self.key, ability: kind, parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] })
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

/** 1,000 per hit of each ability kind the tests use (an Elation hit with `elation`), 100 of Break DMG. */
const kernelOf = (elation = false): DamageKernel => ({
  actionDamage: () => fakeResult({
    ...Object.fromEntries(['BASIC', 'FUA', 'EXTRA', 'DOT', 'MEMO_SKILL', 'MEMO_TALENT'].map((k) => [k, [{ damage: 1000, scaling: 1, ...(elation && { elation: true as const }) }]])),
    BREAK: [{ damage: 100 }],
  }),
})

const ally = (key = 'a', kit: Kit = striker(), spd = 100): MemberSetup => ({
  key,
  kit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e6, def: 0, baseSpd: spd },
  kernel: {
    unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

function battle(waves: EnemySpec[][], cycles: number, over: Partial<BattleSetup> & { elation?: boolean } = {}): { b: Battle, log: string[] } {
  const { elation, ...rest } = over
  const members = rest.members ?? [ally()]
  const b = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile: waves[0]![0]!.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: kernelOf(elation),
    stage: { id: 'gaps', waves, targeting: 'highest-hp' },
    ...rest,
  })
  const log: string[] = []
  b.timeline.bus.on('enemyAction', (e) => log.push(`${Math.round(b.timeline.now * 10) / 10} ${e.enemy} ${e.attack}`))
  return { b, log }
}

describe('branch steps (an AI decision per action)', () => {
  const [a, b2, c, x] = [atk('a'), atk('b'), atk('c'), atk('x')]

  it('first-action: `then` only for the first action of a turn that started holding OneMorePerTurn; `!` on then keeps the step (the Winged Serpent)', () => {
    // Turn 1: the branch as the first action -> a, the step stays; the extra action meets it again -> b, the step is used up.
    const holder = battle([[boss([branch('first-action', a, b2, 'then'), c], { oneMorePerTurn: { extra: 1 } })]], 3)
    holder.b.run()
    expect(holder.log).toEqual(['100 enemy1 a', '100 enemy1 b', '200 enemy1 c', '200 enemy1 b', '300 enemy1 c', '300 enemy1 b'])
    // Not a holder: it never holds OneMore, so always `else`.
    const plain = battle([[boss([branch('first-action', a, b2, 'then'), c])]], 3)
    plain.b.run()
    expect(plain.log).toEqual(['100 enemy1 b', '200 enemy1 c', '300 enemy1 b'])
  })

  it('first-action with `!` on else (the Judge\'s Name the Culprit): as a later action it uses `else` and stays; the next turn opens with `then`', () => {
    const { b, log } = battle([[boss([x, branch('first-action', a, b2, 'else')], { oneMorePerTurn: { extra: 1 } })]], 3)
    b.run()
    expect(log).toEqual(['100 enemy1 x', '100 enemy1 b', '200 enemy1 a', '200 enemy1 x', '300 enemy1 a', '300 enemy1 x'])
  })

  it('field-below: `then` while fewer than N enemies stand, else `else`; the step is used up either way', () => {
    const below = battle([[boss([branch('field-below', a, b2, undefined, 2)])]], 2)
    below.b.run()
    expect(below.log).toEqual(['100 enemy1 a', '200 enemy1 a'])
    const full = battle([[boss([branch('field-below', a, b2, undefined, 1)])]], 2)
    full.b.run()
    expect(full.log).toEqual(['100 enemy1 b', '200 enemy1 b'])
  })

  it('a nested branch in the else position decides in turn; the outer branch says whether the step stays (the Dark Sun Gryphon, MoC 1037)', () => {
    // "first?a!:field<N?b:c": the first action of a turn -> a and the step stays; a later action -> b below N enemies, else c; used up.
    // Turn 2 opens with x (step 2); its extra action meets the branch again as a later action.
    const nested = (fieldBelow: number) => branch('first-action', a, branch('field-below', b2, c, undefined, fieldBelow), 'then')
    const below = battle([[boss([nested(2), x], { oneMorePerTurn: { extra: 1 } })]], 2)
    below.b.run()
    expect(below.log).toEqual(['100 enemy1 a', '100 enemy1 b', '200 enemy1 x', '200 enemy1 b'])
    const full = battle([[boss([nested(1), x], { oneMorePerTurn: { extra: 1 } })]], 2)
    full.b.run()
    expect(full.log).toEqual(['100 enemy1 a', '100 enemy1 c', '200 enemy1 x', '200 enemy1 c'])
  })
})

describe('stack-counter (the Winged Serpent\'s Whirl and Torque Counter)', () => {
  const [charge, rel, ctr, x] = [atk('charge', { target: 'none', kind: 'charging' }), atk('rel'), atk('ctr', { target: 'aoe' }), atk('x')]
  const counter = (stacks: number): StackCounter => ({ kind: 'stack-counter', enteredBy: 'charge', stacks, counter: 'ctr', release: 'rel', restartsExtraActions: true })
  // SPD 50: its turns at AV 200, 400, ...; the ally (SPD 100) acts at 100, 200, ... and wins AV ties.
  const serpent = (stacks: number, prof: Partial<EnemyProfile> = {}) =>
    boss([charge, rel, x], { oneMorePerTurn: { extra: 1, stops: ['charge'], restarts: ['rel'] }, interactions: [counter(stacks)] }, { spd: 50, attacks: [charge, rel, x, ctr], ...prof })

  it('each ally attack that hits it while it holds stacks makes it counter at once; at 0 the charge ends, its release is skipped and its extra action comes back', () => {
    const { b, log } = battle([[serpent(2)]], 4)
    b.run()
    // AV 200: charge (stops its extra action). AV 300 and 400: a counter each; the second empties it: no `rel`, and at AV 400 it acts
    // twice again (x, then charge).
    expect(log.slice(0, 5)).toEqual(['200 enemy1 charge', '300 enemy1 ctr', '400 enemy1 ctr', '400 enemy1 x', '400 enemy1 charge'])
    expect(log).not.toContain('400 enemy1 rel')
  })

  it('with stacks left at its turn it releases (one action: the charge stopped its extra action)', () => {
    const { b, log } = battle([[serpent(5)]], 4)
    b.run()
    expect(log.slice(0, 4)).toEqual(['200 enemy1 charge', '300 enemy1 ctr', '400 enemy1 ctr', '400 enemy1 rel'])
    expect((b as unknown as { enemyMechanics: { counterOf(e: string): number } }).enemyMechanics.counterOf('enemy1')).toBe(0)
  })

  it('once per ally per turn: two attacks of one action set off one counter', () => {
    const { b, log } = battle([[serpent(5)]], 3, { members: [ally('a', striker(2))] })
    b.run()
    expect(log.filter((l) => l.startsWith('300 ')).length).toBe(1)
  })

  it('a Weakness Break ends the charge (no counter, release skipped); a rule that blocks out-of-turn actions stops counters', () => {
    // Toughness 90: the AV 300 hit breaks it.
    const broken = battle([[serpent(5, { toughness: 90 })]], 6)
    broken.b.run()
    expect(broken.log).not.toContain('300 enemy1 ctr')
    // Broken at AV 300 (delayed to 450): the release is skipped and its extra action is back (x, then a new charge).
    expect(broken.log.slice(0, 3)).toEqual(['200 enemy1 charge', '450 enemy1 x', '450 enemy1 charge'])
    const blocked = battle([[serpent(5)]], 4)
    blocked.b.enemies.addActionBlock(() => true)
    blocked.b.run()
    expect(blocked.log.some((l) => l.endsWith(' ctr'))).toBe(false)
    expect(blocked.log.slice(0, 2)).toEqual(['200 enemy1 charge', '400 enemy1 rel'])
  })
})

describe('summons that act soon after a summon turn (skill-summons on a summon attack)', () => {
  it('each summon\'s first turn comes after its own delay, not a full gauge (the Judge\'s Pheasants 0.1 / 0.5)', () => {
    const graze = atk('graze')
    const pheasant: EnemySpec = { profile: profile('pheasant', [graze], { spd: 100 }), name: 'pheasant', weaknesses: ['Fire'], rank: 'minion' }
    const call = atk('call', { target: 'none', kind: 'summon' })
    const judge = boss([call, atk('idle', { target: 'none' })], {
      summons: [{ spec: pheasant, count: 2 }],
      interactions: [{ kind: 'skill-summons', skill: 'call', summons: [{ key: 'pheasant', delay: 0.1 }, { key: 'pheasant', delay: 0.5 }], replace: false }],
    })
    const { b, log } = battle([[judge]], 1)
    b.run()
    expect(log).toEqual(['100 enemy1 call', '110 enemy2 graze', '150 enemy3 graze'])
  })
})

describe('dmg-taken-reduction (the Decaying Shadow\'s Fleeting Veil)', () => {
  const veil: DmgTakenReduction = { kind: 'dmg-taken-reduction', reduction: 0.1, attackTypes: ['BPSkill', 'Insert', 'Maze', 'Normal', 'Pursued', 'Ultra'] }
  const dealt = (kind: string, elation = false, def: DmgTakenReduction = veil) => {
    const { b } = battle([[boss([atk('idle', { target: 'none' })], { interactions: [def] }, { toughness: 1e9 })]], 1, { members: [ally('a', striker(1, kind))], elation })
    const out: number[] = []
    b.timeline.bus.on('damageDealt', (d) => out.push(d.damage))
    b.run()
    return out[0]
  }

  it('x0.9 on Basic / Skill / Ultimate / Follow-up / Additional hits; not on DoT, Break or Elation DMG', () => {
    expect(dealt('BASIC')).toBeCloseTo(900)
    expect(dealt('FUA')).toBeCloseTo(900)
    expect(dealt('EXTRA')).toBeCloseTo(900)
    expect(dealt('DOT')).toBeCloseTo(1000)
    expect(dealt('BASIC', true)).toBeCloseTo(1000)
    // Without Pursued (Additional DMG) or Normal in its list, those hits are not reduced; with ElationDamage listed, Elation DMG is.
    const narrow: DmgTakenReduction = { kind: 'dmg-taken-reduction', reduction: 0.1, attackTypes: ['BPSkill', 'ElationDamage'] }
    expect(dealt('EXTRA', false, narrow)).toBeCloseTo(1000)
    expect(dealt('BASIC', false, narrow)).toBeCloseTo(1000)
    expect(dealt('FUA', true, { ...narrow, attackTypes: ['Insert', 'ElationDamage'] })).toBeCloseTo(900)
  })

  // Review EA-8: memosprite skill hits are AttackType Servant (Servant_PlayerBoyServant_30_Skill01_Phase02); the veil does not list it.
  it('memosprite hits (AttackType Servant) only when Servant is listed', () => {
    expect(dealt('MEMO_SKILL')).toBeCloseTo(1000)
    expect(dealt('MEMO_TALENT')).toBeCloseTo(1000)
    expect(dealt('MEMO_SKILL', false, { ...veil, attackTypes: [...veil.attackTypes, 'Servant'] })).toBeCloseTo(900)
  })
})
