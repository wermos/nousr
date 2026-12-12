import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { BattleResult, MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import type { Kit } from '../../kits/kit'
import { RuanMei, TALENT_BREAK } from '../../kits/ruanMei'
import { Sparxie } from '../../kits/sparxie'
import { Sunday } from '../../kits/sunday'
import { TrailblazerElation } from '../../kits/trailblazerElation'
import { YaoGuang } from '../../kits/yaoGuang'
import { type AbilityKey, LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import type { DamageKernel, DamageRequest, DamageResult, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * The kits made level-aware on 2026-12-12 (kit-levels-acc3: Trailblazer (Elation) 8010 / 8009, Yao Guang 1502, Ruan Mei 1303) through
 * the real kernel (K15, K15a). Castorice and Hyacine have their own files (levels.acc3.castorice / .hyacine).
 *
 * 1. Multiples at the levels another account's export shows (EMC every ability 1; Yao Guang Basic ATK 1, Skill 9, Talent 8; Ruan Mei
 *    Basic ATK 1, Skill 9, Talent 9): an ability below its maximum scales its damage by the level table's ratio, exactly.
 * 2. Injected buffs. Fribbels prices a level-dependent buff at the level its eidolon gives and raises it itself at the eidolons that only
 *    add levels (E3 / E5). So the eidolon below with the levels forced up deals exactly what the higher eidolon deals, every member and
 *    ability (EMC and Yao Guang, with Sparxie as the Elation teammate: the Ultimate's CRIT DMG on her, the Zone's Elation share, the
 *    RES PEN, the Great Boon on her attacks). Without the forced levels the damage differs.
 *    Ruan Mei refuses E2 and above, so her check runs the other way on the requests: her kit at E1 with a level view of E3 (or E5) and
 *    the levels of E1 injects the differences from Lv12 down to Lv10; Sunday's request repriced with her at E3 (E5) in the kernel must
 *    equal the same request at E1 without the injected differences.
 * 3. Ruan Mei's three major traces through the kernel.
 */

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

class Spy implements DamageKernel {
  calls: DamageRequest[] = []
  constructor(private readonly inner: DamageKernel) {}
  actionDamage(request: DamageRequest): DamageResult {
    this.calls.push(request)
    return this.inner.actionDamage(request)
  }
}

const elationBuild: KernelBuild = {
  relicSet1: Sets.DivinerOfDistantReach,
  relicSet2: Sets.DivinerOfDistantReach,
  ornamentSet: Sets.LushakaTheSunkenSeas,
  body: Stats.CR,
  feet: Stats.SPD,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.SPD]: 10, [Stats.CR]: 8, [Stats.CD]: 8, [Stats.ATK_P]: 4 },
}
const sparxieBuild: KernelBuild = {
  relicSet1: Sets.EverGloriousMagicalGirl,
  relicSet2: Sets.EverGloriousMagicalGirl,
  ornamentSet: Sets.TengokuLivestream,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Fire_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 10, [Stats.CD]: 10 },
}
/** Break Effect high enough for Candle Lights (above 120%). */
const ruanMeiBuild: KernelBuild = {
  relicSet1: Sets.ThiefOfShootingMeteor,
  relicSet2: Sets.ThiefOfShootingMeteor,
  ornamentSet: Sets.TaliaKingdomOfBanditry,
  body: Stats.ATK_P,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.BE,
  substatRolls: { [Stats.BE]: 16, [Stats.SPD]: 6 },
}
const sundayBuild: KernelBuild = {
  relicSet1: Sets.WavestriderCaptain,
  relicSet2: Sets.WavestriderCaptain,
  ornamentSet: Sets.ArcadiaOfWovenDreams,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 12, [Stats.CD]: 10 },
}
const profile = { ...loadEnemyProfile('generic-moc'), toughness: 1e12 }

