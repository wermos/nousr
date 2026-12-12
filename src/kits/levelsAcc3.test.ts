import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import { type AbilityKey, LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import { OVERTONE_MODIFIER, RuanMei, SPD_MODIFIER, ZONE_MODIFIER } from './ruanMei'
import { TrailblazerElation } from './trailblazerElation'
import { YaoGuang } from './yaoGuang'

/**
 * Levels and major traces of the kits made level-aware on 2026-12-12 (kit-levels-acc3: Trailblazer (Elation), Yao Guang, Ruan Mei), on
 * the fake kernel: the numbers each kit injects below the maximum (worked from data/levels, not from the kit), the multiples it sends,
 * and what a locked major trace switches off. The real kernel's agreement with Fribbels' own level values is in
 * src/kernel/fribbels/levels.acc3.integration.test.ts.
 */

const profile = { ...loadEnemyProfile('generic-moc'), toughness: 1e12 }
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
/** The fake kernel's Elation and Break Effect for every attacker: 1.2 (Yao Guang's Elation with the Zone: 1.0 before it) and 200%. */
const ELATION = 1.2
const BE = 2

function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: [...hit, ...hit], ULT: hit, FUA: hit, ELATION_SKILL: hit, BREAK: [{ damage: 100 }] }, { ...ZERO_STATS, elation: ELATION, BE })
    },
  }
}

/** A teammate with a Basic ATK. */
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

function setup(main: MemberSetup, policy: Rule[] = []) {
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [main, member('ally', Ally, 'ally', 0, undefined, 50)],
    policy: [...policy, { unit: main.key, use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 1, skillPoints: 5, techniques: false },
    kernel: makeKernel(requests),
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false })
  const use = (who: string, action: string, target?: string) => battle.member(who).instance.actions[action]!.use(target)
  const isLevel = (b: InjectedBuff) => b.label?.includes('(level)') === true
  /**
   * The level buffs of the last request of `who` that has any (her own Elation reads, which leave the Zone's difference out, have
   * none); [] when no request of `who` has one.
   */
  const levelBuffs = (who: string): { stat: string, value: number, target: string }[] => {
    const r = [...requests].reverse().find((x) => x.attacker.characterId === who && (x.injectedBuffs ?? []).some(isLevel))
    return (r?.injectedBuffs ?? []).filter(isLevel).map((b) => ({ stat: b.stat, value: b.value, target: b.target }))
  }
  const lastConditionals = (who: string) => [...requests].reverse().find((x) => x.attacker.characterId === who)!
  return { battle, requests, dealt, use, levelBuffs, lastConditionals }
}

const scalingOf = (dealt: EngineEvents['damageDealt'][], attacker: string, ability: string) =>
  dealt.filter((d) => d.attacker === attacker && d.ability === ability).reduce((t, d) => t + d.scaling, 0)

describe('Trailblazer (Elation) levels', () => {
  const emc = (levels?: Levels, id = '8010') => member('emc', TrailblazerElation, id, 0, levels)

  it('Ultimate 1 of 10: its CRIT DMG on the target is 30% - 50% = -20% (801003 parameter 0): on a teammate\'s price and on her own', () => {
    const t = setup(emc({ abilities: { ult: 1 } }))
    t.use('emc', 'ultimate', 'ally')
    t.use('ally', 'basic')
    expect(t.levelBuffs('ally')).toEqual([{ stat: 'CRIT_DMG', value: expect.closeTo(-0.2, 12), target: 'team' }])
    const self = setup(emc({ abilities: { ult: 1 } }))
    self.use('emc', 'ultimate', 'emc')
    self.use('emc', 'basic')
    expect(self.levelBuffs('8010')).toEqual([{ stat: 'CRIT_DMG', value: expect.closeTo(-0.2, 12), target: 'self' }])
    // At the maximum nothing is injected.
    const full = setup(emc())
    full.use('emc', 'ultimate', 'ally')
    full.use('ally', 'basic')
    expect(full.levelBuffs('ally')).toEqual([])
  })

  it.each([['8010'], ['8009']])('%s at level 1: Basic ATK 50%, Skill 30%, the Elation Skill 8 x 10% + 30% (her own ids\' rows)', (id) => {
    const t = setup(emc({ abilities: { basic: 1, skill: 1, talent: 1, elation: 1, ult: 1 } }, id))
    t.use('emc', 'basic')
    expect(scalingOf(t.dealt, 'emc', 'BASIC')).toBeCloseTo(0.5, 12)
    t.use('emc', 'skill')
    expect(scalingOf(t.dealt, 'emc', 'SKILL')).toBeCloseTo(0.3, 12)
    // A second Skill carries the Talent's Elation hit (she holds Certified Banger): 30% + 15%.
    t.dealt.length = 0
    t.use('emc', 'skill')
    expect(scalingOf(t.dealt, 'emc', 'SKILL')).toBeCloseTo(0.45, 12)
    t.use('emc', 'ultimate', 'emc')
    expect(scalingOf(t.dealt, 'emc', 'ELATION_SKILL')).toBeCloseTo(8 * 0.1 + 0.3, 12)
  })
})

