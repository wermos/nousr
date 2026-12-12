// Tests for the committed level tables (DESIGN.md K20): data/levels/*.json, written by
// tools/gamedata/level-tables.mjs. They run on the committed files, so they need no game-data download;
// the regeneration check at the end runs only when .gamedata/ is present.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { describe, expect, it } from 'vitest'
import schema from '../../schema/level-table.schema.json' with { type: 'json' }

const ROOT = resolve(import.meta.dirname, '../..')
const DIR = resolve(ROOT, 'data/levels')
const GAMEDATA = resolve(ROOT, '.gamedata')

// The v1 roster: [character id, ability_version]. Keep in step with ROSTER in the generator.
const ROSTER: [string, number][] = [
  ['1308', 0], ['1204', 0], ['1006', 1], ['1004', 1], ['1414', 0], ['1208', 0], ['1313', 0],
  ['1403', 0], ['1512', 0], ['1407', 0], ['1415', 0], ['1409', 0], ['1401', 0], ['1405', 0],
  ['1503', 0], // Pearl (Elation team, local fork)
  ['1301', 0], // Gallagher (local fork, 2026-12-10, kit-gallagher)
  ['1304', 0], // Aventurine (local fork, 2026-12-10)
  ['1412', 0], // Cerydra (local fork, 2026-12-10)
  ['1110', 0], // Lynx (local fork, 2026-12-11)
  ['1203', 0], // Luocha (local fork, 2026-12-11)
  ['1218', 0], // Jiaoqiu (local fork, 2026-12-11)
  ['1413', 0], // Evernight (local fork)
  ['1106', 0], // Pela (local fork, 2026-12-11, kit-pela)
  ['1014', 0], // Saber (local fork, 2026-12-11): a collab character, only in the merged tables (.gamedata-merged)
  ['1509', 0], // Gilgamesh (local fork, 2026-12-13, kit-gilgamesh): a collab character, only in the merged tables
  ['1511', 0], // Aeon Aha (kit-aha, local fork)
  ['8007', 0], ['8008', 0], ['8009', 0], ['8010', 0], // the Trailblazers, Caelus and Stelle (local fork)
  ['1013', 0], ['1306', 1], ['1015', 0], ['1309', 0], ['1408', 0], // Herta, Sparkle, Archer, Robin, Phainon (kit-levels-7, local fork)
  ['1502', 0], ['1303', 0], // Yao Guang, Ruan Mei (kit-levels-acc3, local fork)
]
/** Characters the default .gamedata/ lacks: regenerated from .gamedata-merged/ (`node tools/gamedata/level-tables.mjs <id> --data .gamedata-merged`). */
const MERGED_ONLY = new Set(['1014', '1015', '1309', '1408', '1509'])
const GAMEDATA_MERGED = resolve(ROOT, '.gamedata-merged')
const fileFor = (id: string, version: number) => `${id}${version ? `_v${version}` : ''}.json`

interface Skill { levels: number[][] }
interface Ability { point: number; tree_max_level: number; eidolon_levels: { eidolon: number; levels: number }[]; skills: Record<string, Skill> }
interface Trace { key: string; point: number; requires: number[]; stat?: string; value?: number }
interface Table {
  game_version: string; game_data_commit: string; character: string; ability_version: number
  abilities: Record<string, Ability>; major_traces: Trace[]; minor_traces: Trace[]
}
const read = (name: string) => JSON.parse(readFileSync(resolve(DIR, name), 'utf8')) as Table
const files = readdirSync(DIR).filter((f) => f.endsWith('.json')).sort()
const validate = new Ajv2020({ allErrors: true }).compile(schema)

