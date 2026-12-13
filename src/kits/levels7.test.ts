import { describe, expect, it } from 'vitest'
import { Battle, FROZEN } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import { type AbilityKey, LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import { Archer, GUARDIAN_MODIFIER } from './archer'
import { Herta } from './herta'
import type { Kit } from './kit'
import { BIDE_MODIFIER, Phainon, TALENT_CD_MODIFIER } from './phainon'
import { Robin, SKILL_MODIFIER } from './robin'

/**
 * Levels and major traces of the kits made level-aware on 2026-12-11 (kit-levels-7), on the fake kernel: the numbers each kit
 * injects below the maximum level (worked from data/levels, not from the kit) and what a locked major trace switches off. The real
 * kernel's agreement with Fribbels' own level values is in src/kernel/fribbels/levels.kits7.integration.test.ts.
 */

const profile = { ...loadEnemyProfile('generic-moc'), toughness: 1e12 }
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const ATK = 3000

function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, UNIQUE: [{ damage: 500, scaling: 1 }], BREAK: [{ damage: 0 }] }, { ...ZERO_STATS, ATK, HP: 10_000 })
    },
  }
}

/** A teammate with a Basic ATK (+1 Skill Point) and `heal`, which heals the member `phainon` from this teammate. */
const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => {
          battle.gainSkillPoints(1)
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
        }),
      },
      heal: {
        kind: 'skill',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'heal', 'skill', () => { battle.party.heal('phainon', 100, self.key) }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

interface Levels { abilities?: Partial<Record<AbilityKey, number>>, major?: boolean[] }

function member(key: string, kit: Kit, id: string, eidolon: number, levels?: Levels, baseSpd = 100): MemberSetup {
  let view: LevelView | undefined
  if (levels !== undefined) {
    const table = loadLevelTable(id, 0)!
    const l = maxLevels(table, eidolon)
    Object.assign(l.abilities, levels.abilities ?? {})
    if (levels.major) l.majorTraces = levels.major
    view = new LevelView(table, l, eidolon)
  }
  return {
    key,
    kit,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 10_000, def: 1000, baseSpd },
    kernel: { unit: { characterId: id, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
    ...(view !== undefined && { levels: view }),
  }
}

function setup(main: MemberSetup, policy: Rule[] = [], skillPoints = 5) {
  const requests: DamageRequest[] = []
  // The game's target selection is read by character id (data/skill-targets.json, PH-SD): the stand-in takes Dan Heng PT's (1414:
  // Skill FriendSelect, so its heal of Phainon targets him), as the Phainon tests' helper does.
  const members = [main, member('ally', Ally, '1414', 0, undefined, 50)]
  const battle = new Battle({
    members,
    policy,
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints, techniques: false },
    kernel: makeKernel(requests),
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const start = () => { for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false }) }
  const inst = battle.member(main.key).instance
  const q = (name: string) => inst.quantities![name]!()
  const use = (who: string, action: string, target?: string) => battle.member(who).instance.actions[action]!.use(target)
  return { battle, requests, dealt, start, inst, q, use }
}

const injected = (buffs: InjectedBuff[] | undefined) => (buffs ?? []).map((b) => ({ stat: b.stat, value: b.value, abilityKind: b.abilityKind }))

describe('Archer (1015) levels', () => {
  const archer = (levels?: Levels) => member('archer', Archer, '1015', 0, levels)
  const policy: Rule[] = [{ unit: 'archer', use: 'skill', when: [] }, { unit: 'archer', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }]

  it('Skill 9 of 10: each Circuit Connection stack injects 95% - 100% = -5% Skill DMG (101502 parameter 1); none at the maximum', () => {
    const low = setup(archer({ abilities: { skill: 9 } }), policy, 5)
    low.battle.run()
    const skills = low.requests.filter((r) => r.attacker.characterId === '1015')
    const stacked = skills.filter((r) => (r.attacker.characterConditionals?.skillEnhances as number) > 0)
    expect(stacked.length).toBeGreaterThan(0)
    for (const r of skills) {
      const stacks = r.attacker.characterConditionals!.skillEnhances as number
      const want = stacks > 0 ? [{ stat: 'DMG_PERCENT', value: stacks * -0.05, abilityKind: 'SKILL' }] : []
      expect(injected(r.injectedBuffs).map((b) => ({ ...b, value: Number(b.value.toFixed(12)) }))).toEqual(want.map((b) => ({ ...b, value: Number(b.value.toFixed(12)) })))
    }
    const full = setup(archer(), policy, 5)
    full.battle.run()
    for (const r of full.requests.filter((x) => x.attacker.characterId === '1015')) expect(r.injectedBuffs ?? []).toEqual([])
  })

  it('Skill 9 of 10: the Skill multiple is 337.5% (101502 parameter 0 at Lv9) instead of 360%', () => {
    const t = setup(archer({ abilities: { skill: 9 } }))
    t.use('archer', 'skill')
    const skill = t.dealt.filter((d) => d.ability === 'SKILL')
    expect(skill.reduce((n, d) => n + d.damage, 0)).toBeCloseTo(1000 * 3.375, 6)
  })

  it('B1 Projection Magecraft locked: the Skill Point cap stays 5 (7 with it)', () => {
    expect(setup(archer()).battle.skillPointCap).toBe(7)
    expect(setup(archer({ major: [false, true, true] })).battle.skillPointCap).toBe(5)
  })

  it('B2 Hero of Justice locked: no Charge at the start (1 with it)', () => {
    const on = setup(archer())
    on.start()
    expect(on.q('charge')).toBe(1)
    const off = setup(archer({ major: [true, false, true] }))
    off.start()
    expect(off.q('charge')).toBe(0)
  })

  it('B3 Guardian locked: 4 or more Skill Points after a gain gives no CRIT DMG buff', () => {
    for (const [major, want] of [[[true, true, true], true], [[true, true, false], false]] as const) {
      const t = setup(archer({ major: [...major] }), [], 3)
      t.use('ally', 'basic') // 3 -> 4 Skill Points
      expect(t.battle.timeline.modifiers.has('archer', GUARDIAN_MODIFIER)).toBe(want)
    }
  })
})

describe('Herta (1013) levels', () => {
  const herta = (levels?: Levels) => member('herta', Herta, '1013', 0, levels)

  it('B1 Efficiency locked: -25% DMG on her Skill at >= 50% HP (Fribbels adds 20% + 25% on `enemyHpGte50`); nothing when unlocked', () => {
    const off = setup(herta({ major: [false, true, true] }))
    const state = off.inst.attackerState(off.battle.primary)
    expect(state.characterConditionals!.enemyHpGte50).toBe(true)
    expect(injected(state.injectedBuffs)).toEqual([{ stat: 'DMG_PERCENT', value: -0.25, abilityKind: 'SKILL' }])
    const on = setup(herta())
    expect(on.inst.attackerState(on.battle.primary).injectedBuffs).toEqual([])
  })

  it('B3 Icing locked: `targetFrozen` stays off on a Frozen enemy', () => {
    for (const [major, want] of [[[true, true, true], true], [[true, true, false], false]] as const) {
      const t = setup(herta({ major: [...major] }))
      t.battle.applyDebuff({ id: FROZEN, target: t.battle.primary, source: 'ally', duration: { turns: 1, tick: 'turnEnd' } })
      expect(t.inst.attackerState(t.battle.primary).characterConditionals!.targetFrozen).toBe(want)
    }
  })

  it('Skill 8 of 10: each hit of the Skill is 87.5% (101302 parameter 0) of ATK split 30 / 70 instead of 100%', () => {
    const t = setup(herta({ abilities: { skill: 8 } }))
    t.use('herta', 'skill')
    const skill = t.dealt.filter((d) => d.ability === 'SKILL').reduce((n, d) => n + d.damage, 0)
    expect(skill).toBeCloseTo(1000 * 0.875, 6)
  })
})

describe('Robin (1309) levels', () => {
  const robin = (levels?: Levels) => member('robin', Robin, '1309', 0, levels)

  it('Skill, Ultimate and Talent at 8 of 10: the injected differences on a teammate (130902 / 130903 / 130904)', () => {
    const t = setup(robin({ abilities: { skill: 8, ult: 8, talent: 8 } }))
    const told = () => injected(t.inst.teammateState(t.battle.member('ally'), t.battle.primary).injectedBuffs)
    // Talent: 16.25% - 20% = -3.75% CRIT DMG, always (she is alive).
    expect(told()).toEqual([{ stat: 'CRIT_DMG', value: expect.closeTo(-0.0375, 12), abilityKind: undefined }])
    t.use('robin', 'skill')
    // Skill: 43.75% - 50% = -6.25% DMG.
    expect(told()[0]).toEqual({ stat: 'DMG_PERCENT', value: expect.closeTo(-0.0625, 12), abilityKind: undefined })
    t.battle.party.setEnergy('robin', 160)
    t.use('robin', 'ultimate')
    // Concerto: (20.9% - 22.8%) x 3000 + (162.5 - 200) = -57 - 37.5 = -94.5 ATK, as ATK and as unconvertible ATK.
    const atk = told().filter((b) => b.stat === 'ATK' || b.stat === 'UNCONVERTIBLE_ATK')
    expect(atk).toEqual([
      { stat: 'ATK', value: expect.closeTo(-94.5, 9), abilityKind: undefined },
      { stat: 'UNCONVERTIBLE_ATK', value: expect.closeTo(-94.5, 9), abilityKind: undefined },
    ])
    // Her own price while her ATK is read leaves the Concerto difference out (as it leaves Concerto out).
    expect(injected(t.inst.attackerState(t.battle.primary).injectedBuffs).filter((b) => b.stat === 'ATK')).toHaveLength(1)
  })

  it('Ultimate 8 of 10: the Concerto Additional DMG is 108% (130903 parameter 3) instead of 120%', () => {
    const t = setup(robin({ abilities: { ult: 8 } }))
    t.battle.party.setEnergy('robin', 160)
    t.use('robin', 'ultimate')
    t.use('ally', 'basic')
    const unique = t.dealt.filter((d) => d.ability === 'UNIQUE').reduce((n, d) => n + d.damage, 0)
    expect(unique).toBeCloseTo(500 * 1.08, 6)
  })

  it('at the maximum nothing is injected', () => {
    const t = setup(robin())
    t.use('robin', 'skill')
    expect(t.inst.teammateState(t.battle.member('ally'), t.battle.primary).injectedBuffs).toEqual([])
  })

  it('B1 Coloratura Cadenza locked: no 25% advance at the start', () => {
    const on = setup(robin())
    const off = setup(robin({ major: [false, true, true] }))
    on.start()
    off.start()
    expect(off.battle.timeline.av('robin')).toBeCloseTo(100, 9) // 10000 / 100 SPD
    expect(on.battle.timeline.av('robin')).toBeCloseTo(75, 9)
  })

  it('B2 Impromptu Flourish locked: `traceFuaCdBoost` stays off in Concerto', () => {
    for (const [major, want] of [[[true, true, true], true], [[true, false, true], false]] as const) {
      const t = setup(robin({ major: [...major] }))
      t.battle.party.setEnergy('robin', 160)
      t.use('robin', 'ultimate')
      expect(t.inst.teammateState(t.battle.member('ally'), t.battle.primary).characterConditionals!.traceFuaCdBoost).toBe(want)
    }
  })

  it('B3 Sequential Passage locked: the Skill gives 30 energy, not 35', () => {
    for (const [major, want] of [[[true, true, true], 35], [[true, true, false], 30]] as const) {
      const t = setup(robin({ major: [...major] }))
      t.use('robin', 'skill')
      expect(t.battle.party.get('robin').energy).toBeCloseTo(want, 9)
      expect(t.battle.timeline.modifiers.has('robin', SKILL_MODIFIER)).toBe(true)
    }
  })
})

describe('Phainon (1408) levels', () => {
  const phainon = (levels?: Levels) => member('phainon', Phainon, '1408', 0, levels, 106)

  it('Talent 8 of 10: Pyric Corpus\' CRIT DMG injects 26.25% - 30% = -3.75% (140804 parameter 0) while it is up', () => {
    const t = setup(phainon({ abilities: { talent: 8 } }))
    expect(injected(t.inst.attackerState(t.battle.primary).injectedBuffs)).toEqual([])
    t.battle.timeline.modifiers.apply({ id: TALENT_CD_MODIFIER, target: 'phainon', source: 'phainon', duration: { turns: 3, tick: 'turnEnd' } })
    expect(injected(t.inst.attackerState(t.battle.primary).injectedBuffs)).toEqual([{ stat: 'CRIT_DMG', value: expect.closeTo(-0.0375, 12), abilityKind: undefined }])
  })

  it('Basic ATK 4 of 6: 80% (140801 parameter 0) instead of 100%', () => {
    const t = setup(phainon({ abilities: { basic: 4 } }))
    t.use('phainon', 'basic')
    expect(t.dealt.filter((d) => d.ability === 'BASIC').reduce((n, d) => n + d.damage, 0)).toBeCloseTo(800, 6)
  })

  it('B1 March to Oblivion locked: no Coreflame at the start (1 with it)', () => {
    const on = setup(phainon())
    const off = setup(phainon({ major: [false, true, true] }))
    on.start()
    off.start()
    expect(on.q('coreflame')).toBe(1)
    expect(off.q('coreflame')).toBe(0)
  })

  it('B2 Bide in Flames locked: a teammate\'s heal gives no DMG +45%', () => {
    for (const [major, want] of [[[true, true, true], true], [[true, false, true], false]] as const) {
      const t = setup(phainon({ major: [...major] }))
      t.use('ally', 'heal')
      expect(t.battle.timeline.modifiers.has('phainon', BIDE_MODIFIER)).toBe(want)
    }
  })

  it('B3 Shine with Valor locked: no ATK stack at the start (`atkBuffStacks` 0, 1 with it)', () => {
    for (const [major, want] of [[[true, true, true], 1], [[true, true, false], 0]] as const) {
      const t = setup(phainon({ major: [...major] }))
      t.start()
      expect(t.inst.attackerState(t.battle.primary).characterConditionals!.atkBuffStacks).toBe(want)
    }
  })
})
