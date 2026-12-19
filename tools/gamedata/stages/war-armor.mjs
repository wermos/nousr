// "War Armor" (stage text "Polis Protector"), decoded for ANY monster from its own ability files (local fork, 2026-12-13; framework
// recording PF 2028 node 2, 2026-12-12 23.55: four "X destroyed the 'War Armor.' Energy regenerated" banners in wave 1). Output: the
// stage file's `war-armor` interaction (src/stage/interactions.ts; the engine runs it in src/battle/enemyMechanics.ts).
//
// The game's mechanism (Monster_W4_Scholar_00 / _Strongman_00 / _Claymore_00 / _Nikadory_00 abilities; the two modifiers are global ones
// of Monster_W4_Claymore_00_Ability.json):
// - a passive ability of the monster (character config AbilityList / a non-SkillNN SkillAbilityList entry) adds
//   `MMonster_Heaven_StoneShieldController` to itself with DynamicValues MDF_MaxLayer, MDF_DamageResistance, MDF_ModifySP,
//   MDF_CrackedEffect, MDF_CrackedDamage, MDF_CrackedDamageAfter (each a skill parameter of the monster: config DynamicValues ReadInfo);
// - the controller's OnStack adds `MMonster_Heaven_StoneShield` with LayerAddWhenStack = MDF_MaxLayer (full at its appearance); the
//   StoneShield (Stacking Replace, LayerAddWhenStack -1: each later plain AddModifier takes one layer) has OnStack
//   `StackProperty AllDamageReduce = MDF_DamageResistance` unless its Layer is 0 (one flat reduction while any layer is left);
// - the controller's OnAfterBeingAttacked: with StoneShield Layer > 0: at Layer 1 `ModifySPNew ParamEntity AddMaxSPRatio MDF_ModifySP`
//   (the attacker; `AddMaxSPRatio` is the Energy Regeneration Rate-scaled form, `FixedAddMaxSPRatio` the fixed one), `ModifyActionDelay
//   AddNormalizedValue MDF_CrackedEffect`, the plain AddModifier (Layer 0) and `DamageByAttackProperty` on itself, ByMaxHP
//   MDF_CrackedDamage of DamageType X (FinalFormulaType ByBaseDamage: fixed DMG, as Atrophy DMG; the engine deals Max HP x share, HSR
//   ledger 221); at a higher Layer the plain AddModifier
//   only; at Layer 0 `DamageByAttackProperty` ByMaxHP MDF_CrackedDamageAfter on itself;
// - the controller's OnPhase2 (the end of its own turn), unless it has STAT_CTRL / DisableAction / Break or a OneMore: StoneShield back
//   to MDF_MaxLayer.
// The decoder checks that structure (each value traced to the AddModifier by its game hash) and leaves a monster out with a note,
// never a guess, when anything on the path differs. A monster whose own abilities add a modifier the controller's guards name (the
// Savage God's EnhanceShield / Passive, AML StoneShieldEnhance) gets a `modelled: false` note for those variants as well.
import { readConfig } from './data.mjs'
import { abilityIndex } from './phases.mjs'
import { gameHash } from './interactions.mjs'
import { v } from '../lib.mjs'

const CONTROLLER = 'MMonster_Heaven_StoneShieldController'
const SHIELD = 'MMonster_Heaven_StoneShield'
const GAME_ELEMENT = { Physical: 'physical', Fire: 'fire', Ice: 'ice', Thunder: 'lightning', Wind: 'wind', Quantum: 'quantum', Imaginary: 'imaginary' }
const KEYS = ['MDF_MaxLayer', 'MDF_DamageResistance', 'MDF_ModifySP', 'MDF_CrackedEffect', 'MDF_CrackedDamage', 'MDF_CrackedDamageAfter']

const type = (x) => (typeof x?.$type === 'string' ? x.$type.replace('RPG.GameCore.', '') : undefined)
const named = (x) => (typeof x === 'string' ? x : x?.Value)
const fixed = (x) => (x?.IsDynamic === false ? v(x.FixedValue) : typeof x === 'number' ? x : undefined)
const oneHash = (x) => (x?.PostfixExpr?.OpCodes === 'AQAR' ? x.PostfixExpr.DynamicHashes?.[0] : undefined)

