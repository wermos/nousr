// On-death passives ("When receiving a killing blow, ..."), decoded for ANY monster from its own ability files (2026-12-06,
// framework ledger 67; no per-monster code). Output: the stage file's `death-blast` and `death-punchline` interactions
// (src/stage/interactions.ts; the engine runs them in src/battle/enemyMechanics.ts).
//
// The game's mechanism: one of the monster's abilities (character config AbilityList / SkillAbilityList) adds a modifier to itself
// at the start (`AddModifier` on Caster, BehaviorFlagList "Deathrattle") whose `OnDeathrattle` callback runs `TurnInsertAbility`
// (priority MonsterDeathRattle) of an ability: the death passive. `OnDeathrattle` has no condition on who dealt the killing blow (a
// kill by another enemy's death passive sets it off too); a `ForceKill` (Pure Fiction's wave-clear sweep, a summoner leaving) does
// not. The modifier may be added OnStart or OnAdd (the Illwish Lotus' Passive01); an insert behind a condition whose two branches
// insert the same ability (the Lotus: priority MonsterForceKill once its Archlotus is down, MonsterDeathRattle otherwise) always
// runs (local fork 2026-12-13, PF 2028 Node 3 "Fatal Mockery"). The inserted ability (and the abilities it runs with
// `TriggerAbility`) is read task by task:
//  - `DamageByAttackProperty` on `AllTeammate` (the monster's own side) with `FormulaType ByMaxHP`: DMG of `DamagePercentage` x the
//    CASTER's Max HP (the same formula type prices Tribbie's Basic ATK, "of Tribbie's Max HP", Avatar_Tribbie_00_Ability.json Skill01[0]),
//    of `DamageType`, with `StanceValue` Toughness -> `death-blast` { element, hp_ratio, toughness }.
//  - `AddModifier MCommon_DefenceRatioDown` on `AllTeammate` (GlobalModifier_Common_Property.json: StackProperty DefenceAddedRatio =
//    0 - MDF_PropertyValue, LifeStepMoment ModifierPhase1End, Stacking ReplaceByCaster) -> `death-blast.def_down` { chance (base
//    `Chance`), effect_hit_rate (the monster's: HardLevelGroup StatusProbability), value, turns (`LifeTime`) }.
//  - The Punchline-gain task (punchline.mjs: `JDOLDFECMPL` mode `EGFCFCBHJJP`, value `AJHHCOHFIFA`) -> `death-punchline` tiers. Behind
//    a ladder of `ByCompareDynamicValue <key> Less <skill param>` branches, each branch is a tier of `key`, which must be set in the
//    same ability as `a / b` (PostfixExpr AQABAQUR: push, push, divide) with `b` the caster's `MaxHP` (SetDynamicValueByProperty) and
//    `a` traced to `SetDynamicValueByDamageDataProperty` (the DMG of each hit the monster took, summed over the killing attack in its
//    modifiers): ratio = the killing attack's DMG / its Max HP.
//  - `AddModifier` on `AbilityTargetEntity` (the insert's AbilityTarget: the killer) of a modifier whose OnStack `StackProperty` is a
//    known stat (STAT below), behind `ByIsContainModifier` of a marker the Punchline ladder added to the caster -> that tier's `buff`;
//    `LifeTime` -> `buff_turns`.
// An insert behind a condition, and anything else in a death passive (an attack on the player's team, another modifier, a guard the ladder rules do not cover) is
// written as an unmodelled note, never dropped silently. Values are skill parameters of the monster (config DynamicValues ReadInfo
// SkillParam) or fixed values.
import { readConfig } from './data.mjs'
import { abilityIndex } from './phases.mjs'
import { gameHash } from './interactions.mjs'
import { PUNCHLINE_MODE, PUNCHLINE_TASK } from './punchline.mjs'
import { ELEMENT_KEY } from './data.mjs'
import { v } from '../lib.mjs'

const type = (x) => (typeof x?.$type === 'string' ? x.$type.replace('RPG.GameCore.', '') : undefined)
const alias = (t) => (type(t) === 'TargetAlias' ? t.Alias : undefined)
const keyName = (k) => (typeof k === 'string' ? k : k?.Value)
/** The game's stat properties a killer buff may stack, to the engine's injectable stat (src/kernel/types.ts InjectedStat). */
const STAT = {
  ElationDamageAddedRatio: 'ELATION',
  ElationDamageAddedRatioBase: 'ELATION',
  ElationDamageAddedRatioConvert: 'ELATION',
}
/** Common debuff modifiers a death passive may put on its own side, with the field that holds the amount. */
const DEF_DOWN = 'MCommon_DefenceRatioDown'

