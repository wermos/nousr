// Generates data/stages/<id>.json: the real enemy lineups of the current endgame stages (format: see
// framework/endgame/stage-sim-spec.md, "Stage file format"), from the datamine at DimbreathBot/TurnBasedGameData
// @ 957e082 (game 4.7.0): .gamedata/ plus the extra files in .gamedata-stages/ (tools/gamedata/fetch.mjs --stages / --extra; SOURCE.txt).
//
// Usage: node tools/gamedata/stages/build-stages.mjs [--check] [--out <dir>]
//   (none)       writes data/stages/<id>.json for every stage of stage-list.mjs.
//   --check      read-only: writes nothing; compares what it would write with the files on disk (line endings aside) and prints the
//                cross-checks against framework/endgame/README.md and the in-game recordings (framework/validation/ledger.md row 13).
//                Exits 1 when a file is out of date or missing, a stage file is no longer generated, or a cross-check misses
//                (framework review-harsh F-20: it used to overwrite the tracked files).
//   --out <dir>  the stage-file folder (default data/stages); for tests.
//
// Numbers come from the tables (each enemy carries the ratios it was computed from). Turn patterns come from the
// monster AI files: hand-read ones in rotations.mjs, the rest walked automatically (ai-rotation.mjs, "auto").
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { v } from '../lib.mjs'
import { aiPhases, stepSkills, walkFlagAi } from './ai-rotation.mjs'
import { COMMIT, ELEMENT_KEY, buffText, enemySkills, enemyStats, loadData, readConfig, slug, stageConfigData, stageWaves } from './data.mjs'
import { INTERACTIONS, resolveInteractions } from './interactions.mjs'
import { activeMarkers, traitInteractions, traitLines } from './traits.mjs'
import { decodePhases } from './phases.mjs'
import { decodeExtraTurns } from './extra-actions.mjs'
import { decodeSummonEvents } from './summon-events.mjs'
import { decodeSkillSummons } from './summons.mjs'
import { decodeDamageReduce } from './damage-reduce.mjs'
import { decodeWarArmor } from './war-armor.mjs'
import { decodeKillCount } from './kill-count.mjs'
import { decodeFirstHitCharm } from './first-hit-charm.mjs'
import { decodeKillerBuff } from './killer-buff.mjs'
import { decodeDispelReduce } from './dispel-reduce.mjs'
import { decodeSuperArmor } from './super-armor.mjs'
import { decodeRevengeAction } from './revenge-action.mjs'
import { decodePunchline } from './punchline.mjs'
import { decodeAllyDelay } from './ally-delay.mjs'
import { decodeAllyDebuff } from './ally-debuff.mjs'
import { decodeDeathRattle } from './death-rattle.mjs'
import { battleEventAbilities, killEnergy } from './kill-energy.mjs'
import { ROTATIONS } from './rotations.mjs'
import { AS_STAGES, MOC_STAGES, PF_STAGES, STAGE_LIST } from './stage-list.mjs'
import { configAbilityNames, isCameraAbility, readListing, stageNeeds } from './needs.mjs'
import { abilityIndex } from './phases.mjs'
import { existsSync } from 'node:fs'

const CHECK = process.argv.includes('--check')
const OUT_AT = process.argv.indexOf('--out')
const OUT_DIR = OUT_AT >= 0 ? resolve(process.argv[OUT_AT + 1]) : resolve(import.meta.dirname, '../../../data/stages')
if (COMMIT === undefined) throw new Error('build-stages: no datamine (.gamedata/SOURCE.txt is missing): run node tools/gamedata/fetch.mjs first')
const SRC = `DimbreathBot/TurnBasedGameData @ ${COMMIT}`
const d = loadData()

// Every file the stages reference must be there (needs.mjs; datamine audit 2026-12 B1): a missing character config, AI file or
// ability file stops the build instead of decoding nothing. In .gamedata-stages/ itself, not only in the .gamedata-full/ fallback
// of readConfig: the ability indexes (phases.mjs, kill-energy.mjs) list that folder, so a file found only by the fallback would
// leave its abilities undecoded.
{
  const listing = readListing()
  if (!listing) throw new Error('.gamedata-stages/LISTING.json is missing: run node tools/gamedata/fetch.mjs --needs')
  const needs = stageNeeds(d, { readConfig, listing: listing.dirs, stages: STAGE_LIST })
  const missing = [...needs.configs, ...needs.ais, ...needs.abilityFiles, ...needs.fixed].filter((p) => !existsSync(resolve(import.meta.dirname, '../../../.gamedata-stages', p)))
  if (missing.length) throw new Error(`not fetched (run node tools/gamedata/fetch.mjs --needs):\n  ${missing.join('\n  ')}`)
}

// ------------------------------------------------------------------------------------------------ helpers
const round = (x, n = 1) => +x.toFixed(n)

/**
 * A layered enemy's own Break DMG (`own_break`; src/battle/enemies.ts `EnemySpec.ownBreak`): when a Toughness reduction of its own
 * (`DamageStance` with `TriggerCountDown`, the enemy as attacker) empties a layer, the countdown event goes to the enemy, whose
 * `TriggerStanceCountDown_Monster` (Monster_Common_PassiveSkill_StanceBreak_Action, every monster) runs GlobalTaskListTemplate
 * `StanceCountDown_<StanceType>`: DamageByAttackProperty ByBreakDamage with BreakDamagePercentage = element factor x (2 + TargetStance
 * / k) / 4. The element factor is the expression's first FixedValue (Physical / Fire [2, 4]: the 2 is both; the others [m, 2, 4]);
 * the base is AvatarBreakDamage at the enemy's level (the ByBreakDamage level table).
 */
const breakBase = new Map(d.load('AvatarBreakDamage').map((r) => [r.Level, v(r.BreakBaseDamage)]))
const stanceCountDown = (() => {
  const out = new Map()
  const walk = (o) => {
    if (Array.isArray(o)) { for (const x of o) walk(x); return }
    if (!o || typeof o !== 'object') return
    if (typeof o.Name === 'string' && o.Name.startsWith('StanceCountDown_') && Array.isArray(o.TaskList)) {
      const hit = o.TaskList.find((t) => t.AttackProperty?.FormulaType === 'ByBreakDamage')
      const factor = v(hit?.AttackProperty?.BreakDamagePercentage?.PostfixExpr?.FixedValues?.[0])
      if (typeof factor === 'number') out.set(o.Name.slice('StanceCountDown_'.length), factor)
      return
    }
    for (const x of Object.values(o)) walk(x)
  }
  walk(readConfig('Config/ConfigGlobalTaskListTemplate/GlobalTaskListTemplate.json'))
  return out
})()
function ownBreak(e) {
  if (e.stanceCount <= 1) return undefined
  const multiplier = stanceCountDown.get(e.stanceType)
  const base = breakBase.get(e.level)
  if (multiplier === undefined) throw new Error(`${e.name}: no GlobalTaskListTemplate StanceCountDown_${e.stanceType} (MonsterTemplateConfig StanceType) for its own layer Break DMG`)
  if (base === undefined) throw new Error(`${e.name}: AvatarBreakDamage has no level ${e.level}`)
  return {
    element: ELEMENT_KEY[e.stanceType],
    multiplier,
    base_damage: base,
    source: `MonsterTemplateConfig ${e.template.MonsterTemplateID} StanceType ${e.stanceType}; GlobalTaskListTemplate StanceCountDown_${e.stanceType} (element factor ${multiplier}, via TriggerStanceCountDown_Monster of Monster_Common_PassiveSkill_StanceBreak_Action); AvatarBreakDamage level ${e.level}`,
  }
}
const tables = {
  mocMaze: new Map(d.load('ChallengeMazeConfig').map((r) => [r.ID, r])),
  mocTierce: new Map(d.load('ChallengeMazeTierce').map((r) => [r.PHFMCACHFIJ, r])),
  pfMaze: new Map(d.load('ChallengeStoryMazeConfig').map((r) => [r.ID, r])),
  pfMazeExtra: new Map(d.load('ChallengeStoryMazeExtra').map((r) => [r.ID, r])),
  pfTierce: new Map(d.load('ChallengeStoryMazeTierce').map((r) => [r.PHFMCACHFIJ, r])),
  pfGroupExtra: new Map(d.load('ChallengeStoryGroupExtra').map((r) => [r.GroupID, r])),
  pfGroup: new Map(d.load('ChallengeStoryGroupConfig').map((r) => [r.GroupID, r])),
  pfTargets: new Map(d.load('ChallengeStoryTargetConfig').map((r) => [r.ID, r])),
  asMaze: new Map(d.load('ChallengeBossMazeConfig').map((r) => [r.ID, r])),
  asTierce: new Map(d.load('ChallengeBossMazeTierce').map((r) => [r.PHFMCACHFIJ, r])),
  asGroupExtra: new Map(d.load('ChallengeBossGroupExtra').map((r) => [r.GroupID, r])),
  asGroup: new Map(d.load('ChallengeBossGroupConfig').map((r) => [r.GroupID, r])),
  asTargets: new Map(d.load('ChallengeBossTargetConfig').map((r) => [r.ID, r])),
  mocTargets: new Map(d.load('ChallengeTargetConfig').map((r) => [r.ID, r])),
  infGroup: new Map(d.load('StageInfiniteGroup').map((r) => [r.WaveGroupID, r])),
  infWave: new Map(d.load('StageInfiniteWaveConfig').map((r) => [r.InfiniteWaveID, r])),
  infMonsters: new Map(d.load('StageInfiniteMonsterGroup').map((r) => [r.InfiniteMonsterGroupID, r])),
  battleEvents: new Map(d.load('BattleEventConfig').map((r) => [r.BattleEventID, r])),
  challengeConst: new Map(d.load('ConstValueChallengeCommon').map((r) => [r.ConstValueName, Object.values(r.Value ?? {})[0]])),
}
/** A ConstValueChallengeCommon value (throws when the table has no such row: a renamed constant at a new reset). */
const challengeConst = (name) => {
  const x = tables.challengeConst.get(name)
  if (typeof x !== 'number') throw new Error(`ConstValueChallengeCommon has no ${name}`)
  return x
}
const targetText = (map, ids) =>
  ids.map((id) => {
    const t = map.get(id)
    return t ? { id, type: t.ChallengeTargetType, name: d.t(t.ChallengeTargetName), value: t.ChallengeTargetParam1 ?? null } : { id, missing: true }
  })

/** Skill tag -> NouSR target kind. Kinds beyond the enemy-profile schema carry a schema-valid `nousr_fallback`. */
function targetKind(tag, override) {
  if (override) return override
  return (
    {
      'Single Target': 'single',
      Blast: 'blast',
      'AoE ATK': 'aoe',
      Bounce: 'bounce',
      Sweep: 'sweep',
      Distribute: 'distribute',
    }[tag] ?? 'none'
  )
}

const PASSIVE = /^(Passive|SkillP|SkillEX)/

