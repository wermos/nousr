import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import { stageBattleSetup } from '../run/run'
import { loadStage, stageEnemyCount } from '../stage/stage'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import { AThanklessCoronation } from '../equipment/aThanklessCoronation'
import type { Kit } from './kit'
import { B3_MODIFIER, Saber, saberScalings, TALENT_MODIFIER, TECHNIQUE_MODIFIER } from './saber'

// Worked numbers below come from the in-game text (docs/kit-text/1014.txt) and the ability config read in the kit header:
// Max Energy 360; the "can be fully regenerated" test is CR > 0 and 360 <= energy + 8 x CR + 30 x (1 + ERR).

const profile = loadEnemyProfile('generic-moc')
const TABLE = loadLevelTable('1014', 0)
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** Every hit 1000 per 100%: a part's damage is 1000 x its multiple. */
function makeKernel(requests: DamageRequest[] = [], per100 = 1000): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const one = [{ damage: per100, scaling: 1 }]
      return fakeResult({ BASIC: one, SKILL: one, ULT: one, BREAK: one })
    },
  }
}

/** A teammate whose `ultimate` is always ready and deals nothing, and a Basic ATK. */
const makeAlly = (): Kit => ({
  characterId: 'ally',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.gainSkillPoints(1)),
      },
      ultimate: { kind: 'ultimate', canUse: () => true, use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => {}) },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

interface SaberOptions { eidolon?: number, energyRegen?: number, levels?: LevelView, baseSpd?: number, cone?: boolean }
const saber = (o: SaberOptions = {}): MemberSetup => ({
  key: 'saber',
  kit: Saber,
  eidolon: o.eidolon ?? 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: o.baseSpd ?? 100, ...(o.energyRegen !== undefined && { energyRegen: o.energyRegen }) },
  kernel: { unit: { characterId: '1014', lightConeId: '23045', eidolon: o.eidolon ?? 0, superimposition: 1 }, build: noBuild },
  ...(o.levels && { levels: o.levels }),
  ...(o.cone && { equipment: { lightCone: AThanklessCoronation, sets: [] } }),
})
const ally = (key = 'ally'): MemberSetup => ({
  key,
  kit: makeAlly(),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 90 },
  kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

const policy: Rule[] = [
  { unit: 'saber', use: 'skill', when: [] },
  { unit: 'saber', use: 'basic', when: [] },
  { unit: 'ally', use: 'basic', when: [] },
]

type Setup = Partial<BattleSetup> & SaberOptions & { techniques?: boolean, energy?: number, start_?: boolean }
function setup(o: Setup = {}) {
  const { eidolon, energyRegen, levels, baseSpd, cone, techniques, energy: startEnergy, start_, ...rest } = o
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [saber({ eidolon, energyRegen, levels, baseSpd, cone }), ally()],
    policy,
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: startEnergy ?? 0.5, skillPoints: 3, techniques: techniques ?? false },
    kernel: makeKernel(requests),
    ...rest,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const inst = battle.member('saber').instance
  if (start_ !== false) inst.onBattleStart?.({ techniques: techniques ?? false })
  const act = inst.actions
  const q = (name: string) => inst.quantities![name]!()
  const energy = () => battle.party.get('saber').energy
  const setEnergy = (v: number) => battle.party.setEnergy('saber', v)
  const own = () => inst.attackerState(battle.primary)
  const buff = (label: RegExp): InjectedBuff | undefined => own().injectedBuffs?.find((b) => label.test(b.label ?? ''))
  /** Gains CR through the Talent (an ally's Ultimate: +3 each). */
  const allyUlt = () => battle.member('ally').instance.actions.ultimate!.use()
  return { battle, dealt, requests, act, q, energy, setEnergy, own, buff, allyUlt }
}
const scalingsOf = (dealt: EngineEvents['damageDealt'][], ability: string) => dealt.filter((d) => d.ability === ability).map((d) => +d.scaling.toFixed(6))

