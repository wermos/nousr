// Which datamine files the stages of stage-list.mjs need (datamine audit 2026-12 B1): ONE derivation, used by fetch.mjs --stages
// (to download them) and by build-stages.mjs (to fail when one is absent instead of silently decoding nothing).
//
// Per enemy of a stage (its waves, Pure Fiction's spawn groups, and everything they summon, recursively through SummonIDList):
//   - its character config  MonsterTemplateConfig.JsonConfig
//   - its AI file           MonsterConfig.OverrideAIPath, else MonsterTemplateConfig.AIPath
//   - its ability files     every ability its config names (AbilityList, SkillList[].EntryAbility, SkillAbilityList[].AbilityList)
//                           belongs to a "stem" (Monster_W4_Griffin_00_PassiveSkillInitiate -> Monster_W4_Griffin_00); the files are
//                           Config/ConfigAbility/Monster/<stem>_Ability*.json of the datamine's directory listing (LISTING.json,
//                           written by fetch.mjs from GitHub's tree API, keyed by commit). The game names its ability files this way;
//                           a name no fetched file defines is reported by build-stages.mjs (`source.unresolved_abilities`).
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { EXTRA_DIR, stageWaves } from './data.mjs'
import { STAGE_LIST } from './stage-list.mjs'

export const ABILITY_DIR = 'Config/ConfigAbility/Monster'
export const LISTING_FILE = resolve(EXTRA_DIR, 'LISTING.json')
/** Files every stage needs whatever its enemies: the characters' common abilities (kill Energy, kill-energy.mjs). */
export const FIXED_FILES = [
  'Config/ConfigAbility/Avatar/Avatar_Common_Ability.json',
  // A layered enemy's own Break DMG (build-stages.mjs `ownBreak`): StanceCountDown_<element>, and the Break base by level.
  'Config/ConfigGlobalTaskListTemplate/GlobalTaskListTemplate.json',
  'ExcelOutput/AvatarBreakDamage.json',
]
/** Directories whose listing the derivation needs. */
export const LISTED_DIRS = [ABILITY_DIR]

const stageConfigData = (stage) => Object.fromEntries((stage.StageConfigData ?? []).map((c) => [c.BFLIFKBEOPJ, c.MNDFOPKBHKP]))

/** Every monster id a stage fields: waves, Pure Fiction spawn groups (StageConfig _StageInfiniteGroup), summons (recursively). */
export function stageMonsterIds(d, stageId) {
  const stage = d.stages.get(stageId)
  if (!stage) throw new Error(`StageConfig has no ${stageId}`)
  const ids = stageWaves(stage).flat()
  const inf = Number(stageConfigData(stage)._StageInfiniteGroup)
  if (inf) {
    const group = d.load('StageInfiniteGroup').find((r) => r.WaveGroupID === inf)
    const waves = new Map(d.load('StageInfiniteWaveConfig').map((r) => [r.InfiniteWaveID, r]))
    const groups = new Map(d.load('StageInfiniteMonsterGroup').map((r) => [r.InfiniteMonsterGroupID, r]))
    for (const wid of group?.WaveIDList ?? []) for (const g of waves.get(wid)?.MonsterGroupIDList ?? []) ids.push(...(groups.get(g)?.MonsterList ?? []))
  }
  const seen = new Set()
  const queue = [...ids]
  while (queue.length) {
    const id = queue.shift()
    if (seen.has(id)) continue
    seen.add(id)
    queue.push(...(d.monsters.get(id)?.SummonIDList ?? []))
  }
  return [...seen]
}

/** The character config and AI file of a monster (datamine paths; undefined when the tables name none). */
export function monsterPaths(d, monsterId) {
  const m = d.monsters.get(monsterId)
  if (!m) throw new Error(`MonsterConfig has no ${monsterId}`)
  const tp = d.templates.get(m.MonsterTemplateID)
  return { config: tp?.JsonConfig || undefined, ai: m.OverrideAIPath || tp?.AIPath || undefined }
}

