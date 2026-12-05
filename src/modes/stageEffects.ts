import type { Battle } from '../battle/battle'
import type { EnemySpec } from '../battle/enemies'
import type { Path } from '../battle/party'
import type { EngineEvents } from '../engine/events'
import type { InjectedBuff, InjectedDamageType, InjectedStat } from '../kernel/types'
import type { Element } from '../scenario/types'

/**
 * Stage-buff effect primitives (local fork, 2026-12-05). A player-chosen run buff (Pure Fiction's Cacophony, Apocalyptic Shadow's
 * Finality's Axiom) is DATA: data/stage-buffs/effects.json describes what each bound stage ability does as a list of these
 * primitives, with the option's parameters as "$n" (docs/stage-buffs.md). This module checks that data and runs it in a battle.
 * The mode module (src/modes/pureFiction.ts, apocalypticShadow.ts) hands it the few mode states the primitives can name
 * (`ModeHooks`: Surging Grit, Grit). A new period that reuses known primitives needs no code.
 *
 * Primitives:
 * - `buff`: an injected kernel stat (`stat`, `value`, optional `damage_types`) for `who` ('all' allies, default; 'position1' the
 *   lineup's first character; 'memosprites': the hits tagged MEMO), `while` a condition holds ('always', default; 'surging-grit';
 *   'not-surging-grit'; 'own-elation-skill': the attacker's Elation Skill is in progress), `if` the team has a path
 *   (`team_has_path`). `value` may be `{ by_elation_count: [v1, v2, v3, v4] }`: by the number of Elation-path characters at battle
 *   start (1, 2, 3, 4 or more; none: 0).
 * - `timed-buff`: on a trigger, the acting unit holds `buffs` for `turns` of its own turns (counted at its turn ends), from that moment
 *   (an 'action-start' trigger: the action's own hits count). A new trigger refreshes it.
 * - `punchline`: `amount` Punchline on a trigger.
 * - `grit`: Pure Fiction Grit, `per_enemy_hit` times the action's expected enemies hit, on an 'action-end' trigger, `while` it holds.
 * - `aha-spd`: Aha's flat SPD bonus `while` a condition holds (read by the mode when it sets Aha's SPD: Surging Grit's start).
 * - `enemy-res`: every enemy's RES to `elements` changes by `value` (negative lowers), in the stage specs before the battle.
 * - `unmodelled`: a part not modelled: its `text` is a run warning.
 * Triggers (`on`): `event` 'action-start' (`actionStarted`), 'action-end' (`actionUsed`) or 'elation-skill-start'
 * (`elationSkillStarted`); `kinds` (action kinds); `who` 'any' (default), 'character', 'memosprite' or 'position1'; `attack: true`
 * (only actions that hit an enemy; 'action-end' only).
 */

/** A number, or "$n" / "-$n": the option's parameter #n (ParamList[n - 1]) or its negative. */
export type ParamRef = number | string
export type EffectWho = 'all' | 'position1' | 'memosprites'
export type EffectWhile = 'always' | 'surging-grit' | 'not-surging-grit' | 'own-elation-skill'
export type ActionKind = EngineEvents['actionUsed']['kind']

export interface EffectTrigger {
  event: 'action-start' | 'action-end' | 'elation-skill-start'
  kinds?: ActionKind[]
  who?: 'any' | 'character' | 'memosprite' | 'position1'
  attack?: boolean
}

export interface BuffEffect {
  type: 'buff'
  stat: InjectedStat
  value: ParamRef | { by_elation_count: ParamRef[] }
  damage_types?: InjectedDamageType[]
  who?: EffectWho
  while?: EffectWhile
  if?: { team_has_path: Path }
}

export type StageEffect =
  | BuffEffect
  | { type: 'timed-buff', on: EffectTrigger, turns: ParamRef, buffs: { stat: InjectedStat, value: ParamRef, damage_types?: InjectedDamageType[] }[] }
  | { type: 'punchline', amount: ParamRef, on: EffectTrigger }
  | { type: 'grit', per_enemy_hit: ParamRef, on: EffectTrigger, while?: EffectWhile }
  | { type: 'aha-spd', value: ParamRef, while?: EffectWhile }
  | { type: 'enemy-res', elements: Element[], value: ParamRef }
  | { type: 'unmodelled', text: string }

/** What a mode lets the primitives see and do. */
export interface ModeHooks {
  /** Pure Fiction: whether Surging Grit is on. Without it, 'surging-grit' never holds. */
  surging?(): boolean
  /** Pure Fiction: adds Grit. A `grit` effect without it is an error. */
  addGrit?(n: number): void
}

// ---------------------------------------------------------------- checking the data

