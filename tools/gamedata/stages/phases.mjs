// Boss phases, decoded from the datamine for ANY multi-phase monster (no per-boss code): how many phases, each phase's Max HP,
// how the phase changes, and what the phase change does. Output: the stage file's `phases` list (framework/endgame/data-report.md,
// "Boss phases"; the engine reads it in src/stage/stage.ts and runs it in src/battle/enemies.ts).
//
// Sources, all from the monster's own files (fetched into .gamedata-stages/, paths mirror the datamine):
//  1. The character config (MonsterTemplateConfig.JsonConfig): `MaxMonsterPhase`, and `PhaseList[i].PhaseMaxHPRatio` - fixed, or a
//     dynamic value whose `DynamicValues.Floats[hash].ReadInfo` names a skill parameter (TriggerKey + Index) of this monster.
//     Left out: 1 (the phase has the listed Max HP). `PhaseList[i].PhaseStanceRatio` the same way for the toughness bar
//     (`stance_ratio`, written only when given; e.g. the AS Conductor's phase 2: PassiveSkill03[1] = 1.75).
//  2. The trigger: a modifier callback in the monster's ability file(s) that runs `SetMonsterPhase` (Inc). `OnLimboWaitHeal` is the
//     callback for "HP reached 0 and the unit is waiting in limbo" -> trigger `hp-zero` (the only kind the engine runs; any other
//     callback is recorded with its event name and the engine warns).
//  3. What the change does: the ability that callback inserts (`TurnInsertAbility`, usually priority MonsterChangePhase), read task
//     by task: `IncludeTaskListTemplate Monster_ChangePhase` (GlobalTaskListTemplate.json: ExitBreakState, SetHP ratio 1 = full HP of
//     the new phase's Max HP, ResetStance = a full, unbroken bar) -> `refill`; `SetActionDelay` on the caster (0 = it acts at once,
//     the same task the game names "ActionImmediately" elsewhere) -> `action_delay`; `DispelStatus` on the caster -> `dispel`;
//     `ForceKill` of `CasterSummonedMinions` -> `kill_summons`; `TurnInsertAbility` of one of its own skills -> `actions`;
//     `DefineDynamicValue AIFlag` -> `ai_flag` (where the AI restarts).
// Branches are read with the default state of a normal battle: a custom-value flag is off (story/variant flags), a modifier the
// predicate names is absent, a monster-ID / template-ID check is false; a phase check picks the branch for the phase being left.
// Each phase's turn pattern comes from the rotation (rotations.mjs by hand, or the automatic AI walk), not from here.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { stepSkills } from './ai-rotation.mjs'
import { EXTRA_DIR, readConfig } from './data.mjs'
import { v } from '../lib.mjs'

const ABILITY_DIR = 'Config/ConfigAbility/Monster'
const TEMPLATE_FILE = 'Config/ConfigGlobalTaskListTemplate/GlobalTaskListTemplate.json'
/** Variants of a monster's ability files the regular endgame never uses (story, other modes). */
const VARIANT = /RLBoss|MainStory|MainStroy|Story|FateRin|LocalLegend|FightFest|Pingshu/i

/** Target aliases that mean the monster itself (in its own ability, or a modifier on it). */
const SELF = new Set(['Caster', 'ModifierOwnerEntity'])
const type = (x) => (typeof x?.$type === 'string' ? x.$type.replace('RPG.GameCore.', '') : undefined)
const fixed = (x) => (x && typeof x === 'object' && x.IsDynamic === false ? v(x.FixedValue) : undefined)

let index
/** Every fetched monster ability file: ability name -> {file, ability}; modifier name -> {file, modifier}. */
export function abilityIndex() {
  if (index) return index
  index = { abilities: new Map(), modifiers: new Map(), files: new Map() }
  const dir = resolve(EXTRA_DIR, ABILITY_DIR)
  if (!existsSync(dir)) return index
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.json') && !f.endsWith('.layout.json'))) {
    const json = JSON.parse(readFileSync(resolve(dir, f), 'utf8').replace(/^﻿/, ''))
    const path = `${ABILITY_DIR}/${f}`
    index.files.set(path, json)
    const addMods = (mods) => { for (const [name, m] of Object.entries(mods ?? {})) if (!index.modifiers.has(name)) index.modifiers.set(name, { file: path, modifier: m }) }
    for (const a of json.AbilityList ?? []) {
      if (typeof a.Name === 'string' && !index.abilities.has(a.Name)) index.abilities.set(a.Name, { file: path, ability: a })
      addMods(a.Modifiers)
    }
    addMods(json.GlobalModifiers)
    addMods(json.ModifierMap)
  }
  return index
}

