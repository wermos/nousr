import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { ChargeState, EnemyInteraction } from '../stage/interactions'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import { type EnemySpec, LOCK_ON_SPD } from './enemies'

// Enemy pressure (local fork, 2026-12-05, framework ledger row 48): an enemy's own order (extra actions, lock-ons, an action every
// turn), what its attacks do to allies (Max-HP DMG, random targets, a main target, DoTs, Toughness lost to Shields), retaliation,
// negative HP, a charge state's entry attack. Generic, from the stage data.

const atk = (id: string, over: Partial<EnemyAttack> = {}): EnemyAttack => ({ id, target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, ...over })

function profile(id: string, attacks: EnemyAttack[], over: Partial<EnemyProfile> = {}): EnemyProfile {
  return { id, level: 95, atk: 100, spd: 100, hp: 1e9, toughness: 600, res: 0.2, controlRes: 0, attacks, pattern: attacks, ...over }
}

function boss(attacks: EnemyAttack[], over: Partial<EnemySpec> = {}, prof: Partial<EnemyProfile> = {}): EnemySpec {
  return { profile: profile('boss', attacks, prof), name: 'boss', weaknesses: ['Fire'], rank: 'boss', ...over }
}

/** A Fire character: Basic, single target, 30 Toughness; with `hpCost` it first pays that much of its own HP. */
const striker = (hpCost = 0): Kit => ({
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
          if (hpCost > 0) battle.party.consumeHp(self.key, hpCost, self.key)
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] })
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

/** 1,000 per Basic x (1 + FINAL_DMG) x (1 + FINAL_DMG_MULTIPLY); no Break DMG. Records each request's injected buffs. */
const seen: DamageRequest[] = []
const kernel: DamageKernel = {
  actionDamage: (request: DamageRequest) => {
    seen.push(request)
    const sum = (stat: string) => (request.injectedBuffs ?? []).filter((b) => b.stat === stat).reduce((s, b) => s + b.value, 0)
    const mult = (request.injectedBuffs ?? []).filter((b) => b.stat === 'FINAL_DMG_MULTIPLY').reduce((s, b) => s * (1 + b.value), 1)
    return fakeResult({ BASIC: [{ damage: 1000 * (1 + sum('FINAL_DMG')) * mult, scaling: 1 }], BREAK: [{ damage: 0 }] })
  },
}

/** An ally: 1,000 HP, no DEF (an enemy hit of x ATK takes 100x), SPD 100 (AV 100, 200, ...). */
const ally = (key = 'a', hpCost = 0): MemberSetup => ({
  key,
  kit: striker(hpCost),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1000, def: 0, baseSpd: 100 },
  kernel: {
    unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

function battle(enemy: EnemySpec, cycles: number, over: Partial<BattleSetup> = {}): { b: Battle, log: string[] } {
  const members = over.members ?? [ally()]
  const b = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile: enemy.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'pressure', waves: [[enemy]], targeting: 'highest-hp' },
    ...over,
  })
  const log: string[] = []
  b.timeline.bus.on('enemyAttack', (e) => log.push(`${Math.round(b.timeline.now * 10) / 10} ${e.attack}`))
  return { b, log }
}

const hp = (b: Battle, key = 'a') => b.party.get(key).hp