interface Who {
  key: string
  kit: Kit
  /** Game id (the level table and the kernel's character). */
  id: string
  lc: string
  baseSpd: number
  build: KernelBuild
}
const EMC: Who = { key: 'emc', kit: TrailblazerElation, id: '8010', lc: '21064', baseSpd: 150, build: elationBuild }
const CAELUS: Who = { ...EMC, id: '8009' }
const YAO: Who = { key: 'yg', kit: YaoGuang, id: '1502', lc: '21064', baseSpd: 160, build: elationBuild }
const SPARXIE: Who = { key: 'sparxie', kit: Sparxie, id: '1501', lc: '21064', baseSpd: 100, build: sparxieBuild }
const RUAN_MEI: Who = { key: 'rm', kit: RuanMei, id: '1303', lc: '21025', baseSpd: 104, build: ruanMeiBuild }
const SUNDAY: Who = { key: 'sunday', kit: Sunday, id: '1313', lc: '21025', baseSpd: 96, build: sundayBuild }

interface Force { levels?: Partial<Record<AbilityKey, number>>, major?: boolean[], viewEidolon?: number }

/** A member; with `force`, its level view (everything at its maximum for `viewEidolon` ?? `eidolon`, then `force` on top). */
function member(who: Who, eidolon: number, force?: Force): MemberSetup {
  const unit = { characterId: who.id, lightConeId: who.lc, eidolon, superimposition: 1 }
  let view: LevelView | undefined
  if (force !== undefined) {
    const at = force.viewEidolon ?? eidolon
    const table = loadLevelTable(who.id, 0)!
    const l = maxLevels(table, at)
    Object.assign(l.abilities, force.levels ?? {})
    if (force.major) l.majorTraces = force.major
    view = new LevelView(table, l, at)
  }
  return {
    key: who.key,
    kit: who.kit,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: who.baseSpd },
    kernel: { unit, build: who.build },
    ...(view !== undefined && { levels: view }),
  }
}

type Policy = ConstructorParameters<typeof Battle>[0]['policy']
const use = (unit: string, what: string, extra: Record<string, unknown> = {}) => ({ unit, use: what, when: [], ...extra }) as Policy[number]

interface RunOptions { cycles?: number, energy?: number, skillPoints?: number, enemies?: number, toughness?: number, kernel?: DamageKernel }
function battleOf(members: MemberSetup[], policy: Policy, options: RunOptions = {}): Battle {
  return new Battle({
    members,
    policy,
    profile: options.toughness === undefined ? profile : { ...profile, toughness: options.toughness },
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: options.cycles ?? 2,
    start: { energy: options.energy ?? 0, skillPoints: options.skillPoints ?? 5, techniques: false },
    kernel: options.kernel ?? kernel,
  })
}
const run = (members: MemberSetup[], policy: Policy, options: RunOptions = {}): BattleResult => battleOf(members, policy, options).run()

const byAbility = (r: BattleResult, key: string, ability: string) => r.damageByAbility[key]![ability] ?? 0

/** Equal to a relative 1e-9 (the two runs add the same numbers in another order). */
function same(actual: number, expected: number, what: string): void {
  expect(expected, what).toBeGreaterThan(0)
  expect(Math.abs(actual - expected) / expected, what).toBeLessThan(1e-9)
}

/** Runs `high` and `low` (forced), the same policy; every member's damage per ability must agree, and differ without the levels. */
function agree(who: Who, mate: Who, high: number, force: Partial<Record<AbilityKey, number>>, policy: Policy, options: RunOptions = {}, expectAbilities: string[] = []) {
  const a = run([member(who, high), member(mate, 0)], policy, options)
  const b = run([member(who, high - 1, { levels: force }), member(mate, 0)], policy, options)
  const unforced = run([member(who, high - 1), member(mate, 0)], policy, options)
  for (const ability of expectAbilities) expect(byAbility(a, who.key, ability), `${who.key} ${ability}`).toBeGreaterThan(0)
  for (const key of [who.key, mate.key]) {
    for (const [ability, value] of Object.entries(a.damageByAbility[key]!)) {
      if (value > 0) same(byAbility(b, key, ability), value, `${key} ${ability}`)
    }
    if (a.damageByMember[key]! > 0) same(b.damageByMember[key]!, a.damageByMember[key]!, key)
  }
  expect(Math.abs(unforced.totalDamage - a.totalDamage) / a.totalDamage).toBeGreaterThan(1e-6)
  return { a, b, unforced }
}

// ---------------------------------------------------------------------------------------------------------------------- EMC

/** EMC's Elation Skill through her Ultimate on herself (the inserted Elation Skill), then her Skill and Basic ATK. */
const emcPolicy = (target: string): Policy => [
  use('emc', 'ultimate', { target }),
  use('emc', 'skill', { when: [{ what: 'team.skill_points', min: 5 }] }),
  use('emc', 'basic'),
  use('sparxie', 'basic'),
]