let templates
function taskTemplate(name) {
  templates ??= new Map((readConfig(TEMPLATE_FILE)?.TaskListTemplate ?? []).map((t) => [t.Name, t.TaskList ?? []]))
  return templates.get(name)
}

/**
 * Walks a task list as a normal battle would run it (see the header for the branch defaults), calling `visit(task)` for every
 * task reached. `leaving` is the phase being left (for `ByCompareMonsterPhase` checks).
 */
export function walkTasks(tasks, visit, leaving, depth = 0) {
  if (!Array.isArray(tasks) || depth > 12) return
  for (const t of tasks) {
    if (!t || typeof t !== 'object') continue
    visit(t)
    const k = type(t)
    if (k === 'PredicateTaskList') {
      const ok = predicate(t.Predicate, leaving)
      walkTasks(ok === false ? t.FailedTaskList : t.SuccessTaskList, visit, leaving, depth + 1)
    } else if (k === 'IncludeTaskListTemplate') {
      walkTasks(taskTemplate(t.Name), visit, leaving, depth + 1)
    } else {
      for (const key of ['TaskList', 'SuccessTaskList', 'OnSuccess']) if (Array.isArray(t[key])) walkTasks(t[key], visit, leaving, depth + 1)
    }
  }
}

/** A predicate's value in a normal battle at the phase change from `leaving` (true / false; true when unknown). */
export function predicate(p, leaving) {
  const k = type(p)
  const inv = p?.Inverse === true
  const out = (x) => (inv ? !x : x)
  switch (k) {
    case 'ByCompareMonsterPhase': {
      const n = fixed(p.CompareValue)
      if (n === undefined) return true
      const ops = { Equal: leaving === n, NotEqual: leaving !== n, Greater: leaving > n, GreaterEqual: leaving >= n, Less: leaving < n, LessEqual: leaving <= n }
      return out(ops[p.CompareType] ?? true)
    }
    case 'ByCheckCustomValueBool': return out(false)
    case 'ByIsContainModifier': return out(false)
    case 'ByCompareMonsterID':
    case 'ByCompareMonsterTemplateID': return out(false)
    case 'ByAnd': return (p.PredicateList ?? []).every((q) => predicate(q, leaving)) ? out(true) : out(false)
    case 'ByAny': return (p.PredicateList ?? []).some((q) => predicate(q, leaving)) ? out(true) : out(false)
    default: return out(true)
  }
}

/** Ability files that define the character config's own skills. */
function filesOf(config) {
  const idx = abilityIndex()
  const names = [
    ...(config.SkillList ?? []).map((s) => s.EntryAbility),
    ...(config.SkillAbilityList ?? []).flatMap((s) => s.AbilityList ?? []),
  ].filter((n) => typeof n === 'string' && !n.startsWith('Monster_Common'))
  // Ranked by how many of the config's skills each file defines (the regular file before a variant's).
  const count = new Map()
  for (const n of names) { const hit = idx.abilities.get(n); if (hit) count.set(hit.file, (count.get(hit.file) ?? 0) + 1) }
  return { files: [...count.keys()].sort((a, b) => count.get(b) - count.get(a)), names }
}

