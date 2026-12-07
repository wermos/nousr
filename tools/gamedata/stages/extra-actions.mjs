// Extra actions ("OneMore"), decoded from a monster's own ability and AI files for ANY monster (no per-boss code). Output: the stage
// file's `extra_turns` ({ skill: n }: after that skill the monster takes n more actions at once, each the next of its own order) and
// `one_more_per_turn` (a holder of the game's OneMorePerTurn: extra actions every turn); the engine runs both in
// src/battle/enemies.ts (`EnemySpec.extraTurns`, `EnemySpec.oneMorePerTurn`).
//
// The game's mechanism (Config/ConfigGlobalModifier/GlobalModifier_Common_Specific.json): the modifier `OneMore` marks an extra
// action (LifeTime 1, it steps at the end of the action phase); `OneMorePerTurn` adds `OneMore` to its owner at the start of each of
// its turns (OnPhase1) and holds `OneMoreCount`, the extra actions still owed (OnActionEnd -1, reset at the turn's end; added with no
// value it starts at 0). A skill that gives extra actions adds `OneMore` and/or sets `OneMorePerTurn.OneMoreCount` to n
// (SetModifierDynamicValue). Several skills branch on "already holds OneMore" (ByIsContainModifier OneMore): for a holder of
// `OneMorePerTurn` both branches are read and the entry is `{ first, other }` when they differ (the turn's first action holds OneMore; a
// later one does not, unless a skill before it added a `OneMore` with a LifeTime that covers it: `holds_after`; review EA-2, the Judge's
// Glower: 2 / 1, Monster_W4_Serpent_01_Skill03_Phase02); a monster without `OneMorePerTurn` reads the "does not hold" branch.
//
// Reading (2026-12-07, framework ledger 74): a holder of OneMorePerTurn takes `HOLDER_EXTRA_ACTIONS_PER_TURN` extra action(s) every
// turn, each the next step of its own order, and max(that, n) after a skill that sets OneMoreCount n; a skill (or the AI decision that
// uses it) that removes `OneMore` from the caster ends the turn's extra actions (`ends_turn`); one that removes `OneMorePerTurn` ends
// them for this turn and later turns (`stops`), until a skill adds it back, directly or through a modifier whose OnDestroy adds it
// (`restarts`: from its next turn, as OnPhase1 has passed); a skill that adds a modifier whose OnCreate / OnStack removes it (the
// Winged Serpent's Charge) stops it too, and removing that modifier (OnDestroy adds it) restarts. A skill that adds a bare `OneMore`
// to the caster (no count) gives 1. Confirmed 2026-12-07 on 24 holder turns in 3 recordings (ledger 74): every turn that starts holding
// OneMorePerTurn has two actions (the Judge 12 of 12, Gepard, Hoolay, the Rebel, the Winged Serpent, the Spectral Envoy).
// Skills whose abilities the game inserts outside the monster's turns (a summon's insert, a teammate's skill, a state's end): the same
// per-skill `stops` / `restarts` apply when the engine runs that event (2026-12-07, ledger 77: the Daybreak rangers' Skill03 inserts
// at their summon remove it, the full tally's Skill05 re-adds it; src/battle/enemies.ts applySkillOneMore, a tally state's enteredBy /
// exitedBy). AI decisions on "holds OneMore" are branch steps evaluated per action (ai-rotation.mjs). Not read: removals behind conditions (the
// Spectral Envoy's Heaven's Fall watcher, Gepard's AICounter 5 watcher, Cocolia's AIFlag watcher) are not read: the holder default holds.
// Evidence: recording 2026.12.07 01.11.22.49 (ledger 74): Hoolay (Monster_W2_LycanKing_00, holder from its battle-start passive) took
// an "Extra Action" after every action of its own turn, each the next step of its pattern; the Rocking Rebel (Monster_W4_Claymore_02)
// swept, then took Performance Rehearsal as its Extra Action (its AI removes OneMorePerTurn there; Time to Rock! removes the Aim
// modifier whose OnDestroy adds it back); recording 2026.12.05 06.42.19.30 3:41-3:46 / 7:01-7:05 (ledger 48): the Judge of Oblivion's
// Hemotort Glower (holds OneMore -> OneMoreCount 2) was followed by TWO extra actions; the Decaying Shadow's opener (Skill01 adds a bare
// OneMore) attacked in its first turn (ledger 74, DR3).
import { readConfig } from './data.mjs'
import { abilityIndex } from './phases.mjs'
import { v } from '../lib.mjs'

