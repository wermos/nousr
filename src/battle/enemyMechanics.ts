import type { UnitId } from '../engine/events'
import { ACTION_GAUGE } from '../engine/timeline'
import type { InjectedBuff } from '../kernel/types'
import type { Element } from '../scenario/types'
import type { ChargeState, ImmunityFromSummons, LinkedSummons, NegativeHp, PartBroken, PhaseSummons, Retaliation, SkillSummons, SummonDefeated, SummonTimer, SuperArmor, TallyState, WeaknessFromSummons } from '../stage/interactions'
import type { Battle } from './battle'
import { BREAK_BASE_DELAY } from './enemies'
import type { EnemyAttack } from '../enemy/profile'

/**
 * How far below 0 an ally's HP can go under a `negative-hp` interaction, as a share of its Max HP. The data names no floor (the game's
 * EnableNegativeHP); -100% is a reading (IN-GAME CHECK: the lowest negative HP an ally shows in the Guide of Withering and Decay fight).
 */
export const NEGATIVE_HP_FLOOR = 1

/** A `TallyState` enemy's run: in the state or not, its tally, and the turns its exit debuff has left (0: none). */
interface TallyRun {
  def: TallyState
  inState: boolean
  tally: number
  debuffTurns: number
}

/** A `ChargeState` enemy's run: charging (gauge), in the state (counter), or spent (broken, waiting for the break to end). */
interface ChargeRun {
  def: ChargeState
  mode: 'charging' | 'state' | 'spent'
  /** 0 to 1, while charging. */
  gauge: number
  /** The DMG reduction and Toughness Protection stand. */
  protections: boolean
  /** In the state: what is left of the counter. */
  counter: number
  /** The gauge is full: the state comes after the action. */
  pendingState: boolean
  /** The counter reached 0: the break comes at the end of the attack (or after the action). */
  pendingBreak: boolean
  /** The state ended in a break: the HP loss comes after the action. */
  pendingEmpty: boolean
}

/**
 * Runs a stage's enemy-side mechanics (src/stage/interactions.ts; local fork, 2026-12-05) that live outside `Enemies`: summon timers,
 * a summon's defeat costing its summoner Toughness or HP, super armor, a barrier's timer, linked summons (on the field from the start,
 * sharing HP), a part's break costing its summoner, Weakness lent by broken summons, and charge states. Generic: everything comes
 * from the enemies' `interactions` (data). The battle creates it for a stage whose enemies have any (`EnemyMechanics.needed`).
 *
 * Readings (each an IN-GAME CHECK, docs/in-game-checks.md "Enemy mechanics"):
 * - A break by Toughness loss that no attack caused (a summon's defeat or break, a charge state's end) is a Weakness Break with the
 *   base 25% delay, no Break DMG and no element effect (the game's `DamageStance ... TriggerCountDown` from the enemy itself); it is
 *   a `weaknessBroken` event with the enemy as its own attacker and element 'none', so whatever reacts to a break (Apocalyptic
 *   Shadow's Steadfast Safeguard) reacts.
 * - Super armor's break self-damage is HP loss of the stated share of its current Max HP, through Voracity Corrosion if it has it.
 * - A summon defeated by damage counts; one that left because its summoner changed phase or fell does not (`enemyDefeated.forced`).
 * - A tally state counts once per `Battle.attack` call that dealt (kernel-priced) DMG to the enemy, at the chance the call hit it; a
 *   call with an Elation DMG hit on it counts as Elation. Flat / True DMG and DoTs do not count. Its exit is resolved at the end of the
 *   attack that fills it (the game's MonsterChangeState insert).
 * - A charge state's gauge counts every HP loss of a party unit (memosprites too; the game's "TeamLight" HP change) as the party
 *   books it (never more than the unit had). Its counter counts the DMG as dealt (after the enemy's own reductions) to it and its
 *   linked summons, Break DMG included.
 */
export class EnemyMechanics {
  /** Summons defeated (by damage) per summoner since its barrier timer's last turn. */
  private readonly charge = new Map<UnitId, number>()
  private readonly charges = new Map<UnitId, ChargeRun>()
  /** Summons Weakness Broken now whose Weakness their summoner (`WeaknessFromSummons`) lends to the others. */
  private readonly lending = new Set<UnitId>()
  /** Summons broken because their summoner was (`SuperArmor.followsSummoner`): their break ends with the summoner's. */
  private readonly following = new Set<UnitId>()
  /** Enemies with a `TallyState`, and the attack in progress's hits on those in the state (chance, with Elation DMG). */
  private readonly tallies = new Map<UnitId, TallyRun>()
  private tallyHits = new Map<UnitId, { chance: number, elation: boolean }>()
  /** Per summoner with `PhaseSummons`: the summons it brought that way (`replace` sends them away). */
  private readonly phaseSummoned = new Map<UnitId, UnitId[]>()
  /** Per summoner and attack id with `SkillSummons`: the summons that attack brought last (`replace` sends them away). */
  private readonly skillSummoned = new Map<string, UnitId[]>()
  /** Parts broken in the action in progress: their summoner pays after it (`PartBroken`). */
  private partBreaks: { part: UnitId, owner: UnitId, def: PartBroken }[] = []

