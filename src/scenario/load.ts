import { resolveStageBuff, type StageBuffChoice } from '../modes/stageBuffs'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import type { ErrorObject } from 'ajv'
import schema from '../../schema/scenario.schema.json' with { type: 'json' }
import { loadLevelTable } from '../levels/levels'
import { resolveLevels, scanBelowTreeMax } from '../levels/resolve'
import { defaultKitOptions, resolveKitOptions } from './kitOptions'
import { kitCharacter } from '../kits/characterAliases'
import { ELEMENTS, loadStage, StageError, stageEnemyCount, STAGE_DIR } from '../stage/stage'
import type { Stage } from '../stage/stage'
import { PERIODS } from '../periods/index'
import { MODE_PERIODS } from '../modes/index'
import type {
  AccountScan,
  Member,
  MemberFile,
  Rule,
  ScanRelic,
  Scenario,
  ScenarioFile,
  StandardBuildOverride,
  StandardBuildOverrideFile,
  Team,
  TeamFile,
} from './types'

/** Game versions this build of the simulator models. */
export const SUPPORTED_GAME_VERSIONS: readonly string[] = ['4.7']

/** Starting state when a scenario leaves it out: the Memory of Chaos defaults (DESIGN.md, decision 6). */
export const DEFAULT_START = { energy: 0.5, skillPoints: 3, techniques: true } as const

/** First segments of a condition path that are not member keys. */
const RESERVED_KEYS: readonly string[] = ['team', 'battle']

/** Everything wrong with a scenario, reported together so one run finds every problem. */
export class ScenarioError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid scenario:\n${problems.map((p) => `  - ${p}`).join('\n')}`)
    this.name = 'ScenarioError'
  }
}

export interface ParseOptions {
  /**
   * Turns the scenario's `account` path into the parsed JSON of that file. Needed only when
   * `account` is a path; `loadScenarioFile` supplies one that reads relative to the scenario file.
   */
  readAccount?: (path: string) => unknown
  /** Where `enemies.stage` files are read from. Defaults to data/stages. */
  stageDir?: string
}

const ajv = new Ajv2020({ allErrors: true, allowUnionTypes: true })
const validateScenario = ajv.compile(schema)
const validateScan = ajv.getSchema(`${schema.$id}#/$defs/scan_v4`)!

/**
 * The file an `account` path names, relative to `dir`. A `*` in the file name (not in the folders) picks the LAST match in
 * name order: Reliquary Archiver names exports `archive_output-<timestamp>.json`, so `archive_output-*.json` follows the
 * newest export, while a full name pins one (anchors that reproduce a recorded run keep the export of that day).
 */
export function resolveAccountPath(dir: string, accountPath: string): string {
  const full = resolve(dir, accountPath)
  const name = basename(full)
  if (!name.includes('*')) return full
  const folder = dirname(full)
  const parts = name.split('*')
  const head = parts[0] ?? '', tail = parts[parts.length - 1] ?? ''
  const matches = (f: string): boolean => {
    if (!f.startsWith(head) || !f.endsWith(tail) || f.length < head.length + tail.length) return false
    let at = head.length
    for (const mid of parts.slice(1, -1)) { const k = f.indexOf(mid, at); if (k < 0) return false; at = k + mid.length }
    return at <= f.length - tail.length
  }
  const hits = readdirSync(folder).filter(matches).sort()
  if (!hits.length) throw new Error(`account "${accountPath}": no file matches in ${folder}`)
  return resolve(folder, hits[hits.length - 1]!)
}

/** Reads a scenario file from disk. An `account` path in it is read relative to that file (`resolveAccountPath`). */
export function loadScenarioFile(path: string): Scenario {
  const file = resolve(path)
  return parseScenario(readJson(file), {
    readAccount: (accountPath) => readJson(resolveAccountPath(dirname(file), accountPath)),
  })
}