const STATS: readonly InjectedStat[] = [
  'DMG_PERCENT', 'CRIT_RATE', 'CRIT_DMG', 'RES_PEN', 'DEF_PEN', 'VULNERABILITY', 'TRUE_DMG', 'FINAL_DMG', 'BREAK_EFFECT', 'EFFECT_HIT_RATE',
  'ATK_PERCENT', 'HP_PERCENT', 'DEF_PERCENT', 'SPD_PERCENT', 'ATK', 'HP', 'DEF', 'SPD', 'ELATION', 'MERRYMAKING', 'BREAK_EFFICIENCY',
]
const DAMAGE_TYPES: readonly InjectedDamageType[] = ['BASIC', 'SKILL', 'ULT', 'FUA', 'DOT', 'BREAK', 'SUPER_BREAK', 'MEMO', 'ADDITIONAL', 'ELATION', 'ASSIST']
const WHO: readonly EffectWho[] = ['all', 'position1', 'memosprites']
const WHILE: readonly EffectWhile[] = ['always', 'surging-grit', 'not-surging-grit', 'own-elation-skill']
const EVENTS = ['action-start', 'action-end', 'elation-skill-start'] as const
const KINDS: readonly ActionKind[] = ['basic', 'skill', 'ultimate', 'followUp', 'elationSkill']
const TRIGGER_WHO = ['any', 'character', 'memosprite', 'position1'] as const
const ELEMENTS: readonly Element[] = ['Physical', 'Fire', 'Ice', 'Lightning', 'Wind', 'Quantum', 'Imaginary']
const PATHS: readonly Path[] = ['Destruction', 'Hunt', 'Erudition', 'Harmony', 'Nihility', 'Preservation', 'Abundance', 'Remembrance', 'Elation']

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

/** Checks a list of effects from data; returns it typed, or throws naming every problem (`where` prefixes them). */
export function parseEffects(raw: unknown, where: string): StageEffect[] {
  const problems: string[] = []
  const ref = (x: unknown, at: string) => {
    if (!(typeof x === 'number' && Number.isFinite(x)) && !(typeof x === 'string' && /^-?\$[1-9]\d*$/.test(x))) problems.push(`${at}: must be a number or "$n" / "-$n", got ${JSON.stringify(x)}`)
  }
  const oneOf = <T>(x: unknown, list: readonly T[], at: string, optional = true) => {
    if (x === undefined && optional) return
    if (!list.includes(x as T)) problems.push(`${at}: ${JSON.stringify(x)} is not one of ${list.join(', ')}`)
  }
  const listOf = <T>(x: unknown, list: readonly T[], at: string) => {
    if (x === undefined) return
    if (!Array.isArray(x) || x.length === 0) problems.push(`${at}: must be a non-empty list`)
    else x.forEach((v, i) => oneOf(v, list, `${at}[${i}]`, false))
  }
  const trigger = (x: unknown, at: string) => {
    if (!isRecord(x)) { problems.push(`${at}: must be an object`); return }
    oneOf(x.event, EVENTS, `${at}.event`, false)
    listOf(x.kinds, KINDS, `${at}.kinds`)
    oneOf(x.who, TRIGGER_WHO, `${at}.who`)
    if (x.attack !== undefined && typeof x.attack !== 'boolean') problems.push(`${at}.attack: must be true or false`)
    if (x.attack === true && x.event !== 'action-end') problems.push(`${at}.attack: only an 'action-end' trigger knows the enemies hit`)
  }
  const stat = (e: Record<string, unknown>, at: string) => {
    oneOf(e.stat, STATS, `${at}.stat`, false)
    listOf(e.damage_types, DAMAGE_TYPES, `${at}.damage_types`)
  }
  if (!Array.isArray(raw)) throw new Error(`${where}: effects must be a list`)
  raw.forEach((e, i) => {
    const at = `${where}.effects[${i}]`
    if (!isRecord(e)) { problems.push(`${at}: must be an object`); return }
    switch (e.type) {
      case 'buff':
        stat(e, at)
        if (isRecord(e.value)) {
          const list = e.value.by_elation_count
          if (!Array.isArray(list) || list.length === 0) problems.push(`${at}.value.by_elation_count: must be a non-empty list`)
          else list.forEach((v, j) => ref(v, `${at}.value.by_elation_count[${j}]`))
        } else ref(e.value, `${at}.value`)
        oneOf(e.who, WHO, `${at}.who`)
        oneOf(e.while, WHILE, `${at}.while`)
        if (e.who === 'memosprites' && e.damage_types !== undefined) problems.push(`${at}: 'memosprites' already limits the buff to MEMO hits; leave damage_types out`)
        if (e.if !== undefined) {
          if (!isRecord(e.if)) problems.push(`${at}.if: must be an object`)
          else oneOf(e.if.team_has_path, PATHS, `${at}.if.team_has_path`, false)
        }
        break
      case 'timed-buff':
        trigger(e.on, `${at}.on`)
        ref(e.turns, `${at}.turns`)
        if (!Array.isArray(e.buffs) || e.buffs.length === 0) problems.push(`${at}.buffs: must be a non-empty list`)
        else e.buffs.forEach((b, j) => { if (!isRecord(b)) problems.push(`${at}.buffs[${j}]: must be an object`); else { stat(b, `${at}.buffs[${j}]`); ref(b.value, `${at}.buffs[${j}].value`) } })
        break
      case 'punchline':
        trigger(e.on, `${at}.on`)
        ref(e.amount, `${at}.amount`)
        break
      case 'grit':
        trigger(e.on, `${at}.on`)
        if (isRecord(e.on) && e.on.event !== 'action-end') problems.push(`${at}.on.event: Grit per enemy hit needs an 'action-end' trigger`)
        ref(e.per_enemy_hit, `${at}.per_enemy_hit`)
        oneOf(e.while, WHILE, `${at}.while`)
        break
      case 'aha-spd':
        ref(e.value, `${at}.value`)
        oneOf(e.while, WHILE, `${at}.while`)
        break
      case 'enemy-res':
        listOf(e.elements, ELEMENTS, `${at}.elements`)
        if (e.elements === undefined) problems.push(`${at}.elements: required`)
        ref(e.value, `${at}.value`)
        break
      case 'unmodelled':
        if (typeof e.text !== 'string' || e.text === '') problems.push(`${at}.text: required`)
        break
      default:
        problems.push(`${at}.type: ${JSON.stringify(e.type)} is not a known primitive (buff, timed-buff, punchline, grit, aha-spd, enemy-res, unmodelled)`)
    }
  })
  if (problems.length > 0) throw new Error(problems.join('\n'))
  return raw as StageEffect[]
}