  /** Whether any enemy the stage can field has an interaction this class or `Enemies` runs. */
  static needed(battle: Battle): boolean {
    return battle.enemies.anySpec((s) => (s.interactions?.length ?? 0) > 0)
  }

  constructor(private readonly battle: Battle) {
    const { timeline, enemies } = battle
    const bus = timeline.bus
    for (const id of [...enemies.ids]) this.appeared(id)
    bus.on('waveStarted', ({ enemies: added }) => { for (const id of added) this.appeared(id) })
    bus.on('enemyDefeated', ({ enemy, forced }) => {
      if (timeline.has(this.timerId(enemy))) timeline.suspend(this.timerId(enemy))
      const barrierTimer = this.barrierTimers.get(enemy)
      if (barrierTimer !== undefined && timeline.has(barrierTimer)) timeline.suspend(barrierTimer)
      this.charges.delete(enemy)
      if (this.tallies.delete(enemy)) {
        const summoner = enemies.summonerOf(enemy)
        if (summoner !== undefined) this.refreshImmunity(summoner)
      }
      this.lending.delete(enemy)
      this.following.delete(enemy)
      if (forced === true) return
      const owner = enemies.summonerOf(enemy)
      if (owner === undefined || !enemies.has(owner)) return
      this.charge.set(owner, (this.charge.get(owner) ?? 0) + 1)
      const name = enemies.specOf(enemy).name
      for (const x of this.of<SummonDefeated>(owner, 'summon-defeated')) {
        if (x.summons.length > 0 && !x.summons.includes(name)) continue
        if (x.hpLoss !== undefined && x.hpLoss > 0) enemies.loseHp(owner, x.hpLoss * enemies.maxHp(owner), { consumeBarrier: true })
        if (x.toughness !== undefined && x.toughness > 0 && !(x.unlessBroken === true && enemies.isBroken(owner))) {
          if (enemies.reduceToughness(owner, x.toughness)) this.mechanicBreak(owner)
        }
      }
    })
    bus.on('enemyPhaseChanged', ({ enemy }) => {
      const t = this.of<SummonTimer>(enemy, 'summon-timer')[0]
      if (t?.actsOnPhaseChange === true && timeline.has(this.timerId(enemy))) this.actsNext(this.timerId(enemy))
      // The phase change resets its linked summons' bars (Monster_ChangePhase_ParamEntity) and starts its charge state over.
      for (const s of this.linkedOf(enemy)) {
        this.following.delete(s)
        enemies.resetToughness(s)
      }
      const run = this.charges.get(enemy)
      if (run !== undefined) this.startCharging(enemy, run, true)
      this.phaseSummons(enemy, enemies.phaseOf(enemy))
    })
    bus.on('weaknessBroken', ({ enemy }) => this.broken(enemy))
    bus.on('turnStart', ({ unit }) => {
      this.negativeTurn(unit)
      const tally = this.tallies.get(unit)
      if (tally !== undefined && tally.debuffTurns > 0) tally.debuffTurns -= 1
    })
    bus.on('enemyAction', ({ enemy, attack }) => {
      this.tallyEntered(enemy, attack)
      this.skillSummons(enemy, attack)
    })
    bus.on('toughnessRecovered', ({ enemy }) => this.recovered(enemy))
    bus.on('hpLost', ({ unit, amount }) => this.allyLostHp(unit, amount))
    bus.on('damageDealt', ({ enemy, damage, attacker, chance, kind, elation }) => {
      this.damaged(enemy, damage)
      if (kind === undefined) this.noteRetaliation(attacker, enemy, chance)
      if (kind === undefined && chance > 0 && this.tallies.get(enemy)?.inState === true) {
        const before = this.tallyHits.get(enemy)
        this.tallyHits.set(enemy, { chance: Math.max(before?.chance ?? 0, Math.min(1, chance)), elation: (before?.elation ?? false) || elation === true })
      }
    })
    bus.on('attackResolved', () => {
      this.breakPending()
      this.retaliate()
      this.tallyAttack()
    })
    enemies.setStateProbe((enemy) => this.charges.get(enemy)?.mode === 'state')
    enemies.onSettle(() => this.afterAction())
    bus.on('enemyBarrier', ({ enemy, up }) => {
      const running = this.barrierTimers.get(enemy)
      if (!up) {
        if (running !== undefined && timeline.has(running)) timeline.suspend(running)
        return
      }
      const timer = enemies.barrierOf(enemy)?.def.timer
      if (timer === undefined) return
      this.charge.set(enemy, 0)
      // One battle event per barrier (a later phase's barrier gets a fresh one).
      const n = (this.barrierCount.get(enemy) ?? 0) + 1
      this.barrierCount.set(enemy, n)
      const eventId = `${enemy}:barrier-timer-${n}`
      this.barrierTimers.set(enemy, eventId)
      battle.addBattleEvent({
        id: eventId,
        baseSpd: timer.spd,
        takeTurn: () => {
          if (!enemies.has(enemy) || !enemies.barrierUp(enemy)) return
          enemies.barrierTimerTurn(enemy, this.charge.get(enemy) ?? 0)
          this.charge.set(enemy, 0)
        },
      })
      // First turn after `initialGauge` of a full gauge (the battle event's ParamList[0]).
      if (timer.initialGauge < 1) timeline.advance(eventId, 1 - timer.initialGauge)
    })
  }