/**
 * Every task under `tasks`, depth first, with the branch conditions that lead to it (`guards`: { pred, ok }), following
 * `TriggerAbility` on the caster into the abilities it runs (`abilities`: name -> ability). Predicates and nested modifiers are not
 * walked as tasks.
 */
function* walk(tasks, abilities, guards = [], depth = 0, seen = new Set()) {
  if (depth > 16 || tasks === null || typeof tasks !== 'object') return
  if (Array.isArray(tasks)) {
    for (const t of tasks) yield* walk(t, abilities, guards, depth + 1, seen)
    return
  }
  const k = type(tasks)
  if (k !== undefined) yield { t: tasks, guards }
  if (k === 'PredicateTaskList') {
    yield* walk(tasks.SuccessTaskList, abilities, [...guards, { pred: tasks.Predicate, ok: true }], depth + 1, seen)
    yield* walk(tasks.FailedTaskList, abilities, [...guards, { pred: tasks.Predicate, ok: false }], depth + 1, seen)
    return
  }
  if (k === 'TriggerAbility' && (alias(tasks.TargetType) ?? 'Caster') === 'Caster') {
    const name = keyName(tasks.AbilityName)
    const next = abilities(name)
    if (next !== undefined && !seen.has(name) && !/Camera/.test(name)) {
      seen.add(name)
      yield* walk(next.OnStart, abilities, guards, depth + 1, seen)
    }
    return
  }
  for (const [key, val] of Object.entries(tasks)) {
    if (key === 'Predicate' || key === 'Modifiers' || key === '$type') continue
    if (val !== null && typeof val === 'object') yield* walk(val, abilities, guards, depth + 1, seen)
  }
}

/** Every object with a `$type` under `node` (whole files: setters of dynamic values). */
function* objects(node) {
  if (Array.isArray(node)) { for (const x of node) yield* objects(x); return }
  if (node === null || typeof node !== 'object') return
  if (typeof node.$type === 'string') yield node
  for (const val of Object.values(node)) if (val !== null && typeof val === 'object') yield* objects(val)
}

/**
 * The death-passive interactions of one monster: `e` = enemyStats(), `skills` = enemySkills(). Returns a list of interactions
 * (stage-file form, each with `source` and `why`); empty when the monster has no death passive.
 */