/** Resolves P(key, i) values (rotations.mjs: { param: [key, i] }) to the monster's own skill parameters, anywhere in `x`. */
function withParams(x, skills, what) {
  if (Array.isArray(x)) return x.map((y, i) => withParams(y, skills, `${what}[${i}]`))
  if (!x || typeof x !== 'object') return x
  if (Array.isArray(x.param) && (Object.keys(x).length === 1 || (Object.keys(x).length === 2 && typeof x.times === 'number'))) {
    // A skill parameter, times a fixed factor the ability file applies (`times`, e.g. 4 loops of Skill14[0] / 16).
    const [key, i] = x.param
    const val = skills.find((k) => !k.missing && k.key === key)?.params?.[i]
    if (typeof val !== 'number') throw new Error(`${what}: ${key}[${i}] not found`)
    return round(val * (x.times ?? 1), 6)
  }
  // A sum of values (`{ sum: [P(a, i), P(b, j)] }`: an attack whose hits read two parameters, the Envoy's Heaven's Fall).
  if (Array.isArray(x.sum) && Object.keys(x).length === 1) return round(x.sum.reduce((t, y, i) => t + withParams(y, skills, `${what}.sum[${i}]`), 0), 6)
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, withParams(v, skills, `${what}.${k}`)]))
}
function attacksOf(skills, rot) {
  const out = []
  for (const s of skills) {
    if (s.missing || PASSIVE.test(s.key ?? '') || s.tag === 'Talent') continue
    const id = s.key.toLowerCase()
    const kind = targetKind(s.tag, rot?.targets?.[id])
    const mult = s.params[0] ?? 0
    const a = {
      id,
      name: s.name || undefined,
      target: kind,
      multiplier: kind === 'none' ? 0 : round(mult, 4),
      energy: s.energy ?? 0,
      tag: s.tag,
      damage_type: s.damage_type,
      skill_id: s.skill_id,
      params: s.params,
      text: s.desc,
    }
    if (kind === 'blast') a.adjacent_multiplier = round(s.params[1] ?? mult, 4)
    // MonsterSkillConfig DelayRatio (audit B8): its next turn after this many full gauges when used as its turn's action.
    if (typeof s.delay_ratio === 'number' && s.delay_ratio !== 1) a.delay_ratio = s.delay_ratio
    if (kind === 'bounce') a.hits = rot?.attack_overrides?.[id]?.hits ?? 1
    if (kind === 'sweep') {
      a.targets = 3
      a.nousr_fallback = { target: 'blast', multiplier: a.multiplier, adjacent_multiplier: a.multiplier, note: 'sweep hits 3 consecutive allies at the same multiplier' }
    }
    if (kind.startsWith('multi:')) {
      a.target = 'multi'
      a.targets = Number(kind.split(':')[1])
      a.nousr_fallback = { target: 'bounce', multiplier: a.multiplier, hits: a.targets, note: 'hits the locked-on targets once each' }
    }
    // "Distribute" keeps its total multiplier: the engine splits it over the units it hits (EnemyAttack.splitEvenly, src/stage/stage.ts).
    if (kind === 'none') {
      a.kind = s.tag ? slug(s.tag) : 'other'
      if (s.damage_type && s.params.length) a.note = 'non-attack tag but has a damage type; any damage it deals is not modelled'
    }
    const o = rot?.attack_overrides?.[id]
    if (o) Object.assign(a, withParams(o, skills, `attack_overrides.${id}`))
    out.push(a)
  }
  return out
}

/** The turn pattern: hand-read (rotations.mjs) or walked from the AI file. */
function rotationOf(e) {
  const hand = ROTATIONS[e.monster.MonsterID]
  if (hand?.extend) {
    // Hand notes / mechanics on top of the automatic walk.
    const auto = autoRotation(e)
    return { ...auto, ...hand, notes: `${hand.notes} || ${auto.notes}`, extend: undefined }
  }
  if (hand?.walk_check) checkWalk(e, hand)
  if (hand) return { ...hand, walk_check: undefined, source: `${e.aiPath} (read by hand: tools/gamedata/stages/rotations.mjs)` }
  return autoRotation(e)
}

/**
 * A hand rotation marked `walk_check` writes out the AI walk with branch steps (ai-rotation.mjs): its turns (opening then pattern, the
 * pattern twice) must be the walk's, per phase when it lists phases. Throws on a difference.
 */
function checkWalk(e, hand) {
  const ai = e.aiPath ? readConfig(e.aiPath) : undefined
  if (!ai) throw new Error(`${e.name}: walk_check without an AI file`)
  const multi = aiPhases(ai).length > 1
  const entries = hand.phases?.length ? hand.phases : [{ phase: undefined, opening: hand.opening, pattern: hand.pattern }]
  const seq = (o, p) => [...(o ?? []), ...(p ?? []), ...(p ?? [])].map((k) => k.toLowerCase()).join(' ')
  for (const p of entries) {
    const w = walkFlagAi(ai, { key: 'AIFlag', branchSteps: true, ...(multi && p.phase !== undefined ? { phase: p.phase } : {}) })
    const keys = (ts) => ts.flatMap((t) => t.skills)
    const walked = w?.cycleFrom !== undefined ? seq(keys(w.turns.slice(0, w.cycleFrom)), keys(w.turns.slice(w.cycleFrom))) : undefined
    if (walked !== seq(p.opening, p.pattern)) throw new Error(`${e.name}: hand rotation${p.phase !== undefined ? ` phase ${p.phase}` : ''} [${seq(p.opening, p.pattern)}] is not its AI walk [${walked}] (rotations.mjs walk_check)`)
  }
}

function autoRotation(e) {
  if (e.aiSequence.length) {
    const keys = e.aiSequence.map((id) => d.skills.get(id)?.SkillTriggerKey?.toLowerCase()).filter(Boolean)
    return { confidence: 'decoded', pattern: keys, notes: `AISkillSequence ${JSON.stringify(e.aiSequence)} (Monster_Common_SequenceThree_AI uses these in order, repeating).`, source: 'MonsterConfig/MonsterTemplateConfig AISkillSequence' }
  }
  const ai = e.aiPath ? readConfig(e.aiPath) : undefined
  if (!ai) return { confidence: 'none', pattern: [], notes: `AI file not fetched: ${e.aiPath}` }
  const startCustom = e.customValues.AIFlag
  const phases = aiPhases(ai)
  const walkPhase = (phase) =>
    walkFlagAi(ai, { branchSteps: true, ...(startCustom !== undefined && phase === undefined ? { start: startCustom, key: 'AIFlag' } : {}), ...(phase !== undefined ? { phase } : {}) })
  const w = walkPhase(phases.length > 1 ? phases[0] : undefined)
  if (!w || !w.turns.length) {
    // No flag machine: use the first skill each turn (single-skill minions).
    const first = enemySkills(d, e.monster).find((s) => !s.missing && !PASSIVE.test(s.key) && s.tag !== 'Talent')
    return { confidence: 'auto', pattern: first ? [first.key.toLowerCase()] : [], notes: `${e.aiPath}: no flag state machine; modelled as its first active skill every turn.`, source: e.aiPath }
  }
  const split = (w) => ({
    opening: (w.cycleFrom ? w.turns.slice(0, w.cycleFrom) : []).flatMap((t) => t.skills.map((k) => k.toLowerCase())),
    pattern: (w.cycleFrom !== undefined ? w.turns.slice(w.cycleFrom) : w.turns).flatMap((t) => t.skills.map((k) => k.toLowerCase())),
  })
  const fmt = (w, t) => `${w.key}=${t.flag}: ${t.skills.join('+')}${t.alternatives.length ? ` (else ${t.alternatives.map((a) => `${a.skills.join('+')} if ${a.cond.join(' & ')}`).join('; ')})` : ''}`
  const describe = (w) =>
    `walked from ${w.key}=${w.start}${startCustom !== undefined ? ' (MonsterConfig CustomValues)' : ' (assumed start)'}${w.stuckAt !== undefined ? `; stops at ${w.key}=${w.stuckAt} (${w.note ?? 'no decision for the next value'})` : ''}. Steps: ${w.turns.map((t) => fmt(w, t)).join(' | ')}`
  const phaseWalks = phases.length > 1 ? phases.map((p) => [p, walkPhase(p)]).filter(([, pw]) => pw?.turns.length) : []
  return {
    confidence: 'auto',
    ...split(w),
    phases: phaseWalks.length ? phaseWalks.map(([p, pw]) => ({ phase: p, ...split(pw), note: describe(pw) })) : undefined,
    notes: `${e.aiPath}, walked automatically (tools/gamedata/stages/ai-rotation.mjs)${phaseWalks.length ? `; phase ${phases[0]} shown as the pattern, every phase in phases[]` : ''}: ${describe(w)}. Branches on "holds OneMore" (the first action of a turn) and on "fewer than N units" are branch steps the engine evaluates ("first?a:b", "field<N?a:b"); other branch conditions are not evaluated (the branch without an extra action / special mark is taken); decisions guarded only by modifiers (lock-ons, extra actions) are not followed.`,
    source: e.aiPath,
  }
}

/**
 * What a monster can bring onto the field: its MonsterConfig SummonIDList, then the children of a hand-read `death-split`
 * (interactions.mjs: a SummonMonster whose MonsterID comes from a MonsterConfig CustomValues name, Joy Ascendant's SummonID1 / SummonID2).
 */
function summonIdsOf(e) {
  const ids = [...e.summons]
  for (const x of INTERACTIONS[e.template.MonsterTemplateID] ?? []) {
    if (x.kind !== 'death-split') continue
    for (const c of x.children ?? []) {
      const name = c.key?.customValueSummon
      const id = e.customValues[name]
      if (typeof id !== 'number') throw new Error(`${e.name}: death-split child ${JSON.stringify(c.key)}: MonsterConfig CustomValues has no ${name}`)
      if (!ids.includes(id)) ids.push(id)
    }
  }
  return ids
}

