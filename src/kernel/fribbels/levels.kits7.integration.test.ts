import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { BattleResult, MemberSetup } from '../../battle/battle'
import { loadEnemyProfile } from '../../enemy/profile'
import { EQUIPMENT, resolveEquipment } from '../../equipment/index'
import { Archer } from '../../kits/archer'
import { Herta } from '../../kits/herta'
import type { Kit } from '../../kits/kit'
import { Phainon } from '../../kits/phainon'
import { Robin } from '../../kits/robin'
import { Sparkle } from '../../kits/sparkle'
import { Sunday } from '../../kits/sunday'
import { type AbilityKey, LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import type { KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * The kits made level-aware on 2026-12-11 (kit-levels-7: Archer, Herta, Robin, Sparkle, Phainon) through the real kernel (K15, K15a),
 * with the two checks of levels.kits.integration.test.ts:
 *
 * 1. Multiples. One ability below its maximum scales that ability's damage by the level table's ratio, exactly (worked numbers from
 *    data/levels: the levels a friend's export shows).
 * 2. Injected buffs. Fribbels prices a level-dependent buff at the level its eidolon gives, and raises it itself at the eidolons that
 *    only add levels (E3 / E5 for all five). So a member at the eidolon below with its levels forced up to what the higher eidolon
 *    gives must deal exactly what the member at the higher eidolon deals, every member of the team: the kit's multiples, its injected
 *    differences and Fribbels' own numbers agree. Without the forced levels the damage differs (the check moves).
 *
 * Sunday (Basic ATK only) is the teammate: his hits carry Robin's and Sparkle's team buffs, and they set off Archer's Talent.
 */

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const build: KernelBuild = {
  relicSet1: Sets.WavestriderCaptain,
  relicSet2: Sets.WavestriderCaptain,
  ornamentSet: Sets.ArcadiaOfWovenDreams,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 12, [Stats.CD]: 10 },
}
// Toughness out of reach (no break changes a request between the two runs), HP low enough for Herta's 50% line to be crossed.
const profile = { ...loadEnemyProfile('generic-moc'), toughness: 1e12, hp: 400_000 }

interface Who {
  key: string
  kit: Kit
  /** Game id and ability version (the level table); the kernel id is `<id>b<version>` for a buffed kit. */
  id: string
  version: number
  lc: string
  baseSpd: number
}
const ARCHER: Who = { key: 'archer', kit: Archer, id: '1015', version: 0, lc: '23056', baseSpd: 105 }
const HERTA: Who = { key: 'herta', kit: Herta, id: '1013', version: 0, lc: '21006', baseSpd: 100 }
const ROBIN: Who = { key: 'robin', kit: Robin, id: '1309', version: 0, lc: '23026', baseSpd: 102 }
const SPARKLE: Who = { key: 'sparkle', kit: Sparkle, id: '1306', version: 1, lc: '21018', baseSpd: 101 }
const PHAINON: Who = { key: 'phainon', kit: Phainon, id: '1408', version: 0, lc: '23044', baseSpd: 106 }
const SUNDAY: Who = { key: 'sunday', kit: Sunday, id: '1313', version: 0, lc: '23034', baseSpd: 96 }

function member(who: Who, eidolon: number, levels?: Partial<Record<AbilityKey, number>>, traces?: { major?: boolean[], minor?: boolean[] }): MemberSetup {
  const unit = { characterId: who.version > 0 ? `${who.id}b${who.version}` : who.id, lightConeId: who.lc, eidolon, superimposition: 1 }
  let view: LevelView | undefined
  if (levels !== undefined || traces !== undefined) {
    const table = loadLevelTable(who.id, who.version)!
    const l = maxLevels(table, eidolon)
    Object.assign(l.abilities, levels ?? {})
    if (traces?.major) l.majorTraces = traces.major
    if (traces?.minor) l.minorTraces = traces.minor
    view = new LevelView(table, l, eidolon)
  }
  return {
    key: who.key,
    kit: who.kit,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: who.baseSpd },
    kernel: { unit, build },
    equipment: resolveEquipment(unit, build, EQUIPMENT),
    ...(view !== undefined && { levels: view }),
  }
}

type Policy = ConstructorParameters<typeof Battle>[0]['policy']
const use = (unit: string, what: string, extra: Record<string, unknown> = {}) => ({ unit, use: what, when: [], ...extra }) as Policy[number]

function run(members: MemberSetup[], policy: Policy, options: { cycles?: number, energy?: number, skillPoints?: number, hp?: number } = {}): BattleResult {
  return new Battle({
    members,
    policy,
    profile: options.hp === undefined ? profile : { ...profile, hp: options.hp },
    enemyCount: 1,
    weaknesses: 'all',
    cycles: options.cycles ?? 2,
    start: { energy: options.energy ?? 0, skillPoints: options.skillPoints ?? 5, techniques: false },
    kernel,
  }).run()
}

const byAbility = (r: BattleResult, key: string, ability: string) => r.damageByAbility[key]![ability] ?? 0

/** Equal to a relative 1e-9 (the two runs add the same numbers in another order). */
function same(actual: number, expected: number, what: string): void {
  expect(expected, what).toBeGreaterThan(0)
  expect(Math.abs(actual - expected) / expected, what).toBeLessThan(1e-9)
}

describe('multiples: an ability below its maximum scales its damage by the table\'s ratio (the friend\'s levels)', () => {
  it('Archer E1 Talent 6 of 10: the Follow-Up multiple 150% / 200% (101504 parameter 0) = 0.75', () => {
    const policy = [use('sunday', 'basic'), use('archer', 'basic')]
    const full = run([member(ARCHER, 1), member(SUNDAY, 0)], policy)
    const low = run([member(ARCHER, 1, { talent: 6 }), member(SUNDAY, 0)], policy)
    expect(byAbility(full, 'archer', 'FUA')).toBeGreaterThan(0)
    expect(byAbility(low, 'archer', 'FUA') / byAbility(full, 'archer', 'FUA')).toBeCloseTo(0.75, 9)
    expect(byAbility(low, 'archer', 'BASIC')).toBe(byAbility(full, 'archer', 'BASIC'))
  })

  it('Herta E0 Basic ATK 3 of 6: 70% / 100% (101301 parameter 0) = 0.7', () => {
    const policy = [use('herta', 'basic')]
    const full = run([member(HERTA, 0)], policy)
    const low = run([member(HERTA, 0, { basic: 3 })], policy)
    expect(byAbility(low, 'herta', 'BASIC') / byAbility(full, 'herta', 'BASIC')).toBeCloseTo(0.7, 9)
  })

  it('Robin E0 Basic ATK 4 of 6: 80% / 100% (130901 parameter 0) = 0.8', () => {
    const policy = [use('robin', 'basic')]
    const full = run([member(ROBIN, 0)], policy)
    const low = run([member(ROBIN, 0, { basic: 4 })], policy)
    expect(byAbility(low, 'robin', 'BASIC') / byAbility(full, 'robin', 'BASIC')).toBeCloseTo(0.8, 9)
  })

  it('Sparkle (buffed) E0 Basic ATK 2 of 6: 60% / 100% (1130601 parameter 0) = 0.6', () => {
    const policy = [use('sparkle', 'basic')]
    const full = run([member(SPARKLE, 0)], policy)
    const low = run([member(SPARKLE, 0, { basic: 2 })], policy)
    expect(byAbility(low, 'sparkle', 'BASIC') / byAbility(full, 'sparkle', 'BASIC')).toBeCloseTo(0.6, 9)
  })

  it('Phainon E0 Basic ATK 4 of 6: 80% / 100% (140801 parameter 0) = 0.8; at 6 of 6 (the friend\'s) nothing changes', () => {
    const policy = [use('phainon', 'basic')]
    const full = run([member(PHAINON, 0)], policy)
    const low = run([member(PHAINON, 0, { basic: 4 })], policy)
    const max = run([member(PHAINON, 0, { basic: 6 })], policy)
    expect(byAbility(low, 'phainon', 'BASIC') / byAbility(full, 'phainon', 'BASIC')).toBeCloseTo(0.8, 9)
    expect(byAbility(max, 'phainon', 'BASIC')).toBe(byAbility(full, 'phainon', 'BASIC'))
  })
})

describe('injected buffs: the eidolon that only adds levels equals the eidolon below with those levels forced', () => {
  /** Runs `high` and `low` (forced) with Sunday, the same policy; every member's damage per ability must agree. */
  function agree(who: Who, high: number, force: Partial<Record<AbilityKey, number>>, policy: Policy, options: Parameters<typeof run>[2] = {}, expectAbilities: string[] = []) {
    const a = run([member(who, high), member(SUNDAY, 0)], policy, options)
    const b = run([member(who, high - 1, force), member(SUNDAY, 0)], policy, options)
    const unforced = run([member(who, high - 1), member(SUNDAY, 0)], policy, options)
    for (const ability of expectAbilities) expect(byAbility(a, who.key, ability), `${who.key} ${ability}`).toBeGreaterThan(0)
    for (const key of [who.key, 'sunday']) {
      for (const [ability, value] of Object.entries(a.damageByAbility[key]!)) {
        if (value > 0) same(byAbility(b, key, ability), value, `${key} ${ability}`)
      }
      if (a.damageByMember[key]! > 0) same(b.damageByMember[key]!, a.damageByMember[key]!, key)
    }
    // The forced levels matter: without them the eidolon below deals something else.
    expect(Math.abs(unforced.totalDamage - a.totalDamage) / a.totalDamage).toBeGreaterThan(1e-6)
    return { a, b }
  }

  it('Archer E3 (Skill +2, Basic +1): Skill multiple and the Circuit Connection stacks\' Skill DMG (108% at Lv12, injected)', () => {
    agree(ARCHER, 3, { skill: 12, basic: 7 }, [use('archer', 'skill'), use('archer', 'basic'), use('sunday', 'basic')], { skillPoints: 5 }, ['SKILL'])
  })

  it('Archer E5 (Ultimate +2, Talent +2): Ultimate and Follow-Up multiples', () => {
    agree(ARCHER, 5, { ult: 12, talent: 12 }, [use('archer', 'ultimate'), use('archer', 'basic'), use('sunday', 'basic')], { energy: 1 }, ['ULT', 'FUA'])
  })

  it('Herta E3 (Skill +2, Basic +1)', () => {
    agree(HERTA, 3, { skill: 12, basic: 7 }, [use('herta', 'skill'), use('herta', 'basic'), use('sunday', 'basic')], {}, ['SKILL'])
  })

  it('Herta E5 (Ultimate +2, Talent +2): Ultimate and the Talent\'s Follow-Ups', () => {
    agree(HERTA, 5, { ult: 12, talent: 12 }, [use('herta', 'ultimate'), use('herta', 'skill'), use('sunday', 'basic')], { energy: 1, cycles: 3, hp: 60_000 }, ['ULT', 'FUA'])
  })

  it('Robin E3 (Skill +2, Ultimate +2): the Skill\'s DMG, the Concerto ATK on Sunday and on her, the Concerto Additional DMG', () => {
    agree(ROBIN, 3, { skill: 12, ult: 12 }, [use('robin', 'ultimate'), use('robin', 'skill'), use('robin', 'basic'), use('sunday', 'basic')], { energy: 1 }, ['UNIQUE'])
  })

  it('Robin E5 (Basic +1, Talent +2): the Talent\'s CRIT DMG on her and on Sunday', () => {
    agree(ROBIN, 5, { basic: 7, talent: 12 }, [use('robin', 'basic'), use('sunday', 'basic')], {}, ['BASIC'])
  })

  it('Sparkle E3 (Skill +2, Basic +1): the Skill\'s CRIT DMG (share and flat) on Sunday', () => {
    agree(SPARKLE, 3, { skill: 12, basic: 7 }, [use('sparkle', 'skill', { target: 'sunday' }), use('sparkle', 'basic'), use('sunday', 'basic')])
  })

  it('Sparkle E5 (Ultimate +2, Talent +2): Cipher\'s and Figment\'s Vulnerability', () => {
    agree(SPARKLE, 5, { ult: 12, talent: 12 }, [use('sparkle', 'ultimate'), use('sparkle', 'skill', { target: 'sunday' }), use('sunday', 'basic')], { energy: 1 })
  })

  /** Khaslana uses Bloodthorn Ferry (E3 case) or Stardeath Verdict / Soulscorch Edict (E5 case). */
  const phainonPolicy = (enhancedSkills: boolean): Policy => [
    use('phainon', 'ultimate'),
    ...(enhancedSkills
      ? [use('phainon', 'stardeath_verdict', { when: [{ what: 'phainon.scourge', min: 4 }] }), use('phainon', 'soulscorch_edict')]
      : [use('phainon', 'bloodthorn_ferry')]),
    use('phainon', 'skill'),
    use('phainon', 'basic'),
    ...(enhancedSkills ? [use('sunday', 'skill', { target: 'phainon' })] : []),
    use('sunday', 'basic'),
  ]

  it('Phainon E3 (Basic +1, Ultimate +2): Basic ATK, Bloodthorn Ferry and the final hit', () => {
    agree(PHAINON, 3, { basic: 7, ult: 12 }, phainonPolicy(false), { cycles: 8, skillPoints: 5 }, ['ULT', 'BASIC'])
  })

  it('Phainon E5 (Skill +2, Talent +2): Skill, Stardeath Verdict, the Counter, Pyric Corpus\' CRIT DMG and Khaslana\'s ATK / Max HP', () => {
    agree(PHAINON, 5, { skill: 12, talent: 12 }, phainonPolicy(true), { cycles: 8, skillPoints: 5 }, ['SKILL', 'ULT'])
  })
})

describe('Khaslana\'s Max HP follows the Talent level (the Max HP the transformation adds is read from the kernel)', () => {
  /** Phainon's Max HP right after his Ultimate, Coreflame charged with Skills. */
  function transformedMaxHp(m: MemberSetup): { before: number, after: number } {
    const battle = new Battle({
      members: [m, member(SUNDAY, 0)],
      policy: [use('phainon', 'basic'), use('sunday', 'basic')],
      profile,
      enemyCount: 1,
      weaknesses: 'all',
      cycles: 2,
      start: { energy: 0, skillPoints: 5, techniques: false },
      kernel,
    })
    for (const x of battle.members) x.instance.onBattleStart?.({ techniques: false })
    const ph = battle.member('phainon').instance
    while ((ph.quantities!.coreflame!() as number) < 12) {
      battle.gainSkillPoints(1)
      ph.actions.skill!.use()
    }
    const before = battle.party.get('phainon').maxHp
    ph.actions.ultimate!.use()
    expect(ph.quantities!.transformed!()).toBe(true)
    return { before, after: battle.party.get('phainon').maxHp }
  }

  it('E4 with Talent 12 adds what E5 adds (297% of base HP, 140805 parameter 4 at Lv12); E4 at its own maximum adds less (270%)', () => {
    const e5 = transformedMaxHp(member(PHAINON, 5))
    const forced = transformedMaxHp(member(PHAINON, 4, { talent: 12 }))
    const e4 = transformedMaxHp(member(PHAINON, 4))
    same(forced.after - forced.before, e5.after - e5.before, 'Max HP added')
    // The added HP is (HP% from the Talent) x base HP: 2.70 / 2.97 of the E5 amount at E4's own Lv10.
    expect((e4.after - e4.before) / (e5.after - e5.before)).toBeCloseTo(2.7 / 2.97, 9)
  })
})

describe('locked major traces, through the kernel', () => {
  it('Herta without Efficiency (B1): her Skill on an enemy at >= 50% HP loses 25% of DMG% (Fribbels adds 20% + 25% there)', () => {
    const policy = [use('herta', 'skill')]
    const full = run([member(HERTA, 0)], policy, { cycles: 1 })
    const locked = run([member(HERTA, 0, {}, { major: [false, true, true] })], policy, { cycles: 1 })
    expect(byAbility(locked, 'herta', 'SKILL')).toBeLessThan(byAbility(full, 'herta', 'SKILL'))
    expect(byAbility(locked, 'herta', 'BASIC')).toBe(byAbility(full, 'herta', 'BASIC'))
  })

  it('Robin without Impromptu Flourish (B2) changes no Basic ATK (it is Follow-Up CRIT DMG only), Sunday has no Follow-Up', () => {
    const policy = [use('robin', 'ultimate'), use('robin', 'basic'), use('sunday', 'basic')]
    const full = run([member(ROBIN, 0), member(SUNDAY, 0)], policy, { energy: 1 })
    const locked = run([member(ROBIN, 0, {}, { major: [true, false, true] }), member(SUNDAY, 0)], policy, { energy: 1 })
    expect(locked.damageByMember.sunday).toBe(full.damageByMember.sunday)
  })
})