describe('Saber: ability numbers', () => {
  it('multiples by eidolon, from the Lv6 / Lv7 and Lv10 / Lv12 lines', () => {
    expect(saberScalings(0)).toEqual({
      basic: 1.0, enhanced: 1.5, enhancedTwo: 1.5, enhancedOne: 2.2, skill: 1.5, skillAdjacent: 0.75, skillPerCr: 0.14, ult: 2.8, ultHit: 1.1,
      talentDmg: 0.6,
    })
    const e3 = saberScalings(3)
    expect([e3.basic, e3.enhanced, e3.enhancedOne, e3.ult, e3.ultHit, e3.skill]).toEqual([1.1, 1.65, 2.42, 3.08, 1.21, 1.5])
    const e5 = saberScalings(5)
    expect([e5.skill, e5.skillAdjacent, e5.skillPerCr, e5.talentDmg]).toEqual([1.65, 0.825, 0.154, 0.66])
  })

  it('the numbers agree with the level table (data/levels/1014.json) at the maximum level', () => {
    const t = TABLE!
    expect(t).toBeDefined()
    const row = (key: 'basic' | 'skill' | 'ult' | 'talent', id: string, level: number) => t.abilities[key]!.skills[id]!.levels[level - 1]!
    expect(row('basic', '101401', 6)[0]).toBeCloseTo(1.0, 9)
    expect(row('basic', '101408', 6)).toEqual([1.5, 2, 1.5, 2.2])
    expect(row('basic', '101408', 7)).toEqual([1.65, 2, 1.65, 2.42])
    expect(row('skill', '101402', 10)).toEqual([1.5, 0.75, 3, 0.14])
    expect(row('skill', '101402', 12)).toEqual([1.65, 0.825, 3, 0.154])
    expect(row('ult', '101403', 10)).toEqual([2.8, 1.1, 10])
    expect(row('ult', '101403', 12)).toEqual([3.08, 1.21, 10])
    expect(row('talent', '101404', 10)[2]).toBeCloseTo(0.6, 9)
    expect(row('talent', '101404', 12)[2]).toBeCloseTo(0.66, 9)
  })
})

describe('Saber: battle start', () => {
  it('B2 raises 50% energy (180) to 60% (216); +1 CR on entry; Mana Burst held; no Technique', () => {
    const t = setup()
    expect(t.energy()).toBeCloseTo(216, 9)
    expect(t.q('core_resonance')).toBe(1)
    expect(t.q('mana_burst')).toBe(true)
    expect(t.battle.timeline.modifiers.has('saber', TECHNIQUE_MODIFIER)).toBe(false)
  })

  it('energy at 60% or more is left alone; B2 locked leaves 50%', () => {
    expect(setup({ energy: 0.7 }).energy()).toBeCloseTo(252, 9)
    const levels = maxLevels(TABLE!, 0)
    levels.majorTraces = [true, false, true]
    expect(setup({ levels: new LevelView(TABLE!, levels, 0) }).energy()).toBeCloseTo(180, 9)
  })

  it('Technique: ATK +35% for 2 turns (injected) and +2 CR (3 in all)', () => {
    const t = setup({ techniques: true })
    expect(t.q('core_resonance')).toBe(3)
    expect(t.buff(/Technique/)).toMatchObject({ stat: 'ATK_PERCENT', value: 0.35, target: 'self' })
    expect(t.battle.timeline.modifiers.get('saber', TECHNIQUE_MODIFIER)?.turnsLeft).toBe(2)
  })
})