  private readonly barrierCount = new Map<UnitId, number>()
  /** Retaliations owed by the attack in progress: per attacker and enemy, the chance the attack hit it (`Retaliation`). */
  private retaliations = new Map<string, { attacker: UnitId, enemy: UnitId, chance: number }>()
  /** The `negative-hp` rule in force (from an enemy standing with one), and each ally's countdown while its HP is below 0. */
  private negative: { def: NegativeHp, enemy: UnitId } | undefined
  private readonly countdown = new Map<UnitId, number>()

  /** An ally's turn starts (`negative-hp`): below 0 HP its countdown runs; at 0 it falls; at 0 HP or more it has none. */
  private negativeTurn(unit: UnitId): void {
    const { party, enemies } = this.battle
    if (this.negative === undefined || !party.has(unit) || party.get(unit).downed) return
    if (!enemies.has(this.negative.enemy)) return
    if (party.get(unit).hp >= 0) {
      this.countdown.delete(unit)
      return
    }
    const left = this.countdown.get(unit) ?? this.negative.def.turns
    if (left <= 0) {
      this.countdown.delete(unit)
      party.knockDown(unit)
    } else this.countdown.set(unit, left - 1)
  }

  /** Kernel buffs for an attacker's hits from enemy mechanics: `negative-hp`'s DMG and Break Efficiency down while its HP is below 0. */
  attackerInjectedBuffs(attacker: UnitId): InjectedBuff[] {
    const { party, enemies } = this.battle
    if (this.negative === undefined || !enemies.has(this.negative.enemy) || !party.has(attacker) || !(party.get(attacker).hp < 0)) return []
    const out: InjectedBuff[] = [{ stat: 'FINAL_DMG_MULTIPLY', value: -this.negative.def.dmgDown, target: 'self', label: 'Negative HP (Death Rattle): DMG dealt' }]
    if (this.negative.def.breakDown > 0) out.push({ stat: 'BREAK_EFFICIENCY', value: -this.negative.def.breakDown, target: 'self', label: 'Negative HP (Death Rattle): Weakness Break Efficiency' })
    return out
  }

  /** An attack's DMG reached an enemy with a `retaliation` that holds now: it is owed once per attacker and enemy at the attack's end. */
  private noteRetaliation(attacker: UnitId, enemy: UnitId, chance: number): void {
    const { enemies, party } = this.battle
    if (!party.has(attacker) || !enemies.known(enemy) || !(chance > 0)) return
    if (this.retaliationsFor(enemy).length === 0) return
    const key = `${attacker}|${enemy}`
    const before = this.retaliations.get(key)?.chance ?? 0
    this.retaliations.set(key, { attacker, enemy, chance: Math.max(before, Math.min(1, chance)) })
  }

  /** The retaliations a hit on `enemy` sets off: its own (`on: 'self'`) and its summoner's for linked summons, with who holds each. */
  private retaliationsFor(enemy: UnitId): { def: Retaliation, holder: UnitId }[] {
    const out = this.of<Retaliation>(enemy, 'retaliation').filter((r) => r.on === 'self').map((def) => ({ def, holder: enemy }))
    const owner = this.battle.enemies.summonerOf(enemy)
    if (owner !== undefined && this.linked.get(owner)?.includes(enemy) && this.battle.enemies.has(owner)) {
      for (const def of this.of<Retaliation>(owner, 'retaliation')) if (def.on === 'linked-summons') out.push({ def, holder: owner })
    }
    return out
  }

