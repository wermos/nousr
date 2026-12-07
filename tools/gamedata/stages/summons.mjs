// Summons made by a monster's own skill, decoded from its ability files for ANY monster (no per-monster code; datamine audit 2026-12
// B1): the stage file's `skill-summons` interactions (src/stage/interactions.ts; the engine runs them in src/battle/enemyMechanics.ts).
//
// The game's mechanism: a skill's abilities (character config SkillAbilityList, `SkillNN`) run `SummonMonster` tasks. Each names its
// monster by a custom value (`MonsterIDFromCustomValue {Hash}` or a dynamic `MonsterID` whose DynamicHashes[0] is the key's game hash:
// SummonID01 = -289960725) whose value is a monster id (MonsterConfig CustomValues / DynamicValues, else the config's CustomValues),
// and its first turn by `DelayRatio` (x a full action gauge): fixed, or a dynamic value the config's `DynamicValues.Floats[hash]`
// names as a skill parameter. A `ForceKill` of `CasterSummonedMinions` before them sends the earlier summons away (`replace`).
// Branches are walked with the defaults of phases.mjs (a modifier is absent, a custom-value flag off, ...): the Noontide Gryphon's
// Skill02 summons its four Eagles unless it holds `Monster_W4_Griffin_00_NoSummon`.
// A SummonMonster without DelayRatio: the summon's own MonsterTemplateConfig.InitialDelayRatio (B7; absent = 0) - inferred, IN-GAME CHECK.
//
// A `kind: summon` turn gets one too (2026-12-07, framework ledger 76: the Judge's Pheasants act ~0.1 gauge after Execution in Place, not
// a full gauge later): the engine then summons through the interaction (each summon's own first-turn delay) instead of its summon-turn
// reading (a full gauge). A guard "its side has fewer than N units" (ByCompareCharacterNumber AllTeamMember Less N) with N >= 5 is
// implied by the engine's own field cap (5: `Enemies.summonOne`), so it is known; with N < 5 it is a real condition: the interaction
// gets `field_below` N (the smallest such N; the engine summons only while fewer than N enemies stand: review SU-1).
import { readConfig } from './data.mjs'
import { abilityIndex, predicate } from './phases.mjs'
import { gameHash } from './interactions.mjs'
import { v } from '../lib.mjs'

const type = (x) => (typeof x?.$type === 'string' ? x.$type.replace('RPG.GameCore.', '') : undefined)
/** Branch guards whose normal-battle default (phases.mjs `predicate`) is known to hold; any other guard makes the summon unmodelled. */
const KNOWN_GUARDS = new Set(['ByIsContainModifier', 'ByCompareMonsterPhase'])
/** The engine's field cap (src/battle/enemies.ts MAX_FIELD): a "fewer than N units" guard with N at least this always holds there. */
const FIELD_CAP = 5
/** A guard's name: 'field-cap' (fewer than N >= 5 units: the engine's cap), 'field-below:N' (fewer than N < 5 units), else its type. */
export const guardName = (p) => {
  if (type(p) !== 'ByCompareCharacterNumber' || p.TargetType?.Alias !== 'AllTeamMember' || p.CompareType !== 'Less') return type(p)
  const n = fixedNumber(p.CompareNumber)
  if (typeof n !== 'number') return type(p)
  return n >= FIELD_CAP ? 'field-cap' : `field-below:${n}`
}
/** A fixed number: { IsDynamic: false, FixedValue: { Value } }, { Value }, or a plain number. */
const fixedNumber = (x) => (x?.IsDynamic === false ? v(x.FixedValue) : v(x))

/** Walks a task list down the branches phases.mjs's defaults pick, calling `visit(task, guards)` with the guard types passed. */
function walk(tasks, visit, guards = [], depth = 0) {
  if (!Array.isArray(tasks) || depth > 12) return
  for (const t of tasks) {
    if (!t || typeof t !== 'object') continue
    visit(t, guards)
    if (type(t) === 'PredicateTaskList') {
      const ok = predicate(t.Predicate, 1)
      walk(ok === false ? t.FailedTaskList : t.SuccessTaskList, visit, [...guards, guardName(t.Predicate)], depth + 1)
    } else for (const key of ['TaskList', 'SuccessTaskList', 'OnSuccess']) if (Array.isArray(t[key])) walk(t[key], visit, guards, depth + 1)
  }
}

/** The monster id a SummonMonster entry names, from the hash of a custom-value key. */
function summonedId(entry, values) {
  const hash = entry.MonsterIDFromCustomValue?.Hash ?? entry.MonsterID?.PostfixExpr?.DynamicHashes?.[0]
  const fixed = entry.MonsterID?.IsDynamic === false ? v(entry.MonsterID.FixedValue) : undefined
  if (typeof fixed === 'number') return { id: fixed, from: 'fixed MonsterID' }
  if (typeof hash !== 'number') return undefined
  for (const [key, val] of Object.entries(values)) if (gameHash(key) === hash && typeof val === 'number' && val > 0) return { id: val, from: key }
  return { id: undefined, from: `custom value #${hash} (no key of this monster hashes to it)` }
}

