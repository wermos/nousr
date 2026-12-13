// "When other friendly units are defeated, this unit immediately takes action and uses <skill> once; with several of them, only one
// is set off" (Black Tide's Corroded Axe's "Bitter Fracture", PF 2028 Node 2), decoded for ANY monster from its own ability files
// (local fork, 2026-12-13; framework job pf-dmg, audit-boss-mechanics-2026-12-10 item 3). Output: the stage file's `revenge-action`
// interaction (src/stage/interactions.ts; run by src/battle/revengeAction.ts through src/battle/enemyMechanics.ts).
//
// The game's mechanism (Monster_W2_Valkyrie01_02_Ability.json):
// - a passive (character config AbilityList / a non-SkillNN SkillAbilityList entry) adds a modifier P to the Caster;
// - P's `OnListenCharacterDie`, when the one defeated is on TeamDark, is not P's owner, is no battle event entity, and P's owner has its
//   flag F at 0 and is not Weakness Broken / controlled / disabled: `Retarget` AllDarkTeam (P holders with F 0 and free, ByRandom,
//   MaxNumber 1) -> F = 1, AIFlag = n (its AI then picks that skill), `SetActionDelay 0` (it acts at once); every other P holder F = 2
//   (blocked);
// - the skill's ability (`..._SkillNN_...`) sets F back to 0 on every P holder -> `attack: "skillNN"`;
// - P's `OnBeingBreak` and `OnModifierAdd` of a Break / STAT_CTRL / DisableAction modifier on the chosen one set F = 0 and AIFlag = 1 on
//   every holder (the attack is called off; required);
// - a chosen one that dies sets F back to 0 on the others (P's first OnListenCharacterDie branch).
// Anything else on the path (no SetActionDelay 0, no AIFlag, no skill that resets F, no abort) leaves the monster out with a note.
import { readConfig } from './data.mjs'
import { abilityIndex } from './phases.mjs'
import { v } from '../lib.mjs'

const type = (x) => (typeof x?.$type === 'string' ? x.$type.replace('RPG.GameCore.', '') : undefined)
const named = (x) => (typeof x === 'string' ? x : x?.Value ?? x?.Alias)
const fixed = (x) => (x?.IsDynamic === false ? v(x.FixedValue) : typeof x === 'number' ? x : undefined)

/** Every task object under `node` (depth first), with the predicates guarding it. */
function* walk(node, guards = []) {
  if (Array.isArray(node)) { for (const x of node) yield* walk(x, guards); return }
  if (node === null || typeof node !== 'object') return
  if (typeof node.$type === 'string') yield { t: node, guards }
  const g = type(node) === 'PredicateTaskList' ? [...guards, node.Predicate] : guards
  for (const [k, x] of Object.entries(node)) if (k !== 'Predicate') yield* walk(x, g)
}
/** Every predicate under `p` (ByAnd lists flattened). */
const preds = (p) => (p == null ? [] : type(p) === 'ByAnd' ? (p.PredicateList ?? []).flatMap(preds) : [p])
const callbacks = (m, event) => (m?._CallbackList ?? []).filter((c) => c.Event === event).flatMap((c) => c.CallbackConfig ?? [])
const setsValue = (t, key, value) => type(t) === 'SetDynamicValue' && named(t.DynamicKey) === key && fixed(t.Value) === value