describe('Yao Guang levels', () => {
  const yg = (levels?: Levels) => member('yg', YaoGuang, '1502', 0, levels)

  it('Skill 9 of 10: the Zone\'s share 18.75% - 20% (150202 parameter 1) times her Elation before it, as ELATION and its companion', () => {
    const t = setup(yg({ abilities: { skill: 9 } }))
    t.use('yg', 'skill')
    // The fake kernel reports 1.2 with the Zone, so her Elation before it is 1.0.
    expect(t.battle.member('yg').instance.quantities!.elation_base!()).toBeCloseTo(1, 12)
    t.use('ally', 'basic')
    expect(t.levelBuffs('ally')).toEqual([
      { stat: 'ELATION', value: expect.closeTo(-0.0125, 12), target: 'team' },
      { stat: 'UNCONVERTIBLE_ELATION', value: expect.closeTo(-0.0125, 12), target: 'team' },
    ])
    t.use('yg', 'basic')
    expect(t.levelBuffs('1502')).toEqual([
      { stat: 'ELATION', value: expect.closeTo(-0.0125, 12), target: 'self' },
      { stat: 'UNCONVERTIBLE_ELATION', value: expect.closeTo(-0.0125, 12), target: 'self' },
    ])
  })

  it('Ultimate 1 of 10: All-Type RES PEN 10% - 20% (150203 parameter 1) on every ally holding it', () => {
    const t = setup(yg({ abilities: { ult: 1 } }))
    t.use('yg', 'ultimate')
    t.use('ally', 'basic')
    expect(t.levelBuffs('ally')).toEqual([{ stat: 'RES_PEN', value: expect.closeTo(-0.1, 12), target: 'team' }])
    t.use('yg', 'basic')
    expect(t.levelBuffs('1502')).toEqual([{ stat: 'RES_PEN', value: expect.closeTo(-0.1, 12), target: 'self' }])
  })

  it('Basic ATK 1 of 6: 45% and 15% adjacent (150201); Elation Skill 1 of 10: 50% and 5 x 10% (150220 parameters 1, 5)', () => {
    const t = setup(yg({ abilities: { basic: 1, elation: 1 } }))
    t.use('yg', 'basic')
    // One enemy: the target's share only (the first attack call; a Great Boon may follow it).
    expect(t.dealt.find((d) => d.attacker === 'yg' && d.ability === 'BASIC')!.scaling).toBeCloseTo(0.45, 12)
    t.dealt.length = 0
    expect(t.battle.elation.useElationSkillNow('yg', { fixedPunchline: 20, source: 'yg' })).toBe(true)
    expect(scalingOf(t.dealt, 'yg', 'ELATION_SKILL')).toBeCloseTo(0.5 + 5 * 0.1, 12)
  })

  it('at the maximum nothing is injected', () => {
    const t = setup(yg())
    t.use('yg', 'skill')
    t.use('yg', 'ultimate')
    t.use('ally', 'basic')
    expect(t.levelBuffs('ally')).toEqual([])
  })
})

