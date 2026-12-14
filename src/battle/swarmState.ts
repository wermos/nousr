import type { UnitId } from '../engine/events'
import { ACTION_GAUGE } from '../engine/timeline'
import type { EnemyAttack } from '../enemy/profile'
import type { InjectedBuff } from '../kernel/types'
import type { EnemyInteraction, SwarmState } from '../stage/interactions'
import type { Battle } from './battle'

const SPD_ID = 'swarm-state-spd'
const SUMMON_SPD_ID = 'swarm-state-summon-spd'

/** A holder's run. */
interface SwarmRun {
  def: SwarmState
  active: boolean
  /** The character the player picked (the Nemesis holder) while the state holds. */
  nemesis: UnitId | undefined
  /** Its summons' attacks counted toward its counter attack. */
  count: number
  /** DMG taken up after the state's end, until its Weakness Break ends. */
  exposed: boolean
  /** Its own recoverable HP (Whirling Carapace). */
  carapace: number
}

/**
 * A summoned swarm state with a player pick (local fork 2026-12-14, framework job moc1037-gaps: MoC 1037 Node 1's Harbinger of Death
 * "Gene Duplication", Monster_W3_Sam_01_Ability.json; decode-n1.md sections 2a-2g). Engine:
 * - its `skill` (the summons come by its `skill-summons`) starts the state: SPD +`spdPct`; the Nemesis holder is picked: the player's
 *   pick `Battle.picks[def.pick]` (scenario `teams[].picks`, local fork 2026-12-15, job nemesis-pick) when that character is standing,
 *   else the first standing character (the auto battle's HighWEDO_DamageCarry, read as the team's first slot; IN-GAME CHECK H37-1), gains Break Effect
 *   +`nemesis.breakEffect` and acts at once (SetActionDelay 0); the summons are on the line (selectable) only during actions of the
 *   holder (or its memosprite), target the holder with their single-target attacks, and the holder's own single-target / blast
 *   attacks go to the other allies;
 * - each summon attack adds 1 to its counter (from `counter.start`); at `counter.max` it acts at once with `counter.attack`, which
 *   sets the counter to 0; its own attacks in `extraHits` deal one more hit per summon standing;
 * - `summonSpd.attack` gives each summon +`summonSpd.flat` SPD for its `turns` turns;
 * - every summon defeated: the state ends (SPD, Nemesis gone, its recoverable HP cleared), its DMG taken +`end.dmgTaken` until its Weakness
 *   Break ends, a Weakness Break if it is not broken, delayed `end.delay` x a gauge, its turns from its opening again (a new state);
 * - `carapace`: per ally attack on it, up to `perAttack` x its Max HP of the HP lost stays recoverable (at most `cap` x Max HP);
 *   `healOn` heals min(that, `healCap` x Max HP) at its start.
 * Player play (an assumption, not game data; IN-GAME CHECK H37-6): in the holder's actions its single-target / blast attacks aim at the
 * standing summon with the least HP (a mechanic-set primary-target override for that action, unless a policy rule set one), since
 * defeating every summon is what ends the state; the stage's sticky default (the boss, highest rank) would never pick them.
 */
export class SwarmStateRules {
  private readonly runs = new Map<UnitId, SwarmRun>()
  /** Per holder: HP lost to the ally action in progress (Whirling Carapace). */
  private readonly lostNow = new Map<UnitId, number>()
  /** The summon this rule made the primary target for the holder's action in progress (cleared at its end). */
  private aimed: UnitId | undefined
  /** Every state start / counter attack / end (for reports and tests). */
  readonly log: { enemy: UnitId, at: number, event: 'start' | 'counter' | 'end' | 'tide-heal', value?: number | string }[] = []

