// Caelus runs as Stelle (characterAliases.ts, local fork 2026-12-10). Unit level: the committed alias file, the lookups that follow
// it (kit, kit-options schema, standard build) and the ones that must not (account entry, level tables), and the loader's refusals.
// The run through the real kernel, both ways, is src/kernel/fribbels/characterAlias.integration.test.ts.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { repoPath } from '../paths'
import { parseScenario, ScenarioError } from '../scenario/load'
import { defaultKitOptions, KIT_OPTION_SCHEMAS, resolveKitOptions } from '../scenario/kitOptions'
import type { AccountScan, ScanRelic, ScenarioFile } from '../scenario/types'
import { scenarioFile } from '../result/testing'
import { CHARACTER_ALIASES, CHARACTER_ALIAS_FILE, kitCharacter, loadCharacterAliases } from './characterAliases'
import { KITS, kitFor } from './index'
import { TrailblazerElation } from './trailblazerElation'
import { TrailblazerRemembrance } from './trailblazerRemembrance'

interface Pair { character: string, as: string, same: boolean, difference_count: number, animation_differences: string[], outside_rows: string[] }
const committed = JSON.parse(readFileSync(CHARACTER_ALIAS_FILE, 'utf8')) as { game_data_commit: string, pairs: Pair[] }

describe('data/character-aliases.json (tools/gamedata/character-aliases.mjs at datamine 957e082)', () => {
  it('pairs every Caelus id with the Stelle id of the same Path, and only 8007 and 8009 are the same in every number read', () => {
    // AvatarConfig: playerboy / playergirl (Destruction 8001/8002), 2 (Preservation), 3 (Harmony), 4 (Remembrance), 5 (Elation).
    expect(committed.game_data_commit).toBe('957e082a26122ad5a9f41d7b7746a363c7fcef25')
    expect(committed.pairs.map((p) => [p.character, p.as, p.same])).toEqual([
      ['8001', '8002', false], ['8003', '8004', false], ['8005', '8006', false], ['8007', '8008', true], ['8009', '8010', true],
    ])
    expect([...CHARACTER_ALIASES]).toEqual([['8007', '8008'], ['8009', '8010']])
  })

  it('lists what it found but does not block: one Basic ATK animation time for 8007, and Cyrene\'s link row naming 8007 only', () => {
    const rmc = committed.pairs.find((p) => p.character === '8007')!
    expect(rmc.difference_count).toBe(0)
    // Avatar_PlayerBoy_30 / PlayerGirl_30 Skill01_Phase02, WaitAnimState "Skill01": 0.464 vs 0.459 of the animation.
    expect(rmc.animation_differences).toEqual([
      'ability Avatar_PlayerGirl_30_Skill01_Phase02.OnStart[0].NormalizedTimeEnd.FixedValue.Value: 0.464 != 0.459',
    ])
    expect(rmc.outside_rows).toEqual(['AvatarServantSkillLink skill 1141513 -> 8007'])
  })
})

describe('kitCharacter and kitFor', () => {
  it('gives the Stelle id for a Caelus alias and the id itself otherwise', () => {
    expect(kitCharacter('8007')).toBe('8008')
    expect(kitCharacter('8009')).toBe('8010')
    expect(kitCharacter('8008')).toBe('8008')
    expect(kitCharacter('1015')).toBe('1015')
    expect(kitCharacter('8001')).toBe('8001') // not the same in the data: no alias
  })

  it("runs Stelle's kit for Caelus, both ways", () => {
    expect(kitFor('8007')).toBe(TrailblazerRemembrance)
    expect(kitFor('8008')).toBe(TrailblazerRemembrance)
    expect(kitFor('8009')).toBe(TrailblazerElation)
    expect(kitFor('8010')).toBe(TrailblazerElation)
    // With options the configured kit: the same registry entry for both ids.
    expect(kitFor('8007', KITS, { support_target: 'archer' }).characterId).toBe('8008')
  })

  it('names the alias when the target has no kit, and refuses a pair that is not an alias', () => {
    expect(() => kitFor('8007', new Map())).toThrow(/^No kit for character 8007 \(an alias of 8008\)\. Kits that exist: \(none\)$/)
    expect(() => kitFor('8001')).toThrow(/^No kit for character 8001\. Kits that exist:/)
    expect(() => kitFor('8007', KITS, undefined, new Map())).toThrow(/^No kit for character 8007\. /)
  })

  it("Caelus has nothing of his own an alias could hide: no kit, kit-options schema or standard build under his ids", () => {
    for (const [caelus, stelle] of CHARACTER_ALIASES) {
      expect(KITS.has(caelus)).toBe(false)
      expect(KIT_OPTION_SCHEMAS.has(caelus)).toBe(false)
      expect(existsSync(repoPath('data/standard-builds', `${caelus}.json`))).toBe(false)
      // Level tables are per id (their trace ids are the character's own): both ids or neither.
      for (const suffix of ['', '_v1']) {
        expect(existsSync(repoPath('data/levels', `${caelus}${suffix}.json`)), `${caelus}${suffix} vs ${stelle}${suffix}`)
          .toBe(existsSync(repoPath('data/levels', `${stelle}${suffix}.json`)))
      }
    }
  })
})

