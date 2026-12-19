import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Rule } from '../scenario/types'
import { stageBattleSetup } from '../run/run'
import { loadStage, parseStage } from '../stage/stage'
import { AS_TIMER_AV, asScore } from './apocalypticShadow'
import { paceThresholds, starsFor } from './mode'
import { concordantTruceHit, ELATION_BASE, hpPoints, punchlineFactor } from './pureFiction'
import { elationBasicLevelDamage } from '../battle/elationLevels'

// ---------------------------------------------------------------- the scoring rules (pure)

describe('Pure Fiction score (FantasticStoryHard_Scoring_Ability_0003)', () => {
  it('counts HP in steps of 1/400, rounded up, of the unit\'s HPScore', () => {
    expect(hpPoints(16000, 1000, 1000)).toBe(0)
    expect(hpPoints(16000, 0, 1000)).toBe(16000)
    expect(hpPoints(16000, 500, 1000)).toBe(8000)
    // 49.9% left: ceil(199.6) = 200 steps still standing, the same as 50%.
    expect(hpPoints(16000, 499, 1000)).toBe(8000)
    // 49.75% left: exactly 199 steps: one more step of 40.
    expect(hpPoints(16000, 497.5, 1000)).toBe(8040)
    // The Ensemble (8,000) after k of its 20 kills: 400 per kill.
    for (const k of [1, 7, 19]) expect(hpPoints(8000, 1000 - k * (1000 / 20 + 0.0009999999), 1000)).toBe(400 * k)
  })

  it('prices a Concordant Truce hit as Elation DMG (Laughter\'s formula) of a unit at the stage\'s level (PF-T2; ledger 221 / 224)', () => {
    expect(punchlineFactor(0)).toBe(1)
    expect(punchlineFactor(240)).toBe(3.5)
    const o = { multiple: 3.5, punchline: 0, attackerLevel: 85, enemyLevel: 85, res: 0.2, vulnerability: 0, defReduction: 0, resReduction: 0, broken: false, elationSkillScale: 1, reduction: 1 }
    // Level 85 attacker and enemy: base 8047.412 (ElationBasicLevelDamage), DEF 105 / 210; RES 20%; not broken (0.9).
    expect(elationBasicLevelDamage(85)).toBeCloseTo(8047.412, 3)
    expect(concordantTruceHit(o)).toBeCloseTo(8047.412 * 3.5 * 0.5 * 0.8 * 0.9, 3)
    // The old fixed level 80 (before ledger 224) is Fribbels' ElationDamageFunction base.
    expect(elationBasicLevelDamage(80)).toBeCloseTo(ELATION_BASE, 3)
    expect(concordantTruceHit({ ...o, attackerLevel: 80, enemyLevel: 85 })).toBeCloseTo(ELATION_BASE * 3.5 * (100 / 205) * 0.8 * 0.9, 3)
    // rec-0933's factor 1.3135 is level 85 over 80 times Tribbie's Zone (+30%) beside Surging Grit's +50% (1.8 / 1.5); the Zone alone at
    // level 80 gives 1.2.
    const surging = { ...o, attackerLevel: 80, punchline: 20, res: 0, vulnerability: 0.5, broken: true, elationSkillScale: 0.5 }
    const old = ELATION_BASE * 3.5 * punchlineFactor(20) * (100 / 205) * 1.5 * 0.5
    expect(concordantTruceHit({ ...surging, vulnerability: 0.8 }) / old).toBeCloseTo(1.2, 3)
    expect(concordantTruceHit({ ...surging, attackerLevel: 85, vulnerability: 0.8 }) / old).toBeCloseTo(1.3135, 3)
    // DEF / RES reductions as Laughter's; the holder's reductions multiply (Book-Smart 0.5 x War Armor 0.9).
    expect(concordantTruceHit({ ...o, resReduction: 0.2 }) / concordantTruceHit(o)).toBeCloseTo(1 / 0.8, 9)
    expect(concordantTruceHit({ ...o, defReduction: 0.4 }) / concordantTruceHit(o)).toBeCloseTo((105 / (105 * 0.6 + 105)) / 0.5, 9)
    expect(concordantTruceHit({ ...o, reduction: 0.45 }) / concordantTruceHit(o)).toBeCloseTo(0.45, 9)
  })

  it('rec-0151 (PF 2028 Node 2, level 85): the game\'s Truce popups to the unit at level 85, x1.0947 off at level 80 (PF-T2, ledger 224)', () => {
    // Every Instant is inside Surging Grit (+0.5), with Umbra Devourer (Archer's The Finale of a Lie S1, +0.2) and three Figment stacks
    // (Sparkle, +0.12) on the enemies: DMG taken 1.82. Rin's Ultimate +0.2; Entomon Eulogy +0.1 a layer. The game truncates popups.
    const hit = (x: Partial<Parameters<typeof concordantTruceHit>[0]>) => Math.floor(concordantTruceHit({
      multiple: 3.5, punchline: 20, attackerLevel: 85, enemyLevel: 85, res: 0, vulnerability: 0.82, defReduction: 0, resReduction: 0,
      broken: false, elationSkillScale: 0.5, reduction: 1, ...x,
    }))
    // H1 (1:32): a Meteoric Eagle, Surging extra turn (Punchline 20, x0.5), unbroken. H2: the Furiae Philosopher, War Armor x0.9.
    expect(hit({})).toBe(15_970)
    expect(hit({ reduction: 0.9 })).toBe(14_373)
    // H4 (2:26, natural, Punchline 62): the Heartbreaker, Imaginary RES 20%, unbroken Safeguard x0.4 (MCommon_SuperArmor AllDamageReduce 0.6).
    expect(hit({ punchline: 62, elationSkillScale: 1, res: 0.2, reduction: 0.4 })).toBe(14_959)
    // H7 (4:00): the Heartbreaker with one Entomon Eulogy layer; H8: a broken Moonlit Pegasus with four (1.82 + 0.4).
    expect(hit({ res: 0.2, reduction: 0.4, vulnerability: 0.92 })).toBe(5_391)
    expect(hit({ broken: true, vulnerability: 1.22 })).toBe(21_644)
    // H9 (4:31, natural, Punchline 29): wave 3, broken, Imaginary RES 20%, Rin's Ultimate.
    expect(hit({ punchline: 29, elationSkillScale: 1, res: 0.2, broken: true, vulnerability: 1.02 })).toBe(35_025)
    // At level 80 the same hit is 14,588: the level alone is x1.0947.
    expect(hit({ attackerLevel: 80 })).toBe(14_588)
  })
})

