import type { EngineEvents, EventBus, PlannedTarget, UnitId } from '../engine/events'
import type { AttackTarget, EnemyAttack } from '../enemy/profile'
import type { CombatantKind, Party } from './party'
import type { ActiveGlobalPassive } from './globalPassives'

/**
 * Death risk: the chance that the real, random enemy targeting downs an ally, on top of an expected-value run (framework ledger 68).
 *
 * The engine spreads every random-target enemy hit over the team by aggro share (DESIGN.md decision 4), so a low-HP ally is never
 * downed by one unlucky full hit and the run's "downed: none" is optimistic. This is a first-order Monte Carlo layer that does not
 * touch the engine's numbers:
 * 1. `DeathRiskRecorder` listens to one expected-value battle and keeps, in order: every enemy attack (`enemyAttackPlanned`: its
 *    shape and, per ally, what one hit of each kind would deal after DEF / RES / reductions), every heal (the amount asked for),
 *    every shield set or removed, HP lost outside enemy attacks (DoTs, retaliation, HP an ally spends) and memosprites joining.
 * 2. `simulateDeathRisk` replays that list `trials` times with a seeded RNG, drawing the real targets of each attack:
 *    - single: one ally by aggro (a forced target, taunt, while it stands);
 *    - blast: the main target by aggro, the allies next to it in the line (as it stands in that trial) take the adjacent hit;
 *    - sweep (`EnemyAttack.sweep`, the game's TargetSortByFormation): the `count` allies from that end of the line, the enemy's
 *      left being the team's LAST slots (seen in game, 2026-12-07: Rocking Rebel's "Starting from the leftmost target" opener hits
 *      slots 2, 3 and 4; framework ledger 68 / DR2);
 *    - bounce: each hit on its own, by aggro (option `bounce: 'uniform'`: every standing ally alike; see below);
 *    - AoE: every standing ally; `randomTargets` N: N different allies, uniformly; `mainMultiplier`: the main one by aggro.
 *    Damage goes through the trial's own shields (as `Party`: absorbed up to the largest, every shield loses the hit), then HP. An ally at
 *    0 HP is downed and drops out of every later draw; heals and shields on it are lost. Where the run allowed negative HP at that
 *    moment (`Party.allowNegativeHp`, a stage's `negative-hp`: AS 3023 node 2), DMG takes HP down to that floor (-100% Max HP) and downs
 *    no one, as in the engine; the fall at the start of an ally's third turn below 0 is not replayed (a trace note says so; review DR-1).
 *
 * Approximations (each reported with the result):
 * - The expected-value timeline and every action are kept as they were: a death, or an ally lower or higher on HP, changes nothing
 *   else (no lost turns, no energy from being hit, no HP-dependent kit effects, no "lowest HP ally" heal retargeted).
 * - Damage per hit is the expected-value run's at that moment (its buffs, its enemy DMG dealt); enemy hits do not crit (decision 8).
 * - HP lost outside enemy attacks (DoTs, chance-weighted) is applied as the run's expected amount.
 * - Redirects (Fu Xuan's Matrix) are replayed as the run had them at each attack (`PlannedTarget.redirects`: the share moves to the
 *   receiver, if it stands in that trial, before shields). Backups (Netherwing) and knockdown guards (Fu Xuan E2) are not: a run that
 *   used them says so.
 * - Global passives (local fork 2026-12-10, src/battle/globalPassives.ts): Mooncocoon is replayed (`DeathRiskTrace.mooncocoon`): in a
 *   trial the first ally character whose HP reaches 0 is held at the reading's HP, and so is every other one reaching 0 in the same step
 *   (one attack, or one HP loss outside an attack: "this action"); at the step's end each held one enters Mooncocoon, which a later heal
 *   or a new / larger Shield removes, and which downs it at its `downAtTurn`-th turn start (`turn` steps, recorded only with Mooncocoon
 *   on). Once per trial. Firewall does nothing here: the replay has no Crowd Control.
 *
 * Bounce targets: the datamine aims some enemy bounces at `TauntOrRandomEnemy` where single-target skills use `TauntOrAggroEnemy`
 * (e.g. Decaying Shadow's Liberation of the Golden Age), which reads as "uniform unless taunted". The engine spreads bounces by aggro;
 * the default here does the same, `bounce: 'uniform'` is the other reading. IN-GAME CHECK.
 */

