import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { BattleResult, MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { EQUIPMENT, resolveEquipment } from '../../equipment/index'
import { Hyacine } from '../../kits/hyacine'
import type { Kit } from '../../kits/kit'
import { type AbilityKey, LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import type { KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Hyacine's levels and major traces through the real kernel (kit-levels-acc3, 2026-12-12; K15, K15a):
 * 1. The account's level: Memosprite Skill 2 of 6 scales Rainclouds by the table's ratio, 12% / 20% = 0.6, exactly.
 * 2. Eidolon equivalence. Fribbels prices her heals, After Rain's Max HP, Ica's DMG per stack and Rainclouds' share at the levels its
 *    eidolon gives, and E3 / E5 only add levels. So E2 with E3's levels forced (Basic 7, Ultimate 12, Memosprite Skill 7) and E4 with E5's
 *    (Skill 12, Talent 12, Memosprite Talent 7) must heal and deal exactly what E3 / E5 do, every member and ability (an HP-scaling
 *    teammate, Tribbie's identity, carries After Rain's Max HP), and differ without the forced levels.
 * 3. The major traces through the kernel: Gloomy Grin's CRIT Rate and low-target Outgoing Healing, Tempestuous Halt over 200 SPD.
 */

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const profile = { ...loadEnemyProfile('generic-moc'), toughness: 1e12 }
const unitOf = (eidolon: number): KernelUnit => ({ characterId: '1409', lightConeId: '21054', eidolon, superimposition: 1 })
const hyBuild = (spdRolls: number): KernelBuild => ({
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.OHB,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.HP_P,
  substatRolls: { [Stats.HP_P]: 8, [Stats.CD]: 4, [Stats.SPD]: spdRolls },
})
const mateBuild: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.CD,
  feet: Stats.HP_P,
  planarSphere: Stats.Quantum_DMG,
  linkRope: Stats.HP_P,
  substatRolls: { [Stats.HP_P]: 10, [Stats.CR]: 10, [Stats.CD]: 10 },
}

/** An ally that only Basic ATKs, with Tribbie's identity (an HP scaler: After Rain's Max HP moves its price). */
const stub: Kit = {
  characterId: 'stub',
  path: 'Harmony',
  element: 'Quantum',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

interface Levels { abilities?: Partial<Record<AbilityKey, number>>, major?: boolean[] }

function hyacine(eidolon: number, levels: Levels | undefined, spdRolls: number): MemberSetup {
  const unit = unitOf(eidolon)
  const build = hyBuild(spdRolls)
  const basic = kernel.basicStats(unit, build)
  let view: LevelView | undefined
  if (levels !== undefined) {
    const table = loadLevelTable('1409', 0)!
    const l = maxLevels(table, eidolon)
    Object.assign(l.abilities, levels.abilities ?? {})
    if (levels.major) l.majorTraces = levels.major
    view = new LevelView(table, l, eidolon)
  }
  return {
    key: 'hy',
    kit: Hyacine,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: basic.HP, def: basic.DEF, baseSpd: basic.baseSPD, spdFlat: basic.SPD - basic.baseSPD },
    kernel: { unit, build },
    equipment: resolveEquipment(unit, build, EQUIPMENT),
    ...(view !== undefined && { levels: view }),
  }
}

const mate: MemberSetup = {
  key: 'tribbie',
  kit: stub,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 110 },
  kernel: { unit: { characterId: '1403', lightConeId: '21018', eidolon: 0, superimposition: 1 }, build: mateBuild },
}

type Policy = ConstructorParameters<typeof Battle>[0]['policy']
const use = (unit: string, what: string) => ({ unit, use: what, when: [] }) as Policy[number]
const POLICY: Policy = [use('hy', 'ultimate'), use('hy', 'skill'), use('hy', 'basic'), use('tribbie', 'basic')]
/** Ultimate, then Basic ATK only (no Skill): for the trace checks. */
const ULT_BASIC: Policy = [use('hy', 'ultimate'), use('hy', 'basic'), use('tribbie', 'basic')]

function run(eidolon: number, levels?: Levels, options: { spdRolls?: number, cycles?: number, policy?: Policy } = {}) {
  const battle = new Battle({
    members: [hyacine(eidolon, levels, options.spdRolls ?? 0), mate],
    policy: options.policy ?? POLICY,
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: options.cycles ?? 4,
    start: { energy: 1, skillPoints: 5, techniques: false },
    kernel,
  })
  const healed: EngineEvents['healed'][] = []
  battle.timeline.bus.on('healed', (e) => healed.push(e))
  const result = battle.run()
  /** Healing per (source, target). */
  const heals: Record<string, number> = {}
  for (const h of healed) heals[`${h.source}>${h.unit}`] = (heals[`${h.source}>${h.unit}`] ?? 0) + h.amount + h.overheal
  return { result, heals }
}

const byAbility = (r: BattleResult, key: string, ability: string) => r.damageByAbility[key]![ability] ?? 0

function same(actual: number, expected: number, what: string): void {
  expect(expected, what).toBeGreaterThan(0)
  expect(Math.abs(actual - expected) / expected, what).toBeLessThan(1e-9)
}

describe('the account\'s level: Memosprite Skill 2 of 6 (1140901 parameter 0: 12% / 20%)', () => {
  it('E0: Rainclouds deals 0.6 of the full build\'s, exactly; nothing else moves', () => {
    const full = run(0)
    const low = run(0, { abilities: { memo_skill: 2 } })
    expect(byAbility(full.result, 'hy', 'MEMO_SKILL')).toBeGreaterThan(0)
    expect(byAbility(low.result, 'hy', 'MEMO_SKILL') / byAbility(full.result, 'hy', 'MEMO_SKILL')).toBeCloseTo(0.6, 9)
    expect(byAbility(low.result, 'hy', 'BASIC')).toBe(byAbility(full.result, 'hy', 'BASIC'))
    expect(low.heals).toEqual(full.heals)
  })
})

describe('eidolon equivalence: the eidolon below with the higher eidolon\'s levels forced heals and deals the same', () => {
  function agree(high: number, force: Partial<Record<AbilityKey, number>>, abilities: string[]) {
    const a = run(high)
    const b = run(high - 1, { abilities: force })
    const unforced = run(high - 1)
    for (const ability of abilities) expect(byAbility(a.result, 'hy', ability), ability).toBeGreaterThan(0)
    for (const key of ['hy', 'tribbie']) {
      for (const [ability, value] of Object.entries(a.result.damageByAbility[key]!)) {
        if (value > 0) same(byAbility(b.result, key, ability), value, `${key} ${ability}`)
      }
      same(b.result.damageByMember[key]!, a.result.damageByMember[key]!, key)
    }
    expect(Object.keys(b.heals).sort()).toEqual(Object.keys(a.heals).sort())
    for (const [k, v] of Object.entries(a.heals)) if (v > 0) same(b.heals[k]!, v, `heal ${k}`)
    expect(Math.abs(unforced.result.totalDamage - a.result.totalDamage) / a.result.totalDamage).toBeGreaterThan(1e-6)
    return { a, b, unforced }
  }

  it('E3 (Basic +1, Ultimate +2, Memosprite Skill +1): Basic ATK, Ultimate heals, After Rain\'s Max HP (Tribbie\'s price), Rainclouds', () => {
    const { a, unforced } = agree(3, { basic: 7, ult: 12, memo_skill: 7 }, ['BASIC', 'MEMO_SKILL'])
    // After Rain's injected Max HP reaches the HP-scaling teammate: without the forced Ultimate level she deals less.
    expect(unforced.result.damageByMember.tribbie!).toBeLessThan(a.result.damageByMember.tribbie!)
  })

  it('E5 (Skill +2, Talent +2, Memosprite Talent +1): Skill heals, Ica\'s DMG per stack, Take Sky in Hand\'s heals', () => {
    const { a } = agree(5, { skill: 12, talent: 12, memo_talent: 7 }, ['BASIC', 'MEMO_SKILL'])
    expect(Object.keys(a.heals).some((k) => k.startsWith('hy.little_ica>'))).toBe(true)
  })
})

describe('major traces through the kernel', () => {
  it('Gloomy Grin (B1) locked: her Basic ATK loses the CRIT Rate +100% (less damage), the same as without it in the kernel', () => {
    const full = run(0, undefined, { cycles: 2, policy: ULT_BASIC })
    const locked = run(0, { major: [false, true, true] }, { cycles: 2, policy: ULT_BASIC })
    expect(byAbility(locked.result, 'hy', 'BASIC')).toBeLessThan(byAbility(full.result, 'hy', 'BASIC'))
    expect(byAbility(locked.result, 'hy', 'MEMO_SKILL')).toBeLessThan(byAbility(full.result, 'hy', 'MEMO_SKILL'))
    // Its CRIT Rate is a damage-only effect: the heals of a full-HP party are unchanged.
    expect(locked.heals['hy>tribbie']).toBe(full.heals['hy>tribbie'])
  })

  it('Tempestuous Halt (B3) locked over 200 SPD: no +20% Max HP for her, so smaller heals and Basic ATK', () => {
    const probe = kernel.actionDamage({
      attacker: unitOf(0),
      teammates: [],
      build: hyBuild(40),
      enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
    })
    expect(probe.stats.SPD).toBeGreaterThan(201)
    const full = run(0, undefined, { spdRolls: 40, cycles: 2, policy: ULT_BASIC })
    const locked = run(0, { major: [true, true, false] }, { spdRolls: 40, cycles: 2, policy: ULT_BASIC })
    expect(byAbility(locked.result, 'hy', 'BASIC')).toBeLessThan(byAbility(full.result, 'hy', 'BASIC'))
    expect(locked.heals['hy>tribbie']!).toBeLessThan(full.heals['hy>tribbie']!)
  })
})