  constructor(
    private readonly battle: Battle,
    private readonly defsOf: (enemy: UnitId) => readonly EnemyInteraction[],
    private readonly forceBreak: (enemy: UnitId) => boolean,
  ) {
    const { timeline, enemies, party } = battle
    const bus = timeline.bus
    bus.on('enemyAction', ({ enemy, attack }) => {
      const def = this.defOf(enemy)
      if (def === undefined) return
      const run = this.run(enemy, def)
      // Primordial Tide: the Carapace heal at its start.
      if (attack === def.carapace.healOn && run.carapace > 0) {
        const amount = Math.min(run.carapace, def.carapace.healCap * enemies.maxHp(enemy))
        run.carapace -= amount
        enemies.heal(enemy, amount)
        this.log.push({ enemy, at: timeline.now, event: 'tide-heal', value: amount })
      }
      if (attack === def.counter.attack) run.count = 0
      if (attack === def.skill) this.start(enemy, def)
      if (run.active && attack === def.summonSpd.attack) {
        for (const id of this.summonsOf(enemy, def)) {
          timeline.modifiers.apply({ id: `${SUMMON_SPD_ID}:${enemy}`, target: id, source: enemy, spdFlat: def.summonSpd.flat, duration: { turns: def.summonSpd.turns, tick: 'turnEnd' } })
        }
      }
    })
    bus.on('enemyAttackDone', ({ enemy }) => {
      // A summon's attack: the counter.
      const owner = enemies.summonerOf(enemy)
      if (owner === undefined) return
      const odef = this.defOf(owner)
      const run = this.runs.get(owner)
      if (odef === undefined || run?.active !== true || enemies.specOf(enemy).name !== odef.summon || !enemies.has(enemy)) return
      run.count = Math.min(odef.counter.max, run.count + 1)
      if (run.count >= odef.counter.max) this.counterAttack(owner, odef)
    })
    bus.on('enemyDefeated', ({ enemy }) => {
      const run = this.runs.get(enemy)
      if (run !== undefined) {
        this.endNemesis(enemy, run)
        this.runs.delete(enemy)
        return
      }
      const owner = enemies.summonerOf(enemy)
      if (owner === undefined || !enemies.has(owner)) return
      const def = this.defOf(owner)
      const orun = this.runs.get(owner)
      if (def !== undefined && orun?.active === true && enemies.specOf(enemy).name === def.summon && this.summonsOf(owner, def).length === 0) this.end(owner, def, orun)
    })
    bus.on('toughnessRecovered', ({ enemy }) => {
      const run = this.runs.get(enemy)
      if (run !== undefined) run.exposed = false
    })
    // Selectable only during the Nemesis holder's actions (MMonster_W3_Sam_01_EnhanceEffectMinion on TurnPhase1Begin / AllowAction /
    // UltraSkillPrepare / InsertAbilityStart).
    bus.on('actionStarted', ({ actor, owner }) => {
      this.select(owner ?? actor)
      this.lostNow.clear()
    })
    bus.on('elationSkillStarted', () => this.select(undefined))
    bus.on('damageDealt', ({ enemy, damage, kind, ability }) => {
      if (kind !== undefined || ability === 'DOT') return
      const def = this.defOf(enemy)
      if (def === undefined) return
      this.run(enemy, def)
      this.lostNow.set(enemy, (this.lostNow.get(enemy) ?? 0) + damage)
    })
    bus.on('actionUsed', () => {
      this.unaim()
      for (const [holder, lost] of this.lostNow) {
        const run = this.runs.get(holder)
        if (run === undefined || !enemies.has(holder) || !(lost > 0)) continue
        const max = enemies.maxHp(holder)
        const room = Math.max(0, max - enemies.hp(holder))
        run.carapace = Math.min(run.def.carapace.cap * max, room, run.carapace + Math.min(run.def.carapace.perAttack * max, lost))
      }
      this.lostNow.clear()
    })
    bus.on('unitDowned', ({ unit }) => {
      for (const [holder, run] of this.runs) {
        if (run.nemesis !== unit) continue
        // The pick is gone with its holder: the summons fall back to aggro and stay off the line.
        run.nemesis = undefined
        for (const id of this.summonsOf(holder, run.def)) enemies.setForcedTarget(id, undefined)
        enemies.setAvoidedTarget(holder, undefined)
      }
    })
    enemies.addAttackScaler((enemy, attack) => this.scaled(enemy, attack))
    void party
  }

  /** Whether `enemy` is in its swarm state, for reports and tests. */
  isActive(enemy: UnitId): boolean {
    return this.runs.get(enemy)?.active === true
  }

  /** The Nemesis holder of `enemy`'s state (undefined: none), for reports and tests. */
  nemesisOf(enemy: UnitId): UnitId | undefined {
    return this.runs.get(enemy)?.nemesis
  }

