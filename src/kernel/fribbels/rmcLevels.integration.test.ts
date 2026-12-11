import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { trailblazerRemembranceLevelled } from '../../kits/trailblazerRemembrance'
import { planTeam, runScenario, type RunOptions } from '../../run/run'
import { parseScenario } from '../../scenario/load'
import type { AccountScan, MemberFile, RuleFile, ScanRelic, ScenarioFile } from '../../scenario/types'
import type { BenchmarkBuild, DamageRequest, InjectedBuff, KernelBuild, KernelTeammate, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * The Remembrance Trailblazer's levels through the real kernel (local fork 2026-12-11).
 * - The scan path (reading SCAN-BASE): a Caelus 8007 at E6 whose scan says Skill 6 (base) and everything else at the tree's maximum
 *   (6 / 10 / 10 / 10, memosprite 6 / 6, every trace unlocked) is at Skill Lv8 of 12 and the maximum elsewhere; the kit takes the
 *   Skill's heal on Mem from the Lv8 row (52.5%, the Lv12 66%) and nothing else moves; no `levels-not-modelled` warning. A fully built
 *   scan runs the same battle, number for number, as `"levels": "max"`.
 * - K15a: the two differences the kit injects are what Fribbels' own switch gives at the member's level. Team CRIT DMG at Memosprite
 *   Talent Lv1 (E0): Fribbels' switch (12% x Mem's CRIT DMG + 24%) plus the injected (6% - 12%) x 150% + (12% - 24%) = -21% prices the
 *   same as the switch off and the Lv1 value 6% x 150% + 12% = 21% injected. Mem's Support at Memosprite Skill Lv1: Fribbels' 28% plus
 *   the injected 18% - 28% = -10% prices the same as the switch off and 18% injected.
 */

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

function relicsOn(location: string): ScanRelic[] {
  const scan = JSON.parse(readFileSync(new URL('../../run/fixtures/scan-reliquary-archiver.json', import.meta.url), 'utf8')) as AccountScan
  return scan.relics.filter((r) => r.location === '1308').map((r) => ({ ...r, location }))
}
const TRACES = Object.fromEntries([...['ability_1', 'ability_2', 'ability_3'], ...Array.from({ length: 10 }, (_, i) => `stat_${i + 1}`), 'special'].map((k) => [k, true]))
const account = (skill: number): AccountScan => ({
  source: 'reliquary_archiver',
  version: 4,
  characters: [{ id: '8007', eidolon: 6, skills: { basic: 6, skill, ult: 10, talent: 10 }, memosprite: { skill: 6, talent: 6 }, traces: TRACES }],
  light_cones: [{ id: '22006', superimposition: 3, location: '8007' }],
  relics: relicsOn('8007'),
} as unknown as AccountScan)

const ARCHER: BenchmarkBuild = {
  relicSet1: Sets.GeniusOfBrilliantStars,
  relicSet2: Sets.GeniusOfBrilliantStars,
  ornamentSet: Sets.TengokuLivestream,
  body: Stats.CR,
  feet: Stats.SPD,
  planarSphere: Stats.Quantum_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.CR]: 10, [Stats.CD]: 12, [Stats.ATK_P]: 2 },
}
const ult = (unit: string): RuleFile => ({ unit, use: 'ultimate' })
function scenario(skill: number, levels?: MemberFile['levels']): ScenarioFile {
  return {
    format: 'nousr-scenario',
    version: 1,
    game_version: '4.7',
    name: 'rmc levels',
    account: account(skill) as unknown as ScenarioFile['account'],
    battle: { mode: 'moc', cycles: 3, start: { energy: 0.5, skill_points: 3, techniques: true } },
    enemies: { profile: 'generic-moc', counts: [3], weaknesses: 'all' },
    teams: [{
      id: 'team',
      members: [
        { key: 'archer', character: '1015', eidolon: 1, light_cone: { id: '23056', superimposition: 1 }, relics: 'standard', levels: 'max' },
        { key: 'rmc', character: '8007', kit_options: { support_target: 'archer' }, ...(levels !== undefined && { levels }) },
      ],
      policy: [
        ult('archer'), ult('rmc'),
        { unit: 'archer', use: 'skill' }, { unit: 'archer', use: 'basic' },
        { unit: 'rmc', use: 'skill', when: [{ what: 'rmc.mem', is: false }] }, { unit: 'rmc', use: 'basic' },
      ] as RuleFile[],
    }],
  }
}
const options = (): RunOptions => ({
  kernel,
  standardBuild: ({ member }) => {
    if (member.character !== '1015') throw new Error(`no build for ${member.character}`)
    return ARCHER
  },
})