describe('the enemy\'s own order', () => {
  it('extraTurns: after the attack it takes that many more actions at once, each the next step of its pattern', () => {
    const [a, b2, c] = [atk('a'), atk('b'), atk('c')]
    const { b, log } = battle(boss([a, b2, c], { extraTurns: { a: 2 } }), 2)
    b.run()
    expect(log).toEqual(['100 a', '100 b', '100 c', '200 a', '200 b', '200 c'])
    const plain = battle(boss([a, b2, c]), 2)
    plain.b.run()
    expect(plain.log).toEqual(['100 a', '200 b'])
  })

  it('lockOn: one lock-on attack per turn (the action after it starts, then the first of each turn), SPD up meanwhile', () => {
    const [g, s2, s5, t, saw] = [atk('glower'), atk('s2'), atk('s5'), atk('teeth'), atk('saw')]
    const spec = boss([g, s2, s5], { extraTurns: { glower: 2 }, lockOn: { glower: { attacks: [t, t, saw], spdPct: 0.5 } } })
    const { b, log } = battle(spec, 3)
    const spd: number[] = []
    b.timeline.bus.on('enemyAttack', () => spd.push(b.timeline.spd('enemy1')))
    b.run()
    // Turn 1 (AV 100): Glower, its first Teethgrind, then the pattern's next step. SPD 150 until the Saw: turns at 166.7 and 233.3,
    // then back to SPD 100 (the next turn at 333.3).
    expect(log).toEqual(['100 glower', '100 teeth', '100 s2', '166.7 teeth', '233.3 saw', '333.3 s5'])
    expect(spd).toEqual([100, 150, 150, 150, 150, 100])
    expect(b.timeline.modifiers.on('enemy1').some((m) => m.id === LOCK_ON_SPD)).toBe(false)
  })

  it('lockOn: a Weakness Break ends it (the attacks left are not used) and its SPD up', () => {
    const [g, s2, s5, t, saw] = [atk('glower'), atk('s2'), atk('s5'), atk('teeth'), atk('saw')]
    // Toughness 60: the ally's Basics at 100 and 200 break it after its Teethgrind turn at 166.7.
    const spec = boss([g, s2, s5], { extraTurns: { glower: 2 }, lockOn: { glower: { attacks: [t, t, saw], spdPct: 0.5 } } }, { toughness: 60 })
    const { b, log } = battle(spec, 4)
    const lockedAtBreak: number[] = []
    b.timeline.bus.on('weaknessBroken', () => lockedAtBreak.push(b.enemies.lockedAttacks('enemy1').length, b.timeline.spd('enemy1')), { priority: -1 })
    b.run()
    // The first break (the bar refills and it breaks again later in the run; only the first one meets a lock-on).
    expect(lockedAtBreak.slice(0, 2)).toEqual([0, 100])
    expect(log.slice(0, 4)).toEqual(['100 glower', '100 teeth', '100 s2', '166.7 teeth'])
    expect(log.slice(4).map((l) => l.split(' ')[1])).not.toContain('saw')
    expect(log[4]!.split(' ')[1]).toBe('s5')
  })

  it('oneMorePerTurn: a holder takes `extra` more actions every turn, each the next step of its pattern (Hoolay, ledger 74)', () => {
    const [a, b2, c] = [atk('a'), atk('b'), atk('c')]
    const { b, log } = battle(boss([a, b2, c], { oneMorePerTurn: { extra: 1 } }), 2)
    b.run()
    expect(log).toEqual(['100 a', '100 b', '200 c', '200 a'])
  })

  it("oneMorePerTurn: a skill count is SET over the per-turn extra (the Judge's Glower: 2 extra actions, not 3)", () => {
    const [g, b2, c, d] = [atk('glower'), atk('b'), atk('c'), atk('d')]
    const { b, log } = battle(boss([g, b2, c, d], { oneMorePerTurn: { extra: 1 }, extraTurns: { glower: 2 } }), 2)
    b.run()
    expect(log).toEqual(['100 glower', '100 b', '100 c', '200 d', '200 glower', '200 b', '200 c'])
  })

  it("extraTurns by branch: a holder's skill gives `first` as the turn's first action, `other` later; holdsAfter covers the next action (review EA-2)", () => {
    // Monster_W4_Serpent_01_Skill03_Phase02 (Glower): holds OneMore -> OneMore LifeTime 2, OneMoreCount 2; else OneMore, OneMoreCount 1.
    const glower = { first: 2, other: 1, holdsAfter: { first: 1, other: 0 } }
    const [a, g, b2, c, d] = [atk('a'), atk('glower'), atk('b'), atk('c'), atk('d')]
    // Second action of the turn: 1 extra action after it (a, glower, b), not 2.
    const second = battle(boss([a, g, b2, c, d], { oneMorePerTurn: { extra: 1 }, extraTurns: { glower } }), 1)
    second.b.run()
    expect(second.log).toEqual(['100 a', '100 glower', '100 b'])
    // First action: 2 extra; the action after it still holds OneMore (a "first?" branch takes `then`), the one after that does not.
    const step = (id: string): EnemyAttack => ({ ...atk(id, { target: 'none' }), branch: { when: 'first-action', then: atk(`${id}-then`), else: atk(`${id}-else`) } })
    const first = battle(boss([g, step('p'), step('q')], { oneMorePerTurn: { extra: 1 }, extraTurns: { glower } }), 1)
    first.b.run()
    expect(first.log).toEqual(['100 glower', '100 p-then', '100 q-else'])
  })

  it("oneMorePerTurn: endsTurn ends the turn's extra actions; stops ends them until a restarts attack (the Rocking Rebel)", () => {
    const [s1, s3, s4, s2, s5] = [atk('s1'), atk('s3'), atk('s4'), atk('s2'), atk('s5')]
    // Rebel: Sweep + Performance Rehearsal (removes OneMorePerTurn), Time to Rock! alone (adds it back for the next turn), Sweep + Get Hyped!
    const rebel = boss([s1, s3, s4, s2, s5], { oneMorePerTurn: { extra: 1, stops: ['s3'], restarts: ['s4'] } })
    const r = battle(rebel, 4)
    r.b.run()
    expect(r.log).toEqual(['100 s1', '100 s3', '200 s4', '300 s2', '300 s5', '400 s1', '400 s3'])
    // endsTurn: no extra action after it in this turn, the next turn has its extra again.
    const ends = battle(boss([s1, s3, s4], { oneMorePerTurn: { extra: 1, endsTurn: ['s1'] } }), 2)
    ends.b.run()
    expect(ends.log).toEqual(['100 s1', '200 s3', '200 s4'])
  })

  it("oneMorePerTurn: fromPhase holds from that phase on; a mechanic's grant gives it to an enemy without one", () => {
    const [a, b2] = [atk('a'), atk('b')]
    const late = battle(boss([a, b2], { oneMorePerTurn: { extra: 1, fromPhase: 2 } }), 2)
    late.b.run()
    expect(late.log).toEqual(['100 a', '200 b'])
    const granted = battle(boss([a, b2]), 3)
    granted.b.timeline.bus.on('enemyAttack', () => {
      if (granted.b.timeline.now > 150) granted.b.enemies.grantOneMorePerTurn('enemy1', 1)
    }, { priority: -1 })
    granted.b.run()
    // Granted during its AV-200 action: the turn had started without it (the game adds OneMore at the turn's start), so AV 300 is the
    // first turn with two actions.
    expect(granted.log).toEqual(['100 a', '200 b', '300 a', '300 b'])
  })

  it('perTurn: an extra action every turn after its own', () => {
    const { b, log } = battle(boss([atk('x')], { perTurn: atk('y') }), 2)
    b.run()
    expect(log).toEqual(['100 x', '100 y', '200 x', '200 y'])
  })
})

