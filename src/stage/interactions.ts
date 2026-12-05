/**
 * Enemy-side mechanics that change how fast the player can clear (local fork, 2026-12-05): a SMALL set of generic primitives that
 * the stage generator writes as DATA (stage file `enemies.<key>.interactions`, tools/gamedata/stages/interactions.mjs: hand-read
 * structure, every number a skill parameter or table value of the monster, resolved by the generator). Nothing here is specific
 * to one boss; the engine runs them in src/battle/enemies.ts (barrier, summon-defeated HP loss) and src/battle/enemyMechanics.ts
 * (summon timer, toughness on a summon's defeat, super armor).
 *
 * - `summon-defeated`: when one of this enemy's summons (of the listed kinds) is defeated by damage, this enemy loses `hpLoss` x its
 *   Max HP (a barrier takes it first) and/or `toughness` (internal units; skipped while it is Weakness Broken when `unlessBroken`).
 * - `super-armor`: DMG taken x (1 - `dmgReduction`) while not Weakness Broken; on a break: `breakDelay` extra action delay, it takes
 *   `brokenDmgTaken` more DMG while broken, and loses `breakSelfDamage` x its Max HP.
 * - `barrier` (in phase `phase`): from the phase's start its HP cannot go below `hpFloor` x Max HP; after the action that takes it
 *   to `threshold` x Max HP or below, it gains a barrier of `shield` x Max HP that takes damage before HP, every hit x (1 - `reduction`)
 *   unless the hit is Elation DMG (`exempt: 'elation'`), and while it stands its Toughness cannot be reduced. When the barrier is
 *   gone it loses `breakHpLoss` x (1 - the share the timer finished) x Max HP (never below 1 HP) and is delayed by `breakDelay`.
 *   `timer`: a battle event (SPD `spd`, first turn after `initialGauge` of a gauge) that on each turn removes (`base` + `perCharge` x
 *   the summons defeated since its last turn) x the barrier's size, or the rest when that is less (then it ends the barrier).
 * - `summon-timer`: a battle event of this enemy (SPD `spd`; acts at once when it appears and again when the enemy changes phase when
 *   `actsOnPhaseChange`) that brings `count` of each of the enemy's `summons` on each turn, while the field has room.
 *
 * Linked parts and charge states (2026-12-05, the Guide of Withering and Decay, framework ledger row 47):
 * - `linked-summons`: the listed summons stand on the field from the moment this enemy appears, each `before` or `after` it in the
 *   line. With `sharedHp` (the game's HP shared group) a hit on a summon takes this enemy's HP, a summon never dies of damage, and it
 *   leaves with this enemy.
 * - `part-broken` (on a summon): when this summon is Weakness Broken while its summoner is not, after the action its summoner loses
 *   `toughness` (internal units, through Toughness Protection; it may break it) and `hpLoss` x its Max HP (never below 1 HP).
 * - `weakness-from-summons`: this enemy's own Weakness is `own` instead of its listed one; while one of its summons is Weakness Broken,
 *   that summon's listed Weakness is added to this enemy and to its other summons, until that summon's break ends.
 * - `super-armor` with `followsSummoner` (on a summon): the DMG reduction holds while its SUMMONER is not broken; when the summoner
 *   is broken the summon is broken too (no Break DMG) and takes `brokenDmgTaken` more DMG, until the summoner's break ends.
 * - `charge-state`: a protection state gated by a gauge. While charging (from its appearance and from each phase change): DMG taken
 *   x (1 - `dmgReduction`), and with `toughnessProtection` its Toughness cannot be reduced. Each HP an ally loses fills the gauge by
 *   `fill` x (HP lost / that ally's Max HP), up to 1, while it charges and is not Weakness Broken. Full: after the action it enters
 *   the state: protections gone, its action gauge set to `actionDelay` full gauges (0: left alone), and a counter of `counter` x its
 *   Max HP that the DMG dealt to it and to its linked summons lowers (its HP drops as well). The counter at 0, or a Weakness Break in
 *   the state, ends it: it is Weakness Broken (the counter's case: no Break DMG) and after the action loses `emptyHpLoss` x its Max
 *   HP. A Weakness Break while charging also drops the protections and empties the gauge. When its Weakness Break ends it charges
 *   again from 0; the protections come back only with a phase change. `enterAttack`: on entering the state it uses this attack of its own
 *   at once (the Guide's To Die in Aromatic Pain, Skill05).
 *
 * Enemy pressure (2026-12-05, framework ledger row 48):
 * - `retaliation`: each attack an ally makes that hits this enemy (`on: 'self'`) or one of its linked summons (`on: 'linked-summons'`)
 *   costs the attacker `damage` (a flat amount, mitigated by the attacker's DEF and DMG reductions like an enemy hit; in expected value,
 *   times the chance the attack hit it), once per attack and enemy hit, while `while` holds: 'always', or 'charging' (this enemy's
 *   `charge-state` is charging: the Guide's Long Arms' Corrosive Retaliation).
 * - `negative-hp` ("Overloadable" / Death Rattle, the Guide's SkillP01): while this enemy stands, DMG can take an ally's HP below 0
 *   (down to -NEGATIVE_HP_FLOOR x Max HP, src/battle/enemyMechanics.ts) without downing it. An ally below 0 HP deals `dmgDown` less DMG (a
 *   separate multiplier) and has `breakDown` less Weakness Break Efficiency;
 *   its countdown starts at `turns` when its HP first drops below 0 and goes down by 1 at the start of each of its turns; a turn that
 *   starts with the countdown at 0 and HP still below 0 downs it ("fatal damage"). Healed to 0 or more, the countdown is gone.
 *
 * Summoned squads with a protective state (2026-12-05, The Long-Suffering Conductor's Daybreak Squadron, framework ledger row 49):
 * - `phase-summons`: at the start of each listed phase (its appearance for phase 1, its phase change for later ones) it summons the
 *   listed summons, in order, while the field has room; each one's first turn comes after `delay` x a full action gauge (the game's
 *   SummonMonster DelayRatio). With `replace` the summons it brought this way leave first (forced: no "defeated" effects). With
 *   `enterState` the new summons enter their `tally-state` at once.
 * - `tally-state` (the game's attack-count shield): while in it, the enemy takes no DMG of the `immune` elements, DMG taken
 *   x (1 - `dmgReduction`), and with `toughnessProtection` its Toughness cannot be reduced. Each ally attack that hits it adds
 *   `perAttack` to a tally (`perElationAttack` when the attack deals Elation DMG; in expected value, times the chance the attack hit
 *   it); at `count`, after the attack, it leaves the state: loses `exitHpLoss` x its Max HP (never below 1 HP), takes
 *   `debuffDmgTaken` more DMG and `debuffResDown` less RES to its `immune` elements until its `debuffTurns`-th turn starts (or it
 *   enters the state again), its action gauge is set to `exitActionGauge` full gauges, and its turns follow `exitRotation` once,
 *   then `statePattern`. Its `enteredBy` attack puts it back in the state (`enterScope` 'all': every enemy on the field with a
 *   `tally-state` that is not in it and not Weakness Broken). In the state its turns follow `statePattern`.
 * - `immunity-from-summons`: while one of its summons is in its `tally-state`, this enemy takes no DMG of that summon's `immune`
 *   elements, and with `toughnessProtection` its Toughness cannot be reduced (the game's "Weakness Protected").
 *
 * Summons made by a skill (2026-12-05, datamine audit B1; decoded for any monster by tools/gamedata/stages/summons.mjs):
 * - `skill-summons`: each time this enemy uses its attack `skill` (any attack, also one that deals damage) it summons the listed
 *   summons, in order, while the field has room; each one's first turn comes after `delay` x a full action gauge (SummonMonster
 *   DelayRatio). With `replace` the summons it brought with that skill before leave first (forced: no "defeated" effects).
 */