/** A party member when the recording started or when it joined. */
export interface TraceUnit {
  unit: UnitId
  kind: CombatantKind
  maxHp: number
  hp: number
}

/** One enemy attack as the expected-value run saw it. */
export interface TraceAttack {
  type: 'attack'
  at: number
  cycle: number
  wave: number
  enemy: UnitId
  /** The stage's enemy key or the profile id. */
  enemyName: string
  attack: string
  target: AttackTarget
  hits: number
  randomTargets?: number
  sweep?: EnemyAttack['sweep']
  forced?: UnitId
  /** Negative HP allowed when it came (`Party.negativeHpAllowed`: the floor as a share of Max HP): its DMG downs no one. */
  negativeHpFloor?: number
  /** Allies that could be hit, left to right, with one hit's damage of each kind (`PlannedTarget`). */
  allies: (PlannedTarget & { maxHp: number })[]
}

export type TraceStep =
  | TraceAttack
  | ({ type: 'unit', at: number } & TraceUnit)
  /** HP lost outside an enemy attack, after shields (`hpLost`). */
  | { type: 'loss', at: number, unit: UnitId, amount: number, cause: 'damage' | 'consume', negativeHpFloor?: number }
  /** `amount`: the heal asked for (restored + overheal); `maxHp` at that moment. */
  | { type: 'heal', at: number, unit: UnitId, amount: number, maxHp: number }
  /** The value now under `key` (0: removed). */
  | { type: 'shield', at: number, unit: UnitId, key: string, amount: number }
  /** A character's turn starts (recorded only with `DeathRiskTrace.mooncocoon`: Mooncocoon counts them). */
  | { type: 'turn', at: number, unit: UnitId }

export interface DeathRiskTrace {
  units: TraceUnit[]
  steps: TraceStep[]
  /** Things the run did that the replay does not reproduce. */
  notes: string[]
  /** The run's Mooncocoon (a global passive), replayed per trial; absent when the run had none. */
  mooncocoon?: { hp: number, downAtTurn: number, memosprites: boolean, guard: string }
}

/** What the recorder needs from a battle (a `Battle` fits). */
export interface DeathRiskSource {
  timeline: { bus: EventBus<EngineEvents>, readonly now: number, readonly cycle: number }
  party: Party
  enemies: { readonly wave: number, known(id: UnitId): boolean, specOf(id: UnitId): { name: string } }
  /** The battle's global passives (`BattleSetup.globalPassives`); absent or empty: none. */
  readonly activeGlobalPassives?: readonly ActiveGlobalPassive[]
}

/** Attach before the battle runs (after it is built), read `trace()` after. */
export class DeathRiskRecorder {
  private readonly units: TraceUnit[]
  private readonly steps: TraceStep[] = []
  private readonly notes = new Set<string>()
  private inAttack = 0
  private readonly mooncocoon: DeathRiskTrace['mooncocoon']

