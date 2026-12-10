// Writes data/character-aliases.json (local fork, 2026-12-10): each Caelus (male Trailblazer) id the engine may run as the
// Stelle (female Trailblazer) id of the same Path, after checking from the game data that the two are the same in every number
// the engine reads. The user's rule (2026-12-10): Caelus needs no code of his own; he runs Stelle's kit with his own account entry.
//
//   node tools/gamedata/character-aliases.mjs [--data <dir>] [--full <dir>] [--out <file>] [--check]
//     --data   the tables and TextMapEN.json (default .gamedata; a missing table falls back to .gamedata-full/ExcelOutput)
//     --full   the full datamine checkout, for Config/ (default .gamedata-full)
//     --check  regenerate and compare with --out; exit 1 on any difference (nothing written)
//
// Pairs come from the data, not from a list: AvatarConfig `AvatarVOTag` "playerboy<N>" (Caelus) and "playergirl<N>" (Stelle) with
// the same N, the same `AvatarBaseType` (Path) and `DamageType`. A pair is written as an alias only when nothing below differs
// once Caelus's own ids are written as Stelle's (character id A -> B, skill / eidolon ids A*100+k -> B*100+k, trace ids A*1000+k ->
// B*1000+k, "PlayerBoy" -> "PlayerGirl" in names). Compared, per pair:
//   AvatarConfig row; AvatarPromotionConfig rows (base stats per ascension); AvatarSkillConfig rows of every skill the character
//   or its trace tree names (ParamList per level, SP, toughness, ...); AvatarSkillTreeConfig rows (by anchor and level: stat
//   bonuses, skill ids, prerequisites); AvatarRankConfig rows of its eidolons (Param, SkillAddLevelList, RankAbility);
//   AvatarServantConfig rows its trees or skills name and AvatarServantSkillConfig rows of those servants' skills (memosprites);
//   AvatarConfigEnhanced / AvatarExRankConfig rows (buffed versions, Affinitive Eidolons); the character config
//   (ConfigCharacter/Avatar/<JsonPath>: SkillAbilityList, DynamicValues, ...), the ElationConfig it names, and every ability it
//   loads (ConfigAbility/Avatar/Avatar_Player*_Ability.json, by ability name, wherever the ability is defined).
// Not compared (cosmetic: the engine reads none of them): text hashes (names and descriptions: their English text is compared
// instead and a different text is listed under `text_differences`, not blocking), icon / prefab / image / audio / camera paths,
// AvatarVOTag. Rows that name the character from outside its own tables (another character's lists, e.g. Cyrene's
// AvatarServantSkillLink) are listed under `outside_rows` for the reader: the engine's kits and modules keep their own id lists.
//
// Output is deterministic (sorted, fixed key order, no timestamps).
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { DEFAULT_DIR, FULL_DIR, open } from './lib.mjs'

const OUT = resolve(import.meta.dirname, '../../data/character-aliases.json')

/** Keys holding cosmetic data the engine never reads (see the header). */
const COSMETIC_KEY = /(Path|Icon|Img|Prefab|Offset|VOTag|Camera|Audio|Video|Cutin|Manikin|Model|Sort|Order|Material)/i
/** A difference only in an animation's normalised time (a `WaitAnimState` end, a moving range): see `animation_differences`. */
const ANIMATION_TIME = /\.NormalizedTime(Start|End)\.FixedValue\.Value: [\d.]+ != [\d.]+$/
/** How many lines of each difference list the file keeps (all of them: --verbose). */
const LISTED = 10
const isPathString =(s) => /\.(png|prefab|json|asset|playable|mat|anim)$/i.test(s) || /^SpriteOutput\//.test(s)

const strip = (text) => String(text ?? '').replace(/^﻿/, '')
const readJson = (file) => JSON.parse(strip(readFileSync(file, 'utf8')).replace(/"Hash":\s*(\d+)/g, '"Hash":"$1"'))