export function decodeDeathRattle({ e, skills }) {
  const file = e.template.JsonConfig
  if (!file) return []
  const config = readConfig(file)
  const idx = abilityIndex()
  const floats = config.DynamicValues?.Floats ?? {}
  const ability = (name) => idx.abilities.get(name)?.ability
  const names = [...(config.AbilityList ?? []), ...(config.SkillAbilityList ?? []).flatMap((s) => s.AbilityList ?? [])]
  const used = new Set()
  /** A value: fixed, or one of the monster's own skill parameters. */
  const param = (x, what, notes) => {
    if (x === undefined) return { value: undefined, from: 'absent' }
    if (x?.IsDynamic === false) return { value: v(x.FixedValue), from: 'fixed' }
    const hash = x?.PostfixExpr?.OpCodes === 'AQAR' ? x.PostfixExpr.DynamicHashes?.[0] : undefined
    const info = floats[String(hash)]?.ReadInfo
    if (info?.Type === 'SkillParam') {
      const s = skills.find((k) => !k.missing && k.key === info.TriggerKey)
      const val = s?.params?.[info.Index]
      if (typeof val === 'number') {
        used.add(info.TriggerKey)
        return { value: val, from: `${info.TriggerKey}[${info.Index}]` }
      }
    }
    notes.push(`${what}: value not decoded (${JSON.stringify(x).slice(0, 100)})`)
    return { value: undefined, from: 'not decoded' }
  }

  const out = []
  for (const name of names) {
    const hit = idx.abilities.get(name)
    if (!hit) continue
    // The modifier is added when the ability starts (OnStart) or when it is added (OnAdd: the Illwish Lotus' Passive01).
    for (const { t, guards } of walk([...(hit.ability.OnStart ?? []), ...(hit.ability.OnAdd ?? [])], () => undefined)) {
      if (type(t) !== 'AddModifier' || alias(t.TargetType) !== 'Caster' || guards.length > 0) continue
      const modName = keyName(t.ModifierName)
      const mod = hit.ability.Modifiers?.[modName] ?? idx.modifiers.get(modName)?.modifier
      for (const cb of mod?._CallbackList ?? []) {
        if (cb.Event !== 'OnDeathrattle') continue
        const inserts = [...walk(cb.CallbackConfig, () => undefined)].filter(({ t: x }) => type(x) === 'TurnInsertAbility')
        const done = new Set()
        for (const { t: ins, guards: g } of inserts) {
          const insertName = keyName(ins.AbilityName)
          const insert = idx.abilities.get(insertName)
          if (!insert || done.has(insertName)) continue
          // A condition whose two branches insert the same ability only picks the insert's priority (the Illwish Lotus:
          // MonsterForceKill once the Archlotus is down, MonsterDeathRattle otherwise): the insert always runs.
          const last = g.at(-1)
          const both = last !== undefined && inserts.some(({ t: o, guards: h }) => o !== ins && keyName(o.AbilityName) === insertName &&
            h.length === g.length && h.at(-1).pred === last.pred && h.at(-1).ok !== last.ok && h.slice(0, -1).every((x, i) => x.pred === g[i].pred && x.ok === g[i].ok))
          const guardsLeft = both ? g.slice(0, -1) : g
          done.add(insertName)
          // An insert chosen by a condition (the Joy Ascendant's split generation: its modifier's layer) is not run.
          if (guardsLeft.length > 0) {
            out.push({ kind: 'note', modelled: false, text: `death passive ${insertName} behind a condition (${guardsLeft.map((x) => type(x.pred)).join(' / ')}): not run`, source: `${hit.file}: ${hit.ability.Name} adds ${modName} (OnDeathrattle)` })
            continue
          }
          out.push(...decodeInsert({ e, skills, config, idx, hit, modName, insertName, insert, ability, param, used, killerAlias: ins.AbilityTarget?.Alias }))
        }
      }
    }
  }
  return out
}