  constructor(private readonly src: DeathRiskSource) {
    const { party, timeline } = src
    this.units = party.alive().map((id) => unitOf(party, id))
    const bus = timeline.bus
    const cocoon = src.activeGlobalPassives?.find((p) => p.effect === 'mooncocoon')
    if (cocoon !== undefined) {
      this.mooncocoon = { hp: cocoon.reading.hp!, downAtTurn: cocoon.reading.down_at_turn!, memosprites: cocoon.reading.memosprites === true, guard: `global.${cocoon.mazeBuff}.mooncocoon` }
      bus.on('turnStart', ({ unit }) => {
        if (party.has(unit)) this.steps.push({ type: 'turn', at: timeline.now, unit })
      }, { priority: 2000 })
    }
    const floor = (): { negativeHpFloor: number } | undefined => {
      const f = party.negativeHpAllowed()
      if (f === undefined) return undefined
      this.notes.add(`negative HP allowed (a negative-hp stage): DMG takes HP down to -${Math.round(f * 100)}% Max HP and downs no one in a trial, as in the run; the fall at the start of an ally's third turn below 0 is not replayed`)
      return { negativeHpFloor: f }
    }
    bus.on('enemyAttackPlanned', (e) => {
      this.inAttack += 1
      this.steps.push({
        type: 'attack',
        at: e.at,
        cycle: timeline.cycle,
        wave: src.enemies.wave,
        enemy: e.enemy,
        enemyName: src.enemies.known(e.enemy) ? src.enemies.specOf(e.enemy).name : e.enemy,
        attack: e.attack.id,
        target: e.attack.target,
        hits: e.attack.hits,
        ...(e.attack.randomTargets !== undefined && { randomTargets: e.attack.randomTargets }),
        ...(e.attack.sweep !== undefined && { sweep: e.attack.sweep }),
        ...(e.forced !== undefined && { forced: e.forced }),
        ...floor(),
        allies: e.allies.map((a) => ({ ...a, maxHp: party.get(a.unit).maxHp })),
      })
    })
    bus.on('enemyAttackDone', () => {
      this.inAttack = Math.max(0, this.inAttack - 1)
    })
    // HP lost inside an enemy attack is that attack's (the replay draws it); outside, it is replayed as it was.
    bus.on('hpLost', (e) => {
      if (this.inAttack > 0) return
      this.steps.push({ type: 'loss', at: timeline.now, unit: e.unit, amount: e.amount, cause: e.cause, ...(e.cause === 'damage' ? floor() : undefined) })
    })
    bus.on('healed', (e) => {
      this.steps.push({ type: 'heal', at: timeline.now, unit: e.unit, amount: e.amount + e.overheal, maxHp: party.get(e.unit).maxHp })
    })
    bus.on('shieldChanged', (e) => {
      this.steps.push({ type: 'shield', at: timeline.now, unit: e.unit, key: e.key, amount: e.amount })
    })
    bus.on('memospriteAdded', (e) => {
      this.steps.push({ type: 'unit', at: timeline.now, ...unitOf(party, e.unit) })
    })
    bus.on('hpBorne', () => this.notes.add('a backup (Netherwing) bore HP loss: not replayed'))
    bus.on('knockdownPrevented', (e) => {
      // Mooncocoon is replayed in each trial (the trace's `mooncocoon`); every other guard is not.
      if (e.by !== this.mooncocoon?.guard) this.notes.add('a knockdown guard (Fu Xuan E2) fired: not replayed, so a trial downs that ally')
    })
  }

  trace(): DeathRiskTrace {
    return {
      units: this.units.map((u) => ({ ...u })),
      steps: [...this.steps],
      notes: [...this.notes],
      ...(this.mooncocoon !== undefined && { mooncocoon: { ...this.mooncocoon } }),
    }
  }
}

function unitOf(party: Party, id: UnitId): TraceUnit {
  const m = party.get(id)
  return { unit: id, kind: m.kind, maxHp: m.maxHp, hp: m.hp }
}

// ---------------------------------------------------------------- the replay

export interface DeathRiskOptions {
  trials: number
  seed: number
  /** How each bounce hit picks its target: 'aggro' (default, as the engine) or 'uniform' (see the header). */
  bounce?: 'aggro' | 'uniform'
}

/** One enemy attack with what one hit deals to each ally (the recorded numbers, for checking against the game). */
export interface DeathRiskAttack {
  step: number
  at: number
  cycle: number
  wave: number
  enemyName: string
  attack: string
  /** The shape the replay used: the attack's target, or 'sweep'. */
  shape: AttackTarget | 'sweep'
  hits: number
  perHit: { unit: UnitId, aggro: number, main: number, adjacent: number, mainExtra: number }[]
}