/** Every task under `list` with the predicates it sits behind (`{ p, inverse }`, outermost first). */
function withGuards(list, guards = [], out = [], depth = 0) {
  if (!Array.isArray(list) || depth > 12) return out
  for (const t of list) {
    if (!t || typeof t !== 'object') continue
    if (type(t) === 'PredicateTaskList') {
      withGuards(t.SuccessTaskList, [...guards, { p: t.Predicate, inverse: false }], out, depth + 1)
      withGuards(t.FailedTaskList, [...guards, { p: t.Predicate, inverse: true }], out, depth + 1)
      continue
    }
    out.push({ task: t, guards })
    for (const k of ['TaskList', 'PerformTaskList']) if (Array.isArray(t[k])) withGuards(t[k], guards, out, depth + 1)
  }
  return out
}

/** The ByCompareModifierValue on the StoneShield's Layer inside a predicate (also inside a ByAnd): [{ compare, value }]. */
function layerChecks(p) {
  if (!p || typeof p !== 'object') return []
  if (type(p) === 'ByAnd') return (p.PredicateList ?? []).flatMap(layerChecks)
  if (type(p) === 'ByCompareModifierValue' && p.ModifierName === SHIELD && p.ValueType === 'Layer') return [{ compare: p.CompareType, value: fixed(p.CompareValue) }]
  return []
}

/** The branch a task of OnAfterBeingAttacked sits in: 'destroy' (Layer > 0, then Layer = 1), 'after' (not Layer > 0, then Layer = 0), or undefined. */
function branchOf(guards) {
  const checks = guards.map((g) => ({ inverse: g.inverse, checks: layerChecks(g.p) })).filter((g) => g.checks.length > 0)
  const has = (inverse, compare, value) => checks.some((g) => g.inverse === inverse && g.checks.some((c) => c.compare === compare && c.value === value))
  if (has(false, 'Greater', 0) && has(false, 'Equal', 1)) return 'destroy'
  if (has(true, 'Greater', 0) && has(false, 'Equal', 0)) return 'after'
  return undefined
}

/** A value of the AddModifier's DynamicValues `key`: fixed, or a skill parameter of the monster. */
function valueOf(add, key, config, skills) {
  const expr = add.DynamicValues?.[key]
  if (expr === undefined) return { value: undefined, from: `${key} missing from the AddModifier` }
  const f = fixed(expr)
  if (typeof f === 'number') return { value: f, from: `${key} = ${f}` }
  const h = oneHash(expr)
  const info = config.DynamicValues?.Floats?.[String(h)]?.ReadInfo
  if (info?.Type !== 'SkillParam') return { value: undefined, from: `${key}: value #${h} is not a skill parameter` }
  const val = skills.find((s) => !s.missing && s.key === info.TriggerKey)?.params?.[info.Index]
  return typeof val === 'number' ? { value: val, from: `${key} = ${info.TriggerKey}[${info.Index}]` } : { value: undefined, from: `${key}: ${info.TriggerKey}[${info.Index}] not found` }
}

/**
 * The controller's reading, the same for every holder (the values come from each holder's AddModifier): which MDF key each effect
 * reads, the energy form, the self-damage Type, and the modifier names its guards check besides its own. Throws on a structure it
 * does not know (D2: fail loudly).
 */