/** Callbacks in these files that change the monster's phase: [{owner (modifier/ability name), event, tasks}]. */
function phaseCallbacks(files) {
  const idx = abilityIndex()
  const found = []
  const hasSetPhase = (tasks) => {
    let yes = false
    const scan = (n) => {
      if (yes || !n || typeof n !== 'object') return
      if (type(n) === 'SetMonsterPhase') yes = true
      for (const x of Array.isArray(n) ? n : Object.values(n)) scan(x)
    }
    scan(tasks)
    return yes
  }
  for (const [name, { file, modifier }] of idx.modifiers) {
    if (!files.includes(file)) continue
    for (const cb of modifier?._CallbackList ?? []) {
      if (hasSetPhase(cb.CallbackConfig)) found.push({ owner: name, event: cb.Event, tasks: cb.CallbackConfig, file })
    }
  }
  return found.sort((a, b) => Number(VARIANT.test(a.owner)) - Number(VARIANT.test(b.owner)) || files.indexOf(a.file) - files.indexOf(b.file))
}

/** Reads one phase change (leaving phase `leaving`): the callback's tasks and the ability it inserts. */
function readChange(cb, leaving, skillKeys) {
  const idx = abilityIndex()
  const enter = { trigger: cb.event === 'OnLimboWaitHeal' ? 'hp-zero' : `event:${cb.event}`, refill: false, dispel: false, kill_summons: false, actions: [] }
  const inserted = []
  let setsPhase = false
  const visit = (t) => {
    const k = type(t)
    if (k === 'SetMonsterPhase') setsPhase = true
    if (k === 'TurnInsertAbility') {
      const name = v(t.AbilityName)
      if (typeof name === 'string') inserted.push(name)
    }
    if (k === 'DispelStatus' && SELF.has(t.TargetType?.Alias)) enter.dispel = true
    if ((k === 'SetDynamicValue' || k === 'DefineDynamicValue') && v(t.DynamicKey) === 'AIFlag') {
      const f = fixed(t.Value) ?? fixed(t.ResetValue)
      if (f !== undefined) enter.ai_flag = f
    }
  }
  walkTasks(cb.tasks, visit, leaving)
  if (!setsPhase) return undefined
  const changeAbilities = []
  for (const name of inserted) {
    const hit = idx.abilities.get(name)
    if (!hit) continue
    const skill = /_Skill(\d+)_/.exec(name)
    // An inserted skill of its own (Yabuli's "All Are Within Me") is an action on entering; anything else is the change itself.
    if (skill && skillKeys.has(`skill${skill[1]}`) && !/ChangePhase|PassiveSkill|Insert/i.test(name.replace(/_Skill\d+_.*$/, ''))) {
      enter.actions.push(`skill${skill[1]}`)
      continue
    }
    changeAbilities.push(name)
    walkTasks(hit.ability.OnStart ?? [], (t) => {
      const k = type(t)
      if (k === 'IncludeTaskListTemplate' && t.Name === 'Monster_ChangePhase') enter.refill = true
      if (k === 'SetActionDelay' && t.TargetType?.Alias === 'Caster') {
        const val = fixed(t.NormalizedValue) ?? fixed(t.Value)
        if (val !== undefined) enter.action_delay = val
      }
      if (k === 'DispelStatus' && SELF.has(t.TargetType?.Alias)) enter.dispel = true
      if (k === 'ForceKill' && t.TargetType?.Alias === 'CasterSummonedMinions') enter.kill_summons = true
      if ((k === 'SetDynamicValue' || k === 'DefineDynamicValue') && v(t.DynamicKey) === 'AIFlag') {
        const f = fixed(t.Value) ?? fixed(t.ResetValue)
        if (f !== undefined) enter.ai_flag = f
      }
      if (k === 'TurnInsertAbility') {
        const n = v(t.AbilityName)
        const s = typeof n === 'string' ? /_Skill(\d+)_/.exec(n) : null
        if (s && skillKeys.has(`skill${s[1]}`)) enter.actions.push(`skill${s[1]}`)
      }
    }, leaving)
  }
  enter.source = `${cb.file}: ${cb.owner} ${cb.event}${changeAbilities.length ? ` -> ${changeAbilities.join(', ')}` : ''}${enter.refill ? ' -> GlobalTaskListTemplate Monster_ChangePhase' : ''}`
  if (enter.actions.length === 0) delete enter.actions
  return enter
}

/**
 * A phase's ratio `field` from the character config (`PhaseMaxHPRatio`: Max HP; `PhaseStanceRatio`: the toughness bar): fixed, or a
 * skill parameter of this monster. Left out: undefined ratio (the caller's default, 1).
 */