import type { Element } from '../scenario/types'

export interface SummonDefeated {
  kind: 'summon-defeated'
  /** Stage enemy keys of the summons this applies to; empty = every summon of this enemy. */
  summons: string[]
  hpLoss?: number
  toughness?: number
  unlessBroken?: boolean
  source?: string
}

export interface SuperArmor {
  kind: 'super-armor'
  dmgReduction: number
  breakDelay: number
  brokenDmgTaken: number
  breakSelfDamage: number
  /** On a summon: the reduction and the broken state follow its summoner's break, not its own. */
  followsSummoner?: boolean
  source?: string
}

export interface LinkedSummons {
  kind: 'linked-summons'
  /** Stage enemy keys, in the order they appear, each before or after this enemy in the line. */
  summons: { key: string, place: 'before' | 'after' }[]
  sharedHp: boolean
  source?: string
}

export interface PartBroken {
  kind: 'part-broken'
  toughness: number
  hpLoss: number
  source?: string
}

export interface WeaknessFromSummons {
  kind: 'weakness-from-summons'
  own: Element[]
  source?: string
}

export interface ChargeState {
  kind: 'charge-state'
  dmgReduction: number
  toughnessProtection: boolean
  fill: number
  counter: number
  emptyHpLoss: number
  actionDelay: number
  enterAttack?: string
  source?: string
}