describe('Trailblazer (Elation) 8010: every ability at level 1 (the account\'s) is half of its maximum, exactly', () => {
  /** Damage per kernel ability of one EMC action, from the damage events. */
  function dealt(force: Force | undefined, action: 'basic' | 'skill' | 'ultimate', who: Who = EMC): Record<string, number> {
    const battle = battleOf([member(who, 0, force), member(SPARXIE, 0)], [use('emc', 'basic'), use('sparxie', 'basic')], { energy: 1 })
    const out: Record<string, number> = {}
    battle.timeline.bus.on('damageDealt', (d: EngineEvents['damageDealt']) => {
      if (d.attacker === 'emc') out[d.ability] = (out[d.ability] ?? 0) + d.damage
    })
    for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false })
    // A Skill first, so she holds Certified Banger and the next Skill carries the Talent's Elation hit (SKILL hit 1).
    battle.member('emc').instance.actions.skill!.use()
    for (const k of Object.keys(out)) delete out[k]
    battle.member('emc').instance.actions[action]!.use(action === 'ultimate' ? 'emc' : undefined)
    return out
  }
  const ONE = { levels: { basic: 1, skill: 1, ult: 1, talent: 1, elation: 1 } }

  it.each([[EMC], [CAELUS]])('Basic ATK 50% / 100% (801001 / 800901 parameter 0); Skill 30% / 60% and the Talent hit 15% / 30% (802 p0, 804 p2)', (who) => {
    const full = dealt(undefined, 'basic', who)
    const low = dealt(ONE, 'basic', who)
    expect(full.BASIC).toBeGreaterThan(0)
    expect(low.BASIC! / full.BASIC!).toBeCloseTo(0.5, 9)
    const fullSkill = dealt(undefined, 'skill', who)
    const lowSkill = dealt(ONE, 'skill', who)
    // The Skill's hit and the Talent's Elation hit (she holds Certified Banger from the first Skill) are one damage event: both halve.
    expect(fullSkill.SKILL).toBeGreaterThan(0)
    expect(lowSkill.SKILL! / fullSkill.SKILL!).toBeCloseTo(0.5, 9)
  })

  it('the Elation Skill her Ultimate inserts: 8 x 10% + 30% vs 8 x 20% + 60% (801020 parameters 1, 2); the CRIT DMG it gives her: 30% vs 50%', () => {
    // Ultimate at the maximum, Elation Skill at 1: exactly half. Ultimate at 1 too: less again, by the CRIT DMG (30% instead of 50%).
    const full = dealt(undefined, 'ultimate')
    const lowElation = dealt({ levels: { elation: 1 } }, 'ultimate')
    const lowBoth = dealt(ONE, 'ultimate')
    expect(full.ELATION_SKILL).toBeGreaterThan(0)
    expect(lowElation.ELATION_SKILL! / full.ELATION_SKILL!).toBeCloseTo(0.5, 9)
    expect(lowBoth.ELATION_SKILL!).toBeLessThan(lowElation.ELATION_SKILL! * (1 - 1e-6))
  })
})

describe('Trailblazer (Elation): the eidolon that only adds levels equals the eidolon below with those levels forced', () => {
  it('E3 (Skill +2, Talent +2, Elation Skill +1): Skill, its Talent hit, the Elation Skill', () => {
    agree(EMC, SPARXIE, 3, { skill: 12, talent: 12, elation: 11 }, emcPolicy('sparxie'), { energy: 1 }, ['SKILL', 'ELATION_SKILL'])
  })

  it('E5 (Ultimate +2, Basic ATK +1, Elation Skill +1): the Ultimate\'s CRIT DMG on Sparxie (a teammate\'s price)', () => {
    agree(EMC, SPARXIE, 5, { ult: 12, basic: 7, elation: 12 }, emcPolicy('sparxie'), { energy: 1 }, ['BASIC', 'SKILL'])
  })

  it('E5: the Ultimate on herself (her own price) and her inserted Elation Skill', () => {
    agree(EMC, SPARXIE, 5, { ult: 12, basic: 7, elation: 12 }, emcPolicy('emc'), { energy: 1 }, ['BASIC', 'ELATION_SKILL'])
  })

  it('Caelus (8009, his own skill ids) E5 equals E4 with the levels forced', () => {
    agree(CAELUS, SPARXIE, 5, { ult: 12, basic: 7, elation: 12 }, emcPolicy('emc'), { energy: 1 }, ['BASIC', 'ELATION_SKILL'])
  })
})

