import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { repoPath } from '../../paths'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { characterOptionMapping } from '../../../vendor/hsr-optimizer/src/lib/conditionals/resolver/characterConditionalsResolver'
import gameData from '../../../vendor/hsr-optimizer/src/data/game_data.json' with { type: 'json' }
import { CHARACTER_ALIASES } from '../../kits/characterAliases'
import { buildResult } from '../../result/build'
import { planTeam, runScenario, type RunOptions } from '../../run/run'
import { parseScenario } from '../../scenario/load'
import type { AccountScan, MemberFile, RuleFile, ScanRelic, ScenarioFile } from '../../scenario/types'
import type { BenchmarkBuild, ScenarioKernel } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Caelus as Stelle through the real kernel (characterAliases.ts, local fork 2026-12-10). What these pin (Computed, Fribbels at the
 * pinned commit):
 * - Fribbels' own data for each alias pair is the same once ids are written as one: base stats, trace totals, the trace tree
 *   (ids 8007201.. vs 8008201..), path, element, max energy; and both ids map to the same conditionals function
 *   (TrailblazerRemembrance.ts / TrailblazerElation.ts: one `conditionals` for the Caelus and the Stelle config).
 * - Both ways: a team whose Trailblazer is the account's 8007 (eidolon 2, Fly Into a Pink Tomorrow S3, 6 scanned relics) gives the
 *   same battle, number for number, as the same account under 8008; the kernel is asked about 8007 (never 8008), the kit is
 *   Stelle's, and the result names the member 8007. The same for 8009 / 8010 in the Elation team.
 */

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

describe("Fribbels' data for each alias pair", () => {
  type Character = Record<string, unknown>
  const chars = (gameData as unknown as { characters: Record<string, Character> }).characters
  const oneId = (x: unknown, caelus: string, stelle: string): unknown =>
    JSON.parse(JSON.stringify(x).replace(new RegExp(`"(${caelus}|${stelle})(\\d*)"`, 'g'), '"T$2"'))

  it.each([...CHARACTER_ALIASES])('%s and %s are the same character apart from their ids', (caelus, stelle) => {
    expect(chars[caelus]).toBeDefined()
    expect(oneId(chars[caelus], caelus, stelle)).toEqual(oneId(chars[stelle], caelus, stelle))
    // The tree ids really are each character's own (what a level table's locked traces must name).
    expect(JSON.stringify(chars[caelus]!.traceTree)).toContain(`"${caelus}201"`)
    expect(characterOptionMapping[caelus as keyof typeof characterOptionMapping])
      .toBe(characterOptionMapping[stelle as keyof typeof characterOptionMapping])
  })
})

/** Relics of the reliquary_archiver fixture (Musketeer 4 + Inert Salsotto 2), moved onto `location`. */
function relicsOn(location: string): ScanRelic[] {
  const scan = JSON.parse(readFileSync(new URL('../../run/fixtures/scan-reliquary-archiver.json', import.meta.url), 'utf8')) as AccountScan
  return scan.relics.filter((r) => r.location === '1308').map((r) => ({ ...r, location }))
}

function account(id: string, lightCone: string): AccountScan {
  return {
    source: 'reliquary_archiver',
    version: 4,
    characters: [{ id, eidolon: 2 }],
    light_cones: [{ id: lightCone, superimposition: 3, location: id }],
    relics: relicsOn(id),
  } as AccountScan
}

const build = (set: string, ornament: string, body: string, feet: string, sphere: string, rope: string, rolls: Record<string, number>): BenchmarkBuild =>
  ({ relicSet1: set, relicSet2: set, ornamentSet: ornament, body, feet, planarSphere: sphere, linkRope: rope, substatRolls: rolls })