/**
 * Both ids written as one token, so a Caelus row and a Stelle row compare equal when they differ only in whose id or name they
 * carry: character id A or B -> T, skill / eidolon ids A*100+k or B*100+k -> T*100+k, trace ids A*1000+k / B*1000+k ->
 * T*1000+k (T = 0, which no real id uses), "PlayerBoy" / "PlayerGirl" (and the data's "PlayBoy" / "PlayGirl") -> "Player@" in
 * names. One side naming the other's id or ability (Stelle's config loads Caelus's Passive) therefore compares equal too.
 */
function mapper(a, b) {
  const num = (n) => {
    if (!Number.isInteger(n)) return n
    for (const id of [a, b]) {
      if (n === id) return 0
      if (Math.floor(n / 100) === id) return n % 100
      if (Math.floor(n / 1000) === id) return n % 1000
    }
    return n
  }
  const ids = new RegExp(`(?<!\\d)(${a}|${b})(?=\\d{0,3}(?!\\d))`, 'g')
  const str = (s) => s.replace(/Play(er)?(Boy|Girl)/g, 'Player@').replace(/play(er)?(boy|girl)/g, 'player@').replace(ids, 'T')
  const deep = (x) => {
    if (typeof x === 'number') return num(x)
    if (typeof x === 'string') return /^\d+$/.test(x) ? x : str(x)
    if (Array.isArray(x)) return x.map(deep)
    if (x && typeof x === 'object') {
      if ('Hash' in x && Object.keys(x).length === 1) return x
      return Object.fromEntries(Object.entries(x).map(([k, val]) => [str(k), deep(val)]))
    }
    return x
  }
  return { num, str, deep }
}

/**
 * Differences between two values as `path: left != right` lines. Text hashes compare by their English text (`t`); a different text
 * goes to `texts`, not to the result. Cosmetic keys and path strings are skipped.
 */
function diff(left, right, t, path, out, texts) {
  const isHash = (x) => x && typeof x === 'object' && !Array.isArray(x) && 'Hash' in x && Object.keys(x).length === 1
  if (isHash(left) && isHash(right)) {
    const l = t(left)
    const r = t(right)
    if (l !== r) texts.push(`${path}: "${l}" != "${r}"`)
    return
  }
  if (typeof left === 'string' && typeof right === 'string' && (isPathString(left) || isPathString(right))) return
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) out.push(`${path}: length ${left.length} != ${right.length}`)
    for (let i = 0; i < Math.min(left.length, right.length); i++) diff(left[i], right[i], t, `${path}[${i}]`, out, texts)
    return
  }
  if (left && right && typeof left === 'object' && typeof right === 'object') {
    for (const k of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
      if (COSMETIC_KEY.test(k)) continue
      if (!(k in left)) out.push(`${path}.${k}: missing != ${JSON.stringify(right[k])}`)
      else if (!(k in right)) out.push(`${path}.${k}: ${JSON.stringify(left[k])} != missing`)
      else diff(left[k], right[k], t, `${path}.${k}`, out, texts)
    }
    return
  }
  if (JSON.stringify(left) !== JSON.stringify(right)) out.push(`${path}: ${JSON.stringify(left)} != ${JSON.stringify(right)}`)
}

function loadAbilities(full) {
  const dir = resolve(full, 'Config/ConfigAbility/Avatar')
  const byName = new Map()
  /** Every Avatar_Player* ability file, so an ability one character loads from the other's file is found. */
  for (const g of ['Boy', 'Girl']) {
    for (const n of ['00', '10', '20', '30', '40']) {
      const file = resolve(dir, `Avatar_Player${g}_${n}_Ability.json`)
      if (!existsSync(file)) continue
      const json = readJson(file)
      for (const ability of json.AbilityList ?? []) byName.set(ability.Name, ability)
      for (const [name, modifier] of Object.entries(json.GlobalModifiers ?? {})) byName.set(`modifier:${name}`, modifier)
      for (const [name, template] of Object.entries(json.GlobalTemplates ?? {})) byName.set(`template:${name}`, template)
    }
  }
  return byName
}