// ---------------------------------------------------------------------------------------------------------------------- Yao Guang

const ygPolicy: Policy = [
  use('yg', 'ultimate'),
  use('yg', 'skill', { when: [{ what: 'yg.zone_active', is: false }] }),
  use('yg', 'basic'),
  use('sparxie', 'basic'),
]

describe('Yao Guang 1502: the account\'s levels (Basic ATK 1, Skill 9, Talent 8)', () => {
  it('Basic ATK 45% / 90% and the adjacent 15% / 30% (150201 parameters 0, 1) = 0.5 on 3 enemies', () => {
    const policy = [use('yg', 'basic'), use('sparxie', 'basic')]
    // Her own Basic ATK without the Great Boon it sets off (she holds Certified Banger from the start; the Talent is at its maximum).
    const own = (force?: Force) => {
      const battle = battleOf([member(YAO, 0, force), member(SPARXIE, 0)], policy, { enemies: 3, cycles: 1 })
      for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false })
      // The first attack call of the action is the Basic ATK on the 3 enemies; the Great Boon is a later call.
      let total = 0
      let open = true
      battle.timeline.bus.on('damageDealt', (d: EngineEvents['damageDealt']) => { if (open && d.attacker === 'yg') total += d.damage })
      battle.timeline.bus.on('attackResolved', () => { open = false })
      battle.member('yg').instance.actions.basic!.use()
      return total
    }
    const full = own()
    expect(full).toBeGreaterThan(0)
    expect(own({ levels: { basic: 1 } }) / full).toBeCloseTo(0.5, 9)
  })

  it('Talent 8: the Great Boon after Sparxie\'s Basic ATK is 17.5% / 20% (150204 parameter 0) = 0.875', () => {
    const boon = (force?: Force) => {
      const battle = battleOf([member(YAO, 0, force), member(SPARXIE, 0)], [use('yg', 'basic'), use('sparxie', 'basic')])
      for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false })
      battle.elation.grantCertifiedBanger('yg', 10)
      battle.member('sparxie').instance.actions.basic!.use()
      return battle.member('yg').instance.quantities!.great_boon_damage!() as number
    }
    const full = boon()
    expect(full).toBeGreaterThan(0)
    expect(boon({ levels: { talent: 8 } }) / full).toBeCloseTo(0.875, 9)
  })

  it('Skill 9: the Zone gives Sparxie 18.75% of Yao Guang\'s Elation, 1.25% less than at 10 (150202 parameter 1)', () => {
    const spy = new Spy(kernel)
    const battle = battleOf([member(YAO, 0, { levels: { skill: 9, talent: 8 } }), member(SPARXIE, 0)], [use('sparxie', 'basic')], { kernel: spy })
    for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false })
    battle.member('yg').instance.actions.skill!.use()
    const base = battle.member('yg').instance.quantities!.elation_base!() as number
    expect(base).toBeGreaterThan(0)
    // Her Elation before the Zone's share, read from the kernel without the level difference: the reported value / 1.2.
    const ownReported = battle.combatStats('yg').elation!
    expect(ownReported / base).toBeCloseTo(1.1875, 9)
    spy.calls.length = 0
    battle.member('sparxie').instance.actions.basic!.use()
    const request = spy.calls.find((r) => r.attacker.characterId === '1501')!
    const buffs = (request.injectedBuffs ?? []).filter((b) => b.label?.includes('(level)'))
    expect(buffs.map((b) => [b.stat, b.target])).toEqual([['ELATION', 'team'], ['UNCONVERTIBLE_ELATION', 'team']])
    for (const b of buffs) expect(b.value).toBeCloseTo(-0.0125 * base, 12)
    // Sparxie's Elation in the kernel: + 19% of hers (Fribbels' 20% and the -1% injected).
    const without = kernel.actionDamage({ ...request, injectedBuffs: (request.injectedBuffs ?? []).filter((b) => !b.label?.includes('(level)')) })
    const withIt = kernel.actionDamage(request)
    expect(withIt.stats.elation! - without.stats.elation!).toBeCloseTo(-0.0125 * base, 9)
  })
})