export interface NegativeHp {
  kind: 'negative-hp'
  turns: number
  dmgDown: number
  breakDown: number
  source?: string
}

export interface Retaliation {
  kind: 'retaliation'
  damage: number
  on: 'self' | 'linked-summons'
  while: 'always' | 'charging'
  source?: string
}

export interface BarrierTimer {
  spd: number
  initialGauge: number
  base: number
  perCharge: number
}

export interface Barrier {
  kind: 'barrier'
  phase: number
  threshold: number
  hpFloor: number
  shield: number
  reduction: number
  exempt?: 'elation'
  breakHpLoss: number
  breakDelay: number
  timer?: BarrierTimer
  source?: string
}

export interface SummonTimer {
  kind: 'summon-timer'
  spd: number
  count: number
  actsOnPhaseChange: boolean
  source?: string
}

export interface PhaseSummons {
  kind: 'phase-summons'
  phases: { phase: number, summons: { key: string, delay: number }[] }[]
  replace: boolean
  enterState: boolean
  source?: string
}

export interface SkillSummons {
  kind: 'skill-summons'
  skill: string
  summons: { key: string, delay: number }[]
  replace: boolean
  source?: string
}

export interface TallyState {
  kind: 'tally-state'
  immune: Element[]
  dmgReduction: number
  toughnessProtection: boolean
  count: number
  perAttack: number
  perElationAttack: number
  /** Attack id of its own that puts it in the state. */
  enteredBy: string
  enterScope: 'self' | 'all'
  exitHpLoss: number
  exitActionGauge: number
  debuffTurns: number
  debuffDmgTaken: number
  debuffResDown: number
  /** Attack ids: its turns while in the state (repeating), and once after it leaves the state. */
  statePattern: string[]
  exitRotation: string[]
  source?: string
}

export interface ImmunityFromSummons {
  kind: 'immunity-from-summons'
  toughnessProtection: boolean
  source?: string
}

export type EnemyInteraction = SummonDefeated | SuperArmor | Barrier | SummonTimer | LinkedSummons | PartBroken | WeaknessFromSummons | ChargeState | Retaliation | NegativeHp |
  PhaseSummons | TallyState | ImmunityFromSummons | SkillSummons

const ELEMENTS: readonly Element[] = ['Physical', 'Fire', 'Ice', 'Lightning', 'Wind', 'Quantum', 'Imaginary']
const element = (x: unknown): Element | undefined =>
  typeof x === 'string' ? ELEMENTS.find((e) => e.toLowerCase() === x.toLowerCase()) : undefined

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined)

/**
 * Reads an enemy's `interactions` (stage file). A problem with a known kind is a file error; an unknown kind, or one the generator
 * marks `modelled: false`, becomes an `unmodelled` line (a run warning) with its text. `readings` gets one info line per entry.
 */