function profile(monsterId, scale, ctx) {
  const e = enemyStats(d, monsterId, scale)
  e.summons = summonIdsOf(e)
  const skills = enemySkills(d, e.monster)
  const rot = rotationOf(e)
  const attacks = attacksOf(skills, rot)
  // An Imprisonment's effect hit rate 'level' (rotations.mjs `ally_imprison`): the monster's HardLevelGroup StatusProbability.
  for (const a of attacks) {
    for (const f of ['ally_imprison', 'ally_reverberation', 'ally_freeze']) {
      if (a[f]?.effect_hit_rate !== 'level') continue
      if (typeof e.effectHitLevel !== 'number') throw new Error(`${monsterId} ${a.id}: ${f} needs the level's StatusProbability`)
      a[f] = { ...a[f], effect_hit_rate: e.effectHitLevel }
    }
  }
  // Skills that give the player's team Punchline (punchline.mjs, decoded for any monster).
  const punchline = decodePunchline(e.template.JsonConfig, skills)
  for (const a of attacks) {
    const g = punchline[a.id]
    if (g !== undefined) Object.assign(a, { punchline: g.punchline, punchline_source: g.source })
  }
  // Skills that delay the allies they hit (ally-delay.mjs, decoded for any monster; a hand `ally_delay` in rotations.mjs is kept).
  const allyDelay = decodeAllyDelay(e.template.JsonConfig, skills)
  for (const a of attacks) {
    const g = allyDelay[a.id]
    if (g !== undefined && a.ally_delay === undefined && a.target !== 'none') Object.assign(a, { ally_delay: g.ally_delay, ally_delay_source: g.source })
  }
  // Skills that debuff the allies they hit (ally-debuff.mjs: DEF down, DMG taken up; decoded for any monster).
  const allyDebuff = decodeAllyDebuff(e.template.JsonConfig, skills)
  for (const a of attacks) {
    const g = allyDebuff[a.id]
    // The monster's effect hit rate (HardLevelGroup StatusProbability), as for death blasts' DEF reduction and Imprisonment.
    if (g !== undefined && a.ally_debuff === undefined && a.target !== 'none') {
      Object.assign(a, { ally_debuff: { ...g.ally_debuff, effect_hit_rate: e.effectHitLevel ?? 0 }, ally_debuff_source: `${g.source}; effect hit rate = HardLevelGroup StatusProbability` })
    }
  }
  const ids =new Set(attacks.map((a) => a.id))
  // An id "a+b+c" is one turn of several actions (a OneMore chain, EnemyAttack.chain): kept when every part is an attack.
  const known = (k) => stepSkills(k).every((x) => ids.has(x))
  const pattern = (rot.pattern ?? []).filter(known)
  const missing = (rot.pattern ?? []).filter((k) => !known(k))
  const id = `${slug(e.name)}-${monsterId}`
  const mechanics = new Set(rot.mechanics ?? [])
  for (const s of e.summons) mechanics.add(`summon:${slug(enemyStats(d, s, scale).name)}-${s}`)
  const maxPhaseFromSkills = Math.max(1, ...skills.flatMap((s) => s.phases ?? []))
  const phased = decodePhases({ jsonConfig: e.template.JsonConfig, skills, rot, maxPhaseFromSkills })
  const summonKeys = e.summons.map((s) => `${slug(enemyStats(d, s, scale).name)}-${s}`)
  // Extra actions: decoded from the ability files (extra-actions.mjs) for any monster, plus the hand-read ones (rotations.mjs).
  const decodedTurns = decodeExtraTurns(e.template.JsonConfig, { aiPath: e.aiPath, phaseEntries: phased?.phases ?? [] })
  const extraTurns = { ...(decodedTurns?.extraTurns ?? {}), ...(rot.extra_turns ?? {}) }
  for (const k of Object.keys(extraTurns)) if (!ids.has(k)) delete extraTurns[k]
  // A OneMorePerTurn holder's extra action every turn (extra-actions.mjs), unless its hand rotation already writes its turns: a
  // `per_turn` action (the Guide) or OneMore chains "a+b" (the Giver) are that extra action. Chains marked `chains: 'ai-one-more'`
  // (the Silver Knight, local fork 2026-12-18) are the AI's own OneMore links: the per-turn extra action is kept on top of them.
  const chainsArePerTurn = rot.chains !== 'ai-one-more'
  const handTurns = rot.per_turn !== undefined || (chainsArePerTurn && [rot.pattern, rot.opening, ...(rot.phases ?? []).flatMap((p) => [p.pattern, p.opening])].some((l) => (l ?? []).some((k) => k.includes('+'))))
  const keepIds = (l) => (l ?? []).filter((k) => ids.has(k))
  const pt = decodedTurns?.perTurn
  // A hand `one_more_per_turn` (rotations.mjs) where the holder's passive is outside the fetched files (a MonsterConfig AbilityNameList
  // ability: the Present Inebriated in Revelry, local fork 2026-12-14); the decoded one wins when there is one.
  const oneMorePerTurn = pt && !handTurns
    ? { ...pt, ...(pt.ends_turn && { ends_turn: keepIds(pt.ends_turn) }), ...(pt.stops && { stops: keepIds(pt.stops) }), ...(pt.restarts && { restarts: keepIds(pt.restarts) }) }
    : !pt && rot.one_more_per_turn !== undefined ? rot.one_more_per_turn : undefined
  // A lock-on: { count, attack, last, spd_pct } -> the attacks it brings, in order.
  const lockOn = rot.lock_on ? Object.fromEntries(Object.entries(withParams(rot.lock_on, skills, 'lock_on')).map(([k, l]) => [k, {
    attacks: Array.from({ length: l.count }, (_, i) => (i === l.count - 1 && l.last ? l.last : l.attack)),
    spd_pct: l.spd_pct ?? 0,
  }])) : undefined
  const shieldToughness = rot.shield_toughness ? withParams(rot.shield_toughness, skills, 'shield_toughness') : undefined
  const sharedState = rot.shared_state ? withParams(rot.shared_state, skills, 'shared_state') : undefined
  // HardLevel-gated boss traits (traits.mjs): its own markers and, for a summon, its summoner's (they mark the summons).
  const summoner = ctx.summonerMonster !== undefined ? enemyStats(d, ctx.summonerMonster, scale) : undefined
  const traits = new Set([...activeMarkers(e), ...(summoner ? activeMarkers(summoner) : [])])
  const ai = e.aiPath ? readConfig(e.aiPath) : undefined
  const aiWalk = (start) => {
    const w = ai ? walkFlagAi(ai, { start, key: 'AIFlag', branchSteps: true }) : undefined
    if (!w || !w.turns.length) return undefined
    const keys = (ts) => ts.flatMap((t) => t.skills.map((k) => k.toLowerCase()))
    return w.cycleFrom !== undefined ? { opening: keys(w.turns.slice(0, w.cycleFrom)), pattern: keys(w.turns.slice(w.cycleFrom)) } : { opening: [], pattern: keys(w.turns) }
  }
  const inter = resolveInteractions({
    templateId: e.template.MonsterTemplateID, skills, summons: summonKeys, summonIds: e.summons, customValues: e.customValues, tags: e.tags,
    weaknessesOf: (id) => (id === undefined ? undefined : enemyStats(d, id, scale).weaknesses), ratios: e.ratios,
    traits, summonerSkills: summoner ? enemySkills(d, summoner.monster) : undefined,
    configCustomValues: readConfig(e.template.JsonConfig)?.CustomValues, aiWalk, configDynamic: readConfig(e.template.JsonConfig)?.DynamicValues?.Floats,
    damageTypes: [...new Set(skills.filter((s) => !s.missing && s.damage_type).map((s) => s.damage_type))],
    skillOfAbility: (name) => readConfig(e.template.JsonConfig)?.SkillAbilityList?.find((x) => /^Skill\d+$/.test(x.Skill) && (x.AbilityList ?? []).includes(name))?.Skill.toLowerCase(),
    summonSkills: (n) => (e.summons[n] === undefined ? undefined : enemySkills(d, d.monsters.get(e.summons[n]))),
    effectHitLevel: e.effectHitLevel,
  })
  for (const c of inter?.covers ?? []) mechanics.delete(c)
  // Interactions its active HardLevel trait markers add (traits.mjs TRAITS[marker].interactions), resolved for this monster.
  const fromTraits = resolveInteractions({
    templateId: e.template.MonsterTemplateID, table: traitInteractions(e), skills, summons: summonKeys, summonIds: e.summons, customValues: e.customValues,
    ratios: e.ratios, traits, configCustomValues: readConfig(e.template.JsonConfig)?.CustomValues, configDynamic: readConfig(e.template.JsonConfig)?.DynamicValues?.Floats,
  })
  // Summons made by its own damaging skills, decoded generically (summons.mjs).
  const skillSummons = decodeSkillSummons({
    e, skills, attacks,
    keyOf: (id) => (e.summons.includes(id) ? `${slug(enemyStats(d, id, scale).name)}-${id}` : undefined),
    initialDelayOf: (id) => v(d.templates.get(d.monsters.get(id).MonsterTemplateID).InitialDelayRatio) ?? 0,
  })
  // A hand-read `paired-summons` (interactions.mjs: the Giver's Conquers) takes precedence over the generic reading of the same skill.
  const pairedSkills = new Set((inter?.interactions ?? []).filter((x) => x.kind === 'paired-summons' || x.kind === 'skill-summons').map((x) => x.skill))
  for (let i = skillSummons.length - 1; i >= 0; i--) if (pairedSkills.has(skillSummons[i].skill)) skillSummons.splice(i, 1)
  for (const x of skillSummons) for (const c of x.covers) mechanics.delete(c)
  // Summon timers (a battle event that summons on its turns), decoded generically (summon-events.mjs); a hand-read one (interactions.mjs:
  // Yabuli's Lysisgenesis, with its phase-change advance) takes precedence.
  const handTimer = (inter?.interactions ?? []).some((x) => x.kind === 'summon-timer')
  const summonEvents = decodeSummonEvents({
    e, skills, maxPhase: Math.max(maxPhaseFromSkills, phased?.phases.length ?? 1), ratios: e.ratios,
    keyOf: (id) => (e.summons.includes(id) ? `${slug(enemyStats(d, id, scale).name)}-${id}` : undefined),
    initialDelayOf: (id) => v(d.templates.get(d.monsters.get(id).MonsterTemplateID).InitialDelayRatio) ?? 0,
  })
  const timers = handTimer ? [] : summonEvents
  // Cross-check of a hand-read timer against the generic decoding: the same number of summons per turn in every decoded phase.
  if (handTimer) {
    const hand = inter.interactions.find((x) => x.kind === 'summon-timer')
    for (const p of summonEvents[0]?.phases ?? []) {
      if (p.summons.length !== hand.count) throw new Error(`${e.name}: hand summon-timer count ${hand.count}, summon-events.mjs decodes ${p.summons.length} in phase ${p.phase}`)
    }
    if (summonEvents[0]) hand.source += `; summon-events.mjs decodes the same count per phase (delays ${summonEvents[0].phases.map((p) => `phase ${p.phase}: ${p.summons.map((x) => x.delay).join('/')}`).join(', ')}; the hand entry uses the summons' own InitialDelayRatio)`
  }
  for (const x of timers) {
    if (x.modelled === false) continue
    for (const c of x.covers) mechanics.delete(c)
    for (const m of [...mechanics]) if (m.startsWith('summon-timer:')) mechanics.delete(m)
  }
  // On-death passives (death-rattle.mjs, decoded for any monster); a hand-read death blast (interactions.mjs: the Speartip's marked
  // variant) takes precedence.
  // A hand-read death split (interactions.mjs: Joy Ascendant's Illwish Fission, whose Deathrattle_LV1 / LV2 branch on the Deathrattle
  // modifier's layer, which death-rattle.mjs cannot evaluate) is its death passive. A hand-read Devour (the God-Devourer Offspring) is too:
  // its Eater modifier's OnDeathrattle insert (Skill03_Phase03, the killer's reward) is the devour interaction's end at its defeat.
  const handBlast = (inter?.interactions ?? []).some((x) => x.kind === 'death-blast' || x.kind === 'death-split' || x.kind === 'devour')
  const deathRattle = handBlast ? [] : decodeDeathRattle({ e, skills })
  // Standing DMG-taken reductions gated by attack type (damage-reduce.mjs, decoded for any monster): they cover the hand mechanic tag.
  const reductions = decodeDamageReduce({ e, skills })
  if (reductions.some((x) => x.kind === 'dmg-taken-reduction')) for (const m of [...mechanics]) if (m.startsWith('dmg-reduction:')) mechanics.delete(m)
  // "War Armor" (Polis Protector: layers lost per attack, Energy for the destroyer, self-damage, delay), decoded for any monster (war-armor.mjs).
  const warArmor = decodeWarArmor({ e, skills })
  // "After a certain number of friendly units are defeated, ... increases the DMG taken" (Laughter's End), decoded for any monster (kill-count.mjs).
  const killCount = decodeKillCount({ e, skills })
  const charm = decodeFirstHitCharm({ e, skills })
  // "When receiving a killing blow, increases the attacker's SPD and DMG dealt" (Living Eternal Flame), decoded for any monster (killer-buff.mjs).
  const killerBuff = decodeKillerBuff({ e, skills })
  // A dispellable DMG up / DMG taken down state (Book-Smart; dispel-reduce.mjs) and the common Safeguard super armor (super-armor.mjs).
  const dispelReduce = decodeDispelReduce({ e, skills })
  const superArmor = (inter?.interactions ?? []).some((x) => x.kind === 'super-armor') ? [] : decodeSuperArmor({ e, skills })
  // "When other friendly units are defeated, this unit immediately takes action" (Bitter Fracture; revenge-action.mjs).
  const revenge = decodeRevengeAction({ e, skills })
  const interactions = [...(inter?.interactions ?? []), ...(fromTraits?.interactions ?? []), ...skillSummons.map(({ covers, ...x }) => x), ...timers.map(({ covers, ...x }) => x), ...deathRattle, ...reductions, ...warArmor.filter((x) => !(inter?.covers ?? []).includes(x.covered_by)).map(({ covered_by, ...x }) => x), ...killCount, ...charm, ...killerBuff, ...dispelReduce, ...superArmor, ...revenge]
  const idx = abilityIndex()
  const unresolved = e.template.JsonConfig ? configAbilityNames(readConfig(e.template.JsonConfig)).filter((n) => !idx.abilities.has(n) && !isCameraAbility(n)) : []
  const nonWeak = Object.entries(e.res).filter(([el]) => !e.weaknesses.includes(el)).map(([, r]) => r)
  const res = nonWeak.length ? Math.min(...nonWeak) : 0
  return {
    id,
    monster_id: monsterId,
    name: e.name,
    rank: e.rank,
    level: e.level,
    hp: Math.round(e.hp),
    atk: round(e.atk, 2),
    def: round(e.def, 1),
    spd: round(e.spd, 2),
    toughness: round(e.toughness, 1),
    // MonsterTemplateConfig StanceCount when more than 1: that many layers of `toughness` (src/battle/enemies.ts `toughnessLayers`).
    toughness_layers: e.stanceCount > 1 ? e.stanceCount : undefined,
    // Its own Break DMG for a layer its own Toughness reduction empties (`ownBreak` above).
    own_break: ownBreak(e),
    weaknesses: e.weaknesses,
    res,
    res_by_element: e.res,
    control_res: e.debuffRes.ctrl ?? 0,
    debuff_res: e.debuffRes,
    effect_res: e.effectRes.total,
    // MonsterTemplateConfig InitialDelayRatio (audit B7): its first turn after this many full gauges. The export leaves out zeros
    // (as for SpeedBase / StanceBase / StatusResistanceBase), so absent = 0: it acts at once when it appears.
    initial_delay_ratio: rot.initial_delay !== undefined ? withParams(rot.initial_delay, skills, 'initial_delay') : e.initialDelayRatio ?? 0,
    attacks,
    max_phase: phased ? phased.phases.length : maxPhaseFromSkills,
    phases: phased?.phases,
    interactions: interactions.length ? interactions : undefined,
    traits: traitLines(e),
    opening: rot.opening?.length ? rot.opening : undefined,
    pattern: pattern.length ? pattern : attacks.filter((a) => a.target !== 'none').slice(0, 1).map((a) => a.id),
    // No active skill at all and an AI sequence of passive skills only (Conquer or Be Conquered: "will not take action"): it never
    // takes a turn, rather than the engine's generic loop.
    acts: attacks.length === 0 && missing.length > 0 && pattern.length === 0 ? false : undefined,
    extra_actions: rot.extra_actions,
    extra_turns: Object.keys(extraTurns).length ? extraTurns : undefined,
    lock_on: lockOn,
    shield_toughness: shieldToughness,
    shared_state: sharedState,
    per_turn: rot.per_turn,
    one_more_per_turn: oneMorePerTurn,
    // Locks on to an ally under Strong Reverberation (rotations.mjs, job pf-cc).
    strong_reverberation_lock: rot.strong_reverberation_lock,
    conditional: rot.conditional,
    rotation: {
      confidence: rot.confidence,
      phases: rot.phases,
      notes: rot.notes + (missing.length ? ` Pattern entries without a matching active skill were dropped: ${missing.join(', ')}.` : '') +
        (decodedTurns ? ` Extra actions decoded: ${decodedTurns.source}.` : '') +
        (pt && handTurns ? ` It holds OneMorePerTurn; its extra actions are the hand rotation's per_turn / OneMore chains (no one_more_per_turn).` : ''),
      source: rot.source,
    },
    summons: e.summons.length ? e.summons.map((s) => `${slug(enemyStats(d, s, scale).name)}-${s}`) : undefined,
    mechanics: [...mechanics],
    passives: skills.filter((s) => !s.missing && (PASSIVE.test(s.key) || s.tag === 'Talent')).map((s) => ({ skill_id: s.skill_id, key: s.key, name: s.name || undefined, params: s.params, text: s.desc })),
    notes: [
      `Stats = MonsterTemplateConfig ${e.template.MonsterTemplateID} base x MonsterConfig ${monsterId} ratio x EliteGroup ${e.ratios.eliteGroup.id} x HardLevelGroup ${scale.hardLevelGroup} Lv${scale.level}.`,
      ctx.summon ? `Summoned (by ${ctx.summon}); scaled with the stage's EliteGroup and level like the stage's own enemies (inferred; IN-GAME CHECK its HP).` : '',
      'toughness is in internal units (bar x3). effect_res = template StatusResistanceBase + HardLevelGroup StatusResistance (inferred sum).',
      e.stanceCount > 1 ? `toughness_layers = MonsterTemplateConfig ${e.template.MonsterTemplateID} StanceCount ${e.stanceCount}: that many layers of the toughness above (the bar shows "x${e.stanceCount}"); emptying one before the last deals the attacker's Break DMG (the attacker's TriggerStanceCountDown_Test (Avatar_Common_Ability) or TriggerStanceCountDown_Monster (Monster_Common_Ability) -> GlobalTaskListTemplate StanceCountDown_<element>): an ally's for its attacks, its own (own_break) for its own Toughness reductions (DamageStance with TriggerCountDown, itself the attacker); only the last is a Weakness Break; a phase change restores them (Monster_ChangePhase: ResetStance, SetStanceCount).` : '',
      e.customValues.HardLevel !== undefined ? `MonsterConfig CustomValues/DynamicValues HardLevel ${e.customValues.HardLevel} (difficulty tier the ability files read).` : '',
      e.dynamicValues.HardLevel !== undefined ? `MonsterConfig DynamicValues HardLevel ${e.dynamicValues.HardLevel} (difficulty tier the ability files read).` : '',
    ].filter(Boolean).join(' '),
    source: {
      tables: `${SRC}: MonsterConfig ${monsterId}, MonsterTemplateConfig ${e.template.MonsterTemplateID}, EliteGroup ${e.ratios.eliteGroup.id}, HardLevelGroup ${scale.hardLevelGroup}:${scale.level}, MonsterSkillConfig ${skills.map((s) => s.skill_id).join('/')}`,
      ratios: e.ratios,
      ai: e.aiPath,
      ...(phased && { phases: [e.template.JsonConfig, ...phased.files].join(', ') + (phased.notes.length ? ` (${phased.notes.join('; ')})` : '') }),
      ...(unresolved.length && { unresolved_abilities: `${unresolved.join(', ')}: named by ${e.template.JsonConfig} but defined in no ability file of the datamine listing for their stem (tools/gamedata/stages/needs.mjs); not decoded` }),
    },
  }
}

