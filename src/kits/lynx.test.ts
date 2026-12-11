import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import { E2_BLOCK, E4_MODIFIER, HOT_MODIFIER, Lynx, lynxScalings, SR_MODIFIER } from './lynx'

/**
 * Lynx (1110) on a fake kernel. Worked numbers from the in-game text (docs/kit-text/1110.txt) and the level table (data/levels/1110.json),
 * with her kernel Max HP H = 6000 (before her own Survival Response) and no Outgoing Healing Boost unless a test sets one:
 * - Skill heal 12% x 6000 + 320 = 1040 (E0); Ultimate heal 13.5% x 6000 + 360 = 1170 (E0).
 * - Continuous healing 3.6% x 6000 + 96 = 312; with Survival Response 4.5% x 6000 + 120 = 390 more: 702.
 * - Survival Response at E0: 7.5% x 6000 + 200 = 650 Max HP; at E6 (E3's Lv12 too): (8% + 6%) x 6000 + 222.5 = 1062.5.
 */

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const H = 6000
const LYNX_MAX_HP = 6000
const ALLY_MAX_HP = 5000
const ALLY_ATK = 1000

/** Fribbels' Lynx.ts numbers by eidolon (`skill(e, ...)`, `ult(e, ...)`, `talent(e, ...)`), written out for the fake kernel. */
const fribbels = (e: number) => ({
  srPct: e >= 3 ? 0.08 : 0.075,
  srFlat: e >= 3 ? 222.5 : 200,
  skillHeal: e >= 3 ? [0.128, 356] : [0.12, 320],
  ultHeal: e >= 5 ? [0.144, 400.5] : [0.135, 360],
  talentHeal: e >= 5 ? [0.0384, 106.8] : [0.036, 96],
})

const sumOf = (buffs: readonly InjectedBuff[] | undefined, stat: string) => (buffs ?? []).filter((b) => b.stat === stat).reduce((s, b) => s + b.value, 0)

/**
 * Lynx: HP H, plus Fribbels' own Survival Response on herself when `skillBuff` is on (pct x H + flat, + 6% x H at E6), plus injected HP;
 * heal hits (ratio x HP + flat) x (1 + OHB). Allies: Basic ATK = their ATK (1000, + 3% x teammateHPValue at E4 with skillBuff, + injected
 * ATK) per 100%; their HP 5000 + the Survival Response Fribbels gives a teammate.
 */
function makeKernel(requests: DamageRequest[] = [], ohb = 0): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      if (request.attacker.characterId === '1110') {
        const e = request.attacker.eidolon
        const f = fribbels(e)
        const own = request.attacker.characterConditionals?.skillBuff === true
        const hp = H + (own ? (f.srPct + (e >= 6 ? 0.06 : 0)) * H + f.srFlat : 0) + sumOf(request.injectedBuffs, 'HP')
        const heal = ([r, flat]: number[]) => (r! * hp + flat!) * (1 + ohb)
        const basic = e >= 3 ? 0.55 : 0.5
        return fakeResult(
          {
            BASIC: [{ damage: 1000 * basic, scaling: basic }],
            SKILL_HEAL: [{ damage: heal(f.skillHeal), output: 'HEAL' }],
            ULT_HEAL: [{ damage: heal(f.ultHeal), output: 'HEAL' }],
            TALENT_HEAL: [{ damage: heal(f.talentHeal), output: 'HEAL' }],
          },
          { ATK: 0, DEF: 0, HP: hp, SPD: 0, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: ohb },
        )
      }
      const lynx = request.teammates.find((t) => t.characterId === '1110')
      const c = lynx?.characterConditionals ?? {}
      const e = lynx?.eidolon ?? 0
      const value = Number(c.teammateHPValue ?? 0)
      const on = c.skillBuff === true
      const f = fribbels(e)
      const atk = ALLY_ATK + (on && e >= 4 ? 0.03 * value : 0) + sumOf(request.injectedBuffs, 'ATK')
      const hp = ALLY_MAX_HP + (on ? f.srPct * value + f.srFlat + (e >= 6 ? 0.06 * value : 0) : 0) + sumOf(request.injectedBuffs, 'HP')
      return fakeResult({ BASIC: [{ damage: atk, scaling: 1 }] }, { ATK: atk, DEF: 0, HP: hp, SPD: 0, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0 })
    },
  }
}