describe('Apocalyptic Shadow score (StrongChallenge_Scoring_Ability_0001 / 0002)', () => {
  it('HP share x 2,000 when the Boss stands; 2,000 + 2,000 x whole action value left / timer when it falls', () => {
    expect(asScore({ removed: 250, total: 1000, timer: 2000 })).toEqual({ hp: 500, time: 0 })
    expect(asScore({ removed: 1000, total: 1000, defeatedAt: 500, timer: 2000 })).toEqual({ hp: 2000, time: 1500 })
    expect(asScore({ removed: 1000, total: 1000, defeatedAt: 500.4, timer: 2000 }).time).toBeCloseTo(1499, 9)
    expect(asScore({ removed: 1000, total: 1000, defeatedAt: 2500, timer: 2000 }).time).toBe(0)
  })
})

describe('stars at a node\'s share of the targets', () => {
  it('divides the targets by the nodes and counts the thresholds met', () => {
    expect(paceThresholds([40000, 50000, 60000], 2)).toEqual([20000, 25000, 30000])
    expect(paceThresholds([6000, 7800, 9900], 3)).toEqual([2000, 2600, 3300])
    expect(starsFor(29999, [20000, 25000, 30000])).toBe(2)
    expect(starsFor(30000, [20000, 25000, 30000])).toBe(3)
    expect(starsFor(0, [20000, 25000, 30000])).toBe(0)
  })
})

// ---------------------------------------------------------------- battles on small stages

/** A made-up Fire character: Basic 100% single 30 toughness; Skill 100% blast (100% adjacent). 1,000 damage per 100% (fake kernel). */
const Striker: Kit = {
  characterId: 'striker',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => {
    const act = (name: string, kind: 'basic' | 'skill', body: () => void) => ({ kind, canUse: () => true, use: () => battle.performAction(self.key, name, kind, body) })
    return {
      actions: {
        basic: act('basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] })),
        skill: act('skill', 'skill', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'blast', scaling: 1, adjacent: 1, hit: 0 }] })),
        ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

function fakeKernel(): DamageKernel & { requests: DamageRequest[] } {
  return {
    requests: [],
    actionDamage(request) {
      this.requests.push(request)
      return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 0 }] })
    },
  }
}