describe('Ruan Mei levels and traces', () => {
  const rm = (levels?: Levels) => member('rm', RuanMei, '1303', 0, levels)

  it('Skill 9, Ultimate 9, Talent 9 (the account\'s Skill and Talent): Overtone 30% - 32%, Zone 23.75% - 25%, SPD 9.75% - 10%', () => {
    const t = setup(rm({ abilities: { skill: 9, ult: 9, talent: 9 } }))
    t.use('rm', 'skill')
    t.use('rm', 'ultimate')
    expect(t.battle.timeline.modifiers.has('rm', OVERTONE_MODIFIER)).toBe(true)
    expect(t.battle.timeline.modifiers.has('rm', ZONE_MODIFIER)).toBe(true)
    t.use('ally', 'basic')
    expect(t.levelBuffs('ally')).toEqual([
      { stat: 'DMG_PERCENT', value: expect.closeTo(-0.02, 12), target: 'team' },
      { stat: 'RES_PEN', value: expect.closeTo(-0.0125, 12), target: 'team' },
      { stat: 'SPD_PERCENT', value: expect.closeTo(-0.0025, 12), target: 'team' },
    ])
    t.use('rm', 'basic')
    expect(t.levelBuffs('1303')).toEqual([
      { stat: 'DMG_PERCENT', value: expect.closeTo(-0.02, 12), target: 'self' },
      { stat: 'RES_PEN', value: expect.closeTo(-0.0125, 12), target: 'self' },
    ])
    // The timeline's SPD on the teammate is the level's 9.75% (130304 parameter 0).
    expect(t.battle.timeline.modifiers.get('ally', SPD_MODIFIER)!.spdPct).toBeCloseTo(0.0975, 12)
  })

  it('Basic ATK 1 of 6: 50% (130301); Talent 9: its Break DMG 112.5% (130304 parameter 1); Ultimate 9: Rebloom 47.5% (130303 parameter 4)', () => {
    const t = setup(rm({ abilities: { basic: 1, talent: 9, ult: 9 } }))
    t.use('rm', 'basic')
    expect(scalingOf(t.dealt, 'rm', 'BASIC')).toBeCloseTo(0.5, 12)
    // Her Break DMG instances are flat amounts: the kernel's BREAK (100) times the multiple.
    t.dealt.length = 0
    t.battle.timeline.bus.emit('weaknessBroken', { enemy: t.battle.enemies.ids[0]!, attacker: 'ally' } as EngineEvents['weaknessBroken'])
    expect(t.dealt.find((d) => d.ability === 'TALENT_BREAK')!.damage).toBeCloseTo(100 * 1.125, 9)
  })

  it('Ultimate 9 of 10: Thanatoplum Rebloom\'s Break DMG is 47.5% / 50% (130303 parameter 4) of her Break DMG', () => {
    const rebloom = (levels?: Levels) => {
      const t = setup(rm(levels))
      t.use('rm', 'ultimate')
      t.use('ally', 'basic')
      t.dealt.length = 0
      // A break a mechanic ended: Rebloom's Break DMG at once (the kernel's BREAK, 100, times the multiple).
      t.battle.timeline.bus.emit('toughnessRecovered', { enemy: t.battle.enemies.ids[0]! } as EngineEvents['toughnessRecovered'])
      return t.dealt.filter((d) => d.ability === 'THANATOPLUM_BREAK').map((d) => d.damage)
    }
    expect(rebloom()).toEqual([expect.closeTo(100 * 0.5, 9)])
    expect(rebloom({ abilities: { ult: 9 } })).toEqual([expect.closeTo(100 * 0.475, 9)])
  })

  it('at the maximum nothing is injected and the timeline SPD is 10%', () => {
    const t = setup(rm())
    t.use('rm', 'skill')
    t.use('rm', 'ultimate')
    t.use('ally', 'basic')
    expect(t.levelBuffs('ally')).toEqual([])
    expect(t.battle.timeline.modifiers.get('ally', SPD_MODIFIER)!.spdPct).toBeCloseTo(0.1, 12)
  })

  it('B1 Inert Respiration locked: no team Break Effect switch, on her price or a teammate\'s', () => {
    for (const [major, on] of [[[true, true, true], true], [[false, true, true], false]] as const) {
      const t = setup(rm({ major: [...major] }))
      t.use('rm', 'basic')
      t.use('ally', 'basic')
      expect(t.lastConditionals('1303').attacker.characterConditionals!.teamBEBuff).toBe(on)
      const mate = t.lastConditionals('ally').teammates.find((m) => m.characterId === '1303')!
      expect(mate.characterConditionals!.teamBEBuff).toBe(on)
    }
  })

  it('B2 Days Wane locked: no 5 energy at her turn start', () => {
    const energy = (major: boolean[]) => {
      const t = setup(rm({ major }))
      t.battle.party.setEnergy('rm', 0)
      t.battle.timeline.bus.emit('turnStart', { unit: 'rm' } as EngineEvents['turnStart'])
      return t.battle.party.get('rm').energy
    }
    expect(energy([true, true, true])).toBeGreaterThan(4.9)
    expect(energy([true, false, true])).toBe(0)
  })

  it('B3 Candle Lights locked: no team DMG from Break Effect, and her own DMG loses what Fribbels\' finalize adds (36% at 200%)', () => {
    const t = setup(rm({ major: [true, true, false] }))
    t.use('rm', 'skill')
    t.use('ally', 'basic')
    const mate = t.lastConditionals('ally').teammates.find((m) => m.characterId === '1303')!
    expect(mate.characterConditionals!.teamDmgBuff).toBe(0)
    t.use('rm', 'basic')
    const own = (t.lastConditionals('1303').injectedBuffs ?? []).filter((b) => b.stat === 'DMG_PERCENT')
    expect(own.map((b) => b.value)).toEqual([expect.closeTo(-0.36, 12)])
    // Unlocked, with Overtone: the teammate gets 36%, and her own hit keeps it.
    const u = setup(rm())
    u.use('rm', 'skill')
    u.use('ally', 'basic')
    expect(u.lastConditionals('ally').teammates.find((m) => m.characterId === '1303')!.characterConditionals!.teamDmgBuff).toBeCloseTo(0.36, 12)
    u.use('rm', 'basic')
    expect((u.lastConditionals('1303').injectedBuffs ?? []).filter((b) => b.stat === 'DMG_PERCENT')).toEqual([])
  })
})