describe('what its attacks do', () => {
  it('maxHpRatio: DMG of a share of the TARGET\'s Max HP, mitigated like the ATK part; maxHpRatioInState only in the charge state', () => {
    const one = battle(boss([atk('hit', { multiplier: 1, maxHpRatio: 0.3 })]), 1)
    one.b.run()
    expect(hp(one.b)).toBeCloseTo(1000 - 100 - 300, 9)
    // DEF 1,150 against a level-95 enemy: x(1 - 1150 / (1150 + 200 + 950)) = x0.5 on both parts.
    const armored = battle(boss([atk('hit', { multiplier: 1, maxHpRatio: 0.3 })]), 1, { members: [{ ...ally(), stats: { maxHp: 1000, def: 1150, baseSpd: 100 } }] })
    armored.b.run()
    expect(hp(armored.b)).toBeCloseTo(1000 - 0.5 * 400, 9)
    const off = battle(boss([atk('hit', { maxHpRatioInState: 0.15 })]), 1)
    off.b.run()
    expect(hp(off.b)).toBe(1000)
    const on = battle(boss([atk('hit', { maxHpRatioInState: 0.15 })]), 1)
    on.b.enemies.setStateProbe(() => true)
    on.b.run()
    expect(hp(on.b)).toBeCloseTo(850, 9)
  })

  // Atrophy DMG (job as-n2-calib, ExtraEffectConfig 401403002): "a fixed amount of DMG that cannot be offset by Shields or distributed".
  it('fixedMaxHp: the Max-HP part is not mitigated, passes shields and redirects; the ATK part is mitigated as before', () => {
    const armor = { members: [{ ...ally(), stats: { maxHp: 1000, def: 1150, baseSpd: 100 } }] }
    const fixed = battle(boss([atk('hit', { multiplier: 1, maxHpRatio: 0.3, fixedMaxHp: true })]), 1, armor)
    fixed.b.run()
    // ATK part 100 x 0.5 (DEF), Max-HP part 300 whole.
    expect(hp(fixed.b)).toBeCloseTo(1000 - 50 - 300, 9)
    // A 1,000 shield takes the ATK part only.
    const shielded = battle(boss([atk('hit', { multiplier: 1, maxHpRatio: 0.3, fixedMaxHp: true })]), 1, armor)
    shielded.b.party.setShield('a', 'test', 1000)
    shielded.b.run()
    expect(hp(shielded.b)).toBeCloseTo(700, 9)
    expect(shielded.b.party.shield('a')).toBeCloseTo(950, 9)
    // An AoE with a redirect from a to b: half of a's ATK part (50) moves to b; a's fixed 300 stays on a. b: its own 100 + 300, + 50.
    const two = battle(boss([atk('hit', { target: 'aoe', multiplier: 1, maxHpRatio: 0.3, fixedMaxHp: true })]), 1, { members: [ally('a'), ally('b')] })
    two.b.party.addRedirect({ id: 'test', from: (id) => id === 'a', to: 'b', share: 0.5 })
    two.b.run()
    expect(hp(two.b, 'a')).toBeCloseTo(1000 - 50 - 300, 9)
    expect(hp(two.b, 'b')).toBeCloseTo(1000 - 100 - 300 - 50, 9)
    // The planned-damage event carries the fixed part apart (the death-risk replay reads it).
    const planned: number[] = []
    const ev = battle(boss([atk('hit', { multiplier: 1, maxHpRatio: 0.3, fixedMaxHp: true })]), 1, armor)
    ev.b.timeline.bus.on('enemyAttackPlanned', (e) => planned.push(...e.allies.map((t) => t.mainFixed ?? -1)))
    ev.b.run()
    expect(planned).toEqual([300])
  })

  it('randomTargets: each standing ally is hit with chance min(1, N / allies)', () => {
    const two = { members: [ally('a'), ally('b')] }
    const r1 = battle(boss([atk('rnd', { target: 'aoe', multiplier: 1, randomTargets: 1 })]), 1, two)
    r1.b.run()
    expect([hp(r1.b, 'a'), hp(r1.b, 'b')]).toEqual([950, 950])
    const r3 = battle(boss([atk('rnd', { target: 'aoe', multiplier: 1, randomTargets: 3 })]), 1, two)
    r3.b.run()
    expect([hp(r3.b, 'a'), hp(r3.b, 'b')]).toEqual([900, 900])
  })

  it('mainMultiplier: one ally (by aggro share) takes the main multiple, the others the AoE one', () => {
    const r = battle(boss([atk('decap', { target: 'aoe', multiplier: 1, mainMultiplier: 3 })]), 1, { members: [ally('a'), ally('b')] })
    r.b.run()
    // Equal aggro: 0.5 x 300 + 0.5 x 100 = 200 each.
    expect([hp(r.b, 'a'), hp(r.b, 'b')]).toEqual([800, 800])
    const solo = battle(boss([atk('decap', { target: 'aoe', multiplier: 1, mainMultiplier: 3 })]), 1)
    solo.b.run()
    expect(hp(solo.b)).toBe(700)
  })

  it('dot: lands with the hit, deals multiplier x ATK x (1 + hpScale x HP%) at the start of each of the ally\'s turns, does not stack', () => {
    const r = battle(boss([atk('bite', { dot: { key: 'thirst', multiplier: 1, hpScale: 1 } })]), 3)
    const turnStartHp: number[] = []
    r.b.timeline.bus.on('turnStart', (t) => { if (t.unit === 'a') turnStartHp.push(hp(r.b)) }, { priority: -10 })
    r.b.run()
    // Hit at 100 (after the ally's turn); ticks at 200: 100 x (1 + 1) = 200; at 300: 100 x (1 + 0.8) = 180.
    expect(turnStartHp).toEqual([1000, 800, 620])
    expect(r.b.enemies.dotChance('a', 'thirst')).toBe(1)
  })

  it('dot: with a single-target hit on one of two allies, each holds it with chance 1/2; after two such hits 3/4 (expected value)', () => {
    const r = battle(boss([atk('bite', { dot: { key: 'thirst', multiplier: 1, hpScale: 0 } })]), 1, { members: [ally('a'), ally('b')] })
    r.b.run()
    expect(r.b.enemies.dotChance('a', 'thirst')).toBeCloseTo(0.5, 12)
    const twice = battle(boss([atk('bite', { dot: { key: 'thirst', multiplier: 1, hpScale: 0 } })]), 2, { members: [ally('a'), ally('b')] })
    twice.b.run()
    expect(twice.b.enemies.dotChance('a', 'thirst')).toBeCloseTo(0.75, 12)
  })

  it('shieldToughness: the attack on a shielded ally costs the enemy Toughness instead, never below 1 and never a break', () => {
    const spec = () => boss([atk('teeth', { multiplier: 1 })], { shieldToughness: { teeth: 40 } }, { toughness: 60 })
    const shielded = battle(spec(), 1)
    shielded.b.party.setShield('a', 'test', 1e6)
    shielded.b.run()
    // The ally's Basic at 100 leaves 30; the Teethgrind on the Shield takes 40 -> held at 1.
    expect(shielded.b.enemies.toughness('enemy1')).toBe(1)
    expect(shielded.b.enemies.isBroken('enemy1')).toBe(false)
    const bare = battle(spec(), 1)
    bare.b.run()
    expect(bare.b.enemies.toughness('enemy1')).toBe(30)
  })
})