export function buildAliases({ data = DEFAULT_DIR, full = FULL_DIR } = {}) {
  const { load, t } = open(data)
  const avatars = load('AvatarConfig')
  const promotions = load('AvatarPromotionConfig')
  const skills = load('AvatarSkillConfig')
  const tree = load('AvatarSkillTreeConfig')
  const ranks = load('AvatarRankConfig')
  const servants = load('AvatarServantConfig')
  const servantSkills = load('AvatarServantSkillConfig')
  const enhanced = load('AvatarConfigEnhanced')
  const exRanks = load('AvatarExRankConfig')
  const servantLinks = load('AvatarServantSkillLink')
  const abilities = loadAbilities(full)
  const source = strip(readFileSync(existsSync(`${data}/SOURCE.txt`) ? `${data}/SOURCE.txt` : `${full}/SOURCE.txt`, 'utf8')).trim()
  const commit = source.match(/^[0-9a-f]{40}/)?.[0]
  if (!commit) throw new Error(`cannot read the datamine commit from ${data}/SOURCE.txt`)

  const heroes = avatars.filter((x) => /^player(boy|girl)\d*$/.test(x.AvatarVOTag ?? ''))
  const pairs = []
  for (const boy of heroes.filter((x) => x.AvatarVOTag.startsWith('playerboy'))) {
    const girl = heroes.find((x) => x.AvatarVOTag === boy.AvatarVOTag.replace('playerboy', 'playergirl'))
    if (!girl) throw new Error(`Caelus ${boy.AvatarID} (${boy.AvatarVOTag}) has no Stelle row in AvatarConfig`)
    pairs.push([boy, girl])
  }
  pairs.sort((x, y) => x[0].AvatarID - y[0].AvatarID)

  const entries = []
  for (const [boy, girl] of pairs) {
    const a = boy.AvatarID
    const b = girl.AvatarID
    const m = mapper(a, b)
    const out = []
    const texts = []
    // The same row or ability on both sides (a shared memosprite, an ability Stelle loads from Caelus's file) is equal by construction.
    const cmp = (label, left, right) => left !== right && diff(m.deep(left), m.deep(right), t, label, out, texts)
    const rowsOf = (rows, pick) => rows.filter(pick)

    cmp('AvatarConfig', boy, girl)
    const keyed = (rows, key) => new Map(rows.map((r) => [key(r), r]))
    const both = (label, left, right) => {
      for (const k of [...new Set([...left.keys(), ...right.keys()])].sort()) {
        if (!left.has(k)) out.push(`${label}[${k}]: missing for ${a}`)
        else if (!right.has(k)) out.push(`${label}[${k}]: missing for ${b}`)
        else cmp(`${label}[${k}]`, left.get(k), right.get(k))
      }
    }
    both('AvatarPromotionConfig',
      keyed(rowsOf(promotions, (r) => r.AvatarID === a), (r) => r.Promotion ?? 0),
      keyed(rowsOf(promotions, (r) => r.AvatarID === b), (r) => r.Promotion ?? 0))
    const treeOf = (id) => rowsOf(tree, (r) => r.AvatarID === id)
    both('AvatarSkillTreeConfig', keyed(treeOf(a), (r) => `${r.AnchorType}:${r.Level}`), keyed(treeOf(b), (r) => `${r.AnchorType}:${r.Level}`))

    // Skills: the character's list plus every id its tree levels; servants named by those skills or the tree.
    const skillIds = (avatar) => new Set([...(avatar.SkillList ?? []), ...treeOf(avatar.AvatarID).flatMap((r) => r.LevelUpSkillID ?? [])])
    const avatarSkillIds = (id) => [...skillIds(id === a ? boy : girl)].filter((s) => skills.some((r) => r.SkillID === s))
    both('AvatarSkillConfig',
      keyed(rowsOf(skills, (r) => avatarSkillIds(a).includes(r.SkillID)), (r) => `${m.num(r.SkillID)}:${r.Level}`),
      keyed(rowsOf(skills, (r) => avatarSkillIds(b).includes(r.SkillID)), (r) => `${m.num(r.SkillID)}:${r.Level}`))
    const servantSkillIds = (avatar) => [...skillIds(avatar)].filter((s) => servantSkills.some((r) => r.SkillID === s))
    const servantsOf = (avatar) => {
      const own = new Set(servantSkillIds(avatar))
      const mine = new Set([...skillIds(avatar)])
      return rowsOf(servants, (s) => (s.SkillIDList ?? []).some((id) => own.has(id)) || mine.has(s.HPSkill) || mine.has(s.SpeedSkill))
    }
    both('AvatarServantConfig', keyed(servantsOf(boy), (r) => m.num(r.ServantID)), keyed(servantsOf(girl), (r) => m.num(r.ServantID)))
    const servantSkillRows = (avatar) => {
      const ids = new Set([...servantSkillIds(avatar), ...servantsOf(avatar).flatMap((s) => s.SkillIDList ?? [])])
      return rowsOf(servantSkills, (r) => ids.has(r.SkillID))
    }
    both('AvatarServantSkillConfig', keyed(servantSkillRows(boy), (r) => `${m.num(r.SkillID)}:${r.Level}`),
      keyed(servantSkillRows(girl), (r) => `${m.num(r.SkillID)}:${r.Level}`))
    const rankRows = (avatar) => (avatar.RankIDList ?? []).map((id) => ranks.find((r) => r.RankID === id)).filter(Boolean)
    both('AvatarRankConfig', keyed(rankRows(boy), (r) => r.Rank), keyed(rankRows(girl), (r) => r.Rank))
    both('AvatarConfigEnhanced', keyed(rowsOf(enhanced, (r) => r.AvatarID === a), (r) => r.EnhancedID),
      keyed(rowsOf(enhanced, (r) => r.AvatarID === b), (r) => r.EnhancedID))
    const exOf = (id) => rowsOf(exRanks, (r) => r.AvatarID === id)
    both('AvatarExRankConfig', keyed(exOf(a), (r) => r.ExRank ?? r.Rank ?? JSON.stringify(r)), keyed(exOf(b), (r) => r.ExRank ?? r.Rank ?? JSON.stringify(r)))

    // Character configs and the abilities they load.
    const configOf = (avatar) => readJson(resolve(full, avatar.JsonPath))
    const cfgA = configOf(boy)
    const cfgB = configOf(girl)
    cmp(boy.JsonPath, cfgA, cfgB)
    if (cfgA.ElationConfigPath || cfgB.ElationConfigPath) {
      cmp(cfgA.ElationConfigPath ?? '(none)', cfgA.ElationConfigPath ? readJson(resolve(full, cfgA.ElationConfigPath)) : null,
        cfgB.ElationConfigPath ? readJson(resolve(full, cfgB.ElationConfigPath)) : null)
    }
    const loaded = (cfg) => [...(cfg.AbilityList ?? []), ...(cfg.SkillAbilityList ?? []).flatMap((s) => s.AbilityList ?? [])]
    const abilityRef = (name) => abilities.get(name) ?? (name.endsWith('_Camera') || name.startsWith('Avatar_Common') || name.startsWith('Summoner_Common') ? undefined : null)
    const loadedA = loaded(cfgA)
    const loadedB = loaded(cfgB)
    for (let i = 0; i < Math.max(loadedA.length, loadedB.length); i++) {
      const na = loadedA[i]
      const nb = loadedB[i]
      const ra = na === undefined ? undefined : abilityRef(na)
      const rb = nb === undefined ? undefined : abilityRef(nb)
      if (ra === null || rb === null) out.push(`ability ${ra === null ? na : nb}: not found in the Avatar_Player* ability files`)
      else if (ra !== undefined || rb !== undefined) cmp(`ability ${nb ?? na}`, ra ?? null, rb ?? null)
    }
    // Modifiers and templates the loaded abilities name, compared by name (a shared one compares with itself).
    const named = (x, acc = new Set()) => {
      if (typeof x === 'string') {
        if (abilities.has(`modifier:${x}`)) acc.add(`modifier:${x}`)
        if (abilities.has(`template:${x}`)) acc.add(`template:${x}`)
      } else if (Array.isArray(x)) x.forEach((y) => named(y, acc))
      else if (x && typeof x === 'object') Object.values(x).forEach((y) => named(y, acc))
      return acc
    }
    const closure = (roots) => {
      const seen = new Set()
      const stack = [...named(roots)]
      while (stack.length) {
        const k = stack.pop()
        if (seen.has(k)) continue
        seen.add(k)
        for (const n of named(abilities.get(k))) if (!seen.has(n)) stack.push(n)
      }
      return seen
    }
    const modsA = closure(loadedA.map((n) => abilities.get(n)).filter(Boolean))
    const modsB = closure(loadedB.map((n) => abilities.get(n)).filter(Boolean))
    // By normalised name: a modifier both sides name under the same raw name (a shared definition) compares with itself.
    const byToken = (mods) => new Map([...mods].map((k) => [m.str(k), k]))
    const tokA = byToken(modsA)
    const tokB = byToken(modsB)
    for (const k of [...new Set([...tokA.keys(), ...tokB.keys()])].sort()) {
      if (!tokB.has(k)) out.push(`${tokA.get(k)}: named only by ${a}'s abilities`)
      else if (!tokA.has(k)) out.push(`${tokB.get(k)}: named only by ${b}'s abilities`)
      else cmp(tokB.get(k), abilities.get(tokA.get(k)), abilities.get(tokB.get(k)))
    }

    const outside = servantLinks
      .filter((r) => r.LinkToAvatarID === a || r.LinkToAvatarID === b)
      .map((r) => `AvatarServantSkillLink skill ${r.SkillID} -> ${r.LinkToAvatarID}`)
      .sort()
    // Animation timing (how far an animation plays before the next task: `WaitAnimState` / moving ranges) is real time on screen,
    // not action value; the engine reads none of it, so it is listed but does not block.
    const animation = out.filter((line) => ANIMATION_TIME.test(line))
    const blocking = out.filter((line) => !ANIMATION_TIME.test(line))
    entries.push({
      character: String(a),
      as: String(b),
      path: boy.AvatarBaseType,
      element: boy.DamageType,
      same: blocking.length === 0,
      difference_count: blocking.length,
      differences: blocking.slice(0, LISTED),
      animation_differences: animation.slice(0, LISTED),
      text_differences: texts.slice(0, LISTED),
      outside_rows: outside,
      all: { differences: blocking, animation, texts },
    })
  }
  return {
    format: 'nousr-character-aliases',
    version: 1,
    game_data_commit: commit,
    generated_by: 'node tools/gamedata/character-aliases.mjs (do not edit by hand)',
    rule: 'A member whose character is `character` runs the kit, level table, kit options and standard build of `as`, with its own account entry (eidolon, levels, light cone, relics) and its own id in results. Only entries with `same: true` are aliases.',
    pairs: entries,
  }
}

