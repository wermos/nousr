import { EventBus } from './events'
import type { EngineEvents, TurnInfo, UnitId } from './events'
import { ModifierStore } from './modifiers'

/**
 * The action-value scheduler.
 *
 * Rules and where they come from:
 * - Every unit has an action gauge of 10,000 that drains at its current SPD per unit of action
 *   value (AV), so time to act = gauge / SPD. A SPD change keeps the gauge and so rescales the
 *   remaining AV. Advance and delay move the gauge by a share of 10,000, never below 0.
 *   Source: https://hsr.keqingmains.com/misc/speed-guide
 * - SPD = base SPD x (1 + sum of SPD%) + sum of flat SPD, the same composition Fribbels uses
 *   (vendor/hsr-optimizer/src/lib/optimization/calculateStats.ts).
 * - Memory of Chaos cycles: the first lasts 150 AV, each later one 100 AV (DESIGN.md, decision 2). `restartCycle` starts the
 *   cycle in progress over (a MoC wave change, done by Battle).
 *
 * Choices made here that sources do not settle. Each one is a single line to change:
 * - A turn landing exactly on a cycle boundary counts in the cycle that is ending (CYCLE_INCLUSIVE).
 * - Equal AV: a unit advanced to 0 goes before a unit that reached 0 by waiting (KQM). Among advanced units, one made ready
 *   by an earlier ability goes first, and units made ready by the same ability (`newAdvanceGroup`; Battle starts one per
 *   action) keep the order they had before it: less action value left first. Verified in game (ledger rows 20 and 23):
 *   Robin's Ultimate on two lineups kept the bar order; an ally already at 0 stayed ahead of one Dance! Dance! Dance! pushed
 *   to 0 later. (This replaced "the most recently advanced first", which the game contradicted.) Otherwise the unit added
 *   to the timeline earlier goes first (compareOrder).
 * - An advance on a unit ALREADY at 0 puts it in front of every other ready unit, the latest ability's first; units moved by one
 *   ability keep their previous order (on the unit whose turn is starting it is wasted: the refill clears it). Seen in game (framework ledger 80, J1 attempt 2, bar frames 0:52.5 -> 0:54.5): Robin's Ultimate made Rin
 *   and Archer ready (Rin ahead), then Sparkle's Skill on Archer moved him in front of Rin. Consistent with ledger row 20 (Archer,
 *   already ready, advanced again by Dance! Dance! Dance!, acted first). IN-GAME CHECK: two such units, newest or oldest first.
 * - A suspended unit (`suspend`) is outside the order: its gauge neither drains nor produces a turn. Advance and delay on it
 *   move its frozen gauge (settled by Smitty for Robin Summeretto's Fever, DESIGN.md in-game check table). `resume` puts it back.
 * - A unit with a gauge-change handler (`setGaugeChangeHandler`, local fork 2026-12-08) does not take advance or delay itself: the
 *   handler decides (Phainon's transformation redirects them to his countdown).
 * - The gauge refills after the turnStart event and before the unit acts. An advance during
 *   turnStart is therefore wasted (gauge already 0), and an advance during or after the unit's own
 *   action shortens its next turn.
 */

export const ACTION_GAUGE = 10_000

/** An advance or delay asked for on a unit that has a gauge-change handler (`Timeline.setGaugeChangeHandler`). */
export interface GaugeChange {
  cause: 'advance' | 'delay'
  /** The share of a full gauge asked for (0.25 is 25%), already checked to be 0 or more. */
  fraction: number
}
export type GaugeChangeHandler = (change: GaugeChange) => void

/** Two action values closer than this count as equal. Absorbs floating-point rounding. */
const EPSILON = 1e-9

const CYCLE_INCLUSIVE = true

/**
 * Does an extra turn tick the durations clocked on its unit's turns (and fire their turnStart / turnEnd ticks)?
 * Read as yes: the unit takes a turn. No source read settles it. IN-GAME CHECK; false makes extra turns invisible to durations.
 */
export const EXTRA_TURN_TICKS_MODIFIERS = true

export interface CycleRules {
  firstCycleAv: number
  laterCycleAv: number
}

export const MOC_CYCLES: CycleRules = { firstCycleAv: 150, laterCycleAv: 100 }