describe('retaliation, negative HP, a charge state\'s entry attack', () => {
  const armL = (): EnemySpec => ({ profile: profile('armL', [atk('poke')], { spd: 1, toughness: 600 }), name: 'armL', weaknesses: ['Fire'], rank: 'minion' })
  const guide = (interactions: EnemyInteraction[], attacks: EnemyAttack[] = [atk('idle')], prof: Partial<EnemyProfile> = {}): EnemySpec => ({
    ...boss(attacks, { interactions, summons: [{ spec: armL(), count: 1 }] }, { spd: 1, ...prof }),
  })
  const linked: EnemyInteraction = { kind: 'linked-summons', summons: [{ key: 'armL', place: 'before' }], sharedHp: true }
  const charging: ChargeState = { kind: 'charge-state', dmgReduction: 0, toughnessProtection: false, fill: 0.001, counter: 0.3, emptyHpLoss: 0, actionDelay: 0 }
  const at = (target: string): Partial<BattleSetup> => ({ policy: [{ unit: 'a', use: 'basic', when: [], enemyTarget: target }] })

  it('retaliation on linked summons: an attack on one costs the attacker the flat DMG while the holder charges; not a hit on itself', () => {
    const ret: EnemyInteraction = { kind: 'retaliation', damage: 100, on: 'linked-summons', while: 'charging' }
    const onArm = battle(guide([linked, charging, ret]), 1, at('armL'))
    onArm.b.run()
    expect(hp(onArm.b)).toBe(900)
    const onBoss = battle(guide([linked, charging, ret]), 1, at('boss'))
    onBoss.b.run()
    expect(hp(onBoss.b)).toBe(1000)
    // 'charging' needs the holder's charge state to be charging: without one, nothing.
    const noCharge = battle(guide([linked, ret]), 1, at('armL'))
    noCharge.b.run()
    expect(hp(noCharge.b)).toBe(1000)
    const always = battle(guide([linked, { ...ret, while: 'always' }]), 1, at('armL'))
    always.b.run()
    expect(hp(always.b)).toBe(900)
  })

  // Corrosive Retaliation is Atrophy DMG (job as-n2-calib: `_Reflex` ByBaseDamage + DamageBehavior 2, ExtraEffect 401403604).
  it('retaliation fixed: not mitigated by DEF or DMG reduction, past shields; without it DEF halves it as before', () => {
    const ret: EnemyInteraction = { kind: 'retaliation', damage: 100, on: 'linked-summons', while: 'always' }
    const armored = (): Partial<BattleSetup> => ({ ...at('armL'), members: [{ ...ally(), stats: { maxHp: 1000, def: 1150, baseSpd: 100 } }] })
    const fixed = battle(guide([linked, { ...ret, fixed: true }]), 1, armored())
    fixed.b.party.setShield('a', 'test', 1000)
    fixed.b.party.setDamageReduction('a', 'test', 0.5)
    fixed.b.run()
    expect(hp(fixed.b)).toBe(900)
    expect(fixed.b.party.shield('a')).toBe(1000)
    const plain = battle(guide([linked, ret]), 1, armored())
    plain.b.run()
    expect(hp(plain.b)).toBeCloseTo(950, 9)
  })

  // Policy quantity battle.charge_gauge (local fork 2026-12-18, framework job as-n2-calib round 2).
  it('battle.charge_gauge: the fullest charging gauge; 0 once the state is entered', () => {
    const { b } = battle(guide([linked, { ...charging, fill: 0.5 }]), 1, at('boss'))
    const gauge = () => (b as unknown as { quantity: (p: string) => () => number })['quantity']('battle.charge_gauge')()
    expect(gauge()).toBe(0)
    // 400 of the ally's 1,000 Max HP lost: 0.5 x 0.4 = 0.2.
    b.party.takeFixedDamage('a', 400, 'enemy1')
    expect(gauge()).toBeCloseTo(0.2, 9)
    // 300 more: 0.5 x 0.3 = 0.15 more, 0.35.
    b.party.takeFixedDamage('a', 300, 'enemy1')
    expect(gauge()).toBeCloseTo(0.35, 9)
    // Healed back up, 700 + 700 more: 0.35 + 0.35 + 0.35 caps the gauge at 1. The state is entered after the next action (the ally's
    // first turn in the run); the gauge empties and the quantity reads 0 while the boss is in the state.
    b.party.heal('a', 1000, 'a')
    b.party.takeFixedDamage('a', 700, 'enemy1')
    b.party.heal('a', 1000, 'a')
    b.party.takeFixedDamage('a', 700, 'enemy1')
    expect(gauge()).toBe(1)
    b.run()
    const mech = (b as unknown as { enemyMechanics: { chargeOf(e: string): { mode: string, gauge: number } | undefined } }).enemyMechanics
    expect(mech.chargeOf('enemy1')!.mode).not.toBe('charging')
    expect(gauge()).toBe(0)
  })

  it('negative-hp: a heal back to 0 HP or more ends the countdown; a later drop below 0 starts a fresh one (NegativeBlood_Update)', () => {
    const neg: EnemyInteraction = { kind: 'negative-hp', turns: 2, dmgDown: 0.9, breakDown: 0 }
    // -500 at AV 100 (x15). Its turn at 200 below 0 (countdown 2 -> 1), then a heal of 1,000 (+500) after its action and the enemy's
    // second x15 at 200 (-1,000) before its next turn. Turns at 300 and 400 below 0 (a fresh 2 -> 1 -> 0); down at 500. Without the
    // reset the stale 1 runs out at 300 (0) and the fall comes at 400.
    const big = atk('big', { multiplier: 15 })
    const r = battle(guide([neg], [big, big, atk('z1'), atk('z2'), atk('z3'), atk('z4')], { spd: 100 }), 6, at('boss'))
    let healed = false
    r.b.timeline.bus.on('actionUsed', () => {
      if (healed || r.b.timeline.now !== 200) return
      healed = true
      r.b.party.heal('a', 1000, 'a')
    })
    const downed: number[] = []
    r.b.timeline.bus.on('unitDowned', (e) => downed.push(e.at))
    r.b.run()
    expect(healed).toBe(true)
    expect(downed).toEqual([500])
  })

  // OnAfterBeingAttacked is once per game attack (framework review-herta-1013 #26, 2026-12-13): an action made of several `Battle.attack`
  // calls (The Herta's Skill, an n-hit Follow-Up) pays once; a standalone attack inside it (Silver Wolf LV.999's Top Loot Box) on its own.
  it('retaliation is paid once per game attack, however many attack calls it is made of; a standalone attack counts on its own', () => {
    const ret: EnemyInteraction = { kind: 'retaliation', damage: 100, on: 'linked-summons', while: 'always' }
    const multi = (calls: number, standalone: boolean): Kit => ({
      ...striker(),
      create: (b, self) => ({
        ...striker().create(b, self),
        actions: {
          ...striker().create(b, self).actions,
          basic: {
            kind: 'basic',
            canUse: () => true,
            use: () => b.performAction(self.key, 'basic', 'basic', () => {
              for (let i = 0; i < calls; i++) b.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
              if (standalone) b.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }], standalone: true, chance: 0.5 })
            }),
          },
        },
      }),
    })
    const member = (kit: Kit): MemberSetup => ({ ...ally(), kit })
    const twice = battle(guide([linked, ret]), 1, { ...at('armL'), members: [member(multi(2, false))] })
    let paidMidAction = 0
    twice.b.timeline.bus.on('attackResolved', () => (paidMidAction = 1000 - hp(twice.b)))
    twice.b.run()
    expect(hp(twice.b)).toBe(900)
    // Paid at the end of the game attack, not after the first call.
    expect(paidMidAction).toBe(0)
    // The standalone attack (at a 50% chance) pays its own 50 at its end; the action's two calls pay 100 at the action's end.
    const own = battle(guide([linked, ret]), 1, { ...at('armL'), members: [member(multi(2, true))] })
    const paid: number[] = []
    own.b.timeline.bus.on('attackResolved', () => paid.push(1000 - hp(own.b)))
    own.b.run()
    expect(paid).toEqual([0, 0, 50])
    expect(hp(own.b)).toBe(850)
  })

  it('negative-hp: HP goes below 0 (to -100% Max HP) without a fall; -90% DMG (a separate multiplier) and -50% Break Efficiency; falls at the start of its 3rd turn below 0', () => {
    const neg: EnemyInteraction = { kind: 'negative-hp', turns: 2, dmgDown: 0.9, breakDown: 0.5 }
    const big = atk('big', { multiplier: 15 })
    const r = battle(guide([neg], [big, atk('z1'), atk('z2'), atk('z3'), atk('z4')], { spd: 100 }), 5, at('boss'))
    const downed: number[] = []
    r.b.timeline.bus.on('unitDowned', (e) => downed.push(e.at))
    const damage: number[] = []
    r.b.timeline.bus.on('actionUsed', (a) => damage.push(Math.round(a.damage)))
    r.b.run()
    // 1,000 - 1,500 = -500 at AV 100; turns at 200 and 300 in Death Rattle (1,000 x 0.1 = 100 DMG each); down at 400.
    expect(downed).toEqual([400])
    expect(damage).toEqual([1000, 100, 100])
    // The -90% is the battle's own multiplier after the kernel (the kernel never sees it); Break Efficiency goes to the kernel.
    const buffs = seen.at(-1)!.injectedBuffs ?? []
    expect(buffs.some((b) => b.stat === 'FINAL_DMG_MULTIPLY')).toBe(false)
    expect(buffs).toContainEqual(expect.objectContaining({ stat: 'BREAK_EFFICIENCY', value: -0.5 }))
  })

  it('negative-hp: its -90% multiplies the enemy\'s own DMG reduction (x0.1 x 0.1), it does not add to it', () => {
    const neg: EnemyInteraction = { kind: 'negative-hp', turns: 5, dmgDown: 0.9, breakDown: 0 }
    const guard: ChargeState = { ...charging, dmgReduction: 0.9 }
    const r = battle(guide([neg, guard], [atk('big', { multiplier: 15 })], { spd: 100 }), 2, at('boss'))
    const damage: number[] = []
    r.b.timeline.bus.on('actionUsed', (a) => damage.push(a.damage))
    r.b.run()
    expect(damage[0]).toBeCloseTo(100, 9)
    expect(damage[1]).toBeCloseTo(10, 9)
  })

  it('negative-hp: the floor is -100% Max HP; without the interaction a unit falls at 0 as always', () => {
    const neg: EnemyInteraction = { kind: 'negative-hp', turns: 2, dmgDown: 0.9, breakDown: 0 }
    const r = battle(guide([neg], [atk('huge', { multiplier: 50 })], { spd: 100 }), 1, at('boss'))
    r.b.run()
    expect(hp(r.b)).toBe(-1000)
    expect(r.b.party.get('a').downed).toBe(false)
    // Fixed DMG (Atrophy) goes below 0 the same way, to the same floor.
    const fixed = battle(guide([neg], [atk('huge', { maxHpRatio: 5, fixedMaxHp: true })], { spd: 100 }), 1, at('boss'))
    fixed.b.run()
    expect(hp(fixed.b)).toBe(-1000)
    expect(fixed.b.party.get('a').downed).toBe(false)
    // The floor follows the live Max HP: a Max HP buff ending at -1,000 / 1,000 -> 500 leaves -500 (the S11 sweep's invariant).
    fixed.b.party.setStats('a', { maxHp: 500 })
    expect(hp(fixed.b)).toBe(-500)
    const plain = battle(guide([], [atk('huge', { multiplier: 50 })], { spd: 100 }), 1, at('boss'))
    plain.b.run()
    expect(plain.b.party.get('a').downed).toBe(true)
  })

  it('charge-state enterAttack: entering the state it uses that attack at once', () => {
    const enter: ChargeState = { ...charging, fill: 2, enterAttack: 'boom' }
    // The ally pays 999 HP: the gauge fills (2 x 0.999), the state comes after the action and uses Boom (AoE 1 x ATK = 100).
    const spec = guide([linked, enter], [atk('idle'), atk('boom', { target: 'aoe', multiplier: 1 })])
    spec.profile = { ...spec.profile, pattern: [spec.profile.attacks[0]!] }
    const r = battle(spec, 1, { members: [ally('a', 999)], ...at('boss') })
    r.b.run()
    expect(r.log).toEqual(['100 boom'])
  })

  it('charge-state enterAttack is a state change: an action block (Sublimation) does not stop it, unlike an inserted attack (review EA-4)', () => {
    // The Guide's Fragrance of Death is inserted at MonsterChangePhase priority with no AbortBehaviorFlags (Monster_W4_Pollux_00_IF).
    const enter: ChargeState = { ...charging, fill: 2, enterAttack: 'boom' }
    const spec = guide([linked, enter], [atk('idle'), atk('boom', { target: 'aoe', multiplier: 1 })])
    spec.profile = { ...spec.profile, pattern: [spec.profile.attacks[0]!] }
    const r = battle(spec, 1, { members: [ally('a', 999)], ...at('boss') })
    r.b.enemies.addActionBlock(() => true)
    r.b.run()
    expect(r.log).toEqual(['100 boom'])
    expect(r.b.enemies.useAttack('enemy1', 'boom')).toBe(false)
    expect(r.b.enemies.useAttack('enemy1', 'boom', { unblockable: true })).toBe(true)
  })
})