/** Adds an enemy (and, recursively, what it summons) to the map. */
function addEnemy(map, monsterId, scale, ctx = {}) {
  const p = profile(monsterId, scale, ctx)
  if (map[p.id]) return p.id
  map[p.id] = p
  for (const s of summonIdsOf(enemyStats(d, monsterId, scale))) addEnemy(map, s, scale, { summon: p.id, summonerMonster: monsterId })
  // A summon that attacks only after its summoner's attacks (interactions.mjs owner-attack-insert): no turns of its own, and the
  // summoner's stat multiples on it (generator-only fields, taken off the interaction).
  for (const x of p.interactions ?? []) {
    if (x.kind !== 'owner-attack-insert') continue
    const { summon_hp_ratio: hpRatio, summon_atk_ratio: atkRatio } = x
    delete x.summon_hp_ratio
    delete x.summon_atk_ratio
    const s = map[x.summon_key]
    if (!s) throw new Error(`${p.id}: owner-attack-insert summon ${x.summon_key} is not in the file`)
    s.acts = false
    if (typeof hpRatio === 'number') s.hp = Math.round(s.hp * hpRatio)
    if (typeof atkRatio === 'number') s.atk = round(s.atk * atkRatio, 2)
    s.notes += ` It never takes a turn of its own: it attacks after its summoner's attacks (owner-attack-insert on ${p.id}); hp x ${hpRatio} and atk x ${atkRatio} are its summoner's ShadowControl multiples (decoded).`
  }
  return p.id
}

// ------------------------------------------------------------------------------------------------ Voracity
const VORACITY_MEANING = {
  p1: 'can only die once its suppressed ("dirty") Max HP is at least this fraction (it lives until Max HP is below 1 - p1)',
  p2: 'revive: Max HP (BaseHP and HP bonuses) is multiplied by this, then healed to full - single-phase enemies',
  p3: 'after the revive, each hit of d removes d + min(d x p3, HP_before x p3/(1+p3)); the extra part becomes suppressed Max HP - non-Elation damage',
  p4: 'the same ratio for Elation damage',
  p5: 'revive Max HP multiplier for multi-phase enemies (MaxMonsterPhase > 1)',
}
function voracityOf(stageId, enemyMap) {
  const inv = d.invasion.get(stageId)
  if (!inv) return undefined
  const params = (d.invasionParams.get(inv.InvasionID)?.ParamList ?? []).map(v)
  const level = inv.InvasionID
  const list = inv.MonsterInvasionList.map((m) => ({ monster_id: m.DBLDCKODNEN, pattern: m.LMEBOHHDIAG }))
  for (const m of list) {
    const e = Object.values(enemyMap).find((x) => x.monster_id === m.monster_id)
    if (!e) continue
    e.mechanics = [...new Set([...e.mechanics, `voracity-corrosion-${level}`])]
    if (m.pattern.length) e.voracity_pattern = m.pattern
  }
  const buff = buffText(d, 3034010 + level)
  return {
    level,
    params: Object.fromEntries(params.map((p, i) => [`p${i + 1}`, p])),
    param_meaning: VORACITY_MEANING,
    enemies: list.map((m) => ({ ...m, id: Object.values(enemyMap).find((x) => x.monster_id === m.monster_id)?.id ?? null })),
    pattern_meaning: 'For summoned enemies: which summons get Voracity, in summon order, repeating ([1,0] = every other one). Inferred from the data shape; matches the community note "every other summoned Pheasant".',
    rules: [
      'Decoded from Config/ConfigGlobalModifier/GlobalModifier_Common_Gluttony.json, modifier MCommon_Gluttony_LV' + level + ' (its MDF_Param1..5 are StageMonsterInvasionParam ParamList[0..4], per BattleEventAbility_ChallengePeakBattle.json ChallengePeakBattle_GluttonyAbility_LV' + level + '):',
      '1. Its HP is locked (LockTargetHP) so the first killing blow does not kill it; it revives after the attack/action ends (OnAfterBeingAttackedEnd / OnListenAfterAction / its turn start): rest of that action\'s damage is wasted on the lock.',
      '2. Revive: Max HP x p2 (x p5 for multi-phase enemies), healed to 100%.',
      '3. After the revive, damage removes extra HP (ratio p3, Elation p4) and that extra part suppresses Max HP (DirtyHPRatio).',
      '4. While suppression < p1, a further killing blow re-locks and heals it to full again after the action; once suppression >= p1 the lock is off and it dies normally.',
      '5. Only in its last phase (ByCompareMonsterPhase == MaxMonsterPhase).',
      'Not decoded: the lock threshold (MDF_LockHPRatio) and whether the heal in step 4 is capped at the suppressed Max HP (assumed: yes).',
    ],
    ally_buff: buff,
    source: `${SRC}: StageInvasionConfig (StageID ${stageId}), StageMonsterInvasionParam ${level}, StageInvasionBuff, MazeBuff ${3034010 + level}, GlobalModifier_Common_Gluttony.json`,
  }
}

// ------------------------------------------------------------------------------------------------ builders
function base(def, stage, extra) {
  return {
    format: 'nousr-stage',
    version: 1,
    id: def.id,
    mode: extra.mode,
    name: `${def.periodName} - ${extra.title}${def.tierce ? '' : ` node ${def.node}`}: ${d.t(stage.StageName)}`,
    source: `${SRC}: StageConfig ${def.stage}, ${extra.sourceTables}`,
    generated_by: 'tools/gamedata/stages/build-stages.mjs',
    level: stage.Level,
    period: def.period,
    period_dates: def.dates,
  }
}