describe('a Caelus 8007 at E6 read from the scan', () => {
  it('Skill at base 6 is Lv8 of 12: the heal on Mem 52.5%, the rest at the maximum, no warning', () => {
    const plan = planTeam(parseScenario(scenario(6)), 'team', 3, options())
    const rmc = plan.setup.members.find((m) => m.key === 'rmc')!
    expect(rmc.levels!.level('skill')).toBe(8)
    expect(rmc.levels!.max('skill')).toBe(12)
    for (const k of ['basic', 'ult', 'talent', 'memo_skill', 'memo_talent'] as const) expect(rmc.levels!.below(k)).toBe(false)
    expect(rmc.levels!.special()).toBe(true)
    const s = trailblazerRemembranceLevelled(6, rmc.levels!)
    expect(s.skillHeal).toBe(0.525)
    expect({ ...s, skillHeal: 0.66 }).toEqual(trailblazerRemembranceLevelled(6, planTeam(parseScenario(scenario(6, 'max')), 'team', 3, options()).setup.members[1]!.levels!))
    expect(plan.warnings.filter((w) => w.code === 'levels-not-modelled')).toEqual([])
  }, 120_000)

  it('a fully built scan (6 / 10 / 10 / 10, 6 / 6, base levels) runs the same battle as "levels": "max"', () => {
    const scanned = runScenario(parseScenario(scenario(10)), options())
    const max = runScenario(parseScenario(scenario(10, 'max')), options())
    expect(scanned[0]!.result.totalDamage).toBeGreaterThan(0)
    expect(JSON.stringify(scanned.map((r) => r.result))).toBe(JSON.stringify(max.map((r) => r.result)))
  }, 120_000)
})

describe('K15a: the injected differences equal Fribbels\' own switch at the member\'s level', () => {
  const build: KernelBuild = ARCHER
  const archer: KernelUnit = { characterId: '1015', eidolon: 0, lightConeId: '23056', superimposition: 1 }
  const tb = (characterConditionals: Record<string, unknown>): KernelTeammate =>
    ({ characterId: '8007', eidolon: 0, lightConeId: '22006', superimposition: 1, characterConditionals } as unknown as KernelTeammate)
  const price = (teammate: KernelTeammate, injectedBuffs: InjectedBuff[]) =>
    kernel.actionDamage({ attacker: archer, build, teammates: [teammate], injectedBuffs } as DamageRequest).damage
  const buff = (stat: InjectedBuff['stat'], value: number): InjectedBuff => ({ stat, value, target: 'team', label: 'calibration' })
  const near = (a: Record<string, number>, b: Record<string, number>) => {
    for (const k of ['BASIC', 'SKILL', 'ULT', 'FUA']) {
      expect(a[k]!).toBeGreaterThan(0)
      expect(a[k]! / b[k]!).toBeCloseTo(1, 9)
    }
  }
  const off = { teamCdBuff: false, memsSupport: false, energyTrueDmgValue: false, e1CrBuff: false, e4TrueDmgBoost: false }

  it('team CRIT DMG at Memosprite Talent Lv1: switch + (-21%) = switch off + 21%', () => {
    const withSwitch = price(tb({ ...off, teamCdBuff: true, memCDValue: 1.5 }), [buff('CRIT_DMG', -0.21)])
    const lv1 = price(tb(off), [buff('CRIT_DMG', 0.06 * 1.5 + 0.12)])
    near(withSwitch as Record<string, number>, lv1 as Record<string, number>)
    // And the switch alone is the maximum's 12% x 150% + 24% = 42%.
    near(price(tb({ ...off, teamCdBuff: true, memCDValue: 1.5 }), []) as Record<string, number>, price(tb(off), [buff('CRIT_DMG', 0.42)]) as Record<string, number>)
  }, 60_000)

  it("Mem's Support at Memosprite Skill Lv1: switch + (-10%) = switch off + 18%", () => {
    const withSwitch = price(tb({ ...off, memsSupport: true }), [buff('TRUE_DMG', -0.1)])
    const lv1 = price(tb(off), [buff('TRUE_DMG', 0.18)])
    near(withSwitch as Record<string, number>, lv1 as Record<string, number>)
    near(price(tb({ ...off, memsSupport: true }), []) as Record<string, number>, price(tb(off), [buff('TRUE_DMG', 0.28)]) as Record<string, number>)
  }, 60_000)
})