describe('Yao Guang: the eidolon that only adds levels equals the eidolon below with those levels forced', () => {
  it('E3 (Skill +2, Basic ATK +1, Elation Skill +1): the Zone\'s share on her and on Sparxie, Basic ATK, Elation Skill', () => {
    agree(YAO, SPARXIE, 3, { skill: 12, basic: 7, elation: 11 }, ygPolicy, { energy: 1, cycles: 3 }, ['BASIC', 'ELATION_SKILL'])
  })

  it('E5 (Ultimate +2, Talent +2, Elation Skill +1): the RES PEN, the Great Boon on Sparxie\'s attacks, the Elation Skill', () => {
    agree(YAO, SPARXIE, 5, { ult: 12, talent: 12, elation: 12 }, ygPolicy, { energy: 1, cycles: 3 }, ['BASIC', 'ELATION_SKILL'])
  })
})

// ---------------------------------------------------------------------------------------------------------------------- Ruan Mei

const rmPolicy: Policy = [
  use('rm', 'ultimate'),
  use('rm', 'skill', { when: [{ what: 'rm.overtone_turns', max: 0 }] }),
  use('rm', 'basic'),
  use('sunday', 'basic'),
]

describe('Ruan Mei 1303: the account\'s levels (Basic ATK 1, Skill 9, Talent 9)', () => {
  it('Basic ATK 50% / 100% (130301 parameter 0) = 0.5', () => {
    const policy = [use('rm', 'basic'), use('sunday', 'basic')]
    const full = run([member(RUAN_MEI, 0), member(SUNDAY, 0)], policy, { cycles: 1 })
    const low = run([member(RUAN_MEI, 0, { levels: { basic: 1 } }), member(SUNDAY, 0)], policy, { cycles: 1 })
    expect(byAbility(low, 'rm', 'BASIC') / byAbility(full, 'rm', 'BASIC')).toBeCloseTo(0.5, 9)
  })

  it('Talent 9: her Break DMG at an ally\'s break is 112.5% / 120% (130304 parameter 1) of her Ice Break DMG', () => {
    const first = (force?: Force) => {
      const battle = battleOf([member(RUAN_MEI, 0, force), member(SUNDAY, 0)], [use('rm', 'skill'), use('sunday', 'basic')], { toughness: 30, cycles: 1 })
      let amount = 0
      battle.timeline.bus.on('damageDealt', (d: EngineEvents['damageDealt']) => {
        if (d.ability === TALENT_BREAK && amount === 0) amount = d.damage
      })
      battle.run()
      return amount
    }
    const full = first()
    expect(full).toBeGreaterThan(0)
    expect(first({ levels: { talent: 9 } }) / full).toBeCloseTo(1.125 / 1.2, 9)
  })
})