describe('level tables: files and schema', () => {
  it('has exactly the roster files', () => {
    expect(files).toEqual(ROSTER.map(([id, v]) => fileFor(id, v)).sort())
  })

  it.each(files)('%s validates against schema/level-table.schema.json', (name) => {
    const table = read(name)
    expect(validate(table), JSON.stringify(validate.errors)).toBe(true)
    expect(name).toBe(fileFor(table.character, table.ability_version))
  })

  it('rejects unknown keys and bad shapes', () => {
    const good = read('1415.json')
    expect(validate({ ...good, extra: 1 })).toBe(false)
    expect(validate({ ...good, character: '15' })).toBe(false)
    expect(validate({ ...good, minor_traces: good.minor_traces.slice(1) })).toBe(false)
    const withText = structuredClone(good)
    ;(withText.abilities.skill as unknown as Record<string, unknown>).name = 'Zone'
    expect(validate(withText)).toBe(false)
  })

  it('holds no game text: every string value is an id, a key or a hash', () => {
    const strings: string[] = []
    const walk = (x: unknown) => {
      if (typeof x === 'string') strings.push(x)
      else if (Array.isArray(x)) x.forEach(walk)
      else if (x && typeof x === 'object') Object.values(x).forEach(walk)
    }
    for (const f of files) walk(read(f))
    for (const s of strings) expect(s).toMatch(/^([A-Za-z0-9_.-]{1,40}|[0-9a-f]{40})$/)
  })
})