/**
 * THE per-turn default: extra actions a OneMorePerTurn holder takes every turn when no skill sets a count. The one place to change
 * if recordings show a holder that does not act twice each turn (open: framework ledger 74, docs/in-game-checks.md "Extra actions").
 */
export const HOLDER_EXTRA_ACTIONS_PER_TURN = 1

const type = (x) => (typeof x?.$type === 'string' ? x.$type.replace('RPG.GameCore.', '') : undefined)
const fixed = (x) => (x && typeof x === 'object' && x.IsDynamic === false ? v(x.FixedValue) : typeof x?.Value === 'number' ? x.Value : undefined)
const named = (x) => (typeof x === 'string' ? x : x?.Value)
const SELF = ['Caster', 'ModifierOwnerEntity']
const onSelf = (t) => t.TargetType === undefined || SELF.includes(t.TargetType?.Alias)

function* tasksOf(list, depth = 0) {
  if (!Array.isArray(list) || depth > 12) return
  for (const t of list) {
    if (!t || typeof t !== 'object') continue
    yield t
    for (const k of ['TaskList', 'SuccessTaskList', 'FailedTaskList', 'OnSuccess']) if (Array.isArray(t[k])) yield* tasksOf(t[k], depth + 1)
  }
}

/** Whether a task list adds `OneMorePerTurn` to the monster itself. */
const addsPerTurn = (list) => [...tasksOf(list)].some((t) => type(t) === 'AddModifier' && named(t.ModifierName) === 'OneMorePerTurn' && onSelf(t))
/** The names of the modifiers a task list removes from the monster itself. */
const removed = (list) => [...tasksOf(list)].filter((t) => type(t) === 'RemoveModifier' && onSelf(t)).map((t) => named(t.ModifierName))

/** The OneMoreCount a task list sets (the largest fixed one), or 1 for a bare `OneMore` added to the caster; undefined when neither. */
function countIn(list) {
  let n
  for (const t of tasksOf(list)) {
    if (type(t) === 'SetModifierDynamicValue' && named(t.ModifierName) === 'OneMorePerTurn' && named(t.DynamicKey) === 'OneMoreCount') {
      const x = fixed(t.NewValue)
      if (typeof x === 'number') n = Math.max(n ?? 0, x)
    }
    if (type(t) === 'AddModifier' && named(t.ModifierName) === 'OneMore' && onSelf(t)) n = Math.max(n ?? 0, 1)
  }
  return n
}

/** The longest LifeTime (in actions; 1 when not given) of a `OneMore` a task list adds to the caster, 0 when it adds none. */
function lifeIn(list) {
  let life = 0
  for (const t of tasksOf(list)) {
    if (type(t) === 'AddModifier' && named(t.ModifierName) === 'OneMore' && onSelf(t)) {
      const x = fixed(t.LifeTime) ?? (typeof t.LifeTime === 'number' ? t.LifeTime : undefined)
      life = Math.max(life, typeof x === 'number' && x >= 1 ? x : 1)
    }
  }
  return life
}

/**
 * The extra actions a skill's abilities give (`n`, undefined when none), with the OneMore branch chosen by `holdsAtStart`, and `holds`:
 * how many of the actions after it still hold `OneMore` (the LifeTime of a `OneMore` it adds, less the action that adds it; the Judge's
 * Glower adds one with LifeTime 2 in its "holds OneMore" branch, so the action after it holds it too).
 */
function skillCount(abilities, holdsAtStart) {
  let n
  let life = 0
  const take = (list) => {
    const c = countIn(list)
    if (c !== undefined) n = Math.max(n ?? 0, c)
    life = Math.max(life, lifeIn(list))
  }
  const visit = (list, depth = 0) => {
    if (!Array.isArray(list) || depth > 12) return
    for (const t of list) {
      if (!t || typeof t !== 'object') continue
      if (type(t) === 'PredicateTaskList' && type(t.Predicate) === 'ByIsContainModifier' && named(t.Predicate.ModifierName) === 'OneMore') {
        const yes = t.Predicate.Inverse === true ? !holdsAtStart : holdsAtStart
        take(yes ? t.SuccessTaskList : t.FailedTaskList)
        continue
      }
      if (['SetModifierDynamicValue', 'AddModifier'].includes(type(t))) take([t])
      for (const k of ['TaskList', 'SuccessTaskList', 'FailedTaskList', 'OnSuccess']) if (Array.isArray(t[k])) visit(t[k], depth + 1)
    }
  }
  for (const a of abilities) visit(a.OnStart)
  return { n, holds: Math.max(0, life - 1) }
}