const striker: MemberSetup = {
  key: 'a',
  kit: Striker,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: {
    unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
}

const WAIT = [{ id: 'wait', target: 'none', multiplier: 0, energy: 0, kind: 'charge' }]
const enemy = (over: Record<string, unknown>) => ({
  rank: 'MinionLv2', level: 85, atk: 100, def: 1050, spd: 50, toughness: 60, weaknesses: ['fire'], res_by_element: { fire: 0 },
  pattern: ['wait'], attacks: WAIT, ...over,
})

/** The 2028 period's Grit buffs (MazeBuff 3031222-3031224), as the generator writes them. */
const PF_GRIT_PARAMS = { concordant_truce_and_surging: [{ id: 3031222, params: [2] }, { id: 3031223, params: [15, 3.5, 1] }, { id: 3031224, params: [20, 0.5, 0.5, 40] }] }

function pfStage(pfWaves: Record<string, unknown>[], enemies: Record<string, unknown>, firstWave: string[]) {
  return parseStage({
    format: 'nousr-stage', version: 1, id: 'pf-test', mode: 'pf', name: 'PF test node 1', level: 85,
    cycles: { first: 150, later: 100, limit: 4 },
    waves: [{ enemies: firstWave }],
    enemies,
    pf: { waves: pfWaves, score_targets: [{ value: 40000 }, { value: 50000 }, { value: 60000 }], grit: PF_GRIT_PARAMS },
  })
}

function battleOn(stage: ReturnType<typeof parseStage>, policy: Rule[], cycles: number, baseSpd = 100) {
  const kernel = fakeKernel()
  const setup = stageBattleSetup({ stage, targeting: 'highest-hp', bigHelp: false })
  const battle = new Battle({
    members: [{ ...striker, stats: { ...striker.stats, baseSpd } }], policy, profile: setup.waves[0]![0]!.profile, enemyCount: 5, weaknesses: ['Fire'], cycles,
    start: { energy: 0, skillPoints: 3, techniques: false }, kernel, stage: setup,
  })
  return { battle, kernel }
}

const grunts = (n: number) => Array.from({ length: n }, () => 'grunt')
const skillAt = (target: string): Rule[] => [{ unit: 'a', use: 'skill', when: [], enemyTarget: target }]
const labels = (r: DamageRequest) => (r.injectedBuffs ?? []).map((b: InjectedBuff) => b.label)

describe('Pure Fiction in a battle', () => {
  const ENEMIES = {
    ensemble: enemy({ monster_id: 8003060, rank: 'Elite', hp: 1000, toughness: 0, weaknesses: [] }),
    grunt: enemy({ hp: 500 }),
    boss: enemy({ rank: 'LittleBoss', hp: 10000, toughness: 300 }),
  }

  // Review-harsh F-23: no silent fallback to this period's Grit numbers.
  it('a stage without its Grit buffs (pf.grit.concordant_truce_and_surging) is an error naming the stage and the buff', () => {
    const stage = pfStage([{ wave: 1, spawn_queue: ['ensemble', ...grunts(24)], max_on_field: 5, max_monster_count: 25, wave_ability: { params: [0, 0] } }], ENEMIES, grunts(5))
    const short = { ...stage, pf: { ...(stage.pf as object), grit: { concordant_truce_and_surging: [{ id: 3031222, params: [2] }, { id: 3031223, params: [15, 3.5] }, { id: 3031224, params: [20, 0.5, 0.5, 40] }] } } }
    expect(() => battleOn(short, skillAt('enemy3'), 1)).toThrow(/pf-test.*MazeBuff 3031223 \(Concordant Truce\) with 3 params/)
  })

  it('wave 1: each kill takes 1/20 of the Fictional Ensemble (400 points), the field refills, Grit +5 per kill and +2 per Punchline', () => {
    const stage = pfStage([{ wave: 1, spawn_queue: ['ensemble', ...grunts(24)], max_on_field: 5, max_monster_count: 25, wave_ability: { params: [0, 0.9] } }], ENEMIES, grunts(5))
    // One Skill at AV 100 on the middle grunt (enemy3): 3 kills.
    const { battle } = battleOn(stage, skillAt('enemy3'), 1)
    const result = battle.run()
    expect(result.actions).toHaveLength(1)
    expect(battle.enemies.ids).toHaveLength(5)
    expect(battle.enemies.ids).toEqual(['enemy1', 'enemy5', 'enemy6', 'enemy7', 'enemy8'])
    const score = result.stage!.score!
    expect(score.parts[0]).toMatchObject({ label: 'wave 1 Ensemble', points: 1200, max: 8000 })
    expect(score.points).toBe(1200)
    expect(score.stats).toMatchObject({ kills: 3, grit_left: 21, surging_grit: 0 })
    // The wave ability: Max HP x (1 + 0.9).
    expect(result.stage!.enemies.find((e) => e.id === 'enemy1')!.maxHp).toBe(950)
  })

  // Local fork 2026-12-09 (framework job elation-pf-n1): an expected-value gain that only may have happened (SW LV.999's Funky Munch
  // Bean box at its chance) is that chance of a gain event, not a whole one; a sure gain of an expected amount stays one event.
  it('Grit +2 per Punchline gain counts a gain with chance c (Elation.gainPunchline) as c of a gain; amounts do not matter', () => {
    const stage = pfStage([{ wave: 1, spawn_queue: ['ensemble', ...grunts(24)], max_on_field: 5, max_monster_count: 25, wave_ability: { params: [0, 0.9] } }], ENEMIES, grunts(5))
    const gritAfter = (gains: [number, number | undefined][]) => {
      const { battle } = battleOn(stage, skillAt('enemy3'), 1)
      for (const [n, chance] of gains) battle.elation.gainPunchline(n, 'test', chance)
      // The mode's Grit gauge (read-only peek; no action taken, so nothing else feeds it).
      return (battle as unknown as { mode: { gritValue: number } }).mode.gritValue
    }
    expect(gritAfter([])).toBe(0)
    expect(gritAfter([[0.75, 0.25]])).toBeCloseTo(2 * 0.25, 12)
    expect(gritAfter([[0.75, undefined]])).toBe(2)
    expect(gritAfter([[3, 1], [0.03, 0.01], [1.3, undefined]])).toBeCloseTo(2 + 2 * 0.01 + 2, 12)
  })

  it('a respawned unit takes its first turn after pf.battle_event.respawn_delay_ratio of a gauge (audit B7); without it, a full gauge', () => {
    const waves = [{ wave: 1, spawn_queue: ['ensemble', ...grunts(24)], max_on_field: 5, max_monster_count: 25, wave_ability: { params: [0, 0] } }]
    const gaugeOfRespawn = (battleEvent?: Record<string, unknown>) => {
      const stage = parseStage({
        format: 'nousr-stage', version: 1, id: 'pf-test', mode: 'pf', name: 'PF test node 1', level: 85, cycles: { first: 150, later: 100, limit: 4 },
        waves: [{ enemies: grunts(5) }], enemies: ENEMIES,
        pf: { waves, score_targets: [{ value: 40000 }, { value: 50000 }, { value: 60000 }], grit: PF_GRIT_PARAMS, ...(battleEvent !== undefined && { battle_event: battleEvent }) },
      })
      const { battle } = battleOn(stage, skillAt('enemy3'), 1)
      battle.run()
      return battle.timeline.gauge('enemy6')
    }
    // The Skill at AV 100 kills 3; enemy6 is the first respawn (SPD 50): at the cycle's end (AV 150) 50 AV x 50 SPD of its gauge is gone.
    expect(gaugeOfRespawn({ respawn_delay_ratio: { value: 0.3, source: 'x' } })).toBeCloseTo(3000 - 2500)
    expect(gaugeOfRespawn()).toBeCloseTo(10000 - 2500)
  })

  it('a wave Boss loses 3% of its Max HP per kill and scores 16,000 x the 1/400 steps it lost', () => {
    const queue = ['grunt', 'grunt', 'grunt', 'boss', ...grunts(10)]
    const stage = pfStage([{ wave: 1, spawn_queue: queue, max_on_field: 5, max_monster_count: 45, wave_ability: { params: [0, 1] }, boss_from_stage_config: 'boss' }], ENEMIES, ['boss'])
    const { battle } = battleOn(stage, skillAt('enemy2'), 1)
    const result = battle.run()
    // 3 kills x 3% of 20,000 = 1,800: 18,200 left = 91% -> 364 of 400 steps stand -> 1,440 points.
    const boss = result.stage!.enemies.find((e) => e.name === 'boss')!
    expect(boss.hp).toBeCloseTo(18_200, 6)
    expect(result.stage!.score!.parts[0]).toMatchObject({ label: 'wave 1 Boss', points: 1440, max: 16000 })
  })

  it('defeating the Boss clears the wave (the rest are swept, no Grit for them) and scores it in full', () => {
    const queue = ['grunt', 'boss', 'grunt', ...grunts(10)]
    const weak = { ...ENEMIES, boss: enemy({ rank: 'LittleBoss', hp: 900, toughness: 300 }) }
    const stage = pfStage([
      { wave: 1, spawn_queue: queue, max_on_field: 5, max_monster_count: 45, wave_ability: { params: [0, 0] }, boss_from_stage_config: 'boss' },
      { wave: 2, spawn_queue: ['grunt', 'boss', ...grunts(10)], max_on_field: 5, max_monster_count: 45, wave_ability: { params: [0, 100] }, boss_from_stage_config: 'boss' },
    ], weak, ['boss'])
    const waves: number[] = []
    const { battle } = battleOn(stage, skillAt('enemy2'), 1)
    battle.timeline.bus.on('waveStarted', (e) => waves.push(e.wave))
    const result = battle.run()
    expect(waves).toEqual([2])
    const score = result.stage!.score!
    expect(score.parts[0]).toMatchObject({ points: 16000, detail: 'defeated' })
    expect(score.parts[1]!.points).toBe(0)
    // Two grunts died to the blast (5 Grit each); the first one's replacement came in before the Boss's death was resolved and was swept with\n    // the other two. Every defeat (2 kills, the Boss, 3 swept) gives 1 Punchline, +2 Grit each; the swept units give no kill Grit.
    expect(score.stats).toMatchObject({ kills: 2 })
    expect(score.stats!.grit_left).toBe(2 * 5 + 6 * 2)
  })

  it('Surging Grit: at 100 Grit enemies take +50% DMG for 100 AV, Aha gets an extra turn with Elation Skill DMG at 50%', () => {
    // A Boss that does not fall, so the kills go on: Striker (SPD 300) kills 2 grunts per Skill next to it.
    const tough = { ...ENEMIES, boss: enemy({ rank: 'LittleBoss', hp: 1e9, toughness: 300 }) }
    const queue = ['grunt', 'grunt', 'boss', ...grunts(40)]
    const stage = pfStage([{ wave: 1, spawn_queue: queue, max_on_field: 5, max_monster_count: 45, wave_ability: { params: [0, 0] }, boss_from_stage_config: 'boss' }], tough, ['boss'])
    const { battle, kernel } = battleOn(stage, skillAt('enemy2'), 4, 300)
    const starts: number[] = []
    const ends: number[] = []
    battle.timeline.bus.on('ahaInstantStarted', (e) => { if (e.source === 'pf.surging-grit') starts.push(e.at) })
    battle.timeline.bus.on('turnStart', (e) => { if (e.unit === 'pf.surging-grit') ends.push(e.at) })
    const result = battle.run()
    const score = result.stage!.score!
    expect(score.stats!.surging_grit).toBeGreaterThanOrEqual(1)
    expect(starts.length).toBe(score.stats!.surging_grit)
    // Each Surging Grit lasts 100 AV: its timer's turn comes 100 AV after it began (the Aha turn is taken at once).
    expect(ends[0]! - starts[0]!).toBeCloseTo(100, 6)
    expect(kernel.requests.some((r) => labels(r).includes('Surging Grit (Pure Fiction)'))).toBe(true)
    expect(kernel.requests.filter((r) => !labels(r).includes('Surging Grit (Pure Fiction)')).length).toBeGreaterThan(0)
    expect(result.stage!.cleared).toBe(false)
  })

  it('drawn (the Monte Carlo option): the Concordant Truce\'s 15 hits land whole, one enemy each, never on one already defeated', () => {
    // The Surging Grit stage: a Boss that never falls and 500-HP grunts. Every enemy has the same level and Imaginary RES and none is
    // broken (the Skill removes no toughness), so one Truce hit costs the same P on any of them, far more than a grunt's 500 HP.
    const tough = { ...ENEMIES, boss: enemy({ rank: 'LittleBoss', hp: 1e9, toughness: 300 }) }
    const stage = pfStage([{ wave: 1, spawn_queue: ['grunt', 'grunt', 'boss', ...grunts(40)], max_on_field: 5, max_monster_count: 45, wave_ability: { params: [0, 0] }, boss_from_stage_config: 'boss' }], tough, ['boss'])
    for (const seed of [1, 2, 3]) {
      const kernel = fakeKernel()
      const setup = stageBattleSetup({ stage, targeting: 'highest-hp', bigHelp: false })
      const battle = new Battle({
        members: [{ ...striker, stats: { ...striker.stats, baseSpd: 300 } }], policy: skillAt('enemy2'), profile: setup.waves[0]![0]!.profile, enemyCount: 5,
        weaknesses: ['Fire'], cycles: 2, start: { energy: 0, skillPoints: 3, techniques: false }, kernel, stage: setup, random: { seed },
      })
      // The Truce is the only Elation DMG here (`takeDamage(..., 1)`); one list per Aha Instant.
      const instants: Array<Array<{ id: string, amount: number, hpBefore: number }>> = []
      battle.timeline.bus.on('ahaInstantStarted', () => instants.push([]))
      const take = battle.enemies.takeDamage.bind(battle.enemies)
      battle.enemies.takeDamage = (id, amount, elationShare = 0, by) => {
        if (elationShare === 1 && instants.length > 0) instants[instants.length - 1]!.push({ id, amount, hpBefore: battle.enemies.hp(id) })
        take(id, amount, elationShare, by)
      }
      battle.run()
      const truces = instants.filter((list) => list.length > 0)
      expect(truces.length).toBeGreaterThan(0)
      for (const list of truces) {
        const onGrunts = list.filter((x) => x.hpBefore <= 500)
        expect(onGrunts.length).toBeGreaterThan(0)
        const P = onGrunts[0]!.amount
        expect(P).toBeGreaterThan(500)
        // A grunt takes exactly one hit (the first kills it; it is never hit again), the rest are whole hits on the Boss: 15 in all.
        for (const x of onGrunts) expect(x.amount).toBeCloseTo(P, 6)
        expect(new Set(onGrunts.map((x) => x.id)).size).toBe(onGrunts.length)
        const total = list.reduce((s, x) => s + x.amount / P, 0)
        expect(total).toBeCloseTo(15, 6)
        for (const x of list) expect(x.amount / P).toBeCloseTo(Math.round(x.amount / P), 6)
      }
    }
  })

  // The data (BattleEventAbility_ChallengePeakBattle_Elation_01_Skill01_Phase02): each of the 15 hits retargets a random enemy with
  // HP > 0, so a defeated enemy's share goes to the others (local fork 2026-12-13, PF-T1; before: 15 / n hits on every enemy).
  it('expected value: the Concordant Truce\'s 15 hits are shared among the enemies still above 0 HP, not spread evenly', () => {
    const tough = { ...ENEMIES, boss: enemy({ rank: 'LittleBoss', hp: 1e9, toughness: 300 }) }
    const stage = pfStage([{ wave: 1, spawn_queue: ['grunt', 'grunt', 'boss', ...grunts(40)], max_on_field: 5, max_monster_count: 45, wave_ability: { params: [0, 0] }, boss_from_stage_config: 'boss' }], tough, ['boss'])
    const { battle } = battleOn(stage, skillAt('enemy2'), 2, 300)
    const instants: Array<Array<{ id: string, amount: number, hpBefore: number }>> = []
    battle.timeline.bus.on('ahaInstantStarted', () => instants.push([]))
    const take = battle.enemies.takeDamage.bind(battle.enemies)
    battle.enemies.takeDamage = (id, amount, elationShare = 0, by) => {
      if (elationShare === 1 && instants.length > 0) instants[instants.length - 1]!.push({ id, amount, hpBefore: battle.enemies.hp(id) })
      take(id, amount, elationShare, by)
    }
    battle.run()
    const truces = instants.filter((list) => list.some((x) => x.hpBefore <= 500))
    expect(truces.length).toBeGreaterThan(0)
    for (const list of truces) {
      // Same price P a hit on every enemy (same level and RES, none broken), so the 15 hits deal 15 P in all when the Boss stands.
      const onGrunts = list.filter((x) => x.hpBefore <= 500)
      const boss = list.filter((x) => x.hpBefore > 500)
      expect(boss).toHaveLength(1)
      const gruntHp = onGrunts.reduce((s, x) => s + x.hpBefore, 0)
      const P = (gruntHp + boss[0]!.amount) / 15
      expect(P).toBeGreaterThan(500)
      // Every grunt takes exactly its HP (no hit wasted on it after it falls); the Boss takes the rest. An even spread would give
      // every enemy 15 / n hits: 3 P on a 500-HP grunt.
      for (const x of onGrunts) expect(x.amount).toBeCloseTo(x.hpBefore, 6)
      expect(boss[0]!.amount).toBeCloseTo(15 * P - gruntHp, 6)
    }
  })

  // Its hits are AttackType ElationDamage (same ability file): each enemy it reached gets `stageElationHit` (job pf-dmg, 2026-12-13), with
  // the chance one hit landed: 1 - e^-n for n expected hits (Poisson), 1 when drawn.
  it('the Concordant Truce tells each enemy it reached the chance an Elation DMG hit landed (expected value 1 - e^-n; drawn 1)', () => {
    const tough = { ...ENEMIES, boss: enemy({ rank: 'LittleBoss', hp: 1e9, toughness: 300 }) }
    const stage = pfStage([{ wave: 1, spawn_queue: ['grunt', 'grunt', 'boss', ...grunts(40)], max_on_field: 5, max_monster_count: 45, wave_ability: { params: [0, 0] }, boss_from_stage_config: 'boss' }], tough, ['boss'])
    const watch = (battle: Battle) => {
      // Per Aha Instant: the Truce's Elation DMG per enemy and what each enemy was told.
      const instants: { hits: { id: string, amount: number }[], told: { enemy: string, chance: number }[] }[] = []
      battle.timeline.bus.on('ahaInstantStarted', () => instants.push({ hits: [], told: [] }))
      const take = battle.enemies.takeDamage.bind(battle.enemies)
      battle.enemies.takeDamage = (id, amount, elationShare = 0, by) => {
        if (elationShare === 1 && instants.length > 0) instants.at(-1)!.hits.push({ id, amount })
        take(id, amount, elationShare, by)
      }
      battle.timeline.bus.on('stageElationHit', (e) => instants.at(-1)?.told.push({ enemy: e.enemy, chance: e.chance }))
      battle.run()
      return instants.filter((x) => x.hits.length > 0)
    }
    // Expected value: the price P is the same on every enemy, the 15 hits deal 15 P in all; an enemy's expected hits n = its DMG / P.
    const { battle } = battleOn(stage, skillAt('enemy2'), 2, 300)
    const ev = watch(battle)
    expect(ev.length).toBeGreaterThan(0)
    for (const { hits, told } of ev) {
      const P = hits.reduce((s, x) => s + x.amount, 0) / 15
      expect(told.map((t) => t.enemy)).toEqual(hits.map((h) => h.id))
      for (const [i, t] of told.entries()) expect(t.chance).toBeCloseTo(1 - Math.exp(-hits[i]!.amount / P), 9)
    }
    // Drawn: an enemy told is one that took at least one whole hit, at chance 1.
    const setup = stageBattleSetup({ stage, targeting: 'highest-hp', bigHelp: false })
    const drawn = new Battle({
      members: [{ ...striker, stats: { ...striker.stats, baseSpd: 300 } }], policy: skillAt('enemy2'), profile: setup.waves[0]![0]!.profile, enemyCount: 5,
      weaknesses: ['Fire'], cycles: 2, start: { energy: 0, skillPoints: 3, techniques: false }, kernel: fakeKernel(), stage: setup, random: { seed: 1 },
    })
    const mc = watch(drawn)
    expect(mc.length).toBeGreaterThan(0)
    for (const { told } of mc) for (const t of told) expect(t.chance).toBe(1)
  })

  it('stops at the cycle limit', () => {
    const stage = pfStage([{ wave: 1, spawn_queue: ['ensemble', ...grunts(24)], max_on_field: 5, max_monster_count: 25, wave_ability: { params: [0, 1000] } }], ENEMIES, grunts(5))
    const { battle } = battleOn(stage, skillAt('enemy3'), 10)
    const result = battle.run()
    // Cycle 1 ends at 150, cycle 4 at 450: Striker acts at 100, 200, 300, 400.
    expect(result.actions.map((a) => a.at)).toEqual([100, 200, 300, 400])
  })
})

describe('Apocalyptic Shadow in a battle', () => {
  const asStage = (bossHp: number, over: Record<string, unknown> = {}) => parseStage({
    format: 'nousr-stage', version: 1, id: 'as-test', mode: 'as', name: 'AS test node 1', level: 90,
    cycles: { first: 150, later: 100 },
    waves: [{ enemies: ['boss'] }],
    enemies: { boss: enemy({ rank: 'LittleBoss', hp: bossHp, toughness: 60, max_phase: 2, spd: 10 }) },
    period_buff: { id: 3110018, params: [0.25, 0.15] },
    as: { boss: 'boss', steadfast_safeguard: { params: [0.5, 1, 1.5] }, score_targets: [{ value: 4000 }, { value: 5200 }, { value: 6600 }] },
    ...over,
  })
  const basic: Rule[] = [{ unit: 'a', use: 'basic', when: [] }]

  // Review-harsh F-22 / F-23: no silent fallback to this period's numbers.
  it('a stage without its period params or Steadfast params is an error naming the stage', () => {
    expect(() => battleOn(asStage(1e9, { period_buff: { id: 3110018, params: [] } }), basic, 1)).toThrow(/as-test.*period_buff 3110018 has no \[Skill, Elation\]/)
    expect(() => battleOn(asStage(1e9, { as: { boss: 'boss', steadfast_safeguard: { params: [0.5] }, score_targets: [{ value: 4000 }, { value: 5200 }, { value: 6600 }] } }), basic, 1)).toThrow(/as-test.*steadfast_safeguard has no/)
  })

  it('Steadfast Safeguard [0.5, 1, 1.5] = DMG x0.5 unbroken (outside the kernel, not RES), DMG taken +100% once broken, +150% delay on the break; Energy filled', () => {
    // Ledger row 45: the configs name the params Common_Defence / WeaknessDMGUpRatio / BreakDelay; the in-game text says +100%.
    // The 50% feeds MCommon_SuperArmor_IF's StackProperty AllDamageReduce (framework validation/conductor-dmg-gap.md): a separate
    // multiplier applied after the kernel, so the kernel never sees it (no RES_PEN an attacker's RES PEN could offset).
    const { battle, kernel } = battleOn(asStage(1e9), basic, 3)
    const delays: number[] = []
    const dealt: { damage: number, broken: boolean }[] = []
    battle.timeline.bus.on('gaugeChanged', (g) => { if (g.cause === 'delay' && battle.enemies.known(g.unit)) delays.push(g.after - g.before) })
    // The Basics only (the fake kernel's Break DMG is 0).
    battle.timeline.bus.on('damageDealt', (d) => { if (d.damage > 0) dealt.push({ damage: d.damage, broken: battle.enemies.isBroken(d.enemy) }) })
    battle.run()
    expect(delays).toContainEqual(15000)
    expect(kernel.requests.some((r) => (r.injectedBuffs ?? []).some((b) => b.stat === 'VULNERABILITY' && b.value === 1.5))).toBe(false)
    const first = kernel.requests[0]!
    expect(first.injectedBuffs?.some((b) => b.label?.startsWith('Steadfast Safeguard') === true && b.stat !== 'VULNERABILITY')).toBe(false)
    expect(first.injectedBuffs?.some((b) => b.stat === 'RES_PEN')).toBe(false)
    // The fake kernel answers 1,000 per Basic whatever the buffs: x0.5 on the first (unbroken) hit; the third lands on the broken
    // Boss (2 x 30 Toughness on 60), whose +100% is a kernel VULNERABILITY the fake kernel ignores: 1,000.
    expect(dealt.map((d) => d.damage)).toEqual([500, 500, 1000])
    expect(dealt.map((d) => d.broken)).toEqual([false, false, true]) // at each hit (the 2nd breaks it after its damage)
    expect(first.injectedBuffs).toContainEqual(expect.objectContaining({ stat: 'VULNERABILITY', value: 0.25, damageType: 'SKILL' }))
    expect(first.injectedBuffs).toContainEqual(expect.objectContaining({ stat: 'VULNERABILITY', value: 0.15, damageType: 'ELATION' }))
    expect(kernel.requests.some((r) => (r.injectedBuffs ?? []).some((b) => b.stat === 'VULNERABILITY' && b.value === 1 && b.label === 'Steadfast Safeguard (broken)'))).toBe(true)
    expect(battle.party.get('a').energy).toBe(100)
  })

  it('Steadfast Safeguard is lost at the break for the rest of the phase (x1 after the break ends), back at the next phase (CD-R2)', () => {
    // Controller config: OnBeingBreak removes MCommon_SuperArmor_IF, OnEndBreak removes only the Break modifier, OnHPChange at full HP
    // re-adds it. A Boss at SPD 100 recovers from its break inside phase 1 (12,000 HP); the fake kernel ignores the broken +100%.
    const stage = parseStage({
      format: 'nousr-stage', version: 1, id: 'as-test-recover', mode: 'as', name: 'AS test node 1', level: 90,
      cycles: { first: 150, later: 100 },
      waves: [{ enemies: ['boss'] }],
      enemies: { boss: enemy({ rank: 'LittleBoss', hp: 12_000, toughness: 60, max_phase: 2, spd: 100 }) },
      period_buff: { id: 3110018, params: [0.25, 0.15] },
      as: { boss: 'boss', steadfast_safeguard: { params: [0.5, 1, 1.5] }, score_targets: [{ value: 4000 }, { value: 5200 }, { value: 6600 }] },
    })
    const { battle } = battleOn(stage, basic, 20)
    const hits: { damage: number, phase: number, broken: boolean, brokenBefore: boolean }[] = []
    const brokenIn = new Set<number>()
    battle.timeline.bus.on('damageDealt', (d) => {
      if (d.damage <= 0) return
      const phase = battle.enemies.phaseOf(d.enemy)
      hits.push({ damage: d.damage, phase, broken: battle.enemies.isBroken(d.enemy), brokenBefore: brokenIn.has(phase) })
    })
    battle.timeline.bus.on('weaknessBroken', ({ enemy }) => { brokenIn.add(battle.enemies.phaseOf(enemy)) })
    battle.run()
    // Unbroken before the phase's first break: x0.5; broken, or recovered in the same phase: 1,000.
    expect(hits.map((h) => h.damage)).toEqual(hits.map((h) => (h.broken || h.brokenBefore ? 1000 : 500)))
    const recovered = hits.filter((h) => h.phase === 1 && !h.broken && h.brokenBefore)
    expect(recovered.length).toBeGreaterThan(0)
    expect(recovered.every((h) => h.damage === 1000)).toBe(true)
    const phase2 = hits.filter((h) => h.phase === 2)
    expect(phase2[0]).toMatchObject({ damage: 500, broken: false, brokenBefore: false })
  })

  it('Steadfast Safeguard is on the Boss only: one blast deals x0.5 to the Boss and the full amount to an add', () => {
    const stage = parseStage({
      format: 'nousr-stage', version: 1, id: 'as-test-add', mode: 'as', name: 'AS test node 1', level: 90,
      cycles: { first: 150, later: 100 },
      waves: [{ enemies: ['add', 'boss', 'add'] }],
      enemies: { boss: enemy({ rank: 'LittleBoss', hp: 1e9, toughness: 600, max_phase: 2, spd: 10 }), add: enemy({ hp: 1e9, toughness: 600 }) },
      period_buff: { id: 3110018, params: [0.25, 0.15] },
      as: { boss: 'boss', steadfast_safeguard: { params: [0.5, 1, 1.5] }, score_targets: [{ value: 4000 }, { value: 5200 }, { value: 6600 }] },
    })
    const { battle } = battleOn(stage, skillAt('enemy2'), 1)
    const dealt = new Map<string, number>()
    battle.timeline.bus.on('damageDealt', (d) => { if (d.damage > 0) dealt.set(d.enemy, (dealt.get(d.enemy) ?? 0) + d.damage) })
    battle.run()
    expect(Object.fromEntries(dealt)).toEqual({ enemy1: 1000, enemy2: 500, enemy3: 1000 })
  })

  it('the Boss refills its HP for phase 2; defeated at AV t it scores 2,000 + 2,000 x (2,000 - t) / 2,000', () => {
    // The fake kernel's 1,000 per Basic, x0.5 (Steadfast) until the 2nd Basic breaks the Boss (2 x 30 Toughness on 60), then 1,000
    // (the broken +100% is a kernel VULNERABILITY the fake kernel ignores): 500 + 500 + 1,000 + 1,000 per phase (2,500 HP; phase 2
    // starts with a full Toughness bar), the 8th Basic at AV 800 defeats it.
    const { battle } = battleOn(asStage(2500), basic, 20)
    const result = battle.run()
    const boss = result.stage!.enemies[0]!
    expect(boss.phase).toBe(2)
    expect(boss.defeatedAt).toBe(800)
    const score = result.stage!.score!
    expect(score.points).toBe(2000 + 1200)
    expect(score.stars).toBe(2)
  })

  it('the timer ends the battle at 2,000 AV; a standing Boss scores its HP share over both phases', () => {
    const { battle } = battleOn(asStage(15_000), basic, 30)
    const result = battle.run()
    expect(Math.max(...result.actions.map((a) => a.at))).toBeLessThanOrEqual(AS_TIMER_AV)
    expect(result.actions).toHaveLength(20)
    // 20 Basics, 500 each until the Boss is broken (2nd Basic of each phase; Steadfast x0.5), then 1,000: phase 1 = 500 + 500 + 14 x
    // 1,000 = 15,000 (16 Basics); phase 2: 500 + 500 + 2 x 1,000 = 3,000. 18,000 of 30,000 (two phases of 15,000): 1,200 points.
    expect(result.stage!.enemies[0]!.phase).toBe(2)
    expect(result.stage!.score!.points).toBe(1200)
    expect(result.stage!.score!.parts[1]!.points).toBe(0)
  })
})

describe('the generated PF and AS stages', () => {
  it('PF node 1: the wave fields come from the spawn queues, scaled by the wave ability', () => {
    const stage = loadStage('pf-2028-4-node1')
    const setup = stageBattleSetup({ stage, targeting: 'highest-hp', bigHelp: false })
    expect(setup.waves.map((w) => w.length)).toEqual([5, 5, 5])
    const gepard = setup.waves[2]!.find((e) => e.name === 'gepard-100402014')!
    expect(gepard.profile.hp).toBeCloseTo(stage.enemies['gepard-100402014']!.profile.hp * 43, 3)
    expect(setup.cycleLimit).toBe(4)
    expect(setup.mode?.id).toBe('pf')
  })

  it('AS node 1: the Boss refills per phase', () => {
    const stage = loadStage('as-3023-4-node1')
    const setup = stageBattleSetup({ stage, targeting: 'highest-hp', bigHelp: false })
    expect(setup.waves[0]![0]!.phaseRefill).toBe(true)
    expect(setup.mode?.id).toBe('as')
  })
})