export function parseInteractions(
  key: string,
  at: string,
  list: unknown,
  problems: string[],
  unmodelled: string[],
  readings: string[],
): EnemyInteraction[] {
  if (list === undefined) return []
  if (!Array.isArray(list)) {
    problems.push(`${at}.interactions must be a list`)
    return []
  }
  const out: EnemyInteraction[] = []
  list.forEach((raw, i) => {
    const where = `${at}.interactions[${i}]`
    if (!isRecord(raw) || typeof raw.kind !== 'string') {
      problems.push(`${where} must be an object with a kind`)
      return
    }
    const source = typeof raw.source === 'string' ? raw.source : undefined
    const text = typeof raw.text === 'string' ? raw.text : raw.kind
    if (raw.modelled === false) {
      unmodelled.push(`${key}: ${text}${source !== undefined ? ` (${source})` : ''}`)
      return
    }
    const need = (field: string, min = 0): number => {
      const v = num(raw[field])
      if (v === undefined || v < min) problems.push(`${where}.${field} must be a number, ${min} or more`)
      return v ?? 0
    }
    const src = source !== undefined ? { source } : {}
    switch (raw.kind) {
      case 'summon-defeated': {
        const summons = Array.isArray(raw.summons) ? raw.summons.filter((s): s is string => typeof s === 'string') : []
        const hpLoss = num(raw.hp_loss)
        const toughness = num(raw.toughness)
        if (hpLoss === undefined && toughness === undefined) problems.push(`${where}: a summon-defeated entry needs hp_loss or toughness`)
        if ((hpLoss !== undefined && hpLoss < 0) || (toughness !== undefined && toughness < 0)) problems.push(`${where}: hp_loss and toughness must not be negative`)
        out.push({ kind: 'summon-defeated', summons, ...(hpLoss !== undefined && { hpLoss }), ...(toughness !== undefined && { toughness }), ...(raw.unless_broken === true && { unlessBroken: true }), ...src })
        readings.push(`${key}: when ${summons.length > 0 ? summons.join(' / ') : 'one of its summons'} is defeated it loses ` +
          [hpLoss !== undefined ? `${round(hpLoss * 100)}% of its Max HP` : '', toughness !== undefined ? `${toughness} Toughness (${round(toughness / 3)} on the bar)${raw.unless_broken === true ? ' unless it is Weakness Broken' : ''}` : '']
            .filter(Boolean).join(' and '))
        break
      }
      case 'super-armor': {
        const e: SuperArmor = {
          kind: 'super-armor', dmgReduction: need('dmg_reduction'), breakDelay: need('break_delay'), brokenDmgTaken: need('broken_dmg_taken'),
          breakSelfDamage: need('break_self_damage'), ...(raw.follows_summoner === true && { followsSummoner: true }), ...src,
        }
        if (e.dmgReduction >= 1) problems.push(`${where}.dmg_reduction must be below 1`)
        out.push(e)
        readings.push(e.followsSummoner === true
          ? `${key}: DMG taken -${round(e.dmgReduction * 100)}% while its summoner is not Weakness Broken; while the summoner is broken it is broken too ` +
            `and takes +${round(e.brokenDmgTaken * 100)}% DMG`
          : `${key}: DMG taken -${round(e.dmgReduction * 100)}% while not Weakness Broken; on a break +${round(e.breakDelay * 100)}% action delay, ` +
            `-${round(e.breakSelfDamage * 100)}% of its Max HP, and +${round(e.brokenDmgTaken * 100)}% DMG taken while broken`)
        break
      }
      case 'linked-summons': {
        const list = Array.isArray(raw.summons) ? raw.summons : []
        const summons = list.flatMap((s, j) => {
          if (isRecord(s) && typeof s.key === 'string' && (s.place === 'before' || s.place === 'after')) return [{ key: s.key, place: s.place as 'before' | 'after' }]
          problems.push(`${where}.summons[${j}] must be { key, place: "before" | "after" }`)
          return []
        })
        if (summons.length === 0) problems.push(`${where}.summons must list at least one summon`)
        const e: LinkedSummons = { kind: 'linked-summons', summons, sharedHp: raw.shared_hp === true, ...src }
        out.push(e)
        readings.push(`${key}: ${summons.map((s) => `${s.key} (${s.place} it)`).join(' and ')} stand on the field from the start` +
          `${e.sharedHp ? '; they share its HP (a hit on one takes its HP), never die of damage and leave with it' : ''}`)
        break
      }
      case 'part-broken': {
        const e: PartBroken = { kind: 'part-broken', toughness: need('toughness'), hpLoss: need('hp_loss'), ...src }
        out.push(e)
        readings.push(`${key}: when it is Weakness Broken while its summoner is not, the summoner loses ${e.toughness} Toughness (${round(e.toughness / 3)} on ` +
          `the bar, through Toughness Protection) and ${round(e.hpLoss * 100)}% of its Max HP after the action`)
        break
      }
      case 'weakness-from-summons': {
        const own = Array.isArray(raw.own) ? raw.own.map(element) : undefined
        if (own === undefined || own.some((x) => x === undefined)) problems.push(`${where}.own must be a list of elements`)
        const e: WeaknessFromSummons = { kind: 'weakness-from-summons', own: (own ?? []).filter((x): x is Element => x !== undefined), ...src }
        out.push(e)
        readings.push(`${key}: its own Weakness is ${e.own.length > 0 ? e.own.join(' / ') : 'none'}; a Weakness Broken summon lends its Weakness to it and ` +
          'to its other summons until the break ends')
        break
      }
      case 'charge-state': {
        const e: ChargeState = {
          kind: 'charge-state', dmgReduction: need('dmg_reduction'), toughnessProtection: raw.toughness_protection === true, fill: need('fill'),
          counter: need('counter'), emptyHpLoss: need('empty_hp_loss'), actionDelay: need('action_delay'),
          ...(typeof raw.enter_attack === 'string' && { enterAttack: raw.enter_attack }), ...src,
        }
        if (e.dmgReduction >= 1) problems.push(`${where}.dmg_reduction must be below 1`)
        if (!(e.fill > 0)) problems.push(`${where}.fill must be above 0`)
        out.push(e)
        readings.push(`${key}: while charging DMG taken -${round(e.dmgReduction * 100)}%${e.toughnessProtection ? ' and Toughness Protection' : ''}; ` +
          `allies' HP loss fills a gauge by ${round(e.fill * 100)}% of the share of Max HP lost; full: after the action the protections go and a ` +
          `counter of ${round(e.counter * 100)}% of its Max HP is lowered by DMG on it and its linked summons; at 0 it is Weakness Broken and ` +
          `loses ${round(e.emptyHpLoss * 100)}% of its Max HP${e.actionDelay > 0 ? `; entering the state sets its action gauge to ${round(e.actionDelay)} full gauges` : ''}`)
        break
      }
      case 'retaliation': {
        const w = raw.while ?? 'always'
        const on = raw.on ?? 'self'
        if (w !== 'always' && w !== 'charging') problems.push(`${where}.while must be "always" or "charging"`)
        if (on !== 'self' && on !== 'linked-summons') problems.push(`${where}.on must be "self" or "linked-summons"`)
        const e: Retaliation = { kind: 'retaliation', damage: need('damage'), on: on === 'linked-summons' ? 'linked-summons' : 'self', while: w === 'charging' ? 'charging' : 'always', ...src }
        out.push(e)
        readings.push(`${key}: each ally attack that hits ${e.on === 'self' ? 'it' : 'one of its linked summons'} costs the attacker ${round(e.damage)} DMG (mitigated)${e.while === 'charging' ? ' while it charges' : ''}`)
        break
      }
      case 'negative-hp': {
        const e: NegativeHp = { kind: 'negative-hp', turns: need('turns'), dmgDown: need('dmg_down'), breakDown: num(raw.break_down) ?? 0, ...src }
        if (e.dmgDown > 1) problems.push(`${where}.dmg_down must be 1 or less`)
        out.push(e)
        readings.push(`${key}: allies' HP can go below 0 without falling; below 0 they deal ${round(e.dmgDown * 100)}% less DMG, -${round(e.breakDown * 100)}% Break Efficiency, and fall at the start of their turn ` +
          `after ${round(e.turns)} turns still below 0`)
        break
      }
      case 'barrier': {
        const t = isRecord(raw.timer) ? raw.timer : undefined
        const timer: BarrierTimer | undefined = t === undefined ? undefined : {
          spd: num(t.spd) ?? 0, initialGauge: num(t.initial_gauge) ?? 1, base: num(t.base) ?? 0, perCharge: num(t.per_charge) ?? 0,
        }
        if (timer !== undefined && !(timer.spd > 0)) problems.push(`${where}.timer.spd must be above 0`)
        const e: Barrier = {
          kind: 'barrier', phase: need('phase', 1), threshold: need('threshold'), hpFloor: need('hp_floor'), shield: need('shield'),
          reduction: need('reduction'), ...(raw.exempt === 'elation' && { exempt: 'elation' as const }), breakHpLoss: need('break_hp_loss'),
          breakDelay: need('break_delay'), ...(timer !== undefined && { timer }), ...src,
        }
        if (e.reduction >= 1) problems.push(`${where}.reduction must be below 1`)
        if (e.hpFloor > e.threshold) problems.push(`${where}: hp_floor must not be above threshold`)
        out.push(e)
        readings.push(`${key}: phase ${e.phase} barrier: HP cannot go below ${round(e.hpFloor * 100)}% until, after the action that takes it to ` +
          `${round(e.threshold * 100)}%, it gains a barrier of ${round(e.shield * 100)}% of its Max HP (hits x${round(1 - e.reduction, 4)}` +
          `${e.exempt === 'elation' ? ' except Elation DMG' : ''}, no Toughness loss); when the barrier is gone it loses ${round(e.breakHpLoss * 100)}% of its Max HP` +
          `${e.breakDelay > 0 ? ` and is delayed ${round(e.breakDelay * 100)}%` : ''}` +
          `${timer !== undefined ? `; a timer (SPD ${round(timer.spd)}) removes ${round(timer.base * 100)}% (+${round(timer.perCharge * 100)}% per summon defeated) of the barrier per turn` : ''}`)
        break
      }
      case 'summon-timer': {
        const e: SummonTimer = { kind: 'summon-timer', spd: need('spd'), count: need('count', 1), actsOnPhaseChange: raw.acts_on_phase_change === true, ...src }
        if (!(e.spd > 0)) problems.push(`${where}.spd must be above 0`)
        out.push(e)
        readings.push(`${key}: a summon timer (SPD ${round(e.spd)}, acts at once) brings ${e.count} of each of its summons per turn${e.actsOnPhaseChange ? ', and acts at once again when it changes phase' : ''}`)
        break
      }
      case 'phase-summons': {
        const phases = (Array.isArray(raw.phases) ? raw.phases : []).flatMap((p, j) => {
          const list = isRecord(p) && Array.isArray(p.summons) ? p.summons : undefined
          const phase = isRecord(p) ? num(p.phase) : undefined
          if (list === undefined || phase === undefined || !Number.isInteger(phase) || phase < 1) {
            problems.push(`${where}.phases[${j}] must be { phase, summons: [{ key, delay }] }`)
            return []
          }
          const summons = list.flatMap((s, k) => {
            const delay = isRecord(s) ? num(s.delay) : undefined
            if (isRecord(s) && typeof s.key === 'string' && delay !== undefined && delay >= 0) return [{ key: s.key, delay }]
            problems.push(`${where}.phases[${j}].summons[${k}] must be { key, delay (0 or more) }`)
            return []
          })
          return [{ phase, summons }]
        })
        if (phases.length === 0) problems.push(`${where}.phases must list at least one phase`)
        const e: PhaseSummons = { kind: 'phase-summons', phases, replace: raw.replace === true, enterState: raw.enter_state === true, ...src }
        out.push(e)
        readings.push(`${key}: ${phases.map((p) => `at the start of phase ${p.phase} it summons ${p.summons.map((s) => `${s.key} (first turn after ${round(s.delay)} gauge)`).join(', ')}`).join('; ')}` +
          `${e.replace ? '; the ones it brought before leave first' : ''}${e.enterState ? '; they enter their tally state at once' : ''}`)
        break
      }
      case 'skill-summons': {
        const skill = typeof raw.skill === 'string' ? raw.skill : undefined
        if (skill === undefined) problems.push(`${where}.skill must be an attack id`)
        const summons = (Array.isArray(raw.summons) ? raw.summons : []).flatMap((s, k) => {
          const delay = isRecord(s) ? num(s.delay) : undefined
          if (isRecord(s) && typeof s.key === 'string' && delay !== undefined && delay >= 0) return [{ key: s.key, delay }]
          problems.push(`${where}.summons[${k}] must be { key, delay (0 or more) }`)
          return []
        })
        if (summons.length === 0) problems.push(`${where}.summons must list at least one summon`)
        const e: SkillSummons = { kind: 'skill-summons', skill: skill ?? '', summons, replace: raw.replace === true, ...src }
        out.push(e)
        readings.push(`${key}: each ${e.skill} summons ${summons.map((s) => `${s.key} (first turn after ${round(s.delay)} gauge)`).join(', ')}` +
          `${e.replace ? '; the ones it brought with it before leave first' : ''}`)
        break
      }
      case 'tally-state': {
        const immune = Array.isArray(raw.immune) ? raw.immune.map(element) : undefined
        if (immune === undefined || immune.some((x) => x === undefined)) problems.push(`${where}.immune must be a list of elements`)
        const ids = (field: string): string[] => {
          const v = raw[field]
          if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v as string[]
          problems.push(`${where}.${field} must be a list of attack ids`)
          return []
        }
        const scope = raw.enter_scope ?? 'self'
        if (scope !== 'self' && scope !== 'all') problems.push(`${where}.enter_scope must be "self" or "all"`)
        if (typeof raw.entered_by !== 'string') problems.push(`${where}.entered_by must be an attack id`)
        const e: TallyState = {
          kind: 'tally-state', immune: (immune ?? []).filter((x): x is Element => x !== undefined), dmgReduction: need('dmg_reduction'),
          toughnessProtection: raw.toughness_protection === true, count: need('count'), perAttack: need('per_attack'),
          perElationAttack: need('per_elation_attack'), enteredBy: typeof raw.entered_by === 'string' ? raw.entered_by : '',
          enterScope: scope === 'all' ? 'all' : 'self', exitHpLoss: need('exit_hp_loss'), exitActionGauge: need('exit_action_gauge'),
          debuffTurns: need('debuff_turns'), debuffDmgTaken: need('debuff_dmg_taken'), debuffResDown: need('debuff_res_down'),
          statePattern: ids('state_pattern'), exitRotation: ids('exit_rotation'), ...src,
        }
        if (!(e.count > 0)) problems.push(`${where}.count must be above 0`)
        if (e.dmgReduction >= 1) problems.push(`${where}.dmg_reduction must be below 1`)
        out.push(e)
        readings.push(`${key}: in its tally state (entered by ${e.enteredBy}${e.enterScope === 'all' ? ', for every squad member not in it' : ''}) it takes no ` +
          `${e.immune.join(' / ')} DMG, DMG taken -${round(e.dmgReduction * 100)}%${e.toughnessProtection ? ', no Toughness loss' : ''}; it leaves after ` +
          `${round(e.count)} tallies (${round(e.perAttack)} per attack that hits it, ${round(e.perElationAttack)} with Elation DMG): -${round(e.exitHpLoss * 100)}% Max HP, ` +
          `+${round(e.debuffDmgTaken * 100)}% DMG taken and -${round(e.debuffResDown * 100)}% ${e.immune.join(' / ')} RES for ${round(e.debuffTurns)} turns, ` +
          `action gauge ${round(e.exitActionGauge)}, then ${e.exitRotation.join(', ')}; in the state it uses (${e.statePattern.join(' ')}) repeating`)
        break
      }
      case 'immunity-from-summons': {
        const e: ImmunityFromSummons = { kind: 'immunity-from-summons', toughnessProtection: raw.toughness_protection === true, ...src }
        out.push(e)
        readings.push(`${key}: while one of its summons is in its tally state it takes no DMG of that summon's immune Type${e.toughnessProtection ? ' and its Toughness cannot be reduced (Weakness Protected)' : ''}`)
        break
      }
      default:
        unmodelled.push(`${key}: interaction "${raw.kind}" is not a known kind: ${text}`)
    }
  })
  return out
}

const round = (x: number, digits = 2): number => Math.round(x * 10 ** digits) / 10 ** digits
