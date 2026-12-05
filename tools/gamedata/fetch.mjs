// Downloads the game data the gamedata scripts read (git-ignored). The ONE fetch helper of this repo: plain HTTPS from
// raw.githubusercontent.com (lib.mjs `download`), no GitHub CLI or sign-in needed.
//
//   node tools/gamedata/fetch.mjs [ref]                       .gamedata/ (the tables below + TextMapEN, ~110 MB),
//                                                             .gamedata/ld/ (collab "LD" tables), .gamedata-merged/
//   node tools/gamedata/fetch.mjs [ref] --stages              ALSO every file already under .gamedata-stages/ (stage tools) and
//                                                             every file the stages of stages/stage-list.mjs need (stages/needs.mjs:
//                                                             each enemy's character config, AI file and ability files)
//   node tools/gamedata/fetch.mjs [ref] --needs               ONLY the stage files of --stages that are not there yet
//   node tools/gamedata/fetch.mjs [ref] --extra <path>...     ONLY these datamine paths into .gamedata-stages/<path>
//                                                             (e.g. ExcelOutput/MazeBuff.json Config/ConfigAI/X_AI.json)
//   node tools/gamedata/fetch.mjs --merge-ld                  ONLY rebuild .gamedata-merged/ from .gamedata/
//   add --verify to download and compare with the local files instead of writing (prints SAME / DIFFERS / MISSING).
//
// `ref` is a commit of DimbreathBot/TurnBasedGameData. Default: the commit in .gamedata/SOURCE.txt (so a missing
// table is fetched at the same commit as the rest), else HEAD. A new reset passes the new commit explicitly.
// The three folders (all the same commit; framework/endgame/new-reset.md):
//   .gamedata/          the ExcelOutput tables below + TextMapEN; ld/ holds the collab characters' *LD tables.
//   .gamedata-merged/   .gamedata/ with each *LD table's rows appended to its base table (Archer 1015, Rin 1508): the
//                       data dir for kit-text.mjs / lc-text.mjs. Kept separate so level-tables.mjs output does not change.
//   .gamedata-stages/   extra files for the stage generator and stage-buffs.mjs, paths mirroring the datamine.
import { copyFileSync, existsSync, readdirSync, readFileSync, appendFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { DEFAULT_DIR, REPO, describeCommit, download, writeAtomic } from './lib.mjs'

const ROOT = resolve(import.meta.dirname, '../..')
const MERGED_DIR = resolve(ROOT, '.gamedata-merged')
const STAGES_DIR = resolve(ROOT, '.gamedata-stages')

const TABLES = [
  // enemies and Memory of Chaos stages
  'HardLevelGroup', 'EliteGroup', 'MonsterConfig', 'MonsterTemplateConfig', 'MonsterSkillConfig',
  'StageConfig', 'ChallengeMazeConfig', 'ChallengeGroupConfig',
  // characters
  'AvatarConfig', 'AvatarPromotionConfig', 'AvatarSkillConfig',
  'AvatarSkillTreeConfig', 'AvatarRankConfig', 'AvatarExRankConfig',
  // buffed ("Nova Flare") kits: per character and version, the replacement ability and eidolon lists
  'AvatarConfigEnhanced',
  // memosprites: the unit, its abilities, and which teammate each teammate-specific ability belongs to
  'AvatarServantConfig', 'AvatarServantSkillConfig', 'AvatarServantSkillLink',
  // light cones and relic sets (tools/gamedata/lc-text.mjs)
  'EquipmentConfig', 'EquipmentSkillConfig', 'RelicSetConfig', 'RelicSetSkillConfig',
  // Elation: each Elation Skill's PriorityValue, the "Participant ID" that orders an Aha Instant (src/battle/elation.ts)
  'ElationSkill',
]
/** Collab characters (Fate/stay night: Archer, Rin Tohsaka, Saber) live in separate *LD tables. */
const LD_TABLES = ['AvatarConfig', 'AvatarPromotionConfig', 'AvatarRankConfig', 'AvatarSkillConfig', 'AvatarSkillTreeConfig']

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    stages: { type: 'boolean', default: false },
    needs: { type: 'boolean', default: false },
    extra: { type: 'boolean', default: false },
    'merge-ld': { type: 'boolean', default: false },
    verify: { type: 'boolean', default: false },
  },
})
const pinned = existsSync(`${DEFAULT_DIR}/SOURCE.txt`) ? readFileSync(`${DEFAULT_DIR}/SOURCE.txt`, 'utf8').split(' ')[0].trim() : ''
// The ref is the first positional unless it looks like a datamine path (--extra lists paths, all containing '/').
const ref = positionals[0] && !positionals[0].includes('/') ? positionals[0] : pinned || 'HEAD'
const extraPaths = values.extra ? positionals.filter((p) => p.includes('/')) : []

