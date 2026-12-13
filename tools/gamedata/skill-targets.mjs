// Writes data/skill-targets.json: for every playable character (AvatarConfig, and each buffed version in AvatarConfigEnhanced as
// `<id>b<EnhancedID>`), the target selection of its Basic ATK, Skill and Ultimate as the game defines it: the character config's
// (AvatarConfig JsonPath) SkillList entry Skill01 / Skill02 / Skill03 `TargetInfo` { TargetType, SubTargetType }.
// Local fork 2026-12-13 (framework job recheck-fixes, PH-SD): Phainon's Talent counts an ally ability as targeting him when he is in
// its selected targets (`Avatar_Phainon_00_PassiveSkill01` OnListenBeforeSkillUse: ByTargetListIntersects
// ParamEntitySkillTargetEntityList / ParamEntitySkillSubTargetEntityList with Caster); Dan Heng PT's Ultimate selects AllEnemy, so
// its all-ally Shield does not target him (the user's recording 2026.12.04 07.16.23.11, ~0:29-0:32: +0 Coreflame).
// Usage: node tools/gamedata/skill-targets.mjs [--check] [--out <file>]
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { DEFAULT_DIR, datamineFile, readTable, writeAtomic } from './lib.mjs'

const { values } = parseArgs({ options: { check: { type: 'boolean', default: false }, out: { type: 'string' } } })
const out = resolve(values.out ?? resolve(import.meta.dirname, '../../data/skill-targets.json'))
const source = readFileSync(datamineFile(`${DEFAULT_DIR}/SOURCE.txt`, 'SOURCE.txt'), 'utf8').split(/\s/)[0]

const KINDS = { basic: 'Skill01', skill: 'Skill02', ultimate: 'Skill03' }
const problems = []
/** A character config's selection per action kind. */
function selections(id, jsonPath) {
  const file = datamineFile(`${DEFAULT_DIR}/${jsonPath}`, jsonPath)
  if (!existsSync(file)) { problems.push(`${id}: ${jsonPath} not fetched`); return undefined }
  const cfg = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''))
  const row = {}
  for (const [kind, name] of Object.entries(KINDS)) {
    const s = (cfg.SkillList ?? []).find((x) => x.Name === name)
    const ti = s?.TargetInfo
    if (typeof ti?.TargetType !== 'string') continue // e.g. a character without a Skill in this slot
    row[kind] = ti.SubTargetType !== undefined ? { target: ti.TargetType, sub: ti.SubTargetType } : { target: ti.TargetType }
  }
  return row
}

const result = {}
for (const a of readTable(DEFAULT_DIR, 'AvatarConfig')) {
  if (typeof a.JsonPath !== 'string' || a.JsonPath === '') continue
  const row = selections(String(a.AvatarID), a.JsonPath)
  if (row && Object.keys(row).length > 0) result[String(a.AvatarID)] = row
}
// The collab ("LD") characters (Saber 1014, Archer 1015, Gilgamesh 1509) are not in AvatarConfig: their rows are in AvatarConfigLD
// (fetch.mjs puts it in .gamedata/ld/). Without them a Phainon team with one of them stopped the run (local fork 2026-12-13).
const ldFile = datamineFile(`${DEFAULT_DIR}/ld/AvatarConfigLD.json`, 'ExcelOutput/AvatarConfigLD.json')
if (!existsSync(ldFile)) problems.push('AvatarConfigLD not fetched (node tools/gamedata/fetch.mjs)')
else for (const a of JSON.parse(readFileSync(ldFile, 'utf8').replace(/^﻿/, ''))) {
  if (typeof a.JsonPath !== 'string' || a.JsonPath === '' || result[String(a.AvatarID)] !== undefined) continue
  const row = selections(String(a.AvatarID), a.JsonPath)
  if (row && Object.keys(row).length > 0) result[String(a.AvatarID)] = row
}
for (const e of readTable(DEFAULT_DIR, 'AvatarConfigEnhanced')) {
  const base = result[String(e.AvatarID)]
  // A buffed version keeps the character config unless its row names another one.
  const row = typeof e.JsonPath === 'string' && e.JsonPath !== '' ? selections(`${e.AvatarID}b${e.EnhancedID}`, e.JsonPath) : base
  if (row) result[`${e.AvatarID}b${e.EnhancedID}`] = row
}
if (problems.length > 0) throw new Error(`skill-targets:\n  ${problems.join('\n  ')}`)
const sorted = Object.fromEntries(Object.keys(result).sort().map((k) => [k, result[k]]))
const doc = {
  source: `DimbreathBot/TurnBasedGameData @ ${source.slice(0, 7)}: AvatarConfig / AvatarConfigEnhanced JsonPath -> character config SkillList ` +
    'Skill01 (basic) / Skill02 (skill) / Skill03 (ultimate) TargetInfo (tools/gamedata/skill-targets.mjs)',
  characters: sorted,
}
const bytes = `${JSON.stringify(doc, null, 2)}\n`
if (values.check) {
  const have = existsSync(out) ? readFileSync(out, 'utf8') : ''
  if (have !== bytes) { console.error(`skill-targets --check: ${out} differs from the data (rerun without --check)`); process.exit(1) }
  console.log(`skill-targets --check: ok (${Object.keys(sorted).length} characters)`)
} else {
  writeAtomic(out, bytes)
  console.log(`skill-targets: ${Object.keys(sorted).length} characters -> ${out}`)
}