describe('Saber: Basic ATK and Skill', () => {
  it('Basic ATK: 100% to one enemy, toughness 30, +20 energy after the hit, +1 Skill Point', () => {
    const t = setup()
    t.act.basic!.use()
    expect(scalingsOf(t.dealt, 'BASIC')).toEqual([1])
    expect(t.battle.enemies.toughness(t.battle.primary)).toBe(profile.toughness - 30)
    expect(t.energy()).toBeCloseTo(236, 9)
    expect(t.battle.skillPoints).toBe(4)
  })

  it('an uncharged Skill (216 + 8 x 1 + 30 = 254 < 360): +3 CR before the hits, 150% / 75% blast, toughness 60 / 30, then +30 energy', () => {
    const t = setup()
    const crAtHit: number[] = []
    t.battle.timeline.bus.on('damageDealt', () => crAtHit.push(t.q('core_resonance') as number))
    t.act.skill!.use()
    expect(scalingsOf(t.dealt, 'SKILL').sort()).toEqual([0.75, 0.75, 1.5])
    expect(crAtHit).toEqual([4, 4, 4])
    expect(t.q('core_resonance')).toBe(4)
    expect(t.energy()).toBeCloseTo(246, 9)
    expect(t.battle.skillPoints).toBe(2)
    const [a, p, b] = t.battle.enemies.ids
    expect(p).toBe(t.battle.primary)
    expect(t.battle.enemies.toughness(p!)).toBe(profile.toughness - 60)
    expect(t.battle.enemies.toughness(a!)).toBe(profile.toughness - 30)
    expect(t.battle.enemies.toughness(b!)).toBe(profile.toughness - 30)
  })

  it('a charged Skill: each CR adds 14% to both parts; CR consumed after the hits for 8 fixed energy each; the rest is stored', () => {
    const t = setup()
    t.allyUlt() // +3 CR: 4
    t.setEnergy(300)
    // 300 + 8 x 4 + 30 = 362 >= 360: charged. Main 150% + 4 x 14% = 206%, adjacent 75% + 56% = 131%.
    expect(t.q('skill_charged')).toBe(true)
    t.act.skill!.use()
    expect(scalingsOf(t.dealt, 'SKILL').sort()).toEqual([1.31, 1.31, 2.06])
    expect(t.q('core_resonance')).toBe(0)
    // 300 + 32 (fixed) = 332, + 30 = 362: 360 and 2 stored (B2).
    expect(t.energy()).toBeCloseTo(360, 9)
    expect(t.q('overflow_energy')).toBeCloseTo(2, 9)
  })

  it('the charged test is at the energy before the Skill, with the Skill\'s 30 at her Energy Regeneration Rate; equality counts', () => {
    // CR 1 on entry. 360 - 8 - 30 = 322 exactly: charged; 321.9: not.
    const at = (e: number, regen?: number) => {
      const t = setup({ ...(regen !== undefined && { energyRegen: regen }) })
      t.setEnergy(e)
      return t.q('skill_charged')
    }
    expect(at(322)).toBe(true)
    expect(at(321.9)).toBe(false)
    // ERR 20%: 30 x 1.2 = 36, so 316 is enough.
    expect(at(316, 0.2)).toBe(true)
    expect(at(316)).toBe(false)
    // The Skill's own 30 energy is ERR-scaled, the CR's 8 are not: 316 + 8 = 324 (fixed), + 36 = 360.
    const t = setup({ energyRegen: 0.2 })
    t.setEnergy(316)
    t.act.skill!.use()
    expect(t.energy()).toBeCloseTo(360, 9)
    expect(t.q('overflow_energy')).toBeCloseTo(0, 9)
  })

  it('B3: the Skill gives CRIT DMG +50% for 2 turns (cdBuff); every CR gained adds 4% CRIT DMG, at most 8 layers', () => {
    const t = setup()
    expect(t.own().characterConditionals).toMatchObject({ cdBuff: false, coreResonanceCdBuff: false, crBuff: true })
    expect(t.buff(/Crown/)).toMatchObject({ stat: 'CRIT_DMG', value: 0.04 })
    t.act.skill!.use() // +3 CR: 4 layers
    expect(t.own().characterConditionals).toMatchObject({ cdBuff: true })
    expect(t.buff(/Crown/)!.value).toBeCloseTo(0.16, 12)
    t.allyUlt()
    t.allyUlt() // +6: 10 gained, 8 layers
    expect(t.buff(/Crown/)!.value).toBeCloseTo(0.32, 12)
    expect(t.battle.timeline.modifiers.get('saber', B3_MODIFIER)?.turnsLeft).toBe(2)
  })

  it('the Skill needs a Skill Point', () => {
    const t = setup({ start: { energy: 0.5, skillPoints: 0, techniques: false } })
    expect(t.act.skill!.canUse()).toBe(false)
  })
})