  /** The end of an attack: each retaliation owed hits its attacker (DEF and DMG reductions apply, like an enemy hit). */
  private retaliate(): void {
    if (this.retaliations.size === 0) return
    const owed = [...this.retaliations.values()]
    this.retaliations = new Map()
    const { enemies, party } = this.battle
    for (const { attacker, enemy, chance } of owed) {
      if (!enemies.has(enemy) || !party.has(attacker) || party.get(attacker).downed) continue
      for (const { def: r, holder } of this.retaliationsFor(enemy)) {
        if (r.while === 'charging' && this.charges.get(holder)?.mode !== 'charging') continue
        const damage = r.damage * chance * enemies.defMultiplier(attacker, enemy) * party.damageTakenMultiplier(attacker)
        if (damage > 0) party.takeDamage(attacker, damage, enemy)
      }
    }
  }
  private readonly barrierTimers = new Map<UnitId, string>()

  /** Kernel buffs for hits on `enemy`: super armor's DMG reduction while unbroken, its DMG taken while broken; a charge state's reduction. */
  injectedBuffs(enemy: UnitId, element?: Element): InjectedBuff[] {
    const out: InjectedBuff[] = []
    const { enemies } = this.battle
    if (!enemies.known(enemy)) return out
    const tally = this.tallies.get(enemy)
    if (tally?.inState === true && tally.def.dmgReduction > 0) {
      out.push({ stat: 'FINAL_DMG', value: -tally.def.dmgReduction, target: 'team', label: 'Enemy tally state (DMG reduction)' })
    }
    if (tally !== undefined && !tally.inState && tally.debuffTurns > 0) {
      if (tally.def.debuffDmgTaken > 0) out.push({ stat: 'VULNERABILITY', value: tally.def.debuffDmgTaken, target: 'team', label: 'Enemy tally state exit (DMG taken)' })
      if (tally.def.debuffResDown > 0 && element !== undefined && tally.def.immune.includes(element)) {
        out.push({ stat: 'RES_PEN', value: tally.def.debuffResDown, target: 'team', label: 'Enemy tally state exit (RES down)' })
      }
    }
    for (const x of this.of<SuperArmor>(enemy, 'super-armor')) {
      const summoner = x.followsSummoner === true ? enemies.summonerOf(enemy) : enemy
      const broken = summoner !== undefined && enemies.has(summoner) && enemies.isBroken(summoner)
      if (broken) {
        if (x.brokenDmgTaken > 0) out.push({ stat: 'VULNERABILITY', value: x.brokenDmgTaken, target: 'team', label: 'Enemy super armor (broken)' })
      } else if (x.dmgReduction > 0) out.push({ stat: 'FINAL_DMG', value: -x.dmgReduction, target: 'team', label: 'Enemy super armor (DMG reduction)' })
    }
    const run = this.charges.get(enemy)
    if (run?.protections === true && run.def.dmgReduction > 0) {
      out.push({ stat: 'FINAL_DMG', value: -run.def.dmgReduction, target: 'team', label: 'Enemy charge state (DMG reduction)' })
    }
    return out
  }

  /**
   * The elements `enemy` is weak to now when a `WeaknessFromSummons` rules it (the enemy itself or its summoner has one): its own list
   * (the interaction's `own` for the summoner, the listed one for a summon) plus what the broken summons lend. Undefined otherwise.
   */
  weaknessesOf(enemy: UnitId): readonly Element[] | undefined {
    const { enemies } = this.battle
    if (!enemies.known(enemy)) return undefined
    const own = this.of<WeaknessFromSummons>(enemy, 'weakness-from-summons')[0]
    const summoner = enemies.summonerOf(enemy)
    const ruler = own !== undefined ? enemy : summoner !== undefined && this.of<WeaknessFromSummons>(summoner, 'weakness-from-summons').length > 0 ? summoner : undefined
    if (ruler === undefined) return undefined
    const out = new Set<Element>(own !== undefined ? own.own : (enemies.specOf(enemy).weaknesses ?? []))
    for (const lender of this.lending) {
      if (lender === enemy || enemies.summonerOf(lender) !== ruler) continue
      for (const e of enemies.specOf(lender).weaknesses ?? []) out.add(e)
    }
    return [...out]
  }

  /**
   * The elements `enemy` takes no DMG of now: its own `TallyState`'s while it is in it, and for an `ImmunityFromSummons` enemy those
   * of its summons in their tally state.
   */
  immuneTo(enemy: UnitId): Element[] {
    const out = new Set<Element>()
    const own = this.tallies.get(enemy)
    if (own?.inState === true) for (const e of own.def.immune) out.add(e)
    if (this.of<ImmunityFromSummons>(enemy, 'immunity-from-summons').length > 0) {
      for (const e of this.statesOfSummons(enemy)) out.add(e)
    }
    return [...out]
  }

