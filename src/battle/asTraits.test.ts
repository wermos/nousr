import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { registerWeaknessCounter } from '../kits/weaknessTypes'
import type { Element } from '../scenario/types'
import type { AllyHelper, EnemyInteraction, LayeredReduction } from '../stage/interactions'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'
import { loadStage } from '../stage/stage'

// Apocalyptic Shadow boss traits and helpers as generic primitives (src/stage/interactions.ts: timed-vulnerability, weakness-count-dmg,
// enemy-count-aura, layered-reduction, ally-helper, skill-state, count-protection, marked-summons, death-blast, leaves-on-turn,
// clear-summons; attack `punchline` and `chain`; framework ledger row 56).

const STRIKE: EnemyAttack = { id: 'strike', target: 'single', multiplier: 1, adjacentMultiplier: 0, hits: 1, energy: 0 }
const WASH: EnemyAttack = { id: 'wash', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'enhance' }
const LANCE: EnemyAttack = { id: 'lance', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'summon' }
const COLLECT: EnemyAttack = { id: 'collect', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'enhance' }
const GUARD: EnemyAttack = { id: 'guard', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'enhance' }

function profile(id: string, hp: number, over: Partial<EnemyProfile> = {}): EnemyProfile {
  return { id, level: 95, atk: 100, spd: 1, hp, toughness: 600, res: 0, controlRes: 0, attacks: [STRIKE], pattern: [STRIKE], ...over }
}

/** A character of `element`: Basic of `shape` (30 toughness), SPD 100 (AV 100, 200, ...). */
const striker = (element: Element, shape: 'single' | 'aoe' = 'single'): Kit => ({
  characterId: `striker-${element}`,
  path: 'Hunt',
  element,
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => {
          battle.gainSkillPoints(1)
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape, scaling: 1, hit: 0, toughness: 30 }] })
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

/** 1,000 per Basic x (1 + FINAL_DMG) x (1 + VULNERABILITY) x (1 + RES_PEN) x (1 + DMG_PERCENT) (FINAL_DMG_MULTIPLY: the battle's). */
const kernel: DamageKernel = {
  actionDamage: (request: DamageRequest) => {
    const sum = (stat: string) => (request.injectedBuffs ?? []).filter((b) => b.stat === stat).reduce((s, b) => s + b.value, 0)
    const damage = 1000 * (1 + sum('FINAL_DMG')) * (1 + sum('VULNERABILITY')) * (1 + sum('RES_PEN')) * (1 + sum('DMG_PERCENT'))
    return fakeResult({ BASIC: [{ damage, scaling: 1 }], BREAK: [{ damage: 0 }] })
  },
}

