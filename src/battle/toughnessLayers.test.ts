import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { EnemyPhase } from '../stage/stage'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// Toughness layers (local fork 2026-12-07; EnemySpec.toughnessLayers, the game's MonsterTemplateConfig StanceCount): N bars of the
// profile's toughness; a layer emptied before the last is the attacker's Break DMG and nothing else; only the last is a Weakness Break;
// recovery and a phase change refill every layer; reduction past a layer's rest carries into the next (TOUGHNESS_LAYER_CARRY_OVER).
// The enemy's own reductions (`reduceToughness` `by`: the Judge's 180 per Pheasant, its Teethgrind / Saw on a Shield) cross layers the
// same way and deal ITS Break DMG per layer (EnemySpec.ownBreak); "not below 1" holds on the last layer only (framework ledger 89).

/** Own Break DMG: 1,000 x 0.5 x (0.5 + 60 / 120) = 500, as a plain hit: DEF 0.5 (equal levels) x RES 0.8 (Imaginary, not a weakness) x 0.9 unbroken = 180. */
const OWN_BREAK = { element: 'Imaginary' as const, multiplier: 0.5, baseDamage: 1000 }
const OWN_BREAK_DMG = 180

const atk = (id: string, over: Partial<EnemyAttack> = {}): EnemyAttack => ({ id, target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, ...over })

function profile(attacks: EnemyAttack[], over: Partial<EnemyProfile> = {}): EnemyProfile {
  return { id: 'boss', level: 95, atk: 100, spd: 100, hp: 1e9, toughness: 60, res: 0.2, controlRes: 0, attacks, pattern: attacks, ...over }
}

function boss(over: Partial<EnemySpec> = {}, prof: Partial<EnemyProfile> = {}, attacks: EnemyAttack[] = [atk('strike')]): EnemySpec {
  return { profile: profile(attacks, prof), name: 'boss', weaknesses: ['Fire'], rank: 'boss', toughnessLayers: 3, ...over }
}

/** A Fire character whose Basic is one single-target hit removing `toughness`. */
const striker = (toughness: number): Kit => ({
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
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness }] })
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

/** 1,000 per Basic; Break DMG 90 against an unbroken enemy (x0.9) and 100 against a broken one (x1.0). */
const kernel: DamageKernel = {
  actionDamage: (request) => fakeResult({
    BASIC: [{ damage: 1000, scaling: 1 }],
    BREAK: [{ damage: request.enemy?.weaknessBroken === true ? 100 : 90 }],
  }),
}