/** Downloads `path` into `file`, or with --verify compares it. */
async function get(path, file) {
  const bytes = await download(path, ref)
  if (!values.verify) {
    writeAtomic(file, bytes)
    console.log(`${path}  ${bytes.length} bytes`)
  } else if (!existsSync(file)) console.log(`MISSING  ${path}`)
  else console.log(`${Buffer.compare(bytes, readFileSync(file)) === 0 ? 'SAME   ' : 'DIFFERS'}  ${path}`)
}

/** .gamedata-merged/: every .gamedata table, the five LD tables' rows appended (text-level, so 64-bit hashes survive). */
function mergeLd() {
  mkdirSync(MERGED_DIR, { recursive: true })
  for (const f of readdirSync(DEFAULT_DIR)) {
    if (!f.endsWith('.json') && f !== 'SOURCE.txt') continue
    const name = f.replace(/\.json$/, '')
    const ld = `${DEFAULT_DIR}/ld/${name}LD.json`
    if (!LD_TABLES.includes(name) || !existsSync(ld)) {
      copyFileSync(`${DEFAULT_DIR}/${f}`, `${MERGED_DIR}/${f}`)
      continue
    }
    const base = readFileSync(`${DEFAULT_DIR}/${f}`, 'utf8').trim()
    const extra = readFileSync(ld, 'utf8').trim()
    if (!base.endsWith(']') || !extra.startsWith('[')) throw new Error(`${f}: expected two JSON arrays`)
    writeAtomic(`${MERGED_DIR}/${f}`, `${base.slice(0, -1).trimEnd()}, ${extra.slice(1).trimStart()}`)
    console.log(`merged ${f} + ld/${name}LD.json`)
  }
}

/** Every file under .gamedata-stages/ as a datamine path. */
function stageFiles(dir = STAGES_DIR) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? stageFiles(resolve(dir, e.name)) : e.name.endsWith('.json') && e.name !== 'LISTING.json' ? [relative(STAGES_DIR, resolve(dir, e.name)).replaceAll('\\', '/')] : [],
  )
}

/** A datamine directory's file names at `ref` (GitHub's tree API, no sign-in: one request per path segment, cached by commit in LISTING.json). */
async function listDir(dir, commit, cache) {
  if (cache.commit === commit && cache.dirs?.[dir]) return cache.dirs[dir]
  const api = `https://api.github.com/repos/${REPO}/git/trees`
  let sha = commit
  for (const part of dir.split('/')) {
    const res = await fetch(`${api}/${sha}`, { headers: { Accept: 'application/vnd.github+json' } })
    if (!res.ok) throw new Error(`listing ${dir} @ ${commit}: HTTP ${res.status} (GitHub API without sign-in allows 60 requests an hour)`)
    const entry = (await res.json()).tree.find((e) => e.path === part && e.type === 'tree')
    if (!entry) throw new Error(`listing ${dir} @ ${commit}: no folder ${part}`)
    sha = entry.sha
  }
  const res = await fetch(`${api}/${sha}`, { headers: { Accept: 'application/vnd.github+json' } })
  if (!res.ok) throw new Error(`listing ${dir} @ ${commit}: HTTP ${res.status}`)
  const tree = await res.json()
  if (tree.truncated) throw new Error(`listing ${dir} @ ${commit}: truncated by the API`)
  const names = tree.tree.filter((e) => e.type === 'blob').map((e) => e.path).sort()
  cache.commit = commit
  cache.dirs = { ...(cache.dirs ?? {}), [dir]: names }
  return names
}