  /** `enemy`'s counter, for reports and tests. */
  countOf(enemy: UnitId): number {
    return this.runs.get(enemy)?.count ?? 0
  }

  /** `enemy`'s recoverable HP (Whirling Carapace), for reports and tests. */
  carapaceOf(enemy: UnitId): number {
    return this.runs.get(enemy)?.carapace ?? 0
  }

  /** Kernel buffs for an attacker's hits: the Nemesis holder's Break Effect (its memosprite's hits too). */
  attackerBuffs(attacker: UnitId): InjectedBuff[] {
    const who = this.battle.ownerOf(attacker) ?? attacker
    const out: InjectedBuff[] = []
    for (const run of this.runs.values()) {
      if (run.active && run.nemesis === who && run.def.nemesis.breakEffect > 0) out.push({ stat: 'BREAK_EFFECT', value: run.def.nemesis.breakEffect, target: 'self', label: 'Nemesis (enemy pick: Break Effect)' })
    }
    return out
  }

  /** Kernel buffs for hits on `enemy`: DMG taken up after its state ended, until its Weakness Break ends. */
  enemyBuffs(enemy: UnitId): InjectedBuff[] {
    const run = this.runs.get(enemy)
    return run?.exposed === true && run.def.end.dmgTaken > 0 ? [{ stat: 'VULNERABILITY', value: run.def.end.dmgTaken, target: 'team', label: 'Swarm state ended (DMG taken)' }] : []
  }

  private defOf(enemy: UnitId): SwarmState | undefined {
    if (!this.battle.enemies.known(enemy)) return undefined
    return this.defsOf(enemy).find((x): x is SwarmState => x.kind === 'swarm-state')
  }

  private run(enemy: UnitId, def: SwarmState): SwarmRun {
    let run = this.runs.get(enemy)
    if (run === undefined) this.runs.set(enemy, (run = { def, active: false, nemesis: undefined, count: 0, exposed: false, carapace: 0 }))
    return run
  }

  private summonsOf(enemy: UnitId, def: SwarmState): UnitId[] {
    const { enemies } = this.battle
    return [...enemies.ids, ...enemies.offLineStanding()].filter((id) => enemies.has(id) && enemies.summonerOf(id) === enemy && enemies.specOf(id).name === def.summon)
  }

  private start(enemy: UnitId, def: SwarmState): void {
    const { timeline, party, enemies } = this.battle
    if (!enemies.has(enemy)) return
    const run = this.run(enemy, def)
    run.active = true
    run.count = def.counter.start
    if (def.spdPct > 0) timeline.modifiers.apply({ id: SPD_ID, target: enemy, source: enemy, spdPct: def.spdPct })
    const pick = this.pickFor(enemy, def)
    run.nemesis = pick
    this.log.push({ enemy, at: timeline.now, event: 'start', ...(pick !== undefined && { value: pick }) })
    for (const id of this.summonsOf(enemy, def)) {
      enemies.setOffLine(id, true)
      if (pick !== undefined) enemies.setForcedTarget(id, pick)
    }
    if (pick === undefined) return
    enemies.setAvoidedTarget(enemy, pick)
    const gauge = timeline.gauge(pick)
    if (gauge > 0 && !timeline.isSuspended(pick)) timeline.advance(pick, gauge / ACTION_GAUGE)
  }

  /**
   * The Nemesis holder at a state start: the scenario's player pick (`Battle.picks[def.pick]`, a member key) when that character is
   * standing; else (no pick given, or the picked one is downed) the first standing character, today's rule (IN-GAME CHECK H37-1).
   * A fallback from a given pick is said in the run's warnings (`player-pick-fallback`, with a count).
   */
  private pickFor(enemy: UnitId, def: SwarmState): UnitId | undefined {
    const { party, timeline } = this.battle
    const characters = party.standing().filter((u) => party.get(u).kind === 'character')
    const asked = this.battle.picks[def.pick]
    if (asked === undefined || characters.includes(asked)) return asked ?? characters[0]
    const fallback = characters[0]
    this.fallbacks += 1
    this.firstFallback ??= timeline.now
    this.battle.warn({
      severity: 'warning',
      code: 'player-pick-fallback',
      message: `Player pick "${def.pick}": "${asked}" could not be picked (downed, or not targetable: e.g. off the field in Phainon's Transcendence) when ${this.battle.enemies.specOf(enemy).name} started its swarm state, so ` +
        `${fallback !== undefined ? `the first standing character "${fallback}"` : 'no one (no character standing)'} took it (the default rule). ` +
        `First at AV ${this.firstFallback.toFixed(1)}; ${this.fallbacks} time${this.fallbacks === 1 ? '' : 's'} in this battle.`,
    })
    return fallback
  }