describe('Saber: Talent', () => {
  it("an ally's Ultimate: +3 CR and DMG +60% (talentDmgBuff) for 2 of her turns", () => {
    const t = setup()
    expect(t.own().characterConditionals).toMatchObject({ talentDmgBuff: false })
    t.allyUlt()
    expect(t.q('core_resonance')).toBe(4)
    expect(t.own().characterConditionals).toMatchObject({ talentDmgBuff: true })
    expect(t.battle.timeline.modifiers.get('saber', TALENT_MODIFIER)?.turnsLeft).toBe(2)
  })

  it('below the maximum Talent level the DMG difference is injected while the buff is on (Talent 8: 52.5% vs 60%)', () => {
    const levels = maxLevels(TABLE!, 0)
    levels.abilities.talent = 8
    const t = setup({ levels: new LevelView(TABLE!, levels, 0) })
    expect(t.buff(/Talent/)).toBeUndefined()
    t.allyUlt()
    expect(t.buff(/Talent/)!.stat).toBe('DMG_PERCENT')
    expect(t.buff(/Talent/)!.value).toBeCloseTo(0.525 - 0.6, 12)
  })
})

describe('Saber: Ultimate and the Enhanced Basic ATK', () => {
  it('needs 360 energy', () => {
    const t = setup()
    t.setEnergy(359.9)
    expect(t.act.ultimate!.canUse()).toBe(false)
    t.setEnergy(360)
    expect(t.act.ultimate!.canUse()).toBe(true)
  })

  it('her own Ultimate: Talent before the hits; 280% AoE (toughness 120) and 10 random hits of 110% (toughness 6 each); +5 energy', () => {
    const t = setup()
    t.setEnergy(360)
    const talentAtHit: boolean[] = []
    t.battle.timeline.bus.on('damageDealt', () => talentAtHit.push(t.battle.timeline.modifiers.has('saber', TALENT_MODIFIER)))
    t.act.ultimate!.use()
    expect(talentAtHit.every((x) => x)).toBe(true)
    const ult = t.dealt.filter((d) => d.ability === 'ULT')
    // Per enemy: one AoE part (2.8) and the bounce share (10 x 1.1 / 3).
    for (const enemy of t.battle.enemies.ids) {
      const total = ult.filter((d) => d.enemy === enemy).reduce((s, d) => s + d.scaling, 0)
      expect(total).toBeCloseTo(2.8 + 11 / 3, 9)
      expect(t.battle.enemies.toughness(enemy)).toBeCloseTo(profile.toughness - 120 - 60 / 3, 9)
    }
    expect(t.q('core_resonance')).toBe(4)
    expect(t.energy()).toBeCloseTo(5, 9)
    expect(t.q('enhanced_basic')).toBe(true)
  })

  it('after the Ultimate the Skill is disabled and Basic ATK is the Enhanced one: Mana Burst, +2 CR, 150% AoE (toughness 60), +30 energy, +1 SP', () => {
    const t = setup()
    t.setEnergy(360)
    t.act.ultimate!.use()
    expect(t.act.skill!.canUse()).toBe(false)
    expect(() => t.act.skill!.use()).toThrow(/disabled/)
    t.act.basic!.use()
    expect(scalingsOf(t.dealt, 'BASIC')).toEqual([1.5, 1.5, 1.5])
    for (const enemy of t.battle.enemies.ids) expect(t.battle.enemies.toughness(enemy)).toBeCloseTo(profile.toughness - 120 - 20 - 60, 9)
    expect(t.q('core_resonance')).toBe(6)
    expect(t.q('enhanced_basic')).toBe(false)
    expect(t.act.skill!.canUse()).toBe(true)
    expect(t.energy()).toBeCloseTo(35, 9)
    expect(t.q('mana_burst')).toBe(true)
  })

  it('the Enhanced Basic ATK adds 150% to all with 2 enemies and 220% with 1, without toughness', () => {
    for (const [count, extra] of [[1, 2.2], [2, 1.5], [3, undefined], [5, undefined]] as const) {
      const t = setup({ enemyCount: count })
      t.setEnergy(360)
      t.act.ultimate!.use()
      t.dealt.length = 0
      t.act.basic!.use()
      // One damage event per enemy, its parts summed.
      expect(scalingsOf(t.dealt, 'BASIC')).toEqual(Array(count).fill(+(1.5 + (extra ?? 0)).toFixed(6)))
      for (const enemy of t.battle.enemies.ids) {
        expect(t.battle.enemies.toughness(enemy)).toBeCloseTo(profile.toughness - 120 - 60 / count - 60, 9)
      }
    }
  })

  it('Basic ATK 5 (below the maximum 6): 90% Basic ATK, 135% / 198% Enhanced (the table\'s Lv5 over Lv6)', () => {
    const levels = maxLevels(TABLE!, 0)
    levels.abilities.basic = 5
    const t = setup({ levels: new LevelView(TABLE!, levels, 0), enemyCount: 1 })
    t.act.basic!.use()
    t.setEnergy(360)
    t.act.ultimate!.use()
    t.act.basic!.use()
    expect(scalingsOf(t.dealt, 'BASIC')).toEqual([0.9, 1.35 + 1.98])
  })
})