describe('kit options for a Caelus member', () => {
  const team = new Set(['rmc', 'archer'])
  it("are checked and defaulted by Stelle's schema", () => {
    expect(defaultKitOptions('8007')).toEqual(defaultKitOptions('8008'))
    expect(defaultKitOptions('8007')).toBeDefined()
    const problems: string[] = []
    expect(resolveKitOptions('8007', { support_target: 'archer' }, team, 'rmc', 'at', problems)).toEqual(
      resolveKitOptions('8008', { support_target: 'archer' }, team, 'rmc', 'at', []),
    )
    expect(problems).toEqual([])
    resolveKitOptions('8007', { support_target: 'nobody' }, team, 'rmc', 'at', problems)
    expect(problems).toEqual(['at: kit_options.support_target is "nobody", which is not a member key of this team'])
  })

  it('a character without an alias or a schema still takes none', () => {
    const problems: string[] = []
    resolveKitOptions('8001', { x: 1 }, team, 'rmc', 'at', problems)
    expect(problems).toEqual(['at: kit_options given, but character 8001 takes none (no schema/kit-options/8001.schema.json)'])
  })
})

describe('a scenario member "8007"', () => {
  const relic = (location: string, uid: string): ScanRelic => ({
    set_id: '102', slot: 'Head', rarity: 5, level: 15, mainstat: 'HP', substats: [{ key: 'SPD', value: 4 }], location, _uid: uid,
  })
  // An account holding both, with different eidolons, light cones and relics, so taking the wrong entry shows.
  const account: AccountScan = {
    source: 'reliquary_archiver',
    version: 4,
    characters: [{ id: '8007', eidolon: 2 }, { id: '8008', eidolon: 6 }],
    light_cones: [{ id: '22006', superimposition: 3, location: '8007' }, { id: '21050', superimposition: 5, location: '8008' }],
    relics: [relic('8007', 'caelus-head'), relic('8008', 'stelle-head')],
  } as AccountScan
  const file = (characters: string[]): ScenarioFile => ({
    ...scenarioFile(),
    account: account as unknown as ScenarioFile['account'],
    teams: [{
      id: 'tb',
      members: characters.map((character, i) => ({ key: `m${i}`, character })),
      policy: characters.map((_, i) => ({ unit: `m${i}`, use: 'basic' })),
    }],
  })

  it("takes the account's own 8007 entry: eidolon, light cone, relics; and keeps its id", () => {
    const [m] = parseScenario(file(['8007'])).teams[0]!.members
    expect(m).toMatchObject({ character: '8007', eidolon: 2, lightCone: { id: '22006', superimposition: 3 } })
    expect((m!.relics as ScanRelic[]).map((r) => r._uid)).toEqual(['caelus-head'])
    const [s] = parseScenario(file(['8008'])).teams[0]!.members
    expect(s).toMatchObject({ character: '8008', eidolon: 6, lightCone: { id: '21050', superimposition: 5 } })
    expect((s!.relics as ScanRelic[]).map((r) => r._uid)).toEqual(['stelle-head'])
  })

  it('cannot share a team with 8008 (one Trailblazer); twice is still refused as before', () => {
    let problems: string[] = []
    try {
      parseScenario(file(['8007', '8008']))
    } catch (error) {
      problems = (error as ScenarioError).problems
    }
    expect(problems).toEqual(['team "tb": characters 8007 and 8008 are the same Trailblazer (data/character-aliases.json); a team fields one'])
    expect(() => parseScenario({ ...file(['8007']), teams: [{ ...file(['8007']).teams[0]!, members: [{ key: 'm0', character: '8007' }, { key: 'm1', character: '8007' }] }] }))
      .toThrow(/character 8007 is in the team more than once/)
  })

  it("checks its levels against its own table (data/levels/8007.json), not Stelle's", () => {
    const withLevels = (character: string, levels: unknown): ScenarioFile => {
      const f = file([character])
      return { ...f, teams: [{ ...f.teams[0]!, members: [{ key: 'm0', character, levels } as ScenarioFile['teams'][number]['members'][number]] }] }
    }
    let problems: string[] = []
    try {
      parseScenario(withLevels('8007', { base: 'max', abilities: { elation: 5 } }))
    } catch (error) {
      problems = (error as ScenarioError).problems
    }
    expect(problems).toEqual([expect.stringMatching(/levels\.abilities\.elation: character 8007 has no elation ability$/)])
    const [m] = parseScenario(withLevels('8007', { base: 'max', traces: { minor: { locked: [10] } } })).teams[0]!.members
    expect(m!.levels).toMatchObject({ source: 'scenario', abilityVersion: 0 })
    expect(m!.levels!.minorTraces).toEqual([true, true, true, true, true, true, true, true, true, false])
  })
})

describe('loadCharacterAliases', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nousr-alias-'))
  const write = (name: string, value: unknown) => {
    const path = join(dir, name)
    writeFileSync(path, JSON.stringify(value))
    return path
  }
  const pair = (character: string, as: string, same = true) => ({ character, as, same })
  const file = (pairs: unknown[]) => ({ format: 'nousr-character-aliases', version: 1, pairs })

  it('keeps only same pairs', () => {
    expect([...loadCharacterAliases(write('a.json', file([pair('8007', '8008'), pair('8001', '8002', false)])))]).toEqual([['8007', '8008']])
  })

  it.each([
    ['another format', { format: 'x', version: 1, pairs: [] }, /not a character-alias file/],
    ['a bad id', file([pair('87', '8008')]), /pairs\[0\] needs a 4-digit "character"/],
    ['no "same"', file([{ character: '8007', as: '8008' }]), /pairs\[0\] needs .* a boolean "same"/],
    ['an id aliased to itself', file([pair('8008', '8008')]), /pairs\[0\] aliases 8008 to itself/],
    ['an id listed twice', file([pair('8007', '8008'), pair('8007', '8010', false)]), /character 8007 is listed more than once/],
    ['a chain', file([pair('8007', '8008'), pair('8008', '8010')]), /8007 is an alias of 8008, which is itself an alias/],
  ])('refuses %s', (_, value, message) => {
    expect(() => loadCharacterAliases(write('bad.json', value))).toThrow(message)
  })
})