  /** The tally state of `enemy` (`TallyState`), for reports and tests. */
  tallyOf(enemy: UnitId): { inState: boolean, tally: number, debuffTurns: number } | undefined {
    const run = this.tallies.get(enemy)
    return run === undefined ? undefined : { inState: run.inState, tally: run.tally, debuffTurns: run.debuffTurns }
  }

  /** The immune elements of `owner`'s summons on the field that are in their tally state. */
  private statesOfSummons(owner: UnitId): Element[] {
    const { enemies } = this.battle
    const out: Element[] = []
    for (const [id, run] of this.tallies) {
      if (run.inState && enemies.has(id) && enemies.summonerOf(id) === owner) out.push(...run.def.immune)
    }
    return out
  }

  /** An `ImmunityFromSummons` summoner's Toughness Protection follows whether any of its summons is in its tally state. */
  private refreshImmunity(owner: UnitId): void {
    const { enemies } = this.battle
    if (!enemies.has(owner)) return
    for (const def of this.of<ImmunityFromSummons>(owner, 'immunity-from-summons')) {
      if (def.toughnessProtection) enemies.setToughnessProtection(owner, this.statesOfSummons(owner).length > 0)
    }
  }

  /** At the start of `phase` (`PhaseSummons`): the old ones leave (`replace`), the phase's summons come, in their state if `enterState`. */
  private phaseSummons(owner: UnitId, phase: number): void {
    const { enemies } = this.battle
    for (const def of this.of<PhaseSummons>(owner, 'phase-summons')) {
      const now = def.phases.find((p) => p.phase === phase)
      if (now === undefined) continue
      if (def.replace) for (const s of this.phaseSummoned.get(owner) ?? []) if (enemies.has(s)) enemies.forceDefeat(s)
      const brought: UnitId[] = []
      for (const { key, delay } of now.summons) {
        const spec = enemies.specOf(owner).summons?.find((s) => s.spec.name === key)?.spec
        if (spec === undefined) throw new Error(`${enemies.specOf(owner).name}: phase summon "${key}" is not one of its summons`)
        const id = enemies.summonOne(owner, spec, delay)
        if (id === undefined) continue
        brought.push(id)
        this.appeared(id)
      }
      this.phaseSummoned.set(owner, [...(def.replace ? [] : this.phaseSummoned.get(owner) ?? []), ...brought])
      if (def.enterState) for (const id of brought) this.enterTally(id)
    }
  }

  /** An enemy used `attack` (`SkillSummons`): the ones that attack brought before leave (`replace`), the listed summons come. */
  private skillSummons(owner: UnitId, attack: string): void {
    const { enemies } = this.battle
    for (const def of this.of<SkillSummons>(owner, 'skill-summons')) {
      if (def.skill !== attack) continue
      const slot = `${owner}/${attack}`
      if (def.replace) for (const s of this.skillSummoned.get(slot) ?? []) if (enemies.has(s)) enemies.forceDefeat(s)
      const brought: UnitId[] = []
      for (const { key, delay } of def.summons) {
        const spec = enemies.specOf(owner).summons?.find((s) => s.spec.name === key)?.spec
        if (spec === undefined) throw new Error(`${enemies.specOf(owner).name}: skill summon "${key}" is not one of its summons`)
        const id = enemies.summonOne(owner, spec, delay)
        if (id === undefined) continue
        brought.push(id)
        this.appeared(id)
      }
      this.skillSummoned.set(slot, [...(def.replace ? [] : this.skillSummoned.get(slot) ?? []), ...brought])
    }
  }

  /** The attacks named by ids, from the enemy's own list (unknown ids are left out). */
  private attacksOf(enemy: UnitId, ids: readonly string[]): EnemyAttack[] {
    const attacks = this.battle.enemies.profileOf(enemy).attacks
    return ids.flatMap((id) => attacks.filter((a) => a.id === id))
  }

  /** An enemy used an attack: its `TallyState.enteredBy` puts it (and with scope 'all' every other one not in the state) in the state. */
  private tallyEntered(enemy: UnitId, attack: string): void {
    const run = this.tallies.get(enemy)
    if (run === undefined || run.def.enteredBy !== attack) return
    const { enemies } = this.battle
    const who = run.def.enterScope === 'all'
      ? [enemy, ...[...this.tallies.keys()].filter((id) => id !== enemy && enemies.has(id) && !enemies.isBroken(id))]
      : [enemy]
    for (const id of who) if (this.tallies.get(id)?.inState === false) this.enterTally(id)
  }