/** `revenge-action` interactions for a monster (`e`: enemyStats(), `skills`: enemySkills()). */
export function decodeRevengeAction({ e, skills }) {
  const file = e.template.JsonConfig
  const config = file ? readConfig(file) : undefined
  if (!config) return []
  const idx = abilityIndex()
  const passives = [...(config.AbilityList ?? []), ...(config.SkillAbilityList ?? []).filter((s) => !/^Skill\d+$/.test(s.Skill)).flatMap((s) => s.AbilityList ?? [])]
  const skillAbilities = (config.SkillAbilityList ?? []).filter((s) => /^Skill\d+$/.test(s.Skill)).flatMap((s) => (s.AbilityList ?? []).map((n) => ({ skill: s.Skill, name: n })))
  const out = []
  for (const name of passives) {
    const hit = idx.abilities.get(name)
    if (!hit) continue
    for (const add of hit.ability.OnStart ?? []) {
      if (type(add) !== 'AddModifier' || named(add.TargetType) !== 'Caster') continue
      const pName = named(add.ModifierName)
      const p = idx.modifiers.get(pName)?.modifier
      const die = callbacks(p, 'OnListenCharacterDie')
      if (die.length === 0) continue
      // The pick: a Retarget whose tasks set AIFlag and SetActionDelay 0.
      const pick = [...walk(die)].find(({ t }) => type(t) === 'Retarget' && (t.TaskList ?? []).some((x) => type(x) === 'SetActionDelay' && fixed(x.Value) === 0) &&
        (t.TaskList ?? []).some((x) => type(x) === 'SetDynamicValue' && named(x.DynamicKey) === 'AIFlag'))
      if (!pick) continue
      const src = `${hit.file}: ${name} AddModifier ${pName}`
      const problems = []
      const flagTask = pick.t.TaskList.find((x) => type(x) === 'SetDynamicValue' && named(x.DynamicKey) !== 'AIFlag' && fixed(x.Value) === 1)
      const flag = named(flagTask?.DynamicKey)
      if (flag === undefined) problems.push('the pick sets no flag to 1')
      const aiFlag = fixed(pick.t.TaskList.find((x) => named(x.DynamicKey) === 'AIFlag')?.Value)
      // Who sets it off: another TeamDark unit (not the owner, no battle event entity).
      const g = pick.guards.flatMap(preds)
      const team = g.some((x) => type(x) === 'ByTargetTeam' && named(x.TargetType) === 'ParamEntity' && named(x.Team) === 'TeamDark')
      const notSelf = g.some((x) => type(x) === 'ByCompareTarget' && x.Inverse === true && named(x.CompareType) === 'ModifierOwnerEntity')
      if (!team || !notSelf) problems.push('the defeat it listens to is not "another unit of its team"')
      if (named(pick.t.TargetType) !== 'AllDarkTeam' || pick.t.ByRandom !== true || fixed(pick.t.MaxNumber) !== 1) problems.push('the pick is not one random unit of its team')
      // The others are blocked: a Retarget in the same branch that sets the flag of the others to 2.
      const blocks = flag !== undefined && [...walk(die)].some(({ t }) => type(t) === 'Retarget' && t !== pick.t && (t.TaskList ?? []).some((x) => setsValue(x, flag, 2)))
      if (!blocks) problems.push('the other holders are not blocked')
      // The attack: the skill whose ability sets the flag back to 0.
      const resets = flag === undefined ? [] : skillAbilities.filter(({ name: n }) => {
        const a = idx.abilities.get(n)?.ability
        return a && [...walk([a.OnStart ?? [], a.OnAdd ?? []])].some(({ t }) => setsValue(t, flag, 0))
      })
      const skill = [...new Set(resets.map((r) => r.skill))]
      if (skill.length !== 1) problems.push(`${skill.length} skills set ${flag} back to 0`)
      const attack = skill.length === 1 ? skill[0].toLowerCase() : undefined
      if (attack !== undefined && !skills.some((s) => !s.missing && s.key === skill[0])) problems.push(`${skill[0]} is not one of its skills`)
      // Called off on a break and on control (required: the engine runs only that variant).
      const aborts = (tasks) => [...walk(tasks)].some(({ t }) => type(t) === 'IncludeTaskListTemplate' || setsValue(t, flag, 0))
      if (!aborts(callbacks(p, 'OnBeingBreak'))) problems.push('no abort on a Weakness Break')
      if (!aborts(callbacks(p, 'OnModifierAdd'))) problems.push('no abort on control')
      if (problems.length) { out.push({ kind: 'note', modelled: false, text: `${pName}: revenge action not run: ${problems.join('; ')}`, source: `${src} (tools/gamedata/stages/revenge-action.mjs)` }); continue }
      out.push({
        kind: 'revenge-action',
        attack,
        modifier: pName,
        source: `${src}: OnListenCharacterDie (another TeamDark unit, not a battle event) -> Retarget one random free holder with ${flag} 0: ${flag} = 1, AIFlag = ${aiFlag}, SetActionDelay 0; the others ${flag} = 2; ${resets.map((r) => r.name).join(' / ')} sets ${flag} = 0; OnBeingBreak / OnModifierAdd (Break, STAT_CTRL, DisableAction) call it off (tools/gamedata/stages/revenge-action.mjs)`,
      })
    }
  }
  return out
}
