// Reads the common shape of a monster AI file — a state machine on one dynamic value ("AIFlag", a counter, ...):
// each decision is guarded by `flag == n` (plus maybe a phase check), sets the flag to the next value and uses a
// skill — and walks it into a turn pattern. Branches inside a decision (PredicateTaskList) are listed with their
// condition; the walk takes the branch `pickBranch` chooses (default: the "no special state" branch, see below).
// What it cannot see: initial flag values set by ability files (it starts at the smallest guarded value unless told),
// higher-priority decisions guarded by modifiers (lock-ons, counters), and random choices. rotations.mjs records
// those by hand, with the reason.
import { render } from './ai-outline.mjs'

const T = (x) => (x?.$type ?? '').replace('RPG.GameCore.', '')
const fixed = (x) => {
  if (x === null || typeof x !== 'object') return x
  if ('FixedValue' in x && !x.IsDynamic) return fixed(x.FixedValue)
  if ('Value' in x && Object.keys(x).length === 1) return fixed(x.Value)
  return undefined
}

/** Guards of a decision: [{key, value}] equality checks, plus phase checks and anything else as text. */
function guards(decision) {
  const eq = []
  const phase = []
  const other = []
  const visit = (p) => {
    if (!p) return
    const t = T(p)
    if (t === 'ByAnd') return p.PredicateList.forEach(visit)
    if (t === 'ByAny' && p.PredicateList?.length === 1) return visit(p.PredicateList[0])
    if (t === 'ByCompareDynamicValue' && p.CompareType === 'Equal' && fixed(p.CompareValue) !== undefined) {
      const key = fixed(p.DynamicKey)
      if (/phase/i.test(key)) phase.push(`${key}=${fixed(p.CompareValue)}`)
      else eq.push({ key, value: fixed(p.CompareValue) })
      return
    }
    if (t === 'ByCompareMonsterPhase') return void phase.push(`phase${p.CompareType === 'Equal' ? '=' : '>='}${fixed(p.CompareValue)}`)
    other.push(render(p))
  }
  for (const a of decision.ConsiderAxisList ?? []) {
    if (T(a) === 'CheckPredicateAxis') visit(a.Predicate)
    else other.push(render(a))
  }
  const score = Math.max(...(decision.ConsiderAxisList ?? []).map((a) => fixed(a.SuccessScore) ?? fixed(a.CheckScore) ?? 0), 0)
  return { eq, phase, other, score }
}

/** Walks a decision's tasks: returns branches [{cond, skills:[], sets:{key:value|'+n'}}]. */
function branches(tasks, cond = []) {
  let out = [{ cond, skills: [], sets: {} }]
  for (const t of tasks ?? []) {
    const type = T(t)
    if (type === 'SequenceConfig') {
      const sub = branches(t.TaskList, [])
      out = out.flatMap((b) => sub.map((s) => ({ cond: [...b.cond, ...s.cond], skills: [...b.skills, ...s.skills], sets: { ...b.sets, ...s.sets } })))
    } else if (type === 'UseSkill') out.forEach((b) => b.skills.push(t.SkillName))
    else if (type === 'DefineDynamicValue' || type === 'SetDynamicValue')
      out.forEach((b) => (b.sets[fixed(t.DynamicKey)] = fixed(t.ResetValue ?? t.Value)))
    else if (type === 'SetDynamicValueByAddValue') out.forEach((b) => (b.sets[fixed(t.Key)] = `+${fixed(t.AddValue)}`))
    else if (type === 'PredicateTaskList') {
      const p = render(t.Predicate)
      const yes = branches(t.SuccessTaskList ?? [], [`${p}`])
      const no = branches(t.FailedTaskList ?? [], [`NOT ${p}`])
      out = out.flatMap((b) => [...yes, ...no].map((s) => ({ cond: [...b.cond, ...s.cond], skills: [...b.skills, ...s.skills], sets: { ...b.sets, ...s.sets } })))
    }
  }
  return out
}