/** The value of a parameter reference. */
export function paramValue(ref: ParamRef, params: readonly number[], where: string): number {
  if (typeof ref === 'number') return ref
  const m = /^(-?)\$(\d+)$/.exec(ref)
  if (!m) throw new Error(`${where}: "${ref}" is not a parameter reference`)
  const v = params[Number(m[2]) - 1]
  if (typeof v !== 'number') throw new Error(`${where}: the option has no parameter #${m[2]} (params [${params.join(', ')}])`)
  return m[1] === '-' ? -v : v
}

// ---------------------------------------------------------------- before the battle

/** The enemy-spec changes of the effects (`enemy-res`), on a copy; the spec itself when there are none. */
export function applyEnemyEffects(effects: readonly StageEffect[], params: readonly number[], name: string, spec: EnemySpec): EnemySpec {
  let out = spec
  for (const e of effects) {
    if (e.type !== 'enemy-res') continue
    const delta = paramValue(e.value, params, name)
    const res: Partial<Record<Element, number>> = { ...out.res }
    for (const el of e.elements) res[el] = (out.res?.[el] ?? out.profile.res) + delta
    out = { ...out, res }
  }
  return out
}

/** The `unmodelled` texts (run warnings). */
export function unmodelledTexts(effects: readonly StageEffect[]): string[] {
  return effects.flatMap((e) => (e.type === 'unmodelled' ? [e.text] : []))
}

// ---------------------------------------------------------------- in the battle

/** One option's effects hooked into a battle. */
export class StageEffects {
  private readonly firstKey: string | undefined
  private readonly elationCount: number

  constructor(
    private readonly battle: Battle,
    private readonly effects: readonly StageEffect[],
    private readonly params: readonly number[],
    /** The option's name (labels, messages); `key` makes timed-buff modifier ids unique. */
    private readonly name: string,
    private readonly hooks: ModeHooks = {},
    private readonly key: string | number = name,
  ) {
    this.firstKey = battle.members[0]?.key
    this.elationCount = battle.members.filter((m) => m.kit.path === 'Elation').length
    const { timeline, elation } = battle
    effects.forEach((e, i) => {
      if (e.type === 'grit' && hooks.addGrit === undefined) throw new Error(`${name}: a grit effect needs Pure Fiction (no Grit in this mode)`)
      if (e.type === 'punchline' || e.type === 'grit' || e.type === 'timed-buff') {
        const id = this.timedId(i)
        const fire = (actor: string, expectedEnemiesHit: number) => {
          if (e.type === 'punchline') elation.gainPunchline(this.value(e.amount), 'stage-buff')
          else if (e.type === 'grit') {
            if (this.holds(e.while)) hooks.addGrit!(this.value(e.per_enemy_hit) * expectedEnemiesHit)
          } else timeline.modifiers.apply({ id, target: actor, source: actor, duration: { turns: this.value(e.turns), tick: 'turnEnd' } })
        }
        const on = e.on
        if (on.event === 'elation-skill-start') {
          timeline.bus.on('elationSkillStarted', ({ member }) => { if (this.matches(on, member, undefined, 'elationSkill', 1)) fire(member, 0) })
        } else if (on.event === 'action-start') {
          timeline.bus.on('actionStarted', ({ actor, owner, kind }) => { if (this.matches(on, actor, owner, kind, 1)) fire(actor, 0) })
        } else {
          timeline.bus.on('actionUsed', ({ actor, owner, kind, expectedEnemiesHit }) => {
            if (this.matches(on, actor, owner, kind, expectedEnemiesHit)) fire(actor, expectedEnemiesHit)
          })
        }
      }
    })
  }