describe('Ruan Mei: her injected differences from Lv12 down to Lv10 equal Fribbels\' own Lv10 (E3 / E5 repriced)', () => {
  const isLevel = (b: { label?: string }) => b.label?.includes('(level)') === true
  /** Sunday's (or her own) requests of a battle with her kit at E1 and a level view of `viewEidolon` with E1's levels. */
  function requests(viewEidolon: number, levels: Partial<Record<AbilityKey, number>>, who: string) {
    const spy = new Spy(kernel)
    run([member(RUAN_MEI, 1, { viewEidolon, levels }), member(SUNDAY, 0)], rmPolicy, { energy: 1, cycles: 3, kernel: spy })
    return spy.calls.filter((r) => r.attacker.characterId === who && (r.injectedBuffs ?? []).some(isLevel))
  }
  /** The request with Ruan Mei at `eidolon` in the kernel (as teammate or attacker). */
  const at = (r: DamageRequest, eidolon: number): DamageRequest => {
    if (r.attacker.characterId === '1303') return { ...r, attacker: { ...r.attacker, eidolon } }
    return { ...r, teammates: r.teammates.map((t) => (t.characterId === '1303' ? { ...t, eidolon } : t)) }
  }
  const strip = (r: DamageRequest): DamageRequest => ({ ...r, injectedBuffs: (r.injectedBuffs ?? []).filter((b) => !isLevel(b)) })
  /** Damage per unit multiple of every hit (her own hits' multiples are the kit's, not Fribbels'). */
  const perUnit = (d: DamageResult) => Object.entries(d.hits).flatMap(([k, hs]) => hs.map((h, i) => [`${k}:${i}`, h.scaling ? h.damage / h.scaling : h.damage] as const))

  it.each([
    ['E3: Zone RES PEN 27% -> 25%, Talent SPD 10.4% -> 10%', 3, { ult: 10, talent: 10 }, ['RES_PEN', 'SPD_PERCENT']],
    ['E5: Overtone DMG 35.2% -> 32%', 5, { skill: 10, basic: 6, ult: 10, talent: 10 }, ['DMG_PERCENT']],
  ] as const)('%s', (_name, eidolon, levels, stats) => {
    for (const who of ['1313', '1303']) {
      const rs = requests(eidolon, levels, who)
      expect(rs.length, who).toBeGreaterThan(0)
      const seen = new Set(rs.flatMap((r) => (r.injectedBuffs ?? []).filter(isLevel).map((b) => b.stat)))
      for (const stat of stats) if (who === '1313' || stat !== 'SPD_PERCENT') expect(seen.has(stat), `${who} ${stat}`).toBe(true)
      let moved = false
      for (const r of rs) {
        const high = perUnit(kernel.actionDamage(at(r, eidolon)))
        const plain = perUnit(kernel.actionDamage(strip(at(r, 1))))
        expect(high.length).toBe(plain.length)
        high.forEach(([k, v], i) => {
          if (plain[i]![1] > 0) same(v, plain[i]![1], `${who} ${k}`)
        })
        // Without the differences, E3 / E5 deals more (not on a request whose only difference is the SPD, which this hit ignores).
        const unforced = perUnit(kernel.actionDamage(strip(at(r, eidolon))))
        if (unforced.some(([, v], i) => Math.abs(v - plain[i]![1]) > 1e-6 * plain[i]![1])) moved = true
      }
      expect(moved, who).toBe(true)
    }
  })
})

describe('Ruan Mei\'s major traces through the kernel', () => {
  const policy: Policy = [use('rm', 'skill', { when: [{ what: 'rm.overtone_turns', max: 0 }] }), use('rm', 'basic'), use('sunday', 'basic')]
  const runWith = (major?: boolean[]) => run([member(RUAN_MEI, 0, major ? { major } : undefined), member(SUNDAY, 0)], policy, { cycles: 2 })

  it('B3 Candle Lights locked: Sunday and her own hits lose the Break Effect DMG bonus (her Break Effect is above 120%)', () => {
    const full = runWith()
    const locked = runWith([true, true, false])
    expect(locked.damageByMember.sunday!).toBeLessThan(full.damageByMember.sunday! * (1 - 1e-6))
    expect(byAbility(locked, 'rm', 'BASIC')).toBeLessThan(byAbility(full, 'rm', 'BASIC') * (1 - 1e-6))
  })

  it('B1 Inert Respiration locked: her Break Effect is 20% lower, so is Candle Lights (Sunday deals less)', () => {
    const spy = new Spy(kernel)
    const full = run([member(RUAN_MEI, 0), member(SUNDAY, 0)], policy, { cycles: 2 })
    const locked = run([member(RUAN_MEI, 0, { major: [false, true, true] }), member(SUNDAY, 0)], policy, { cycles: 2, kernel: spy })
    const own = spy.calls.find((r) => r.attacker.characterId === '1303')!
    const be = (r: DamageRequest) => kernel.actionDamage(r).stats.BE
    const on = { ...own, attacker: { ...own.attacker, characterConditionals: { ...own.attacker.characterConditionals, teamBEBuff: true } } }
    expect(be(on) - be(own)).toBeCloseTo(0.2, 9)
    expect(locked.damageByMember.sunday!).toBeLessThanOrEqual(full.damageByMember.sunday!)
  })

  it('B2 Days Wane locked: no 5 energy at her turn start', () => {
    const energy = (major?: boolean[]) => {
      const battle = battleOf([member(RUAN_MEI, 0, major ? { major } : undefined), member(SUNDAY, 0)], [use('rm', 'basic'), use('sunday', 'basic')], { cycles: 1 })
      battle.run()
      return battle.party.get('rm').energy
    }
    expect(energy() - energy([true, false, true])).toBeGreaterThan(4.9)
  })
})
