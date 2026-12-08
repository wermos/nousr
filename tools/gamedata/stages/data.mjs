// Loading and scaling for the stage generator. Reads two folders:
//   .gamedata/                       the tables NouSR already uses (fetch.mjs), and
//   .gamedata-stages/ExcelOutput/    the extra tables stream A fetched (Challenge*, StageInfinite*, MazeBuff, ...),
// and for a file neither holds, .gamedata-full/ (the whole datamine, fetch.mjs --full; lib.mjs `datamineFile`).
// Both are DimbreathBot/TurnBasedGameData @ 957e082 (game 4.7.0).
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { datamineFile, fill, open, readTable, v } from '../lib.mjs'

export const BASE_DIR = resolve(import.meta.dirname, '../../../.gamedata')
export const EXTRA_DIR = resolve(import.meta.dirname, '../../../.gamedata-stages')
/**
 * The datamine commit, short form, as fetch.mjs recorded it (957e082 = game 4.7.0); undefined without the datamine. Read only if
 * the file is there, so that importing this module (tests import decoders that import it) never crashes a checkout without the
 * datamine: those tests run or skip instead (it crashed two test files before 2026-12-08). The generator refuses to run without it
 * (build-stages.mjs).
 */
export const COMMIT = existsSync(`${BASE_DIR}/SOURCE.txt`) ? readFileSync(`${BASE_DIR}/SOURCE.txt`, 'utf8').slice(0, 7) : undefined

export const ELEMENTS = ['Physical', 'Fire', 'Ice', 'Thunder', 'Wind', 'Quantum', 'Imaginary']
/** NouSR / Fribbels element names. */
export const ELEMENT_KEY = {
  Physical: 'physical',
  Fire: 'fire',
  Ice: 'ice',
  Thunder: 'lightning',
  Wind: 'wind',
  Quantum: 'quantum',
  Imaginary: 'imaginary',
}

export function loadData() {
  const { load: loadBase, t } = open(BASE_DIR)
  const loadExtra = (name) => readTable(`${EXTRA_DIR}/ExcelOutput`, name)
  const load = (name) => (existsSync(`${BASE_DIR}/${name}.json`) ? loadBase(name) : loadExtra(name))
  const byKey = (rows, key) => new Map(rows.map((r) => [r[key], r]))

  const d = {
    t,
    load,
    monsters: byKey(load('MonsterConfig'), 'MonsterID'),
    templates: byKey(load('MonsterTemplateConfig'), 'MonsterTemplateID'),
    skills: byKey(load('MonsterSkillConfig'), 'SkillID'),
    elite: byKey(load('EliteGroup'), 'EliteGroup'),
    hard: new Map(load('HardLevelGroup').map((h) => [`${h.HardLevelGroup}:${h.Level}`, h])),
    stages: byKey(load('StageConfig'), 'StageID'),
    mazeBuffs: new Map(),
    invasion: byKey(load('StageInvasionConfig'), 'StageID'),
    invasionParams: byKey(load('StageMonsterInvasionParam'), 'InvasionID'),
  }
  for (const b of load('MazeBuff')) if (!d.mazeBuffs.has(b.ID)) d.mazeBuffs.set(b.ID, b)
  return d
}

/**
 * Reads a Config/... file the stage tools fetched (AI trees, character configs, ability files), else the same file in
 * .gamedata-full/. A file that is in neither is an ERROR, never a silent `undefined` (datamine audit 2026-12 B1: 48 unfetched
 * configs had silently decoded to nothing). The generated stages still need their files in .gamedata-stages/ (build-stages.mjs
 * checks it): the ability indexes (phases.mjs, kill-energy.mjs) list that folder only.
 */
export function readConfig(path) {
  const p = datamineFile(resolve(EXTRA_DIR, path), path)
  if (!existsSync(p)) throw new Error(`${path} is in neither .gamedata-stages/ nor .gamedata-full/: run node tools/gamedata/fetch.mjs --needs (tools/gamedata/stages/needs.mjs derives every file a stage needs) or --full`)
  return JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, ''))
}

const stripMarkup = (s) => (s || '').replace(/<[^>]+>/g, '').replace(/\\n/g, ' / ').replace(/\n/g, ' / ')

/** A maze buff (period buff, AS/PF buff, Voracity buff) as text with its numbers filled in. */
export function buffText(d, id) {
  const b = d.mazeBuffs.get(id)
  if (!b) return undefined
  const params = (b.ParamList ?? []).map(v)
  return {
    id,
    name: d.t(b.BuffName) || undefined,
    params,
    text: stripMarkup(fill(d.t(b.BuffDesc), params)),
    source: `MazeBuff ${id}`,
  }
}