describe('level tables: internal consistency', () => {
  it.each(files)('%s has a row for every reachable level of every skill', (name) => {
    const table = read(name)
    for (const [kind, ability] of Object.entries(table.abilities)) {
      const bonus = ability.eidolon_levels.reduce((n, e) => n + e.levels, 0)
      for (const [id, skill] of Object.entries(ability.skills)) {
        expect(skill.levels.length, `${name} ${kind} ${id}`).toBeGreaterThanOrEqual(ability.tree_max_level + bonus)
        // A skill's parameters keep the same count at every level.
        expect(new Set(skill.levels.map((l) => l.length)).size, `${name} ${kind} ${id}`).toBe(1)
      }
    }
  })

  it.each(files)('%s has the four basic abilities and a closed trace tree', (name) => {
    const table = read(name)
    for (const k of ['basic', 'skill', 'ult', 'talent']) expect(table.abilities[k], `${name} ${k}`).toBeDefined()
    const points = new Set([...table.major_traces, ...table.minor_traces].map((t) => t.point))
    expect(points.size).toBe(13)
    for (const t of [...table.major_traces, ...table.minor_traces]) for (const r of t.requires) expect(points.has(r)).toBe(true)
    expect(table.major_traces.map((t) => t.key).sort()).toEqual(['B1', 'B2', 'B3'])
    expect(table.minor_traces.map((t) => t.key).sort()).toEqual(['S1', 'S10', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9'])
  })

  it('memosprite abilities exist exactly for the Remembrance characters of the roster', () => {
    const memo = files.filter((f) => read(f).abilities.memo_skill).map((f) => read(f).character)
    expect(memo).toEqual(['1407', '1409', '1413', '1415', '1512', '8007', '8008'])
  })

  it.each([['8007', '8008'], ['8009', '8010']])('%s (Caelus) and %s (Stelle) are the same table apart from their own ids', (caelus, stelle) => {
    const oneId = (name: string, id: string) =>
      readFileSync(resolve(DIR, name), 'utf8').replace(/\r\n/g, '\n').replace(new RegExp(`"${id}(\\d*)"`, 'g'), '"T$1"').replace(new RegExp(`\\b${id}(\\d+)\\b`, 'g'), 'T$1')
    expect(oneId(`${caelus}.json`, caelus)).toBe(oneId(`${stelle}.json`, stelle))
    // The ids really are each one's own: Caelus' traces are 8007201.., Stelle's 8008201.. (what Fribbels' deactivated traces name).
    expect(read(`${caelus}.json`).minor_traces[0]!.point).toBe(Number(`${caelus}201`))
    expect(read(`${stelle}.json`).minor_traces[0]!.point).toBe(Number(`${stelle}201`))
  })
})

describe('level tables: values against the in-game text', () => {
  // Read from the game's text with `node tools/gamedata/kit-text.mjs <id>` (Lv10 and Lv12 lines).
  it('Acheron Skill: 160% at level 10, 176% at level 12, +2 levels from E5', () => {
    const skill = read('1308.json').abilities.skill!
    expect(skill.tree_max_level).toBe(10)
    expect(skill.eidolon_levels).toEqual([{ eidolon: 5, levels: 2 }])
    expect(skill.skills['130802']!.levels[9]![0]).toBeCloseTo(1.6, 9)
    expect(skill.skills['130802']!.levels[11]![0]).toBeCloseTo(1.76, 9)
  })

  it('Luocha Skill: heal 60% ATK + 800 at level 10, 64% + 890 at level 12, +2 levels from E3', () => {
    const skill = read('1203.json').abilities.skill!
    expect(skill.eidolon_levels).toEqual([{ eidolon: 3, levels: 2 }])
    const levels = skill.skills['120302']!.levels
    expect(levels[9]!.slice(0, 2)).toEqual([expect.closeTo(0.6, 9), expect.closeTo(800, 9)])
    expect(levels[11]!.slice(0, 2)).toEqual([expect.closeTo(0.64, 9), expect.closeTo(890, 9)])
  })

  it('Saber: Basic ATK 90% / 100% / 110% at levels 5 / 6 / 7 (E3 +1); Skill 150% + 14% per CR at 10; Ultimate 280% and 10 x 110% at 10', () => {
    const t = read('1014.json')
    expect(t.abilities.basic!.tree_max_level).toBe(6)
    expect(t.abilities.basic!.eidolon_levels).toEqual([{ eidolon: 3, levels: 1 }])
    expect(t.abilities.basic!.skills['101401']!.levels.slice(4, 7).map((r) => r[0])).toEqual([0.9, 1, 1.1])
    expect(t.abilities.basic!.skills['101408']!.levels[5]).toEqual([1.5, 2, 1.5, 2.2])
    expect(t.abilities.skill!.skills['101402']!.levels[9]).toEqual([1.5, 0.75, 3, 0.14])
    expect(t.abilities.ult!.skills['101403']!.levels[9]).toEqual([2.8, 1.1, 10])
  })

  it('Cyrene Skill: Zone 12% at level 1, 24% at level 10, 26.4% at level 12', () => {
    const levels = read('1415.json').abilities.skill!.skills['141502']!.levels
    expect(levels[0]![0]).toBeCloseTo(0.12, 9)
    expect(levels[9]![0]).toBeCloseTo(0.24, 9)
    expect(levels[11]![0]).toBeCloseTo(0.264, 9)
  })

  it('Cyrene eidolons: E3 raises Ultimate, Talent and the memosprite skill; E5 Basic, Skill and the memosprite talent', () => {
    const a = read('1415.json').abilities
    expect(a.ult!.eidolon_levels).toEqual([{ eidolon: 3, levels: 2 }])
    expect(a.talent!.eidolon_levels).toEqual([{ eidolon: 3, levels: 2 }])
    expect(a.memo_skill!.eidolon_levels).toEqual([{ eidolon: 3, levels: 1 }])
    expect(a.basic!.eidolon_levels).toEqual([{ eidolon: 5, levels: 1 }])
    expect(a.skill!.eidolon_levels).toEqual([{ eidolon: 5, levels: 2 }])
    expect(a.memo_talent!.eidolon_levels).toEqual([{ eidolon: 5, levels: 1 }])
  })

  // `kit-text.mjs 8008` / `8010` Lv lines, the numbers trailblazerRemembranceScalings / trailblazerElationScalings carry (E0 at the
  // tree's maximum, E3 / E5 with the eidolon's levels). Caelus' table (own skill ids 8007xx / 8009xx) gives the same.
  it.each([['8007', '8007'], ['8008', '8008']])('Remembrance Trailblazer %s: max level and the E3 / E5 levels', (file, id) => {
    const a = read(`${file}.json`).abilities
    const at = (kind: string, skill: string, level: number) => a[kind]!.skills[skill]!.levels[level - 1]!
    expect(a.basic!.tree_max_level).toBe(6)
    expect(a.basic!.eidolon_levels).toEqual([{ eidolon: 5, levels: 1 }])
    expect(at('basic', `${id}01`, 6)[0]).toBeCloseTo(1.0, 9)
    expect(at('basic', `${id}01`, 7)[0]).toBeCloseTo(1.1, 9)
    // Enhanced Basic ATK: 120% / 132% each part.
    expect(at('basic', `${id}08`, 6).slice(0, 2)).toEqual([1.2, 1.2])
    expect(at('basic', `${id}08`, 7)[0]).toBeCloseTo(1.32, 9)
    expect(a.skill!.eidolon_levels).toEqual([{ eidolon: 3, levels: 2 }])
    expect(at('skill', `${id}02`, 10)[0]).toBeCloseTo(0.6, 9)
    expect(at('skill', `${id}02`, 12)[0]).toBeCloseTo(0.66, 9)
    expect(a.ult!.eidolon_levels).toEqual([{ eidolon: 5, levels: 2 }])
    expect(at('ult', `${id}03`, 10)[0]).toBeCloseTo(2.4, 9)
    expect(at('ult', `${id}03`, 12)[0]).toBeCloseTo(2.64, 9)
    // Talent: Mem's Max HP 80% + 640, at Lv12 86% + 688.
    expect([at('talent', `${id}04`, 10)[1], at('talent', `${id}04`, 10)[3]]).toEqual([0.8, 640])
    expect(at('talent', `${id}04`, 12)[1]).toBeCloseTo(0.86, 9)
    expect(at('talent', `${id}04`, 12)[3]).toBeCloseTo(688, 9)
    // Mem: Baddies! Trouble! 36% x 4 + 90% (Lv7 39.6% / 99%); Lemme! Help You!'s Support 28% (Lv7 30%); Friends! Together! 12% + 24%
    // (Lv7 13.2% + 26.4%). Mem's skill ids are shared (servant 18007).
    expect(a.memo_skill!.eidolon_levels).toEqual([{ eidolon: 5, levels: 1 }])
    expect(at('memo_skill', '1800701', 6)).toEqual([0.36, 4, 0.9])
    expect(at('memo_skill', '1800701', 7)[0]).toBeCloseTo(0.396, 9)
    expect(at('memo_skill', '1800701', 7)[2]).toBeCloseTo(0.99, 9)
    expect(at('memo_skill', '1800707', 6)[0]).toBeCloseTo(0.28, 9)
    expect(at('memo_skill', '1800707', 7)[0]).toBeCloseTo(0.3, 9)
    expect(a.memo_talent!.eidolon_levels).toEqual([{ eidolon: 3, levels: 1 }])
    expect(at('memo_talent', '1800703', 6)).toEqual([0.12, 0.24])
    expect(at('memo_talent', '1800703', 7)[0]).toBeCloseTo(0.132, 9)
    expect(at('memo_talent', '1800703', 7)[1]).toBeCloseTo(0.264, 9)
  })

  it.each([['8009', '8009'], ['8010', '8010']])('Elation Trailblazer %s: the Elation Skill 8 x 20% + 60% at Lv10, 21% / 63% at E3, 22% / 66% at E5', (file, id) => {
    const elation = read(`${file}.json`).abilities.elation!
    expect(elation.tree_max_level).toBe(10)
    expect(elation.eidolon_levels).toEqual([{ eidolon: 3, levels: 1 }, { eidolon: 5, levels: 1 }])
    const at = (level: number) => elation.skills[`${id}20`]!.levels[level - 1]!
    expect(at(10)).toEqual([8, 0.2, 0.6])
    expect(at(11)[1]).toBeCloseTo(0.21, 9)
    expect(at(11)[2]).toBeCloseTo(0.63, 9)
    expect(at(12)[1]).toBeCloseTo(0.22, 9)
    expect(at(12)[2]).toBeCloseTo(0.66, 9)
  })

  it('a buffed kit has its own skill ids and trace ids', () => {
    const t = read('1006_v1.json')
    expect(t.ability_version).toBe(1)
    expect(Object.keys(t.abilities.skill!.skills)).toEqual(['1100602'])
    expect(t.minor_traces[0]!.point).toBe(11006201)
  })
})

// Fribbels ships the game's trace tree per character (vendor/hsr-optimizer game_data.json) with its own
// stat names. Our minor traces must agree with it on id, stat and value, and on every prerequisite it keeps.
describe('level tables: minor traces against Fribbels game data', () => {
  const STAT: Record<string, string> = {
    AttackAddedRatio: 'ATK%', DefenceAddedRatio: 'DEF%', HPAddedRatio: 'HP%', SpeedDelta: 'SPD',
    CriticalChanceBase: 'CRIT Rate', CriticalDamageBase: 'CRIT DMG', StatusResistanceBase: 'Effect RES',
    StatusProbabilityBase: 'Effect Hit Rate', BreakDamageAddedRatioBase: 'Break Effect',
    ThunderAddedRatio: 'Lightning DMG Boost', IceAddedRatio: 'Ice DMG Boost', WindAddedRatio: 'Wind DMG Boost',
    QuantumAddedRatio: 'Quantum DMG Boost', FireAddedRatio: 'Fire DMG Boost', PhysicalAddedRatio: 'Physical DMG Boost',
    ImaginaryAddedRatio: 'Imaginary DMG Boost', ElationDamageAddedRatioBase: 'Elation',
  }
  interface FNode { id: string; stat: string; value: number; pre: string | null; children: FNode[] }
  const game = JSON.parse(readFileSync(resolve(ROOT, 'vendor/hsr-optimizer/src/data/game_data.json'), 'utf8')) as {
    characters: Record<string, { traceTree: FNode[] }>
  }
  it.each(files)('%s', (name) => {
    const table = read(name)
    const entry = game.characters[`${table.character}${table.ability_version ? `b${table.ability_version}` : ''}`]
    expect(entry, `Fribbels has no entry for ${name}`).toBeDefined()
    const theirs = new Map<string, FNode>()
    const walk = (ns: FNode[]) => ns.forEach((n) => { theirs.set(n.id, n); walk(n.children) })
    walk(entry!.traceTree)
    expect(theirs.size).toBe(10)
    for (const m of table.minor_traces) {
      const f = theirs.get(String(m.point))
      expect(f, `${name} ${m.key} ${m.point}`).toBeDefined()
      expect(STAT[m.stat!], `${name} unmapped stat ${m.stat}`).toBe(f!.stat)
      // The game stores float32 values (0.026999999); Fribbels rounds them (0.027).
      expect(m.value!).toBeCloseTo(f!.value, 6)
      if (f!.pre !== null) expect(m.requires).toContain(Number(f!.pre))
    }
  })
})

// Regeneration is byte-identical to the committed files. Skipped without the game-data download.
describe.skipIf(!existsSync(resolve(GAMEDATA, 'SOURCE.txt')))('level tables: regeneration from .gamedata', () => {
  it('rebuilds every committed file byte for byte', async () => {
    const gen = (await import(pathToFileURL(resolve(ROOT, 'tools/gamedata/level-tables.mjs')).href)) as {
      loadDb: (dir: string) => unknown
      buildTable: (db: unknown, id: number, version: number) => unknown
      stringify: (x: unknown) => string
    }
    const db = gen.loadDb(GAMEDATA)
    const merged = existsSync(resolve(GAMEDATA_MERGED, 'SOURCE.txt')) ? gen.loadDb(GAMEDATA_MERGED) : undefined
    for (const [id, version] of ROSTER) {
      const from = MERGED_ONLY.has(id) ? merged : db
      if (from === undefined) continue
      const text = `${gen.stringify(gen.buildTable(from, Number(id), version))}\n`
      const expected = readFileSync(resolve(DIR, fileFor(id, version)), 'utf8').replace(/\r\n/g, '\n')
      expect(text, fileFor(id, version)).toBe(expected)
    }
  }, 60_000)
})