function controllerReading() {
  const idx = abilityIndex()
  const ctrl = idx.modifiers.get(CONTROLLER)
  const shield = idx.modifiers.get(SHIELD)
  if (!ctrl || !shield) throw new Error(`war-armor.mjs: ${!ctrl ? CONTROLLER : SHIELD} is in no fetched ability file (.gamedata-stages)`)
  const problems = []
  const keyOf = (h, what) => {
    const k = KEYS.find((x) => gameHash(x) === h)
    if (k === undefined) problems.push(`${what}: #${h} is none of ${KEYS.join(', ')}`)
    return k
  }
  const cb = (m, event) => (m.modifier._CallbackList ?? []).filter((c) => c.Event === event).flatMap((c) => c.CallbackConfig ?? [])
  // StoneShield: the reduction while a layer is left.
  const reduce = withGuards(cb(shield, 'OnStack')).filter(({ task }) => type(task) === 'StackProperty' && task.Property === 'AllDamageReduce')
  if (reduce.length !== 1) problems.push(`${SHIELD} OnStack: ${reduce.length} StackProperty AllDamageReduce (1 expected)`)
  const reduceKey = reduce[0] ? keyOf(oneHash(reduce[0].task.PropertyValue), `${SHIELD} AllDamageReduce`) : undefined
  const reduceGated = reduce[0]?.guards.some((g) => g.inverse && layerChecks(g.p).some((c) => c.compare === 'Equal' && c.value === 0)) === true
  if (!reduceGated) problems.push(`${SHIELD} OnStack: the AllDamageReduce is not behind "Layer is not 0"`)
  if (fixed(shield.modifier.LayerAddWhenStack) !== -1 || shield.modifier.Stacking !== 'Replace') problems.push(`${SHIELD}: not Stacking Replace with LayerAddWhenStack -1`)
  // OnAfterBeingAttacked: the destroying attack's tasks and the later attacks'.
  const after = withGuards(cb(ctrl, 'OnAfterBeingAttacked'))
  const sp = after.filter(({ task }) => type(task) === 'ModifySPNew')
  const energy = sp.length === 1 && branchOf(sp[0].guards) === 'destroy' && named(sp[0].task.TargetType?.Alias) === 'ParamEntity' ? sp[0].task : undefined
  if (energy === undefined) problems.push(`${CONTROLLER} OnAfterBeingAttacked: no single ModifySPNew on ParamEntity at Layer 1`)
  const energyField = energy && ['AddMaxSPRatio', 'FixedAddMaxSPRatio'].find((f) => energy[f] !== undefined)
  if (energy && energyField === undefined) problems.push(`${CONTROLLER}: ModifySPNew is not an AddMaxSPRatio / FixedAddMaxSPRatio`)
  const energyKey = energyField ? keyOf(oneHash(energy[energyField]), 'ModifySPNew') : undefined
  const delays = after.filter(({ task }) => type(task) === 'ModifyActionDelay')
  if (delays.length !== 1 || branchOf(delays[0].guards) !== 'destroy' || named(delays[0].task.TargetType?.Alias) !== 'ModifierOwnerEntity') {
    problems.push(`${CONTROLLER} OnAfterBeingAttacked: no single ModifyActionDelay on itself at Layer 1`)
  }
  const delayKey = delays[0] ? keyOf(oneHash(delays[0].task.AddNormalizedValue), 'ModifyActionDelay') : undefined
  const damage = (branch) => {
    const ds = after.filter(({ task, guards }) => type(task) === 'DamageByAttackProperty' && branchOf(guards) === branch)
    const ok = ds.length > 0 && ds.every(({ task }) => named(task.TargetType?.Alias) === 'ModifierOwnerEntity' && task.AttackProperty?.FormulaType === 'ByMaxHP' &&
      task.AttackProperty?.FinalFormulaType === 'ByBaseDamage')
    if (!ok) problems.push(`${CONTROLLER} OnAfterBeingAttacked (${branch}): not DamageByAttackProperty ByMaxHP ByBaseDamage on itself`)
    const keys = [...new Set(ds.map(({ task }) => keyOf(oneHash(task.AttackProperty?.DamagePercentage), `${branch} DamagePercentage`)))]
    const els = [...new Set(ds.map(({ task }) => GAME_ELEMENT[task.AttackProperty?.DamageType?.DamageType]))]
    if (keys.length !== 1 || els.length !== 1 || els[0] === undefined) problems.push(`${CONTROLLER} OnAfterBeingAttacked (${branch}): ${keys.length} keys / ${els.length} Types (1 each expected)`)
    return { key: keys[0], element: els[0], attackType: ds[0]?.task.AttackProperty?.AttackType }
  }
  const destroy = damage('destroy')
  const later = damage('after')
  if (destroy.element !== later.element) problems.push(`${CONTROLLER}: the two self-hits have different Types`)
  // OnPhase2: the refill to MDF_MaxLayer, and its guards (what keeps it from refilling).
  const phase2 = withGuards(cb(ctrl, 'OnPhase2'))
  const refills = phase2.filter(({ task }) => type(task) === 'AddModifier' && named(task.ModifierName) === SHIELD && oneHash(task.LayerAddWhenStack) === gameHash('MDF_MaxLayer'))
  if (refills.length === 0) problems.push(`${CONTROLLER} OnPhase2: no refill of ${SHIELD} to MDF_MaxLayer`)
  const flags = new Set(refills.flatMap(({ guards }) => guards).flatMap(({ p }) => (type(p) === 'ByAnd' ? p.PredicateList ?? [] : [p]))
    .filter((p) => type(p) === 'ByContainBehaviorFlag' && p.Inverse === true).map((p) => p.Flag))
  // Every modifier name the controller's predicates check, other than its own and OneMore: variants the engine does not run.
  const guardsNamed = new Set()
  const scan = (o) => {
    if (Array.isArray(o)) { o.forEach(scan); return }
    if (!o || typeof o !== 'object') return
    if ((type(o) === 'ByIsContainModifier' || type(o) === 'ByCheckModifierCallBackName') && named(o.ModifierName)) guardsNamed.add(named(o.ModifierName))
    Object.values(o).forEach(scan)
  }
  scan(ctrl.modifier._CallbackList)
  for (const n of [SHIELD, CONTROLLER, 'OneMore']) guardsNamed.delete(n)
  if (problems.length) throw new Error(`war-armor.mjs: ${problems.join('; ')}`)
  return {
    file: ctrl.file, reduceKey, energyKey, energyScaled: energyField === 'AddMaxSPRatio', delayKey, destroy, later,
    refillUnless: [...flags].sort(), variants: [...guardsNamed].sort(),
  }
}