describe('Saber with A Thankless Coronation', () => {
  it("the cone's 36 land on the empty bar (cost paid first, IN-GAME CHECK SB-2): 36 + 5 = 41 after the Ultimate, ERR 20% scales only the 5", () => {
    const t = setup({ cone: true, energyRegen: 0.2 })
    t.setEnergy(360)
    t.act.ultimate!.use()
    expect(t.energy()).toBeCloseTo(36 + 6, 9)
    expect(t.q('overflow_energy')).toBe(0)
  })

  it('with 100 stored the order shows: 36 + 5 + 100 = 141 (the other order would store the 36 against the cap of 120: 5 + 120 = 125)', () => {
    const t = setup({ cone: true })
    t.setEnergy(360)
    t.battle.party.gainEnergy('saber', 100, { fixed: true })
    expect(t.q('overflow_energy')).toBe(100)
    t.act.ultimate!.use()
    expect(t.energy()).toBeCloseTo(141, 9)
  })
})

describe('Saber: B2 overflow energy', () => {
  it('stores what does not fit (after ERR), at most 120, and returns it as fixed energy after the Ultimate', () => {
    const t = setup({ energyRegen: 0.5 })
    t.setEnergy(350)
    t.battle.party.gainEnergy('saber', 20) // 30 after ERR: 10 fit, 20 stored
    expect(t.q('overflow_energy')).toBeCloseTo(20, 9)
    t.battle.party.gainEnergy('saber', 200, { fixed: true })
    expect(t.q('overflow_energy')).toBe(120)
    t.act.ultimate!.use()
    // 5 x 1.5 = 7.5, then the 120 back (fixed).
    expect(t.energy()).toBeCloseTo(127.5, 9)
    expect(t.q('overflow_energy')).toBe(0)
  })

  it('B2 locked: nothing is stored', () => {
    const levels = maxLevels(TABLE!, 0)
    levels.majorTraces = [true, false, true]
    const t = setup({ levels: new LevelView(TABLE!, levels, 0) })
    t.setEnergy(360)
    t.battle.party.gainEnergy('saber', 50)
    expect(t.q('overflow_energy')).toBe(0)
  })

  it('E6 stores up to 200', () => {
    const t = setup({ eidolon: 6 })
    t.setEnergy(360)
    t.battle.party.gainEnergy('saber', 500, { fixed: true })
    expect(t.q('overflow_energy')).toBe(200)
  })
})