export interface UnitInit {
  id: UnitId
  /** The SPD that percentage buffs scale from. */
  baseSpd: number
  /** Permanent SPD% from the build, as a fraction. */
  spdPct?: number
  /** Permanent flat SPD from the build. */
  spdFlat?: number
  /** Starting gauge. Defaults to a full gauge. */
  gauge?: number
  /**
   * A base SPD that follows the battle's live state, read every time the unit's SPD is (Aha, whose SPD comes from the Elation
   * characters' SPD: src/battle/elation.ts). Replaces `baseSpd` in the SPD formula; `baseSpd` is still required (and checked) as
   * the value for the record. Like any SPD change, a change in what it returns keeps the gauge and rescales the time left.
   */
  baseSpdFn?: () => number
}

interface Unit {
  readonly id: UnitId
  readonly baseSpd: number
  readonly baseSpdFn: (() => number) | undefined
  readonly spdPct: number
  readonly spdFlat: number
  /** Position in the order units were added. */
  readonly slot: number
  gauge: number
  /** Non-zero while the unit sits at 0 gauge because of an advance: the advance group that took it there (lower is earlier). */
  advancedStamp: number
  /** The action value it had left just before that advance (orders units made ready by the same group). */
  advancedFromAv: number
  turnsTaken: number
  /** True while the unit is suspended: it keeps its gauge but is not in the order and takes no turn (`Timeline.suspend`). */
  suspended: boolean
}

export type TurnHandler = (turn: TurnInfo, timeline: Timeline) => void

export type Step =
  | ({ kind: 'turn' } & TurnInfo)
  | { kind: 'cycleEnd', cycle: number, at: number }

export interface RunOptions {
  /** Stop when this many cycles have ended. */
  cycles: number
  /** Called once per turn, after the gauge refills. Later steps plug the action policy in here. */
  takeTurn?: TurnHandler
  /** Guard against a kit that advances itself forever. */
  maxTurns?: number
  /** Checked after every step: true ends the run there (a stage that is cleared). */
  stop?: () => boolean
}

export class Timeline {
  readonly bus: EventBus<EngineEvents>
  readonly modifiers: ModifierStore
  readonly cycleRules: CycleRules

  private readonly unitMap = new Map<UnitId, Unit>()
  private elapsed = 0
  /** How far `restartCycle` has moved the cycle boundaries (AV). */
  private cycleShift = 0
  private currentCycle = 1
  private started = false
  private cycleStartPending = true
  private nextSlot = 0
  private advanceGroup = 1
  /** Stamps for an advance on a unit already at 0: negative and decreasing, so the latest ability's sorts first (header). */
  private frontStamp = 0
  /** The advance group the current front stamp belongs to, and the order just before that ability's first such advance. */
  private frontGroup = 0
  private frontOrder: UnitId[] = []
  private turnSerial = 0
  private active: TurnInfo | undefined
  private extraQueue: UnitId[] = []
  private activeCancelled = false
  private readonly offTimelineTurns = new Map<UnitId, number>()
  private readonly gaugeHandlers = new Map<UnitId, GaugeChangeHandler>()

  constructor(options: { cycleRules?: CycleRules, bus?: EventBus<EngineEvents> } = {}) {
    this.cycleRules = options.cycleRules ?? MOC_CYCLES
    this.bus = options.bus ?? new EventBus<EngineEvents>()
    this.modifiers = new ModifierStore(this.bus, {
      now: () => this.elapsed,
      activeTurn: () => this.active,
    })
  }

  /** Elapsed action value since the battle began. */
  get now(): number {
    return this.elapsed
  }

  /** The cycle in progress. The first cycle is 1. */
  get cycle(): number {
    return this.currentCycle
  }

  get activeTurn(): TurnInfo | undefined {
    return this.active
  }

  /** Unit ids in the order they were added. */
  units(): UnitId[] {
    return [...this.unitMap.keys()]
  }

  has(id: UnitId): boolean {
    return this.unitMap.has(id)
  }

  addUnit(init: UnitInit): void {
    if (this.unitMap.has(init.id)) throw new Error(`Unit ${init.id} is already on the timeline`)
    if (!(init.baseSpd > 0)) throw new Error(`Unit ${init.id}: baseSpd must be positive, got ${init.baseSpd}`)
    const gauge = init.gauge ?? ACTION_GAUGE
    if (!(gauge >= 0)) throw new Error(`Unit ${init.id}: gauge must not be negative, got ${gauge}`)
    this.unitMap.set(init.id, {
      id: init.id,
      baseSpd: init.baseSpd,
      baseSpdFn: init.baseSpdFn,
      spdPct: init.spdPct ?? 0,
      spdFlat: init.spdFlat ?? 0,
      slot: this.nextSlot++,
      gauge,
      advancedStamp: 0,
      advancedFromAv: 0,
      turnsTaken: 0,
      suspended: false,
    })
    this.bus.emit('unitAdded', { unit: init.id, at: this.elapsed })
  }