  private enterTally(enemy: UnitId): void {
    const run = this.tallies.get(enemy)
    const { enemies } = this.battle
    if (run === undefined || !enemies.has(enemy)) return
    run.inState = true
    run.tally = 0
    run.debuffTurns = 0
    if (run.def.toughnessProtection) enemies.setToughnessProtection(enemy, true)
    enemies.setRotation(enemy, { opening: [], pattern: this.attacksOf(enemy, run.def.statePattern) })
    const summoner = enemies.summonerOf(enemy)
    if (summoner !== undefined) this.refreshImmunity(summoner)
  }

  /** The end of an attack: each enemy in its tally state that it hit counts it; a full tally ends the state. */
  private tallyAttack(): void {
    if (this.tallyHits.size === 0) return
    const hits = this.tallyHits
    this.tallyHits = new Map()
    for (const [enemy, { chance, elation }] of hits) {
      const run = this.tallies.get(enemy)
      if (run?.inState !== true || !this.battle.enemies.has(enemy)) continue
      run.tally += chance * (elation ? run.def.perElationAttack : run.def.perAttack)
      if (run.tally >= run.def.count - 1e-9) this.exitTally(enemy, run)
    }
  }

  /** The tally is full: the state ends, with its HP loss, its debuff, its action gauge and its turn order from `exitRotation`. */
  private exitTally(enemy: UnitId, run: TallyRun): void {
    const { enemies, timeline } = this.battle
    run.inState = false
    run.tally = 0
    if (run.def.toughnessProtection) enemies.setToughnessProtection(enemy, false)
    const summoner = enemies.summonerOf(enemy)
    if (summoner !== undefined) this.refreshImmunity(summoner)
    run.debuffTurns = run.def.debuffTurns
    if (run.def.exitHpLoss > 0) enemies.loseHp(enemy, run.def.exitHpLoss * enemies.maxHp(enemy), { floor: 1 })
    if (timeline.has(enemy) && !timeline.isSuspended(enemy)) {
      const target = run.def.exitActionGauge * ACTION_GAUGE
      const now = timeline.gauge(enemy)
      if (now > target) timeline.advance(enemy, (now - target) / ACTION_GAUGE)
      else if (now < target) timeline.delay(enemy, (target - now) / ACTION_GAUGE)
    }
    enemies.setRotation(enemy, { opening: this.attacksOf(enemy, run.def.exitRotation), pattern: this.attacksOf(enemy, run.def.statePattern) })
  }

  /** The charge state of `enemy` (`ChargeState`), for reports and tests: mode, gauge, counter left. */
  chargeOf(enemy: UnitId): { mode: ChargeRun['mode'], gauge: number, counter: number, protections: boolean } | undefined {
    const run = this.charges.get(enemy)
    return run === undefined ? undefined : { mode: run.mode, gauge: run.gauge, counter: run.counter, protections: run.protections }
  }

  private of<T extends { kind: string }>(enemy: UnitId, kind: T['kind']): T[] {
    return (this.battle.enemies.specOf(enemy).interactions ?? []).filter((x): x is never => x.kind === kind) as T[]
  }

  /** The summons on the field that `owner` brought with `LinkedSummons`. */
  private linkedOf(owner: UnitId): UnitId[] {
    return this.linked.get(owner)?.filter((id) => this.battle.enemies.has(id)) ?? []
  }

  private readonly linked = new Map<UnitId, UnitId[]>()

  private timerId(enemy: UnitId): string {
    return `${enemy}:summon-timer`
  }

  private actsNext(id: string): void {
    const gauge = this.battle.timeline.gauge(id)
    if (gauge > 0) this.battle.timeline.advance(id, gauge / ACTION_GAUGE)
  }

  /**
   * An enemy came onto the field: its linked summons appear next to it, its summon timer, if it has one, acts at once (the battle
   * event's SetActionDelay 0 on add), and its charge state starts charging.
   */
  private appeared(enemy: UnitId): void {
    const { enemies } = this.battle
    const negative = this.of<NegativeHp>(enemy, 'negative-hp')[0]
    if (negative !== undefined && this.negative === undefined) {
      this.negative = { def: negative, enemy }
      this.battle.party.allowNegativeHp(NEGATIVE_HP_FLOOR)
    }
    for (const x of this.of<LinkedSummons>(enemy, 'linked-summons')) {
      const out: UnitId[] = []
      for (const { key, place } of x.summons) {
        const spec = enemies.specOf(enemy).summons?.find((s) => s.spec.name === key)?.spec
        if (spec === undefined) throw new Error(`${enemies.specOf(enemy).name}: linked summon "${key}" is not one of its summons`)
        const id = enemies.summonLinked(enemy, spec, place, x.sharedHp)
        if (id !== undefined) out.push(id)
      }
      this.linked.set(enemy, out)
      for (const id of out) this.appeared(id)
    }
    const tally = this.of<TallyState>(enemy, 'tally-state')[0]
    if (tally !== undefined && !this.tallies.has(enemy)) this.tallies.set(enemy, { def: tally, inState: false, tally: 0, debuffTurns: 0 })
    if (this.battle.enemies.phaseOf(enemy) === 1) this.phaseSummons(enemy, 1)
    const charge = this.of<ChargeState>(enemy, 'charge-state')[0]
    if (charge !== undefined) {
      const run: ChargeRun = { def: charge, mode: 'charging', gauge: 0, protections: false, counter: 0, pendingState: false, pendingBreak: false, pendingEmpty: false }
      this.charges.set(enemy, run)
      this.startCharging(enemy, run, true)
    }
    const t = this.of<SummonTimer>(enemy, 'summon-timer')[0]
    if (t === undefined) return
    const id = this.timerId(enemy)
    this.battle.addBattleEvent({
      id,
      baseSpd: t.spd,
      takeTurn: () => {
        this.battle.enemies.summonFor(enemy, t.count)
      },
    })
    this.actsNext(id)
  }

