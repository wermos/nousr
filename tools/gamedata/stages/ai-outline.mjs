// Prints a monster AI file (Config/ConfigAI/*.json, a behaviour tree of decisions) as compact pseudo-code, so a
// person can read an enemy's turn pattern. The stage generator's rotations (rotations.mjs) were written from these
// outlines; re-run this to check one.
// Usage: node tools/gamedata/stages/ai-outline.mjs <path to AI json> [more paths...]
//        (paths relative to .gamedata-stages/ are accepted, e.g. Config/ConfigAI/Monster_W4_Serpent_00_AI.json)
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { datamineFile } from '../lib.mjs'

export const STAGES_DIR = resolve(import.meta.dirname, '../../../.gamedata-stages')

/** Collapses the data files' wrappers: {Value: x} -> x, {IsDynamic:false, FixedValue:x} -> x, target aliases -> name. */
function scalar(x) {
  if (x === null || typeof x !== 'object' || Array.isArray(x)) return undefined
  const keys = Object.keys(x)
  if (keys.length === 1 && keys[0] === 'Value') return typeof x.Value === 'object' ? scalar(x.Value) ?? x.Value : x.Value
  if ('FixedValue' in x && !x.IsDynamic) return scalar(x.FixedValue) ?? x.FixedValue
  if (x.IsDynamic && x.PostfixExpr) return `expr(${JSON.stringify(x.PostfixExpr).slice(0, 80)})`
  if (x.$type === 'RPG.GameCore.TargetAlias') return x.Alias
  if (x.$type === 'RPG.GameCore.TargetConcat') return `concat(${(x.TargetTypes ?? []).map(render).join(',')})`
  return undefined
}

const SKIP = new Set(['$type', 'ScoreEvaluatorType', 'ContextScope'])
const TASK_LISTS = ['TaskList', 'SuccessTaskList', 'FailedTaskList', 'OnSuccess', 'OnFail', 'DefaultTaskList']

/** One-line rendering of a predicate / value / small object. */
export function render(x) {
  const s = scalar(x)
  if (s !== undefined) return typeof s === 'string' ? s : JSON.stringify(s)
  if (Array.isArray(x)) return `[${x.map(render).join(', ')}]`
  if (x === null || typeof x !== 'object') return JSON.stringify(x)
  const type = (x.$type ?? '').replace('RPG.GameCore.', '')
  const parts = []
  for (const [k, v] of Object.entries(x)) {
    if (SKIP.has(k)) continue
    if (k === 'TargetType' && scalar(v) === 'Caster') continue
    parts.push(`${k}=${render(v)}`)
  }
  return `${type}(${parts.join(' ')})`
}

/** Multi-line rendering of a task (tasks can contain task lists). */
function task(t, ind, out) {
  if (!t || typeof t !== 'object') return
  const type = (t.$type ?? '').replace('RPG.GameCore.', '')
  const lists = TASK_LISTS.filter((k) => Array.isArray(t[k]))
  if (type === 'SequenceConfig' || type === 'SelectorConfig' || type === 'ParallelConfig') {
    if (type !== 'SequenceConfig') out.push(`${ind}${type}:`)
    for (const c of t.TaskList ?? []) task(c, type === 'SequenceConfig' ? ind : ind + '  ', out)
    return
  }
  if (type === 'UseSkill') return void out.push(`${ind}USE ${t.SkillName}${t.TargetType ? ` -> ${render(t.TargetType)}` : ''}`)
  if (type === 'DefineDynamicValue')
    return void out.push(`${ind}SET ${render(t.DynamicKey)} = ${render(t.ResetValue ?? t.Value)}`)
  if (lists.length) {
    const head = Object.entries(t).filter(([k]) => !SKIP.has(k) && !lists.includes(k)).map(([k, v]) => `${k}=${render(v)}`)
    out.push(`${ind}${type}(${head.join(' ')}):`)
    for (const k of lists) {
      out.push(`${ind}  ${k}:`)
      for (const c of t[k]) task(c, ind + '    ', out)
    }
    return
  }
  out.push(`${ind}${render(t)}`)
}

function decision(d, ind, out) {
  const type = (d.$type ?? '').replace('RPG.GameCore.', '')
  if (Array.isArray(d.DecisionList)) {
    out.push(`${ind}GROUP ${type} "${d.DecisionGroupName ?? ''}"${d.ConsiderAxisList?.length ? ` when ${d.ConsiderAxisList.map(render).join(' & ')}` : ''}`)
    for (const c of d.DecisionList) decision(c, ind + '  ', out)
    return
  }
  out.push(`${ind}DECISION "${d.DecisionName ?? ''}"`)
  for (const a of d.ConsiderAxisList ?? []) out.push(`${ind}  when ${render(a)}`)
  if (d.RootTask) task(d.RootTask, ind + '  ', out)
}

export function outline(json) {
  const out = [`AI ${json.AIName ?? ''}`]
  for (const v of json.VariableList ?? []) out.push(`  var ${v.Name} = ${render(v.Value)}`)
  for (const d of json.DecisionList ?? []) decision(d, '  ', out)
  for (const [k, v] of Object.entries(json)) {
    if (!['AIName', 'VariableList', 'DecisionList'].includes(k)) out.push(`  ${k}: ${render(v).slice(0, 400)}`)
  }
  return out.join('\n')
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('ai-outline.mjs')) {
  for (const p of process.argv.slice(2)) {
    const path = existsSync(p) ? p : datamineFile(resolve(STAGES_DIR, p), p)
    console.log(outline(JSON.parse(readFileSync(path, 'utf8'))))
    console.log()
  }
}