/**
 * A skill's `extra_turns` entry: a plain count when the skill gives the same whether or not the action holds `OneMore`, else (a holder
 * whose skill branches on it: review EA-2, the Judge's Glower 2 as a turn's first action, 1 otherwise, Monster_W4_Serpent_01_Skill03_Phase02)
 * `{ first, other }` (the "holds OneMore" and the other branch), with `holds_after` `{ first, other }` when the branch leaves `OneMore` on
 * the next action(s). A non-holder never holds OneMore at its first action: its plain count.
 */
function extraTurnsEntry(abilities, holder) {
  const yes = skillCount(abilities, holder)
  if (!holder) return yes.n !== undefined && yes.n > 0 ? yes.n : undefined
  const no = skillCount(abilities, false)
  const first = yes.n ?? 0
  const other = no.n ?? 0
  if (first === other && yes.holds === 0 && no.holds === 0) return first > 0 ? first : undefined
  if (first === 0 && other === 0) return undefined
  return { first, other, ...((yes.holds > 0 || no.holds > 0) && { holds_after: { first: yes.holds, other: no.holds } }) }
}

/** A modifier's callbacks for `events` (ability Modifiers or an ability file's GlobalModifiers: phases.mjs abilityIndex). */
const callbacks = (name, events) => (abilityIndex().modifiers.get(name)?.modifier?._CallbackList ?? []).filter((c) => events.includes(c.Event)).flatMap((c) => c.CallbackConfig ?? [])
/** Whether removing modifier `name` adds OneMorePerTurn back (its OnDestroy callback adds it: the Rebel's Skill03 Aim). */
const destroyAddsPerTurn = (name) => addsPerTurn(callbacks(name, ['OnDestroy']))
/** What adding modifier `name` to itself does to OneMorePerTurn at once (OnCreate / OnStack): 'removes' (the Winged Serpent's Charge), 'adds'. */
function onAdd(name) {
  const list = callbacks(name, ['OnCreate', 'OnStack', 'OnAdd'])
  if (removed(list).includes('OneMorePerTurn')) return 'removes'
  return addsPerTurn(list) ? 'adds' : undefined
}
/** The names of the modifiers a task list adds to the monster itself. */
const added = (list) => [...tasksOf(list)].filter((t) => type(t) === 'AddModifier' && onSelf(t)).map((t) => named(t.ModifierName))

/**
 * From an AI file: per skill used, the modifiers its decision removes from the caster in the same task list as the UseSkill (the
 * Rebel's "else: remove OneMorePerTurn, OneMore, use Skill03"). Skill keys lower case.
 */
function aiRemovals(ai) {
  const out = new Map()
  const visit = (list, depth = 0) => {
    if (!Array.isArray(list) || depth > 16) return
    const names = list.filter((t) => type(t) === 'RemoveModifier' && onSelf(t)).map((t) => named(t.ModifierName))
    const uses = list.filter((t) => type(t) === 'UseSkill').map((t) => String(t.SkillName).toLowerCase())
    if (names.length && uses.length) for (const u of uses) out.set(u, [...(out.get(u) ?? []), ...names])
    for (const t of list) {
      if (!t || typeof t !== 'object') continue
      for (const k of ['TaskList', 'SuccessTaskList', 'FailedTaskList', 'OnSuccess', 'OnFail', 'DefaultTaskList']) if (Array.isArray(t[k])) visit(t[k], depth + 1)
    }
  }
  const decisions = (ds) => { for (const d of ds ?? []) { if (d.DecisionList) decisions(d.DecisionList); if (d.RootTask) visit([d.RootTask]) } }
  decisions(ai?.DecisionList)
  return out
}

/**
 * `{ extraTurns: { skill01: n, ... }, perTurn?, perTurnHolder, source }` for a monster (MonsterTemplateConfig.JsonConfig), or
 * undefined when nothing is decoded. Skill keys are lower case (Skill03 -> skill03). `aiPath`: its AI file (decisions that remove
 * OneMore). `phaseEntries`: the decoded phases (`{phase, enter: {source}}`), so a holder made by a phase change's insert ability
 * counts from that phase (`perTurn.from_phase`).
 */
