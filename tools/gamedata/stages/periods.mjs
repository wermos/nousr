// Lists the endgame periods in the datamine (Memory of Chaos, Pure Fiction, Apocalyptic Shadow): group id, name, dates (UTC+8,
// the Schedule tables) and the ids the stage list (stages/stage-list.mjs) needs (top-floor maze, node 1/2 stages, Starward Tierce id and its
// stage, period MazeBuff). The first step of a new reset (framework/endgame/new-reset.md): pick the group live on your date.
// Usage: node tools/gamedata/stages/periods.mjs [--from YYYY-MM-DD]     (default: periods ending after today)
// Two groups can share a name and stages (AS 3022 / 3023 "Navigator's Netherveil", 2026-11 and 2026-12): go by the dates.
import { parseArgs } from 'node:util'
import { loadData } from './data.mjs'

const { values } = parseArgs({ options: { from: { type: 'string', default: new Date().toISOString().slice(0, 10) } } })
const d = loadData()
const MODES = [
  { mode: 'moc', groups: 'ChallengeGroupConfig', type: 'Memory', mazes: 'ChallengeMazeConfig', tierce: 'ChallengeMazeTierce', schedule: 'ScheduleDataChallengeMaze' },
  { mode: 'pf', groups: 'ChallengeStoryGroupConfig', mazes: 'ChallengeStoryMazeConfig', tierce: 'ChallengeStoryMazeTierce', schedule: 'ScheduleDataChallengeStory' },
  { mode: 'as', groups: 'ChallengeBossGroupConfig', mazes: 'ChallengeBossMazeConfig', tierce: 'ChallengeBossMazeTierce', schedule: 'ScheduleDataChallengeBoss' },
]
// A Tierce row's field names are obfuscated and change between game versions: find its id and stage by value instead.
const ints = (row) => Object.values(row).flatMap((x) => (Array.isArray(x) ? x : [x])).filter(Number.isInteger)

for (const m of MODES) {
  const schedule = new Map(d.load(m.schedule).map((s) => [s.ID, s]))
  const mazes = d.load(m.mazes)
  const tierces = d.load(m.tierce)
  for (const g of d.load(m.groups)) {
    // Groups without a Starward Tierce are old placeholder rows (e.g. MoC 108 / 109, dated 2033).
    if ((m.type && g.ChallengeGroupType !== m.type) || !g.TierceID) continue
    const s = schedule.get(g.ScheduleDataID)
    if (!s || s.EndTime.slice(0, 10) <= values.from) continue
    const top = mazes.filter((z) => z.GroupID === g.GroupID).sort((a, b) => b.Floor - a.Floor)[0]
    const tierce = tierces.find((t) => ints(t).includes(g.TierceID))
    const starward = tierce && ints(tierce).find((x) => d.stages.has(x) && x !== top?.EventIDList1?.[0] && x !== top?.EventIDList2?.[0])
    console.log(`${m.mode} group ${g.GroupID} "${d.t(g.GroupName)}"  ${s.BeginTime.slice(0, 10)} to ${s.EndTime.slice(0, 10)}  period MazeBuff ${g.MazeBuffID ?? top?.MazeBuffID}`)
    if (top) console.log(`   top floor ${top.Floor}: maze ${top.ID}, node 1 stage ${top.EventIDList1?.[0]}, node 2 stage ${top.EventIDList2?.[0]}`)
    console.log(`   Starward: tierce ${g.TierceID}, stage ${starward ?? '(not found)'}`)
  }
}