let reading

/** `war-armor` interactions for a monster (`e`: enemyStats(), `skills`: enemySkills()); undefined parts become modelled: false notes. */
export function decodeWarArmor({ e, skills }) {
  const file = e.template.JsonConfig
  const config = file ? readConfig(file) : undefined
  if (!config) return []
  const idx = abilityIndex()
  const passives = [...(config.AbilityList ?? []), ...(config.SkillAbilityList ?? []).filter((s) => !/^Skill\d+$/.test(s.Skill)).flatMap((s) => s.AbilityList ?? [])]
  const out = []
  for (const name of passives) {
    const hit = idx.abilities.get(name)
    if (!hit) continue
    for (const t of [...(hit.ability.OnStart ?? []), ...(hit.ability.OnAdd ?? [])]) {
      if (type(t) !== 'AddModifier' || named(t.ModifierName) !== CONTROLLER) continue
      if (t.TargetType !== undefined && named(t.TargetType?.Alias) !== 'Caster') continue
      reading ??= controllerReading()
      const r = reading
      const src = `${hit.file}: ${name} AddModifier ${CONTROLLER}`
      const val = (key) => valueOf(t, key, config, skills)
      const parts = { layers: val('MDF_MaxLayer'), reduction: val(r.reduceKey), energy: val(r.energyKey), delay: val(r.delayKey), destroy: val(r.destroy.key), after: val(r.later.key) }
      const missing = Object.values(parts).filter((p) => typeof p.value !== 'number')
      if (missing.length > 0) {
        out.push({ kind: 'note', modelled: false, text: `War Armor not run: ${missing.map((p) => p.from).join('; ')}`, source: `${src} (tools/gamedata/stages/war-armor.mjs)` })
        continue
      }
      out.push({
        kind: 'war-armor',
        layers: parts.layers.value,
        dmg_reduction: parts.reduction.value,
        energy_ratio: parts.energy.value,
        energy_scaled: r.energyScaled,
        destroy_delay: parts.delay.value,
        destroy_damage: parts.destroy.value,
        after_damage: parts.after.value,
        element: r.destroy.element,
        refill_unless: r.refillUnless,
        source: `${src} (${Object.values(parts).map((p) => p.from).join(', ')}); ${r.file}: ${SHIELD} (Stacking Replace, LayerAddWhenStack -1) ` +
          `OnStack StackProperty AllDamageReduce ${r.reduceKey} unless Layer 0; ${CONTROLLER} OnAfterBeingAttacked: Layer 1 -> ModifySPNew ParamEntity ` +
          `${r.energyScaled ? 'AddMaxSPRatio (Energy Regeneration Rate applies)' : 'FixedAddMaxSPRatio'} ${r.energyKey}, ModifyActionDelay ${r.delayKey}, ` +
          `Layer 0, DamageByAttackProperty self ByMaxHP ${r.destroy.key} ${r.destroy.element} ${r.destroy.attackType} ByBaseDamage; Layer > 1 -> -1 layer; Layer 0 -> ` +
          `DamageByAttackProperty self ByMaxHP ${r.later.key}; OnPhase2 refill to MDF_MaxLayer unless ${r.refillUnless.join(' / ')} / OneMore ` +
          '(tools/gamedata/stages/war-armor.mjs)',
      })
      // Variants the controller checks for that this monster's own abilities bring (the engine runs the plain War Armor only).
      const added = new Set()
      const scanAdds = (o) => {
        if (Array.isArray(o)) { o.forEach(scanAdds); return }
        if (!o || typeof o !== 'object') return
        if (type(o) === 'AddModifier' && named(o.ModifierName)) added.add(named(o.ModifierName))
        Object.values(o).forEach(scanAdds)
      }
      scanAdds(idx.files.get(hit.file) ?? {})
      const brought = r.variants.filter((n) => added.has(n))
      if (brought.length > 0) {
        // `covered_by`: a hand-read interaction that runs the variants (interactions.mjs `covers`) drops this note (build-stages.mjs).
        out.push({ covered_by: 'war-armor-variants', kind: 'note', modelled: false, text: `War Armor variants not run: ${brought.join(', ')} (the controller's refill / layer rules change while they stand)`, source: `${src} (tools/gamedata/stages/war-armor.mjs)` })
      }
    }
  }
  return out
}