const memberOf = (kit: Kit): MemberSetup => ({
  key: 'a',
  kit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 100_000, def: 0, baseSpd: 100 },
  kernel: {
    unit: { characterId: kit.characterId, lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

function boss(interactions: EnemyInteraction[], over: Partial<EnemySpec> = {}): EnemySpec {
  return { profile: profile('boss', 10_000_000), name: 'boss', weaknesses: ['Fire', 'Ice'], rank: 'boss', interactions, ...over }
}

function battle(waves: EnemySpec[], kit: Kit, over: Partial<BattleSetup> = {}): Battle {
  return new Battle({
    members: [memberOf(kit)],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: waves[0]!.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles: 20,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'as-traits', waves: [waves], targeting: 'highest-hp' },
    ...over,
  })
}
const at = (target: string): Partial<BattleSetup> => ({ policy: [{ unit: 'a', use: 'basic', when: [], enemyTarget: target }] })
interface Mechanics {
  frenzyLayers(e: string): number
  layersOf(e: string): number
  helperOf(e: string): { id: string, charge: number, turns: number, enhanced: number } | undefined
  stanceNameOf(e: string): string | undefined
  marksOf(e: string): { marked: string[], defeated: number }
}
const mechanics = (b: Battle) => (b as unknown as { enemyMechanics: Mechanics }).enemyMechanics
/** Damage the attacker dealt to each enemy, in order, per attack. */
const hits = (b: Battle) => {
  const out: { at: number, enemy: string, damage: number }[] = []
  b.timeline.bus.on('damageDealt', (d) => out.push({ at: d.at, enemy: d.enemy, damage: d.damage }))
  return out
}

describe('timed-vulnerability (SoftFrenzy)', () => {
  const frenzy: EnemyInteraction = { kind: 'timed-vulnerability', first: 400, interval: 200, maxLayers: 4, perLayer: 0.1 }

  it('every enemy takes +perLayer per layer: the first at `first` AV into the phase, one more every `interval`, at most maxLayers', () => {
    const b = battle([boss([frenzy])], striker('Fire'), { cycles: 13 })
    const dealt = hits(b)
    b.run()
    const by = (av: number) => dealt.find((d) => Math.abs(d.at - av) < 1e-6)!.damage
    expect(by(300)).toBeCloseTo(1000)
    expect(by(400)).toBeCloseTo(1100)
    expect(by(500)).toBeCloseTo(1100)
    expect(by(600)).toBeCloseTo(1200)
    expect(by(1000)).toBeCloseTo(1400)
    expect(by(1200)).toBeCloseTo(1400)
  })

  it('reaches the holder\'s other enemies too, and starts over at its phase change', () => {
    const p = { hpRatio: 1, opening: [], pattern: [STRIKE], acts: false }
    const b0 = boss([frenzy], { profile: profile('boss', 4500), maxPhase: 2, phases: [p, { ...p, enter: { trigger: 'hp-zero', dispel: false, killSummons: false, actions: [] } }] })
    const other: EnemySpec = { profile: profile('other', 10_000_000), name: 'other', weaknesses: ['Fire'], rank: 'elite' }
    // AoE: the boss takes 1,000 at AV 100, 200, 300, then 1,100 at 400 (layer 1) and 500: phase 2 from AV 500.
    const b = battle([b0, other], striker('Fire', 'aoe'), { cycles: 13 })
    const dealt = hits(b)
    b.run()
    expect(dealt.find((d) => d.enemy === 'enemy2' && Math.abs(d.at - 400) < 1e-6)!.damage).toBeCloseTo(1100)
    expect(b.enemies.phaseOf('enemy1')).toBe(2)
    // Phase 2 started at AV 500: no layer until AV 900 (without the reset AV 800 would have 3 layers).
    expect(dealt.find((d) => d.enemy === 'enemy2' && Math.abs(d.at - 800) < 1e-6)!.damage).toBeCloseTo(1000)
    expect(dealt.find((d) => d.enemy === 'enemy2' && Math.abs(d.at - 900) < 1e-6)!.damage).toBeCloseTo(1100)
  })
})

describe('weakness-count-dmg (Tenacious Resolve)', () => {
  it('DMG taken x (1 - (base - perWeakness x Weakness Types)); below 0 it is DMG taken up', () => {
    const tr: EnemyInteraction = { kind: 'weakness-count-dmg', base: 0.2, perWeakness: 0.05, summons: false }
    const two = battle([boss([tr])], striker('Fire'), { cycles: 1 })
    const d2 = hits(two)
    two.run()
    expect(d2[0]!.damage).toBeCloseTo(900)
    const six = battle([boss([tr], { weaknesses: ['Fire', 'Ice', 'Wind', 'Quantum', 'Imaginary', 'Physical'] })], striker('Fire'), { cycles: 1 })
    const d6 = hits(six)
    six.run()
    expect(d6[0]!.damage).toBeCloseTo(1100)
  })

  it('counts Weaknesses a kit applied (an implant, Sublimation), not only the enemy\'s own list (data ByHasStanceWeak; framework ledger 216)', () => {
    const tr: EnemyInteraction = { kind: 'weakness-count-dmg', base: 0.2, perWeakness: 0.05, summons: false }
    // A kit that applied Weaknesses up to all seven Types (Anaxa's Sublimation): 0.2 - 0.35 = -0.15, DMG taken +15%.
    const applier = (count: number): Kit => {
      const base = striker('Fire')
      return { ...base, create: (b, self) => { registerWeaknessCounter(b, self.key, () => count); return base.create(b, self) } }
    }
    const seven = battle([boss([tr])], applier(7), { cycles: 1 })
    const d7 = hits(seven)
    seven.run()
    expect(d7[0]!.damage).toBeCloseTo(1150)
    // A kit's count below the enemy's own list (2 Types) never lowers it.
    const low = battle([boss([tr])], applier(1), { cycles: 1 })
    const d1 = hits(low)
    low.run()
    expect(d1[0]!.damage).toBeCloseTo(900)
  })
})

describe('enemy-count-aura (Stellar Aegis)', () => {
  const aura: EnemyInteraction = { kind: 'enemy-count-aura', dmgReduction: 0.05, dmgDealt: 0.03, maxLayers: 5 }
  const other = (n: number): EnemySpec => ({ profile: profile(`o${n}`, 10_000_000), name: `o${n}`, weaknesses: ['Fire'], rank: 'elite' })

  it('per other enemy every enemy takes 5% less DMG and deals 3% more', () => {
    const b = battle([boss([aura]), other(1), other(2)], striker('Fire'), { ...at('enemy1'), cycles: 1 })
    const dealt = hits(b)
    b.run()
    expect(dealt[0]!.damage).toBeCloseTo(900)
    expect(mechanics(b) !== undefined).toBe(true)
  })

  it('their attacks deal (1 + 3% x n) more', () => {
    const quick = (with_: boolean) => {
      const hitter: EnemySpec = { profile: profile('hitter', 10_000_000, { spd: 150 }), name: 'hitter', weaknesses: ['Fire'], rank: 'elite' }
      const b = battle([boss(with_ ? [aura] : []), hitter], striker('Fire'), { cycles: 1 })
      let lost = 0
      b.timeline.bus.on('hpLost', ({ amount }) => { lost += amount })
      b.run()
      return lost
    }
    expect(quick(true) / quick(false)).toBeCloseTo(1.03)
  })
})

describe('layered-reduction (Steam Wash) and ally-helper (Alloy Pommy)', () => {
  const wash: LayeredReduction = {
    kind: 'layered-reduction', enteredBy: 'wash', onPhaseChange: true, phases: [{ phase: 1, layers: 2, perLayer: 0.44 }, { phase: 2, layers: 4, perLayer: 0.22 }],
    dmgDealt: 0.3, emptyTrueDmg: 0.1,
  }
  const helper = (over: Partial<AllyHelper> = {}): AllyHelper => ({
    kind: 'ally-helper', name: 'Pommy', spd: 100, maxHp: 0, initialGauge: 5, element: 'Quantum', threshold: 80, perPunchline: 1, onSummonDefeated: 80,
    basic: { hpMultiplier: 4, toughness: 30, punchline: 5 }, enhanced: { hpMultiplier: 3, trueDmgMaxHp: 0.015, toughness: 300, forced: true }, ...over,
  })

  it('its attack gives it layers: DMG taken x (1 - perLayer x layers), a separate multiplier', () => {
    const b = battle([boss([wash], { profile: profile('boss', 10_000_000, { spd: 1000, attacks: [WASH, STRIKE], pattern: [STRIKE] }), opening: [WASH] })], striker('Fire'), { cycles: 1 })
    const dealt = hits(b)
    b.run()
    expect(mechanics(b).layersOf('enemy1')).toBe(2)
    expect(dealt[0]!.damage).toBeCloseTo(1000 * (1 - 0.88))
  })

  it('the helper charges by Punchline; at the threshold an extra turn: Enhanced attack, a layer off, Toughness through protection', () => {
    const b = battle([boss([wash, helper()], { profile: profile('boss', 10_000_000, { spd: 1000, attacks: [WASH, STRIKE], pattern: [STRIKE] }), opening: [WASH] })], striker('Fire'), { cycles: 1 })
    b.run()
    b.enemies.setToughnessProtection('enemy1', true)
    const before = b.enemies.hp('enemy1')
    b.elation.gainPunchline(80)
    // The extra turn waits for the timeline: run it.
    b.timeline.run({ cycles: 2, takeTurn: (turn) => { (b as unknown as { takeTurn(t: unknown): void }).takeTurn(turn); b.enemies.settle() }, stop: () => mechanics(b).helperOf('enemy1')!.enhanced > 0 })
    expect(mechanics(b).helperOf('enemy1')!.enhanced).toBe(1)
    expect(mechanics(b).helperOf('enemy1')!.charge).toBeCloseTo(0)
    expect(mechanics(b).layersOf('enemy1')).toBe(1)
    // 600 - 30 (the Fire Basic at AV 100) - 300 (the Enhanced attack, through the protection).
    expect(b.enemies.toughness('enemy1')).toBe(270)
    expect(before - b.enemies.hp('enemy1')).toBeCloseTo(0.015 * 10_000_000)
  })

  it('the basic attack takes Toughness only through a Weakness to its Type: an applied Quantum one (addWeaknessSource) at 1/2 gives 15 a turn', () => {
    const make = () => battle([boss([helper({ initialGauge: 0.1, threshold: 1e9 })], { profile: profile('boss', 10_000_000, { spd: 1000, attacks: [STRIKE], pattern: [STRIKE] }) })], striker('Physical'), { cycles: 1 })
    const plain = make()
    plain.run()
    expect(mechanics(plain).helperOf('enemy1')!.turns).toBeGreaterThan(0)
    expect(plain.enemies.toughness('enemy1')).toBe(600)
    const b = make()
    b.addWeaknessSource('test', (_e, element) => (element === 'Quantum' ? 0.5 : 0))
    b.run()
    const turns = mechanics(b).helperOf('enemy1')!.turns
    expect(turns).toBeGreaterThan(0)
    expect(b.enemies.toughness('enemy1')).toBe(600 - 15 * turns)
  })

  it('an unforced Enhanced attack (MoC 1037 King Pom-Pom) takes Toughness only through a Weakness to its Type, as the basic one', () => {
    // Basic: 5 Punchline -> 5 Charge -> extra turn: Enhanced (60 Toughness unforced). A Physical striker leaves the Toughness alone.
    const make = () => battle([boss([helper({ initialGauge: 0.1, threshold: 5, basic: { hpMultiplier: 0, toughness: 0, punchline: 5 }, enhanced: { hpMultiplier: 0, trueDmgMaxHp: 0, toughness: 60, forced: false } })],
      { profile: profile('boss', 10_000_000, { spd: 1000, attacks: [STRIKE], pattern: [STRIKE] }) })], striker('Physical'), { cycles: 1 })
    const plain = make()
    plain.run()
    expect(mechanics(plain).helperOf('enemy1')!.enhanced).toBeGreaterThan(0)
    expect(plain.enemies.toughness('enemy1')).toBe(600)
    const weak = make()
    weak.addWeaknessSource('test', (_e, element) => (element === 'Quantum' ? 1 : 0))
    weak.run()
    const n = mechanics(weak).helperOf('enemy1')!.enhanced
    expect(n).toBeGreaterThan(0)
    expect(weak.enemies.toughness('enemy1')).toBe(600 - 60 * n)
  })

  it('withTimer: the helper comes at its holder\'s summon timer\'s first turn (initialGauge 0.55 of the timer\'s gauge), not at its appearance', () => {
    // Timer SPD 100, first turn after 0.55 of a gauge: AV 55. Helper SPD 1000 (a gauge = 10 AV), a full gauge from then: turns at 65, 75, ...
    const timer: EnemyInteraction = { kind: 'summon-timer', spd: 100, count: 1, actsOnPhaseChange: false, actsAtOnce: false, initialGauge: 0.55, phases: [{ phase: 1, summons: [] }] }
    const make = (withTimer: boolean) => battle([boss([timer, helper({ spd: 1000, initialGauge: 1, threshold: 1e9, withTimer })],
      { profile: profile('boss', 10_000_000, { spd: 1, attacks: [STRIKE], pattern: [STRIKE] }) })], striker('Physical'), { cycles: 1 })
    const late = make(true)
    late.run()
    // Cycle 1 ends at AV 150: turns at 65 ... 145 = 9.
    expect(mechanics(late).helperOf('enemy1')!.turns).toBe(9)
    const early = make(false)
    early.run()
    // At its holder's appearance (AV 0): turns at 10 ... 150 = 15.
    expect(mechanics(early).helperOf('enemy1')!.turns).toBe(15)
  })

  it('the basic attack gains Punchline (its own Charge); the last layer gone costs it emptyTrueDmg x Max HP', () => {
    const b = battle([boss([wash, helper({ initialGauge: 0.1, threshold: 5 })], { profile: profile('boss', 10_000_000, { spd: 1000, attacks: [WASH, STRIKE], pattern: [STRIKE] }), opening: [WASH] })], striker('Ice'), { cycles: 3 })
    b.run()
    // Basic (5 Punchline -> 5 Charge) -> extra turn: Enhanced; twice: both layers off and the empty-layer 10%.
    expect(mechanics(b).helperOf('enemy1')!.enhanced).toBeGreaterThanOrEqual(2)
    expect(mechanics(b).layersOf('enemy1')).toBe(0)
    expect(b.enemies.hp('enemy1')).toBeLessThan(10_000_000 * (1 - 0.1 - 0.03))
  })
})

describe('skill-state, count-protection, marked-summons, death-blast, leaves-on-turn, clear-summons', () => {
  const statue = (name: string, extra: EnemyInteraction[] = [], spd = 1): EnemySpec =>
    ({ profile: profile(name, 1000, { spd }), name, weaknesses: ['Fire'], rank: 'minion', interactions: extra })
  const knight = (interactions: EnemyInteraction[], members: EnemySpec[], over: Partial<EnemySpec> = {}): EnemySpec => boss([
    { kind: 'skill-summons', skill: 'lance', summons: members.map((m, i) => ({ key: m.name!, delay: 2 + i })), replace: false },
    ...interactions,
  ], { profile: profile('knight', 10_000_000, { spd: 1000, attacks: [LANCE, GUARD, COLLECT, STRIKE], pattern: [GUARD] }), opening: [LANCE], summons: members.map((spec) => ({ spec, count: 1 })), ...over })

  it('a stance from its attack: DMG taken -dmgReduction until an ending attack', () => {
    const state: EnemyInteraction = { kind: 'skill-state', states: [{ by: 'guard', name: 'Wrath', dmgReduction: 0.1, dmgDealt: 0, spdPct: 0 }], endsOn: ['collect'], endsOnBreak: true }
    const b = battle([boss([state], { profile: profile('boss', 10_000_000, { spd: 1000, attacks: [GUARD, COLLECT, STRIKE], pattern: [GUARD] }) })], striker('Fire'), { cycles: 1 })
    const dealt = hits(b)
    b.run()
    expect(mechanics(b).stanceNameOf('enemy1')).toBe('Wrath')
    expect(dealt[0]!.damage).toBeCloseTo(900)
    const c = battle([boss([state], { profile: profile('boss', 10_000_000, { spd: 1000, attacks: [GUARD, COLLECT, STRIKE], pattern: [COLLECT] }), opening: [GUARD] })], striker('Fire'), { cycles: 1 })
    c.run()
    expect(mechanics(c).stanceNameOf('enemy1')).toBeUndefined()
  })

  it('count protection holds while 5 stand and ends for good the first time fewer do', () => {
    const prot: EnemyInteraction = { kind: 'count-protection', enteredBy: 'lance', fieldAtLeast: 5 }
    const b = battle([knight([prot], [statue('s1'), statue('s2'), statue('s3'), statue('s4')])], striker('Fire'), { ...at('s1'), cycles: 1 })
    expect(b.enemies.toughnessProtection('enemy1')).toBe(false)
    b.run()
    // AV 100: the Basic defeats a 1,000-HP statue: 4 stand, the protection ends.
    expect(b.enemies.ids).toHaveLength(4)
    expect(b.enemies.toughnessProtection('enemy1')).toBe(false)
    const c = battle([knight([prot], [statue('s1'), statue('s2'), statue('s3'), statue('s4')])], striker('Fire'), { ...at('enemy1'), cycles: 1 })
    c.run()
    expect(c.enemies.ids).toHaveLength(5)
    expect(c.enemies.toughnessProtection('enemy1')).toBe(true)
  })

  it('marked summons: the one furthest from its turn is marked; an ally kill of it gives the team DMG; a death blast hits the others', () => {
    const marks: EnemyInteraction = { kind: 'marked-summons', marks: { lance: 1 }, phaseMarks: [], teamDmgPerKill: 0.05, markedDmgDealt: 0.1, collectedBy: ['collect'] }
    const blast: EnemyInteraction = { kind: 'death-blast', element: 'Physical', hpRatio: 0.2, toughness: 30, markedHpRatio: 0.4, markedToughness: 60 }
    // The knight is weak to the blast's Physical (a death blast's Toughness goes through a Weakness only), as the stage's Silver Knight is.
    const b = battle([knight([marks], [statue('s1', [blast]), statue('s2', [blast])], { weaknesses: ['Fire', 'Physical'] })], striker('Fire'), { ...at('s2'), cycles: 2 })
    const dealt = hits(b)
    b.run()
    // s1 first turn after 2 gauges, s2 after 3: s2 (enemy3) is the one furthest from its turn: marked; the Basic at AV 100 defeats it.
    expect(mechanics(b).marksOf('enemy1').defeated).toBe(1)
    // Its blast: 40% of 1,000 x DEF 0.5 x RES 1 x 0.9 (unbroken) = 180 on the knight, 60 Toughness.
    // ... and the AV 200 Basic (its target gone: the knight) with Soul Enhancement: 1,050.
    expect(b.enemies.hp('enemy1')).toBeCloseTo(10_000_000 - 180 - 1050)
    // Toughness: 600 - 60 (the marked blast) - 30 (that Basic).
    expect(b.enemies.toughness('enemy1')).toBe(510)
    // AV 200: the next Basic sees Soul Enhancement +5%.
    expect(dealt.filter((d) => d.enemy === 'enemy1').at(-1)?.damage ?? dealt.at(-1)!.damage).toBeCloseTo(1050)
  })

  it('an ally helper gains onSummonDefeated Charge when an ally defeats one of its holder’s summons (then its extra turn)', () => {
    const helper: AllyHelper = {
      kind: 'ally-helper', name: 'Pommy', spd: 1, maxHp: 0, initialGauge: 5, element: 'Quantum', threshold: 80, perPunchline: 1, onSummonDefeated: 80,
      basic: { hpMultiplier: 0, toughness: 0, punchline: 0 }, enhanced: { hpMultiplier: 0, trueDmgMaxHp: 0, toughness: 0, forced: true },
    }
    const b = battle([knight([helper], [statue('s1')])], striker('Fire'), { ...at('s1'), cycles: 1 })
    b.run()
    expect(mechanics(b).helperOf('enemy1')!.enhanced).toBe(1)
  })

  it('a summon with leaves-on-turn leaves at its first turn (forced); clear-summons sends them away after the listed attack', () => {
    const b = battle([knight([], [statue('h1', [{ kind: 'leaves-on-turn' }], 1000)])], striker('Fire'), { ...at('enemy1'), cycles: 1 })
    const defeated: { enemy: string, forced: boolean }[] = []
    b.timeline.bus.on('enemyDefeated', (d) => defeated.push({ enemy: d.enemy, forced: d.forced === true }))
    b.run()
    expect(defeated).toContainEqual({ enemy: 'enemy2', forced: true })
    const clear: EnemyInteraction = { kind: 'clear-summons', onSkills: ['collect'], onBreak: false, onPhaseChange: false }
    const c = battle([knight([clear], [statue('s1')], { profile: profile('knight', 10_000_000, { spd: 1000, attacks: [LANCE, COLLECT, STRIKE], pattern: [COLLECT] }) })], striker('Fire'), { ...at('enemy1'), cycles: 1 })
    c.run()
    expect(c.enemies.ids).toEqual(['enemy1'])
  })
})

describe('enemy attacks: chains and Punchline for the team', () => {
  it('"a+b" is one turn of both actions; an attack with punchline gives the team Punchline', () => {
    const give: EnemyAttack = { ...STRIKE, id: 'give', punchline: 3 }
    const chain: EnemyAttack = { id: 'give+strike', target: 'none', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, kind: 'chain', chain: [give, STRIKE] }
    const b = battle([boss([], { profile: profile('boss', 10_000_000, { spd: 50, attacks: [give, STRIKE, chain], pattern: [chain] }) })], striker('Fire'), { cycles: 2 })
    const attacks: string[] = []
    b.timeline.bus.on('enemyAction', ({ attack }) => attacks.push(attack))
    let turns = 0
    b.timeline.bus.on('turnStart', ({ unit }) => { if (unit === 'enemy1') turns += 1 })
    b.run()
    expect(attacks.slice(0, 2)).toEqual(['give', 'strike'])
    expect(turns).toBe(1)
    expect(b.elation.accumulatedPunchline).toBeCloseTo(3)
  })
})

describe('the generated Apocalyptic Shadow stage files (tools/gamedata/stages, ledger row 56)', () => {
  it('node 1: Steam Wash, the Alloy Pommy, SoftFrenzy and the Conductor Punchline attacks are read', () => {
    const s = loadStage('as-3023-4-node1')
    const c = s.enemies['the-long-suffering-conductor-501402404']!
    const kinds = (c.interactions ?? []).map((x) => x.kind)
    expect(kinds).toEqual(expect.arrayContaining(['layered-reduction', 'ally-helper', 'timed-vulnerability']))
    const t = c.interactions!.find((x) => x.kind === 'timed-vulnerability')
    expect(t).toMatchObject({ first: 400, interval: 200, maxLayers: 4, perLayer: 0.1 })
    expect(c.profile.attacks.filter((a) => a.punchline !== undefined).map((a) => [a.id, a.punchline])).toEqual([['skill02', 3], ['skill04', 2], ['skill06', 8]])
    expect(s.unmodelled.some((u) => /Alloy Pommy|Steam Wash/.test(u))).toBe(false)
  })

  it('node 2: Tenacious Resolve on the Guide and its Arms', () => {
    const g = loadStage('as-3023-4-node2').enemies['guide-of-withering-and-decay-401403604']!
    expect(g.interactions!.find((x) => x.kind === 'weakness-count-dmg')).toMatchObject({ base: 0.2, perWeakness: 0.05, summons: true })
  })

  it('node 3: the Silver Knight chains, conditional, statues, stances and Stellar Aegis', () => {
    const s = loadStage('as-3023-4-node3')
    const k = s.enemies['silver-knight-of-virtuous-gallantry-302401304']!
    const chain = k.phases![0]!.pattern.find((a) => a.id === 'skill16+skill12+skill15')!
    expect(chain.chain!.map((a) => a.id)).toEqual(['skill16', 'skill12', 'skill15'])
    expect(k.conditional.skill11).toMatchObject({ fieldBelow: 5, else: { id: 'skill14' } })
    expect(k.profile.attacks.find((a) => a.id === 'skill14')!.multiplier).toBeCloseTo(2.5)
    expect(k.initialDelay).toBeCloseTo(0.2)
    expect((k.interactions ?? []).map((x) => x.kind)).toEqual(expect.arrayContaining(['skill-summons', 'skill-state', 'count-protection', 'marked-summons', 'clear-summons', 'timed-vulnerability', 'enemy-count-aura']))
    expect(k.interactions!.find((x) => x.kind === 'enemy-count-aura')).toMatchObject({ dmgReduction: 0.05, dmgDealt: 0.03, maxLayers: 5 })
  })
})
