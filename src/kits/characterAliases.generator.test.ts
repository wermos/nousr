// tools/gamedata/character-aliases.mjs on a small made-up datamine (the real one is git-ignored): what it compares, what it lets
// through (animation time, text, rows both ids share) and that --check is read-only and fails on drift.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const GENERATOR = resolve(ROOT, 'tools/gamedata/character-aliases.mjs')

interface Pair { character: string, as: string, same: boolean, differences: string[], animation_differences: string[], text_differences: string[], outside_rows: string[] }
interface Built { game_data_commit: string, pairs: Pair[] }
const { buildAliases } = (await import(pathToFileURL(GENERATOR).href)) as { buildAliases: (o: { data: string, full: string }) => Built }

type Json = Record<string, unknown>
interface Datamine { tables: Record<string, Json[]>, text: Record<string, string>, configs: Record<string, Json>, abilities: Record<string, Json> }

/** One Caelus / Stelle pair (8007 / 8008) that is the same except for one animation time, as the real 4.7 data is. */
function datamine(): Datamine {
  const side = (id: number, g: 'Boy' | 'Girl', name: string, desc: string) => ({
    avatar: {
      AvatarID: id, AvatarVOTag: g === 'Boy' ? 'playerboy4' : 'playergirl4', AvatarBaseType: 'Memory', DamageType: 'Ice',
      AvatarName: { Hash: name }, JsonPath: `Config/ConfigCharacter/Avatar/Avatar_Player${g}_30_Config.json`,
      SkillList: [id * 100 + 1, id * 100 + 4], RankIDList: [id * 100 + 1], SPNeed: { Value: 160 },
      DefaultAvatarHeadIconPath: `SpriteOutput/AvatarIcon/Avatar/${id}.png`,
    },
    promotion: { AvatarID: id, AttackBase: { Value: 73.92 }, SpeedBase: { Value: 103 } },
    skills: [
      { SkillID: id * 100 + 1, Level: 1, ParamList: [{ Value: 1 }], SkillDesc: { Hash: desc } },
      { SkillID: id * 100 + 4, Level: 1, ParamList: [{ Value: 0.8 }, { Value: 130 }] },
    ],
    tree: [
      { PointID: id * 1000 + 1, AvatarID: id, AnchorType: 'Point01', Level: 1, LevelUpSkillID: [id * 100 + 1] },
      { PointID: id * 1000 + 6, AvatarID: id, AnchorType: 'Point06', Level: 1, AbilityName: `Avatar_Player${g}_30_SkillTree01`, LevelUpSkillID: [1800701] },
    ],
    rank: { RankID: id * 100 + 1, Rank: 1, Param: [{ Value: 0.1 }], SkillAddLevelList: { [String(id * 100 + 4)]: 2 } },
    config: {
      SkillAbilityList: [
        { Skill: 'Skill01', AbilityList: [`Avatar_Player${g}_30_Skill01_Camera`, `Avatar_Player${g}_30_Skill01_Phase02`] },
        // Stelle loads Caelus's Passive, as Avatar_PlayerGirl_30_Config does in the game.
        { Skill: 'SkillP01', AbilityList: ['Avatar_PlayerBoy_30_PassiveSkill01'] },
      ],
    },
  })
  const boy = side(8007, 'Boy', '1', '11')
  const girl = side(8008, 'Girl', '2', '12')
  const skill01 = (g: string, time: number) => ({
    Name: `Avatar_Player${g}_30_Skill01_Phase02`,
    OnStart: [
      { $type: 'RPG.GameCore.WaitAnimState', AnimStateName: 'Skill01', NormalizedTimeEnd: { IsDynamic: false, FixedValue: { Value: time } } },
      { $type: 'RPG.GameCore.AddModifier', ModifierName: { Value: `MAvatar_Player${g}_30_Buff` }, Ratio: { Value: 0.5 } },
    ],
  })
  return {
    tables: {
      AvatarConfig: [boy.avatar, girl.avatar],
      AvatarPromotionConfig: [boy.promotion, girl.promotion],
      AvatarSkillConfig: [...boy.skills, ...girl.skills],
      AvatarSkillTreeConfig: [...boy.tree, ...girl.tree],
      AvatarRankConfig: [boy.rank, girl.rank],
      // One memosprite for both, with Caelus's skill as its HP skill (AvatarServantConfig 18007 in the game).
      AvatarServantConfig: [{ ServantID: 18007, SkillIDList: [1800701], HPSkill: 800704, SpeedSkill: 800704 }],
      AvatarServantSkillConfig: [{ SkillID: 1800701, Level: 1, ParamList: [{ Value: 0.36 }], RatedRankID: [800701] }],
      AvatarConfigEnhanced: [],
      AvatarExRankConfig: [],
      AvatarServantSkillLink: [{ SkillID: 1141513, LinkToAvatarID: 8007 }],
    },
    text: { 1: 'Trailblazer', 2: 'Trailblazer', 11: 'Deals DMG.', 12: 'Deals DMG.' },
    configs: { Boy: boy.config, Girl: girl.config },
    abilities: {
      Boy: {
        AbilityList: [skill01('Boy', 0.464), { Name: 'Avatar_PlayerBoy_30_PassiveSkill01', OnStart: [{ ModifierName: { Value: 'MAvatar_PlayerBoy_30_Passive' } }] }],
        GlobalModifiers: { MAvatar_PlayerBoy_30_Buff: { Value: 0.2 }, MAvatar_PlayerBoy_30_Passive: { Value: 3 } },
      },
      Girl: { AbilityList: [skill01('Girl', 0.459)], GlobalModifiers: { MAvatar_PlayerGirl_30_Buff: { Value: 0.2 } } },
    },
  }
}