describe('Saber: Mana Burst (B1)', () => {
  it('fires when a CR gain makes the test hold: +1 Skill Point, she acts at once (100% advance), once', () => {
    const t = setup()
    t.setEnergy(300) // 300 + 8 + 30 = 338 < 360
    expect(t.q('mana_burst')).toBe(true)
    expect(t.battle.timeline.av('saber')).toBeGreaterThan(0)
    t.allyUlt() // CR 4: 300 + 32 + 30 = 362
    expect(t.q('mana_burst')).toBe(false)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.timeline.av('saber')).toBe(0)
    t.allyUlt()
    expect(t.battle.skillPoints).toBe(4)
  })

  it('fires on an energy gain too, and inside her uncharged Skill (its +3 CR)', () => {
    const t = setup()
    t.setEnergy(300)
    t.battle.party.gainEnergy('saber', 22) // 322 + 8 + 30 = 360
    expect(t.q('mana_burst')).toBe(false)
    const u = setup()
    u.setEnergy(300) // CR 1: 338, not charged; +3 CR: 300 + 32 + 30 = 362
    const sp: number[] = []
    u.battle.timeline.bus.on('damageDealt', () => sp.push(u.battle.skillPoints))
    u.act.skill!.use()
    // 3 - 1 = 2, then +1 from Mana Burst before the hits.
    expect(sp).toEqual([3, 3, 3])
    expect(u.q('mana_burst')).toBe(false)
  })

  it('no Mana Burst with B1 locked, and no CRIT Rate switch', () => {
    const levels = maxLevels(TABLE!, 0)
    levels.majorTraces = [false, true, true]
    const t = setup({ levels: new LevelView(TABLE!, levels, 0) })
    expect(t.q('mana_burst')).toBe(false)
    expect(t.own().characterConditionals).toMatchObject({ crBuff: false })
    t.setEnergy(360)
    t.allyUlt()
    expect(t.battle.skillPoints).toBe(3)
  })

  it('in a run: after the Mana Burst turn her next turn comes before anyone else\'s', () => {
    const t = setup({ start_: false, cycles: 1, energy: 0.85, baseSpd: 200 })
    // SPD 200: she acts at 50 AV, before the enemies (63.1). 0.85 x 360 = 306 at the start (>= 60%). CR 1: 306 + 8 + 30 = 344. Her first
    // Skill: not charged, +3 CR: 306 + 32 + 30 = 368: Mana Burst inside it. Her next turn follows at once (same AV), before anyone else.
    let skillPoints = 0
    t.battle.timeline.bus.on('turnStart', (turn) => { if (turn.unit === 'saber' && turn.index === 2) skillPoints = t.battle.skillPoints })
    const turns: { unit: string, at: number }[] = []
    t.battle.timeline.bus.on('turnStart', (turn) => turns.push({ unit: turn.unit, at: turn.at }))
    t.battle.run()
    const mine = turns.filter((x) => x.unit === 'saber')
    expect(mine[1]!.at).toBeCloseTo(mine[0]!.at, 9)
    expect(turns[1]!.unit).toBe('saber')
    expect(mine[0]!.at).toBeCloseTo(50, 9)
    expect(skillPoints).toBe(3) // 3 - 1 + 1
  })
})

describe('Saber: eidolons', () => {
  it('E1: +1 CR after Basic ATK, Skill and Enhanced Basic ATK; Ultimate DMG switch', () => {
    const t = setup({ eidolon: 1 })
    expect(t.own().characterConditionals).toMatchObject({ e1DmgBuff: true })
    t.act.basic!.use()
    expect(t.q('core_resonance')).toBe(2)
    t.act.skill!.use() // not charged: +3, +1
    expect(t.q('core_resonance')).toBe(6)
  })

  it('E2: DEF ignore 1% per CR gained up to 15 (Fribbels gives 15: the rest is taken away); charged Skill +7% per CR', () => {
    const t = setup({ eidolon: 2 })
    expect(t.buff(/E2/)!.value).toBeCloseTo(-0.14, 12)
    for (let i = 0; i < 5; i++) t.allyUlt()
    expect(t.buff(/E2/)).toBeUndefined()
    t.setEnergy(300)
    t.dealt.length = 0
    t.act.skill!.use() // CR 16: 150% + 16 x 21%
    expect(Math.max(...scalingsOf(t.dealt, 'SKILL'))).toBeCloseTo(1.5 + 16 * 0.21, 6)
  })

  it('E4: Wind RES PEN 8% now and +4% after each Ultimate up to 3 (Fribbels gives all 3: the rest is taken away)', () => {
    const t = setup({ eidolon: 4 })
    expect(t.buff(/E4/)!.value).toBeCloseTo(-0.12, 12)
    for (let i = 0; i < 3; i++) {
      t.setEnergy(360)
      t.act.ultimate!.use()
      t.act.basic!.use()
    }
    expect(t.buff(/E4/)).toBeUndefined()
  })

  it('E6: +300 fixed energy after the 1st and the 4th Ultimate, not the 2nd and 3rd', () => {
    const t = setup({ eidolon: 6 })
    const after: number[] = []
    for (let i = 0; i < 4; i++) {
      t.setEnergy(360)
      t.act.ultimate!.use()
      after.push(t.energy())
      t.act.basic!.use()
    }
    expect(after.map((x) => +x.toFixed(6))).toEqual([305, 5, 5, 305])
  })
})