export interface DeathRiskReport {
  trials: number
  seed: number
  bounce: 'aggro' | 'uniform'
  /** The share of trials in which no character was downed, with its 95% Wilson interval. Memosprites do not count. */
  noneDowned: { p: number, low: number, high: number }
  /** Per party member: the chance it was downed, and the mean of its lowest HP over the trials (0 when downed). */
  units: { unit: UnitId, kind: CombatantKind, maxHp: number, pDowned: number, meanLowestHp: number }[]
  /** Where downs happened: per (member, attack), the share of trials in which that attack downed it; most frequent first. */
  downs: { unit: UnitId, step: number, at: number, cycle: number, wave: number, enemyName: string, attack: string, p: number }[]
  attacks: DeathRiskAttack[]
  approximations: string[]
  notes: string[]
}

export const DEATH_RISK_APPROXIMATIONS: readonly string[] = [
  'the expected-value run\'s timeline and actions are kept: a downed ally still acts, and nothing reacts to who was really hit (energy from hits, HP-dependent effects, heal targets)',
  'damage per hit is the expected-value run\'s at that moment; enemy hits do not crit',
  'HP lost outside enemy attacks (DoTs) is applied as its expected amount',
]

const EPSILON = 1e-9

export function simulateDeathRisk(trace: DeathRiskTrace, options: DeathRiskOptions): DeathRiskReport {
  if (!(Number.isInteger(options.trials) && options.trials > 0)) throw new Error(`death risk: trials must be a positive whole number, got ${options.trials}`)
  const bounce = options.bounce ?? 'aggro'
  const rng = mulberry32(options.seed)
  const kinds = new Map<UnitId, CombatantKind>()
  const maxHps = new Map<UnitId, number>()
  for (const u of trace.units) {
    kinds.set(u.unit, u.kind)
    maxHps.set(u.unit, u.maxHp)
  }
  for (const s of trace.steps) {
    if (s.type === 'unit' && !kinds.has(s.unit)) {
      kinds.set(s.unit, s.kind)
      maxHps.set(s.unit, s.maxHp)
    }
  }
  const downedCount = new Map<UnitId, number>([...kinds.keys()].map((u) => [u, 0]))
  const lowestSum = new Map<UnitId, number>([...kinds.keys()].map((u) => [u, 0]))
  const downsAt = new Map<string, number>()
  let clean = 0

  for (let t = 0; t < options.trials; t++) {
    const trial = new Trial(trace.units, rng, bounce, trace.mooncocoon)
    trace.steps.forEach((step, index) => trial.apply(step, index))
    let anyCharacter = false
    for (const u of kinds.keys()) {
      if (trial.down.has(u)) {
        downedCount.set(u, downedCount.get(u)! + 1)
        if (kinds.get(u) === 'character') anyCharacter = true
      }
      lowestSum.set(u, lowestSum.get(u)! + (trial.lowest.get(u) ?? 0))
    }
    for (const [unit, step] of trial.downedBy) downsAt.set(`${step}|${unit}`, (downsAt.get(`${step}|${unit}`) ?? 0) + 1)
    if (!anyCharacter) clean += 1
  }

  const n = options.trials
  const downs = [...downsAt].map(([key, count]) => {
    const [stepText, unit] = key.split('|') as [string, UnitId]
    const step = Number(stepText)
    const s = trace.steps[step] as TraceAttack | Extract<TraceStep, { type: 'loss' | 'turn' }>
    const attack = s.type === 'attack' ? s : undefined
    return {
      unit,
      step,
      at: s.at,
      cycle: attack?.cycle ?? 0,
      wave: attack?.wave ?? 0,
      enemyName: attack?.enemyName ?? (s.type === 'turn' ? '(Mooncocoon ran out at its turn)' : '(HP loss outside an attack)'),
      attack: attack?.attack ?? (s.type === 'turn' ? 'mooncocoon' : s.type),
      p: count / n,
    }
  }).sort((a, b) => b.p - a.p || a.step - b.step)

  const attacks: DeathRiskAttack[] = []
  trace.steps.forEach((s, step) => {
    if (s.type !== 'attack') return
    attacks.push({
      step,
      at: s.at,
      cycle: s.cycle,
      wave: s.wave,
      enemyName: s.enemyName,
      attack: s.attack,
      shape: s.sweep !== undefined ? 'sweep' : s.target,
      hits: s.hits,
      perHit: s.allies.map((a) => ({ unit: a.unit, aggro: a.aggro, main: a.main, adjacent: a.adjacent, mainExtra: a.mainExtra })),
    })
  })

  return {
    trials: n,
    seed: options.seed,
    bounce,
    noneDowned: { p: clean / n, ...wilson(clean, n) },
    units: [...kinds.keys()].map((u) => ({
      unit: u,
      kind: kinds.get(u)!,
      maxHp: maxHps.get(u)!,
      pDowned: downedCount.get(u)! / n,
      meanLowestHp: lowestSum.get(u)! / n,
    })),
    downs,
    attacks,
    approximations: [...DEATH_RISK_APPROXIMATIONS],
    notes: [...trace.notes],
  }
}

