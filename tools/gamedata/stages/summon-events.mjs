// Summon timers ("Summon the Pack", "Lysisgenesis"): a battle event a monster creates that summons on its own turns, decoded from the
// monster's own files for ANY monster (no per-monster code; 2026-12-07, framework ledger 74). Output: the stage file's `summon-timer`
// interaction (src/stage/interactions.ts; the engine runs it in src/battle/enemyMechanics.ts).
//
// The game's mechanism, read task by task:
//  1. A passive ability of the monster (character config AbilityList, or a non-SkillNN entry of SkillAbilityList) runs
//     `CreateBattleEvent EventID=E` (with `DynamicValues`: names the event's abilities read, each a dynamic value of the monster).
//     Branches are walked with phases.mjs's defaults (a custom-value flag off, a modifier absent).
//  2. BattleEventConfig E: SPD = interactions.mjs `battleEventSpd` (the `BaseSpeed` override times the HardLevelGroup's SPD ratio when
//     `HardLevel`; the `Speed` field unscaled: three videos of Hoolay's "Summon the Pack", policy-study-moc1036-n1.md E1);
//     its ability's `OnAdd`: `SetActionDelay` 0 = it acts at once when it appears; the modifier it adds to itself runs, at the start of
//     each of its turns (`OnPhase1`), `TurnInsertAbility X`, behind `ByCompareCharacterNumber AllDarkTeam Less N` = only while its side
//     has fewer than N units (`field_below`).
//  3. Ability X, walked once per phase of the summoner (`ByCompareMonsterPhase` against that phase): each `SummonMonster` is one summon;
//     a `RandomConfig` (OddsList, RandomUnique) whose alternatives each summon one monster is one summon of one of them, at those odds
//     (an odds value is a fixed number or a `SetDynamicValue` earlier in X, read on the default branch); its `DelayRatio` (first turn
//     after that many gauges): fixed, or a dynamic value named by the CreateBattleEvent's DynamicValues (or the config's), resolved
//     to a skill parameter; without one, the summon's own InitialDelayRatio (summons.mjs, inferred). The monster comes from a custom
//     value (summons.mjs `summonedId`), also through a `DefineDynamicValue` of the passive (WolfID01 = WolfSummon01).
// Evidence: recording 2026.12.07 01.11.22.49 (ledger 74): "Wolftroopers gather around Hoolay" at the start of wave 2 and a
// wolftrooper acted 1.5 s in (the event acts at once, the summon's DelayRatio 0.15); later "Summon the Pack" summoned again.
import { readConfig } from './data.mjs'
import { abilityIndex, predicate } from './phases.mjs'
import { battleEvent, battleEventSpd, gameHash } from './interactions.mjs'
import { v } from '../lib.mjs'

const type = (x) => (typeof x?.$type === 'string' ? x.$type.replace('RPG.GameCore.', '') : undefined)
const named = (x) => (typeof x === 'string' ? x : x?.Value)
const fixedOf = (x) => (x && typeof x === 'object' && x.IsDynamic === false ? v(x.FixedValue) : typeof x === 'number' ? x : undefined)
const hashOf = (x) => (x?.IsDynamic && x.PostfixExpr?.OpCodes === 'AQAR' ? x.PostfixExpr.DynamicHashes?.[0] : undefined)

/**
 * A predicate's value on the default branches: phases.mjs `predicate`, except ByCheckCustomValueBool = the summoner holds the
 * MonsterConfig CustomValueTag of that hash (`tagHashes`; as interactions.mjs `modifierSets`). Local fork 2026-12-14 (framework job
 * reset-moc-1037): King Pom-Pom's Venue Protocol Enforcer inserts its summoning ability only for the unit holding Pam_MainBoss
 * (Modifier_BattleEventAbility_SummonMonster OnPhase1 Retarget AllDarkTeam ByAny [ByCheckCustomValueBool ParamEntity #1898157109]);
 * with the flag read as off it was never found. The unit checked is read as the summoner (the one boss of the field with that tag).
 */