const ally = (toughness: number, spd: number): MemberSetup => ({
  key: 'a',
  kit: striker(toughness),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e6, def: 0, baseSpd: spd },
  kernel: {
    unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

function battle(spec: EnemySpec, options: { toughness?: number, spd?: number, cycles?: number } & Partial<BattleSetup> = {}) {
  const { toughness = 30, spd = 100, cycles = 1, ...rest } = options
  const members = [ally(toughness, spd)]
  const b = new Battle({
    members,
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: spec.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'layers', waves: [[spec]], targeting: 'highest-hp' },
    ...rest,
  })
  const log: string[] = []
  const breakDmg: number[] = []
  const delays: number[] = []
  b.timeline.bus.on('toughnessLayerDepleted', (e) => log.push(`layer ${e.layersLeft}`))
  b.timeline.bus.on('weaknessBroken', () => log.push('broken'))
  b.timeline.bus.on('toughnessRecovered', () => log.push(`recovered ${b.enemies.toughnessLayersLeft('enemy1')}`))
  b.timeline.bus.on('damageDealt', (e) => { if (e.ability === 'BREAK') breakDmg.push(e.damage) })
  b.timeline.bus.on('gaugeChanged', (e) => { if (e.cause === 'delay' && e.unit === 'enemy1') delays.push(e.after - e.before) })
  const hit = () => b.member('a').instance.actions.basic!.use()
  const state = () => ({ left: b.enemies.toughness('enemy1'), layers: b.enemies.toughnessLayersLeft('enemy1'), broken: b.enemies.isBroken('enemy1') })
  return { b, log, breakDmg, delays, hit, state }
}

describe('toughness layers', () => {
  it('starts with every layer full and reports the layers left', () => {
    const s = battle(boss())
    expect(s.b.enemies.toughnessLayers('enemy1')).toBe(3)
    expect(s.state()).toEqual({ left: 60, layers: 3, broken: false })
    // An enemy without layers has one.
    const one = battle(boss({ toughnessLayers: undefined }))
    expect(one.b.enemies.toughnessLayers('enemy1')).toBe(1)
    expect(one.state()).toEqual({ left: 60, layers: 1, broken: false })
  })

  it('a layer emptied before the last: the next layer full, the attacker\'s Break DMG (unbroken, x0.9), no break, no delay', () => {
    const s = battle(boss())
    s.hit()
    s.hit()
    expect(s.state()).toEqual({ left: 60, layers: 2, broken: false })
    expect(s.log).toEqual(['layer 2'])
    expect(s.breakDmg).toEqual([90])
    expect(s.delays).toEqual([])
  })

  it('only the last layer emptied is the Weakness Break (its Break DMG, delay and event)', () => {
    const s = battle(boss())
    for (let i = 0; i < 5; i++) s.hit()
    expect(s.state()).toEqual({ left: 30, layers: 1, broken: false })
    s.hit()
    expect(s.state()).toEqual({ left: 0, layers: 0, broken: true })
    expect(s.log).toEqual(['layer 2', 'layer 1', 'broken'])
    expect(s.breakDmg).toEqual([90, 90, 90]) // the Weakness Break's Break DMG lands before the 10% reduction is removed, as each layer's (ledger 221)
    expect(s.delays).toHaveLength(1)
    // Broken: nothing more to remove, no further layer events.
    s.hit()
    expect(s.log).toEqual(['layer 2', 'layer 1', 'broken'])
  })

  it('carry-over: reduction past what a layer has left goes into the next layer', () => {
    const s = battle(boss({}, { toughness: 50 }))
    s.hit()
    expect(s.state().left).toBe(20)
    s.hit() // 30 on 20 left: 10 carries into the next layer
    expect(s.state()).toEqual({ left: 40, layers: 2, broken: false })
    // Exactly a layer and a half: one layer emptied, the next at half.
    const half = battle(boss({}, { toughness: 50 }), { toughness: 75 })
    half.hit()
    expect(half.state()).toEqual({ left: 25, layers: 2, broken: false })
    expect(half.log).toEqual(['layer 2'])
    // A reduction bigger than every layer left empties them all, each its Break DMG, and breaks.
    const big = battle(boss({}, { toughness: 50 }), { toughness: 500 })
    big.hit()
    expect(big.state().broken).toBe(true)
    expect(big.log).toEqual(['layer 2', 'layer 1', 'broken'])
    expect(big.breakDmg).toHaveLength(3)
  })

  it('recovery at its turn refills every layer', () => {
    // The striker is fast: three hits of a whole layer each break it before its first turn.
    const s = battle(boss({}, { toughness: 30 }), { spd: 400, cycles: 2 })
    s.b.run()
    expect(s.log.slice(0, 4)).toEqual(['layer 2', 'layer 1', 'broken', 'recovered 3'])
  })

  it('a phase change refills every layer (Monster_ChangePhase: ResetStance, SetStanceCount)', () => {
    const p: EnemyPhase = { hpRatio: 1, opening: [], pattern: [atk('strike')], acts: true }
    const spec = boss({
      maxPhase: 2,
      phases: [p, { ...p, enter: { trigger: 'hp-zero', dispel: false, killSummons: false, actions: [] } }],
    }, { hp: 2500 })
    const s = battle(spec)
    s.hit()
    s.hit()
    expect(s.state()).toEqual({ left: 60, layers: 2, broken: false })
    s.hit() // 3,000 damage in all: phase 2, after the hit removed 30 from the second layer
    expect(s.b.enemies.phaseOf('enemy1')).toBe(2)
    expect(s.state()).toEqual({ left: 60, layers: 3, broken: false })
  })

  it('Toughness lost to a mechanic with no attacker decoded crosses layers the same way, without Break DMG', () => {
    const s = battle(boss({ ownBreak: OWN_BREAK }))
    expect(s.b.enemies.reduceToughness('enemy1', 90)).toBe(false) // 60 + 30 carried into the next layer
    expect(s.state()).toEqual({ left: 30, layers: 2, broken: false })
    expect(s.log).toEqual(['layer 2'])
    expect(s.breakDmg).toEqual([])
    s.b.enemies.reduceToughness('enemy1', 60) // 30 + 30 into the last layer
    expect(s.state()).toEqual({ left: 30, layers: 1, broken: false })
    expect(s.b.enemies.reduceToughness('enemy1', 30)).toBe(true)
    expect(s.state()).toEqual({ left: 0, layers: 0, broken: true })
    expect(s.breakDmg).toEqual([])
    expect(s.b.enemies.hp('enemy1')).toBe(1e9)
  })

  it("its own reduction (by itself, TL2): layers cross with carry-over, each emptied layer is ITS Break DMG, no ally's; the last can break", () => {
    const s = battle(boss({ ownBreak: OWN_BREAK }))
    const by: (string | undefined)[] = []
    s.b.timeline.bus.on('toughnessLayerDepleted', (e) => by.push(e.by))
    expect(s.b.enemies.reduceToughness('enemy1', 150, { by: 'enemy1' })).toBe(false) // 60 + 60 + 30 into the last layer
    expect(s.state()).toEqual({ left: 30, layers: 1, broken: false })
    expect(s.log).toEqual(['layer 2', 'layer 1'])
    expect(by).toEqual(['enemy1', 'enemy1'])
    expect(s.b.enemies.hp('enemy1')).toBeCloseTo(1e9 - 2 * OWN_BREAK_DMG, 6)
    expect(s.breakDmg).toEqual([])
    // The last layer emptied by its own reduction is a Weakness Break (no layer Break DMG: no layer is left).
    expect(s.b.enemies.reduceToughness('enemy1', 30, { by: 'enemy1' })).toBe(true)
    expect(s.state()).toEqual({ left: 0, layers: 0, broken: true })
    expect(s.b.enemies.hp('enemy1')).toBeCloseTo(1e9 - 2 * OWN_BREAK_DMG, 6)
  })

  it('its own reduction without own_break data stops with an error (no silent missing Break DMG)', () => {
    const s = battle(boss())
    expect(() => s.b.enemies.reduceToughness('enemy1', 60, { by: 'enemy1' })).toThrow(/own_break/)
  })

  it('floor ("not below 1", TL3): layers before the last empty as usual; the last stops at the floor, never a break', () => {
    const s = battle(boss({ ownBreak: OWN_BREAK }))
    expect(s.b.enemies.reduceToughness('enemy1', 1000, { by: 'enemy1', floor: 1 })).toBe(false)
    expect(s.state()).toEqual({ left: 1, layers: 1, broken: false })
    expect(s.log).toEqual(['layer 2', 'layer 1'])
    // Already below the floor: it stays.
    s.b.enemies.reduceToughness('enemy1', 0.5)
    s.b.enemies.reduceToughness('enemy1', 100, { by: 'enemy1', floor: 1 })
    expect(s.state()).toEqual({ left: 0.5, layers: 1, broken: false })
    // On the last layer with more than the floor left: an ordinary reduction above the floor.
    const t = battle(boss({ ownBreak: OWN_BREAK, toughnessLayers: undefined }))
    t.b.enemies.reduceToughness('enemy1', 20, { floor: 1 })
    expect(t.state()).toEqual({ left: 40, layers: 1, broken: false })
  })

  it('breakNow empties every layer; resetToughness refills them', () => {
    const s = battle(boss())
    expect(s.b.enemies.breakNow('enemy1')).toBe(true)
    expect(s.state()).toEqual({ left: 0, layers: 0, broken: true })
    s.b.enemies.resetToughness('enemy1')
    expect(s.state()).toEqual({ left: 60, layers: 3, broken: false })
    s.hit()
    s.hit()
    s.b.enemies.resetToughness('enemy1')
    expect(s.state()).toEqual({ left: 60, layers: 3, broken: false })
  })

  it('shieldToughness (TL3): its own reduction, crossing layers with carry-over and its own Break DMG; not below 1 on the last layer only', () => {
    // One Teethgrind on the shielded ally: 100 on 60 left: the layer empties, 40 carries into the next (20 left).
    const spec = (amount: number) => boss({ shieldToughness: { teeth: amount }, ownBreak: OWN_BREAK }, { toughness: 60 }, [atk('teeth', { multiplier: 1 })])
    const s = battle(spec(100), { spd: 1 })
    s.b.party.setShield('a', 'test', 1e6)
    s.b.run()
    expect(s.state()).toEqual({ left: 20, layers: 2, broken: false })
    expect(s.log).toEqual(['layer 2'])
    expect(s.b.enemies.hp('enemy1')).toBeCloseTo(1e9 - OWN_BREAK_DMG, 6)
    // A reduction bigger than every layer: down to 1 on the last, no break.
    const big = battle(spec(1000), { spd: 1 })
    big.b.party.setShield('a', 'test', 1e6)
    big.b.run()
    expect(big.state()).toEqual({ left: 1, layers: 1, broken: false })
    expect(big.log).toEqual(['layer 2', 'layer 1'])
    // No Shield: nothing.
    const none = battle(spec(100), { spd: 1 })
    none.b.run()
    expect(none.state()).toEqual({ left: 60, layers: 3, broken: false })
  })
})