/**
 * The enemy's stats on a stage: (template base x MonsterConfig ratio + MonsterConfig value) x the stage's EliteGroup ratio x its
 * HardLevelGroup(level) ratio (the formula of tools/gamedata/moc-enemies.mjs, plus the flat values).
 * MonsterConfig has flat `StanceModifyValue` (478 rows) and `SpeedModifyValue` (371 rows) besides the five `*ModifyRatio`s (datamine
 * audit 2026-12 A2). Read literally: both MonsterConfig fields modify the TEMPLATE's base, before the stage's scaling (the values are
 * in template units: e.g. SpeedModifyValue -98.5 on a SpeedBase 100 template, Seed Germ 132 + 12 = 144). Toughness: every Elite /
 * HardLevel StanceRatio of our stages is 1, so the order does not matter there; SPD: Seed Germ 144 x 1.32 = 190.08 (186.24 if the
 * value were added after the scaling): IN-GAME CHECK (framework/validation/assumptions.md).
 */
export function enemyStats(d, monsterId, { eliteGroup, hardLevelGroup, level, extraEliteGroup }) {
  const m = d.monsters.get(monsterId)
  if (!m) throw new Error(`MonsterConfig has no ${monsterId}`)
  const tp = d.templates.get(m.MonsterTemplateID)
  if (!tp) throw new Error(`MonsterTemplateConfig has no ${m.MonsterTemplateID} (monster ${monsterId})`)
  const eg = d.elite.get(eliteGroup ?? 1) ?? d.elite.get(1)
  const hl = d.hard.get(`${hardLevelGroup}:${level}`)
  if (!hl) throw new Error(`HardLevelGroup has no ${hardLevelGroup}:${level}`)
  const eg2 = extraEliteGroup !== undefined ? d.elite.get(extraEliteGroup) : undefined
  const stageRatio = (name) => v(eg[`${name}Ratio`]) * (eg2 ? v(eg2[`${name}Ratio`]) : 1)
  const flat = (name) => v(m[`${name}ModifyValue`]) ?? 0
  // MonsterTemplateConfig has its own Speed/StanceModifyValue too (16 / 12 templates, none in the current stages): read as part of
  // the template's base. Absent fields are the export's left-out zeros (SpeedBase of non-acting units, ...).
  const base = (name) => (v(tp[`${name}Base`]) ?? 0) + (v(tp[`${name}ModifyValue`]) ?? 0)
  const stat = (name) => (base(name) * v(m[`${name}ModifyRatio`]) + flat(name)) * stageRatio(name) * v(hl[`${name}Ratio`])
  const resList = new Map((m.DamageTypeResistance ?? []).map((r) => [r.DamageType, v(r.Value)]))
  const res = {}
  for (const e of ELEMENTS) res[ELEMENT_KEY[e]] = resList.get(e) ?? 0
  const debuffRes = {}
  for (const r of m.DebuffResist ?? []) debuffRes[r.Key.replace(/^STAT_/, '').toLowerCase()] = v(r.Value)
  const baseEffectRes = v(tp.StatusResistanceBase) ?? 0
  const levelEffectRes = v(hl.StatusResistance) ?? 0
  return {
    monster: m,
    template: tp,
    name: d.t(m.MonsterName),
    rank: tp.Rank,
    level,
    hp: stat('HP'),
    atk: stat('Attack'),
    def: stat('Defence'),
    spd: stat('Speed'),
    toughness: stat('Stance'),
    weaknesses: (m.StanceWeakList ?? []).map((e) => ELEMENT_KEY[e]),
    res,
    debuffRes,
    effectRes: { base: baseEffectRes, level: levelEffectRes, total: +(baseEffectRes + levelEffectRes).toFixed(4) },
    effectHitLevel: v(hl.StatusProbability),
    critDmg: v(tp.CriticalDamageBase),
    initialDelayRatio: v(tp.InitialDelayRatio),
    // MonsterTemplateConfig StanceCount: Toughness layers ("xN" on the bar), each a full bar of `toughness`. Absent = 1.
    stanceCount: tp.StanceCount ?? 1,
    // MonsterTemplateConfig StanceType: its own element (the Break DMG of its own Toughness reductions, build-stages.mjs `ownBreak`).
    stanceType: tp.StanceType,
    ratios: {
      template: { hp: v(tp.HPBase), atk: v(tp.AttackBase), def: v(tp.DefenceBase), spd: v(tp.SpeedBase), toughness: v(tp.StanceBase) },
      monster: { hp: v(m.HPModifyRatio), atk: v(m.AttackModifyRatio), def: v(m.DefenceModifyRatio), spd: v(m.SpeedModifyRatio), toughness: v(m.StanceModifyRatio), ...(flat('Speed') && { spd_value: flat('Speed') }), ...(flat('Stance') && { toughness_value: flat('Stance') }) },
      eliteGroup: { id: eg.EliteGroup, hp: v(eg.HPRatio), atk: v(eg.AttackRatio), def: v(eg.DefenceRatio), spd: v(eg.SpeedRatio), toughness: v(eg.StanceRatio) },
      ...(eg2 ? { extraEliteGroup: { id: eg2.EliteGroup, hp: v(eg2.HPRatio), atk: v(eg2.AttackRatio), def: v(eg2.DefenceRatio), spd: v(eg2.SpeedRatio), toughness: v(eg2.StanceRatio) } } : {}),
      hardLevel: { group: hardLevelGroup, level, hp: v(hl.HPRatio), atk: v(hl.AttackRatio), def: v(hl.DefenceRatio), spd: v(hl.SpeedRatio), toughness: v(hl.StanceRatio) },
    },
    aiPath: m.OverrideAIPath || tp.AIPath,
    aiSequence: (m.OverrideAISkillSequence?.length ? m.OverrideAISkillSequence : tp.AISkillSequence ?? []).map((x) => Object.values(x)[0]),
    summons: m.SummonIDList ?? [],
    customValues: Object.fromEntries((m.CustomValues ?? []).map((c) => [c.BFLIFKBEOPJ, v(c.MNDFOPKBHKP)])),
    dynamicValues: Object.fromEntries((m.DynamicValues ?? []).map((c) => [c.BFLIFKBEOPJ, v(c.MNDFOPKBHKP)])),
    abilities: m.AbilityNameList ?? [],
    tags: m.CustomValueTags ?? [],
  }
}

