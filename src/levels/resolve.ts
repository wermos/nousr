/**
 * Resolves a member's `levels` (scenario file) and the scan's per-character ability and trace fields into `MemberLevels`
 * (K15, K18). The scan side is Reliquary Archiver / HSR-Scanner v4: `skills {basic, skill, ult, talent, elation?}`, a separate
 * `memosprite {skill, talent}`, and `traces {ability_1..3, stat_1..10, special}`, a boolean each. Read as: `ability_N` is major
 * trace B<N>, `stat_N` is minor trace S<N>. The scan README does not say so; it is checked on a real scan by the prerequisite
 * rule (no unlocked trace has a locked prerequisite for any of the 13 roster characters of that scan).
 *
 * Reading SCAN-BASE (local fork 2026-12-11): the scan's ability levels are BASE levels, without the eidolon's bonus levels, and
 * `MemberLevels` holds in-game totals (as a scenario's `levels` object does), so the bonus the member's eidolon gives each ability is
 * added here. Computed on the user's Reliquary Archiver export of 2026-12-10: no character shows a level above its trace tree's
 * maximum (basic 6, skill / ult / talent / elation 10, memosprite 6), fully built E6 characters show exactly 6 / 10 / 10 / 10, and
 * E6 characters show Skill 1, which as a total is impossible (E3 / E5 add 2 to every level). The approved levels proposal had read
 * them as totals (docs/proposals/scenario-ability-trace-levels.md). IN-GAME CHECK SCAN-BASE (docs/in-game-checks.md). A base level
 * does not depend on the eidolon, so an eidolon override in the scenario just changes the bonus.
 */
import type { LevelTable, MemberLevels, AbilityKey } from './levels'
import { abilityKeysOf, checkLevels, maxAbilityLevel, maxLevels } from './levels'

export interface LevelsObjectFile {
  base?: 'scan' | 'max'
  abilities?: Partial<Record<AbilityKey, number>>
  traces?: {
    major?: boolean[]
    minor?: { locked?: number[], unlocked?: number[] }
  }
}
export type LevelsFile = 'scan' | 'max' | LevelsObjectFile

/** The parts of a scan character that carry levels. All optional: older fixtures have none. */
export interface ScanLevelFields {
  skills?: Partial<Record<string, number>>
  memosprite?: Partial<Record<string, number>>
  traces?: Partial<Record<string, boolean>>
}

/**
 * The scan's levels for a character as `MemberLevels` (in-game totals: each base level plus the bonus `eidolon` gives that ability,
 * reading SCAN-BASE above), or undefined when the scan does not carry them (or not completely).
 */
export function levelsFromScan(table: LevelTable, scanned: ScanLevelFields | undefined, eidolon: number): MemberLevels | undefined {
  if (!scanned?.skills || !scanned.traces) return undefined
  const abilities: Partial<Record<AbilityKey, number>> = {}
  for (const key of abilityKeysOf(table)) {
    const value = key === 'memo_skill' ? scanned.memosprite?.skill
      : key === 'memo_talent' ? scanned.memosprite?.talent
        : scanned.skills[key]
    if (typeof value !== 'number') return undefined
    abilities[key] = value + (maxAbilityLevel(table, key, eidolon) - table.abilities[key]!.tree_max_level)
  }
  const flag = (name: string): boolean | undefined => (typeof scanned.traces![name] === 'boolean' ? scanned.traces![name] : undefined)
  const majors = table.major_traces.map((_, i) => flag(`ability_${i + 1}`))
  const minors = table.minor_traces.map((_, i) => flag(`stat_${i + 1}`))
  if (majors.includes(undefined) || minors.includes(undefined)) return undefined
  const special = flag('special')
  return {
    abilities,
    majorTraces: majors as boolean[],
    minorTraces: minors as boolean[],
    source: 'scan',
    abilityVersion: table.ability_version,
    ...(special !== undefined && { special }),
  }
}

/**
 * The trace tree's maximum BASE level of each ability, the same for every character (local fork 2026-12-11): Basic ATK 6, Skill /
 * Ultimate / Talent / Elation 10, memosprite Skill / Talent 6 (`AvatarSkillTreeConfig` MaxLevel of each anchor node; every committed
 * level table's `tree_max_level` agrees, checked in levels.test.ts). Read only for a character with no level table.
 */
export const TREE_MAX_LEVEL: Readonly<Record<AbilityKey, number>> = { basic: 6, skill: 10, ult: 10, talent: 10, elation: 10, memo_skill: 6, memo_talent: 6 }

/**
 * What a scan shows below the maximum for a character that has NO level table, in words (local fork 2026-12-11): each ability whose
 * base level (reading SCAN-BASE) is under the trace tree's maximum, each locked major trace (`ability_N` = B<N>) and the locked minor
 * traces (`stat_N` = S<N>). Without a table no kit can follow any of it, and the kernel cannot drop a locked minor trace (it needs
 * the trace's node id, which only the table has), so the run warns (`levels-not-modelled`) rather than simulate the full build
 * silently (T4). The special trace (`special`) is left out: the scan writes false for characters that have none. Empty when the scan
 * shows a full build or carries no levels.
 */
