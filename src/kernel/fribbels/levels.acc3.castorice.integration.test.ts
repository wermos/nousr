import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { BattleResult, MemberSetup } from '../../battle/battle'
import { loadEnemyProfile } from '../../enemy/profile'
import { EQUIPMENT, resolveEquipment } from '../../equipment/index'
import { makeCastorice } from '../../kits/castorice'
import type { Kit } from '../../kits/kit'
import { type AbilityKey, LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import type { KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Castorice made level-aware (kit-levels-acc3, 2026-12-12) through the real kernel (K15, K15a), with the checks of
 * levels.kits7.integration.test.ts:
 *
 * 1. Multiples. An ability below its maximum scales that ability's damage by the level table's ratio, exactly: the account's Basic ATK
 *    3 of 6 (0.35 / 0.5 = 0.7), and the memosprite's abilities at Lv1 (Breath and Wings Sweep at half).
 * 2. Injected buffs. Fribbels prices the Territory's RES PEN and the Talent's DMG at the level the eidolon gives, and E3 / E5 only add
 *    levels for her (E3: Ultimate +2, Basic ATK +1, Memosprite Talent +1; E5: Skill +2, Talent +2, Memosprite Skill +1). So the eidolon
 *    below with those levels forced must deal exactly what the higher eidolon deals, every member and ability (the teammate carries
 *    the Territory's RES PEN), and something else without them.
 * 3. Where the West Wind Dwells (B3) locked lowers only Netherwing's Breath.
 *
 * Netherwing comes with her Technique at the start (50% of max Newbud as HP) and holds (finishOnTurn 3): Breath down to 25% on its first
 * turn, Claw on its second, the finisher and Wings Sweep on its third; Boneclaw and the teammate's Basic ATK while it is out.
 */

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.CD,
  feet: Stats.HP_P,
  planarSphere: Stats.Quantum_DMG,
  linkRope: Stats.HP_P,
  substatRolls: { [Stats.HP_P]: 10, [Stats.CR]: 10, [Stats.CD]: 10 },
}
const acheronBuild: KernelBuild = {
  relicSet1: Sets.PioneerDiverOfDeadWaters,
  relicSet2: Sets.PioneerDiverOfDeadWaters,
  ornamentSet: Sets.IzumoGenseiAndTakamaDivineRealm,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 12, [Stats.CD]: 8 },
}
// Toughness and HP out of reach: no break and no E1 threshold differs between two runs.
const profile = { ...loadEnemyProfile('generic-moc'), toughness: 1e12, hp: 1e13 }
const BIG = 1e6
/** Hold (finishOnTurn 3): Netherwing stays its 3 turns (Breath, Claw, then the finisher), so the Territory is up for the teammate and Boneclaw. */
const HOLD = makeCastorice({ finishOnTurn: 3 })

/** A teammate (Acheron's kernel unit) that only uses Basic ATK: its price carries the Territory's RES PEN. */
const basicKit: Kit = {
  characterId: '1308',
  path: 'Nihility',
  element: 'Lightning',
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

function cas(eidolon: number, levels?: Partial<Record<AbilityKey, number>>, major?: boolean[]): MemberSetup {
  const unit = { characterId: '1407', lightConeId: '23040', eidolon, superimposition: 1 }
  let view: LevelView | undefined
  if (levels !== undefined || major !== undefined) {
    const table = loadLevelTable('1407', 0)!
    const l = maxLevels(table, eidolon)
    Object.assign(l.abilities, levels ?? {})
    if (major) l.majorTraces = major
    view = new LevelView(table, l, eidolon)
  }
  return {
    key: 'cas',
    kit: HOLD,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: BIG, def: 1000, baseSpd: 95 },
    kernel: { unit, build },
    equipment: resolveEquipment(unit, build, EQUIPMENT),
    ...(view !== undefined && { levels: view }),
  }
}
const ally = (): MemberSetup => {
  const unit = { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }
  return {
    key: 'a',
    kit: basicKit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: BIG, def: 1000, baseSpd: 101 },
    kernel: { unit, build: acheronBuild },
  }
}

type Policy = ConstructorParameters<typeof Battle>[0]['policy']
const use = (unit: string, what: string) => ({ unit, use: what, when: [] }) as Policy[number]
const POLICY: Policy = [use('cas', 'skill'), use('a', 'basic')]

function run(member: MemberSetup, options: { techniques?: boolean, cycles?: number, policy?: Policy } = {}): BattleResult {
  return new Battle({
    members: [member, ally()],
    policy: options.policy ?? POLICY,
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: options.cycles ?? 3,
    start: { energy: 0, skillPoints: 5, techniques: options.techniques ?? true },
    kernel,
  }).run()
}

const byAbility = (r: BattleResult, key: string, ability: string) => r.damageByAbility[key]![ability] ?? 0

function same(actual: number, expected: number, what: string): void {
  expect(expected, what).toBeGreaterThan(0)
  expect(Math.abs(actual - expected) / expected, what).toBeLessThan(1e-9)
}

