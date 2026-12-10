// Generates data/global-passives.json: the characters' account-wide passives (ExcelOutput/AvatarGlobalBuffConfig.json; local fork,
// 2026-12-10), with their English text, blacklists and the engine effect each one maps to (src/battle/globalPassives.ts, DESIGN.md
// "Global passives").
//
//   node tools/gamedata/global-passives.mjs [fullDir] [--check]
//
// fullDir: the whole datamine (fetch.mjs --full), default .gamedata-full/. Reads ExcelOutput/{AvatarGlobalBuffConfig, AvatarConfig}.json,
// TextMap/TextMapEN.json and the ability files Config/ConfigAbility/Avatar/GlobalSkill/Avatar_GlobalSkill_*_Ability.json.
// What each passive DOES is hand-read below (READINGS, keyed by MazeBuffID, each value citing its ability-file key). The script checks
// that every cited value is still in the ability file and stops when one is not (a new game version changed it: re-read the file).
// A row with no entry in READINGS is written with effect null: a run where it is active warns that it is not modelled.
// --check: exit 1 when the written file would change.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { FULL_DIR, fill, writeAtomic } from './lib.mjs'

const ROOT = resolve(import.meta.dirname, '../..')
const OUT = resolve(ROOT, 'data/global-passives.json')
const args = process.argv.slice(2)
const check = args.includes('--check')
const dir = resolve(args.find((a) => !a.startsWith('--')) ?? FULL_DIR)
if (!existsSync(join(dir, 'SOURCE.txt'))) throw new Error(`no datamine at ${dir} (SOURCE.txt missing): node tools/gamedata/fetch.mjs <commit> --full, or pass the folder`)
const COMMIT = readFileSync(join(dir, 'SOURCE.txt'), 'utf8').slice(0, 7)

/** A table with its 64-bit text hashes kept as strings (they exceed a JS number). */
const table = (name) => JSON.parse(readFileSync(join(dir, 'ExcelOutput', `${name}.json`), 'utf8').replace(/^﻿/, '').replace(/"Hash":\s*(\d+)/g, '"Hash":"$1"'))
const textMap = JSON.parse(readFileSync(join(dir, 'TextMap', 'TextMapEN.json'), 'utf8'))
const t = (ref) => (ref && textMap[ref.Hash]) ?? ''
const ability = (name) => JSON.parse(readFileSync(join(dir, 'Config/ConfigAbility/Avatar/GlobalSkill', `${name}.json`), 'utf8'))

/** Every object in `node` (depth first) for which `pred` holds. */
function find(node, pred, out = []) {
  if (Array.isArray(node)) for (const x of node) find(x, pred, out)
  else if (node && typeof node === 'object') {
    if (pred(node)) out.push(node)
    for (const x of Object.values(node)) find(x, pred, out)
  }
  return out
}
const fixed = (x) => x?.FixedValue?.Value
/** Stops the script when a value the reading cites is not in the ability file any more. */
function expect(ok, what) {
  if (!ok) throw new Error(`global-passives: the ability file no longer says ${what}; re-read it and update READINGS`)
}

/**
 * Hand-read effects, keyed by MazeBuffID (the row's MazeBuffID; also the BuffID its ability's SetAvatarGlobalBuffState names). Each
 * reading's numbers are verified against the ability file by `verify`. `modes`: the stage modes (data/stages `mode`) where the passive is
 * active. The row's blacklists cannot be mapped onto them from the data (StageType / TeamType ids are numbers here, names in
 * StageConfig; no table maps one to the other), so every current mode is on by default (coordinator, 2026-12-10): every current MoC, PF
 * and AS stage is StageType "Challenge" (StageConfig 30126121-3, 30326041-3, 420564 / 420574 / 420584), so they are all in or all out.
 * IN-GAME CHECK GP1 (docs/in-game-checks.md).
 */