const S = Stats
/** Builds for the members on standard relics (sets and stats as the sweep's: src/kernel/fribbels/sweep.integration.test.ts). */
const BUILDS: Record<string, BenchmarkBuild> = {
  1015: build(Sets.GeniusOfBrilliantStars, Sets.TengokuLivestream, S.CR, S.SPD, S.Quantum_DMG, S.ATK_P, { [S.CR]: 10, [S.CD]: 12, [S.ATK_P]: 2 }),
  1502: build(Sets.DivinerOfDistantReach, Sets.SprightlyVonwacq, S.CD, S.SPD, S.HP_P, S.ERR, { [S.CD]: 10, [S.SPD]: 12, [S.HP_P]: 2 }),
  1503: build(Sets.DivinerOfDistantReach, Sets.SprightlyVonwacq, S.CD, S.SPD, S.HP_P, S.ERR, { [S.CD]: 10, [S.SPD]: 12, [S.HP_P]: 2 }),
  1506: build(Sets.EverGloriousMagicalGirl, Sets.TengokuLivestream, S.CR, S.SPD, S.Quantum_DMG, S.ATK_P, { [S.CR]: 10, [S.CD]: 12, [S.SPD]: 2 }),
}

const m = (key: string, character: string, lc: string, s: number, more: Partial<MemberFile> = {}): MemberFile =>
  ({ key, character, eidolon: 0, light_cone: { id: lc, superimposition: s }, relics: 'standard', levels: 'max', ...more })
const ult = (unit: string, extra: Partial<RuleFile> = {}): RuleFile => ({ unit, use: 'ultimate', ...extra })
const basic = (unit: string): RuleFile => ({ unit, use: 'basic' })
const sp = (min: number) => ({ what: 'team.skill_points', min })

/** The Trailblazer member takes eidolon, light cone and relics from the account (none given here). */
const trailblazer = (key: string, id: string, more: Partial<MemberFile> = {}): MemberFile => ({ key, character: id, ...more })

function scenario(id: string, lightCone: string, team: (tb: MemberFile) => { members: MemberFile[], policy: RuleFile[] }, tb: MemberFile): ScenarioFile {
  return {
    format: 'nousr-scenario',
    version: 1,
    game_version: '4.7',
    name: `alias ${id}`,
    account: account(id, lightCone) as unknown as ScenarioFile['account'],
    battle: { mode: 'moc', cycles: 3, start: { energy: 0.5, skill_points: 3, techniques: true } },
    enemies: { profile: 'generic-moc', counts: [3], weaknesses: 'all' },
    teams: [{ id: 'team', ...team(tb) }],
  }
}

const rmcTeam = (tb: MemberFile) => ({
  members: [m('archer', '1015', '23056', 1, { eidolon: 1 }), tb],
  policy: [
    ult('archer'), ult('rmc'),
    { unit: 'archer', use: 'skill' }, basic('archer'),
    { unit: 'rmc', use: 'skill', when: [{ what: 'rmc.mem', is: false }] }, basic('rmc'),
  ] as RuleFile[],
})
const emcTeam = (tb: MemberFile) => ({ // framework elation_emc, as in the sweep
  members: [tb, m('yaoguang', '1502', '23054', 1), m('pearl', '1503', '21064', 5, { kit_options: { technique_target: 'sw' } }), m('sw', '1506', '23057', 1)],
  policy: [
    ult('yaoguang'), ult('sw'), ult('emc', { target: 'sw' }), ult('pearl', { target: 'sw' }),
    { unit: 'sw', use: 'basic', when: [{ what: 'sw.godmode', is: true }] },
    { unit: 'sw', use: 'skill', when: [sp(2)] }, basic('sw'),
    { unit: 'yaoguang', use: 'skill', when: [{ what: 'yaoguang.zone_active', is: false }] }, basic('yaoguang'),
    { unit: 'pearl', use: 'basic', when: [{ what: 'pearl.deep_learning', is: true }] },
    { unit: 'pearl', use: 'skill', when: [{ what: 'pearl.certified_banger', max: 20 }, sp(4)] }, basic('pearl'),
    { unit: 'emc', use: 'skill', when: [sp(1)] }, basic('emc'),
  ] as RuleFile[],
})