  private value(ref: ParamRef): number {
    return paramValue(ref, this.params, this.name)
  }

  private matches(on: EffectTrigger, actor: string, owner: string | undefined, kind: ActionKind, enemiesHit: number): boolean {
    if (on.kinds !== undefined && !on.kinds.includes(kind)) return false
    if (on.attack === true && !(enemiesHit > 0)) return false
    switch (on.who ?? 'any') {
      case 'character': return owner === undefined && this.battle.isCharacter(actor)
      case 'memosprite': return owner !== undefined
      case 'position1': return actor === this.firstKey
      default: return true
    }
  }

  private holds(cond: EffectWhile | undefined, attacker?: string): boolean {
    switch (cond ?? 'always') {
      case 'surging-grit': return this.hooks.surging?.() ?? false
      case 'not-surging-grit': return !(this.hooks.surging?.() ?? false)
      case 'own-elation-skill': return attacker !== undefined && this.battle.elation.instant?.current === attacker
      default: return true
    }
  }

  private buffValue(e: BuffEffect): number {
    if (typeof e.value === 'object') {
      const list = e.value.by_elation_count
      return this.elationCount <= 0 ? 0 : this.value(list[Math.min(this.elationCount, list.length) - 1]!)
    }
    return this.value(e.value)
  }

  private label(e: BuffEffect): string {
    if (typeof e.value === 'object') return `${this.name} (${this.elationCount} Elation)`
    if (e.who === 'position1') return `${this.name} (position 1)`
    if (e.who === 'memosprites') return `${this.name} (memosprites)`
    if (e.if !== undefined) return `${this.name} (${e.if.team_has_path} team)`
    return this.name
  }

  /** Whether a `buff` applies to `attacker` now. */
  private active(e: BuffEffect, attacker: string): boolean {
    if (!this.holds(e.while, attacker)) return false
    if (e.who === 'position1' && attacker !== this.firstKey) return false
    if (e.if !== undefined && !this.battle.members.some((m) => m.kit.path === e.if!.team_has_path)) return false
    return true
  }

  /** The kernel buffs for `attacker` now. */
  injectedBuffs(attacker: string): InjectedBuff[] {
    const out: InjectedBuff[] = []
    for (const e of this.effects) {
      if (e.type !== 'buff' || !this.active(e, attacker)) continue
      const value = this.buffValue(e)
      if (value === 0) continue
      const label = this.label(e)
      const target = e.who === 'position1' ? 'self' as const : 'team' as const
      const types = e.who === 'memosprites' ? ['MEMO' as const] : e.damage_types
      if (types === undefined) out.push({ stat: e.stat, value, target, label })
      else for (const damageType of types) out.push({ stat: e.stat, value, target, damageType, label })
    }
    this.effects.forEach((e, i) => {
      if (e.type !== 'timed-buff') return
      if (!this.battle.timeline.modifiers.has(attacker, this.timedId(i))) return
      for (const b of e.buffs) {
        const value = this.value(b.value)
        if (b.damage_types === undefined) out.push({ stat: b.stat, value, target: 'self', label: this.name })
        else for (const damageType of b.damage_types) out.push({ stat: b.stat, value, target: 'self', damageType, label: this.name })
      }
    })
    return out
  }

  private timedId(i: number): string {
    return `stage-buff.${this.key}.${i}`
  }

  /** DMG taken by every enemy from 'all' VULNERABILITY buffs active now that reach hits of `damageType` (for a stage's own hits). */
  vulnerability(damageType: InjectedDamageType): number {
    let sum = 0
    for (const e of this.effects) {
      if (e.type !== 'buff' || e.stat !== 'VULNERABILITY' || (e.who ?? 'all') !== 'all' || !this.holds(e.while)) continue
      if (e.if !== undefined && !this.battle.members.some((m) => m.kit.path === e.if!.team_has_path)) continue
      if (e.damage_types !== undefined && !e.damage_types.includes(damageType)) continue
      sum += this.buffValue(e)
    }
    return sum
  }

  /** Aha's flat SPD bonus from `aha-spd` effects whose condition holds now. */
  ahaSpd(): number {
    return this.effects.reduce((s, e) => s + (e.type === 'aha-spd' && this.holds(e.while) ? this.value(e.value) : 0), 0)
  }
}