function buildMoc(def) {
  const stage = d.stages.get(def.stage)
  const scale = { eliteGroup: stage.EliteGroup, hardLevelGroup: stage.HardLevelGroup, level: stage.Level }
  const enemies = {}
  const waves = stageWaves(stage).map((ids) => ({ enemies: ids.map((id) => addEnemy(enemies, id, scale)) }))
  const maze = def.maze ? tables.mocMaze.get(def.maze) : undefined
  const tierce = def.tierce ? tables.mocTierce.get(def.tierce) : undefined
  const cfg = stageConfigData(stage)
  const ev = tables.battleEvents.get(Number(cfg._CreateBattleEvent))
  const floorTargets = maze ? targetText(tables.mocTargets, maze.ChallengeTargetID) : targetText(tables.mocTargets, tierce.OGEOMCGNNMP)
  const out = {
    ...base(def, stage, { mode: 'moc', title: def.tierce ? 'Starward (node 3)' : 'floor 12', sourceTables: def.tierce ? `ChallengeMazeTierce ${def.tierce}` : `ChallengeMazeConfig ${def.maze}` }),
    cycles: {
      first: 150,
      later: 100,
      limit: def.tierce ? tierce.GNOOAGPBNLD : maze.ChallengeCountDown,
      limit_scope: def.tierce
        ? `Starward: ${tierce.GNOOAGPBNLD} cycles shared by nodes 1, 2 and 3 (ChallengeMazeTierce ${def.tierce} field GNOOAGPBNLD; obfuscated name, read as the cycle pool: matches the recording's 45)`
        : `floor 12 regular: ${maze.ChallengeCountDown} cycles shared by nodes 1 and 2 (ChallengeMazeConfig ${def.maze} ChallengeCountDown). In Starward the same stage counts against the 45-cycle pool (see node 3).`,
      targets: floorTargets,
    },
    weakness_hint: def.tierce ? tierce.LOJCIDLKPKG.map((x) => x.toLowerCase()) : (def.node === 1 ? maze.DamageType1 : maze.DamageType2).map((x) => x.toLowerCase()),
    waves,
    enemies,
    period_buff: { ...buffText(d, def.mazeBuff), battle_event: ev ? { id: ev.BattleEventID, abilities: ev.AbilityList, params: (ev.ParamList ?? []).map(v) } : undefined },
  }
  return out
}

/**
 * Pure Fiction respawns (audit B7): the battle event's `<ability>_Insert` (BattleEventAbility_SummonMonsterInfinite_Insert, inserted by
 * the global template InfiniteWave_SummonMonster on each defeat) runs SummonMonster with a DelayRatio; a `#BattleEvent` dynamic value
 * is the battle event's ParamList[Index]. Returns { value, source } or undefined.
 */
function respawnDelay(ev) {
  for (const name of ev?.AbilityList ?? []) {
    const hit = battleEventAbilities().get(`${name}_Insert`)
    if (!hit) continue
    const find = (n) => (Array.isArray(n) ? n.flatMap(find) : n && typeof n === 'object' ? [...(n.$type === 'RPG.GameCore.SummonMonster' ? [n] : []), ...Object.values(n).flatMap(find)] : [])
    const summon = find(hit.ability.OnStart ?? [])[0]
    const dr = summon?.DelayRatio
    if (!dr) continue
    if (dr.IsDynamic === false) return { value: v(dr.FixedValue), source: `${hit.file}: ${name}_Insert SummonMonster DelayRatio (fixed)` }
    const info = hit.ability.DynamicValues?.Floats?.[String(dr.PostfixExpr?.DynamicHashes?.[0])]?.ReadInfo
    if (info?.Type === 'BattleEvent') {
      const val = v((ev.ParamList ?? [])[info.Index])
      if (typeof val === 'number') return { value: val, source: `${hit.file}: ${name}_Insert SummonMonster DelayRatio = #BattleEvent[${info.Index}] = BattleEventConfig ${ev.BattleEventID} ParamList[${info.Index}]` }
    }
    throw new Error(`${hit.file}: ${name}_Insert SummonMonster DelayRatio not decoded (${JSON.stringify(dr).slice(0, 100)})`)
  }
  return undefined
}

/**
 * Whether the HP a Pure Fiction wave ability adds stays on an enemy when it dies (framework DP1, 2026-12-08). The ability's
 * modifier that does `StackProperty HPAddedRatio` on the enemy keeps it only with the BehaviorFlag `KeepOnDeathrattle`: the game
 * drops every other modifier of a dying unit before its death passive (`OnDeathrattle` -> TurnInsertAbility) runs. The flag exists
 * for exactly that (the monsters' own Deathrattle / damage-tally modifiers carry it; FightFest_Level_Ability.json's
 * StageAbility_3122004_Modifier_Control_KillSummon keeps an HPAddedRatio with it). Without it a death passive reads the unscaled Max
 * HP: recording 2026-12-07 (PF 2028 node 2, wave 2 HP x10): a Juvenile Sting's Entomon Eulogy (50% x ByMaxHP) hit for 50% x its
 * base 39,394 (framework validation/recordings/h1-h2-herta.md).
 */
function waveHpKeptAtDeath(abilityName) {
  const file = 'Config/ConfigAbility/BattleEvent/FantasticStory_Wave_Ability.json'
  const ability = (readConfig(file).AbilityList ?? []).find((a) => a.Name === abilityName)
  if (!ability) throw new Error(`${file} has no ${abilityName}`)
  const stacksHp = (m) => JSON.stringify(m._CallbackList ?? []).includes('"Property":"HPAddedRatio"')
  const mods = Object.entries(ability.Modifiers ?? {}).filter(([, m]) => stacksHp(m))
  if (mods.length === 0) throw new Error(`${file} ${abilityName}: no modifier stacks HPAddedRatio`)
  const kept = mods.every(([, m]) => (m.BehaviorFlagList ?? []).includes('KeepOnDeathrattle'))
  return { kept, note: `${file} ${abilityName}: ${mods.map(([k, m]) => `${k} BehaviorFlagList [${(m.BehaviorFlagList ?? []).join(', ')}]`).join('; ')}: ${kept ? 'KeepOnDeathrattle: the added HP stays when it dies' : 'no KeepOnDeathrattle: the added HP is gone when it dies, so its death passives (ByMaxHP, MaxHP reads) see the unscaled Max HP'} (build-stages.mjs waveHpKeptAtDeath)` }
}

function buildPf(def) {
  const stage = d.stages.get(def.stage)
  const cfg = stageConfigData(stage)
  const infGroup = tables.infGroup.get(Number(cfg._StageInfiniteGroup))
  const enemies = {}
  const pfWaves = infGroup.WaveIDList.map((wid, i) => {
    const w = tables.infWave.get(wid)
    const groups = w.MonsterGroupIDList.map((g) => tables.infMonsters.get(g))
    const eliteGroup = groups[0]?.EliteGroup
    const scale = { eliteGroup, hardLevelGroup: stage.HardLevelGroup, level: stage.Level }
    const queue = groups.flatMap((g) => g.MonsterList.map((id) => addEnemy(enemies, id, scale)))
    return {
      wave: i + 1,
      infinite_wave_id: wid,
      monster_group_ids: w.MonsterGroupIDList,
      elite_group: eliteGroup,
      spawn_queue: queue,
      max_on_field: w.MaxTeammateCount,
      max_monster_count: w.MaxMonsterCount,
      wave_ability: (() => {
        const atDeath = waveHpKeptAtDeath(w.Ability)
        return {
          name: w.Ability,
          params: (w.ParamList ?? []).map(v),
          hp_kept_at_death: atDeath.kept,
          note: `FantasticStory_Wave_Ability.json ${w.Ability}: StackProperty AttackAddedRatio = #ADF_1 (params[0]) and HPAddedRatio = #ADF_2 (params[1]) on every enemy of the wave (DynamicHashes 462955996 / 59671469, named with the game's string hash): ATK x${+(1 + v((w.ParamList ?? [])[0] ?? 0)).toFixed(4)}, HP x${+(1 + v((w.ParamList ?? [])[1] ?? 0)).toFixed(4)}`,
          hp_kept_at_death_source: atDeath.note,
        }
      })(),
    }
  })
  // StageConfig lists the opening field (wave 1) and one enemy per later wave; scaled with the wave's EliteGroup.
  const waves = stageWaves(stage).map((ids, i) => ({
    enemies: ids.map((id) => addEnemy(enemies, id, { eliteGroup: pfWaves[i]?.elite_group, hardLevelGroup: stage.HardLevelGroup, level: stage.Level })),
  }))
  const maze = def.maze ? tables.pfMaze.get(def.maze) : undefined
  const extra = def.maze ? tables.pfMazeExtra.get(def.maze) : undefined
  const tierce = def.tierce ? tables.pfTierce.get(def.tierce) : undefined
  const groupExtra = tables.pfGroupExtra.get(def.group)
  const group = tables.pfGroup.get(def.group)
  const ev = tables.battleEvents.get(Number(cfg._CreateBattleEvent))
  // The bosses of each wave: the units StageConfig lists alone in waves 2 and 3, and the rank >= Elite unit in wave 1.
  for (const [i, w] of waves.entries()) {
    const bossId = i === 0 ? w.enemies.find((id) => /LittleBoss|BigBoss/.test(enemies[id].rank)) : w.enemies[0]
    if (bossId) pfWaves[i].boss_from_stage_config = bossId
  }
  const out = {
    ...base(def, stage, { mode: 'pf', title: def.tierce ? 'Starward (node 3)' : 'stage 4', sourceTables: `StageInfiniteGroup ${infGroup.WaveGroupID}, StageInfiniteWaveConfig, StageInfiniteMonsterGroup, ${def.tierce ? `ChallengeStoryMazeTierce ${def.tierce}` : `ChallengeStoryMazeConfig/Extra ${def.maze}`}` }),
    cycles: {
      first: 150,
      later: 100,
      limit: extra?.TurnLimit ?? null,
      limit_scope: extra ? `per node (ChallengeStoryMazeExtra ${def.maze} TurnLimit)` : 'not found in the tables for the Starward node (ChallengeStoryMazeTierce has no turn-limit field we can identify)',
    },
    weakness_hint: (def.tierce ? tierce.LOJCIDLKPKG : def.node === 1 ? maze.DamageType1 : maze.DamageType2).map((x) => x.toLowerCase()),
    waves,
    enemies,
    period_buff: buffText(d, group.MazeBuffID) ?? { id: group.MazeBuffID, note: 'MazeBuff has no text' },
    pf: {
      rules: [
        'Game text (TextMapEN 4152100066188604, Pure Fiction rules): non-Boss enemies respawn after being defeated; each non-Boss defeated lowers the Boss\'s HP; defeating the Boss clears the wave. Enemies appear for a limited number of Cycles; points come from defeating enemies and from DMG dealt to the Boss. Final points = node 1 + node 2.',
        'Ally Energy from defeating enemies is 50% of normal (same text).',
        'Game text (TextMapEN 14880580620977389769): enemies continuously appear; points from defeating enemies or dealing DMG to the Boss; prioritise entering Surging Grit.',
        'Grit (TextMapEN 4152100066188604 + 918543774425666898): defeating enemies gives a little Grit; the period\'s Grit mechanic gives a lot; full Grit -> Surging Grit for a set amount of action value, then back to Concordant Truce; kills during Surging Grit return part of the Grit (capped).',
      ],
      waves: pfWaves,
      grit: {
        concordant_truce_and_surging: (groupExtra?.SubMazeBuffList ?? []).map((id) => buffText(d, id)),
        cacophony_choices: (groupExtra?.BuffList ?? []).map((id) => buffText(d, id)),
        decoded: 'Grit gauge, Grit per kill / per Punchline gain, Surging Grit (100 AV, DMG taken, Aha SPD, Grit returned) and the score (HPScore 8,000 for the Ensemble / 16,000 per rank >= 3 Boss, in steps of 1/400 HP; KillScore 0) are decoded from FantasticStory_BaseAbility_2210(_Insert/_EnterFever/_BaseAddOn), MazeBuff 3031221-3031224 and FantasticStoryHard_Scoring_Ability_0003 FixedValues: src/modes/pureFiction.ts header.',
      },
      score_targets: targetText(tables.pfTargets, def.tierce ? tierce.OGEOMCGNNMP : maze.ChallengeTargetID),
      score_targets_special: def.tierce ? targetText(tables.pfTargets, [tierce.GNGENMHNLAH]) : undefined,
      clear_score: extra?.ClearScore ?? (tierce ? { value: tierce.IDBJENCBJHM, note: 'ChallengeStoryMazeTierce IDBJENCBJHM (obfuscated): read as the clear score (inferred)' } : null),
      battle_event: ev ? { id: ev.BattleEventID, abilities: ev.AbilityList, params: (ev.ParamList ?? []).map(v), respawn_delay_ratio: respawnDelay(ev), note: 'BattleEventAbility_SummonMonsterInfinite: the respawn controller (GlobalTaskListTemplate_InfiniteWave InfiniteWave_SummonMonster on each defeat -> its _Insert: the next unit of the queue, first turn after respawn_delay_ratio x a full gauge); Local_SPAdd_Modify: the kill Energy of this mode (kill_energy of this file)' } : undefined,
      scoring_group: stage.BattleScoringGroup,
    },
  }
  return out
}