/** A monster's skills with their numbers (MonsterConfig.OverrideSkillParams applied where not -1). */
export function enemySkills(d, monster) {
  const overrides = new Map()
  for (const o of monster.OverrideSkillParams ?? []) {
    const vals = Object.values(o)
    const skillId = vals.find((x) => typeof x === 'number')
    const params = vals.find((x) => Array.isArray(x))
    if (skillId && params) overrides.set(skillId, params.map(v))
  }
  return (monster.SkillList ?? []).map((id) => {
    const s = d.skills.get(id)
    if (!s) return { skill_id: id, missing: true }
    let params = (s.ParamList ?? []).map(v)
    const o = overrides.get(id)
    if (o) params = params.map((p, i) => (o[i] !== undefined && o[i] !== -1 ? o[i] : p))
    return {
      skill_id: id,
      key: s.SkillTriggerKey,
      name: d.t(s.SkillName),
      tag: d.t(s.SkillTag),
      type_desc: d.t(s.SkillTypeDesc),
      damage_type: s.DamageType && s.DamageType !== 'None' ? ELEMENT_KEY[s.DamageType] ?? s.DamageType : undefined,
      attack_type: s.AttackType,
      energy: v(s.SPHitBase),
      delay_ratio: v(s.DelayRatio),
      phases: s.PhaseList,
      params,
      overridden: o ? true : undefined,
      desc: stripMarkup(fill(d.t(s.SkillDesc), params)),
      modifiers: s.ModifierList,
    }
  })
}

/**
 * StageConfig `StageConfigData` as { key: value } (`_CreateBattleEvent`, `_StageInfiniteGroup`, ...). The pair's field names are obfuscated
 * in this datamine commit (BFLIFKBEOPJ = key, MNDFOPKBHKP = value): read them here only (framework review-harsh F-38).
 */
export const stageConfigData = (stage) => Object.fromEntries((stage.StageConfigData ?? []).map((c) => [c.BFLIFKBEOPJ, c.MNDFOPKBHKP]))

/** Monster ids in a StageConfig MonsterList, wave by wave. */
export const stageWaves = (stage) =>
  stage.MonsterList.map((w) => Object.values(w).filter((x) => typeof x === 'number' && x > 0))

export const slug = (s) =>
  s
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[^a-z]+/, '')