/** One inserted death passive: its blast, DEF down, Punchline tiers and killer buff. */
function decodeInsert({ e, skills, idx, hit, modName, insertName, insert, ability, param, used, killerAlias }) {
  const notes = []
  const blasts = []
  const defDowns = []
  const gains = []
  const markers = []
  const buffs = []
  const fileJson = idx.files.get(insert.file)
  for (const { t, guards } of walk(insert.ability.OnStart ?? [], ability)) {
    const k = type(t)
    const target = alias(t.TargetType)
    if (k === 'DamageByAttackProperty') {
      const a = t.AttackProperty ?? {}
      if (target !== 'AllTeammate') { notes.push(`DMG on ${target ?? 'a target'} (not its own side)`); continue }
      if (guards.length > 0) { notes.push('a DMG task behind a condition'); continue }
      if (a.FormulaType !== 'ByMaxHP') { notes.push(`DMG with FormulaType ${a.FormulaType}`); continue }
      blasts.push({ element: ELEMENT_KEY[a.DamageType?.DamageType], ratio: param(a.DamagePercentage, 'DamagePercentage', notes), toughness: param(a.StanceValue, 'StanceValue', notes) })
    } else if (k === 'AddModifier' && target === 'AllTeammate') {
      const m = keyName(t.ModifierName)
      if (m !== DEF_DOWN || guards.length > 0) { notes.push(`${m} on its side${guards.length ? ' (behind a condition)' : ''}`); continue }
      defDowns.push({ chance: param(t.Chance, 'Chance', notes), value: param(t.DynamicValues?.MDF_PropertyValue, 'MDF_PropertyValue', notes), turns: param(t.LifeTime, 'LifeTime', notes) })
    } else if (k === PUNCHLINE_TASK && t.FKCKKFALPBK === PUNCHLINE_MODE) {
      gains.push({ value: param(t.AJHHCOHFIFA, 'Punchline', notes), guards })
    } else if (k === 'AddModifier' && target === 'Caster' && guards.length > 0) {
      markers.push({ name: keyName(t.ModifierName), guards })
    } else if (k === 'AddModifier' && target === 'AbilityTargetEntity') {
      buffs.push({ t, guards })
    } else if (k === 'DamageByAttackProperty' || (k === 'AddModifier' && target !== 'Caster')) {
      notes.push(`${k} on ${target}`)
    }
  }

  // The ladder: each guard `ByCompareDynamicValue <key> Less <param>` bounds the key from above (success) or below (failure).
  let ladderKey
  const interval = (gs) => {
    let lo = -Infinity
    let hi = Infinity
    let marker
    for (const { pred, ok } of gs) {
      const pk = type(pred)
      if (pk === 'ByCompareDynamicValue' && pred.CompareType === 'Less' && pred.TargetType === undefined) {
        const key = keyName(pred.DynamicKey)
        if (ladderKey !== undefined && ladderKey !== key) return undefined
        ladderKey = key
        const thr = param(pred.CompareValue, `${key} threshold`, notes).value
        if (typeof thr !== 'number') return undefined
        if (ok) hi = Math.min(hi, thr)
        else lo = Math.max(lo, thr)
      } else if (pk === 'ByIsContainModifier' && alias(pred.TargetType) === 'Caster') {
        if (ok) marker = keyName(pred.ModifierName)
      } else return undefined
    }
    return { lo, hi, marker }
  }
  const tiers = []
  for (const g of gains) {
    const iv = interval(g.guards)
    if (iv === undefined || typeof g.value.value !== 'number') { notes.push(`a Punchline gain behind conditions not decoded (${g.value.from})`); continue }
    tiers.push({ lo: iv.lo, hi: iv.hi, punchline: g.value.value, from: g.value.from })
  }
  tiers.sort((a, b) => a.lo - b.lo)
  // Rank markers to tiers; buffs to the tier of the marker that guards them.
  const tierOf = (lo, hi) => tiers.find((x) => x.lo === lo && x.hi === hi)
  const markerTier = new Map()
  for (const m of markers) {
    const iv = interval(m.guards)
    const tier = iv && tierOf(iv.lo, iv.hi)
    if (tier) markerTier.set(m.name, tier)
  }
  let buffTurns
  for (const { t, guards } of buffs) {
    const iv = interval(guards)
    const tier = iv?.marker !== undefined ? markerTier.get(iv.marker) : iv && tierOf(iv.lo, iv.hi)
    const m = keyName(t.ModifierName)
    const def = (fileJson && findModifier(fileJson, m)) ?? idx.modifiers.get(m)?.modifier
    const stack = def?._CallbackList?.find((c) => c.Event === 'OnStack')?.CallbackConfig?.find((x) => type(x) === 'StackProperty')
    const stat = STAT[stack?.Property]
    const hash = stack?.PropertyValue?.PostfixExpr?.OpCodes === 'AQAR' ? stack.PropertyValue.PostfixExpr.DynamicHashes[0] : undefined
    const dyn = Object.entries(t.DynamicValues ?? {}).find(([key]) => gameHash(key) === hash)
    const value = dyn ? param(dyn[1], `${m} ${dyn[0]}`, notes) : { value: undefined }
    if (!tier || stat === undefined || typeof value.value !== 'number') { notes.push(`${m} on the killer (${stack?.Property ?? 'no StackProperty'}) not decoded`); continue }
    if (killerAlias === undefined) notes.push(`${m}: the insert names no AbilityTarget (read as the killer)`)
    tier.buff = { stat, value: value.value, from: `${m} ${stack.Property} = ${value.from}` }
    const turns = param(t.LifeTime, 'LifeTime', notes).value
    if (typeof turns === 'number') buffTurns = turns
  }
  // The tier key must be (killing attack's DMG) / (its Max HP).
  let ratio
  if (tiers.length > 1 || (tiers.length === 1 && Number.isFinite(tiers[0].hi))) {
    ratio = ratioOf(ladderKey, insert, fileJson)
    if (ratio === undefined) notes.push(`Punchline tiers by ${ladderKey}, which is not decoded as the killing attack's DMG / Max HP`)
  }

  const passive = skills.find((s) => !s.missing && used.has(s.key) && s.desc)
  const why = passive ? `"${passive.name}" (${passive.key}): ${passive.desc}` : `${insertName}`
  const chain = `${insert.file}: ${hit.ability.Name} adds ${modName} (OnDeathrattle) -> TurnInsertAbility ${insertName}`
  const res = []
  for (const b of blasts) {
    const dd = defDowns[0]
    if (b.element === undefined || typeof b.ratio.value !== 'number') continue
    res.push({
      kind: 'death-blast',
      element: b.element,
      hp_ratio: b.ratio.value,
      toughness: b.toughness.value ?? 0,
      ...(dd && typeof dd.value.value === 'number' && typeof dd.turns.value === 'number' && {
        def_down: { chance: dd.chance.value ?? 1, effect_hit_rate: e.effectHitLevel ?? 0, value: dd.value.value, turns: dd.turns.value },
      }),
      source: `${chain}: DamageByAttackProperty AllTeammate ${b.element} ByMaxHP ${b.ratio.from}, StanceValue ${b.toughness.from}` +
        (dd ? `; AddModifier ${DEF_DOWN} AllTeammate Chance ${dd.chance.from}, MDF_PropertyValue ${dd.value.from}, LifeTime ${dd.turns.from}; effect hit rate = HardLevelGroup StatusProbability` : '') +
        ' (tools/gamedata/stages/death-rattle.mjs)',
      why,
    })
  }
  if (tiers.length > 0 && (ratio !== undefined || tiers.length === 1)) {
    res.push({
      kind: 'death-punchline',
      ...(ratio !== undefined && { ratio: 'killing-attack-dmg/max-hp' }),
      tiers: tiers.map((x) => ({ ...(Number.isFinite(x.hi) && { below: x.hi }), punchline: x.punchline, ...(x.buff && { buff: { stat: x.buff.stat, value: x.buff.value } }) })),
      ...(buffTurns !== undefined && { buff_turns: buffTurns }),
      source: `${chain}: Punchline gain (${PUNCHLINE_TASK} ${PUNCHLINE_MODE}) ${tiers.map((x) => `${Number.isFinite(x.hi) ? `${ladderKey} < ${x.hi}` : 'else'}: ${x.from}${x.buff ? `, killer ${x.buff.from}` : ''}`).join('; ')}` +
        (ratio ? `; ${ratio}` : '') + (buffTurns !== undefined ? `; LifeTime ${buffTurns}` : '') + ' (tools/gamedata/stages/death-rattle.mjs)',
      why,
    })
  }
  if (notes.length > 0) res.push({ kind: 'note', modelled: false, text: `death passive ${insertName}: not run: ${[...new Set(notes)].join('; ')}`, source: chain })
  return res
}