  /** Starts at which a given player pick was not standing (`pickFor`), and the first one's action value. */
  private fallbacks = 0
  private firstFallback: number | undefined

  private select(actor: UnitId | undefined): void {
    const { enemies } = this.battle
    for (const [holder, run] of this.runs) {
      if (!run.active) continue
      const on = actor !== undefined && run.nemesis !== undefined && actor === run.nemesis
      for (const id of this.summonsOf(holder, run.def)) enemies.setOffLine(id, !on)
      if (on && enemies.primaryOverride === undefined) {
        const standing = this.summonsOf(holder, run.def).filter((id) => enemies.has(id))
        const pick = standing.sort((a, b) => enemies.hp(a) - enemies.hp(b))[0]
        if (pick !== undefined) {
          enemies.setPrimaryOverride(pick)
          this.aimed = pick
        }
      }
    }
    if (actor === undefined) this.unaim()
  }

  /** The holder's action is over: the summon it aimed at is no longer the primary target (a policy rule's own override stays). */
  private unaim(): void {
    const { enemies } = this.battle
    if (this.aimed !== undefined && enemies.primaryOverride === this.aimed) enemies.setPrimaryOverride(undefined)
    this.aimed = undefined
  }

  private counterAttack(enemy: UnitId, def: SwarmState): void {
    const { enemies, timeline } = this.battle
    if (!enemies.has(enemy)) return
    // Mortal Instinct: SetActionDelay 0, AIFlag 7 (Skill05 alone), then AIFlag 5 (Skill01 next): the pattern from its counter attack's
    // successor in the pattern.
    const pattern = enemies.patternIdsOf(enemy)
    const next = pattern.indexOf('skill01')
    enemies.jumpRotation(enemy, [def.counter.attack], next >= 0 ? next : 0)
    this.log.push({ enemy, at: timeline.now, event: 'counter' })
    const gauge = timeline.gauge(enemy)
    if (gauge > 0 && !timeline.isSuspended(enemy)) timeline.advance(enemy, gauge / ACTION_GAUGE)
  }

  private endNemesis(enemy: UnitId, run: SwarmRun): void {
    const { enemies } = this.battle
    for (const id of this.summonsOf(enemy, run.def)) { enemies.setForcedTarget(id, undefined); enemies.setOffLine(id, false) }
    if (enemies.known(enemy) && enemies.has(enemy)) enemies.setAvoidedTarget(enemy, undefined)
    run.nemesis = undefined
  }

  private end(enemy: UnitId, def: SwarmState, run: SwarmRun): void {
    const { timeline, enemies } = this.battle
    this.endNemesis(enemy, run)
    run.active = false
    run.count = 0
    run.carapace = 0
    timeline.modifiers.remove(enemy, SPD_ID)
    this.log.push({ enemy, at: timeline.now, event: 'end' })
    run.exposed = def.end.dmgTaken > 0
    if (!enemies.isBroken(enemy)) this.forceBreak(enemy)
    if (def.end.delay > 0 && timeline.has(enemy) && !timeline.isSuspended(enemy)) timeline.delay(enemy, def.end.delay)
    // AIFlag 1: its opening again (Skill01Pre, then a new Gene Duplication).
    enemies.setRotation(enemy, undefined)
  }

  /** Its attacks in `extraHits` deal one more hit per summon standing while the state holds. */
  private scaled(enemy: UnitId, attack: EnemyAttack): EnemyAttack {
    const def = this.defOf(enemy)
    const run = this.runs.get(enemy)
    if (def === undefined || run?.active !== true) return attack
    const extra = def.extraHits.find((x) => x.attack === attack.id)
    const n = this.summonsOf(enemy, def).length
    if (extra === undefined || n === 0) return attack
    return { ...attack, multiplier: attack.multiplier + n * extra.multiplier, adjacentMultiplier: attack.adjacentMultiplier + n * extra.adjacent }
  }
}