function buildAs(def) {
  const stage = d.stages.get(def.stage)
  const scale = { eliteGroup: stage.EliteGroup, hardLevelGroup: stage.HardLevelGroup, level: stage.Level }
  const enemies = {}
  const waves = stageWaves(stage).map((ids) => ({ enemies: ids.map((id) => addEnemy(enemies, id, scale)) }))
  const maze = def.maze ? tables.asMaze.get(def.maze) : undefined
  const tierce = def.tierce ? tables.asTierce.get(def.tierce) : undefined
  const groupExtra = tables.asGroupExtra.get(def.group)
  const group = tables.asGroup.get(def.group)
  const boss = enemies[waves[0].enemies[0]]
  const ex = boss.passives.find((p) => p.key === 'SkillEX01')
  const cfg = stageConfigData(stage)
  const axiomList = groupExtra?.[`BuffList${def.node}`] ?? []
  const out = {
    ...base(def, stage, { mode: 'as', title: def.tierce ? 'Starward (node 3)' : 'difficulty 4', sourceTables: def.tierce ? `ChallengeBossMazeTierce ${def.tierce}` : `ChallengeBossMazeConfig ${def.maze}` }),
    cycles: {
      first: 150,
      later: 100,
      limit: null,
      limit_scope: `Apocalyptic Shadow uses an action-value timer (ScoringGroup 902 "Remaining Action Value", display Countdown): ConstValueChallengeCommon Strong_Challenge_Battle_MaxDelaySlice ${challengeConst('Strong_Challenge_Battle_MaxDelaySlice')} (the HUD shows 2,000 AV; read as slices of 10 AV), used by StrongChallenge_Scoring_Ability_0002 (src/modes/apocalypticShadow.ts).`,
    },
    weakness_hint: (def.tierce ? tierce.LOJCIDLKPKG : def.node === 1 ? maze.DamageType1 : maze.DamageType2).map((x) => x.toLowerCase()),
    waves,
    enemies,
    period_buff: buffText(d, Number(cfg._BindingMazeBuff) || 3110018),
    as: {
      boss: boss.id,
      rules: [
        'Game text (TextMapEN 7039255158974959772, Apocalyptic Shadow rules): an action-value timer is reduced after every action by either side. If the boss is defeated, score = 100% of the boss HP part plus points for the remaining action value; otherwise only the percentage of boss HP removed counts. Final score = node 1 + node 2.',
        `Points per boss HP and per remaining action value: ConstValueChallengeCommon Strong_Challenge_Battle_MaxHPScore ${challengeConst('Strong_Challenge_Battle_MaxHPScore')} and _MaxDelaySliceScore ${challengeConst('Strong_Challenge_Battle_MaxDelaySliceScore')}, applied by StrongChallenge_Scoring_Ability_0001/0002 (src/modes/apocalypticShadow.ts).`,
      ],
      steadfast_safeguard: {
        text: ex?.text && !/text not found/.test(ex.text) ? ex.text : `${enemySkills(d, d.monsters.get(302401304)).find((s) => s.key === 'SkillEX01')?.desc} (this boss's SkillEX01 has no text; text from the Silver Knight's SkillEX01, MonsterSkillConfig 302401322, which has the same params)`,
        params: ex?.params,
        period_rule: buffText(d, 3110018)?.text,
        reading: 'Boss trait SkillEX01 (same text and params [0.5, 1, 1.5] on all three bosses): DMG taken greatly reduced while Steadfast Safeguard holds; when Weakness Broken its action is delayed further, it takes more DMG, all allies recover Skill Points and their Ultimates are activated (this period: control debuffs on allies dispelled too). The params are [Common_Defence, WeaknessDMGUpRatio, BreakDelay] (the configs pass MDF_IF_BOSS_Common_Defence / _WeaknessDMGUpRatio / _BreakDelay = SkillEX01[0] / [1] / [2] to the SuperArmorController, e.g. Monster_W4_Pollux_00_Ability_IF SkillP01): 50% less DMG unbroken, DMG taken +100% while Broken (both in the in-game trait text, recording 2026.12.05 06.23.45.29), extra delay 150% on the break.',
      },
      phases: 'Bosses have 2 phases. The `phases` of each boss (decoded by tools/gamedata/stages/phases.mjs from its character config and ability files) give the Max HP ratio, turn pattern and entry of every phase (HP 0 -> limbo -> Monster_ChangePhase: full HP of the new phase and a full toughness bar).',
      finality_axiom_choices: axiomList.map((id) => buffText(d, id)),
      finality_axiom_note: `ChallengeBossGroupExtra ${def.group} BuffList${def.node}: read as this node's choices (BuffList1/2/3 = node 1/2/3, inferred).`,
      score_targets: targetText(tables.asTargets, def.tierce ? tierce.OGEOMCGNNMP : maze.ChallengeTargetID),
      score_targets_special: def.tierce ? targetText(tables.asTargets, [tierce.GNGENMHNLAH]) : undefined,
      scoring_group: stage.BattleScoringGroup,
      bosses_listed: def.maze ? `ChallengeBossMazeExtra ${def.maze} MonsterID1/2/3 = ${JSON.stringify(Object.values(d.load('ChallengeBossMazeExtra').find((r) => r.ID === def.maze) ?? {}).slice(1))} (the bosses of nodes 1, 2, 3)` : undefined,
      group_maze_buff: { ...buffText(d, group.MazeBuffID), note: 'ChallengeBossGroupConfig MazeBuffID; the stage itself binds MazeBuff 3110018 (StageConfig _BindingMazeBuff), which is period_buff. This one is probably a leftover (not used).' },
    },
  }
  return out
}