/** The ability names a character config uses. */
export function configAbilityNames(config) {
  return [
    ...(config.AbilityList ?? []),
    ...(config.SkillList ?? []).map((s) => s.EntryAbility),
    ...(config.SkillAbilityList ?? []).flatMap((s) => s.AbilityList ?? []),
  ].filter((n) => typeof n === 'string' && n.length > 0)
}

/** Monster_W4_Griffin_00_PassiveSkillInitiate -> Monster_W4_Griffin_00 (up to the first two-digit segment); undefined otherwise. */
export const abilityStem = (name) => /^(Monster_(?:[A-Za-z0-9]+_)+?\d\d)(?:_|$)/.exec(name)?.[1]

/**
 * The ability files of these stems in a directory listing (file names of ABILITY_DIR), as datamine paths: every
 * `<stem>_..Ability..json` (Monster_W1_CocoliaP1_00_IF_02_Ability.json, Monster_W4_Griffin_00_Ability_LocalLegend.json). A stem with
 * no such file falls back to files naming it after a world prefix (Monster_Fuyan_00 -> Monster_W2_Fuyan_00_Ability.json).
 * Variant files (other modes) are fetched too: ability names are unique across the datamine's files, so they shadow nothing.
 */
export function abilityFilesOf(stems, names) {
  const isAbility = (f) => f.endsWith('.json') && !f.endsWith('.layout.json') && /(^|_)Ability(_|\.json$)/.test(f)
  const out = new Set()
  for (const stem of stems) {
    let hits = names.filter((f) => isAbility(f) && f.startsWith(`${stem}_`))
    if (hits.length === 0) hits = names.filter((f) => isAbility(f) && f.includes(`_${stem.slice('Monster_'.length)}_`))
    for (const f of hits) out.add(`${ABILITY_DIR}/${f}`)
  }
  return [...out].sort()
}

/** Camera abilities (`..._Skill01_Camera`, `..._Camera02`): presentation only, defined outside the monster ability files. */
export const isCameraAbility = (name) => /_Camera/.test(name)

export function readListing() {
  return existsSync(LISTING_FILE) ? JSON.parse(readFileSync(LISTING_FILE, 'utf8')) : undefined
}

/**
 * The files the stages need. `readConfig(path)` returns a fetched config or undefined (fetch.mjs runs this before the configs are
 * there: then their ability files are not known yet, and it calls again after fetching them). `listing`: LISTING.json's dirs.
 * Returns { configs, ais, abilityFiles, stems, fixed (FIXED_FILES), byMonster } (paths sorted; byMonster: monster id -> { config, ai }).
 */
export function stageNeeds(d, { readConfig, listing, stages = STAGE_LIST }) {
  const configs = new Set()
  const ais = new Set()
  const stems = new Set()
  const byMonster = new Map()
  for (const def of stages) {
    for (const id of stageMonsterIds(d, def.stage)) {
      if (byMonster.has(id)) continue
      const p = monsterPaths(d, id)
      byMonster.set(id, p)
      if (p.config) configs.add(p.config)
      if (p.ai) ais.add(p.ai)
    }
  }
  for (const c of configs) {
    const config = readConfig(c)
    if (!config) continue
    for (const n of configAbilityNames(config)) {
      const s = abilityStem(n)
      if (s) stems.add(s)
    }
    // The config's own name also names its stem (Monster_W4_Griffin_00_Config.json -> Monster_W4_Griffin_00).
    const own = abilityStem(c.split('/').pop())
    if (own) stems.add(own)
  }
  const abilityFiles = listing?.[ABILITY_DIR] ? abilityFilesOf(stems, listing[ABILITY_DIR]) : []
  return { configs: [...configs].sort(), ais: [...ais].sort(), abilityFiles, stems: [...stems].sort(), fixed: FIXED_FILES, byMonster }
}