  /** Takes a unit off the timeline (downed, or a summon that left) and drops the modifiers on it. */
  removeUnit(id: UnitId): void {
    this.unit(id)
    this.cancelExtraTurns(id)
    this.unitMap.delete(id)
    this.gaugeHandlers.delete(id)
    this.modifiers.removeAllOn(id)
    this.bus.emit('unitRemoved', { unit: id, at: this.elapsed })
  }

  spd(id: UnitId): number {
    const u = this.unit(id)
    const base = u.baseSpdFn === undefined ? u.baseSpd : u.baseSpdFn()
    const spd = base * (1 + u.spdPct + this.modifiers.spdPct(id)) + u.spdFlat + this.modifiers.spdFlat(id)
    if (!(spd > 0)) throw new Error(`Unit ${id} has non-positive SPD ${spd}`)
    return spd
  }

  gauge(id: UnitId): number {
    return this.unit(id).gauge
  }

  /** Action value until this unit's next turn, at its current SPD. Infinity for a suspended unit: it has no next turn. */
  av(id: UnitId): number {
    const u = this.unit(id)
    return u.suspended ? Infinity : u.gauge / this.spd(id)
  }

  /**
   * Takes a unit out of the order without removing it: it keeps its gauge, the gauge stops draining, and it takes no turn until
   * `resume`. `advance` and `delay` still apply to the frozen gauge. A unit that is already suspended is left alone (no event).
   * Extra turns granted to it are still taken (they never come from the gauge). For "will not enter her turn until Fever ends"
   * (Robin Summeretto) and a memosprite that appears on the order only later (the Summer Songbirds).
   */
  suspend(id: UnitId): void {
    const u = this.unit(id)
    if (u.suspended) return
    u.suspended = true
    this.bus.emit('unitSuspended', { unit: id, at: this.elapsed })
  }

  /**
   * Puts a suspended unit back in the order. It keeps its gauge unless `gauge` is given, which sets it (a full gauge for a unit
   * that "appears on the Action Order"). A unit that is not suspended is left alone, `gauge` ignored (no event).
   */
  resume(id: UnitId, options: { gauge?: number } = {}): void {
    const u = this.unit(id)
    if (!u.suspended) return
    if (options.gauge !== undefined) {
      if (!(options.gauge >= 0)) throw new Error(`resume gauge must not be negative, got ${options.gauge}`)
      u.gauge = options.gauge
      u.advancedStamp = 0
    }
    u.suspended = false
    this.bus.emit('unitResumed', { unit: id, at: this.elapsed, gauge: u.gauge })
  }

  isSuspended(id: UnitId): boolean {
    return this.unit(id).suspended
  }

  /**
   * Hands every later `advance` / `delay` on `id` to `handler` instead of changing its gauge, until cleared with `undefined` or the
   * unit leaves (local fork, 2026-12-08): the data's `RedirectActionDelayChange` / `LockActionDelayChange` on one unit, whose owner
   * decides where the change goes (another unit, a part of it, or nowhere). First user: Phainon's transformation (advances on him go
   * to the next countdown event; src/kits/phainon.ts). The handler may call `advance` / `delay` on other units; on `id` itself it
   * would call itself again.
   */
  setGaugeChangeHandler(id: UnitId, handler: GaugeChangeHandler | undefined): void {
    this.unit(id)
    if (handler === undefined) this.gaugeHandlers.delete(id)
    else this.gaugeHandlers.set(id, handler)
  }

  /** Action advance. `fraction` 0.25 is "advance action by 25%". */
  advance(id: UnitId, fraction: number): void {
    if (!(fraction >= 0)) throw new Error(`advance fraction must not be negative, got ${fraction}`)
    const u = this.unit(id)
    const handler = this.gaugeHandlers.get(id)
    if (handler !== undefined) return handler({ cause: 'advance', fraction })
    const before = u.gauge
    const avBefore = before > 0 ? this.av(id) : 0
    u.gauge = Math.max(0, before - fraction * ACTION_GAUGE)
    if (before > 0 && u.gauge === 0) {
      u.advancedStamp = this.advanceGroup
      u.advancedFromAv = avBefore
    } else if (before === 0 && fraction > 0) {
      // Already ready: to the front of the ready units (header). Units moved by the same ability share one stamp and keep the
      // order they had before it (EN1, ledger rows 20 / 23; review-engine-2026-12-07 TL-3), whatever order the kit loops in.
      if (this.frontGroup !== this.advanceGroup) {
        this.frontGroup = this.advanceGroup
        this.frontStamp -= 1
        this.frontOrder = this.order().map((o) => o.unit)
      }
      u.advancedStamp = this.frontStamp
      u.advancedFromAv = this.frontOrder.indexOf(id)
    }
    if (u.gauge !== before) this.bus.emit('gaugeChanged', { unit: id, before, after: u.gauge, cause: 'advance' })
  }