// ------------------------------------------------------------------------------------------------ checks
function checks(files) {
  const n3 = files.find((f) => f.id === 'moc-1036-12-node3')
  const byMonster = (f, id) => Object.values(f.enemies).find((e) => e.monster_id === id)
  const rows = [
    // [file, monster, field, expected, source]
    ['moc-1036-12-node1', 5013010, 'hp', 4085146, 'README'],
    ['moc-1036-12-node1', 800304016, 'hp', 3404289, 'README'],
    ['moc-1036-12-node1', 2034010, 'hp', 6241196, 'README'],
    ['moc-1036-12-node2', 402302001, 'hp', 3631240, 'README'],
    ['moc-1036-12-node2', 402301001, 'hp', 4085145, 'README'],
    ['moc-1036-12-node2', 5034010, 'hp', 5106433, 'README'],
    ['moc-1036-12-node3', 4063010, 'hp', 4301624, 'README'],
    ['moc-1036-12-node3', 2013020, 'hp', 3226218, 'README'],
    ['moc-1036-12-node3', 4064010, 'hp', 7258991, 'README'],
    ['moc-1036-12-node3', 4063010, 'spd', 158.4, 'README'],
    ['moc-1036-12-node3', 2013020, 'spd', 158.4, 'README'],
    ['moc-1036-12-node3', 4064010, 'spd', 198, 'README'],
    ['moc-1036-12-node3', 4063010, 'toughness', 480, 'README (160 bar)'],
    ['moc-1036-12-node3', 2013020, 'toughness', 300, 'README (100 bar)'],
    ['moc-1036-12-node3', 4064010, 'toughness', 360, 'README (120 bar)'],
    ['moc-1036-12-node3', 4063010, 'atk', 625.5, 'README (ATK 625.5)'],
    ['moc-1036-12-node3', 4063010, 'def', 1150, 'README (DEF 1150)'],
  ]
  let bad = 0
  console.log('== cross-checks')
  for (const [fid, mid, field, want, src] of rows) {
    const f = files.find((x) => x.id === fid)
    const e = byMonster(f, mid)
    const got = e?.[field]
    const ok = got !== undefined && Math.abs(got - want) <= Math.max(1, Math.abs(want) * 1e-6)
    if (!ok) bad++
    console.log(`  ${ok ? 'ok  ' : 'MISS'} ${fid} ${e?.name ?? mid} ${field} ${got} vs ${want} (${src})`)
  }
  // Recording (ledger row 13): 45 cycles, objectives 15/30 cycles left, Corruption Level 3, wave 1 = Winged Serpent + Spectral Envoy.
  const w1 = n3.waves[0].enemies.map((id) => n3.enemies[id].monster_id).sort()
  const rec = [
    ['Starward cycle pool 45', n3.cycles.limit === 45],
    ['objectives 15 / 30 cycles left', n3.cycles.targets.filter((t) => t.type === 'ROUNDS_LEFT').map((t) => t.value).join('/') === '15/30'],
    ['Voracity Corrosion level 3', n3.voracity?.level === 3],
    ["Aha's Big Help Lv.3 = ally buff of corroded stages", /Big Help/.test(n3.voracity?.ally_buff?.name ?? '')],
    ['wave 1 = Winged Serpent 4063010 + Spectral Envoy 2013020', JSON.stringify(w1) === JSON.stringify([2013020, 4063010])],
  ]
  for (const [what, ok] of rec) {
    if (!ok) bad++
    console.log(`  ${ok ? 'ok  ' : 'MISS'} recording (ledger 13): ${what}`)
  }
  // Recording 2026.12.05 06.42.19.30 (ledger 48): Hemotort Glower was followed by TWO extra actions (Teethgrind, Execution in Place),
  // the game banner announced 3 single-target attacks on the locked ally; recording 06.23.45.29: the Guide used To Stay the Fallen
  // and To Mourn the Departing in one turn.
  const judge = byMonster(n3, 4064010)
  const guide = byMonster(files.find((x) => x.id === 'as-3023-4-node2'), 401403604)
  const seen = [
    // Monster_W4_Serpent_01_Skill03_Phase02: holds OneMore -> OneMore LifeTime 2 + OneMoreCount 2; else OneMore + OneMoreCount 1 (review EA-2).
    ['Judge: Glower gives 2 extra actions as the first action of a turn, 1 otherwise; its LifeTime-2 OneMore covers the next action (decoded)',
      JSON.stringify(judge?.extra_turns?.skill03) === '{"first":2,"other":1,"holds_after":{"first":1,"other":0}}'],
    ['Judge: the lock-on brings 3 single-target attacks', judge?.lock_on?.skill03?.attacks?.length === 3],
    ['Pheasant: Hemotort Resonance shared until broken, a Graze assist = Skill01[1] 120% (Monster_W4_Turkey_00_Ability.json)', (() => { const r = byMonster(n3, 4062010)?.shared_state?.resonance; return r?.entered_by === 'skill02' && r?.ends_on_break === true && r?.assist?.multiplier === 1.2 && r?.assist?.max === 4 })()],
    ['Guide: an extra action (To Stay the Fallen) every turn', guide?.per_turn === 'skill01'],
  ]
  for (const [what, ok] of seen) {
    if (!ok) bad++
    console.log(`  ${ok ? 'ok  ' : 'MISS'} recording (ledger 48): ${what}`)
  }
  // Recording 2026.12.07 01.17.24.50 (K3, AS node 1): each Alloy Pommy Enhanced Basic ATK (300 Toughness) took 12% of the Conductor's
  // phase-2 bar (4:39-6:52): 300 / (1,440 x PhaseStanceRatio 1.75) = 11.9%.
  const conductor = byMonster(files.find((x) => x.id === 'as-3023-4-node1'), 501402404)
  const k3 = [
    ["Conductor: phase 2's toughness bar x1.75 (PhaseStanceRatio = PassiveSkill03[1]), phase 1's as listed",
      conductor?.phases?.[1]?.stance_ratio === 1.75 && conductor.phases[0].stance_ratio === undefined && conductor.toughness === 1440],
  ]
  for (const [what, ok] of k3) {
    if (!ok) bad++
    console.log(`  ${ok ? 'ok  ' : 'MISS'} recording (K3): ${what}`)
  }
  // Recording 2026.12.07 01.11.22.49 (ledger 74): Hoolay's and the Rebel's "Extra Action" (OneMorePerTurn holders), the Rebel's
  // Performance Rehearsal as its extra action with Time to Rock! alone the next turn, the Decaying Shadow attacking on its first turn.
  const n1 = files.find((x) => x.id === 'moc-1036-12-node1')
  const hoolay = byMonster(n1, 2034010)
  const rebel74 = byMonster(n1, 5013010)
  const shadow = byMonster(n1, 800304016)
  const seen74 = [
    ['Hoolay: an extra action every turn (OneMorePerTurn)', hoolay?.one_more_per_turn?.extra === 1 && hoolay.one_more_per_turn.stops === undefined],
    ['Rebel: an extra action every turn, Performance Rehearsal stops it, Time to Rock! adds it back',
      rebel74?.one_more_per_turn?.extra === 1 && JSON.stringify(rebel74.one_more_per_turn.stops) === '["skill03"]' && JSON.stringify(rebel74.one_more_per_turn.restarts) === '["skill04"]'],
    ['Decaying Shadow: its opener (Skill01, a bare OneMore) gives 1 extra action', shadow?.extra_turns?.skill01 === 1],
    ['Hoolay: Summon the Pack acts at once, one wolftrooper a turn (two in phase 2), the first acting 0.15 of a gauge later', (() => {
      const t = hoolay?.interactions?.find((x) => x.kind === 'summon-timer')
      return t?.acts_at_once === undefined && t?.phases?.[0]?.summons?.length === 1 && t.phases[0].summons[0].delay === 0.15 && t.phases[1]?.summons?.length === 2
    })()],
    ['Hoolay: Moon Rage after the 6th enemy attack (Warhead Moon Rage param 6); Lupine Chase at the Irate threshold', (() => {
      const r = hoolay?.interactions?.find((x) => x.kind === 'rage-state')
      return r?.trigger_attacks === 6 && r.counter?.attack === 'skill05'
    })()],
    // Recording 2026.12.10 01.38.28.12 (framework job recheck-fixes, MR3): Hoolay's first actions in a phase-1 Moon Rage were Broken
    // Blades as Fang (skill01), then Severed Iron as Claws (skill02); no Barrenness (skill04).
    ['Hoolay: a phase-1 Moon Rage restarts his own loop (skill01, skill02, ...); phase 2 starts at Barrenness (skill04)', (() => {
      const r = hoolay?.interactions?.find((x) => x.kind === 'rage-state')
      return JSON.stringify(r?.pattern?.[0]) === '["skill01","skill02","skill01","skill03"]' && r.pattern?.[1]?.[0] === 'skill04'
    })()],
  ]
  for (const [what, ok] of seen74) {
    if (!ok) bad++
    console.log(`  ${ok ? 'ok  ' : 'MISS'} recording (ledger 74): ${what}`)
  }
  // Game text (framework/endgame/as-3022-boss-traits.md, MonsterStatusConfig, BattleEventConfig 20058; ledger 56).
  const as = (n, id) => byMonster(files.find((x) => x.id === `as-3023-4-node${n}`), id)
  const kind = (e, k) => e?.interactions?.find((x) => x.kind === k)
  const rebel = byMonster(files.find((x) => x.id === 'moc-1036-12-node1'), 5013010)
  const text = [
    ['every AS boss: "Nightmare of Battlegrounds" +10% DMG taken per stack, first at 400 AV (40 GlobalActionDelay x 10), max 4',
      [as(1, 501402404), as(2, 401403604), as(3, 302401304)].every((e) => { const t = kind(e, 'timed-vulnerability'); return t?.first === 400 && t?.interval === 200 && t?.max_layers === 4 && t?.per_layer === 0.1 })],
    ['Guide: Tenacious Resolve (-20%, +5% per Weakness Type) on it and its summons', (() => { const t = kind(as(2, 401403604), 'weakness-count-dmg'); return t?.base === 0.2 && t?.per_weakness === 0.05 && t?.summons === true })()],
    ['Conductor: the Alloy Pommy acts at 80 Charge ("When the Charge reaches 80 points")', kind(as(1, 501402404), 'ally-helper')?.threshold === 80],
    ['Conductor: "grants the target team Punchline" on Skill02 / 04 / 06', ['skill02', 'skill04', 'skill06'].every((id) => as(1, 501402404)?.attacks.find((a) => a.id === id)?.punchline > 0)],
    ['Rocking Rebel: no Punchline outside "Frenzied Rendition" (its Skill042 / 052 variants)', rebel?.attacks.every((a) => a.punchline === undefined)],
    ['Silver Knight: Stellar Aegis -5% DMG taken / +3% DMG dealt per other unit, max 5', (() => { const t = kind(as(3, 302401304), 'enemy-count-aura'); return t?.dmg_reduction === 0.05 && t?.dmg_dealt === 0.03 && t?.max_layers === 5 })()],
    ['Silver Knight: Chivalric Wrath -10% DMG taken, Golden Harvest +10% DMG and +5% SPD', (() => { const s = kind(as(3, 302401304), 'skill-state')?.states; return s?.[0]?.dmg_reduction === 0.1 && s?.[1]?.dmg_dealt === 0.1 && s?.[1]?.spd_pct === 0.05 })()],
  ]
  for (const [what, ok] of text) {
    if (!ok) bad++
    console.log(`  ${ok ? 'ok  ' : 'MISS'} game text (ledger 56): ${what}`)
  }
  // Death passives (death-rattle.mjs; ledger 67): game text and the I1 recording (framework/validation/recordings/
  // i1-pf2028-n1-cycle1-timeline.md: "Snapped a photo of SW, S rating, earned 10 Punchline"; Candle Flame chains of add kills).
  const pf1 = (id) => byMonster(files.find((x) => x.id === 'pf-2028-4-node1'), id)
  const death = [
    ['Dragonfish "Candle Flame": Fire DMG to all friendly units, a high chance to reduce their DEF', (() => { const t = kind(pf1(2012010), 'death-blast'); return t?.element === 'fire' && t?.def_down?.value > 0 })()],
    ['Servant of Tides "River of Souls’ Intolerable Solitude": Ice DMG to all friendly units', kind(pf1(4052010), 'death-blast')?.element === 'ice'],
    ['Furbo Journalist "Ugly Close-Up": an S rating earns 10 Punchline and rewards Elation', (() => { const t = kind(pf1(501211002), 'death-punchline'); return t?.tiers?.at(-1)?.punchline === 10 && t?.tiers?.at(-1)?.buff?.stat === 'ELATION' })()],
  ]
  // DP1 (2026-12-08): the PF wave HP is not kept at death (recording h1-h2-herta.md: the Sting's blast = 50% of its base Max HP).
  death.push(['PF 2028 wave HP (HPAddedRatio) is gone at death: a Juvenile Sting blast on the Pegasus = 50% x base 39,394 (10,636 seen)',
    PF_STAGES.length > 0 && files.filter((f) => f.mode === 'pf').every((f) => f.pf.waves.every((w) => w.wave_ability.hp_kept_at_death === false)) &&
      byMonster(files.find((x) => x.id === 'pf-2028-4-node2'), 8022010)?.hp === 39394])
  for (const [what, ok] of death) {
    if (!ok) bad++
    console.log(`  ${ok ? 'ok  ' : 'MISS'} game text / recording (ledger 67): ${what}`)
  }
  // MoC 1037 "Echo of Darkness" (framework job reset-moc-1037, 2026-12-14): game text of its stage enemies.
  const m37 = (n, id) => byMonster(files.find((x) => x.id === `moc-1037-12-node${n}`), id)
  if (files.some((x) => x.id === 'moc-1037-12-node3')) {
    const pom = m37(3, 5014020)
    const timer = kind(pom, 'summon-timer')
    const moc37 = [
      ['King Pom-Pom "Scrubber\'s Mutiny": the ally Alloy Pommy charges 1 per Punchline and acts at 20 ("Upon reaching 20 Charge"), at the Enforcer\'s first turn',
        (() => { const h = kind(pom, 'ally-helper'); return h?.threshold === 20 && h?.per_punchline === 1 && h?.with_timer === true && h?.enhanced?.forced === false })()],
      ['King Pom-Pom: the Venue Protocol Enforcer (SPD 120 x HardLevel) summons an enemy Alloy Pommy for each side ("summons an Alloy Pommy for both ally and enemy teams"): 2 a turn, first turn after 0.55 of a gauge',
        timer?.initial_gauge === 0.55 && timer?.acts_at_once === false && timer?.phases?.every((p) => p.summons.length === 2) && timer?.modelled === undefined],
      ['King Pom-Pom "High-Temp Sterilization Mode": Lasting Antibac 2 x 30% (phase 1), 2 x 45% (phase 2)',
        (() => { const l = kind(pom, 'layered-reduction'); return l?.phases?.[0]?.layers === 2 && l.phases[0].per_layer === 0.3 && l.phases[1]?.per_layer === 0.45 })()],
      ['Alloy Pommy "Circuit Malfunction": 5 Punchline at its defeat', kind(m37(3, 5012120), 'death-punchline')?.tiers?.[0]?.punchline === 5],
      ['Harbinger of Death: its opening Malignform Elytra (Skill01Pre) deals Skill01\'s 240%', m37(1, 3024030)?.attacks.find((a) => a.id === 'skill01pre')?.multiplier === 2.4],
    ]
    for (const [what, ok] of moc37) {
      if (!ok) bad++
      console.log(`  ${ok ? 'ok  ' : 'MISS'} game text (job reset-moc-1037): ${what}`)
    }
  }
  // PF 2028 DMG-side passives (job pf-dmg, 2026-12-13): game text / status text.
  const pf2 = (id) => byMonster(files.find((x) => x.id === 'pf-2028-4-node2'), id)
  const pfDmg = [
    ['Reading Material "Book-Smart": DMG dealt +50%, DMG taken -50%, dispelled by Elation DMG or at 20 Punchline', (() => { const t = kind(pf1(5012030), 'dmg-taken-reduction'); return t?.reduction === 0.5 && t?.dmg_dealt === 0.5 && t?.attack_types === 'all' && t?.dispel?.elation_dmg === true && t?.dispel?.punchline === 20 })()],
    ['Heartbreaker "Safeguard": DMG taken down while unbroken, delayed when broken, DMG taken up while broken', (() => { const t = kind(pf2(3012020), 'super-armor'); return t?.dmg_reduction === 0.6 && t?.break_delay === 0.75 && t?.broken_dmg_taken === 0.5 })()],
    ['Corroded Axe "Bitter Fracture": another enemy defeated, it acts at once with Fire of Vengeance (one Axe at a time)', (() => { const t = kind(pf2(4032030), 'revenge-action'); return t?.attack === 'skill02' && pf2(4032030)?.attacks?.some((a) => a.id === 'skill02' && a.name === 'Fire of Vengeance') })()],
    ['Everwinter Shadewalker "Frost Crush": "delays their action" by 50% (Skill01[1])', pf2(1022010)?.attacks?.find((a) => a.id === 'skill01')?.ally_delay === 0.5],
    // Every attack with ally_delay in the stage files is one of these (a guarded / caster / teammate delay read as one would add more).
    ['ally_delay only on Frost Crush (decoded) and Hoolay\'s Barrenness of Earth Gouged (hand, 20%)', (() => {
      const got = files.flatMap((f) => Object.values(f.enemies ?? {}).flatMap((x) => (x.attacks ?? []).filter((a) => a.ally_delay !== undefined).map((a) => `${x.name}/${a.id}=${a.ally_delay}`)))
      return [...new Set(got)].sort().join() === ['Borisin Warhead: Hoolay/skill04=0.2', 'Everwinter Shadewalker/skill01=0.5'].join()
    })()],
    ['Illumination Dragonfish "Nightly Luminosity": "a high chance to reduce their DEF" = 80% base chance, DEF -30%, 2 turns (Skill01[1..3])',
      JSON.stringify(pf1(2012010)?.attacks?.find((a) => a.id === 'skill01')?.ally_debuff) === '{"stat":"def","value":0.3,"turns":2,"chance":0.8,"modifier":"MCommon_DefenceRatioDown","effect_hit_rate":0.28}' &&
      /reduce their DEF/.test(pf1(2012010)?.attacks?.find((a) => a.id === 'skill01')?.text ?? '')],
    ['Assistant Graffiti: Slacker "Go On, Delay More!": "increase the DMG taken by the attacked target" = 100%, +30%, 2 turns (Skill01[1..3])',
      JSON.stringify(pf1(5012040)?.attacks?.find((a) => a.id === 'skill01')?.ally_debuff) === '{"stat":"dmg-taken","value":0.3,"turns":2,"chance":1,"modifier":"MCommon_AllDamageTypeTakenRatio","effect_hit_rate":0.28}' &&
      /DMG taken/.test(pf1(5012040)?.attacks?.find((a) => a.id === 'skill01')?.text ?? '')],
    // Every attack with ally_debuff in the stage files (a new one shows up here).
    ['ally_debuff on every stage: listed', (() => {
      const got = files.flatMap((f) => Object.values(f.enemies ?? {}).flatMap((x) => (x.attacks ?? []).filter((a) => a.ally_debuff !== undefined).map((a) => `${x.name}/${a.id}=${a.ally_debuff.stat} ${a.ally_debuff.value}`)))
      console.log(`  ally_debuff: ${[...new Set(got)].sort().join('; ')}`)
      return got.length > 0
    })()],
  ]
  // The Guide's Fragrance of Death turns (job pf-dmg, 2026-12-13): game text (MonsterSkillConfig 401403604 / 06, the Arms' 401207602)
  // and the AI / ability files the hand-read state_ai comes from.
  const guideAi = JSON.stringify(readConfig('Config/ConfigAI/Monster_W4_Pollux_00_IF_AI.json') ?? {})
  const guideIf = (readConfig('Config/ConfigAbility/Monster/Monster_W4_Pollux_00_Ability_IF.json')?.AbilityList ?? [])
  const skill05 = JSON.stringify(guideIf.find((a) => a.Name === 'Monster_W4_Pollux_00_IF_Skill05_Phase02') ?? {})
  const fod = kind(as(2, 401403604), 'charge-state')?.state_ai
  const fodChecks = [
    ['Guide: Skill04 "restore all Toughness, and immediately take action" for Broken Arms is its per-turn action in Fragrance of Death', fod?.restore_attack === 'skill04' &&
      /Weakness Broken state to dispel their Weakness Break, restore all Toughness, and immediately take action/.test(as(2, 401403604)?.attacks?.find((a) => a.id === 'skill04')?.text ?? '')],
    ['Guide: phase-2 Fragrance of Death loop Skill06 -> Skill03 -> Skill02, the Skill06 turn without the extra action (AI Phase2_Strengthen UseSkill06; IF_Skill05 / _RemoveOneMore remove OneMorePerTurn)',
      JSON.stringify(fod?.rotations?.find((r) => r.phase === 2)) === '{"phase":2,"pattern":["skill06","skill03","skill02"],"alone":["skill06"]}' &&
      guideAi.includes('Phase2_Strengthen') && guideAi.includes('UseSkill06') && /OneMorePerTurn/.test(skill05)],
    ['Guide: Fragrance of Death SPD +Skill05[0] (5%), +5% more at the end of each of its turns', fod?.spd === 0.05 && fod?.spd_per_turn === 0.05],
    ['Guide: Skill06 "Deals fatal damage to targets in the Death Rattle state"', kind(as(2, 401403604), 'negative-hp')?.fatal_attack === 'skill06' &&
      /fatal damage to targets in the "Death Rattle" state/.test(as(2, 401403604)?.attacks?.find((a) => a.id === 'skill06')?.text ?? '')],
    ['Long Arms: Skill02 in Fragrance of Death, "Quantum Atrophy DMG to one target and adjacent targets" = 8% Max HP each (Skill02[2], [3])', fod?.summons_attack === 'skill02' &&
      [401207604, 401207704].every((id) => { const a = as(2, id)?.attacks?.find((x) => x.id === 'skill02'); return a?.max_hp_ratio === 0.08 && a?.adjacent_max_hp_ratio === 0.08 })],
  ]
  for (const [what, ok] of [...pfDmg, ...fodChecks]) {
    if (!ok) bad++
    console.log(`  ${ok ? 'ok  ' : 'MISS'} game text (job pf-dmg): ${what}`)
  }
  // Atrophy DMG is fixed DMG (job as-n2-calib, 2026-12-18): an attack of the Guide / the Long Arms carries `fixed_max_hp` exactly when its
  // Phase02 ability has a DamageByAttackProperty with FinalFormulaType ByBaseDamage and DamageBehavior Value 2 (the file's Atrophy tasks);
  // the Arms' Corrosive Retaliation (_Reflex, the same) is a `fixed` retaliation.
  const atrophyTasks = (o) => {
    let n = 0
    const walk = (x) => {
      if (Array.isArray(x)) { for (const y of x) walk(y); return }
      if (!x || typeof x !== 'object') return
      const ap = String(x.$type ?? '').endsWith('DamageByAttackProperty') ? x.AttackProperty : undefined
      if (ap?.FinalFormulaType === 'ByBaseDamage' && ap?.DamageBehavior?.Value === 2) n++
      for (const v of Object.values(x)) walk(v)
    }
    walk(o)
    return n
  }
  const guideMods = readConfig('Config/ConfigAbility/Monster/Monster_W4_Pollux_00_Ability_IF.json')?.GlobalModifiers ?? {}
  const atrophyOk = [[401403604, 'Monster_W4_Pollux_00_IF_'], [401207604, 'Monster_W4_PolluxPart_00_IF_'], [401207704, 'Monster_W4_PolluxPart_00_IF_']].every(([id, prefix]) =>
    (as(2, id)?.attacks ?? []).every((a) => {
      const n = Number(a.id.replace('skill', ''))
      const ab = guideIf.find((x) => x.Name === `${prefix}Skill${String(n).padStart(2, '0')}_Phase02`)
      return ab !== undefined && (a.fixed_max_hp === true) === (atrophyTasks(ab) > 0)
    }))
  const reflexOk = kind(as(2, 401403604), 'retaliation')?.fixed === true && atrophyTasks(guideMods.MMonster_W4_PolluxPart_00_IF_Reflex) > 0
  for (const [what, ok] of [
    ['Guide / Long Arms: fixed_max_hp exactly on the attacks whose ability deals Atrophy DMG (ByBaseDamage, DamageBehavior 2)', atrophyOk],
    ['Long Arms: Corrosive Retaliation is fixed (Atrophy DMG: _Reflex ByBaseDamage, DamageBehavior 2)', reflexOk],
  ]) {
    if (!ok) bad++
    console.log(`  ${ok ? 'ok  ' : 'MISS'} game data (job as-n2-calib): ${what}`)
  }
  return bad
}