function holds(p, phase, tagHashes) {
  const k = type(p)
  const inv = p?.Inverse === true
  if (k === 'ByCheckCustomValueBool') return tagHashes.has(p.Key?.Hash) !== inv
  if (k === 'ByAnd') return (p.PredicateList ?? []).every((q) => holds(q, phase, tagHashes)) !== inv
  if (k === 'ByAny') return (p.PredicateList ?? []).some((q) => holds(q, phase, tagHashes)) !== inv
  return predicate(p, phase)
}

/** Walks tasks down the default branches (`holds` with `phase`); Retarget takes TaskList when its predicate holds. */
function walk(list, visit, phase, tagHashes, guards = [], depth = 0) {
  if (!Array.isArray(list) || depth > 14) return
  for (const t of list) {
    if (!t || typeof t !== 'object') continue
    if (visit(t, guards) === false) continue
    const k = type(t)
    if (k === 'PredicateTaskList' || (k === 'Retarget' && t.Predicate)) {
      const ok = holds(t.Predicate, phase, tagHashes)
      walk(ok === false ? t.FailedTaskList : (k === 'Retarget' ? t.TaskList : t.SuccessTaskList), visit, phase, tagHashes, [...guards, t.Predicate], depth + 1)
    } else for (const key of ['TaskList', 'SuccessTaskList', 'OnSuccess']) if (Array.isArray(t[key])) walk(t[key], visit, phase, tagHashes, guards, depth + 1)
  }
}

/**
 * `summon-timer` interactions (with `phases`) for a monster, or []. `e`: enemyStats(); `skills`: enemySkills(); `keyOf(monsterId)`: the
 * stage key of a summon (undefined when it is not in its SummonIDList); `initialDelayOf(monsterId)`; `maxPhase`; `ratios` (HardLevel).
 */