function main() {
  const { values } = parseArgs({
    options: {
      data: { type: 'string', default: DEFAULT_DIR },
      full: { type: 'string', default: FULL_DIR },
      out: { type: 'string', default: OUT },
      check: { type: 'boolean', default: false },
      verbose: { type: 'boolean', default: false },
    },
  })
  const result = buildAliases({ data: resolve(values.data), full: resolve(values.full) })
  const text = `${JSON.stringify(result, (k, val) => (k === 'all' ? undefined : val), 2)}\n`
  for (const p of result.pairs) {
    console.log(`${p.character} -> ${p.as} (${p.path}): ${p.same ? 'same' : `${p.difference_count} differences`}` +
      (p.all.animation.length ? `, ${p.all.animation.length} animation-time differences` : '') +
      (p.all.texts.length ? `, ${p.all.texts.length} text differences` : ''))
    if (values.verbose) for (const line of [...p.all.differences, ...p.all.animation, ...p.all.texts]) console.log(`  ${line}`)
  }
  if (values.check) {
    const have = existsSync(values.out) ? readFileSync(values.out, 'utf8') : ''
    if (have !== text) {
      console.error(`${values.out} differs from the data: rerun without --check`)
      process.exit(1)
    }
    console.log(`${values.out}: up to date`)
    return
  }
  writeFileSync(values.out, text)
  console.log(`wrote ${values.out}`)
}

if (process.argv[1]?.endsWith('character-aliases.mjs')) main()