/** One replay of the trace. */
class Trial {
  readonly hp = new Map<UnitId, number>()
  readonly maxHp = new Map<UnitId, number>()
  readonly lowest = new Map<UnitId, number>()
  readonly shields = new Map<UnitId, Map<string, number>>()
  readonly down = new Set<UnitId>()
  /** Each downed unit and the step that downed it. */
  readonly downedBy = new Map<UnitId, number>()

  readonly kinds = new Map<UnitId, CombatantKind>()
  /** Mooncocoon (`DeathRiskTrace.mooncocoon`): not spent yet; the units held in the step in progress; the units in it, with turns counted. */
  private cocoonArmed: boolean
  private readonly held = new Set<UnitId>()
  private readonly cocooned = new Map<UnitId, number>()

  constructor(
    units: readonly TraceUnit[],
    private readonly rng: () => number,
    private readonly bounce: 'aggro' | 'uniform',
    private readonly mooncocoon?: DeathRiskTrace['mooncocoon'],
  ) {
    this.cocoonArmed = mooncocoon !== undefined
    for (const u of units) this.join(u)
  }

  private join(u: TraceUnit): void {
    this.kinds.set(u.unit, u.kind)
    this.hp.set(u.unit, u.hp)
    this.maxHp.set(u.unit, u.maxHp)
    this.lowest.set(u.unit, Math.min(this.lowest.get(u.unit) ?? Infinity, u.hp))
    this.shields.set(u.unit, new Map())
    this.down.delete(u.unit)
    this.downedBy.delete(u.unit)
  }

  private up(unit: UnitId): boolean {
    return this.hp.has(unit) && !this.down.has(unit)
  }

  apply(step: TraceStep, index: number): void {
    this.step(step, index)
    // The step was one action: the allies held in it enter Mooncocoon now ("after the action").
    for (const u of this.held) if (this.up(u)) this.cocooned.set(u, 0)
    this.held.clear()
  }