export function decodeSummonEvents({ e, skills, keyOf, initialDelayOf, maxPhase = 1, ratios }) {
  const file = e.template.JsonConfig
  const config = file ? readConfig(file) : undefined
  if (!config) return []
  const idx = abilityIndex()
  const floats = config.DynamicValues?.Floats ?? {}
  const param = (hash) => {
    const info = floats[String(hash)]?.ReadInfo
    if (info?.Type !== 'SkillParam') return undefined
    const val = skills.find((s) => !s.missing && s.key === info.TriggerKey)?.params?.[info.Index]
    return typeof val === 'number' ? { value: val, from: `${info.TriggerKey}[${info.Index}]` } : undefined
  }
  const listed = Object.fromEntries(e.summons.map((id, i) => [`_SummonID${String(i + 1).padStart(2, '0')}`, id]))
  const values = { ...listed, ...(config.CustomValues ?? {}), ...e.customValues, ...e.dynamicValues }
  const tagHashes = new Set((e.tags ?? []).map(gameHash))
  const passives = [...(config.AbilityList ?? []), ...(config.SkillAbilityList ?? []).filter((s) => !/^Skill\d+$/.test(s.Skill)).flatMap((s) => s.AbilityList ?? [])]
  // The passive's CreateBattleEvent tasks (default branches) and its DefineDynamicValue aliases of custom values (WolfID01 = WolfSummon01).
  const created = []
  for (const name of passives) {
    const a = idx.abilities.get(name)?.ability
    if (!a) continue
    for (const list of [a.OnStart, a.OnAdd]) {
      walk(list, (t) => {
        if (type(t) === 'CreateBattleEvent') created.push({ id: fixedOf(t.EventID) ?? t.EventID, dynamic: t.DynamicValues ?? {}, ability: name })
        if (type(t) === 'DefineDynamicValue') {
          const h = hashOf(t.ResetValue)
          const alias = Object.keys(values).find((k) => gameHash(k) === h)
          if (alias !== undefined) values[named(t.DynamicKey)] = values[alias]
        }
      }, 1, tagHashes)
    }
  }
  const out = []
  for (const ev of created) {
    const row = battleEvent(Number(ev.id))
    if (!row) continue
    const evAbility = (row.AbilityList ?? []).map((n) => idx.abilities.get(n)?.ability).find(Boolean)
    if (!evAbility) continue
    let actsAtOnce = false
    // Its first turn after a part of a gauge: OnAdd SetActionDelay NormalizedValue = a value the CreateBattleEvent passes (King Pom-Pom's
    // Venue Protocol Enforcer: PassiveSkill01_P2_DelayPercentage = PassiveSkill01[1]).
    let initialGauge
    const passed = new Map(Object.entries(ev.dynamic).map(([k, x]) => [gameHash(k), { name: k, hash: hashOf(x) }]))
    const mods = []
    walk(evAbility.OnAdd, (t) => {
      if (type(t) === 'SetActionDelay' && fixedOf(t.Value) === 0) actsAtOnce = true
      if (type(t) === 'SetActionDelay' && t.NormalizedValue !== undefined) {
        const f = fixedOf(t.NormalizedValue)
        const h = hashOf(t.NormalizedValue)
        const via = h !== undefined ? passed.get(h) : undefined
        const p = typeof f === 'number' ? { value: f, from: 'fixed' } : param(via?.hash ?? h)
        if (p !== undefined) initialGauge = { value: p.value, from: `OnAdd SetActionDelay NormalizedValue ${via ? `${via.name} = ` : ''}${p.from}` }
      }
      if (type(t) === 'AddModifier' && ['Caster', undefined].includes(t.TargetType?.Alias)) mods.push(named(t.ModifierName))
    }, 1, tagHashes)
    // The modifier's turn-start insert: the summoning ability, and the field condition on its way.
    let insert
    let fieldBelow
    for (const m of mods) {
      const mod = evAbility.Modifiers?.[m] ?? idx.modifiers.get(m)?.modifier
      const cb = mod?._CallbackList?.find((c) => c.Event === 'OnPhase1')
      walk(cb?.CallbackConfig, (t, guards) => {
        if (type(t) !== 'TurnInsertAbility' || insert !== undefined) return
        insert = named(t.AbilityName)
        const below = guards.find((g) => type(g) === 'ByCompareCharacterNumber' && g.CompareType === 'Less' && g.TargetType?.Alias === 'AllDarkTeam')
        if (below) fieldBelow = fixedOf(below.CompareNumber)
      }, 1, tagHashes)
    }
    const summonAbility = insert ? idx.abilities.get(insert)?.ability : undefined
    if (!summonAbility) continue
    // A DelayRatio / odds hash: a name the CreateBattleEvent passes (resolved through the config), else the config's own value.
    const delayOf = (task, monsterId) => {
      const d = task.DelayRatio
      if (d === undefined) return { value: initialDelayOf(monsterId), from: "no DelayRatio: the summon's InitialDelayRatio (inferred)" }
      const f = fixedOf(d)
      if (typeof f === 'number') return { value: f, from: 'fixed DelayRatio' }
      const h = hashOf(d)
      const via = passed.get(h)
      const p = param(via?.hash ?? h)
      return p ? { value: p.value, from: `${via ? `${via.name} = ` : ''}${p.from}` } : { value: undefined, from: `DelayRatio #${h} not resolved` }
    }
    const notes = []
    const keysSeen = new Set()
    const phases = []
    for (let phase = 1; phase <= maxPhase; phase++) {
      const local = new Map()
      const slots = []
      const oneSummon = (list) => {
        const found = []
        walk(list, (t) => { if (type(t) === 'SummonMonster') found.push(t) }, phase, tagHashes)
        if (found.length !== 1 || (found[0].SummonMonsterDataList ?? []).length !== 1) return undefined
        const entry = found[0].SummonMonsterDataList[0]
        const hash = entry.MonsterIDFromCustomValue?.Hash ?? entry.MonsterID?.PostfixExpr?.DynamicHashes?.[0]
        const key = Object.keys(values).find((k) => gameHash(k) === hash)
        const id = key !== undefined ? values[key] : fixedOf(entry.MonsterID)
        const stageKey = typeof id === 'number' ? keyOf(id) : undefined
        if (stageKey === undefined) { notes.push(`phase ${phase}: a summoned monster not resolved (${key ?? hash})`); return undefined }
        const d = delayOf(found[0], id)
        if (typeof d.value !== 'number') { notes.push(`phase ${phase}: ${stageKey} ${d.from}`); return undefined }
        return { key: stageKey, delay: +d.value.toFixed(6), from: `${key ?? 'MonsterID'}, delay ${d.from}` }
      }
      walk(summonAbility.OnStart, (t) => {
        const k = type(t)
        if (k === 'SetDynamicValue' && fixedOf(t.Value) !== undefined) local.set(gameHash(named(t.DynamicKey)), fixedOf(t.Value))
        if (k === 'RandomConfig') {
          const odds = (t.OddsList ?? []).map((o) => fixedOf(o) ?? local.get(hashOf(o)))
          const alts = (t.TaskList ?? []).map((x) => oneSummon([x]))
          if (alts.some((x) => x === undefined) || odds.some((o) => typeof o !== 'number') || odds.length !== alts.length) notes.push(`phase ${phase}: a RandomConfig not decoded`)
          else {
            const total = odds.reduce((s, o) => s + o, 0)
            slots.push({ keys: alts.map((x) => x.key), odds: odds.map((o) => +(o / total).toFixed(6)), delay: alts[0].delay, from: alts.map((x) => x.from).join(' | ') })
            if (alts.some((x) => x.delay !== alts[0].delay)) notes.push(`phase ${phase}: the alternatives of a RandomConfig have different delays (the first is used)`)
          }
          return false
        }
        if (k === 'SummonMonster') {
          for (const entry of t.SummonMonsterDataList ?? []) {
            const s = oneSummon([{ ...t, SummonMonsterDataList: [entry] }])
            if (s) slots.push({ keys: [s.key], odds: [1], delay: s.delay, from: s.from })
          }
        }
      }, phase, tagHashes)
      for (const s of slots) for (const k of s.keys) keysSeen.add(k)
      phases.push({ phase, summons: slots.map(({ from, ...s }) => s), from: slots.map((s) => s.from) })
    }
    const spd = battleEventSpd(row, ratios)
    if (spd === undefined) notes.push(`BattleEventConfig ${ev.id}: no SPD`)
    const total = phases.reduce((n, p) => n + p.summons.length, 0)
    if (total === 0 && notes.length === 0) continue
    out.push({
      kind: 'summon-timer',
      spd: spd ? +spd.spd.toFixed(4) : 0,
      count: 1,
      acts_on_phase_change: false,
      ...(fieldBelow !== undefined && { field_below: fieldBelow }),
      phases: phases.map(({ from, ...p }) => p),
      ...(notes.length && { modelled: false, text: `summon timer not run: ${[...new Set(notes)].join('; ')}` }),
      ...(!actsAtOnce && { acts_at_once: false }),
      ...(!actsAtOnce && initialGauge !== undefined && { initial_gauge: +initialGauge.value.toFixed(6) }),
      covers: [...keysSeen].map((k) => `summon:${k}`),
      source: `${file}: ${ev.ability} CreateBattleEvent ${ev.id} (BattleEventConfig ${spd?.from ?? 'no SPD'}; ${actsAtOnce ? 'OnAdd SetActionDelay 0: acts at once' : initialGauge !== undefined ? `first turn after ${initialGauge.from} of a gauge` : 'no SetActionDelay 0'}); each turn ${insert}${fieldBelow !== undefined ? ` while AllDarkTeam < ${fieldBelow}` : ''}: ` +
        phases.map((p) => `phase ${p.phase}: ${p.from.join('; ') || 'none'}`).join(' / ') + ' (tools/gamedata/stages/summon-events.mjs)',
    })
  }
  return out
}