const READINGS = {
  // Castorice (1407), Sanctuary of Mooncocoon. Avatar_GlobalSkill_Castorice_00_Ability.json.
  140703: {
    file: 'Avatar_GlobalSkill_Castorice_00_Ability',
    effect: 'mooncocoon',
    modes: ['moc', 'pf', 'as'],
    reading: {
      // Avatar_GlobalSkill_Castorice_Insert (the battle event's inserted ability after the action): SetHP FixedValue 1 on every ally
      // with LimboWakeUpMark, then MAvatar_GlobalSkill_Castorice_DeathTime (LifeTime 2).
      hp: 1,
      // MAvatar_GlobalSkill_Castorice_DeathTime OnPhase1 (the holder's turn start): MDF_LifeTime = MDF_LifeTime + 1 (OpCodes AQAAAAIR,
      // DynamicHashes [1820617363] = the game hash of "MDF_LifeTime"), ForceKill when MDF_LifeTime >= 2: the holder's first turn passes,
      // the second one starts with the down.
      down_at_turn: 2,
      // Listen goes to "AllLightTeamWithAllLightTeamUnselectable.RemoveServant": characters, not memosprites (Servant).
      memosprites: false,
      // Avatar_GlobalSkill_Castorice_Insert removes Listen from every ally and sets the buff's LeftCount 0: once per battle.
      once_per: 'battle',
    },
    verify(a) {
      const insert = a.AbilityList.find((x) => x.Name === 'Avatar_GlobalSkill_Castorice_Insert')
      expect(insert !== undefined, 'Avatar_GlobalSkill_Castorice_Insert')
      expect(find(insert, (o) => o.$type === 'RPG.GameCore.SetHP' && fixed(o.ModifyValue) === 1).length === 1, 'SetHP 1 in the insert')
      expect(find(insert, (o) => o.$type === 'RPG.GameCore.AddModifier' && o.ModifierName?.Value === 'MAvatar_GlobalSkill_Castorice_DeathTime' && fixed(o.LifeTime) === 2).length === 1, 'DeathTime LifeTime 2')
      expect(find(insert, (o) => o.$type === 'RPG.GameCore.RemoveModifier' && o.ModifierName?.Value === 'MAvatar_GlobalSkill_Castorice_Listen').length >= 1, 'the insert removes Listen (once per battle)')
      const death = a.GlobalModifiers?.MAvatar_GlobalSkill_Castorice_DeathTime
      expect(death?.LifeStepMoment === 'ModifierPhase1End', 'DeathTime LifeStepMoment ModifierPhase1End')
      const phase1 = death._CallbackList.find((c) => c.Event === 'OnPhase1')
      expect(find(phase1, (o) => o.$type === 'RPG.GameCore.ByCompareDynamicValue' && o.DynamicKey?.Value === 'MDF_LifeTime' && o.CompareType === 'GreaterEqual' && fixed(o.CompareValue) === 2).length === 1, 'ForceKill at MDF_LifeTime >= 2 in OnPhase1')
      expect(find(phase1, (o) => o.PostfixExpr?.OpCodes === 'AQAAAAIR' && o.PostfixExpr.FixedValues?.[0]?.Value === 1).length === 1, 'MDF_LifeTime + 1 in OnPhase1')
      const events = death._CallbackList.map((c) => c.Event)
      expect(events.includes('OnHPChange') && events.includes('OnListenInitShield'), 'DeathTime removed on HP change / shield')
      expect(find(a, (o) => o.$type === 'RPG.GameCore.AddModifier' && o.ModifierName?.Value === 'MAvatar_GlobalSkill_Castorice_Listen' && /RemoveServant/.test(o.TargetType?.Alias ?? '')).length >= 1, 'Listen on allies without servants')
    },
  },
  // Silver Wolf LV.999 (1506), McAwolfee 999. Avatar_GlobalSkill_SilverWolf999_00_Ability.json.
  150602: {
    file: 'Avatar_GlobalSkill_SilverWolf999_00_Ability',
    effect: 'firewall',
    modes: ['moc', 'pf', 'as'],
    reading: {
      // Insert_Phase02 adds MAvatar_GlobalSkill_SilverWolf999_00_ImmuneCTRL to AllLightTeam with LifeTime 1 (no LifeStepMoment: the
      // holder's turn end, the engine's "1 turn").
      turns: 1,
      // ImmuneCTRL's BehaviorFlagList holds 501 = IncludeTemplate_RemoveCTRLOnAddEnemyOnly (Config/GlobalConfig/JsonEnumDefineConfig.json
      // ModifierBehaviorFlag). READING FW-C (IN-GAME CHECK GP3): adding Firewall also removes the enemy-inflicted Crowd Control the allies
      // hold then (the action delay already taken stays). Supported by the user's own sighting (framework test-plan item 7: "Archer
      // Imprisoned, freed by SW LV.999's dispel, still delayed") and by Insert_Phase02's effect on every ally holding STAT_CTRL just
      // before the modifier is added. Set false for the other reading (the first Crowd Control of the wave lands in full).
      cleanses: true,
      // The text: "at most 1 time per wave"; the Listener, removed by Insert_Phase02, is added again OnEnterBattle.
      once_per: 'wave',
      // AllLightTeam (no RemoveServant): memosprites get it too.
      memosprites: true,
    },
    verify(a) {
      const listener = find(a, (o) => o.MAvatar_GlobalSkill_SilverWolf999_00_BattleEvent_Listener !== undefined)[0]?.MAvatar_GlobalSkill_SilverWolf999_00_BattleEvent_Listener
      expect(listener !== undefined, 'the battle event Listener')
      expect(find(listener, (o) => o.$type === 'RPG.GameCore.ByCheckModifierCallBackBehaviorFlag' && o.Flag === 'STAT_CTRL').length >= 1, 'a STAT_CTRL trigger')
      expect(find(listener, (o) => o.$type === 'RPG.GameCore.ByTargetTeam' && o.Team === 'TeamDark').length >= 1, 'an enemy caster')
      expect(find(listener, (o) => o.$type === 'RPG.GameCore.TurnInsertAbility' && o.ActivePredicate !== undefined).length === 1, 'an insert with an ActivePredicate')
      const phase2 = a.AbilityList.find((x) => x.Name === 'Avatar_GlobalSkill_SilverWolf999_00_Insert_Phase02')
      expect(find(phase2, (o) => o.$type === 'RPG.GameCore.RemoveModifier' && o.ModifierName?.Value === 'MAvatar_GlobalSkill_SilverWolf999_00_BattleEvent_Listener').length === 1, 'Phase02 removes the Listener')
      expect(find(phase2, (o) => o.$type === 'RPG.GameCore.AddModifier' && o.ModifierName?.Value === 'MAvatar_GlobalSkill_SilverWolf999_00_ImmuneCTRL' && o.TargetType?.Alias === 'AllLightTeam' && fixed(o.LifeTime) === 1).length === 1, 'ImmuneCTRL on AllLightTeam, LifeTime 1')
      const immune = a.GlobalModifiers?.MAvatar_GlobalSkill_SilverWolf999_00_ImmuneCTRL
      expect(immune?.BehaviorFlagList?.includes(501) && immune.LifeStepMoment === undefined, 'ImmuneCTRL flag 501, default LifeStepMoment')
    },
  },
}