  /** Charging from an empty gauge; `protections` true puts the DMG reduction and Toughness Protection back (start, phase change). */
  private startCharging(enemy: UnitId, run: ChargeRun, protections: boolean): void {
    run.mode = 'charging'
    run.gauge = 0
    run.counter = 0
    run.pendingState = false
    run.pendingBreak = false
    run.pendingEmpty = false
    if (protections) this.protect(enemy, run, true)
    const { timeline } = this.battle
    timeline.bus.emit('enemyChargeState', { enemy, state: 'charging', at: timeline.now })
  }

  private protect(enemy: UnitId, run: ChargeRun, on: boolean): void {
    run.protections = on
    if (run.def.toughnessProtection) this.battle.enemies.setToughnessProtection(enemy, on)
  }

  /** A party unit lost HP: every charging enemy's gauge fills by `fill` x the share of that unit's Max HP. */
  private allyLostHp(unit: UnitId, amount: number): void {
    if (this.charges.size === 0 || !(amount > 0) || !this.battle.party.has(unit)) return
    const share = amount / this.battle.party.get(unit).maxHp
    for (const [enemy, run] of this.charges) {
      if (run.mode !== 'charging' || !this.battle.enemies.has(enemy) || this.battle.enemies.isBroken(enemy)) continue
      run.gauge = Math.min(1, run.gauge + run.def.fill * share)
      if (run.gauge >= 1 - 1e-12) run.pendingState = true
    }
  }

  /** DMG dealt to an enemy: the counter of the charge state it (or its summoner, for a linked summon) is in goes down. */
  private damaged(enemy: UnitId, damage: number): void {
    if (this.charges.size === 0 || !(damage > 0)) return
    const { enemies } = this.battle
    const owner = this.charges.has(enemy) ? enemy : enemies.known(enemy) ? enemies.summonerOf(enemy) : undefined
    if (owner === undefined) return
    const run = this.charges.get(owner)
    if (run?.mode !== 'state' || run.pendingBreak) return
    if (owner !== enemy && !this.linked.get(owner)?.includes(enemy)) return
    run.counter -= damage
    if (run.counter <= 1e-9) {
      run.counter = 0
      run.pendingBreak = true
    }
  }

  /** The end of an attack: a counter that reached 0 breaks its enemy (the game's BreakMark at OnListenAfterAttackEnd). */
  private breakPending(): void {
    for (const [enemy, run] of this.charges) {
      if (!run.pendingBreak) continue
      run.pendingBreak = false
      if (!this.battle.enemies.has(enemy)) continue
      // The state ends in a break (`broken` sees mode 'state': the HP loss after the action).
      if (!this.forceBreak(enemy)) {
        run.mode = 'spent'
        run.pendingEmpty = true
      }
    }
  }

  /** After each action and turn (`Enemies.settle`, before deaths resolve): parts' costs, a full gauge's state, a spent state's HP loss. */
  private afterAction(): void {
    const { enemies } = this.battle
    this.breakPending()
    const parts = this.partBreaks
    this.partBreaks = []
    for (const { owner, def } of parts) {
      // The game's insert runs only while the summoner stands and is not broken (the part is not broken by its summoner's break).
      if (!enemies.has(owner) || enemies.isBroken(owner) || !(enemies.hp(owner) > 0)) continue
      if (def.toughness > 0 && enemies.reduceToughness(owner, def.toughness, { throughProtection: true })) this.mechanicBreak(owner)
      if (def.hpLoss > 0) enemies.loseHp(owner, def.hpLoss * enemies.maxHp(owner), { floor: 1 })
    }
    for (const [enemy, run] of this.charges) {
      if (!enemies.has(enemy)) continue
      if (run.pendingState) {
        run.pendingState = false
        if (run.mode === 'charging' && !enemies.isBroken(enemy) && enemies.hp(enemy) > 0) this.enterState(enemy, run)
      }
      if (run.pendingEmpty) {
        run.pendingEmpty = false
        if (run.def.emptyHpLoss > 0) enemies.loseHp(enemy, run.def.emptyHpLoss * enemies.maxHp(enemy))
      }
    }
  }

