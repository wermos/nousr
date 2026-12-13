// "Safeguard" (the common super armor: MCommon_SuperArmor / MCommon_SuperArmorBreak), decoded for ANY monster from its own ability
// files (local fork, 2026-12-13; framework job pf-dmg, audit-boss-mechanics-2026-12-10 item 2: the Memory Zone Meme "Heartbreaker" on
// PF 2028 Node 2). Output: the stage file's existing `super-armor` interaction (src/stage/interactions.ts; run in
// src/battle/enemyMechanics.ts `injectedBuffs` and on a break).
//
// The game's mechanism (Monster_W3_Clock_01_Ability.json): a passive adds a controller C to the Caster; C's
// - OnCreate: AddModifier MCommon_SuperArmor on its owner with MDF_AllDamageTypeResistance (a skill parameter, by the config's
//   DynamicValues hash);
// - OnBeingBreak: RemoveModifier MCommon_SuperArmor, ModifyActionDelay AddNormalizedValue <x> on its owner, AddModifier
//   MCommon_SuperArmorBreak with MDF_AllDamageTypeTakenRatio;
// - OnEndBreak: the two swapped back.
// MCommon_SuperArmor's own definition is not in the fetched datamine (a global modifier); its status text (MonsterStatusConfig 230120201
// "Safeguard": "DMG taken decreases. This effect is removed when Weakness is Broken...") reads its value as a DMG-taken reduction, which
// is how the engine's `super-armor` prices it (FINAL_DMG_MULTIPLY). IN-GAME CHECK SFG1: the value's key says "AllDamageTypeResistance",
// which could instead be All-Type RES (added to the element's RES, lowered by RES PEN). Anything else leaves the monster out with a note.
import { readConfig } from './data.mjs'
import { abilityIndex } from './phases.mjs'
import { v } from '../lib.mjs'

const type = (x) => (typeof x?.$type === 'string' ? x.$type.replace('RPG.GameCore.', '') : undefined)
const named = (x) => (typeof x === 'string' ? x : x?.Value ?? x?.Alias)
const fixed = (x) => (x?.IsDynamic === false ? v(x.FixedValue) : typeof x === 'number' ? x : undefined)
const oneHash = (x) => (x?.PostfixExpr?.OpCodes === 'AQAR' ? x.PostfixExpr.DynamicHashes?.[0] : undefined)

export const SUPER_ARMOR = 'MCommon_SuperArmor'
export const SUPER_ARMOR_BREAK = 'MCommon_SuperArmorBreak'

/** `super-armor` interactions for a monster (`e`: enemyStats(), `skills`: enemySkills()). */
export function decodeSuperArmor({ e, skills }) {
  const file = e.template.JsonConfig
  const config = file ? readConfig(file) : undefined
  if (!config) return []
  const idx = abilityIndex()
  const floats = config.DynamicValues?.Floats ?? {}
  const param = (x) => {
    const f = fixed(x)
    if (typeof f === 'number') return { value: f, from: `${f}` }
    const info = floats[String(oneHash(x))]?.ReadInfo
    const val = info?.Type === 'SkillParam' ? skills.find((s) => !s.missing && s.key === info.TriggerKey)?.params?.[info.Index] : undefined
    return typeof val === 'number' ? { value: val, from: `${info.TriggerKey}[${info.Index}]` } : { value: undefined, from: 'not decoded' }
  }
  const passives = [...(config.AbilityList ?? []), ...(config.SkillAbilityList ?? []).filter((s) => !/^Skill\d+$/.test(s.Skill)).flatMap((s) => s.AbilityList ?? [])]
  const out = []
  for (const name of passives) {
    const hit = idx.abilities.get(name)
    if (!hit) continue
    for (const add of hit.ability.OnStart ?? []) {
      if (type(add) !== 'AddModifier' || named(add.TargetType) !== 'Caster') continue
      const cName = named(add.ModifierName)
      const c = idx.modifiers.get(cName)?.modifier
      const on = (ev) => (c?._CallbackList ?? []).filter((x) => x.Event === ev).flatMap((x) => x.CallbackConfig ?? [])
      const armor = on('OnCreate').find((t) => type(t) === 'AddModifier' && named(t.ModifierName) === SUPER_ARMOR)
      if (!armor) continue
      const src = `${hit.file}: ${name} AddModifier ${cName}`
      const problems = []
      const value = (t, key) => {
        const k = Object.keys(t?.DynamicValues ?? {}).find((x) => x === key)
        if (k === undefined) { problems.push(`${named(t?.ModifierName)} without ${key}`); return { value: undefined } }
        const x = param(t.DynamicValues[k])
        if (x.value === undefined) problems.push(`${key} not decoded`)
        return x
      }
      const red = value(armor, 'MDF_AllDamageTypeResistance')
      const brk = on('OnBeingBreak')
      const delayTask = brk.find((t) => type(t) === 'ModifyActionDelay' && named(t.TargetType) === 'ModifierOwnerEntity')
      const delay = delayTask ? param(delayTask.AddNormalizedValue) : { value: 0, from: 'none' }
      if (delayTask && delay.value === undefined) problems.push('break delay not decoded')
      const brokenTask = brk.find((t) => type(t) === 'AddModifier' && named(t.ModifierName) === SUPER_ARMOR_BREAK)
      const taken = brokenTask ? value(brokenTask, 'MDF_AllDamageTypeTakenRatio') : { value: 0, from: 'none' }
      if (!brk.some((t) => type(t) === 'RemoveModifier' && named(t.ModifierName) === SUPER_ARMOR)) problems.push(`OnBeingBreak does not remove ${SUPER_ARMOR}`)
      if (!on('OnEndBreak').some((t) => type(t) === 'AddModifier' && named(t.ModifierName) === SUPER_ARMOR)) problems.push(`OnEndBreak does not add ${SUPER_ARMOR} back`)
      // Visual-only tasks (effects, sounds) change nothing in battle.
      const known = new Set(['RemoveModifier', 'ModifyActionDelay', 'AddModifier', 'TriggerEffect', 'RemoveEffect', 'TriggerSound', 'ModifierAttachEffect'])
      const extra = brk.filter((t) => !known.has(type(t)))
      if (extra.length) problems.push(`OnBeingBreak also runs ${extra.map(type).join(', ')}`)
      if (problems.length) { out.push({ kind: 'note', modelled: false, text: `${cName}: Safeguard (super armor) not run: ${problems.join('; ')}`, source: `${src} (tools/gamedata/stages/super-armor.mjs)` }); continue }
      out.push({
        kind: 'super-armor',
        dmg_reduction: red.value,
        break_delay: delay.value,
        broken_dmg_taken: taken.value,
        break_self_damage: 0,
        source: `${src}: OnCreate ${SUPER_ARMOR} MDF_AllDamageTypeResistance = ${red.from} (read as DMG taken -x: status text "Safeguard", IN-GAME CHECK SFG1); OnBeingBreak ModifyActionDelay ${delay.from}, ${SUPER_ARMOR_BREAK} MDF_AllDamageTypeTakenRatio = ${taken.from}; OnEndBreak restores it (tools/gamedata/stages/super-armor.mjs)`,
      })
    }
  }
  return out
}