const AVATAR_NAMES = new Map(table('AvatarConfig').map((x) => [String(x.AvatarID), fill(t(x.AvatarName), [])]))
const rows = table('AvatarGlobalBuffConfig')
// The ability files present, so that a row with no reading still names the folder's files for whoever reads it next.
const abilityFiles = readdirSync(join(dir, 'Config/ConfigAbility/Avatar/GlobalSkill')).filter((f) => /_Ability\.json$/.test(f)).sort()
const unclaimed = abilityFiles.filter((f) => !Object.values(READINGS).some((r) => f === `${r.file}.json`))

const passives = rows.map((r) => {
  const params = (r.ParamList ?? []).map((p) => p.Value)
  const known = READINGS[r.MazeBuffID]
  if (known !== undefined) known.verify(ability(known.file))
  return {
    character: String(r.AvatarID),
    character_name: AVATAR_NAMES.get(String(r.AvatarID)) ?? '',
    skill: r.SkillID,
    maze_buff: r.MazeBuffID,
    name: fill(t(r.Name), params),
    text: fill(t(r.Desc), params),
    params,
    extra_effects: r.ExtraEffectIDList ?? [],
    append_avatar_to_battle: r.AppendAvatarToBattle === true,
    blacklist: {
      game_mode: r.GameModeBlackList ?? [],
      stage_type: r.StageTypeBlackList ?? [],
      team_stage_type: r.TeamStageTypeBlackList ?? [],
      team: r.TeamBlackList ?? [],
      trial_stage_type_white: r.TrialBagStageTypeWhiteList ?? [],
    },
    ...(known !== undefined
      ? { ability_file: `Config/ConfigAbility/Avatar/GlobalSkill/${known.file}.json`, effect: known.effect, modes: known.modes, reading: known.reading }
      : { ability_file: null, ability_files_unread: unclaimed.map((f) => `Config/ConfigAbility/Avatar/GlobalSkill/${f}`), effect: null, modes: ['moc', 'pf', 'as'], reading: {} }),
  }
})

const out = {
  format: 'nousr-global-passives',
  version: 1,
  source: `DimbreathBot/TurnBasedGameData @ ${COMMIT}: AvatarGlobalBuffConfig (AvatarID, SkillID, MazeBuffID, Name, Desc, ParamList, ExtraEffectIDList, blacklists), AvatarConfig, TextMapEN, Config/ConfigAbility/Avatar/GlobalSkill. Generated by tools/gamedata/global-passives.mjs; effects hand-read there (READINGS) and verified against the ability files.`,
  modes_note: 'modes: where the passive is active. The blacklists are numbers no table maps to StageType names; every current MoC / PF / AS stage is StageType "Challenge", so every mode is on by default (IN-GAME CHECK GP1). GameMode 14 / 15 read as TrialActivity / AetherDivide from LittleWheelSelectConfig\'s row order (inferred).',
  passives,
}
const json = JSON.stringify(out, null, 2) + '\n'
const unread = passives.filter((p) => p.effect === null).map((p) => `${p.character} ${p.name}`)
console.log(`${passives.length} global passives; not modelled (effect null): ${unread.join(', ') || 'none'}`)
if (check) {
  const old = existsSync(OUT) ? readFileSync(OUT, 'utf8') : ''
  if (old !== json) {
    console.error('data/global-passives.json would change: run node tools/gamedata/global-passives.mjs')
    process.exit(1)
  }
  console.log('data/global-passives.json is current')
} else {
  writeAtomic(OUT, json)
  console.log(`wrote ${OUT}`)
}