/** A kernel that records which character every damage request is for. */
function recording(): { kernel: ScenarioKernel, attackers: Set<string> } {
  const attackers = new Set<string>()
  return {
    attackers,
    kernel: {
      characterId: (id, v) => kernel.characterId(id, v),
      basicStats: (u, b) => kernel.basicStats(u, b),
      scanSource: (s) => kernel.scanSource(s),
      actionDamage: (request) => {
        attackers.add(request.attacker.characterId)
        return kernel.actionDamage(request)
      },
    },
  }
}

describe.each([
  { caelus: '8007', stelle: '8008', key: 'rmc', lightCone: '22006', team: rmcTeam, more: { kit_options: { support_target: 'archer' } } },
  { caelus: '8009', stelle: '8010', key: 'emc', lightCone: '24006', team: emcTeam, more: {} },
])('a team with the account\'s $caelus', ({ caelus, stelle, key, lightCone, team, more }) => {
  const run = (id: string) => {
    const rec = recording()
    const options: RunOptions = {
      kernel: rec.kernel,
      standardBuild: ({ member }) => {
        const found = BUILDS[member.character]
        if (!found) throw new Error(`no build for ${member.character}`)
        return found
      },
    }
    const file = scenario(id, lightCone, team, trailblazer(key, id, more))
    const parsed = parseScenario(file)
    const runs = runScenario(parsed, options)
    const plan = planTeam(parsed, 'team', 3, options)
    return { file, parsed, runs, plan, attackers: rec.attackers, options }
  }

  it(`runs ${stelle}'s kit on ${caelus}'s own account entry, and gives the same battle as ${stelle}`, () => {
    const a = run(caelus)
    const b = run(stelle)
    const tbA = a.plan.setup.members.find((x) => x.key === key)!
    expect(tbA.kit.characterId).toBe(stelle)
    expect(tbA.kernel.unit).toMatchObject({ characterId: caelus, eidolon: 2, lightConeId: lightCone, superimposition: 3 })
    expect(tbA.kernel.build).toBeDefined()
    expect(a.attackers.has(caelus)).toBe(true)
    expect(a.attackers.has(stelle)).toBe(false)
    expect(b.attackers.has(stelle)).toBe(true)
    // Number for number: the same battle, warnings and member stats.
    expect(a.runs[0]!.result.totalDamage).toBeGreaterThan(0)
    expect(JSON.stringify(a.runs)).toBe(JSON.stringify(b.runs))

    const result = buildResult({
      runs: a.runs,
      scenario: a.parsed,
      content: a.file as unknown as Record<string, unknown>,
      scenarioPath: 'alias.scenario.json',
      scenarioSha256: 'a'.repeat(64),
      generator: { nousr: '0.0.0', nousr_commit: null, kernel: 'test' },
    })
    expect(result.teams[0]!.members.find((x) => x.key === key)).toMatchObject({ character: caelus, eidolon: 2, light_cone: { id: lightCone, superimposition: 3 }, relics: 'equipped' })
  }, 120_000)
})

