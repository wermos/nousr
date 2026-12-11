import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import { memId } from '../../kits/trailblazerRemembrance'
import { planTeam, type RunOptions } from '../../run/run'
import { parseScenario } from '../../scenario/load'
import type { AccountScan, RuleFile, ScanRelic, ScenarioFile } from '../../scenario/types'
import type { BenchmarkBuild, DamageRequest, InjectedBuff, KernelTeammate, ScenarioKernel } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Victory In a Blink (21050) S5 worn by a Caelus (8007) Remembrance Trailblazer, through the real kernel (local fork 2026-12-11).
 * Game text, S5: "Increases the wearer's CRIT DMG by 24%. When the wearer's memosprite uses an ability on an ally target, increases the
 * DMG dealt by all ally targets by 16%, lasting for 3 turn(s)." Mem's "Lemme! Help You!" is such an ability (config Skill11: UseType
 * SelectEntity, TargetType FriendSelect), so after the first one Archer's hits carry the teammate switch `teamDmgBuff`, and that switch
 * is worth exactly DMG +16% (the same request with the switch off and DMG +16% injected prices the same). Before it, the switch is off.
 * The kernel is asked about 8007 (the alias keeps the member's own id, data/character-aliases.json).
 */

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

/** Relics of the reliquary_archiver fixture (Musketeer 4 + Inert Salsotto 2), moved onto `location`. */
function relicsOn(location: string): ScanRelic[] {
  const scan = JSON.parse(readFileSync(new URL('../../run/fixtures/scan-reliquary-archiver.json', import.meta.url), 'utf8')) as AccountScan
  return scan.relics.filter((r) => r.location === '1308').map((r) => ({ ...r, location }))
}

/** Caelus at E6 with Victory In a Blink S5 (the priced account's eidolon; its gear is not read here). */
const account = {
  source: 'reliquary_archiver',
  version: 4,
  characters: [{ id: '8007', eidolon: 6 }],
  light_cones: [{ id: '21050', superimposition: 5, location: '8007' }],
  relics: relicsOn('8007'),
} as AccountScan

/** Archer on standard relics (the sweep's build: src/kernel/fribbels/sweep.integration.test.ts). */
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
const scenario: ScenarioFile = {
  format: 'nousr-scenario',
  version: 1,
  game_version: '4.7',
  name: 'rmc 8007 victory in a blink',
  account: account as unknown as ScenarioFile['account'],
  battle: { mode: 'moc', cycles: 3, start: { energy: 0.5, skill_points: 3, techniques: true } },
  enemies: { profile: 'generic-moc', counts: [3], weaknesses: 'all' },
  teams: [{
    id: 'team',
    members: [
      { key: 'archer', character: '1015', eidolon: 1, light_cone: { id: '23056', superimposition: 1 }, relics: 'standard', levels: 'max' },
      { key: 'rmc', character: '8007', levels: 'max', kit_options: { support_target: 'archer' } },
    ],
    policy: [
      ult('archer'), ult('rmc'),
      { unit: 'archer', use: 'skill' }, { unit: 'archer', use: 'basic' },
      { unit: 'rmc', use: 'skill', when: [{ what: 'rmc.mem', is: false }] }, { unit: 'rmc', use: 'basic' },
    ] as RuleFile[],
  }],
}

type Entry = { kind: 'request', request: DamageRequest } | { kind: 'targeted', actor: string, target: string }

function run() {
  const log: Entry[] = []
  const recording: ScenarioKernel = {
    characterId: (id, v) => kernel.characterId(id, v),
    basicStats: (u, b) => kernel.basicStats(u, b),
    scanSource: (s) => kernel.scanSource(s),
    actionDamage: (request) => {
      log.push({ kind: 'request', request: structuredClone(request) })
      return kernel.actionDamage(request)
    },
  }
  const options: RunOptions = {
    kernel: recording,
    standardBuild: ({ member }) => {
      if (member.character !== '1015') throw new Error(`no build for ${member.character}`)
      return ARCHER
    },
  }
  const plan = planTeam(parseScenario(scenario), 'team', 3, options)
  const battle = new Battle(plan.setup)
  battle.timeline.bus.on('allyTargeted', ({ actor, target }) => log.push({ kind: 'targeted', actor, target }))
  const result = battle.run()
  return { log, result, plan }
}

const dmg = (value: number): InjectedBuff => ({ stat: 'DMG_PERCENT', value, target: 'self', label: 'calibration' })

describe('Victory In a Blink S5 on a Caelus (8007) Remembrance Trailblazer', () => {
  it("Lemme! Help You! turns on Archer's team DMG switch, worth DMG +16%; off before it", () => {
    const { log, result, plan } = run()
    expect(result.totalDamage).toBeGreaterThan(0)
    const rmc = plan.setup.members.find((m) => m.key === 'rmc')!
    expect(rmc.kit.characterId).toBe('8008')
    expect(rmc.kernel.unit).toMatchObject({ characterId: '8007', eidolon: 6, lightConeId: '21050', superimposition: 5 })

    const first = log.findIndex((e) => e.kind === 'targeted' && e.actor === memId('rmc'))
    expect(first).toBeGreaterThan(0)
    expect(log[first]).toEqual({ kind: 'targeted', actor: memId('rmc'), target: 'archer' })
    const archer = (from: number, to: number) =>
      log.slice(from, to).flatMap((e) => (e.kind === 'request' && e.request.attacker.characterId === '1015' ? [e.request] : []))
    const mate = (r: DamageRequest) => r.teammates.find((t) => t.characterId === '8007')!
    const before = archer(0, first)
    const after = archer(first, log.length)
    expect(before.length).toBeGreaterThan(0)
    expect(after.length).toBeGreaterThan(0)
    for (const r of before) expect(mate(r).lightConeConditionals).toEqual({ teamDmgBuff: false })
    // The first Archer request after it: the switch is on (3 of his turns; he acts right after, advanced 100%).
    const on = after[0]!
    expect(mate(on).lightConeConditionals).toEqual({ teamDmgBuff: true })

    // Worked number: the switch is DMG +16% (S5), the same request priced with the switch off and 0.16 injected.
    const off = (r: DamageRequest, extra: InjectedBuff[]): DamageRequest => ({
      ...r,
      teammates: r.teammates.map((t): KernelTeammate => (t.characterId === '8007' ? { ...t, lightConeConditionals: { teamDmgBuff: false } } : t)),
      injectedBuffs: [...(r.injectedBuffs ?? []), ...extra],
    })
    const priced = (r: DamageRequest) => kernel.actionDamage(r).damage
    const withSwitch = priced(on)
    const injected = priced(off(on, [dmg(0.16)]))
    const plain = priced(off(on, []))
    const value = (d: object, k: string) => (d as Record<string, number>)[k]!
    // His hits (Fribbels prices every ability per request); Break DMG takes no DMG% bonus, so it does not move.
    for (const k of ['BASIC', 'SKILL', 'ULT', 'FUA']) {
      const [a, b, c] = [withSwitch, injected, plain].map((d) => value(d, k))
      expect(a).toBeGreaterThan(0)
      expect(a / b).toBeCloseTo(1, 9)
      // A real gain over the switch off: (1 + B + 0.16) / (1 + B) for his own DMG bonus B (so between 1 and 1.16). Computed on this
      // request: 1.0934, B = 71.3%.
      expect(a / c).toBeGreaterThan(1)
      expect(a / c).toBeLessThan(1.16)
      expect(0.16 / (a / c - 1) - 1).toBeCloseTo(0.16 / (value(withSwitch, 'BASIC') / value(plain, 'BASIC') - 1) - 1, 6)
    }
    expect(value(withSwitch, 'BREAK')).toBe(value(plain, 'BREAK'))
  }, 120_000)
})
