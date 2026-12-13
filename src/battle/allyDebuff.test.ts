import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'
import { ALLY_DEBUFF } from './enemies'

// Enemy debuffs on allies (EnemyAttack.allyDebuff; local fork 2026-12-13, framework job pf-dmg, audit item 8): the Illumination
// Dragonfish's Nightly Luminosity (MCommon_DefenceRatioDown) and the Slacker's Go On, Delay More! (MCommon_AllDamageTypeTakenRatio).

type Debuff = NonNullable<EnemyAttack['allyDebuff']>
const DEF_DOWN: Debuff = { stat: 'def', value: 0.3, turns: 1, chance: 1, effectHitRate: 0, modifier: 'MCommon_DefenceRatioDown' }
const atk = (id: string, over: Partial<EnemyAttack> = {}): EnemyAttack => ({ id, target: 'single', multiplier: 1, adjacentMultiplier: 0, hits: 1, energy: 0, ...over })

function profile(id: string, attacks: EnemyAttack[], over: Partial<EnemyProfile> = {}): EnemyProfile {
  return { id, level: 95, atk: 1000, spd: 100, hp: 1e9, toughness: 900, res: 0.2, controlRes: 0, attacks, pattern: [attacks[0]!], ...over }
}
const enemy = (name: string, attacks: EnemyAttack[], over: Partial<EnemyProfile> = {}): EnemySpec =>
  ({ profile: profile(name, attacks, over), name, weaknesses: ['Fire'], rank: 'boss', interactions: [] })

/** A character that only waits (a Basic for no damage), SPD 100: first at each AV. */
const Waiter: Kit = {
  characterId: 'waiter',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.gainSkillPoints(1)) },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}
const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 0, scaling: 1 }], BREAK: [{ damage: 0 }] }) }
const member = (key: string, spd = 100): MemberSetup => ({
  key,
  kit: Waiter,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: spd },
  kernel: {
    unit: { characterId: 'waiter', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

function battle(wave: EnemySpec[], over: Partial<BattleSetup> = {}): Battle {
  const members = over.members ?? [member('a')]
  return new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile: wave[0]!.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'debuff', waves: [wave], targeting: 'highest-hp' },
    ...over,
  })
}

/** Per enemy hit: AV, the ally's DMG and its DEF against enemies / DMG taken multiplier as the hit lands (before its own debuff). */
const hits = (b: Battle, ally = 'a') => {
  const out: { at: number, damage: number, def: number, taken: number }[] = []
  b.timeline.bus.on('allyHit', (e) => { if (e.unit === ally) out.push({ at: Math.round(b.timeline.now), damage: e.damage, def: b.party.effectiveDef(ally), taken: b.party.damageTakenMultiplier(ally) }) })
  return out
}
const defMult = (def: number) => 1 - def / (def + 200 + 950)