/** A teammate of a given Path with a Basic ATK of 100% and nothing else. */
const ally = (path: Kit['path']): Kit => ({
  characterId: 'ally',
  path,
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }),
          ),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const TABLE = loadLevelTable('1110', 0)!

/** Her levels: everything at the maximum for the eidolon, with `change` applied (abilities, major traces). */
function levelsAt(eidolon: number, change: { abilities?: Partial<MemberLevels['abilities']>, major?: boolean[] } = {}): LevelView {
  const base = maxLevels(TABLE, eidolon)
  const levels: MemberLevels = {
    ...base,
    abilities: { ...base.abilities, ...change.abilities },
    majorTraces: change.major ?? base.majorTraces,
    source: 'scenario',
  }
  return new LevelView(TABLE, levels, eidolon)
}

const lynxMember = (eidolon: number, baseSpd: number, levels?: LevelView, energyRegen = 0): MemberSetup => ({
  key: 'lynx',
  kit: Lynx,
  eidolon,
  affinitiveEidolon: false,
  ...(levels !== undefined && { levels }),
  stats: { maxHp: LYNX_MAX_HP, def: 1000, baseSpd, energyRegen },
  kernel: { unit: { characterId: '1110', lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild },
})

const allyMember = (key: string, path: Kit['path'], baseSpd = 100): MemberSetup => ({
  key,
  kit: ally(path),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: ALLY_MAX_HP, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

const basicPolicy: Rule[] = [
  { unit: 'lynx', use: 'basic', when: [] },
  { unit: 'dps', use: 'basic', when: [] },
  { unit: 'hunt', use: 'basic', when: [] },
]

function setup(o: Partial<BattleSetup> & { eidolon?: number, ohb?: number, levels?: LevelView, lynxSpd?: number, energyRegen?: number } = {}) {
  const { eidolon, ohb, levels, lynxSpd, energyRegen, ...rest } = o
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [allyMember('dps', 'Destruction'), lynxMember(eidolon ?? 0, lynxSpd ?? 100, levels, energyRegen ?? 0), allyMember('hunt', 'Hunt')],
    policy: basicPolicy,
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: makeKernel(requests, ohb ?? 0),
    ...rest,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const healed: EngineEvents['healed'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  battle.timeline.bus.on('healed', (e) => healed.push(e))
  const act = battle.member('lynx').instance.actions
  const read = (name: string) => battle.member('lynx').instance.quantities![name]!()
  /** The amount each heal asked for (restored + overheal): heals are capped by missing HP. */
  const asked = (unit?: string) => healed.filter((h) => h.source === 'lynx' && (unit === undefined || h.unit === unit)).map((h) => h.amount + h.overheal)
  return { battle, dealt, healed, requests, act, read, asked }
}

describe('Lynx: ability numbers from the kit text', () => {
  it('Lv10 / Lv6 at E0, Skill and Basic ATK raised at E3, Ultimate and Talent at E5', () => {
    expect(lynxScalings(0)).toEqual({
      basic: 0.5, srPct: 0.075, srFlat: 200, skillHealPct: 0.12, skillHealFlat: 320, ultHealPct: 0.135, ultHealFlat: 360,
      hotPct: 0.036, hotFlat: 96, hotSrPct: 0.045, hotSrFlat: 120,
    })
    const e3 = lynxScalings(3)
    expect([e3.basic, e3.srPct, e3.srFlat, e3.skillHealPct, e3.skillHealFlat, e3.ultHealPct, e3.hotPct]).toEqual([0.55, 0.08, 222.5, 0.128, 356, 0.135, 0.036])
    const e5 = lynxScalings(5)
    expect([e5.ultHealPct, e5.ultHealFlat, e5.hotPct, e5.hotFlat, e5.hotSrPct, e5.hotSrFlat]).toEqual([0.144, 400.5, 0.0384, 106.8, 0.048, 133.5])
  })

  it('the maximum-level values are the level table\'s rows (Skill Lv10 / Lv12, Ultimate and Talent Lv10 / Lv12, Basic Lv6 / Lv7)', () => {
    const row = (key: 'basic' | 'skill' | 'ult' | 'talent', id: string, level: number) => TABLE.abilities[key]!.skills[id]!.levels[level - 1]!
    expect(row('basic', '111001', 6)[0]).toBeCloseTo(0.5, 6)
    expect(row('basic', '111001', 7)[0]).toBeCloseTo(0.55, 6)
    expect(row('skill', '111002', 10)).toEqual([0.075, 200, 2, 0.12, 320, 5])
    expect(row('skill', '111002', 12).slice(0, 5)).toEqual([0.08, 222.5, 2, 0.128, 356])
    expect(row('ult', '111003', 12)).toEqual([1, 0.144, 400.5])
    expect(row('talent', '111004', 10)[1]).toBeCloseTo(0.036, 7)
    expect(row('talent', '111004', 12)[2]).toBeCloseTo(106.8, 6)
  })

  it('declares the ability version and the levels it follows', () => {
    expect(Lynx.abilityVersions).toEqual([0])
    expect(Lynx.levelsModelled).toEqual({ abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] })
  })
})

describe('Basic ATK', () => {
  it('+20 energy, +1 Skill Point, 50% of her Max HP at hit 0, 30 toughness on the target', () => {
    const { battle, dealt, act } = setup()
    battle.spendSkillPoints(2)
    act.basic!.use()
    expect(battle.skillPoints).toBe(4)
    expect(battle.party.get('lynx').energy).toBe(20)
    expect(dealt).toHaveLength(1)
    expect(dealt[0]!.scaling).toBeCloseTo(0.5, 12)
    expect(battle.enemies.toughness(battle.primary)).toBe(profile.toughness - 30)
  })

  it('E3: 55%; a Basic ATK at Lv4 (a level-48 Lynx at E6) is 40%', () => {
    const e3 = setup({ eidolon: 3 })
    e3.act.basic!.use()
    expect(e3.dealt[0]!.scaling).toBeCloseTo(0.55, 12)
    const low = setup({ eidolon: 6, levels: levelsAt(6, { abilities: { basic: 4 } }) })
    low.act.basic!.use()
    expect(low.dealt[0]!.scaling).toBeCloseTo(0.4, 6)
  })
})

describe('Skill: Survival Response, the heal and the continuous healing', () => {
  it('-1 Skill Point, +30 energy, heals the target 12% x 6000 + 320 = 1040 after raising its Max HP by 7.5% x 6000 + 200 = 650', () => {
    const { battle, act, asked } = setup()
    battle.party.takeDamage('dps', 4000, 'enemy1')
    act.skill!.use('dps')
    expect(battle.skillPoints).toBe(4)
    expect(battle.party.get('lynx').energy).toBe(30)
    expect(battle.party.get('dps').maxHp).toBeCloseTo(ALLY_MAX_HP + 650, 9)
    expect(asked('dps')).toEqual([1040])
    // 1000 HP left + 1040: the raised Max HP leaves room (current HP is not raised by the Max HP).
    expect(battle.party.get('dps').hp).toBeCloseTo(2040, 9)
    expect(battle.timeline.modifiers.has('dps', SR_MODIFIER)).toBe(true)
    expect(battle.timeline.modifiers.get('dps', HOT_MODIFIER)!.turnsLeft).toBe(3)
  })

  it('needs an ally character as target', () => {
    const { act } = setup()
    expect(() => act.skill!.use()).toThrow(/needs a target/)
    expect(() => act.skill!.use('enemy1')).toThrow(/not an ally character/)
  })

  it('Destruction and Preservation targets: +500% aggro (5 x 6 = 30 of 30 + 4 + 3 points), other Paths none; removed with it', () => {
    const { battle, act } = setup()
    // Base aggro: Destruction 5, Abundance 4, Hunt 3 (AvatarPromotionConfig BaseAggro / 25).
    expect(battle.party.aggro('dps')).toBe(5)
    act.skill!.use('dps')
    expect(battle.party.aggro('dps')).toBe(30)
    expect(battle.party.targetShares().get('dps')).toBeCloseTo(30 / 37, 12)
    act.skill!.use('hunt')
    expect(battle.party.aggro('hunt')).toBe(3)
    battle.timeline.modifiers.remove('dps', SR_MODIFIER)
    expect(battle.party.aggro('dps')).toBe(5)
    expect(battle.party.get('dps').maxHp).toBeCloseTo(ALLY_MAX_HP, 9)
  })

  it('a Preservation target: 6 x (1 + 5) = 36 aggro points', () => {
    const { battle, act } = setup({ members: [allyMember('tank', 'Preservation'), lynxMember(0, 100), allyMember('hunt', 'Hunt')], policy: [] })
    expect(battle.party.aggro('tank')).toBe(6)
    act.skill!.use('tank')
    expect(battle.party.aggro('tank')).toBe(36)
  })

  it('a recast replaces the Max HP, it does not add a second 650', () => {
    const { battle, act } = setup()
    act.skill!.use('dps')
    act.skill!.use('dps')
    expect(battle.party.get('dps').maxHp).toBeCloseTo(ALLY_MAX_HP + 650, 9)
  })

  it('E6: (8% + 6%) x 6000 + 222.5 = 1062.5 Max HP', () => {
    const { battle, act } = setup({ eidolon: 6 })
    act.skill!.use('hunt')
    expect(battle.party.get('hunt').maxHp).toBeCloseTo(ALLY_MAX_HP + 1062.5, 9)
  })

  it('on herself: S is her Max HP minus its HPConvert part, so a recast reads 6000 + 200 (HPDelta), not 6650: 7.5% x 6200 + 200 = 665 (LX-5)', () => {
    const { battle, act } = setup()
    act.skill!.use('lynx')
    expect(battle.party.get('lynx').maxHp).toBeCloseTo(LYNX_MAX_HP + 650, 9)
    // Her kernel HP now has Fribbels' own Survival Response on her: 6000 + 650.
    expect(battle.combatStats('lynx').HP).toBeCloseTo(6650, 9)
    act.skill!.use('lynx')
    expect(battle.party.get('lynx').maxHp).toBeCloseTo(LYNX_MAX_HP + 665, 9)
  })
})

describe('the heals with her own Survival Response, E1 and the Ultimate', () => {
  it('her Skill on herself heals 12% x 6650 + 320 = 1118 (her Max HP with Survival Response, `HealByHealerMaxHP` after it)', () => {
    const { act, asked } = setup()
    act.skill!.use('lynx')
    expect(asked('lynx')[0]).toBeCloseTo(1118, 9)
  })

  it('Ultimate: costs 100, +5 energy, heals every ally 13.5% x 6000 + 360 = 1170 and gives each the continuous healing', () => {
    const { battle, act, asked } = setup()
    expect(act.ultimate!.canUse()).toBe(false)
    battle.party.setEnergy('lynx', 100)
    act.ultimate!.use()
    expect(battle.party.get('lynx').energy).toBe(5)
    expect(asked().sort()).toEqual([1170, 1170, 1170])
    for (const id of ['dps', 'lynx', 'hunt']) expect(battle.timeline.modifiers.get(id, HOT_MODIFIER)!.turnsLeft).toBe(3)
    expect(battle.timeline.modifiers.has('dps', SR_MODIFIER)).toBe(false)
  })

  it('the Ultimate reaches memosprites (AllTeamMember, LX-3) and skips a downed ally', () => {
    const { battle, act, asked } = setup()
    battle.addMemosprite({ id: 'hunt.pet', owner: 'hunt', name: 'pet', maxHp: 3000, hp: 1000, baseAggro: 0, takeTurn: () => {} })
    battle.party.takeDamage('dps', 1_000_000, 'enemy1')
    expect(battle.party.get('dps').downed).toBe(true)
    battle.party.setEnergy('lynx', 100)
    act.ultimate!.use()
    expect(asked('hunt.pet')).toEqual([1170])
    expect(battle.timeline.modifiers.get('hunt.pet', HOT_MODIFIER)!.turnsLeft).toBe(3)
    expect(asked('dps')).toEqual([])
    expect(battle.timeline.modifiers.has('dps', HOT_MODIFIER)).toBe(false)
  })

  it('E1: x (1 + OHB + 20%) / (1 + OHB) on an ally at 50% HP or less, checked before the heal; none above', () => {
    const ohb = 0.1
    const { battle, act, asked } = setup({ eidolon: 1, ohb })
    battle.party.takeDamage('dps', 2500, 'enemy1') // 2500 / 5000 = 50%: in
    battle.party.takeDamage('hunt', 2400, 'enemy1') // 2600 / 5000 = 52%: out
    battle.party.setEnergy('lynx', 100)
    act.ultimate!.use()
    // 1170 x 1.1 = 1287; at 50% x 1.3 / 1.1: 1170 x 1.3 = 1521.
    expect(asked('dps')[0]).toBeCloseTo(1521, 9)
    expect(asked('hunt')[0]).toBeCloseTo(1287, 9)
    const e0 = setup({ eidolon: 0, ohb })
    e0.battle.party.takeDamage('dps', 2500, 'enemy1')
    e0.battle.party.setEnergy('lynx', 100)
    e0.act.ultimate!.use()
    expect(e0.asked('dps')[0]).toBeCloseTo(1287, 9)
  })
})

describe('continuous healing (Talent)', () => {
  // Lynx at SPD 160 acts at 62.5 AV; dps (SPD 100) at 100, 200, 300. One Skill in cycle 1 (150 AV), then Basic ATKs.
  const once: Rule[] = [
    { unit: 'lynx', use: 'skill', target: 'dps', when: [{ what: 'battle.cycle', max: 1 }, { what: 'lynx.sr_holders', max: 0 }] },
    ...basicPolicy,
  ]

  it('heals at the holder\'s next 3 turn starts (2 + Survival in the Extreme), 312 + 390 while it holds Survival Response, then 312', () => {
    const { battle } = setup({ policy: once, lynxSpd: 160, cycles: 4 })
    const ticks: Array<[number, number]> = []
    battle.timeline.bus.on('healed', (h) => {
      if (h.source === 'lynx' && h.unit === 'dps' && battle.timeline.activeTurn?.unit === 'dps') ticks.push([Math.round(battle.timeline.now), h.amount + h.overheal])
    })
    battle.run()
    // Survival Response covers dps's turns at 100 and 200 (it ends at the end of the 200 turn); the third tick has no SR part.
    expect(ticks).toEqual([[100, 702], [200, 702], [300, 312]])
  })

  it('without Survival in the Extreme (B3 locked) it heals 2 times', () => {
    const { battle } = setup({ policy: once, lynxSpd: 160, cycles: 4, levels: levelsAt(0, { major: [true, true, false] }) })
    const ticks: number[] = []
    battle.timeline.bus.on('healed', (h) => {
      if (h.source === 'lynx' && h.unit === 'dps' && battle.timeline.activeTurn?.unit === 'dps') ticks.push(h.amount + h.overheal)
    })
    battle.run()
    expect(ticks).toEqual([702, 702])
  })

  it('Technique: every ally gets it at the start of the battle for 3 turns (2 + B3), and none with the technique off', () => {
    const given = (techniques: boolean) => {
      const { battle } = setup({ start: { energy: 0, skillPoints: 5, techniques }, cycles: 1 })
      const hots: Array<[string, number | undefined, number]> = []
      battle.timeline.bus.on('modifierApplied', ({ modifier }) => {
        if (modifier.id === HOT_MODIFIER) hots.push([modifier.target, modifier.duration?.turns, modifier.appliedAt])
      })
      battle.run()
      return hots
    }
    expect(given(true)).toEqual([['dps', 3, 0], ['lynx', 3, 0], ['hunt', 3, 0]])
    expect(given(false)).toEqual([])
  })

  it('is a snapshot of her stats when given: a later Max HP change does not move the ticks', () => {
    const { battle, act } = setup()
    act.skill!.use('dps') // her HP 6000 then: 702 per tick with SR
    act.skill!.use('lynx') // her own SR: her kernel HP 6650 now
    const ticks: number[] = []
    battle.timeline.bus.on('healed', (h) => { if (h.source === 'lynx' && h.unit === 'dps') ticks.push(h.amount + h.overheal) })
    battle.timeline.bus.emit('turnStart', { unit: 'dps', serial: 9999, index: 1, at: 0, cycle: 1 })
    expect(ticks).toEqual([702])
  })

  it('Talent at Lv6 (a level-48 Lynx at E6: Lv4 + 2): 3.12% x 6000 + 74.4 = 261.6, and 3.9% x 6000 + 93 = 327 more with SR', () => {
    const { battle, act } = setup({ eidolon: 6, levels: levelsAt(6, { abilities: { talent: 6 } }) })
    act.skill!.use('dps')
    const ticks: number[] = []
    battle.timeline.bus.on('healed', (h) => { if (h.source === 'lynx' && h.unit === 'dps') ticks.push(h.amount + h.overheal) })
    battle.timeline.bus.emit('turnStart', { unit: 'dps', serial: 9999, index: 1, at: 0, cycle: 1 })
    // Kernel HP 6000 (dps holds SR, not her); the table's Lv6 row: [2, 0.0312, 74.4, 0.039, 93].
    expect(ticks[0]).toBeCloseTo(261.6 + 327, 6)
  })
})

describe('levels: a level-48 Lynx (Skill and Ultimate Lv6 with E6, B2 and B3 locked)', () => {
  const low = () => levelsAt(6, { abilities: { basic: 4, skill: 6, ult: 6, talent: 6 }, major: [true, false, false] })

  it('Survival Response at Skill Lv6: (6.25% + 6%) x 6000 + 155 = 890 Max HP; heal 10.4% x 6000 + 248 = 872', () => {
    const { battle, act, asked } = setup({ eidolon: 6, levels: low() })
    act.skill!.use('dps')
    expect(battle.party.get('dps').maxHp).toBeCloseTo(ALLY_MAX_HP + 890, 6)
    expect(asked('dps')[0]).toBeCloseTo(872, 6)
    expect(battle.timeline.modifiers.get('dps', HOT_MODIFIER)!.turnsLeft).toBe(2)
  })

  it('Ultimate Lv6: 11.7% x 6000 + 279 = 981 to every ally', () => {
    const { battle, act, asked } = setup({ eidolon: 6, levels: low() })
    battle.party.setEnergy('lynx', 100)
    act.ultimate!.use()
    for (const amount of asked()) expect(amount).toBeCloseTo(981, 6)
  })

  it('a teammate is priced with Fribbels\' Lv12 Survival Response plus the injected level difference: (6.25% - 8%) x 6000 + (155 - 222.5) = -172.5 HP', () => {
    const { battle, act, requests } = setup({ eidolon: 6, levels: low() })
    act.skill!.use('dps')
    requests.length = 0
    battle.member('dps').instance.actions.basic!.use()
    const req = requests.find((r) => r.attacker.characterId === 'ally')!
    expect(sumOf(req.injectedBuffs, 'HP')).toBeCloseTo(-172.5, 9)
    // Fribbels' HP for it: (8% + 6%) x 6000 + 222.5 = 1062.5; with the difference 890, the party's number.
    expect(battle.combatStats('dps').HP - ALLY_MAX_HP).toBeCloseTo(890, 9)
  })
})

describe('the kernel: Fribbels\' switches and the injected buffs', () => {
  it('a holder gets skillBuff and teammateHPValue S; a teammate without it gets neither', () => {
    const { battle, act, requests } = setup()
    act.skill!.use('dps')
    requests.length = 0
    battle.member('dps').instance.actions.basic!.use()
    battle.member('hunt').instance.actions.basic!.use()
    const lynxIn = (r: DamageRequest) => r.teammates.find((t) => t.characterId === '1110')!.characterConditionals
    const dps = requests.find((r) => r.attacker.characterId === 'ally' && lynxIn(r)?.skillBuff === true)
    expect(lynxIn(dps!)).toEqual({ skillBuff: true, teammateHPValue: 6000 })
    // The converted part (7.5% x 6000 = 450) is HPConvert in the data: unconvertible for the holder's conversions.
    expect(sumOf(dps!.injectedBuffs, 'UNCONVERTIBLE_HP')).toBeCloseTo(450, 9)
    expect(requests.some((r) => r.attacker.characterId === 'ally' && lynxIn(r)?.skillBuff === false && lynxIn(r)?.teammateHPValue === 0)).toBe(true)
  })

  it('E4: ATK + 3% x 6000 = 180 for 1 turn of the holder; once it ends with Survival Response still on, -180 is injected', () => {
    const { battle, act } = setup({ eidolon: 4 })
    act.skill!.use('dps')
    expect(battle.combatStats('dps').ATK).toBeCloseTo(ALLY_ATK + 180, 9)
    battle.timeline.modifiers.remove('dps', E4_MODIFIER)
    expect(battle.timeline.modifiers.has('dps', SR_MODIFIER)).toBe(true)
    expect(battle.combatStats('dps').ATK).toBeCloseTo(ALLY_ATK, 9)
    // E3 has no E4: no ATK at any time.
    const e3 = setup({ eidolon: 3 })
    e3.act.skill!.use('dps')
    expect(e3.battle.combatStats('dps').ATK).toBeCloseTo(ALLY_ATK, 9)
    expect(e3.battle.timeline.modifiers.has('dps', E4_MODIFIER)).toBe(false)
  })

  it('Survival Response and E4 last 2 and 1 of the holder\'s turns, counted at their ends (LX-4)', () => {
    const { battle, act } = setup({ eidolon: 4 })
    act.skill!.use('dps')
    expect(battle.timeline.modifiers.get('dps', SR_MODIFIER)!.duration).toMatchObject({ turns: 2, tick: 'turnEnd', clock: 'dps' })
    expect(battle.timeline.modifiers.get('dps', E4_MODIFIER)!.duration).toMatchObject({ turns: 1, tick: 'turnEnd', clock: 'dps' })
    expect(battle.timeline.modifiers.get('dps', HOT_MODIFIER)!.duration).toMatchObject({ turns: 3, tick: 'turnStart', clock: 'dps' })
  })

  it('stops when S exceeds Fribbels\' 10,000 slider (it would be clamped silently)', () => {
    const requests: DamageRequest[] = []
    const kernel = makeKernel(requests)
    const big: DamageKernel = {
      actionDamage(r) {
        const res = kernel.actionDamage(r)
        return r.attacker.characterId === '1110' ? { ...res, stats: { ...res.stats, HP: 10_001 } } : res
      },
    }
    const { act } = setup({ kernel: big })
    expect(() => act.skill!.use('dps')).toThrow(/teammateHPValue slider/)
  })
})

describe('Advance Surveying (B1): 2 energy per enemy attack on a holder', () => {
  it('2 x (1 + ERR) x the chance the attack targeted the holder; nothing for an ally without it, nor with B1 locked', () => {
    const { battle, act } = setup({ energyRegen: 0.2 })
    act.skill!.use('dps')
    battle.party.setEnergy('lynx', 0)
    battle.timeline.bus.emit('allyHit', { unit: 'dps', enemy: 'enemy1', attack: 'a', hits: 0.5, damage: 100, targeted: 0.5 })
    expect(battle.party.get('lynx').energy).toBeCloseTo(2 * 1.2 * 0.5, 12)
    battle.timeline.bus.emit('allyHit', { unit: 'hunt', enemy: 'enemy1', attack: 'a', hits: 1, damage: 100 })
    expect(battle.party.get('lynx').energy).toBeCloseTo(1.2, 12)
    // A bounce of 3 hits at share 1/2: once per attack, 1 - (1/2)^3 = 0.875 (the event's `targeted`), not 1.5.
    battle.timeline.bus.emit('allyHit', { unit: 'dps', enemy: 'enemy1', attack: 'a', hits: 1.5, damage: 100, targeted: 0.875 })
    expect(battle.party.get('lynx').energy).toBeCloseTo(1.2 + 2 * 1.2 * 0.875, 12)

    const locked = setup({ levels: levelsAt(0, { major: [false, true, true] }) })
    locked.act.skill!.use('dps')
    locked.battle.party.setEnergy('lynx', 0)
    locked.battle.timeline.bus.emit('allyHit', { unit: 'dps', enemy: 'enemy1', attack: 'a', hits: 1, damage: 100 })
    expect(locked.battle.party.get('lynx').energy).toBe(0)
  })
})

describe('policy quantities', () => {
  it('sr_holders, sr_turns.<ally>, hot_turns.<ally>, e4_turns.<ally>', () => {
    const { act, read } = setup({ eidolon: 4 })
    expect(read('sr_holders')).toBe(0)
    act.skill!.use('dps')
    expect(read('sr_holders')).toBe(1)
    expect(read('sr_turns.dps')).toBe(2)
    expect(read('sr_turns.hunt')).toBe(0)
    expect(read('hot_turns.dps')).toBe(3)
    expect(read('e4_turns.dps')).toBe(1)
  })
})

describe('whole battles (X8): 1, 3 and 5 enemies, enemy attacks, the policy of a sustain', () => {
  it('runs with Skill on the Destruction carry while its Survival Response is off, the Ultimate when ready; nobody downed, heals happen', () => {
    for (const enemyCount of [1, 3, 5]) {
      const policy: Rule[] = [
        { unit: 'lynx', use: 'ultimate', when: [] },
        { unit: 'lynx', use: 'skill', target: 'dps', when: [{ what: 'lynx.sr_turns.dps', max: 0 }] },
        ...basicPolicy,
      ]
      const { battle, asked } = setup({ enemyCount, policy, cycles: 5, start: { energy: 0.5, skillPoints: 3, techniques: true } })
      const used: string[] = []
      battle.timeline.bus.on('actionUsed', (a) => { if (a.actor === 'lynx') used.push(a.action) })
      battle.run()
      expect(used, `x${enemyCount}`).toContain('skill')
      expect(used, `x${enemyCount}`).toContain('ultimate')
      expect(asked().length).toBeGreaterThan(5)
    }
  })
})

// Ally Crowd Control in the Monte Carlo's Imprisonment draw (framework review LX #16 / #17; engine: allyImprisonment.test.ts).
describe('B2, E2 and the Ultimate\'s dispel (the Monte Carlo\'s ally Crowd Control)', () => {
  it('B2 Exploration Techniques: her Crowd Control RES 35% (AvatarSkillTreeConfig 1110102); none with B2 locked, none on others', () => {
    expect(setup().battle.crowdControlResOf('lynx')).toBeCloseTo(0.35, 12)
    expect(setup().battle.crowdControlResOf('dps')).toBe(0)
    expect(setup({ levels: levelsAt(0, { major: [true, false, true] }) }).battle.crowdControlResOf('lynx')).toBe(0)
  })

  it('E2: her Skill gives the holder a block of 1 debuff, set again (not added) by a recast, gone with Survival Response; none at E1', () => {
    const { battle, act } = setup({ eidolon: 2 })
    act.skill!.use('dps')
    expect(battle.debuffBlocksLeft('dps', E2_BLOCK)).toBe(1)
    act.skill!.use('dps')
    expect(battle.debuffBlocksLeft('dps', E2_BLOCK)).toBe(1)
    battle.timeline.modifiers.remove('dps', SR_MODIFIER)
    expect(battle.debuffBlocksLeft('dps', E2_BLOCK)).toBe(0)
    const e1 = setup({ eidolon: 1 })
    e1.act.skill!.use('dps')
    expect(e1.battle.debuffBlocksLeft('dps', E2_BLOCK)).toBe(0)
  })

  it('the Ultimate dispels every ally (memosprites too, not the downed) before any heal (`Skill03_Phase02` order)', () => {
    const { battle, act } = setup()
    battle.addMemosprite({ id: 'hunt.pet', owner: 'hunt', name: 'pet', maxHp: 3000, hp: 1000, baseAggro: 0, takeTurn: () => {} })
    battle.party.takeDamage('dps', 1_000_000, 'enemy1')
    const order: string[] = []
    const remove = battle.removeEnemyCrowdControl.bind(battle)
    battle.removeEnemyCrowdControl = (ally) => { order.push(`dispel ${ally}`); return remove(ally) }
    battle.timeline.bus.on('healed', (h) => order.push(`heal ${h.unit}`))
    battle.party.setEnergy('lynx', 100)
    act.ultimate!.use()
    expect(order.slice(0, 3).sort()).toEqual(['dispel hunt', 'dispel hunt.pet', 'dispel lynx'])
    expect(order.slice(3).every((x) => x.startsWith('heal'))).toBe(true)
    expect(order).not.toContain('dispel dps')
  })
})