// Below the maximum (data/levels/8007..8010.json, local fork 2026-12-11): each id reads its own table, so the kernel is told to drop the
// member's own trace nodes (Fribbels' ids are per character: 8007208.., never 8008208..). Locked here: B3 and S8..S10 (S8 needs B3, S9
// needs S8, S10 needs S9; nothing needs S10), Skill Lv9 of 10. The Remembrance kit follows both (no warning), the Elation kit B3 only. Worked numbers from the tables (= Fribbels' trace tree): Remembrance S10
// CRIT DMG 10.7%, S8 ATK 6%, S9 HP 8%; Elation S8 CRIT DMG 8%, S9 CRIT Rate 5.3%, S10 ATK 8%.
describe.each([
  { caelus: '8007', stelle: '8008', key: 'rmc', lc: '22006', drops: { CD: 0.107 }, warned: [] },
  { caelus: '8009', stelle: '8010', key: 'emc', lc: '24006', drops: { CD: 0.08, CR: 0.053 }, warned: ['skill level 9 of 10'] },
])('a Trailblazer $caelus / $stelle below the maximum', ({ caelus, stelle, key, lc, drops, warned }) => {
  const below = { base: 'max' as const, abilities: { skill: 9 }, traces: { major: [true, true, false], minor: { locked: [8, 9, 10] } } }
  const plan = (id: string, levels: MemberFile['levels']) => {
    const s = scenario(id, lc, (tb) => ({ members: [tb], policy: [ult(key), basic(key)] }), m(key, id, lc, 1, { levels }))
    delete s.account
    return planTeam(parseScenario(s), 'team', 3, { kernel, standardBuild: () => BUILDS[1015]! })
  }

  it(`locks ${caelus}'s own trace ids, as ${stelle}'s are locked for ${stelle}; the same stats; warns for what the kit does not follow`, () => {
    for (const id of [caelus, stelle]) {
      const p = plan(id, below)
      const unit = p.setup.members[0]!.kernel.unit
      expect(unit.characterId).toBe(id)
      expect(unit.deactivatedTraces).toEqual([`${id}208`, `${id}209`, `${id}210`])
      const warnings = p.warnings.filter((w) => w.code === 'levels-not-modelled')
      expect(warnings.map((w) => w.message.split('.')[0])).toEqual(warned)
      const full = plan(id, 'max')
      expect(full.setup.members[0]!.kernel.unit.deactivatedTraces).toBeUndefined()
      expect(full.warnings.filter((w) => w.code.startsWith('levels-'))).toEqual([])
      const lower = kernel.basicStats(unit, p.setup.members[0]!.kernel.build!)
      const top = kernel.basicStats(full.setup.members[0]!.kernel.unit, full.setup.members[0]!.kernel.build!)
      for (const [stat, value] of Object.entries(drops)) expect(top[stat as 'CD'] - lower[stat as 'CD']).toBeCloseTo(value, 6)
    }
    const a = plan(caelus, below).setup.members[0]!
    const b = plan(stelle, below).setup.members[0]!
    expect(kernel.basicStats(a.kernel.unit, a.kernel.build!)).toEqual(kernel.basicStats(b.kernel.unit, b.kernel.build!))
  }, 60_000)
})

describe('a standard build', () => {
  it("for 8008 serves a member 8007 on standard relics (Stelle's file, the member's own unit)", () => {
    // A standard-build folder with one file, for 8008 (the sets and stats of data/standard-builds/1401.json: any valid file does).
    const dir = mkdtempSync(join(tmpdir(), 'nousr-alias-std-'))
    const file = JSON.parse(readFileSync(repoPath('data/standard-builds/1401.json'), 'utf8')) as Record<string, unknown>
    writeFileSync(join(dir, '8008.json'), JSON.stringify({ ...file, $schema: undefined, character: '8008', name: 'Trailblazer (Remembrance)' }))
    const solo = (id: string) => {
      const s = scenario(id, '22006', (tb) => ({ members: [tb], policy: [ult('rmc'), basic('rmc')] }), m('rmc', id, '22006', 3, { eidolon: 2 }))
      delete s.account
      return planTeam(parseScenario(s), 'team', 3, { kernel, standardBuildDir: dir })
    }
    const caelus = solo('8007')
    const stelle = solo('8008')
    expect(caelus.setup.members[0]!.kernel.unit.characterId).toBe('8007')
    expect(caelus.setup.members[0]!.kernel.build).toEqual(stelle.setup.members[0]!.kernel.build)
    expect(caelus.standardBuilds).toEqual(stelle.standardBuilds)
    expect(caelus.standardBuilds).toHaveLength(1)
  }, 60_000)
})