// ------------------------------------------------------------------------------------------------ main
if (!CHECK) mkdirSync(OUT_DIR, { recursive: true })
/**
 * Stage-level data every mode has, applied to every builder's output in one place so no mode can miss it (ledger 50: PF
 * Node 3's Corruption Level 3 was in StageInvasionConfig but only the MoC and AS builders read it).
 * - Voracity Corrosion ("Corruption Level N"): StageInvasionConfig by StageID.
 * - Energy for a kill (kill-energy.mjs): the characters' common passive, changed by an ability of the stage's battle event.
 */
function withStageData(def, out) {
  const ev = tables.battleEvents.get(Number(stageConfigData(d.stages.get(def.stage))._CreateBattleEvent))
  out.kill_energy = killEnergy(ev)
  const vor = voracityOf(def.stage, out.enemies)
  if (vor) out.voracity = vor
  else if (d.invasion.get(def.stage)) throw new Error(`${out.id}: StageInvasionConfig lists stage ${def.stage} but no Voracity was read`)
  return out
}
const files = [
  ...MOC_STAGES.map((def) => withStageData(def, buildMoc(def))),
  ...PF_STAGES.map((def) => withStageData(def, buildPf(def))),
  ...AS_STAGES.map((def) => withStageData(def, buildAs(def))),
]
/**
 * A named passive with game text that nothing else in its enemy's entry refers to (no interaction, attack, phase or note names its
 * skill key as `<key>[`, `_<key>`, `<key>:` or `<key> `): the generator decoded nothing for it, so it becomes a mechanic tag
 * `passive-not-decoded:<name> (<key>)`, which a run reports as not modelled (src/stage/stage.ts) instead of leaving it out silently
 * (local fork 2026-12-13: the Furiae Philosopher's "Living Eternal Flame" was silent before it was built). A passive a kit or a mode
 * rule covers without the stage file naming it is reported too: the warning says only that the stage file does not model it.
 */
function undecodedPassives(e) {
  const { passives, mechanics, ...rest } = e
  const text = JSON.stringify(rest)
  return (passives ?? []).filter((p) => p.name && p.text && ![`${p.key}[`, `_${p.key}`, `${p.key}:`, `${p.key} `].some((x) => text.includes(x)))
    .map((p) => `passive-not-decoded:${p.name} (${p.key})`)
}
const drift = []
for (const f of files) {
  for (const e of Object.values(f.enemies)) e.mechanics = [...new Set([...e.mechanics, ...undecodedPassives(e)])]
  // Every summon:<id> mechanic must name an enemy in the file.
  for (const e of Object.values(f.enemies))
    for (const m of e.mechanics)
      if (m.startsWith('summon:') && !f.enemies[m.slice(7)]) throw new Error(`${f.id}: ${e.id} mechanic ${m} names no enemy in the file`)
  const text = JSON.stringify(f, null, 2) + '\n'
  const at = `${OUT_DIR}/${f.id}.json`
  if (!CHECK) writeFileSync(at, text)
  else if (!existsSync(at)) drift.push(`${f.id} (missing)`)
  else if (readFileSync(at, 'utf8').replace(/\r\n/g, '\n') !== text) drift.push(f.id)
  const conf = {}
  for (const e of Object.values(f.enemies)) conf[e.rotation.confidence] = (conf[e.rotation.confidence] ?? 0) + 1
  console.log(`${f.id}: ${f.waves.length} wave(s), ${Object.keys(f.enemies).length} enemy kinds, rotations ${JSON.stringify(conf)}`)
}
// Stage files on disk that the stage list no longer produces (a renamed or dropped stage).
const made = new Set(files.map((f) => `${f.id}.json`))
const stale = existsSync(OUT_DIR) ? readdirSync(OUT_DIR).filter((n) => n.endsWith('.json') && !made.has(n)) : []
if (stale.length > 0) console.log(`Not generated by this stage list (delete them or add the stage): ${stale.join(', ')}`)
if (CHECK) {
  if (drift.length > 0) console.log(`Out of date: ${drift.join(', ')}: run without --check to regenerate.`)
  const missed = checks(files)
  process.exitCode = missed || drift.length > 0 || stale.length > 0 ? 1 : 0
}