export function decodeExtraTurns(jsonConfig, { aiPath, phaseEntries = [] } = {}) {
  const config = jsonConfig ? readConfig(jsonConfig) : undefined
  if (!config) return undefined
  const idx = abilityIndex()
  const own = (names) => names.map((n) => idx.abilities.get(n)?.ability).filter(Boolean)
  const passiveNames = [...(config.AbilityList ?? []), ...(config.SkillAbilityList ?? []).filter((s) => !/^Skill\d+$/.test(s.Skill)).flatMap((s) => s.AbilityList ?? [])]
  // A passive adds it, directly or through a modifier it adds to itself whose OnCreate / OnStack adds it (Cocolia's IceValueManage).
  const adders = passiveNames.filter((n) => {
    const a = idx.abilities.get(n)?.ability
    return a && [a.OnStart, a.OnAdd].some((l) => addsPerTurn(l) || added(l).some((m) => onAdd(m) === 'adds'))
  })
  const perTurnHolder = adders.length > 0
  // A holder made only by a phase change's insert ability (Yabuli's PassiveSkill_Insert): from that phase on.
  const fromPhase = perTurnHolder
    ? Math.min(...adders.map((n) => phaseEntries.find((p) => p.enter?.source?.includes(n))?.phase ?? 1))
    : undefined
  const extraTurns = {}
  const endsTurn = new Set()
  const stops = new Set()
  const restarts = new Set()
  const byAi = aiRemovals(aiPath ? readConfig(aiPath) : undefined)
  for (const s of config.SkillAbilityList ?? []) {
    if (!/^Skill\d+$/.test(s.Skill)) continue
    const key = s.Skill.toLowerCase()
    const abilities = own(s.AbilityList ?? [])
    const entry = extraTurnsEntry(abilities, perTurnHolder)
    if (entry !== undefined) extraTurns[key] = entry
    const gone = [...abilities.flatMap((a) => removed(a.OnStart)), ...(byAi.get(key) ?? [])]
    const brought = abilities.flatMap((a) => added(a.OnStart)).filter((m) => m !== 'OneMore' && m !== 'OneMorePerTurn')
    if (gone.includes('OneMorePerTurn') || brought.some((m) => onAdd(m) === 'removes')) stops.add(key)
    else if (gone.includes('OneMore')) endsTurn.add(key)
    if (abilities.some((a) => addsPerTurn(a.OnStart)) || brought.some((m) => onAdd(m) === 'adds') ||
      gone.some((m) => m !== 'OneMorePerTurn' && m !== 'OneMore' && destroyAddsPerTurn(m))) restarts.add(key)
  }
  const perTurn = perTurnHolder && HOLDER_EXTRA_ACTIONS_PER_TURN > 0
    ? {
        extra: HOLDER_EXTRA_ACTIONS_PER_TURN,
        ...(fromPhase > 1 && { from_phase: fromPhase }),
        ...(endsTurn.size && { ends_turn: [...endsTurn] }),
        ...(stops.size && { stops: [...stops] }),
        ...(restarts.size && { restarts: [...restarts] }),
        source: `${jsonConfig}: ${adders.join(', ')} add(s) OneMorePerTurn (extra action(s) each turn: extra-actions.mjs HOLDER_EXTRA_ACTIONS_PER_TURN)` +
          `${endsTurn.size ? `; removes OneMore: ${[...endsTurn].join(', ')}` : ''}${stops.size ? `; removes OneMorePerTurn: ${[...stops].join(', ')}` : ''}` +
          `${restarts.size ? `; adds it back: ${[...restarts].join(', ')}` : ''} (tools/gamedata/stages/extra-actions.mjs)`,
      }
    : undefined
  if (Object.keys(extraTurns).length === 0 && perTurn === undefined) return undefined
  return {
    extraTurns,
    perTurn,
    perTurnHolder,
    source: `${jsonConfig}: ${Object.keys(extraTurns).length ? `skill abilities set OneMorePerTurn.OneMoreCount or add OneMore (${Object.entries(extraTurns).map(([k, n]) => `${k} ${typeof n === 'number' ? n : `${n.first} as a turn's first action, ${n.other} otherwise`}`).join(', ')}); ` : ''}` +
      `branch "holds OneMore" read per action: ${perTurnHolder ? "the turn's first action (its passive adds OneMorePerTurn) and the actions a OneMore with a LifeTime covers" : 'never (no OneMorePerTurn)'} (tools/gamedata/stages/extra-actions.mjs)`,
  }
}