/** Checks already-parsed JSON against the schema and the cross-reference rules, and resolves it. */
export function parseScenario(input: unknown, options: ParseOptions = {}): Scenario {
  if (!validateScenario(input)) {
    throw new ScenarioError(describeSchemaErrors(validateScenario.errors ?? []))
  }
  const file = input as unknown as ScenarioFile
  const problems: string[] = []

  if (!SUPPORTED_GAME_VERSIONS.includes(file.game_version)) {
    problems.push(
      `game_version "${file.game_version}" is not modelled by this build (supported: ${SUPPORTED_GAME_VERSIONS.join(', ')})`,
    )
  }

  const account = resolveAccount(file.account, options, problems)

  const teamIds = new Set<string>()
  const teams: Team[] = []
  file.teams.forEach((team, i) => {
    if (teamIds.has(team.id)) problems.push(`teams[${i}]: team id "${team.id}" is used more than once`)
    teamIds.add(team.id)
    teams.push(resolveTeam(team, account, file.battle.start?.techniques ?? DEFAULT_START.techniques, problems))
  })

  const enemies = resolveEnemies(file, options, problems)

  if (problems.length > 0) throw new ScenarioError(problems)

  return {
    ...(file.name !== undefined && { name: file.name }),
    gameVersion: file.game_version,
    battle: {
      mode: file.battle.mode,
      cycles: file.battle.cycles,
      // A stage's own period applies when the scenario leaves battle.period out; an explicit null is none.
      period: file.battle.period !== undefined ? file.battle.period : stagePeriod(enemies?.stage?.stage),
      start: {
        energy: file.battle.start?.energy ?? DEFAULT_START.energy,
        skillPoints: file.battle.start?.skill_points ?? DEFAULT_START.skillPoints,
        techniques: file.battle.start?.techniques ?? DEFAULT_START.techniques,
      },
      ...(file.battle.global_passives !== undefined && { globalPassives: { ...file.battle.global_passives } }),
    },
    enemies: enemies!,
    teams,
    ...(account !== undefined && {
      scanSource: account.source,
      ownedCharacters: account.characters.map((c) => String(c.id)),
      ownedLightCones: ownedLightCones(account),
    }),
  }
}

/** The light cone on each owned character in the scan, read as a member's is (`resolveTeam`: `location`, superimposition 1 if absent). */
function ownedLightCones(account: AccountScan): Record<string, { id: string, superimposition: number }> {
  const owned = new Set(account.characters.map((c) => String(c.id)))
  const worn: Record<string, { id: string, superimposition: number }> = {}
  for (const lc of account.light_cones) {
    const holder = lc.location
    if (holder === undefined || holder === '' || !owned.has(holder) || worn[holder] !== undefined) continue
    worn[holder] = { id: lc.id, superimposition: lc.superimposition ?? 1 }
  }
  return worn
}

/**
 * The scenario's enemies: an enemy profile with its counts, or a stage (loaded here). A stage's period applies when the scenario
 * leaves `battle.period` out (an explicit null still means none).
 */
function resolveEnemies(file: ScenarioFile, options: ParseOptions, problems: string[]): Scenario['enemies'] | undefined {
  const e = file.enemies
  if (e.stage === undefined) {
    if (e.targeting !== undefined || e.big_help !== undefined) problems.push('enemies.targeting and enemies.big_help apply to a stage only')
    if (e.stage_buff !== undefined) problems.push('enemies.stage_buff applies to a Pure Fiction or Apocalyptic Shadow stage only')
    return { profile: e.profile!, counts: [...e.counts!], weaknesses: e.weaknesses ?? 'all' }
  }
  let stage
  try {
    stage = loadStage(e.stage, options.stageDir ?? STAGE_DIR)
  } catch (cause) {
    if (cause instanceof StageError) problems.push(...cause.problems.map((p) => `enemies.stage "${e.stage}": ${p}`))
    else problems.push(`enemies.stage "${e.stage}": ${(cause as Error).message}`)
    return undefined
  }
  const all = Object.values(stage.enemies).filter((x) => stage.waves.some((w) => w.enemies.includes(x.key)))
  const common = ELEMENTS.filter((el) => all.every((x) => x.weaknesses.includes(el)))
  // Aha's Big Help is the ally buff of "stages affected by the Voracity Corrosion": any enemy of the stage, summons included
  // (AS 3023 node 1: only the Conductor's Daybreak Squadron carries it; the node shows Corruption Level 3). IN-GAME CHECK AS7.
  const corroded = Object.values(stage.enemies).some((x) => x.corrosion !== undefined)
  let stageBuff: StageBuffChoice | undefined
  if (e.stage_buff !== undefined) {
    try {
      stageBuff = resolveStageBuff(stage, e.stage_buff)
    } catch (cause) {
      problems.push(`enemies.stage_buff: ${(cause as Error).message}`)
    }
  }
  return {
    profile: stage.id,
    counts: [stageEnemyCount(stage)],
    weaknesses: common,
    stage: { stage, targeting: e.targeting ?? 'highest-hp', bigHelp: e.big_help ?? corroded, ...(stageBuff !== undefined && { stageBuff }) },
  }
}