describe('Saber: a real stage (MoC 1036 node 1: two enemies, then Hoolay with a phase change)', () => {
  it('runs through both waves; battle-start effects once; the Enhanced Basic ATK counts the enemies standing; energy and store stay in bounds', () => {
    const stage = loadStage('moc-1036-12-node1')
    const rules: Rule[] = [
      { unit: 'saber', use: 'ultimate', when: [] },
      { unit: 'saber', use: 'skill', when: [] },
      { unit: 'saber', use: 'basic', when: [] },
      { unit: 'ally', use: 'basic', when: [] },
    ]
    const battle = new Battle({
      members: [saber({ baseSpd: 160, energyRegen: 0.194 }), ally()],
      policy: rules,
      profile,
      enemyCount: stageEnemyCount(stage),
      weaknesses: 'all',
      cycles: 30,
      start: { energy: 0.5, skillPoints: 3, techniques: true },
      kernel: makeKernel([], 300_000),
      stage: stageBattleSetup({ stage, targeting: 'highest-hp', bigHelp: false }),
    })
    const inst = battle.member('saber').instance
    const q = (name: string) => inst.quantities![name]!() as number
    const log: string[] = []
    let maxStore = 0
    let maxEnergy = 0
    const enhancedParts: number[] = []
    battle.timeline.bus.on('waveStarted', ({ wave }) => log.push(`wave ${wave}`))
    battle.timeline.bus.on('enemyPhaseChanged', () => log.push('phase'))
    battle.timeline.bus.on('energyGained', ({ unit }) => {
      if (unit !== 'saber') return
      maxStore = Math.max(maxStore, q('overflow_energy'))
      maxEnergy = Math.max(maxEnergy, battle.party.get('saber').energy)
    })
    battle.timeline.bus.on('actionStarted', ({ actor, action }) => {
      if (actor === 'saber' && action === 'enhanced_basic') log.push(`enhanced vs ${battle.enemies.ids.length}`)
    })
    battle.timeline.bus.on('attackResolved', ({ attacker, ability, parts }) => {
      if (attacker === 'saber' && ability === 'BASIC' && parts[0]!.shape === 'aoe') enhancedParts.push(parts.length)
    })
    const r = battle.run()
    expect(r.stage?.cleared).toBe(true)
    expect(log).toContain('wave 2')
    expect(log).toContain('phase')
    // Each Enhanced Basic ATK: one part with 3+ enemies standing, two with 1 or 2.
    const counts = log.filter((x) => x.startsWith('enhanced')).map((x) => Number(x.split(' ')[2]))
    expect(counts.length).toBeGreaterThan(0)
    expect(enhancedParts).toEqual(counts.map((n) => (n <= 2 ? 2 : 1)))
    // With this play: 2 in wave 1, 2 in wave 2 (Hoolay and a summon), 3 after the phase change.
    expect(new Set(enhancedParts)).toEqual(new Set([1, 2]))
    expect(maxEnergy).toBeLessThanOrEqual(360 + 1e-9)
    expect(maxStore).toBeLessThanOrEqual(120 + 1e-9)
    const ults = r.actions.filter((a) => a.actor === 'saber' && a.action === 'ultimate').length
    expect(ults).toBeGreaterThan(0)
    expect(counts.length).toBe(ults - (q('enhanced_basic') ? 1 : 0))
  })
})

describe('in-game hits (HitPart.hitSplit, from the ability data; the Monte Carlo crit draw only)', () => {
  it('Skill 0.1 / 0.1 / 0.1 / 0.7 (target and adjacent); Enhanced Basic ATK 0.5 / 0.5; Basic ATK one hit', () => {
    const t = setup()
    const splits: unknown[] = []
    t.battle.timeline.bus.on('attackResolved', (a) => { if (a.attacker === 'saber') splits.push(a.parts.map((p) => p.hitSplit)) })
    t.act.basic!.use()
    t.act.skill!.use()
    t.setEnergy(360)
    t.act.ultimate!.use()
    t.act.basic!.use()
    expect(splits[0]).toEqual([undefined])
    expect(splits[1]).toEqual([[0.1, 0.1, 0.1, 0.7]])
    expect((splits.at(-1) as unknown[])[0]).toEqual([0.5, 0.5])
  })
})