describe('allyDebuff: DEF down', () => {
  it('lands after the hit; the next hit meets DEF -30%; it ends at the end of the ally\'s next turn (turns 1)', () => {
    // A hit at AV 100 (after the ally's turn), the ally's AV-200 turn ends the debuff, the AV-200 hit puts it on again.
    const b = battle([enemy('e', [atk('glow', { allyDebuff: DEF_DOWN })])])
    const log = hits(b)
    const atStart: number[] = []
    const expired: string[] = []
    b.timeline.bus.on('turnStart', (t) => { if (t.unit === 'a') atStart.push(b.party.effectiveDef('a')) })
    b.timeline.bus.on('modifierRemoved', (e) => { if (e.modifier.id.startsWith(ALLY_DEBUFF)) expired.push(`${Math.round(b.timeline.now)} ${e.reason} ${b.party.effectiveDef('a')}`) })
    b.run()
    expect(log[0]).toMatchObject({ at: 100, def: 1000 })
    expect(log[0]!.damage).toBeCloseTo(1000 * defMult(1000), 6)
    // AV 200: on at the ally's turn start (700), expired at its end (1,000); the hit met full DEF and put it back on.
    expect(atStart.slice(0, 2)).toEqual([1000, 700])
    expect(expired[0]).toBe('200 expired 1000')
    expect(log[1]!.damage).toBeCloseTo(1000 * defMult(1000), 6)
    expect(b.timeline.modifiers.has('a', `${ALLY_DEBUFF}MCommon_DefenceRatioDown:enemy1`)).toBe(true)
  })

  it('a faster enemy hits twice before the ally\'s turn: the second hit meets the lower DEF; same enemy, one debuff (no stacking)', () => {
    const b = battle([enemy('e', [atk('glow', { allyDebuff: DEF_DOWN })], { spd: 250 })], { members: [member('a', 90)] })
    const log = hits(b)
    b.run()
    expect(log[0]!.damage).toBeCloseTo(1000 * defMult(1000), 6)
    expect(log[1]!.damage).toBeCloseTo(1000 * defMult(700), 6)
    expect(log[1]!.def).toBe(700)
  })

  it('two enemies: one debuff each, summed (DEF -60%)', () => {
    const glow = atk('glow', { allyDebuff: DEF_DOWN })
    const b = battle([enemy('e1', [glow], { spd: 250 }), enemy('e2', [glow], { spd: 240 })], { members: [member('a', 90)] })
    const log = hits(b)
    b.run()
    // The third hit meets both enemies' debuffs.
    expect(log[1]!.def).toBeCloseTo(700, 9)
    expect(log[2]!.def).toBeCloseTo(400, 9)
  })

  it('chance: base x (1 + Effect Hit Rate) x (1 - Effect RES) x the hit chance, in expected value; again from the same enemy: 1 - (1 - p)^2', () => {
    const half: Debuff = { ...DEF_DOWN, turns: 3, chance: 0.5, effectHitRate: 0.2 }
    const b = battle([enemy('e', [atk('glow', { allyDebuff: half })], { spd: 250 })], { members: [member('a', 90), member('z', 90)] })
    b.enemies.setAllyEffectRes((ally) => (ally === 'z' ? 0.5 : 0))
    const a = hits(b, 'a')
    const z = hits(b, 'z')
    b.run()
    // A single-target hit: each of the two allies with chance 1/2. p(a) = 0.5 x 0.6 = 0.3; p(z) = 0.5 x 0.6 x 0.5 = 0.15.
    expect(a[1]!.def).toBeCloseTo(1000 * (1 - 0.3 * 0.3), 9)
    expect(z[1]!.def).toBeCloseTo(1000 * (1 - 0.3 * 0.15), 9)
    expect(a[2]!.def).toBeCloseTo(1000 * (1 - 0.3 * (1 - 0.7 ** 2)), 9)
  })

  it('a dispel of the modifier gives the DEF back', () => {
    const b = battle([enemy('e', [atk('glow', { allyDebuff: { ...DEF_DOWN, turns: 5 } })])], { cycles: 1 })
    b.run()
    expect(b.party.effectiveDef('a')).toBe(700)
    b.timeline.modifiers.remove('a', `${ALLY_DEBUFF}MCommon_DefenceRatioDown:enemy1`)
    expect(b.party.effectiveDef('a')).toBe(1000)
  })
})

describe('allyDebuff: DMG taken up', () => {
  it('DMG taken +30% on the next hit (a faster enemy)', () => {
    const up: Debuff = { stat: 'dmg-taken', value: 0.3, turns: 2, chance: 1, effectHitRate: 0, modifier: 'MCommon_AllDamageTypeTakenRatio' }
    const b = battle([enemy('e', [atk('lazy', { allyDebuff: up })], { spd: 250 })], { members: [member('a', 90)] })
    const log = hits(b)
    b.run()
    expect(log[0]!.taken).toBe(1)
    expect(log[1]!.taken).toBeCloseTo(1.3, 12)
    expect(log[1]!.damage / log[0]!.damage).toBeCloseTo(1.3, 9)
    expect(b.party.effectiveDef('a')).toBe(1000)
  })
})