/**
 * Every file the stages need (stages/needs.mjs) that is not under .gamedata-stages/ yet: character configs and AI files first, then
 * the ability files their configs name (found in the datamine's directory listing). Missing ones are an error at the end.
 */
async function fetchStageNeeds() {
  const { loadData, readConfig } = await import('./stages/data.mjs')
  const { LISTED_DIRS, LISTING_FILE, readListing, stageNeeds } = await import('./stages/needs.mjs')
  const d = loadData()
  const commit = readFileSync(`${DEFAULT_DIR}/SOURCE.txt`, 'utf8').split(' ')[0].trim()
  const cache = readListing() ?? {}
  if (cache.commit !== commit) cache.dirs = {}
  const listing = {}
  for (const dir of LISTED_DIRS) listing[dir] = await listDir(dir, commit, cache)
  if (!values.verify) writeAtomic(LISTING_FILE, JSON.stringify(cache) + '\n')
  const failed = []
  const fetched = []
  const fetchMissing = async (paths) => {
    for (const p of paths) {
      const file = resolve(STAGES_DIR, p)
      if (existsSync(file) && !values.verify) continue
      try { await get(p, file); fetched.push(p) } catch (e) { failed.push(`${p}: ${e.message}`) }
    }
  }
  const optional = (p) => (existsSync(resolve(STAGES_DIR, p)) ? readConfig(p) : undefined)
  const first = stageNeeds(d, { readConfig: optional, listing })
  await fetchMissing([...first.configs, ...first.ais, ...first.fixed])
  const all = stageNeeds(d, { readConfig: optional, listing })
  await fetchMissing(all.abilityFiles)
  console.log(`stage needs: ${all.configs.length} character configs, ${all.ais.length} AI files, ${all.abilityFiles.length} ability files (${all.stems.length} ability stems); ${fetched.length} fetched now`)
  if (fetched.length && !values.verify) appendFileSync(`${STAGES_DIR}/SOURCE.txt`, `\n${new Date().toISOString().slice(0, 10)} (fetch.mjs, stage needs: stages/needs.mjs): ${fetched.join(', ')} @ ${commit}\n`)
  if (failed.length) throw new Error(`stage files the datamine does not serve (build-stages.mjs will fail on them):\n  ${failed.join('\n  ')}`)
}

if (values['merge-ld']) {
  mergeLd()
} else if (values.needs) {
  await fetchStageNeeds()
} else if (values.extra) {
  if (extraPaths.length === 0) throw new Error('--extra needs datamine paths, e.g. ExcelOutput/MazeBuff.json')
  for (const p of extraPaths) await get(p, resolve(STAGES_DIR, p))
  if (!values.verify) appendFileSync(`${STAGES_DIR}/SOURCE.txt`, `\n${new Date().toISOString().slice(0, 10)} (fetch.mjs --extra): ${extraPaths.join(', ')} @ ${ref}\n`)
} else {
  for (const name of TABLES) await get(`ExcelOutput/${name}.json`, `${DEFAULT_DIR}/${name}.json`)
  await get('TextMap/TextMapEN.json', `${DEFAULT_DIR}/TextMapEN.json`)
  for (const name of LD_TABLES) await get(`ExcelOutput/${name}LD.json`, `${DEFAULT_DIR}/ld/${name}LD.json`)
  // A file the new commit no longer has (a removed monster's AI) is kept as it is, with a warning.
  if (values.stages)
    for (const p of stageFiles())
      await get(p, resolve(STAGES_DIR, p)).catch((e) => console.warn(`WARNING kept the old copy: ${e.message}`))
  if (!values.verify) {
    const commit = await describeCommit(ref)
    writeFileSync(`${DEFAULT_DIR}/SOURCE.txt`, commit)
    mergeLd()
    if (values.stages) appendFileSync(`${STAGES_DIR}/SOURCE.txt`, `\n${new Date().toISOString().slice(0, 10)} (fetch.mjs --stages): every file re-fetched from ${REPO} @ ${commit}\n`)
    console.log(`from ${commit}`)
  }
  if (values.stages) await fetchStageNeeds()
}