// Shared states (local fork 2026-12-08): the Pheasants' Hemotort Resonance. Monster_W4_Turkey_00_AI: Resonance (Skill02) when the caster
// lacks MMonster_W4_Turkey_00_Skill02_Power, else Graze (Skill01, 280%). Skill02_Phase02 gives Power to every Pheasant lacking it; it
// ends only on a break (OnBeingBreak RemoveSelfModifier). Skill01_Phase02: each OTHER Pheasant with Power that can act (no STAT_CTRL /
// DisableAction / Break) assists, at most 4: one more hit of Skill01[1] = 120% on the same target, SPHitRatio 0.4.
describe('a shared state (Hemotort Resonance)', () => {
  const res = atk('res', { target: 'none' })
  const graze = atk('graze', { multiplier: 2.8, energy: 10 })
  const pheasant = (max = 4): EnemySpec => boss([graze, res], {
    name: 'pheasant',
    sharedStates: { resonance: { name: 'Hemotort Resonance', enteredBy: 'res', endsOnBreak: true, assist: { attack: 'graze', multiplier: 1.2, max, energyRatio: 0.4 } } },
  }, { pattern: [{ ...atk('step', { target: 'none' }), branch: { when: 'holds-state', state: 'resonance', then: graze, else: res } }], toughness: 1e6 })
  /** Each enemy action as "AV enemy attack", and each Graze's DMG to the ally and the Energy it gave. */
  const run = (specs: EnemySpec[], cycles: number, hook?: (b: Battle, e: { enemy: string, attack: string }) => void) => {
    const { b } = battle(specs[0]!, cycles, { stage: { id: 'pressure', waves: [specs], targeting: 'highest-hp' } })
    const acts: string[] = []
    const hits: { dmg: number, energy: number }[] = []
    let before = 0
    b.timeline.bus.on('enemyAction', (e) => {
      acts.push(`${Math.round(b.timeline.now)} ${e.enemy} ${e.attack}`)
      hook?.(b, e)
    })
    b.timeline.bus.on('enemyAttack', () => { before = b.party.get('a').energy })
    b.timeline.bus.on('allyHit', (e) => hits.push({ dmg: e.damage, energy: b.party.get('a').energy - before }))
    b.run()
    return { b, acts, hits }
  }

  it('the first to act enters it for every one of its kind; then all Graze, each joined by the other holders (120% each)', () => {
    const { acts, hits } = run([pheasant(), pheasant()], 2)
    // AV 100: enemy1 lacks it -> Resonance (both get it); enemy2 holds it -> Graze. AV 200: both Graze.
    expect(acts.filter((a) => a.startsWith('100') || a.startsWith('200'))).toEqual(['100 enemy1 res', '100 enemy2 graze', '200 enemy1 graze', '200 enemy2 graze'])
    // ATK 100 on an ally without DEF: (280% + 1 assist x 120%) x 100 = 400; Energy 10 + 1 x 0.4 x 10 = 14.
    expect(hits[0]!.dmg).toBeCloseTo(400, 6)
    expect(hits[0]!.energy).toBeCloseTo(14, 6)
  })

  it('assists count at most `max` other holders, and none of another kind', () => {
    const other: EnemySpec = { ...pheasant(), name: 'other' }
    const { hits } = run([pheasant(1), pheasant(1), pheasant(1), other], 1)
    // 2 other Pheasants hold it but max 1: 280% + 120% = 400 (the "other" kind enters its own state with its own Resonance).
    expect(hits[0]!.dmg).toBeCloseTo(400, 6)
    // Another kind's Resonance does not reach a Pheasant: it uses its own.
    const mixed = run([other, pheasant()], 1)
    expect(mixed.acts.slice(0, 2)).toEqual(['100 enemy1 res', '100 enemy2 res'])
  })

  it('a Frozen holder does not assist (STAT_CTRL)', () => {
    const { hits } = run([pheasant(), pheasant()], 1, (b, e) => {
      if (e.enemy === 'enemy2' && e.attack === 'graze') b.enemies.freeze('enemy1')
    })
    expect(hits[0]!.dmg).toBeCloseTo(280, 6)
  })

  it('a Weakness Break ends it for that one only; a broken holder does not assist, and it uses Resonance again', () => {
    const { acts, hits } = run([pheasant(), pheasant()], 3, (b, e) => {
      if (e.enemy !== 'enemy2' || e.attack !== 'graze' || b.timeline.now > 150) return
      // A break as the battle applies one: the bar emptied, then `weaknessBroken`.
      b.enemies.reduceToughness('enemy1', 2e6)
      b.timeline.bus.emit('weaknessBroken', { enemy: 'enemy1', attacker: 'a', element: 'Fire', at: b.timeline.now, cycle: b.timeline.cycle })
    })
    // enemy1 broken as enemy2's Graze starts (after enemy1's Resonance): enemy2 still holds it and Grazes alone (280).
    expect(acts[1]).toBe('100 enemy2 graze')
    expect(hits[0]!.dmg).toBeCloseTo(280, 6)
    // enemy1 lost it at the break: its next action is Resonance again.
    expect(acts.filter((a) => a.includes('enemy1'))[1]).toMatch(/enemy1 res$/)
  })

  it('a holder broken or frozen at the Resonance does not get it (the ability aborts on Break / STAT_CTRL)', () => {
    // enemy2 broken as enemy1 starts its Resonance: enemy2 lacks it after, so its own next action is Resonance.
    const { acts } = run([pheasant(), pheasant()], 1, (b, e) => {
      if (e.enemy !== 'enemy1' || e.attack !== 'res' || b.timeline.now > 150) return
      b.enemies.reduceToughness('enemy2', 2e6)
      b.timeline.bus.emit('weaknessBroken', { enemy: 'enemy2', attacker: 'a', element: 'Fire', at: b.timeline.now, cycle: b.timeline.cycle })
    })
    expect(acts.filter((a) => a.includes('enemy2'))[0]).toMatch(/enemy2 res$/)
    // Frozen at the Resonance: it skips its frozen turn, and its first action after is Resonance.
    const frozen = run([pheasant(), pheasant()], 2, (b, e) => {
      if (e.enemy === 'enemy1' && e.attack === 'res' && b.timeline.now < 150) b.enemies.freeze('enemy2')
    })
    expect(frozen.acts.filter((a) => a.includes('enemy2'))[0]).toMatch(/enemy2 res$/)
  })
})
