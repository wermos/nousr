import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { Acheron } from '../../kits/acheron'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

const build: KernelBuild = {
  relicSet1: Sets.PioneerDiverOfDeadWaters,
  relicSet2: Sets.PioneerDiverOfDeadWaters,
  ornamentSet: Sets.IzumoGenseiAndTakamaDivineRealm,
  body: Stats.CD,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 10, [Stats.CD]: 10 },
}
const unit = { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }
const profile = loadEnemyProfile('generic-moc')

/** The request the battle runner sends for solo Acheron against one generic enemy. */
const request = (conditionals: Record<string, number | boolean>): DamageRequest => ({
  attacker: {
    ...unit,
    characterConditionals: {
      crimsonKnotStacks: 0,
      stygianResurgeHitsOnTarget: 0,
      thunderCoreStacks: 0,
      nihilityTeammatesBuff: true,
      e1EnemyDebuffed: false,
      e4UltVulnerability: true,
      e6UltBuffs: true,
      ...conditionals,
    },
  },
  teammates: [],
  build,
  enemy: { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

describe('Acheron through the real kernel', () => {
  it('each ability is one Fribbels hit, and its damage is proportional to the multiple Fribbels reports for it', () => {
    const bare = kernel.actionDamage(request({ thunderCoreStacks: 3 })).hits.ULT!
    const full = kernel.actionDamage(request({ thunderCoreStacks: 3, crimsonKnotStacks: 9, stygianResurgeHitsOnTarget: 6 })).hits.ULT!
    expect(bare).toHaveLength(1)
    expect(full).toHaveLength(1)
    // Three Rainblades, three detonations, Stygian Resurge; then 9 more knots and 6 Thunder Core hits.
    expect(bare[0]!.scaling).toBeCloseTo(3 * 0.24 + 3 * 0.15 + 1.2, 12)
    expect(full[0]!.scaling).toBeCloseTo(3 * 0.24 + 3 * 0.15 + 0.15 * 9 + 1.2 + 6 * 0.25, 12)
    expect(full[0]!.damage / full[0]!.scaling!).toBeCloseTo(bare[0]!.damage / bare[0]!.scaling!, 6)
  })

  it("the hit list adds up to Fribbels' own number for every ability", () => {
    const result = kernel.actionDamage(request({}))
    // Break damage comes from toughness, not from a multiple of a stat, so it has no scaling to price by.
    expect(result.hits.BREAK!.map((h) => h.scaling)).toEqual([undefined])
    for (const [ability, hits] of Object.entries(result.hits)) {
      if (ability === 'BREAK' || hits.length === 0) continue
      expect(hits.reduce((sum, h) => sum + h.damage, 0), ability).toBeCloseTo(result.damage[ability]!, 6)
    }
  })

  it('each damage hit carries the CRIT Rate and CRIT DMG it was priced with (for crit draws); Break has none', () => {
    const base = kernel.actionDamage(request({}))
    const moreCrit = kernel.actionDamage({ ...request({}), build: { ...build, substatRolls: { ...build.substatRolls, [Stats.CR]: 15 } } })
    expect(base.hits.BREAK![0]!.crit).toBeUndefined()
    const c1 = base.hits.BASIC![0]!.crit!
    const c2 = moreCrit.hits.BASIC![0]!.crit!
    expect(c1.rate).toBeGreaterThan(0)
    expect(c2.rate).toBeGreaterThan(c1.rate)
    expect(c2.dmg).toBeCloseTo(c1.dmg, 12)
    // Only CRIT Rate changed, so the expected damage moves by the ratio of expected crit multipliers rate (1 + dmg) + 1 - rate.
    const m = (c: { rate: number, dmg: number }) => c.rate * (1 + c.dmg) + 1 - c.rate
    expect(moreCrit.hits.BASIC![0]!.damage / base.hits.BASIC![0]!.damage).toBeCloseTo(m(c2) / m(c1), 9)
  })

  it('a solo battle: the Skill matches Fribbels, and the Ultimate sits between no Thunder Core and full Thunder Core', () => {
    const battle = new Battle({
      members: [{
        key: 'acheron',
        kit: Acheron,
        eidolon: 0,
        affinitiveEidolon: false,
        stats: { maxHp: 1_000_000, def: 1000, baseSpd: 101 },
        kernel: { unit, build },
      }],
      policy: [
        { unit: 'acheron', use: 'ultimate', when: [] },
        { unit: 'acheron', use: 'skill', when: [] },
        { unit: 'acheron', use: 'basic', when: [] },
      ],
      profile,
      enemyCount: 1,
      weaknesses: 'all',
      cycles: 5,
      start: { energy: 0.5, skillPoints: 3, techniques: true },
      kernel,
    })
    const dealt: EngineEvents['damageDealt'][] = []
    battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
    const result = battle.run()

    expect(result.actions.map((a) => a.action)).toEqual(['skill', 'skill', 'skill', 'basic', 'skill', 'ultimate'])

    const firstSkill = dealt.find((d) => d.ability === 'SKILL')!
    expect(firstSkill.damage).toBeCloseTo(kernel.actionDamage(request({})).damage.SKILL!, 6)

    const ultimate = dealt.filter((d) => d.ability === 'ULT').reduce((sum, d) => sum + d.damage, 0)
    const fribbels = (thunderCoreStacks: number) =>
      kernel.actionDamage(request({ thunderCoreStacks, crimsonKnotStacks: 9, stygianResurgeHitsOnTarget: 6 })).damage.ULT!
    expect(ultimate).toBeGreaterThan(fribbels(0))
    expect(ultimate).toBeLessThan(fribbels(3))

    expect(result.totalDamage).toBeGreaterThan(0)
    expect(result.downed).toEqual([])
  })
})

// Review #7 (2026-12-10): the Technique's wave-start hit is AttackType Maze with the plain SkillMaze 200% (no Abyss ratio in its
// DamagePercentage), so the kit prices it on her Basic ATK request with `nihilityTeammatesBuff` (and `e6UltBuffs`) off. With buffed Silver
// Wolf and buffed Welt beside her, The Abyss is x1.60 (Trace PointB2 param 1; Fribbels `nihilityTeammateScaling` at 2 Nihility
// teammates), so the Technique's rate per 100% ATK is the Basic ATK's / 1.60.
describe('Acheron\'s Technique hit through the real kernel (review #7)', () => {
  it('The Abyss (x1.60 with two Nihility teammates) is on her Basic ATK and off for the Technique hit', () => {
    const withTeam = (nihilityTeammatesBuff: boolean): DamageRequest => ({
      ...request({ nihilityTeammatesBuff }),
      teammates: [
        { characterId: '1006b1', lightConeId: '21001', eidolon: 0, superimposition: 5 },
        { characterId: '1004b1', lightConeId: '23004', eidolon: 0, superimposition: 1 },
      ],
    })
    const rate = (r: DamageRequest) => {
      const hit = kernel.actionDamage(r).hits.BASIC![0]!
      return hit.damage / hit.scaling!
    }
    expect(rate(withTeam(true)) / rate(withTeam(false))).toBeCloseTo(1.6, 9)
  })
})