  /**
   * Starts a new advance group: advances after this call count as a later ability than those before it (see the tie rule at
   * the top). Battle calls it at the start of every action; each turn also starts one.
   */
  newAdvanceGroup(): void {
    this.advanceGroup++
  }

  /** Action delay. `fraction` 0.25 is "delay action by 25%". */
  delay(id: UnitId, fraction: number): void {
    if (!(fraction >= 0)) throw new Error(`delay fraction must not be negative, got ${fraction}`)
    const u = this.unit(id)
    const handler = this.gaugeHandlers.get(id)
    if (handler !== undefined) return handler({ cause: 'delay', fraction })
    const before = u.gauge
    u.gauge = before + fraction * ACTION_GAUGE
    if (u.gauge > 0) u.advancedStamp = 0
    if (u.gauge !== before) this.bus.emit('gaugeChanged', { unit: id, before, after: u.gauge, cause: 'delay' })
  }

  /** The upcoming order: who acts next first, with the action value each still has to wait. */
  order(): { unit: UnitId, av: number }[] {
    return [...this.unitMap.values()]
      .filter((u) => !u.suspended)
      .map((u) => ({ u, av: this.av(u.id) }))
      .sort((a, b) => compareOrder(a.u, a.av, b.u, b.av))
      .map(({ u, av }) => ({ unit: u.id, av }))
  }

  /** Elapsed action value at which the given cycle (the one in progress, or a later one) ends. */
  cycleEnd(cycle: number): number {
    return this.cycleRules.firstCycleAv + (cycle - 1) * this.cycleRules.laterCycleAv + this.cycleShift
  }

  /**
   * The cycle in progress starts over as a FIRST cycle: it now ends `firstCycleAv` (150 AV) from now, whatever cycle it is, and
   * every later boundary moves with it. Its number does not change and no cycle event is emitted. For a Memory of Chaos wave
   * change (Battle; seen in game, framework/validation/ledger.md row 41 in cycle 1 and row 48 in cycle 2: after the wave change
   * Rin, SPD 143 and not advanced, had two turns before the cycle marker, which needs more than 140 AV).
   */
  restartCycle(): void {
    const length = this.cycleRules.firstCycleAv
    this.cycleShift += this.elapsed + length - this.cycleEnd(this.currentCycle)
  }

  /**
   * Every unit's gauge back to full (10,000), as when it joined: no unit keeps an advance or a delay. Suspended units stay
   * suspended (with a full gauge). Extra turns already granted are kept. No event. For a Memory of Chaos wave change (Battle).
   * The units in `keep` are left as they are (Aha, `Battle`).
   */
  resetGauges(keep: Iterable<UnitId> = []): void {
    const kept = new Set(keep)
    for (const u of this.unitMap.values()) {
      if (kept.has(u.id)) continue
      u.gauge = ACTION_GAUGE
      u.advancedStamp = 0
    }
  }

  /** Advances to the next thing that happens: one unit's turn, or the end of the current cycle. */
  step(takeTurn?: TurnHandler): Step {
    if (!this.started) {
      this.started = true
      this.bus.emit('battleStart', { at: this.elapsed })
    }
    if (this.cycleStartPending) {
      this.cycleStartPending = false
      this.bus.emit('cycleStart', {
        cycle: this.currentCycle,
        startsAt: this.elapsed,
        endsAt: this.cycleEnd(this.currentCycle),
      })
    }

    // Extra turns come first: they belong right after the action that granted them.
    const queued = this.extraQueue.shift()
    if (queued !== undefined) return this.runTurn(queued, takeTurn, true)

    const next = this.order()[0]
    const boundary = this.cycleEnd(this.currentCycle)
    const turnAt = next === undefined ? Infinity : this.elapsed + next.av
    const missesCycle = CYCLE_INCLUSIVE ? turnAt > boundary + EPSILON : turnAt > boundary - EPSILON

    if (next === undefined || missesCycle) {
      this.drain(boundary - this.elapsed)
      this.elapsed = boundary
      const ended = { cycle: this.currentCycle, at: boundary }
      this.bus.emit('cycleEnd', ended)
      this.currentCycle += 1
      this.cycleStartPending = true
      return { kind: 'cycleEnd', ...ended }
    }

    this.drain(next.av)
    const u = this.unit(next.unit)
    u.gauge = 0
    return this.runTurn(u.id, takeTurn, false)
  }