  private step(step: TraceStep, index: number): void {
    switch (step.type) {
      case 'unit':
        this.join(step)
        return
      case 'heal': {
        if (!this.up(step.unit)) return
        this.maxHp.set(step.unit, step.maxHp)
        const before = this.hp.get(step.unit)!
        this.hp.set(step.unit, Math.min(step.maxHp, before + step.amount))
        if (this.hp.get(step.unit)! > before) this.cocooned.delete(step.unit)
        return
      }
      case 'shield': {
        if (!this.up(step.unit)) return
        const before = this.shields.get(step.unit)!.get(step.key) ?? 0
        if (step.amount > EPSILON) this.shields.get(step.unit)!.set(step.key, step.amount)
        else this.shields.get(step.unit)!.delete(step.key)
        // A new or larger Shield (`shieldGranted`) removes Mooncocoon.
        if (step.amount > before + EPSILON) this.cocooned.delete(step.unit)
        return
      }
      case 'turn': {
        const seen = this.cocooned.get(step.unit)
        if (seen === undefined || !this.up(step.unit)) return
        if (seen + 1 < this.mooncocoon!.downAtTurn) this.cocooned.set(step.unit, seen + 1)
        else {
          this.cocooned.delete(step.unit)
          this.setHp(step.unit, 0, index, undefined, false)
        }
        return
      }
      case 'loss':
        if (!this.up(step.unit)) return
        if (step.cause === 'consume') {
          // HP an ally spends on itself stops at 1 HP (`Party.consumeHp`).
          const hp = this.hp.get(step.unit)!
          this.setHp(step.unit, Math.max(Math.min(1, hp), hp - step.amount), index)
        } else this.setHp(step.unit, this.hp.get(step.unit)! - step.amount, index, step.negativeHpFloor)
        return
      case 'attack':
        this.attack(step, index)
    }
  }

  private attack(a: TraceAttack, index: number): void {
    for (const t of a.allies) if (this.up(t.unit)) this.maxHp.set(t.unit, t.maxHp)
    const standing = (): (PlannedTarget & { maxHp: number })[] => a.allies.filter((t) => this.up(t.unit))
    const live = standing()
    if (live.length === 0) return
    const pick = (pool: readonly PlannedTarget[], byAggro = true): PlannedTarget => {
      const forced = a.forced !== undefined ? pool.find((t) => t.unit === a.forced) : undefined
      if (forced !== undefined) return forced
      return byAggro ? weighted(pool, (t) => t.aggro, this.rng) : pool[Math.floor(this.rng() * pool.length)]!
    }
    if (a.target === 'bounce') {
      // Each hit picks among the allies still standing (a hit can down an ally before the next one is aimed).
      const whole = Math.floor(a.hits)
      const hits = whole + (this.rng() < a.hits - whole ? 1 : 0)
      for (let h = 0; h < hits; h++) {
        const pool = standing()
        if (pool.length === 0) return
        const t = pick(pool, this.bounce === 'aggro')
        this.take(a, t.unit, t.main, index)
      }
      return
    }
    // Every other shape: all targets are chosen first, then the hits land (as the engine does: one hit does not change another's target).
    const dealt: [UnitId, number][] = []
    if (a.sweep !== undefined) {
      // The text's left / right are the enemy's: its leftmost target is the team's last slot (DR2, seen in game).
      const ends = a.sweep.from === 'left' ? live.slice(Math.max(0, live.length - a.sweep.count)) : live.slice(0, a.sweep.count)
      for (const t of ends) dealt.push([t.unit, t.main])
    } else if (a.target === 'single') {
      const t = pick(live)
      dealt.push([t.unit, t.main])
    } else if (a.target === 'blast') {
      const t = pick(live)
      const i = live.indexOf(t as PlannedTarget & { maxHp: number })
      dealt.push([t.unit, t.main])
      for (const side of [live[i - 1], live[i + 1]]) if (side !== undefined) dealt.push([side.unit, side.adjacent])
    } else if (a.target === 'aoe') {
      const hit = a.randomTargets !== undefined ? sample(live, Math.min(live.length, Math.round(a.randomTargets)), this.rng) : [...live]
      // An AoE with a main target (`mainMultiplier`): that one, by aggro, takes the larger hit (one hit, so its shields see it once).
      const main = live.some((t) => t.mainExtra > 0) ? pick(live) : undefined
      if (main !== undefined && !hit.includes(main as PlannedTarget & { maxHp: number })) hit.push(main as PlannedTarget & { maxHp: number })
      for (const t of hit) dealt.push([t.unit, t.main + (t === main ? t.mainExtra : 0)])
    }
    for (const [unit, amount] of dealt) this.take(a, unit, amount, index)
  }