/** A stage's period when the simulator has it; an unknown one is recorded as unmodelled on the stage (a run warning). */
function stagePeriod(stage: Stage | undefined): string | null {
  const id = stage?.period
  if (stage === undefined || id === undefined || id === null) return null
  if (PERIODS.has(id)) return id
  // Pure Fiction / Apocalyptic Shadow periods are part of their mode module's rules (src/modes), not a period module.
  if (MODE_PERIODS.has(id)) return null
  stage.unmodelled.push(`the stage's period "${id}" has no period module: the battle runs with none`)
  return null
}

function readJson(path: string): unknown {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (cause) {
    throw new ScenarioError([`cannot read ${path}: ${(cause as Error).message}`])
  }
  try {
    // Scanner exports written on Windows often start with a byte-order mark.
    return JSON.parse(text.replace(/^﻿/, ''))
  } catch (cause) {
    throw new ScenarioError([`${path} is not valid JSON: ${(cause as Error).message}`])
  }
}

function resolveAccount(
  account: ScenarioFile['account'],
  options: ParseOptions,
  problems: string[],
): AccountScan | undefined {
  if (account === undefined) return undefined

  let scan: unknown = account
  if (typeof account === 'string') {
    if (!options.readAccount) {
      problems.push(`account is the path "${account}", but nothing was given to read it with (use loadScenarioFile)`)
      return undefined
    }
    scan = options.readAccount(account)
    if (!validateScan(scan)) {
      problems.push(...describeSchemaErrors(validateScan.errors ?? []).map((p) => `account file "${account}": ${p}`))
      return undefined
    }
  }
  return scan as AccountScan
}

function resolveTeam(team: TeamFile, account: AccountScan | undefined, defaultTechnique: boolean, problems: string[]): Team {
  const at = `team "${team.id}"`
  const keys = new Set<string>()
  /** Kit character (an alias's target) -> the member character that holds it. */
  const characters = new Map<string, string>()
  const members: Member[] = []
  const teamKeys: ReadonlySet<string> = new Set(team.members.map((m) => m.key))

  for (const member of team.members) {
    if (RESERVED_KEYS.includes(member.key)) {
      problems.push(`${at}: member key "${member.key}" is reserved (${RESERVED_KEYS.join(', ')})`)
    }
    if (keys.has(member.key)) problems.push(`${at}: member key "${member.key}" is used more than once`)
    keys.add(member.key)
    // An alias and its target (Caelus and Stelle of one Path, characterAliases.ts) are one character: the game fields one Trailblazer.
    const same = characters.get(kitCharacter(member.character))
    if (same === member.character) {
      problems.push(`${at}: character ${member.character} is in the team more than once`)
    } else if (same !== undefined) {
      problems.push(`${at}: characters ${same} and ${member.character} are the same Trailblazer (data/character-aliases.json); a team fields one`)
    }
    characters.set(kitCharacter(member.character), member.character)

    const resolved = resolveMember(member, account, teamKeys, defaultTechnique, `${at}, member "${member.key}"`, problems)
    if (resolved) members.push(resolved)
  }

  const policy: Rule[] = team.policy.map((rule, i) => {
    const ruleAt = `${at}, policy[${i}]`
    if (!keys.has(rule.unit)) problems.push(`${ruleAt}: unit "${rule.unit}" is not a member of this team`)
    if (rule.target !== undefined && !keys.has(rule.target)) {
      problems.push(`${ruleAt}: target "${rule.target}" is not a member of this team`)
    }
    for (const condition of rule.when ?? []) {
      const owner = condition.what.split('.')[0]!
      if (!RESERVED_KEYS.includes(owner) && !keys.has(owner)) {
        problems.push(
          `${ruleAt}: condition "${condition.what}" must start with ${RESERVED_KEYS.join(', ')} or a member key of this team`,
        )
      }
    }
    return {
      unit: rule.unit,
      use: rule.use,
      ...(rule.target !== undefined && { target: rule.target }),
      ...(rule.enemy_target !== undefined && { enemyTarget: rule.enemy_target }),
      when: (rule.when ?? []).map(({ what, min, max, is }) => ({
        what,
        ...(min !== undefined && { min }),
        ...(max !== undefined && { max }),
        ...(is !== undefined && { is }),
      })),
    }
  })

  return { id: team.id, ...(team.name !== undefined && { name: team.name }), members, policy }
}