function write(d: Datamine): { data: string, full: string } {
  const root = mkdtempSync(join(tmpdir(), 'nousr-aliasgen-'))
  const data = join(root, 'data')
  const full = join(root, 'full')
  mkdirSync(data)
  mkdirSync(join(full, 'Config/ConfigCharacter/Avatar'), { recursive: true })
  mkdirSync(join(full, 'Config/ConfigAbility/Avatar'), { recursive: true })
  for (const [name, rows] of Object.entries(d.tables)) writeFileSync(join(data, `${name}.json`), JSON.stringify(rows))
  writeFileSync(join(data, 'TextMapEN.json'), JSON.stringify(d.text))
  writeFileSync(join(data, 'SOURCE.txt'), `${'a'.repeat(40)} made-up datamine\n`)
  for (const g of ['Boy', 'Girl']) {
    writeFileSync(join(full, `Config/ConfigCharacter/Avatar/Avatar_Player${g}_30_Config.json`), JSON.stringify(d.configs[g]))
    writeFileSync(join(full, `Config/ConfigAbility/Avatar/Avatar_Player${g}_30_Ability.json`), JSON.stringify(d.abilities[g]))
  }
  return { data, full }
}

const run = (edit: (d: Datamine) => void = () => {}): Pair => {
  const d = datamine()
  edit(d)
  const built = buildAliases(write(d))
  expect(built.pairs).toHaveLength(1)
  return built.pairs[0]!
}
const stelle = (rows: Json[]) => rows.filter((r) => r.AvatarID === 8008 || String(r.SkillID ?? r.RankID ?? '').startsWith('8008'))

