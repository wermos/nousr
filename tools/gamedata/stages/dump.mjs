// Prints what the game data says about the monsters of one stage: stats, skills (numbers filled in), summons, AI
// file, and the AI outline. Used to write rotations.mjs; re-run it to check a rotation against the data.
// Usage: node tools/gamedata/stages/dump.mjs <StageID> [--no-ai]
import { outline } from './ai-outline.mjs'
import { enemySkills, enemyStats, loadData, readConfig, stageWaves } from './data.mjs'

const d = loadData()
const stageId = Number(process.argv[2])
const showAi = !process.argv.includes('--no-ai')
const stage = d.stages.get(stageId)
if (!stage) throw new Error(`no StageConfig ${stageId}`)
const scale = { eliteGroup: stage.EliteGroup, hardLevelGroup: stage.HardLevelGroup, level: stage.Level }
console.log(`stage ${stageId} ${d.t(stage.StageName)} Lv${stage.Level} HLG ${stage.HardLevelGroup} EliteGroup ${stage.EliteGroup}`)
const seen = new Set()
const queue = stageWaves(stage).flat()
const aiDone = new Set()
while (queue.length) {
  const id = queue.shift()
  if (seen.has(id)) continue
  seen.add(id)
  const e = enemyStats(d, id, scale)
  console.log(`\n== ${id} ${e.name} [${e.rank}] HP ${e.hp.toFixed(0)} ATK ${e.atk.toFixed(1)} DEF ${e.def.toFixed(0)} SPD ${e.spd.toFixed(1)} tough ${e.toughness} (bar ${e.toughness / 3}) weak ${e.weaknesses} res ${JSON.stringify(e.res)} debuffRes ${JSON.stringify(e.debuffRes)} effRES ${e.effectRes.total}`)
  console.log(`   AI ${e.aiPath} seq ${e.aiSequence} summons ${e.summons} custom ${JSON.stringify(e.customValues)} dyn ${JSON.stringify(e.dynamicValues)} abilities ${e.abilities} tags ${e.tags}`)
  for (const s of enemySkills(d, e.monster))
    console.log(`   ${s.skill_id} ${s.key} "${s.name}" [${s.tag}] ${s.damage_type ?? ''} E${s.energy ?? '-'} P${JSON.stringify(s.params)} phases ${s.phases} | ${s.desc}`)
  queue.push(...e.summons)
  if (showAi && e.aiPath && !aiDone.has(e.aiPath)) {
    aiDone.add(e.aiPath)
    const ai = readConfig(e.aiPath)
    console.log(ai ? outline(ai).replace(/^/gm, '   | ') : `   (AI file not fetched: ${e.aiPath})`)
  }
}