function resolveMember(
  member: MemberFile,
  account: AccountScan | undefined,
  teamKeys: ReadonlySet<string>,
  defaultTechnique: boolean,
  at: string,
  problems: string[],
): Member | undefined {
  const before = problems.length
  const scanned = account?.characters.find((c) => c.id === member.character)
  const noScanReason = account
    ? `character ${member.character} is not in the account scan`
    : 'there is no account'

  const eidolon = member.eidolon ?? scanned?.eidolon
  if (eidolon === undefined) problems.push(`${at}: eidolon is required because ${noScanReason}`)

  let lightCone = member.light_cone
  if (!lightCone) {
    const held = account?.light_cones.find((lc) => lc.location === member.character)
    if (held) lightCone = { id: held.id, superimposition: held.superimposition ?? 1 }
    else if (account && scanned) problems.push(`${at}: light_cone is required because the scan shows none on this character`)
    else problems.push(`${at}: light_cone is required because ${noScanReason}`)
  }

  const relics = resolveRelics(member, account, at, problems)
  if (member.standard_build !== undefined && relics !== undefined && relics !== 'standard') {
    const given = member.relics === undefined
      ? '"equipped" (the default when there is an account)'
      : typeof member.relics === 'string' ? `"${member.relics}"` : 'a list'
    problems.push(`${at}: standard_build changes a standard build, but this member's relics are ${given}; set relics to "standard" or remove standard_build`)
  }

  const kitOptions = member.kit_options !== undefined
    ? resolveKitOptions(member.character, member.kit_options, teamKeys, member.key, at, problems)
    : defaultKitOptions(member.character)

  const abilityVersion = member.ability_version ?? scanned?.ability_version
  const table = loadLevelTable(member.character, abilityVersion)
  const levels = eidolon === undefined
    ? undefined
    : resolveLevels(member.levels, table, scanned, eidolon, account !== undefined, at, problems)
  // No level table: the scan's levels cannot be followed, so say what they are (the run warns, `levels-not-modelled`).
  const levelsUnread = table === undefined && account !== undefined && (member.levels ?? 'scan') === 'scan' ? scanBelowTreeMax(scanned) : []

  if (problems.length > before) return undefined
  return {
    key: member.key,
    character: member.character,
    abilityVersion,
    eidolon: eidolon!,
    affinitiveEidolon: member.affinitive_eidolon ?? false,
    lightCone: lightCone!,
    relics: relics!,
    ...(levels !== undefined && { levels }),
    ...(levelsUnread.length > 0 && { levelsUnread }),
    technique: member.technique ?? defaultTechnique,
    techniqueGiven: member.technique !== undefined,
    ...(member.standard_build !== undefined && { standardBuild: resolveOverride(member.standard_build) }),
    ...(kitOptions !== undefined && { kitOptions, kitOptionsGiven: Object.keys(member.kit_options ?? {}).filter((k) => k !== 'notes') }),
  }
}

function resolveOverride(file: StandardBuildOverrideFile): StandardBuildOverride {
  return {
    ...(file.main_stats !== undefined && { mainStats: { ...file.main_stats } }),
    ...(file.distributed !== undefined && { distributed: { ...file.distributed.rolls } }),
  }
}

function resolveRelics(
  member: MemberFile,
  account: AccountScan | undefined,
  at: string,
  problems: string[],
): 'standard' | ScanRelic[] | undefined {
  const choice = member.relics ?? (account ? 'equipped' : 'standard')
  if (choice === 'standard') return 'standard'

  let relics: ScanRelic[]
  if (choice === 'equipped') {
    if (!account) {
      problems.push(`${at}: relics "equipped" needs an account`)
      return undefined
    }
    relics = account.relics.filter((r) => r.location === member.character)
    if (relics.length === 0) {
      problems.push(`${at}: the scan shows no relics on character ${member.character}; use "standard" or list the relics`)
      return undefined
    }
  } else {
    relics = []
    for (const entry of choice) {
      if (typeof entry !== 'string') {
        relics.push(entry)
        continue
      }
      const found = account?.relics.find((r) => r._uid === entry)
      if (found) relics.push(found)
      else problems.push(`${at}: relic "${entry}" ${account ? 'is not in the account scan' : 'cannot be looked up because there is no account'}`)
    }
  }

  const slots = new Set<string>()
  for (const relic of relics) {
    if (slots.has(relic.slot)) problems.push(`${at}: more than one relic in the ${relic.slot} slot`)
    slots.add(relic.slot)
  }
  return relics
}

function describeSchemaErrors(errors: ErrorObject[]): string[] {
  const lines = errors.map((e) => {
    const where = e.instancePath === '' ? '(top level)' : e.instancePath
    const extra = e.keyword === 'additionalProperties' ? ` ("${String(e.params.additionalProperty)}")` : ''
    return `${where}: ${e.message ?? e.keyword}${extra}`
  })
  return [...new Set(lines)]
}