function findModifier(json, name) {
  for (const a of json.AbilityList ?? []) if (a.Modifiers?.[name]) return a.Modifiers[name]
  return json.GlobalModifiers?.[name] ?? json.ModifierMap?.[name]
}

/**
 * How the tier key is computed, or undefined: `key = a / b` in the insert's abilities, `b` the caster's MaxHP, `a` traced through
 * the file's SetDynamicValue setters to a SetDynamicValueByDamageDataProperty.
 */
function ratioOf(key, insert, fileJson) {
  if (key === undefined || !fileJson) return undefined
  const setters = new Map()
  for (const o of objects(fileJson)) {
    const k = type(o)
    if (!k?.startsWith('SetDynamicValue')) continue
    const name = keyName(o.DynamicKey ?? o.Key)
    if (typeof name !== 'string') continue
    const h = gameHash(name)
    if (!setters.has(h)) setters.set(h, [])
    setters.get(h).push(o)
  }
  const def = setters.get(gameHash(key))?.find((o) => type(o) === 'SetDynamicValue' && o.Value?.PostfixExpr?.OpCodes === 'AQABAQUR')
  if (!def) return undefined
  const [num, den] = def.Value.PostfixExpr.DynamicHashes
  const isMaxHp = (setters.get(den) ?? []).some((o) => type(o) === 'SetDynamicValueByProperty' && o.Value === 'MaxHP' && alias(o.ReadTargetType) === 'Caster')
  const fromHits = (h, seen = new Set()) => {
    if (seen.has(h)) return false
    seen.add(h)
    return (setters.get(h) ?? []).some((o) => type(o) === 'SetDynamicValueByDamageDataProperty' ||
      (type(o) === 'SetDynamicValue' && (o.Value?.PostfixExpr?.DynamicHashes ?? []).some((x) => fromHits(x, seen))))
  }
  if (!isMaxHp || !fromHits(num)) return undefined
  return `${key} = (DMG summed from SetDynamicValueByDamageDataProperty over the killing attack) / the caster's MaxHP (PostfixExpr AQABAQUR)`
}