/** A DelayRatio: fixed, or a skill parameter named by the config's DynamicValues. */
function delayOf(task, config, skills) {
  const d = task.DelayRatio
  if (d === undefined) return undefined
  if (d.IsDynamic === false) return { value: v(d.FixedValue), from: 'fixed DelayRatio' }
  const hash = d.PostfixExpr?.DynamicHashes?.[0]
  const info = config.DynamicValues?.Floats?.[String(hash)]?.ReadInfo
  if (d.PostfixExpr?.OpCodes === 'AQAR' && info?.Type === 'SkillParam') {
    const s = skills.find((x) => !x.missing && x.key === info.TriggerKey)
    const val = s?.params?.[info.Index]
    if (typeof val === 'number') return { value: val, from: `${info.TriggerKey}[${info.Index}]` }
  }
  return { value: undefined, from: `DelayRatio not decoded (${JSON.stringify(d).slice(0, 100)})` }
}

/**
 * `skill-summons` interactions for a monster: one per skill whose abilities summon. `e`: enemyStats(); `skills`: enemySkills();
 * `attacks`: the profile's attacks; `keyOf(monsterId)`: the stage key of a summon (undefined when it is not in its SummonIDList);
 * `initialDelayOf(monsterId)`: that summon's template InitialDelayRatio.
 */
export function decodeSkillSummons({ e, skills, attacks, keyOf, initialDelayOf }) {
  const file = e.template.JsonConfig
  if (!file) return []
  const config = readConfig(file)
  const idx = abilityIndex()
  // `_SummonID01`.. = MonsterConfig SummonIDList[0].. (the convention the Conductor's battle event uses, framework ledger 49).
  const listed = Object.fromEntries(e.summons.map((id, i) => [`_SummonID${String(i + 1).padStart(2, '0')}`, id]))
  const values = { ...listed, ...(config.CustomValues ?? {}), ...e.customValues, ...e.dynamicValues }
  const out = []
  for (const s of config.SkillAbilityList ?? []) {
    if (!/^Skill\d+$/.test(s.Skill)) continue
    const id = s.Skill.toLowerCase()
    const attack = attacks.find((a) => a.id === id)
    if (!attack) continue
    const summons = []
    const notes = []
    let replace = false
    let fieldBelow
    const found = []
    for (const name of s.AbilityList ?? []) {
      const hit = idx.abilities.get(name)
      if (!hit) continue
      walk(hit.ability.OnStart ?? [], (t, guards) => {
        const k = type(t)
        if (k === 'ForceKill' && t.TargetType?.Alias === 'CasterSummonedMinions' && summons.length === 0) replace = true
        if (k !== 'SummonMonster') return
        found.push(`${hit.file}: ${name}`)
        const unknown = guards.filter((g) => !KNOWN_GUARDS.has(g) && g !== 'field-cap' && !g.startsWith('field-below:'))
        if (unknown.length) { notes.push(`${name}: a SummonMonster behind ${unknown.join(' / ')} (a branch the generator does not evaluate)`); return }
        for (const g of guards) if (g.startsWith('field-below:')) fieldBelow = Math.min(fieldBelow ?? Infinity, Number(g.slice('field-below:'.length)))
        const delay = delayOf(t, config, skills)
        for (const entry of t.SummonMonsterDataList ?? []) {
          const m = summonedId(entry, values)
          const key = m?.id !== undefined ? keyOf(m.id) : undefined
          if (key === undefined) { notes.push(`a SummonMonster entry not resolved (${m?.from ?? 'no monster id'})`); continue }
          const d = delay ?? { value: initialDelayOf(m.id), from: `no DelayRatio: the summon's InitialDelayRatio (inferred)` }
          if (typeof d.value !== 'number') { notes.push(`${key}: ${d.from}`); continue }
          summons.push({ key, delay: +d.value.toFixed(6), from: `${m.from}, delay ${d.from}` })
        }
      })
    }
    if (summons.length === 0 && notes.length === 0) continue
    // A summon turn not fully decoded keeps the engine's summon-turn reading (no interaction, no warning: as before 2026-12-07).
    if (attack.kind === 'summon' && notes.length > 0) continue
    out.push({
      kind: 'skill-summons',
      skill: id,
      summons: summons.map(({ key, delay }) => ({ key, delay })),
      replace,
      ...(fieldBelow !== undefined && { field_below: fieldBelow }),
      ...(notes.length && { modelled: false, text: `summons on ${id} not run: ${[...new Set(notes)].join('; ')}` }),
      covers: [...new Set(summons.map((x) => `summon:${x.key}`))],
      source: `${[...new Set(found)].join(', ')}: SummonMonster ${summons.map((x) => `${x.key} (${x.from})`).join(', ')}${replace ? '; ForceKill CasterSummonedMinions first (the earlier ones leave)' : ''}${fieldBelow !== undefined ? `; only while its side has fewer than ${fieldBelow} units (ByCompareCharacterNumber AllTeamMember Less ${fieldBelow})` : ''} (tools/gamedata/stages/summons.mjs)`,
    })
  }
  return out
}
