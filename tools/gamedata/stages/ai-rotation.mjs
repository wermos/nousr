// Reads the common shape of a monster AI file — a state machine on one dynamic value ("AIFlag", a counter, ...):
// each decision is guarded by `flag == n` (plus maybe a phase check), sets the flag to the next value and uses a
// skill — and walks it into a turn pattern. Branches inside a decision (PredicateTaskList) are listed with their
// condition; the walk takes the branch `pickBranch` chooses (default: the "no special state" branch, see below).
// Branch steps (2026-12-07, framework ledger 76): a decision whose two branches differ only by "holds OneMore" (the first action of a
// turn that started holding OneMorePerTurn: GlobalModifier_Common_Specific OneMorePerTurn OnPhase1 adds OneMore, LifeTime 1 action) or
// by "its side has fewer than N units" (ByCompareCharacterNumber AllTeamMember Less N) becomes ONE step "first?a:b" / "field<N?a:b"
// (src/stage/stage.ts, EnemyAttack.branch), with `!` after the branch that sets the flag back to this decision (or to one that decides
// the same way: the Judge's AIFlag 8 -> 3); the walk goes on along the other branch. The engine evaluates the condition per action.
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

/**
 * The skill keys a pattern id names: a OneMore chain "a+b+c" its parts, a branch step "first?a:b!" / "field<N?a:b" its two branches,
 * else the id itself.
 */
export function stepSkills(id) {
  // The else branch may itself be a branch step ("first?a!:field<5?b:c", src/stage/stage.ts).
  const br = /^(?:first|afflicted|field<\d+|holds=\w+)\?(\w+)!?:(.+)$/.exec(id)
  if (!br) return id.split('+')
  const rest = br[2].replace(/!$/, '')
  return [br[1], ...(rest.includes('?') ? stepSkills(rest) : [rest])]
}

/** A branch condition the engine evaluates: 'first' (holds OneMore) or 'field<N'; undefined for any other. */
function branchCondition(cond) {
  if (/^ByIsContainModifier\(ModifierName=OneMore\)$/.test(cond)) return 'first'
  const m = /^ByCompareCharacterNumber\(TargetType=AllTeamMember CompareType="Less" CompareNumber=(\d+)\)$/.exec(cond)
  return m ? `field<${m[1]}` : undefined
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
  const next = (b, from) => {
    const set = b.sets[key]
    if (set === undefined) return from
    return typeof set === 'string' && set.startsWith('+') ? from + Number(set.slice(1)) : set
  }
  const decisionAt = (f) => guarded.find((x) => phaseOk(x) && x.eq.some((g) => g.key === key && g.value === f))
  /** The two-branch shape of a decision on an evaluated condition: { cond, yes, no } (one skill each), else undefined. */
  const shape = (d) => {
    const bs = d?.branches.filter((b) => b.skills.length) ?? []
    if (bs.length !== 2 || bs.some((b) => b.skills.length !== 1 || b.cond.length !== 1)) return undefined
    const yes = bs.find((b) => !b.cond[0].startsWith('NOT '))
    const no = bs.find((b) => b.cond[0].startsWith('NOT '))
    if (!yes || !no || no.cond[0] !== `NOT ${yes.cond[0]}`) return undefined
    const cond = branchCondition(yes.cond[0])
    return cond ? { cond, yes, no } : undefined
  }
  /** A branch step for decision `d` at `flag`: its id and the flag the walk goes on with; undefined when not a two-branch decision. */
  const branchStep = (d, bs, flag) => {
    const sh = shape(d)
    if (!sh) return undefined
    const yesTo = next(sh.yes, flag)
    const noTo = next(sh.no, flag)
    // A branch "stays" when it leads back to this decision, or to one that decides the same way and goes on to the same flag.
    const same = (to, other) => {
      if (to === flag) return true
      const sh2 = shape(decisionAt(to))
      return !!sh2 && sh2.cond === sh.cond && sh2.yes.skills[0] === sh.yes.skills[0] && sh2.no.skills[0] === sh.no.skills[0] &&
        next(sh2.no, to) === to && next(sh2.yes, to) === other
    }
    const lc = (b) => b.skills[0].toLowerCase()
    if (yesTo !== noTo && same(yesTo, noTo)) return { id: `${sh.cond}?${lc(sh.yes)}!:${lc(sh.no)}`, next: noTo }
    if (yesTo !== noTo && same(noTo, yesTo)) return { id: `${sh.cond}?${lc(sh.yes)}:${lc(sh.no)}!`, next: yesTo }
    if (yesTo === noTo) return { id: `${sh.cond}?${lc(sh.yes)}:${lc(sh.no)}`, next: yesTo }
    return undefined
  }
  const turns = []
  const seen = new Map()
  let flag = start
  for (let n = 0; n < (opts.maxTurns ?? 24); n++) {
    if (seen.has(flag)) return { key, start, turns, cycleFrom: seen.get(flag) }
    const d = guarded.find((x) => phaseOk(x) && x.eq.some((g) => g.key === key && g.value === flag))
    if (!d) return { key, start, turns, cycleFrom: undefined, stuckAt: flag }
    seen.set(flag, turns.length)
    const bs = d.branches.filter((b) => b.skills.length)
    const step = opts.branchSteps ? branchStep(d, bs, flag) : undefined
    if (step) {
      seen.set(flag, turns.length)
      turns.push({ flag, decision: d.name, skills: [step.id], cond: [], alternatives: [], other_guards: d.other, branch: true })
      flag = step.next
      continue
    }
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