/** Every decision in the file, flattened (decision groups included), with guards and branches. */
export function decisions(ai) {
  const out = []
  const walk = (list, group, groupPhase, groupOther) => {
    for (const d of list ?? []) {
      if (Array.isArray(d.DecisionList)) {
        const g = guards(d)
        walk(d.DecisionList, d.DecisionGroupName ?? T(d), [...groupPhase, ...g.phase], [...groupOther, ...g.other])
      } else {
        const g = guards(d)
        out.push({ name: d.DecisionName, group, ...g, groupPhase, other: [...g.other, ...groupOther], branches: branches(d.RootTask ? [d.RootTask] : []) })
      }
    }
  }
  walk(ai.DecisionList, undefined, [], [])
  return out
}

/**
 * The turn pattern of a flag-driven AI. Options: key (default: the most-guarded key), start (default: smallest
 * guarded value), phase (only decisions whose phase guard mentions this text, or that have none), pickBranch(branch
 * list) -> index (default: the first branch whose conditions are all negated special states, else 0), maxTurns.
 * Returns {key, start, turns: [{flag, skills, cond, alternatives}], cycleFrom} or undefined if the AI has no flag.
 */
/** Monster phases the AI distinguishes (from phase guards on decisions or groups), e.g. [1, 2]; [] if none. */
export function aiPhases(ai) {
  const s = new Set()
  for (const d of decisions(ai)) for (const p of [...d.phase, ...d.groupPhase]) s.add(Number(p.match(/(\d+)$/)?.[1]))
  return [...s].filter(Number.isFinite).sort()
}

export function walkFlagAi(ai, opts = {}) {
  const ds = decisions(ai)
  const keys = new Map()
  for (const d of ds) for (const g of d.eq) keys.set(g.key, (keys.get(g.key) ?? 0) + 1)
  if (!keys.size) return undefined
  const key = opts.key ?? [...keys].sort((a, b) => b[1] - a[1])[0][0]
  // Phase guards can sit on the decision or on its group (group guards are kept in `groupPhase`).
  const phaseOf = (d) => [...d.phase, ...(d.groupPhase ?? [])]
  const phaseOk = (d) => !opts.phase || !phaseOf(d).length || phaseOf(d).some((p) => p.endsWith(String(opts.phase)))
  const guarded = ds.filter((d) => d.eq.some((g) => g.key === key))
  const values = guarded.filter(phaseOk).flatMap((d) => d.eq.filter((g) => g.key === key).map((g) => g.value))
  if (!values.length) return undefined
  const start = opts.start ?? Math.min(...values)
  const defaultPick = (bs) => {
    const i = bs.findIndex((b) => b.cond.length && b.cond.every((c) => c.startsWith('NOT ') && /OneMore|Mark|Modifier/.test(c)))
    return i >= 0 ? i : 0
  }
  const pick = opts.pickBranch ?? defaultPick
  const turns = []
  const seen = new Map()
  let flag = start
  for (let n = 0; n < (opts.maxTurns ?? 24); n++) {
    if (seen.has(flag)) return { key, start, turns, cycleFrom: seen.get(flag) }
    const d = guarded.find((x) => phaseOk(x) && x.eq.some((g) => g.key === key && g.value === flag))
    if (!d) return { key, start, turns, cycleFrom: undefined, stuckAt: flag }
    seen.set(flag, turns.length)
    const bs = d.branches.filter((b) => b.skills.length)
    const b = bs[pick(bs)] ?? d.branches[0]
    turns.push({
      flag,
      decision: d.name,
      skills: b.skills,
      cond: b.cond,
      alternatives: bs.filter((x) => x !== b).map((x) => ({ skills: x.skills, cond: x.cond })),
      other_guards: d.other,
    })
    const set = b.sets[key]
    if (set === undefined) return { key, start, turns, cycleFrom: undefined, stuckAt: flag, note: 'decision does not change the flag' }
    flag = typeof set === 'string' && set.startsWith('+') ? flag + Number(set.slice(1)) : set
  }
  return { key, start, turns, cycleFrom: undefined }
}