  /**
   * An extra turn for `id`, taken right after the action in progress resolves (before the gauge moves again). The unit's
   * gauge is untouched. `id` may be a unit that is not on the timeline (a memosprite with no SPD, whose turns only ever
   * come this way). Extra turns queue in the order granted. See `EXTRA_TURN_TICKS_MODIFIERS`.
   */
  grantExtraTurn(id: UnitId): void {
    this.extraQueue.push(id)
  }

  /** Drops the extra turns queued for `id`, and the one in progress if it is `id`'s. For a unit that left the field. */
  cancelExtraTurns(id: UnitId): void {
    this.extraQueue = this.extraQueue.filter((x) => x !== id)
    if (this.active?.unit === id) this.activeCancelled = true
  }

  /** Extra turns waiting to be taken, in order. */
  pendingExtraTurns(): readonly UnitId[] {
    return this.extraQueue
  }

  private runTurn(id: UnitId, takeTurn: TurnHandler | undefined, extra: boolean): Step {
    const u = this.unitMap.get(id)
    let index: number
    if (u) index = ++u.turnsTaken
    else {
      index = (this.offTimelineTurns.get(id) ?? 0) + 1
      this.offTimelineTurns.set(id, index)
    }
    const turn: TurnInfo = {
      unit: id,
      serial: ++this.turnSerial,
      index,
      at: this.elapsed,
      cycle: this.currentCycle,
      ...(extra && { extra: true as const }),
    }
    this.active = turn
    this.activeCancelled = false
    const alive = () => (u ? this.unitMap.has(id) : !this.activeCancelled)
    const ticks = !extra || EXTRA_TURN_TICKS_MODIFIERS

    // Listeners first, countdown second: an effect that triggers "at the start of the turn" still
    // sees a modifier on its last turn. Same order at the end of the turn.
    this.advanceGroup++
    this.bus.emit('turnStart', turn)
    if (ticks) this.modifiers.tick(turn, 'turnStart')

    // Any of the above may have removed the unit (for example damage at turn start).
    if (alive()) {
      if (u && !extra) {
        u.gauge = ACTION_GAUGE
        u.advancedStamp = 0
      }
      takeTurn?.(turn, this)
    }
    if (alive()) {
      this.bus.emit('turnEnd', turn)
      if (ticks) this.modifiers.tick(turn, 'turnEnd')
    }

    this.active = undefined
    return { kind: 'turn', ...turn }
  }

  /** Runs until the given number of cycles have ended (or `stop` says so) and returns everything that happened, in order. */
  run(options: RunOptions): Step[] {
    const maxTurns = options.maxTurns ?? 10_000
    const steps: Step[] = []
    let turns = 0
    for (;;) {
      const step = this.step(options.takeTurn)
      steps.push(step)
      if (step.kind === 'cycleEnd' && step.cycle >= options.cycles) return steps
      if (options.stop?.()) return steps
      if (step.kind === 'turn' && ++turns > maxTurns) {
        throw new Error(`More than ${maxTurns} turns: something is advancing itself without end`)
      }
    }
  }

  private unit(id: UnitId): Unit {
    const u = this.unitMap.get(id)
    if (!u) throw new Error(`No unit ${id} on the timeline`)
    return u
  }

  /** Lets `av` action value pass: every gauge drains at its unit's current SPD. */
  private drain(av: number): void {
    if (av <= 0) return
    for (const u of this.unitMap.values()) {
      if (u.suspended) continue
      u.gauge = Math.max(0, u.gauge - av * this.spd(u.id))
    }
    this.elapsed += av
  }
}

function compareOrder(a: Unit, aAv: number, b: Unit, bAv: number): number {
  if (Math.abs(aAv - bAv) > EPSILON) return aAv - bAv
  if ((a.advancedStamp === 0) !== (b.advancedStamp === 0)) return a.advancedStamp === 0 ? 1 : -1
  if (a.advancedStamp !== b.advancedStamp) return a.advancedStamp - b.advancedStamp
  if (a.advancedStamp !== 0 && Math.abs(a.advancedFromAv - b.advancedFromAv) > EPSILON) return a.advancedFromAv - b.advancedFromAv
  return a.slot - b.slot
}