describe('character-aliases.mjs: what makes a pair the same', () => {
  it('ids, names and rows both use aside, an animation time and a text are not differences', () => {
    const pair = run()
    expect(pair).toMatchObject({ character: '8007', as: '8008', same: true, differences: [], text_differences: [] })
    expect(pair.animation_differences).toEqual(['ability Avatar_PlayerGirl_30_Skill01_Phase02.OnStart[0].NormalizedTimeEnd.FixedValue.Value: 0.464 != 0.459'])
    expect(pair.outside_rows).toEqual(['AvatarServantSkillLink skill 1141513 -> 8007'])
  })

  it.each<[string, (d: Datamine) => void, RegExp]>([
    ['a skill parameter', (d) => { (stelle(d.tables.AvatarSkillConfig!)[1]!.ParamList as Json[])[0] = { Value: 0.9 } }, /^AvatarSkillConfig\[4:1\]\.ParamList\[0\]\.Value: 0\.8 != 0\.9$/],
    ['a base stat', (d) => { stelle(d.tables.AvatarPromotionConfig!)[0]!.SpeedBase = { Value: 104 } }, /^AvatarPromotionConfig\[0\]\.SpeedBase\.Value: 103 != 104$/],
    ['an eidolon parameter', (d) => { stelle(d.tables.AvatarRankConfig!)[0]!.Param = [{ Value: 0.2 }] }, /^AvatarRankConfig\[1\]\.Param\[0\]\.Value: 0\.1 != 0\.2$/],
    ['an eidolon level bonus', (d) => { stelle(d.tables.AvatarRankConfig!)[0]!.SkillAddLevelList = { 800804: 1 } }, /^AvatarRankConfig\[1\]\.SkillAddLevelList\.T04: 2 != 1$/],
    ['a trace row', (d) => { d.tables.AvatarSkillTreeConfig!.pop() }, /^AvatarSkillTreeConfig\[Point06:1\]: missing for 8008$/],
    ['an ability number', (d) => { ((d.abilities.Girl!.AbilityList as Json[])[0]!.OnStart as Json[])[1]!.Ratio = { Value: 0.6 } }, /^ability Avatar_PlayerGirl_30_Skill01_Phase02\.OnStart\[1\]\.Ratio\.Value: 0\.5 != 0\.6$/],
    ['a modifier an ability names', (d) => { (d.abilities.Girl!.GlobalModifiers as Json).MAvatar_PlayerGirl_30_Buff = { Value: 0.25 } }, /^modifier:MAvatar_PlayerGirl_30_Buff\.Value: 0\.2 != 0\.25$/],
    ['what the config loads', (d) => { (d.configs.Girl!.SkillAbilityList as Json[]).pop() }, /^Config\/ConfigCharacter\/Avatar\/Avatar_PlayerBoy_30_Config\.json\.SkillAbilityList: length 2 != 1$/],
    ['an ability that is not anywhere', (d) => { (d.abilities.Girl!.AbilityList as Json[]).pop() }, /^ability Avatar_PlayerGirl_30_Skill01_Phase02: not found/],
  ])('%s that differs blocks the alias', (_, edit, line) => {
    const pair = run(edit)
    expect(pair.same).toBe(false)
    expect(pair.differences.some((l) => line.test(l)), pair.differences.join('\n')).toBe(true)
  })

  it('a different text is listed, not blocking', () => {
    const pair = run((d) => { d.text[12] = 'Deals DMG to one enemy.' })
    expect(pair.same).toBe(true)
    expect(pair.text_differences).toEqual(['AvatarSkillConfig[1:1].SkillDesc: "Deals DMG." != "Deals DMG to one enemy."'])
  })

  it('a time that is not an animation time blocks', () => {
    // A task duration (in the same `{ FixedValue: { Value } }` form as an animation time) that differs.
    const pair = run((d) => {
      for (const [g, seconds] of [['Boy', 1], ['Girl', 2]] as const) {
        ((d.abilities[g]!.AbilityList as Json[])[0]!.OnStart as Json[])[0]!.Duration = { IsDynamic: false, FixedValue: { Value: seconds } }
      }
    })
    expect(pair.same).toBe(false)
    expect(pair.differences).toEqual(['ability Avatar_PlayerGirl_30_Skill01_Phase02.OnStart[0].Duration.FixedValue.Value: 1 != 2'])
    expect(pair.animation_differences).toHaveLength(1)
  })
})

describe('character-aliases.mjs --check', () => {
  it('passes on the file it wrote, fails on a changed one and leaves it as it was', () => {
    const { data, full } = write(datamine())
    const out = join(mkdtempSync(join(tmpdir(), 'nousr-aliasout-')), 'aliases.json')
    const cli = (...extra: string[]) => spawnSync(process.execPath, [GENERATOR, '--data', data, '--full', full, '--out', out, ...extra], { cwd: ROOT, encoding: 'utf8' })
    expect(cli().status).toBe(0)
    const written = readFileSync(out, 'utf8')
    expect(JSON.parse(written).game_data_commit).toBe('a'.repeat(40))
    expect(written).not.toMatch(/"all"/) // the full lists are for --verbose only
    expect(cli('--check').status).toBe(0)
    const edited = written.replace('"same": true', '"same": false')
    writeFileSync(out, edited)
    const dirty = cli('--check')
    expect(dirty.status).toBe(1)
    expect(dirty.stderr).toMatch(/differs from the data/)
    expect(readFileSync(out, 'utf8')).toBe(edited)
  }, 60_000)
})