  /** The gauge was full: the protections go, the counter starts, and its action gauge is set (`actionDelay` full gauges). */
  private enterState(enemy: UnitId, run: ChargeRun): void {
    const { enemies, timeline } = this.battle
    this.protect(enemy, run, false)
    run.mode = 'state'
    run.gauge = 0
    run.counter = run.def.counter * enemies.maxHp(enemy)
    if (run.def.actionDelay > 0 && timeline.has(enemy) && !timeline.isSuspended(enemy)) {
      const target = run.def.actionDelay * ACTION_GAUGE
      const now = timeline.gauge(enemy)
      if (now > target) timeline.advance(enemy, (now - target) / ACTION_GAUGE)
      else if (now < target) timeline.delay(enemy, (target - now) / ACTION_GAUGE)
    }
    timeline.bus.emit('enemyChargeState', { enemy, state: 'active', at: timeline.now })
    if (run.def.enterAttack !== undefined) enemies.useAttack(enemy, run.def.enterAttack)
  }

  /** Breaks an enemy now by a mechanic (no Break DMG): the base delay and the `weaknessBroken` event. False when it already was. */
  private forceBreak(enemy: UnitId): boolean {
    if (!this.battle.enemies.breakNow(enemy)) return false
    this.mechanicBreak(enemy)
    return true
  }

  /** Weakness Break by Toughness loss no attack caused: the base delay, then the break event (what breaking does to it follows). */
  private mechanicBreak(enemy: UnitId): void {
    const { timeline } = this.battle
    timeline.delay(enemy, BREAK_BASE_DELAY)
    timeline.bus.emit('weaknessBroken', { enemy, attacker: enemy, element: 'none', at: timeline.now, cycle: timeline.cycle })
  }

  /** An enemy was Weakness Broken (by anything): super armor, a part's cost, lent Weakness, a charge state, summons that follow it. */
  private broken(enemy: UnitId): void {
    const { enemies, timeline } = this.battle
    if (!enemies.has(enemy)) return
    for (const x of this.of<SuperArmor>(enemy, 'super-armor')) {
      if (x.followsSummoner === true) continue
      if (x.breakDelay > 0) timeline.delay(enemy, x.breakDelay)
      if (x.breakSelfDamage > 0) enemies.takeDamage(enemy, x.breakSelfDamage * enemies.maxHp(enemy))
    }
    const owner = enemies.summonerOf(enemy)
    if (owner !== undefined && enemies.has(owner)) {
      if (!this.following.has(enemy) && !enemies.isBroken(owner)) {
        for (const def of this.of<PartBroken>(enemy, 'part-broken')) this.partBreaks.push({ part: enemy, owner, def })
      }
      if (this.of<WeaknessFromSummons>(owner, 'weakness-from-summons').length > 0) this.lending.add(enemy)
    }
    const run = this.charges.get(enemy)
    if (run !== undefined) {
      if (run.mode === 'charging') {
        // Broken while charging: the protections go and the gauge empties until the break ends.
        this.protect(enemy, run, false)
        run.gauge = 0
        run.pendingState = false
        run.mode = 'spent'
      } else if (run.mode === 'state') {
        run.mode = 'spent'
        run.counter = 0
        run.pendingBreak = false
        run.pendingEmpty = true
        timeline.bus.emit('enemyChargeState', { enemy, state: 'spent', at: timeline.now })
      }
    }
    // Summons whose super armor follows this enemy are broken with it (no Break DMG).
    for (const s of [...enemies.ids]) {
      if (enemies.summonerOf(s) !== enemy) continue
      if (!this.of<SuperArmor>(s, 'super-armor').some((x) => x.followsSummoner === true)) continue
      if (!enemies.breakNow(s)) continue
      this.following.add(s)
      this.mechanicBreak(s)
    }
  }

  /** A break ended: lent Weakness goes back, summons that followed the summoner recover, a spent charge state charges again. */
  private recovered(enemy: UnitId): void {
    const { enemies } = this.battle
    this.lending.delete(enemy)
    this.following.delete(enemy)
    for (const s of [...this.following]) {
      if (enemies.summonerOf(s) !== enemy) continue
      this.following.delete(s)
      if (enemies.has(s)) enemies.resetToughness(s)
    }
    const run = this.charges.get(enemy)
    if (run?.mode === 'spent') this.startCharging(enemy, run, false)
  }
}