function phaseRatio(field, phaseEntry, config, skills) {
  const r = phaseEntry?.[field]
  if (r === undefined) return { ratio: undefined, from: `default (no ${field})` }
  const f = fixed(r)
  if (f !== undefined) return { ratio: f, from: field }
  const hash = r.PostfixExpr?.DynamicHashes?.[0]
  const info = config.DynamicValues?.Floats?.[String(hash)]?.ReadInfo
  if (r.PostfixExpr?.OpCodes === 'AQAR' && info?.Type === 'SkillParam') {
    const s = skills.find((x) => x.key === info.TriggerKey)
    const val = s?.params?.[info.Index]
    if (typeof val === 'number') return { ratio: val, from: `${field} = ${info.TriggerKey} (MonsterSkillConfig ${s.skill_id}) param ${info.Index}` }
  }
  return { ratio: null, from: `${field} not decoded (${JSON.stringify(r).slice(0, 120)})` }
}

/**
 * The `phases` list for a monster with more than one phase, or undefined. `skills`: enemySkills(); `rot`: its rotation (phase
 * patterns in `rot.phases`, else `rot.opening` / `rot.pattern` for phase 1); `jsonConfig`: MonsterTemplateConfig.JsonConfig.
 */
export function decodePhases({ jsonConfig, skills, rot, maxPhaseFromSkills }) {
  const config = jsonConfig ? readConfig(jsonConfig) : undefined
  const max = Math.max(config?.MaxMonsterPhase ?? 1, maxPhaseFromSkills ?? 1)
  if (max < 2) return undefined
  const skillKeys = new Set(skills.filter((s) => !s.missing).map((s) => s.key.toLowerCase()))
  const notes = []
  if (!config) notes.push(`character config ${jsonConfig} not fetched: HP ratios and the phase change are not decoded`)
  const { files } = config ? filesOf(config) : { files: [] }
  if (config && files.length === 0) notes.push('no fetched ability file defines its skills: the phase change is not decoded')
  const callbacks = phaseCallbacks(files)
  const byPhase = new Map()
  for (const p of rot.phases ?? []) if (!byPhase.has(p.phase)) byPhase.set(p.phase, p)
  const out = []
  for (let n = 1; n <= max; n++) {
    const entry = (config?.PhaseList ?? []).find((p) => p.PhaseNum === n)
    const hp = config ? phaseRatio('PhaseMaxHPRatio', entry, config, skills) : { ratio: null, from: 'not fetched' }
    if (hp.ratio === undefined) hp.ratio = 1
    const pat = byPhase.get(n) ?? (n === 1 ? { opening: rot.opening, pattern: rot.pattern } : undefined)
    const phase = { phase: n, hp_ratio: hp.ratio, hp_ratio_source: hp.from }
    // The toughness bar of the phase (Monster_ChangePhase's ResetStance refills it to MaxStance x PhaseStanceRatio); only when given.
    const stance = config ? phaseRatio('PhaseStanceRatio', entry, config, skills) : { ratio: undefined }
    if (stance.ratio !== undefined) Object.assign(phase, { stance_ratio: stance.ratio, stance_ratio_source: stance.from })
    if (pat) {
      // An id "a+b+c" is one turn of several actions (a OneMore chain): kept when every part is a skill.
      const keep = (list) => (list ?? []).filter((k) => stepSkills(k).every((x) => skillKeys.has(x)))
      phase.opening = keep(pat.opening)
      phase.pattern = keep(pat.pattern)
      if (phase.pattern.length === 0 && phase.opening.length === 0) phase.acts = false
    } else notes.push(`phase ${n}: no turn pattern in the rotation; it keeps the previous phase's`)
    if (n > 1) {
      let enter
      for (const cb of callbacks) if ((enter = readChange(cb, n - 1, skillKeys))) break
      phase.enter = enter ?? { trigger: 'unknown', source: 'no SetMonsterPhase callback found in the fetched ability files' }
    }
    out.push(phase)
  }
  return { phases: out, notes, files }
}