export function scanBelowTreeMax(scanned: ScanLevelFields | undefined): string[] {
  if (!scanned) return []
  const out: string[] = []
  const levels: [AbilityKey, unknown][] = [
    ['basic', scanned.skills?.basic], ['skill', scanned.skills?.skill], ['ult', scanned.skills?.ult], ['talent', scanned.skills?.talent],
    ['elation', scanned.skills?.elation], ['memo_skill', scanned.memosprite?.skill], ['memo_talent', scanned.memosprite?.talent],
  ]
  for (const [key, level] of levels) {
    if (typeof level === 'number' && level < TREE_MAX_LEVEL[key]) out.push(`${key} base level ${level} of ${TREE_MAX_LEVEL[key]}`)
  }
  const locked = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, i) => i + 1).filter((n) => scanned.traces?.[`${prefix}${n}`] === false)
  for (const n of locked('ability_', 3)) out.push(`major trace B${n} locked`)
  const minors = locked('stat_', 10)
  if (minors.length > 0) out.push(`minor trace${minors.length === 1 ? '' : 's'} ${minors.map((n) => `S${n}`).join(', ')} locked`)
  return out
}

/**
 * The member's levels. `undefined` = no table for the character (only the roster has one), and then nothing is modelled.
 * `hasAccount`: whether the scenario has an account scan. Problems are appended; the result is then undefined.
 */
export function resolveLevels(
  spec: LevelsFile | undefined,
  table: LevelTable | undefined,
  scanned: ScanLevelFields | undefined,
  eidolon: number,
  hasAccount: boolean,
  at: string,
  problems: string[],
): MemberLevels | undefined {
  const given = spec ?? (hasAccount ? 'scan' : 'max')
  if (!table) {
    if (typeof given === 'object') problems.push(`${at}: levels cannot be set: there is no level table for this character yet (data/levels)`)
    return undefined
  }
  const max = maxLevels(table, eidolon)
  const base = typeof given === 'string' ? given : given.base ?? (hasAccount ? 'scan' : 'max')

  let start: MemberLevels = max
  if (base === 'scan') {
    if (!hasAccount) {
      problems.push(`${at}: levels "scan" needs an account`)
      return undefined
    }
    const scan = levelsFromScan(table, scanned, eidolon)
    if (scan) {
      const before = problems.length
      const found = checkLevels(table, scan, eidolon, `${at}: the scan's levels`)
      for (const line of found) {
        const overMax = /goes from 1 up to/.test(line)
        problems.push(overMax
          ? `${line}. The scan's levels are read as base levels, with the eidolon's bonus added (reading SCAN-BASE), so a scan level ` +
            'above the trace tree\'s maximum cannot be read. Use "levels": "max" or set the levels on the member'
          : line)
      }
      if (problems.length > before) return undefined
      start = scan
    } else {
      start = { ...max, source: 'max', scanMissing: true }
    }
  }
  if (typeof given === 'string') return { ...start, abilities: { ...start.abilities }, majorTraces: [...start.majorTraces], minorTraces: [...start.minorTraces] }

  const before = problems.length
  const levels: MemberLevels = { ...start, abilities: { ...start.abilities }, majorTraces: [...start.majorTraces], minorTraces: [...start.minorTraces], source: 'scenario' }
  for (const [key, value] of Object.entries(given.abilities ?? {})) {
    if (table.abilities[key as AbilityKey] === undefined) {
      problems.push(`${at}: levels.abilities.${key}: character ${table.character} has no ${key} ability`)
      continue
    }
    levels.abilities[key as AbilityKey] = value
  }
  const traces = given.traces
  if (traces?.major !== undefined) {
    if (traces.major.length !== 3) problems.push(`${at}: levels.traces.major needs exactly 3 entries (B1..B3), got ${traces.major.length}`)
    else levels.majorTraces = [...traces.major]
  }
  const minor = traces?.minor
  if (minor?.locked !== undefined && minor.unlocked !== undefined) {
    problems.push(`${at}: levels.traces.minor: "locked" and "unlocked" are exclusive, give one`)
  } else if (minor) {
    const named = minor.locked ?? minor.unlocked ?? []
    const bad = named.filter((n) => !Number.isInteger(n) || n < 1 || n > 10)
    if (bad.length > 0) problems.push(`${at}: levels.traces.minor: S numbers go from 1 to 10, got ${bad.join(', ')}`)
    else if (minor.unlocked !== undefined) levels.minorTraces = levels.minorTraces.map((_, i) => minor.unlocked!.includes(i + 1))
    else for (const n of minor.locked ?? []) levels.minorTraces[n - 1] = false
  }
  if (problems.length === before) problems.push(...checkLevels(table, levels, eidolon, at))
  return problems.length > before ? undefined : levels
}