describe('multiples: an ability below its maximum scales its damage by the table\'s ratio', () => {
  it('Basic ATK 3 of 6 at E0 (the account): 35% / 50% (140701 parameter 0) = 0.7; the other abilities unchanged', () => {
    const policy = [use('cas', 'basic'), use('a', 'basic')]
    const full = run(cas(0), { techniques: false, policy })
    const low = run(cas(0, { basic: 3 }), { techniques: false, policy })
    expect(byAbility(full, 'cas', 'BASIC')).toBeGreaterThan(0)
    expect(byAbility(low, 'cas', 'BASIC') / byAbility(full, 'cas', 'BASIC')).toBeCloseTo(0.7, 9)
    expect(low.damageByMember.a).toBe(full.damageByMember.a)
  })

  it('Memosprite Skill 1 of 6: every Breath at half (1140702 parameters 1-3: 12 / 24, 14 / 28, 17 / 34); Wings Sweep unchanged', () => {
    const full = run(cas(0))
    const low = run(cas(0, { memo_skill: 1 }))
    expect(byAbility(low, 'cas', 'MEMO_SKILL') / byAbility(full, 'cas', 'MEMO_SKILL')).toBeCloseTo(0.5, 9)
    expect(byAbility(low, 'cas', 'MEMO_TALENT')).toBe(byAbility(full, 'cas', 'MEMO_TALENT'))
  })

  it('Memosprite Talent 1 of 6: Wings Sweep at half (1140706 parameter 0: 20% / 40%)', () => {
    const full = run(cas(0))
    const low = run(cas(0, { memo_talent: 1 }))
    expect(byAbility(full, 'cas', 'MEMO_TALENT')).toBeGreaterThan(0)
    expect(byAbility(low, 'cas', 'MEMO_TALENT') / byAbility(full, 'cas', 'MEMO_TALENT')).toBeCloseTo(0.5, 9)
  })

  it('Skill 1 of 10 at E0 before Netherwing: the Skill at half (140702 parameters 1 / 2)', () => {
    const policy = [use('cas', 'skill'), use('a', 'basic')]
    const full = run(cas(0), { techniques: false, policy, cycles: 1 })
    const low = run(cas(0, { skill: 1 }), { techniques: false, policy, cycles: 1 })
    expect(byAbility(low, 'cas', 'SKILL') / byAbility(full, 'cas', 'SKILL')).toBeCloseTo(0.5, 9)
  })
})

describe('injected buffs: the eidolon that only adds levels equals the eidolon below with those levels forced', () => {
  function agree(high: number, force: Partial<Record<AbilityKey, number>>, expectAbilities: string[]) {
    const a = run(cas(high))
    const b = run(cas(high - 1, force))
    const unforced = run(cas(high - 1))
    for (const ability of expectAbilities) expect(byAbility(a, 'cas', ability), ability).toBeGreaterThan(0)
    for (const key of ['cas', 'a']) {
      for (const [ability, value] of Object.entries(a.damageByAbility[key]!)) {
        if (value > 0) same(byAbility(b, key, ability), value, `${key} ${ability}`)
      }
      same(b.damageByMember[key]!, a.damageByMember[key]!, key)
    }
    expect(Math.abs(unforced.totalDamage - a.totalDamage) / a.totalDamage).toBeGreaterThan(1e-6)
    return { a, unforced }
  }

  it('E3 (Ultimate +2, Basic ATK +1, Memosprite Talent +1): the Territory\'s RES PEN on her, Netherwing and the teammate; Wings Sweep', () => {
    const { a, unforced } = agree(3, { ult: 12, basic: 7, memo_talent: 7 }, ['SKILL', 'MEMO_SKILL', 'MEMO_TALENT'])
    // The teammate moves only through the Territory's RES PEN (22% at Lv12 vs 20% at Lv10).
    expect(unforced.damageByMember.a!).toBeLessThan(a.damageByMember.a!)
  })

  it('E5 (Skill +2, Talent +2, Memosprite Skill +1): the Skill / Boneclaw multiples, the Talent\'s DMG per stack, every Breath', () => {
    agree(5, { skill: 12, talent: 12, memo_skill: 7 }, ['SKILL', 'MEMO_SKILL', 'MEMO_TALENT'])
  })

  it('E3 with Basic ATK forced to 7: the Basic ATK multiple', () => {
    const policy = [use('cas', 'basic'), use('a', 'basic')]
    const a = run(cas(3), { techniques: false, policy })
    const b = run(cas(2, { ult: 12, basic: 7, memo_talent: 7 }), { techniques: false, policy })
    same(byAbility(b, 'cas', 'BASIC'), byAbility(a, 'cas', 'BASIC'), 'BASIC')
  })
})

describe('locked major traces, through the kernel', () => {
  it('Where the West Wind Dwells (B3) locked: Netherwing\'s Breath deals less; Boneclaw (her turn, no stacks) and the teammate unchanged', () => {
    const full = run(cas(0))
    const locked = run(cas(0, {}, [true, true, false]))
    expect(byAbility(locked, 'cas', 'MEMO_SKILL')).toBeLessThan(byAbility(full, 'cas', 'MEMO_SKILL'))
    expect(byAbility(locked, 'cas', 'SKILL')).toBe(byAbility(full, 'cas', 'SKILL'))
    expect(locked.damageByMember.a).toBe(full.damageByMember.a)
  })
})