  /** A hit from an attack: redirect rules move their share to their receiver first (as `Party.takeDamage`), then `hit`. */
  private take(a: TraceAttack, unit: UnitId, amount: number, index: number): void {
    let own = amount
    for (const r of a.allies.find((t) => t.unit === unit)?.redirects ?? []) {
      if (!this.up(r.to)) continue
      const moved = own * r.share
      own -= moved
      this.hit(r.to, moved * r.factor, index, a.negativeHpFloor)
    }
    this.hit(unit, own, index, a.negativeHpFloor)
  }

  /** A hit: the shields absorb up to the largest and every shield loses the amount (as `Party`), the rest comes off HP. */
  private hit(unit: UnitId, amount: number, index: number, negativeHpFloor?: number): void {
    if (!this.up(unit) || !(amount > 0)) return
    const shields = this.shields.get(unit)!
    const absorbed = Math.min(amount, Math.max(0, ...shields.values()))
    for (const [key, value] of [...shields]) {
      if (value - amount > EPSILON) shields.set(key, value - amount)
      else shields.delete(key)
    }
    this.setHp(unit, this.hp.get(unit)! - (amount - absorbed), index, negativeHpFloor)
  }

  /** `negativeHpFloor`: negative HP allowed (to -that x Max HP), so no down (the engine's `Party.takeDamage` under `allowNegativeHp`). */
  private setHp(unit: UnitId, hp: number, index: number, negativeHpFloor?: number, guarded = true): void {
    if (negativeHpFloor !== undefined) {
      const next = Math.max(hp, -negativeHpFloor * this.maxHp.get(unit)!)
      this.hp.set(unit, next)
      this.lowest.set(unit, Math.min(this.lowest.get(unit) ?? Infinity, next))
      return
    }
    let next = hp <= EPSILON ? 0 : hp
    // Mooncocoon's hold (src/battle/globalPassives.ts): the first ally to reach 0 HP, and every other one in the same step.
    const m = this.mooncocoon
    if (next === 0 && guarded && m !== undefined && !this.down.has(unit) && (this.kinds.get(unit) === 'character' || m.memosprites) && (this.cocoonArmed || this.held.size > 0)) {
      this.cocoonArmed = false
      this.held.add(unit)
      next = m.hp
    }
    this.hp.set(unit, next)
    this.lowest.set(unit, Math.min(this.lowest.get(unit) ?? Infinity, next))
    if (next === 0 && !this.down.has(unit)) {
      this.down.add(unit)
      this.downedBy.set(unit, index)
      this.shields.get(unit)!.clear()
    }
  }
}

/** One item, with chance proportional to its weight (all weights 0: uniformly). */
function weighted<T>(items: readonly T[], weight: (item: T) => number, rng: () => number): T {
  const total = items.reduce((s, item) => s + Math.max(0, weight(item)), 0)
  if (!(total > 0)) return items[Math.floor(rng() * items.length)]!
  let r = rng() * total
  for (const item of items) {
    r -= Math.max(0, weight(item))
    if (r < 0) return item
  }
  return items[items.length - 1]!
}

/** `k` different items, uniformly (partial Fisher-Yates), in their original order. */
function sample<T>(items: readonly T[], k: number, rng: () => number): T[] {
  const idx = items.map((_, i) => i)
  for (let i = 0; i < k; i++) {
    const j = i + Math.floor(rng() * (idx.length - i))
    ;[idx[i], idx[j]] = [idx[j]!, idx[i]!]
  }
  return idx.slice(0, k).sort((x, y) => x - y).map((i) => items[i]!)
}

/** 95% Wilson score interval for `k` successes in `n` trials. */
export function wilson(k: number, n: number): { low: number, high: number } {
  const z = 1.959963984540054
  const p = k / n
  const denom = 1 + (z * z) / n
  const centre = (p + (z * z) / (2 * n)) / denom
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) }
}

/** A small seeded generator (mulberry32): the same seed gives the same trials. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
