// Extra actions ("OneMore"), decoded from a monster's own ability files for ANY monster (no per-boss code). Output: the stage file's
// `extra_turns` ({ skill: n }: after that skill the monster takes n more actions at once, each the next of its own order; the engine
// runs it in src/battle/enemies.ts, `EnemySpec.extraTurns`).
//
// The game's mechanism (Config/ConfigGlobalModifier/GlobalModifier_Common_Specific.json): the modifier `OneMore` marks an extra
// action; `OneMorePerTurn` holds `OneMoreCount`, the extra actions still owed (OnActionEnd -1, reset at the turn's end). A skill that
// gives extra actions adds `OneMore` and sets `OneMorePerTurn.OneMoreCount` to n (SetModifierDynamicValue). Several skills branch on
// "already holds OneMore" (ByIsContainModifier OneMore): the branch read is the one a monster is in when it uses the skill as the
// FIRST action of its turn: holding OneMore when the monster's own abilities give it `OneMorePerTurn` at the start (its OnPhase1
// adds OneMore), not holding it otherwise.
// Evidence for that reading: recording 2026.12.05 06.42.19.30 (Phainon team, MoC 12 node 3) 3:41-3:46 and 7:01-7:05 - the Judge of
// Oblivion's Hemotort Glower (Skill03: holds OneMore -> OneMoreCount 2) was followed by TWO extra actions (Hemotort Teethgrind,
// then Execution in Place) while it stayed at the top of the action bar.
import { readConfig } from './data.mjs'
import { abilityIndex } from './phases.mjs'
import { v } from '../lib.mjs'

const type = (x) => (typeof x?.$type === 'string' ? x.$type.replace('RPG.GameCore.', '') : undefined)
const fixed = (x) => (x && typeof x === 'object' && x.IsDynamic === false ? v(x.FixedValue) : typeof x?.Value === 'number' ? x.Value : undefined)
const named = (x) => (typeof x === 'string' ? x : x?.Value)

function* tasksOf(list, depth = 0) {
  if (!Array.isArray(list) || depth > 12) return
  for (const t of list) {
    if (!t || typeof t !== 'object') continue
    yield t
    for (const k of ['TaskList', 'SuccessTaskList', 'FailedTaskList', 'OnSuccess']) if (Array.isArray(t[k])) yield* tasksOf(t[k], depth + 1)
  }
}

/** Whether a task list adds `OneMorePerTurn` to the monster itself. */
const addsPerTurn = (list) => [...tasksOf(list)].some((t) => type(t) === 'AddModifier' && named(t.ModifierName) === 'OneMorePerTurn' &&
  ['Caster', 'ModifierOwnerEntity'].includes(t.TargetType?.Alias))

/** The OneMoreCount a task list sets (the largest fixed one), or undefined. */
function countIn(list) {
  let n
  for (const t of tasksOf(list)) {
    if (type(t) === 'SetModifierDynamicValue' && named(t.ModifierName) === 'OneMorePerTurn' && named(t.DynamicKey) === 'OneMoreCount') {
      const x = fixed(t.NewValue)
      if (typeof x === 'number') n = Math.max(n ?? 0, x)
    }
  }
  return n
}

/** The extra actions a skill's abilities give, with the OneMore branch chosen by `holdsAtStart`. */
function skillCount(abilities, holdsAtStart) {
  let n
  const visit = (list, depth = 0) => {
    if (!Array.isArray(list) || depth > 12) return
    for (const t of list) {
      if (!t || typeof t !== 'object') continue
      if (type(t) === 'PredicateTaskList' && type(t.Predicate) === 'ByIsContainModifier' && named(t.Predicate.ModifierName) === 'OneMore') {
        const yes = t.Predicate.Inverse === true ? !holdsAtStart : holdsAtStart
        const c = countIn(yes ? t.SuccessTaskList : t.FailedTaskList)
        if (c !== undefined) n = Math.max(n ?? 0, c)
        continue
      }
      if (type(t) === 'SetModifierDynamicValue') {
        const c = countIn([t])
        if (c !== undefined) n = Math.max(n ?? 0, c)
      }
      for (const k of ['TaskList', 'SuccessTaskList', 'FailedTaskList', 'OnSuccess']) if (Array.isArray(t[k])) visit(t[k], depth + 1)
    }
  }
  for (const a of abilities) visit(a.OnStart)
  return n
}

/**
 * `{ extraTurns: { skill01: n, ... }, perTurnHolder, source }` for a monster (MonsterTemplateConfig.JsonConfig), or undefined when
 * nothing is decoded. Skill keys are lower case (Skill03 -> skill03).
 */
export function decodeExtraTurns(jsonConfig) {
  const config = jsonConfig ? readConfig(jsonConfig) : undefined
  if (!config) return undefined
  const idx = abilityIndex()
  const own = (names) => names.map((n) => idx.abilities.get(n)?.ability).filter(Boolean)
  const passives = own([...(config.AbilityList ?? []), ...(config.SkillAbilityList ?? []).filter((s) => !/^Skill\d+$/.test(s.Skill)).flatMap((s) => s.AbilityList ?? [])])
  const perTurnHolder = passives.some((a) => addsPerTurn(a.OnStart) || addsPerTurn(a.OnAdd))
  const extraTurns = {}
  for (const s of config.SkillAbilityList ?? []) {
    if (!/^Skill\d+$/.test(s.Skill)) continue
    const n = skillCount(own(s.AbilityList ?? []), perTurnHolder)
    if (n !== undefined && n > 0) extraTurns[s.Skill.toLowerCase()] = n
  }
  if (Object.keys(extraTurns).length === 0) return undefined
  return {
    extraTurns,
    perTurnHolder,
    source: `${jsonConfig}: skill abilities set OneMorePerTurn.OneMoreCount (${Object.entries(extraTurns).map(([k, n]) => `${k} ${n}`).join(', ')}); ` +
      `branch "holds OneMore" read as ${perTurnHolder ? 'true (its passive adds OneMorePerTurn)' : 'false'} (tools/gamedata/stages/extra-actions.mjs)`,
  }
}
