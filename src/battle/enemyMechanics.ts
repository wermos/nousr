import type { UnitId } from '../engine/events'
import { ACTION_GAUGE } from '../engine/timeline'
import type { InjectedBuff } from '../kernel/types'
import { appliedWeaknessTypes } from '../kits/weaknessTypes'
import type { Element } from '../scenario/types'
import type {
  AllyHelper, ChargeState, ClearSummons, CountProtection, DeathBlast, DeathPunchline, DmgTakenReduction, EnemyCountAura, EnemyInteraction, ImmunityFromSummons, LayeredReduction, LinkedSummons, MarkedSummons, NegativeHp,
  PartBroken, PhaseSummons, RageState, Retaliation, SelfShield, SkillState, SkillSummons, StackCounter, SummonDefeated, SummonTimer, SuperArmor, TallyState, TimedVulnerability, WarArmor, KillCountVulnerability, FirstHitCharm, CharmEffect, KillerBuff, RevengeAction,
  WeaknessCountDmg, WeaknessFromSummons,
} from '../stage/interactions'
import { DMG_TAKEN_ATTACK_TYPES } from '../stage/interactions'
import type { Battle } from './battle'
import { BREAK_BASE_DELAY } from './enemies'
import { ReductionDispels } from './reductionDispel'
import { RevengeActions } from './revengeAction'
import { PairedSummonRules } from './pairedSummons'
import { DeathSplitRules } from './deathSplit'
import { AllyMarkRules } from './allyMarks'
import { BreakRotationRules } from './breakRotation'
import { StackShieldRules } from './stackShield'
import { OwnerInsertRules } from './ownerInsert'
import { AllyCorrosionRules } from './allyCorrosion'
import { SwarmStateRules } from './swarmState'
import { TauntSummonRules } from './tauntSummons'
import { AllyDotRules } from './allyDots'
import { DevourRules } from './devour'
import { AhaReactionRules } from './ahaReaction'
import { SelfReverberationRules } from './selfReverberation'
import type { EnemyAttack } from '../enemy/profile'

/**
 * How far below 0 an ally's HP can go under a `negative-hp` interaction, as a share of its Max HP. The data names no floor (the game's
 * EnableNegativeHP); -100% is a reading (IN-GAME CHECK: the lowest negative HP an ally shows in the Guide of Withering and Decay fight).
 */
export const NEGATIVE_HP_FLOOR = 1

/** The timeline modifier id of a `rage-state` enemy's SPD up in its rage. */
export const RAGE_SPD = 'enemy-rage-spd'

/** `EnemyMechanics.of` for a spec with no interactions. */
const NO_INTERACTIONS: readonly EnemyInteraction[] = Object.freeze([])

/** A `RageState` enemy's run (`EnemyMechanics` rage methods). */
interface RageRun {
  def: RageState
  /** Enemy attacks counted toward the rage (while it is off). */
  count: number
  /** The rage is on (its summons' part); `ownerRaging`: its own part (SPD, pattern, counter; ended early by a Weakness Break). */
  raging: boolean
  ownerRaging: boolean
  irate: number
  pendingAttack: boolean
  pendingZero: boolean
  /** Its counter attack is being used (that attack does not count). */
  using: boolean
  /** The ally action serial last counted (one per action, not per `Battle.attack` call). */
  allySerial?: number
}

/** A `TallyState` enemy's run: in the state or not, its tally, and the turns its exit debuff has left (0: none). */
interface TallyRun {
  def: TallyState
  inState: boolean
  tally: number
  debuffTurns: number
}

/** A `WarArmor` enemy's layers left (created full the first time it is asked for: at its appearance in game). */
interface ArmorRun {
  def: WarArmor
  layers: number
}

/** A `StackCounter` enemy's run: its stacks, the allies that set off a counter in this turn, the counters due after the attack. */
interface CounterRun {
  def: StackCounter
  stacks: number
  marked: Set<UnitId>
  due: UnitId[]
}

/** An `AllyHelper`'s run: its Charge, whether its next full Charge takes an extra turn, counts for reports. */
interface HelperRun {
  def: AllyHelper
  id: UnitId
  holder: UnitId
  charge: number
  insertReady: boolean
  turns: number
  enhanced: number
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
  /** In the state: the share of the counter (0 to 1) taken since the last heal (`counterHeal`). */
  drained: number
  /** `ChargeStateAi.restoreAttack`: its last per-turn extra action in the state was the restore (the game's AIFlagSkill04 = 1). */
  restoreToggle?: boolean
  /** `ChargeStateAi.rotations`: the last step of its state order it used (where its own order goes on at the state's end). */
  lastStateStep?: string
  /** `ChargeStateAi.summonsAttack`: its linked summons use it (from the entry until its break ends). */
  summonsSet?: boolean
  /** `ChargeStateAi.spd` / `spdPerTurn`: its SPD boost now (a share of its base SPD). */
  spd?: number
  /** The state began in its own turn: that turn's end adds no `spdPerTurn`. */
  enteredInTurn?: boolean
}

/** The SPD modifier of a charge state's `ChargeStateAi.spd`. */
export const CHARGE_STATE_SPD = 'enemy-charge-state-spd'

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
 * - A stack counter (`StackCounter`) is set off by a `Battle.attack` call by an ally that dealt kernel-priced DMG to it with a chance
 *   of at least one half (the expected-value engine's "it was hit"); it is used after that call, before what reacts to the call later.
 * - A charge state's gauge counts every HP loss of a party unit (memosprites too; the game's "TeamLight" HP change) as the party
 *   books it (never more than the unit had). Its counter counts the DMG as dealt (after the enemy's own reductions) to it and its
 *   linked summons, Break DMG included.
 * - War Armor (`WarArmor`; local fork 2026-12-13): an ally attack "hit" it when one of its `Battle.attack` calls dealt kernel-priced,
 *   non-DoT DMG to it with a chance of at least one half (the stack counter's cut); it counts once per game attack (the tally's
 *   `tallyAttack` points: the next action / Elation Skill / turn / enemy action start, the action's settle, a standalone attack's end),
 *   so the layer and its effects come after the attack (OnAfterBeingAttacked) and before the Ultimate window after the action. The
 *   attacker credited (who regenerates Energy) is the one of the first such call in that attack. A holder that attack took to 0 HP
 *   (in limbo until the settle) still counts it: its last layer still gives the attacker the Energy (the controller is
 *   KeepOnDeathrattle and its ModifySPNew is not gated by ByTargetAliveState; only the floating text is), with no delay or self-hit
 *   (WA-D). Its self-damage has no killer (the
 *   game's attacker is the enemy itself): no kill Energy, not an ally's DMG; fixed DMG (ByBaseDamage). Pure Fiction's Concordant Truce
 *   takes a layer (`stageAttack`, no Energy to anyone) and gets the reduction (`stageHitMultiplier`): data has no attack-type or team
 *   filter on either, rec-0933 (local fork 2026-12-19, ledger 221; settles WA-T1 / WA-T2, which read the opposite). IN-GAME CHECK WA-H (what
 *   counts as a hit), WA-K (no killer), WA-R (refill), docs/in-game-checks.md "War Armor".
 * - Defeat-count DMG taken (`KillCountVulnerability`; local fork 2026-12-13): defeats settle together after the damage that caused
 *   them, so a holder taken to 0 HP in the same action counts none of them and inserts nothing; its layers are an injected
 *   VULNERABILITY (Pure Fiction's Concordant Truce does not get it, as no enemy mechanic reaches it). IN-GAME CHECK LE1-LE4,
 *   docs/in-game-checks.md "PF 2028 Node 3 passives".
 * - First-hit charm (`FirstHitCharm`; local fork 2026-12-13): "hit" as for War Armor (same calls, same flush points); set off at the
 *   attack's end while the holder stands, is not Weakness Broken or Frozen and can act (`canActOutOfTurn`); the insert runs at the
 *   action's settle (`afterAction`, after the tally flush and the defeat-count inserts). Expected value: every effect at its chance (its
 *   ATK up as an outgoing DMG factor 1 + chance x value; the advance and delay as chance x the gauge share; a stunned turn as one more
 *   full gauge of delay, which moves its next action exactly as a skipped turn does but ticks no turn-counted effect). Monte Carlo: one
 *   effect drawn (`RandomDraws.choose`); the stun is `Enemies.skipNextTurn` ('charm-stun') plus an action block until that enemy's turn
 *   ends. IN-GAME CHECK WC1-WC4, docs/in-game-checks.md "PF 2028 Node 3 passives".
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
  /** Enemies with a `StackCounter`. */
  private readonly counters = new Map<UnitId, CounterRun>()
  /**
   * The hits of the ATTACK in progress on enemies in their tally state, per enemy (the largest chance, with Elation DMG if any hit had it).
   * One game attack counts once however many `Battle.attack` calls it is made of (K3, coordinator T1): the Daybreak rangers'
   * MMonster_W5_Ranger_00_Shield_IF sets MDF_isBeingAttacked on OnBeforeBeingHit (only if 0), MDF_HasElationDamage on OnBeforeBeingHitAll if
   * any hit is ElationDamage, and OnAfterBeingAttackedEnd adds +2 (Elation) or +1 once and resets both. An attack here is an ally action
   * with everything booked before the next one starts (its bounces, procs and reactions: `tallyAttack` runs at the next action / Elation
   * Skill / turn / enemy action start and when the action settles); a `standalone` attack inside an action counts on its own (`tallyOwn`).
   */
  private tallyHits = new Map<UnitId, { chance: number, elation: boolean }>()
  /** The hits of a `standalone` `Battle.attack` in progress (Silver Wolf LV.999's Top Loot Box from the Zone), counted at its end. */
  private tallyOwn = new Map<UnitId, { chance: number, elation: boolean }>()
  /** Per summoner with `PhaseSummons`: the summons it brought that way (`replace` sends them away). */
  private readonly phaseSummoned = new Map<UnitId, UnitId[]>()
  /** Per summoner and attack id with `SkillSummons`: the summons that attack brought last (`replace` sends them away). */
  private readonly skillSummoned = new Map<string, UnitId[]>()
  /** Enemies whose Weakness list a mechanic set in place of their spec's (`SkillSummons` summons' `weaknesses`), and their RES down to it. */
  private readonly ownWeakness = new Map<UnitId, { weaknesses: readonly Element[], resDown: number }>()
  /** Summons' line marks from their `SkillSummons` entry (`slot`), read by `taunt-summons`. */
  private readonly slots = new Map<UnitId, number>()
  /** Parts broken in the action in progress: their summoner pays after it (`PartBroken`). */
  private partBreaks: { part: UnitId, owner: UnitId, def: PartBroken }[] = []
  /** Enemies with `WarArmor`: their layers. */
  private readonly armors = new Map<UnitId, ArmorRun>()
  /** The attack in progress's hits on War Armor holders (per enemy: the attacker credited); `armorOwn` for a `standalone` attack. */
  private armorHits = new Map<UnitId, UnitId>()
  private armorOwn = new Map<UnitId, UnitId>()
  /** The enemy whose own turn is in progress, and whether it has acted in it (the War Armor refill at its end). */
  private armorTurn: { unit: UnitId, acted: boolean } | undefined
  /** Every War Armor destroyed: which enemy, by whom, when (for reports and tests). */
  readonly warArmorDestroyed: { enemy: UnitId, by: UnitId, at: number }[] = []
  /** `kill-count-vulnerability` holders: defeats counted on their side, and whether the insert is waiting for the action's end. */
  private readonly killCounts = new Map<UnitId, { count: number, pending: boolean, fired: boolean }>()
  /** Enemies under a `kill-count-vulnerability` DMG taken: its layers, value per layer and its own turns left. */
  private readonly laughter = new Map<UnitId, { layers: number, perLayer: number, turns: number }>()
  /** `first-hit-charm` holders: 'ready' (not set off yet), 'pending' (its insert waits for the action's end) or 'done'. */
  private readonly charmState = new Map<UnitId, 'ready' | 'pending' | 'done'>()
  /** The attack in progress's hits on charm holders (`charmOwn`: a standalone attack's). */
  private charmHits = new Set<UnitId>()
  private charmOwn = new Set<UnitId>()
  /** Per enemy: its ATK up from a charm (expected value: chance x value). */
  private readonly charmAtk = new Map<UnitId, number>()
  /** Enemies stunned by a drawn charm (Monte Carlo), blocked from acting until their own turn ends. */
  private readonly charmStunned = new Set<UnitId>()
  /** Every charm that ran or was aborted: which enemy, when, and the effect (`expected`: all at their chances; `aborted`). */
  readonly charmsRun: { enemy: UnitId, at: number, effect: CharmEffect['effect'] | 'expected' | 'none' | 'aborted' }[] = []

  /** Whether any enemy the stage can field has an interaction this class or `Enemies` runs, or Toughness layers (`ownLayerBreak`). */
  static needed(battle: Battle): boolean {
    return battle.enemies.anySpec((s) => (s.interactions?.length ?? 0) > 0 || s.ownBreak !== undefined || (s.toughnessLayers ?? 1) > 1)
  }

  /** Dispellable DMG-taken reductions ("Book-Smart"; src/battle/reductionDispel.ts). */
  readonly dispels: ReductionDispels
  /** Revenge actions ("Bitter Fracture"; src/battle/revengeAction.ts). */
  readonly revenge: RevengeActions
  /** Turn-linked hidden holders, phase-following linked summons, paired and absorbed summons (src/battle/pairedSummons.ts). */
  readonly paired: PairedSummonRules
  /** Splitting on death (src/battle/deathSplit.ts). */
  readonly splits: DeathSplitRules
  /** Marks on allies a later enemy attack consumes (src/battle/allyMarks.ts). */
  readonly allyMarks: AllyMarkRules
  /** Weakness Breaks that move an enemy's turns (src/battle/breakRotation.ts). */
  readonly breakRotations: BreakRotationRules
  /** Stack shields with a team buff and a charge (src/battle/stackShield.ts). */
  readonly stackShields: StackShieldRules
  /** Summons that attack after their summoner's attacks (src/battle/ownerInsert.ts). */
  readonly ownerInserts: OwnerInsertRules
  /** Corrosion on allies (src/battle/allyCorrosion.ts). */
  readonly corrosion: AllyCorrosionRules
  /** Summoned swarm states with a player pick (src/battle/swarmState.ts). */
  readonly swarms: SwarmStateRules
  /** Summons that taunt one character each (src/battle/tauntSummons.ts). */
  readonly taunts: TauntSummonRules
  /** Enemy DoTs from attacks without hits, and their detonation (src/battle/allyDots.ts). */
  readonly allyDots: AllyDotRules
  /** Devour on one character (src/battle/devour.ts). */
  readonly devour: DevourRules
  /** Enemy reactions to an Aha Instant (src/battle/ahaReaction.ts). */
  readonly ahaReactions: AhaReactionRules
  /** An enemy's Reverberation on itself at 0 War Armor (src/battle/selfReverberation.ts). */
  readonly selfReverberations: SelfReverberationRules

  constructor(private readonly battle: Battle) {
    const { timeline, enemies } = battle
    const bus = timeline.bus
    this.dispels = new ReductionDispels(battle, (enemy) => this.of<DmgTakenReduction>(enemy, 'dmg-taken-reduction'))
    this.revenge = new RevengeActions(battle, (enemy) => this.of<RevengeAction>(enemy, 'revenge-action'))
    this.paired = new PairedSummonRules(
      battle,
      (enemy) => enemies.specOf(enemy).interactions ?? NO_INTERACTIONS,
      (owner) => this.linkedOf(owner),
      (enemy) => {
        const run = this.armorRun(enemy)
        if (run !== undefined) run.layers = run.def.layers
      },
      (id) => this.appeared(id),
    )
    this.splits = new DeathSplitRules(battle, (enemy) => enemies.specOf(enemy).interactions ?? NO_INTERACTIONS, (id) => this.appeared(id))
    this.allyMarks = new AllyMarkRules(battle, (enemy) => enemies.specOf(enemy).interactions ?? NO_INTERACTIONS)
    this.breakRotations = new BreakRotationRules(battle, (enemy) => enemies.specOf(enemy).interactions ?? NO_INTERACTIONS)
    this.stackShields = new StackShieldRules(
      battle,
      (enemy) => enemies.specOf(enemy).interactions ?? NO_INTERACTIONS,
      {
        set: (enemy, state) => {
          const run = this.armorRun(enemy)
          if (run !== undefined) run.layers = state === 'full' ? run.def.layers : 0
        },
      },
      (enemy, element, amount) => {
        if (!enemies.has(enemy)) return
        const dealt = this.plainHit(enemy, element, amount)
        if (dealt > 0) enemies.takeDamage(enemy, dealt)
      },
    )
    this.ownerInserts = new OwnerInsertRules(battle, (enemy) => enemies.specOf(enemy).interactions ?? NO_INTERACTIONS)
    this.corrosion = new AllyCorrosionRules(battle, (enemy) => enemies.specOf(enemy).interactions ?? NO_INTERACTIONS)
    this.allyDots = new AllyDotRules(battle, (enemy) => enemies.specOf(enemy).interactions ?? NO_INTERACTIONS)
    this.devour = new DevourRules(battle, (enemy) => enemies.specOf(enemy).interactions ?? NO_INTERACTIONS)
    this.selfReverberations = new SelfReverberationRules(battle, (enemy) => enemies.specOf(enemy).interactions ?? NO_INTERACTIONS, (enemy) => this.armorRun(enemy)?.layers)
    this.ahaReactions = new AhaReactionRules(battle, (enemy) => enemies.specOf(enemy).interactions ?? NO_INTERACTIONS, (other, element, amount, toughness) => {
      if (!enemies.has(other)) return
      const dealt = this.plainHit(other, element, amount)
      enemies.takeDamage(other, dealt)
      // Toughness only through a Weakness to its Type (StanceDamageType), at an applied Weakness's chance, as for a death blast.
      const weak = toughness > 0 && enemies.has(other) && !enemies.isBroken(other) ? this.battle.weaknessChance(other, element) : 0
      if (weak > 0 && enemies.reduceToughness(other, toughness * weak)) this.mechanicBreak(other)
    })
    for (const id of [...enemies.ids, ...enemies.untargetableStanding()]) this.appeared(id)
    bus.on('waveStarted', ({ enemies: added }) => { for (const id of added) this.appeared(id) })
    // A layer emptied by an enemy's own Toughness reduction: that enemy's own Break DMG (`ownLayerBreak`).
    bus.on('toughnessLayerDepleted', ({ enemy, by }) => { if (by !== undefined) this.ownLayerBreak(by, enemy) })
    bus.on('enemyDefeated', ({ enemy, forced, killer }) => {
      this.countDefeat(enemy)
      this.laughter.delete(enemy)
      this.traitDefeated(enemy, forced === true, killer !== undefined && battle.party.has(killer.unit) ? killer.unit : undefined)
      if (timeline.has(this.timerId(enemy))) timeline.suspend(this.timerId(enemy))
      const rage = this.rages.get(enemy)
      if (rage !== undefined) {
        this.endRage(enemy, rage)
        this.rages.delete(enemy)
      }
      const barrierTimer = this.barrierTimers.get(enemy)
      if (barrierTimer !== undefined && timeline.has(barrierTimer)) timeline.suspend(barrierTimer)
      this.charges.delete(enemy)
      this.counters.delete(enemy)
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
        // Its own reduction (Monster_W4_Serpent_01_SummonDeathrattle: DamageStance on the Caster, itself, TriggerCountDown): layers
        // cross with carry-over and each emptied layer is its own Break DMG (measured, framework ledger 89, TL2).
        if (x.toughness !== undefined && x.toughness > 0 && !(x.unlessBroken === true && enemies.isBroken(owner))) {
          if (enemies.reduceToughness(owner, x.toughness, { by: owner })) this.mechanicBreak(owner)
        }
      }
    })
    bus.on('enemyPhaseChanged', ({ enemy }) => {
      // A phase change ends a rage and restarts the count (the game's PassiveSkill_Insert: RageStatus off, Wolf_AttackCount 0).
      const rage = this.rages.get(enemy)
      if (rage !== undefined) {
        this.endRage(enemy, rage)
        rage.count = 0
      }
      this.traitPhase(enemy)
      const counter = this.counters.get(enemy)
      if (counter !== undefined) Object.assign(counter, { stacks: 0, due: [] })
      const t = this.of<SummonTimer>(enemy, 'summon-timer')[0]
      if (t?.actsOnPhaseChange === true && timeline.has(this.timerId(enemy))) this.actsNext(this.timerId(enemy))
      // The phase change resets its linked summons' bars (Monster_ChangePhase_ParamEntity) and starts its charge state over.
      for (const s of this.linkedOf(enemy)) {
        this.following.delete(s)
        enemies.resetToughness(s)
      }
      const run = this.charges.get(enemy)
      if (run !== undefined) {
        // Its own order was reset by the phase change (Enemies); the state's SPD and its summons' attack go.
        this.endStateAi(enemy, run, false)
        this.endSummonsAttack(enemy, run)
        this.startCharging(enemy, run, true)
      }
      this.phaseSummons(enemy, enemies.phaseOf(enemy))
    })
    bus.on('weaknessBroken', ({ enemy }) => {
      // Its Weakness Break ends its own part of a rage (the game's RageMarkV2 OnBeingBreak removes it).
      const rage = this.rages.get(enemy)
      if (rage?.ownerRaging === true) this.endOwnerRage(enemy, rage)
      this.broken(enemy)
      this.traitBroken(enemy)
      const counter = this.counters.get(enemy)
      if (counter !== undefined && counter.stacks > 0) this.endCounter(enemy, counter)
    })
    // A new attack begins: the one before it is counted (T1, `tallyHits`).
    bus.on('actionStarted', () => this.tallyAttack())
    bus.on('elationSkillStarted', () => this.tallyAttack())
    bus.on('turnStart', ({ unit }) => {
      this.tallyAttack()
      this.armorTurn = this.armorRun(unit) !== undefined ? { unit, acted: false } : undefined
      // Any unit's turn start clears the marks of who set off a counter (the game's OnListenTurnBegin).
      for (const run of this.counters.values()) run.marked.clear()
      this.negativeTurn(unit)
      const tally = this.tallies.get(unit)
      if (tally !== undefined && tally.debuffTurns > 0) tally.debuffTurns -= 1
    })
    bus.on('enemyAttackDone', ({ enemy }) => this.rageEnemyAttack(enemy))
    bus.on('turnActionsDone', ({ unit }) => this.armorTurnEnd(unit))
    bus.on('turnEnd', ({ unit }) => {
      this.laughterTurnEnd(unit)
      this.charmStunned.delete(unit)
      this.stateTurnEnd(unit)
    })
    enemies.addActionBlock((enemy) => this.charmStunned.has(enemy))
    bus.on('enemyAction', ({ enemy, attack }) => {
      this.tallyAttack()
      if (this.armorTurn?.unit === enemy) this.armorTurn.acted = true
      this.counterAction(enemy, attack)
      this.tallyEntered(enemy, attack)
      this.traitAction(enemy, attack)
      this.skillSummons(enemy, attack)
      this.markAfter(enemy, attack)
      this.chargeStateAction(enemy, attack)
      this.fatalAction(enemy, attack)
      this.selfShields(enemy, attack)
    })
    // After the enemyAction listener above: a swarm state starts once its skill's summons stand (skillSummons).
    this.swarms = new SwarmStateRules(battle, (enemy) => enemies.specOf(enemy).interactions ?? NO_INTERACTIONS, (enemy) => this.forceBreak(enemy))
    this.taunts = new TauntSummonRules(
      battle,
      (enemy) => enemies.specOf(enemy).interactions ?? NO_INTERACTIONS,
      (summon) => this.slots.get(summon),
      (enemy, weaknesses, resDown) => this.ownWeakness.set(enemy, { weaknesses, resDown }),
    )
    enemies.setPerTurnProbe((enemy) => this.statePerTurn(enemy))
    bus.on('punchlineChanged', ({ delta, reason }) => {
      if (reason !== 'gain' || !(delta > 0)) return
      for (const run of this.helpers.values()) this.chargeHelper(run, delta * run.def.perPunchline)
    })
    enemies.setOutgoingProbe((enemy) => this.outgoingOf(enemy))
    enemies.setLeaveProbe((enemy) => this.of(enemy, 'leaves-on-turn').length > 0)
    bus.on('toughnessRecovered', ({ enemy }) => this.recovered(enemy))
    bus.on('hpLost', ({ unit, amount }) => this.allyLostHp(unit, amount))
    bus.on('healed', ({ unit }) => this.negativeHealed(unit))
    bus.on('damageDealt', ({ enemy, damage, attacker, chance, kind, elation, ability }) => {
      this.damaged(enemy, damage)
      if (kind === undefined && ability !== 'DOT') this.noteArmorHit(attacker, enemy, chance)
      if (kind === undefined && ability !== 'DOT') this.noteCharmHit(attacker, enemy, chance)
      this.noteActionDamage(enemy, damage, battle.creditedActionSerial ?? -1)
      if (kind === undefined) this.noteRetaliation(attacker, enemy, chance)
      if (kind === undefined) this.noteCounter(attacker, enemy, chance)
      if (kind === undefined && chance > 0 && this.tallies.get(enemy)?.inState === true) {
        const into = battle.attackInProgress?.standalone === true ? this.tallyOwn : this.tallyHits
        const before = into.get(enemy)
        into.set(enemy, { chance: Math.max(before?.chance ?? 0, Math.min(1, chance)), elation: (before?.elation ?? false) || elation === true })
      }
    })
    bus.on('attackResolved', ({ attacker }) => {
      this.rageAllyAttack(attacker)
      this.counterHeals()
      this.breakPending()
      if (battle.attackInProgress?.standalone === true) this.tallyAttack(true)
      this.counterAttacks()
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
  /** The same for a `standalone` attack in progress, paid at its own end (as `tallyOwn`). */
  private retaliationsOwn = new Map<string, { attacker: UnitId, enemy: UnitId, chance: number }>()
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

  /**
   * A heal that brings an ally back to 0 HP or more ends its Death Rattle at once, countdown and all: a later drop below 0 starts a
   * fresh one. Data: `_NegativeBlood_Target`'s OnHPChange runs `NegativeBlood_Update`, which removes `_Target_Display` (the holder of
   * MDF_DeathCountDown) when NegativeHP is 0 and adds it anew, with the countdown at SkillP01[0], when it is not (job as-n2-calib).
   */
  private negativeHealed(unit: UnitId): void {
    if (!this.countdown.has(unit)) return
    const { party } = this.battle
    if (!party.has(unit) || party.get(unit).hp >= 0) this.countdown.delete(unit)
  }

  /** Kernel buffs for `attacker`'s hits on `enemy` that depend on both (a paired summon's DMG taken from its character). */
  pairInjectedBuffs(attacker: UnitId, enemy: UnitId): InjectedBuff[] {
    return this.paired.injectedBuffs(attacker, enemy)
  }

  /** Kernel buffs for an attacker's hits from enemy mechanics: `negative-hp`'s DMG and Break Efficiency down while its HP is below 0. */
  attackerInjectedBuffs(attacker: UnitId): InjectedBuff[] {
    const { party, enemies } = this.battle
    const soul: InjectedBuff[] = this.soulKills > 0 && this.soulDmg > 0
      ? [{ stat: 'DMG_PERCENT', value: this.soulKills * this.soulDmg, target: 'self', label: 'Marked summons defeated (Soul Enhancement)' }]
      : []
    // Killer buffs of death passives (`DeathPunchline`), each kill its own.
    for (const m of this.battle.timeline.modifiers.on(attacker)) {
      for (const b of this.timedBuffs.get(m.id) ?? []) soul.push({ stat: b.stat, value: b.value, target: 'self', label: b.label })
    }
    soul.push(...this.stackShields.attackerBuffs(attacker), ...this.corrosion.attackerBuffs(attacker), ...this.swarms.attackerBuffs(attacker), ...this.devour.attackerBuffs(attacker))
    if (this.negative === undefined || !enemies.has(this.negative.enemy) || !party.has(attacker) || !(party.get(attacker).hp < 0)) return soul
    const out: InjectedBuff[] = [...soul, { stat: 'FINAL_DMG_MULTIPLY', value: -this.negative.def.dmgDown, target: 'self', label: 'Negative HP (Death Rattle): DMG dealt' }]
    if (this.negative.def.breakDown > 0) out.push({ stat: 'BREAK_EFFICIENCY', value: -this.negative.def.breakDown, target: 'self', label: 'Negative HP (Death Rattle): Weakness Break Efficiency' })
    return out
  }

  /**
   * An attack's DMG reached an enemy with a `retaliation` that holds now: it is owed once per attacker and enemy at the end of the GAME
   * attack (the data's OnAfterBeingAttacked, e.g. `MMonster_W4_PolluxPart_00_IF_Reflex`), however many `Battle.attack` calls it is made
   * of (The Herta's Skill is 2, an n-hit Follow-Up n): paid at the tally's flush points (`tallyAttack`), a standalone attack at its own
   * end (local fork 2026-12-13, framework review-herta-1013 #26; until then once per call).
   */
  private noteRetaliation(attacker: UnitId, enemy: UnitId, chance: number): void {
    const { enemies, party } = this.battle
    if (!party.has(attacker) || !enemies.known(enemy) || !(chance > 0)) return
    if (this.retaliationsFor(enemy).length === 0) return
    const into = this.battle.attackInProgress?.standalone === true ? this.retaliationsOwn : this.retaliations
    const key = `${attacker}|${enemy}`
    const before = into.get(key)?.chance ?? 0
    into.set(key, { attacker, enemy, chance: Math.max(before, Math.min(1, chance)) })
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

  /**
   * The end of a game attack: each retaliation owed hits its attacker (DEF and DMG reductions apply, like an enemy hit; a `fixed` one is
   * fixed DMG: unmitigated, past shields, local fork 2026-12-18).
   */
  private retaliate(own = false): void {
    const due = own ? this.retaliationsOwn : this.retaliations
    if (due.size === 0) return
    const owed = [...due.values()]
    if (own) this.retaliationsOwn = new Map()
    else this.retaliations = new Map()
    const { enemies, party } = this.battle
    for (const { attacker, enemy, chance } of owed) {
      if (!enemies.has(enemy) || !party.has(attacker) || party.get(attacker).downed) continue
      for (const { def: r, holder } of this.retaliationsFor(enemy)) {
        if (r.while === 'charging' && this.charges.get(holder)?.mode !== 'charging') continue
        if (r.fixed === true) {
          party.takeFixedDamage(attacker, r.damage * chance, enemy)
          continue
        }
        const damage = r.damage * chance * enemies.defMultiplier(attacker, enemy) * party.damageTakenMultiplier(attacker)
        if (damage > 0) party.takeDamage(attacker, damage, enemy)
      }
    }
  }
  private readonly barrierTimers = new Map<UnitId, string>()
  /** Layers of each death blast's DMG taken modifier (`DeathBlast.dmgTakenUp`). */
  private readonly blastLayers = new Map<string, number>()

  /**
   * Kernel buffs for hits on `enemy`: super armor's DMG reduction while unbroken, its DMG taken while broken; a charge state's reduction.
   * The DMG reductions (tally state, super armor, charge state) are FINAL_DMG_MULTIPLY: all three are AllDamageReduce in the configs
   * (`MMonster_W5_Ranger_00_AllDamageReduce_IF`, `MMonster_W4_PolluxPart_00_IF_MinionsSuperArmor` / `MCommon_MinionsSuperArmor_IF`,
   * `MCommon_Monster_AllDamageReduce`), which the game multiplies with every other reduction (framework conductor-dmg-gap.md: Steadfast
   * x Lasting Antibac measured), not a term of the kernel's FINAL_DMG sum that kits' final-DMG boosts add to (review-sw4-conductor CD-R3).
   * `weakIsZeroRes`: the caller prices a weak enemy at RES 0 (the kernel: Fribbels `enemyElementalWeak`), so a set Weakness's RES down,
   * which takes the data's 20% to 0, is already in it and is left out (see below).
   */
  injectedBuffs(enemy: UnitId, element?: Element, weakIsZeroRes = false): InjectedBuff[] {
    const out: InjectedBuff[] = []
    const { enemies } = this.battle
    if (!enemies.known(enemy)) return out
    const tally = this.tallies.get(enemy)
    if (tally?.inState === true && tally.def.dmgReduction > 0) {
      out.push({ stat: 'FINAL_DMG_MULTIPLY', value: -tally.def.dmgReduction, target: 'team', label: 'Enemy tally state (DMG reduction)' })
    }
    if (tally !== undefined && !tally.inState && tally.debuffTurns > 0) {
      if (tally.def.debuffDmgTaken > 0) out.push({ stat: 'VULNERABILITY', value: tally.def.debuffDmgTaken, target: 'team', label: 'Enemy tally state exit (DMG taken)' })
      if (tally.def.debuffResDown > 0 && element !== undefined && tally.def.immune.includes(element)) {
        out.push({ stat: 'RES_PEN', value: tally.def.debuffResDown, target: 'team', label: 'Enemy tally state exit (RES down)' })
      }
    }
    for (const x of this.of<SuperArmor>(enemy, 'super-armor')) {
      if (this.superArmorBroken(enemy, x)) {
        if (x.brokenDmgTaken > 0) out.push({ stat: 'VULNERABILITY', value: x.brokenDmgTaken, target: 'team', label: 'Enemy super armor (broken)' })
      } else if (x.dmgReduction > 0) out.push({ stat: 'FINAL_DMG_MULTIPLY', value: -x.dmgReduction, target: 'team', label: 'Enemy super armor (DMG reduction)' })
    }
    // Defeat-count DMG taken ("Laughter's End"): AllDamageTypeTakenRatio = per layer x layers.
    const laugh = this.laughter.get(enemy)
    if (laugh !== undefined && laugh.layers > 0 && laugh.perLayer > 0) {
      out.push({ stat: 'VULNERABILITY', value: laugh.layers * laugh.perLayer, target: 'team', label: "Laughter's End (enemy DMG taken per layer)" })
    }
    // War Armor: AllDamageReduce while any layer is left (the StoneShield's OnStack StackProperty; one flat value, not per layer).
    const armor = this.armorRun(enemy)
    if (armor !== undefined && armor.layers > 0 && armor.def.dmgReduction > 0) {
      out.push({ stat: 'FINAL_DMG_MULTIPLY', value: -armor.def.dmgReduction, target: 'team', label: 'War Armor (DMG reduction)' })
    }
    const run = this.charges.get(enemy)
    if (run?.protections === true && run.def.dmgReduction > 0) {
      out.push({ stat: 'FINAL_DMG_MULTIPLY', value: -run.def.dmgReduction, target: 'team', label: 'Enemy charge state (DMG reduction)' })
    }
    // A set Weakness with RES down (`SkillSummons` summons' `resDown`, `taunt-summons`): hits of those elements. Argenti's statues have
    // 20% RES to every Type in the data and Sword0N gives StackWeakness plus StackWeakResistance Delta -0.2: RES 0 to their Weakness, as
    // recording rec-0023 shows (a broken Physical-weak statue took 1.358x an unbroken Fire / Ice one per Stardeath Verdict hit = 1.1 /
    // 0.9 x 1 / 0.9 at RES 0 with 10% RES PEN; the kernel's 0 with this 20% on top gave -20%, 1.605x). The engine's own hits
    // (`plainHit`) start from the data's 20% and take this RES down; the kernel starts from its 0 for a weak enemy, so not for it.
    // (A Weakness without a RES change, e.g. a lent one, stays at the kernel's 0: AS Node 2's Archer Skills on a lent Weakness, ledger
    // 106 / assumption AS12.)
    const set = this.ownWeakness.get(enemy)
    if (!weakIsZeroRes && set !== undefined && set.resDown > 0 && element !== undefined && set.weaknesses.includes(element)) {
      out.push({ stat: 'RES_PEN', value: set.resDown, target: 'team', label: 'Set Weakness (RES down)' })
    }
    out.push(...this.stackShields.enemyBuffs(enemy), ...this.swarms.enemyBuffs(enemy), ...this.ahaReactions.enemyBuffs(enemy))
    out.push(...this.traitBuffs(enemy))
    // Death blasts' DEF reduction (`DeathBlast.defDown`), one per blasting enemy, at most 100% in all.
    let defDown = 0
    for (const m of this.battle.timeline.modifiers.on(enemy)) for (const b of this.timedBuffs.get(m.id) ?? []) if (b.stat === 'DEF_PEN') defDown += b.value
    if (defDown > 0) out.push({ stat: 'DEF_PEN', value: Math.min(1, defDown), target: 'team', label: 'Death blast DEF reduction' })
    // Death blasts' DMG taken (`DeathBlast.dmgTakenUp`).
    const taken = this.deathBlastDmgTaken(enemy)
    if (taken > 0) out.push({ stat: 'VULNERABILITY', value: taken, target: 'team', label: 'Death blast DMG taken' })
    return out
  }

  /** Whether the Safeguard `x` on `enemy` is broken now: its holder's (`followsSummoner`: its summoner's) toughness is broken. */
  private superArmorBroken(enemy: UnitId, x: SuperArmor): boolean {
    const { enemies } = this.battle
    const summoner = x.followsSummoner === true ? enemies.summonerOf(enemy) : enemy
    return summoner !== undefined && enemies.has(summoner) && enemies.isBroken(summoner)
  }

  /** The death blasts' DMG taken on `enemy` now (`DeathBlast.dmgTakenUp`: per layer x layers, summed over the blasting enemies). */
  private deathBlastDmgTaken(enemy: UnitId): number {
    let taken = 0
    for (const m of this.battle.timeline.modifiers.on(enemy)) for (const b of this.timedBuffs.get(m.id) ?? []) if (b.stat === 'VULNERABILITY' && b.label === 'Death blast DMG taken') taken += b.value
    return taken
  }

  /**
   * The elements `enemy` is weak to now: a list a mechanic set (`SkillSummons` summons' `weaknesses`) wins; else
   * when a `WeaknessFromSummons` rules it (the enemy itself or its summoner has one): its own list
   * (the interaction's `own` for the summoner, the listed one for a summon) plus what the broken summons lend. Undefined otherwise.
   */
  weaknessesOf(enemy: UnitId): readonly Element[] | undefined {
    const { enemies } = this.battle
    if (!enemies.known(enemy)) return undefined
    const set = this.ownWeakness.get(enemy)
    if (set !== undefined) return set.weaknesses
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
      // "Its side has fewer than N units" (review SU-1), checked when the skill summons (before a replace sends the earlier ones away).
      if (def.fieldBelow !== undefined && enemies.ids.length >= def.fieldBelow) continue
      const slot = `${owner}/${attack}`
      if (def.replace) for (const s of this.skillSummoned.get(slot) ?? []) if (enemies.has(s)) enemies.forceDefeat(s)
      const brought: UnitId[] = []
      for (const { key, delay, weaknesses, resDown, slot } of def.summons) {
        const spec = enemies.specOf(owner).summons?.find((s) => s.spec.name === key)?.spec
        if (spec === undefined) throw new Error(`${enemies.specOf(owner).name}: skill summon "${key}" is not one of its summons`)
        const id = enemies.summonOne(owner, spec, delay)
        if (id === undefined) continue
        // Its Weakness by its place in the line (the Silver Knight's Argenti_AddWeaknessToAllSummons: SwordBase clears, Sword0N sets two Types
        // with RES down), set as it comes, before anything can hit it.
        if (weaknesses !== undefined) this.ownWeakness.set(id, { weaknesses, resDown: resDown ?? 0 })
        if (slot !== undefined) this.slots.set(id, slot)
        brought.push(id)
        this.appeared(id)
      }
      this.skillSummoned.set(slot, [...(def.replace ? [] : this.skillSummoned.get(slot) ?? []), ...brought])
    }
  }

  /**
   * An enemy used `attack`: its own `SelfShield` after its `onAttacks`, its summons' after their summoner's `onSummonerAttacks` (after the
   * attack's summons and marks: Shield's Retribution reaches the Shields its Shield's Summon just brought, and a marked one gets more).
   */
  private selfShields(enemy: UnitId, attack: string): void {
    const { enemies } = this.battle
    const give = (unit: UnitId, def: SelfShield): void => {
      const summoner = enemies.summonerOf(unit)
      const marked = summoner !== undefined && this.marked.get(summoner)?.has(unit) === true
      enemies.setShield(unit, (marked && def.markedRatio !== undefined ? def.markedRatio : def.ratio) * enemies.maxHp(unit))
    }
    for (const def of this.of<SelfShield>(enemy, 'self-shield')) if (def.onAttacks.includes(attack) && enemies.has(enemy)) give(enemy, def)
    for (const id of enemies.ids) {
      if (id === enemy || enemies.summonerOf(id) !== enemy) continue
      for (const def of this.of<SelfShield>(id, 'self-shield')) if (def.onSummonerAttacks.includes(attack)) give(id, def)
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
    // The state's entry is its `enteredBy` skill's abilities, however it came (the game's Skill03 inserts remove OneMorePerTurn).
    enemies.applySkillOneMore(enemy, run.def.enteredBy)
    if (run.def.toughnessProtection) enemies.setToughnessProtection(enemy, true)
    enemies.setRotation(enemy, { opening: [], pattern: this.attacksOf(enemy, run.def.statePattern) })
    const summoner = enemies.summonerOf(enemy)
    if (summoner !== undefined) this.refreshImmunity(summoner)
  }

  /** The end of an attack (`tallyHits`; `own`: a standalone one): each enemy in its tally state that it hit counts it once; a full tally ends the state. */
  private tallyAttack(own = false): void {
    this.armorAttack(own)
    this.charmAttack(own)
    this.retaliate(own)
    const hits = own ? this.tallyOwn : this.tallyHits
    if (hits.size === 0) return
    if (own) this.tallyOwn = new Map()
    else this.tallyHits = new Map()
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
    if (run.def.exitedBy !== undefined) enemies.applySkillOneMore(enemy, run.def.exitedBy)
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

  /**
   * An enemy was defeated: every `kill-count-vulnerability` holder still on the field counts it (OnListenCharacterDie TeamDark); the
   * one that reaches its count has its insert waiting for the action's end (`killCountInserts`). Defeats past the count before the
   * insert runs are counted and then lost (the insert sets the count back to 0).
   */
  private countDefeat(enemy: UnitId): void {
    const { enemies } = this.battle
    for (const holder of enemies.ids) {
      if (holder === enemy) continue
      const def = this.of<KillCountVulnerability>(holder, 'kill-count-vulnerability')[0]
      if (def === undefined) continue
      let run = this.killCounts.get(holder)
      if (run === undefined) {
        run = { count: 0, pending: false, fired: false }
        this.killCounts.set(holder, run)
      }
      if (run.fired && !def.repeats) continue
      run.count += 1
      if (run.count === def.count && !run.pending) run.pending = true
    }
  }

  /** Told when a `kill-count-vulnerability` insert fires, with its holder (job pf-cc: Laughter's End removes Wicked Grin). */
  readonly killCountListeners: ((holder: UnitId) => void)[] = []

  /** The waiting `kill-count-vulnerability` inserts (after the action): a layer of DMG taken on every enemy on the field. */
  private killCountInserts(): void {
    const { enemies } = this.battle
    for (const [holder, run] of this.killCounts) {
      if (!run.pending) continue
      run.pending = false
      const def = this.of<KillCountVulnerability>(holder, 'kill-count-vulnerability')[0]
      if (def === undefined || !enemies.has(holder)) continue
      run.count = 0
      run.fired = true
      for (const f of this.killCountListeners) f(holder)
      for (const e of enemies.ids) {
        const before = this.laughter.get(e)
        this.laughter.set(e, { layers: Math.min(def.maxLayers, (before?.layers ?? 0) + 1), perLayer: def.perLayer, turns: def.turns })
      }
    }
  }

  /** The end of `unit`'s own turn: one of its turns of the defeat-count DMG taken goes; at 0 the layers go. */
  private laughterTurnEnd(unit: UnitId): void {
    const run = this.laughter.get(unit)
    if (run === undefined) return
    run.turns -= 1
    if (run.turns <= 0) this.laughter.delete(unit)
  }

  /** The defeat-count DMG taken on `enemy` (layers, turns left), for reports and tests. */
  laughterOf(enemy: UnitId): { layers: number, turns: number } | undefined {
    const run = this.laughter.get(enemy)
    return run === undefined ? undefined : { layers: run.layers, turns: run.turns }
  }

  /** An ally's hit on a `first-hit-charm` holder that has not been set off: the attack in progress counts for it. */
  private noteCharmHit(attacker: UnitId, enemy: UnitId, chance: number): void {
    if (!(chance >= 0.5) || !this.battle.party.has(attacker)) return
    if (this.charmState.get(enemy) === 'done' || this.charmState.get(enemy) === 'pending') return
    if (this.of<FirstHitCharm>(enemy, 'first-hit-charm').length === 0) return
    ;(this.battle.attackInProgress?.standalone === true ? this.charmOwn : this.charmHits).add(enemy)
  }

  /** Whether a charm holder can be set off, or its insert can run: standing, not Weakness Broken or Frozen, able to act. */
  private charmFree(enemy: UnitId): boolean {
    const { enemies } = this.battle
    return enemies.has(enemy) && !enemies.isBroken(enemy) && !enemies.isFrozen(enemy) && enemies.canActOutOfTurn(enemy)
  }

  /** The end of an attack (OnAfterBeingAttacked): each charm holder it hit that is free is set off (its Punchline now, its insert later). */
  private charmAttack(own = false): void {
    const hits = own ? this.charmOwn : this.charmHits
    if (hits.size === 0) return
    if (own) this.charmOwn = new Set()
    else this.charmHits = new Set()
    for (const enemy of hits) {
      const def = this.of<FirstHitCharm>(enemy, 'first-hit-charm')[0]
      if (def === undefined || (this.charmState.get(enemy) ?? 'ready') !== 'ready' || !this.charmFree(enemy)) continue
      this.charmState.set(enemy, 'pending')
      if (def.punchline > 0) this.battle.elation.gainPunchline(def.punchline, enemy)
    }
  }

  /** The waiting charm inserts (after the action): aborted if the holder is no longer free, else one effect (drawn) or all at their chances. */
  private charmInserts(): void {
    const { enemies, timeline } = this.battle
    for (const [enemy, state] of this.charmState) {
      if (state !== 'pending') continue
      const def = this.of<FirstHitCharm>(enemy, 'first-hit-charm')[0]
      if (def === undefined || !enemies.has(enemy)) {
        this.charmState.set(enemy, 'done')
        continue
      }
      if (!this.charmFree(enemy)) {
        this.charmState.set(enemy, def.retriesOnAbort ? 'ready' : 'done')
        this.charmsRun.push({ enemy, at: timeline.now, effect: 'aborted' })
        continue
      }
      this.charmState.set(enemy, 'done')
      timeline.newAdvanceGroup()
      const draws = this.battle.random
      if (draws === undefined) {
        for (const x of def.effects) this.charmEffect(enemy, x, x.chance, false)
        this.charmsRun.push({ enemy, at: timeline.now, effect: 'expected' })
        continue
      }
      const pick = draws.choose(def.effects.map((x) => x.chance))
      const x = pick >= 0 ? def.effects[pick] : undefined
      if (x !== undefined) this.charmEffect(enemy, x, 1, true)
      this.charmsRun.push({ enemy, at: timeline.now, effect: x?.effect ?? 'none' })
    }
  }

  /** One charm effect at weight `w` (1 when drawn). */
  private charmEffect(enemy: UnitId, x: CharmEffect, w: number, drawn: boolean): void {
    const { enemies, timeline } = this.battle
    const moving = (id: UnitId) => timeline.has(id) && !timeline.isSuspended(id)
    switch (x.effect) {
      case 'atk-up':
        this.charmAtk.set(enemy, (this.charmAtk.get(enemy) ?? 0) + w * x.value)
        break
      case 'advance-enemies':
        for (const id of [...enemies.ids]) if (moving(id)) timeline.advance(id, w * x.value)
        break
      case 'stun-teammates':
        for (const id of [...enemies.ids]) {
          if (id === enemy) continue
          // Expected value: the skipped turn(s) as full gauges of delay; drawn: the next turn skipped (a longer stun's other turns
          // as delay, the engine skipping one turn at a time).
          const delay = drawn ? x.delay + (x.turns - 1) : x.delay + x.turns
          if (moving(id) && w * delay > 0) timeline.delay(id, w * delay)
          if (drawn) {
            enemies.skipNextTurn(id, 'charm-stun')
            this.charmStunned.add(id)
          }
        }
        break
    }
  }

  /** A charm holder's state ('ready' / 'pending' / 'done'; undefined: never hit or none), for reports and tests. */
  charmOf(enemy: UnitId): 'ready' | 'pending' | 'done' | undefined {
    return this.charmState.get(enemy)
  }

  /** The War Armor of `enemy` (`WarArmor`), full the first time it is asked for; undefined for an enemy without one. */
  private armorRun(enemy: UnitId): ArmorRun | undefined {
    const known = this.armors.get(enemy)
    if (known !== undefined) return known
    if (!this.battle.enemies.known(enemy)) return undefined
    const def = this.of<WarArmor>(enemy, 'war-armor')[0]
    if (def === undefined) return undefined
    const run: ArmorRun = { def, layers: def.layers }
    this.armors.set(enemy, run)
    return run
  }

  /** The War Armor layers `enemy` has left (undefined: it has no War Armor), for reports and tests. */
  warArmorOf(enemy: UnitId): number | undefined {
    return this.armorRun(enemy)?.layers
  }

  /**
   * The DMG multiplier the holder's unfiltered DMG reductions give a hit no kit prices, from a mode's battle event (Pure Fiction's
   * Concordant Truce): War Armor's AllDamageReduce while a layer is left (Monster_W4_Claymore_00_Ability.json, no attack-type filter)
   * and a held DMG-taken reduction for every attack type or Elation DMG (Book-Smart: Monster_W5_JK_00_Ability.json StackProperty
   * AllDamageReduce, no filter; its ElationDamage filter is on the listener that removes it later). Multiplied, as the kernel path's
   * FINAL_DMG_MULTIPLY entries are. Local fork 2026-12-19 (HSR ledger 221, rec-0933: Truce hits on Reading Materials halved, on a War
   * Armor holder x0.9). And an unbroken Safeguard's AllDamageReduce (`MCommon_SuperArmor`, GlobalModifier_Monster.json: OnStack
   * StackProperty AllDamageReduce on the owner, no filter; local fork 2026-12-20, HSR ledger 224: rec-0151's Truce hits on an unbroken
   * Heartbreaker are x0.4 to the unit). Not read for the Truce, so left out: Tenacious Resolve, stances, Lasting Antibac.
   */
  stageHitMultiplier(enemy: UnitId): number {
    let m = 1
    const armor = this.armorRun(enemy)
    if (armor !== undefined && armor.layers > 0 && armor.def.dmgReduction > 0) m *= 1 - armor.def.dmgReduction
    for (const x of this.of<SuperArmor>(enemy, 'super-armor')) {
      if (x.dmgReduction > 0 && !this.superArmorBroken(enemy, x)) m *= 1 - x.dmgReduction
    }
    for (const def of this.of<DmgTakenReduction>(enemy, 'dmg-taken-reduction')) {
      if (!(def.reduction > 0) || !this.dispels.holds(enemy, def)) continue
      if (def.attackTypes.includes('all') || def.attackTypes.includes('ElationDamage')) m *= 1 - def.reduction
    }
    return m
  }

  /**
   * The DMG taken a mode battle event's hit on `enemy` gets from the holder's stage mechanics (Pure Fiction's Concordant Truce; added
   * to its DMG taken, as the kernel path's VULNERABILITY entries are): a broken Safeguard's AllDamageTypeTakenRatio (`MCommon_SuperArmorBreak`,
   * GlobalModifier_Monster.json, no filter) and the death blasts' DMG taken (Juvenile Sting's Entomon Eulogy, `Monster_SW_Boss_00_DamageTakenUp`:
   * StackProperty AllDamageTypeTakenRatio = per layer x layers, no filter). Local fork 2026-12-20 (HSR ledger 224, rec-0151: Truce hits
   * on a Heartbreaker with one Eulogy layer +0.1, on a broken Moonlit Pegasus with four +0.4, to the unit). Left out (not read for the
   * Truce): Laughter's End, the tally state's exit DMG taken.
   */
  stageHitVulnerability(enemy: UnitId): number {
    if (!this.battle.enemies.known(enemy)) return 0
    let v = this.deathBlastDmgTaken(enemy)
    for (const x of this.of<SuperArmor>(enemy, 'super-armor')) if (x.brokenDmgTaken > 0 && this.superArmorBroken(enemy, x)) v += x.brokenDmgTaken
    return v
  }

  /**
   * A mode battle event's attack (Pure Fiction's Concordant Truce) ended, having hit each of `hit` with the chance given: a War Armor
   * holder hit with a chance of at least one half loses a layer, as from an ally's attack (OnAfterBeingAttacked has no attack-type or
   * team filter: Monster_W4_Claymore_00_Ability.json; rec-0933 1:43, 3/3 -> 2/3), with the delay and its self-hit at the last one;
   * the Energy (ModifySPNew to the attacker) goes to the battle event, so no character gains any. Local fork 2026-12-19 (ledger 221).
   */
  stageAttack(by: UnitId, hit: ReadonlyMap<UnitId, number>): void {
    for (const [enemy, chance] of hit) {
      if (!(chance >= 0.5) || (this.armorRun(enemy) === undefined && !this.stackShields.has(enemy))) continue
      if (!this.armorOwn.has(enemy)) this.armorOwn.set(enemy, by)
    }
    this.armorAttack(true)
  }

  /** An ally's hit on a War Armor holder: the attack in progress counts once for it, credited to the first attacker that hit it. */
  private noteArmorHit(attacker: UnitId, enemy: UnitId, chance: number): void {
    if (!(chance >= 0.5) || !this.battle.party.has(attacker) || (this.armorRun(enemy) === undefined && !this.stackShields.has(enemy))) return
    const into = this.battle.attackInProgress?.standalone === true ? this.armorOwn : this.armorHits
    if (!into.has(enemy)) into.set(enemy, attacker)
  }

  /**
   * The end of an attack (OnAfterBeingAttacked; `own`: a standalone one): each War Armor holder it hit that still stands loses a layer;
   * the last one destroys the armor (the attacker's Energy, the delay, then its own hit on itself with no layer left); with none left,
   * the smaller hit.
   */
  private armorAttack(own = false): void {
    const hits = own ? this.armorOwn : this.armorHits
    if (hits.size === 0) return
    if (own) this.armorOwn = new Map()
    else this.armorHits = new Map()
    const { enemies, party, timeline } = this.battle
    for (const [enemy, attacker] of hits) {
      // A standing stack shield takes the attack instead (War Armor is off meanwhile; src/battle/stackShield.ts).
      if (enemies.has(enemy) && this.stackShields.attacked(enemy, attacker)) continue
      const run = this.armorRun(enemy)
      // A holder the attack took to 0 HP (in limbo until the settle) still counts it: the controller keeps through the deathrattle
      // (BehaviorFlag KeepOnDeathrattle) and its Energy for the attacker is not gated by the holder being alive (WA-D).
      const standing = enemies.has(enemy)
      if (run === undefined || !(standing || enemies.inLimbo(enemy))) continue
      if (run.layers > 1) {
        run.layers -= 1
        continue
      }
      if (run.layers === 1) {
        // Data order (MMonster_Heaven_StoneShieldController OnAfterBeingAttacked, Layer 1): ModifySPNew on the attacker, ModifyActionDelay,
        // the layer to 0, then DamageByAttackProperty on itself (so its hit is not reduced by the armor). Only the floating text and the
        // effect check ByTargetAliveState; the Energy does not. A holder at 0 HP has no delay or self-hit that could matter.
        run.layers = 0
        if (party.has(attacker) && !party.get(attacker).downed) {
          party.gainEnergy(attacker, run.def.energyRatio * party.get(attacker).maxEnergy, { fixed: !run.def.energyScaled })
        }
        this.warArmorDestroyed.push({ enemy, by: attacker, at: timeline.now })
        if (!standing) continue
        if (run.def.destroyDelay > 0 && timeline.has(enemy) && !timeline.isSuspended(enemy)) timeline.delay(enemy, run.def.destroyDelay)
        this.armorSelfHit(enemy, run.def.destroyDamage)
        continue
      }
      if (!standing) continue
      this.armorSelfHit(enemy, run.def.afterDamage)
    }
  }

  /**
   * War Armor's hit on its own holder: `share` x its Max HP, fixed DMG (no DEF, RES, DMG taken or reduction); no killer. Data: the four
   * self-hit tasks are `FinalFormulaType "ByBaseDamage"`, `AttackType "Pursued"` (Monster_W4_Claymore_00_Ability.json), as Atrophy DMG
   * (ledger 214); rec-0933's popups are exactly 10% / 30% of Max HP, also under Surging Grit (local fork 2026-12-19, ledger 221; was
   * mitigated like a hit, `plainHit`, ~x0.45).
   */
  private armorSelfHit(enemy: UnitId, share: number): void {
    const { enemies } = this.battle
    if (!(share > 0) || !enemies.has(enemy)) return
    const amount = share * enemies.maxHp(enemy)
    if (amount > 0) enemies.takeDamage(enemy, amount)
  }

  /**
   * The end of `unit`'s own turn (OnPhase2): a War Armor holder that acted in it and is not Weakness Broken, Frozen or blocked from
   * acting (the controller's Break / STAT_CTRL / DisableAction guards) has its layers full again.
   */
  private armorTurnEnd(unit: UnitId): void {
    const turn = this.armorTurn
    this.armorTurn = undefined
    if (turn?.unit !== unit || !turn.acted) return
    const { enemies } = this.battle
    const run = this.armorRun(unit)
    if (run === undefined || !enemies.has(unit) || this.stackShields.holds(unit)) return
    if (enemies.isBroken(unit) || enemies.isFrozen(unit) || !enemies.canActOutOfTurn(unit)) return
    run.layers = run.def.layers
  }

  /** Its `StackCounter`: its `enteredBy` attack gives the stacks; using its `release` attack ends the state. */
  private counterAction(enemy: UnitId, attack: string): void {
    const run = this.counters.get(enemy)
    if (run === undefined) return
    if (attack === run.def.enteredBy) run.stacks = run.def.stacks
    else if (attack === run.def.release) run.stacks = 0
  }

  /** An ally's hit on a `StackCounter` enemy holding stacks: a counter after the attack, once per ally per turn. */
  private noteCounter(attacker: UnitId, enemy: UnitId, chance: number): void {
    const run = this.counters.get(enemy)
    if (run === undefined || run.stacks <= 0 || !(chance >= 0.5) || !this.battle.party.has(attacker)) return
    // The game's trigger asks that it is not controlled, disabled or broken (no mark, no stack spent otherwise).
    const { enemies } = this.battle
    if (!enemies.canActOutOfTurn(enemy) || enemies.isBroken(enemy) || enemies.isFrozen(enemy)) return
    if (run.marked.has(attacker)) return
    run.marked.add(attacker)
    run.due.push(attacker)
  }

  /** The end of an attack: each counter it set off, while the enemy can act and still holds stacks. */
  private counterAttacks(): void {
    const { enemies } = this.battle
    for (const [enemy, run] of this.counters) {
      const due = run.due.length
      run.due = []
      for (let i = 0; i < due; i++) {
        // Not while it cannot act (Weakness Broken, Frozen, or a state that disables it: `Enemies.canActOutOfTurn`).
        if (!enemies.canActOutOfTurn(enemy) || run.stacks <= 0 || enemies.isBroken(enemy) || enemies.isFrozen(enemy)) break
        run.stacks -= 1
        enemies.useAttack(enemy, run.def.counter)
        if (run.stacks <= 0) this.endCounter(enemy, run)
      }
    }
  }

  /** The stacks run out or a break ends the state: its release is skipped, its OneMorePerTurn back (`restartsExtraActions`). */
  private endCounter(enemy: UnitId, run: CounterRun): void {
    const { enemies } = this.battle
    run.stacks = 0
    run.due = []
    if (!enemies.known(enemy)) return
    if (run.def.restartsExtraActions) enemies.restartOneMore(enemy)
    enemies.skipStep(enemy, run.def.release)
  }

  /** The stacks of a `StackCounter` enemy, for reports and tests (undefined: it has none). */
  counterOf(enemy: UnitId): number | undefined {
    return this.counters.get(enemy)?.stacks
  }

  /** The charge state of `enemy` (`ChargeState`), for reports and tests: mode, gauge, counter left. */
  chargeOf(enemy: UnitId): { mode: ChargeRun['mode'], gauge: number, counter: number, protections: boolean } | undefined {
    const run = this.charges.get(enemy)
    return run === undefined ? undefined : { mode: run.mode, gauge: run.gauge, counter: run.counter, protections: run.protections }
  }

  /** The fullest gauge (0 to 1) among enemies on the field charging a `ChargeState`; 0 when none is (policy quantity `battle.charge_gauge`). */
  fullestChargeGauge(): number {
    let most = 0
    for (const [enemy, run] of this.charges) if (run.mode === 'charging' && this.battle.enemies.has(enemy)) most = Math.max(most, run.gauge)
    return most
  }

  /**
   * The interactions of one kind `enemy`'s spec lists, in order. Read-only: the list is kept per spec list and kind (a spec's
   * interactions are stage data, never changed in a battle; this runs several times for every price, perf-2026-12.md).
   */
  private of<T extends { kind: string }>(enemy: UnitId, kind: T['kind']): readonly T[] {
    const all = this.battle.enemies.specOf(enemy).interactions
    if (all === undefined) return NO_INTERACTIONS as unknown as readonly T[]
    let byKind = this.ofCache.get(all)
    if (byKind === undefined) {
      byKind = new Map()
      this.ofCache.set(all, byKind)
    }
    let found = byKind.get(kind)
    if (found === undefined) {
      found = Object.freeze(all.filter((x) => x.kind === kind))
      byKind.set(kind, found)
    }
    return found as unknown as readonly T[]
  }

  private readonly ofCache = new WeakMap<readonly EnemyInteraction[], Map<string, readonly EnemyInteraction[]>>()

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
    this.traitAppeared(enemy)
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
    this.paired.holderAppeared(enemy)
    const tally = this.of<TallyState>(enemy, 'tally-state')[0]
    if (tally !== undefined && !this.tallies.has(enemy)) this.tallies.set(enemy, { def: tally, inState: false, tally: 0, debuffTurns: 0 })
    const counter = this.of<StackCounter>(enemy, 'stack-counter')[0]
    if (counter !== undefined && !this.counters.has(enemy)) {
      for (const id of [counter.enteredBy, counter.counter, counter.release]) this.attackOf(enemy, id)
      this.counters.set(enemy, { def: counter, stacks: 0, marked: new Set(), due: [] })
    }
    if (this.battle.enemies.phaseOf(enemy) === 1) this.phaseSummons(enemy, 1)
    const charge = this.of<ChargeState>(enemy, 'charge-state')[0]
    if (charge !== undefined) {
      const run: ChargeRun = { def: charge, mode: 'charging', gauge: 0, protections: false, counter: 0, pendingState: false, pendingBreak: false, pendingEmpty: false, drained: 0 }
      if (charge.stateAi?.summonsAttack !== undefined) for (const s of this.linkedOf(enemy)) this.attackOf(s, charge.stateAi.summonsAttack)
      this.charges.set(enemy, run)
      this.startCharging(enemy, run, true)
    }
    const rage = this.of<RageState>(enemy, 'rage-state')[0]
    if (rage !== undefined && !this.rages.has(enemy)) {
      for (const id of [...rage.patterns.flat(), ...(rage.counter !== undefined ? [rage.counter.attack] : [])]) this.attackOf(enemy, id)
      this.rages.set(enemy, { def: rage, count: 0, raging: false, ownerRaging: false, irate: 0, pendingAttack: false, pendingZero: false, using: false })
    }
    // A summon that comes while its summoner's rage is on joins it (the game's RageMarkInRage on a new Moon Rage unit).
    const summoner = enemies.summonerOf(enemy)
    const ownerRage = summoner !== undefined ? this.rages.get(summoner) : undefined
    if (ownerRage?.raging === true && ownerRage.def.summonsExtraActions > 0) enemies.grantOneMorePerTurn(enemy, ownerRage.def.summonsExtraActions)
    const t = this.of<SummonTimer>(enemy, 'summon-timer')[0]
    if (t === undefined) return
    const id = this.timerId(enemy)
    this.battle.addBattleEvent({
      id,
      baseSpd: t.spd,
      takeTurn: () => this.timerTurn(enemy, t),
    })
    if (t.actsAtOnce !== false) this.actsNext(id)
    else if (t.initialGauge !== undefined) this.firstTurnAfter(id, t.initialGauge)
  }

  /** A battle event's first turn after `gauge` of a full gauge (it was just added with a full one). */
  private firstTurnAfter(id: UnitId, gauge: number): void {
    const { timeline } = this.battle
    if (gauge < 1) timeline.advance(id, 1 - gauge)
    else if (gauge > 1) timeline.delay(id, gauge - 1)
  }

  /**
   * A summon timer's turn: while its side has fewer than `fieldBelow` units, `count` of each summon, or with `phases` its owner's
   * phase's slots in order, each ONE summon of the kind behind its odds share most (expected value of the game's random pick: a 50/50
   * slot alternates), first turn after the slot's `delay` gauges.
   */
  private timerTurn(owner: UnitId, t: SummonTimer): void {
    const { enemies } = this.battle
    if (!enemies.has(owner)) return
    // An ally helper made by the timer's summoning ability (`AllyHelper.withTimer`): at its first turn, whatever the field.
    const helper = this.of<AllyHelper>(owner, 'ally-helper')[0]
    if (helper?.withTimer === true) this.bringHelper(owner, helper)
    if (t.fieldBelow !== undefined && enemies.ids.length >= t.fieldBelow) return
    if (t.phases === undefined) {
      enemies.summonFor(owner, t.count)
      return
    }
    const slots = t.phases.find((p) => p.phase === enemies.phaseOf(owner))?.summons ?? []
    let picks = this.timerPicks.get(owner)
    if (picks === undefined) this.timerPicks.set(owner, (picks = new Map()))
    for (const slot of slots) {
      const total = slot.keys.reduce((n, k) => n + (picks.get(k) ?? 0), 0)
      let best = 0
      let bestGap = -Infinity
      slot.keys.forEach((k, i) => {
        const gap = slot.odds[i]! * (total + 1) - (picks.get(k) ?? 0)
        if (gap > bestGap + 1e-12) { best = i; bestGap = gap }
      })
      const key = slot.keys[best]!
      const spec = enemies.specOf(owner).summons?.find((s) => s.spec.name === key)?.spec
      if (spec === undefined) throw new Error(`${enemies.specOf(owner).name}: summon timer summon "${key}" is not one of its summons`)
      const id = enemies.summonOne(owner, spec, slot.delay)
      if (id === undefined) continue
      picks.set(key, (picks.get(key) ?? 0) + 1)
      this.appeared(id)
    }
  }

  // ---------------------------------------------------------------- rage state (`RageState`)

  private readonly rages = new Map<UnitId, RageRun>()

  /** One of the enemy's own attacks by id (a stage file error when it has none). */
  private attackOf(enemy: UnitId, id: string): EnemyAttack {
    const a = this.battle.enemies.profileOf(enemy).attacks.find((x) => x.id === id)
    if (a === undefined) throw new Error(`${this.battle.enemies.specOf(enemy).name}: rage-state names "${id}", not one of its attacks`)
    return a
  }

  /** The rage of `enemy`, for reports and tests: on, its own part, the counter, the enemy attacks counted toward it. */
  rageOf(enemy: UnitId): { raging: boolean, ownerRaging: boolean, irate: number, count: number } | undefined {
    const r = this.rages.get(enemy)
    return r === undefined ? undefined : { raging: r.raging, ownerRaging: r.ownerRaging, irate: r.irate, count: r.count }
  }

  /**
   * An enemy attack: counted toward each standing rage-state enemy's rage, or added to its counter in its rage.
   * The rage starts right after the attack that reaches the count, inside the attacker's turn (review EA-5): the game's
   * MMonster_W2_Lycan_RageControllerV2 OnListenAfterAttack sets Wolf_AttackCount 0 and inserts the rage start at MonsterChangeState
   * priority, which comes before the attacker's next OneMore action (ally Ultimates already come between an enemy's two actions:
   * framework ledger 77), so a raging owner's next action of the same turn is its rage pattern, at its rage SPD.
   * Broken, controlled or blocked, the rage still starts (review EA-1, checked against the data): the controller inserts the owner's
   * Skill07 only when the rank-4 unit is not STAT_CTRL / Break / DisableAction, and otherwise (no rank-3 unit to take it) the level's
   * own BattleEventAbility_Monster_Lycan_RageStart on the attacker or a random Moon Rage unit. Both put MMonster_W2_Lycan_RageMarkV2 on
   * EVERY Moon Rage unit (no Break filter), create the countdown (BattleEvent 20009) and set the level's RageStatus; the owner's
   * RageListener (Monster_W2_LycanKing_00_PassiveSkillInitiate) OnModifierAdd RageMarkV2 then gives its own part with no Break check
   * (SetActionDelay 0, RageStatus, BloodRage). IN-GAME CHECK MR6.
   */
  private rageEnemyAttack(attacker: UnitId): void {
    const { enemies } = this.battle
    for (const [owner, run] of this.rages) {
      if (!enemies.has(owner) || run.using) continue
      if (!run.raging) {
        if (++run.count >= run.def.triggerAttacks) {
          run.count = 0
          this.enterRage(owner, run)
        }
        continue
      }
      const c = run.def.counter
      if (c === undefined || !run.ownerRaging) continue
      run.irate = Math.min(c.max, run.irate + c.perEnemyAttack + (attacker === owner ? c.perOwnAttack : 0))
      // BloodRage inserts Lupine Chase when the count EQUALS the max and the owner is not STAT_CTRL / Break / DisableAction; else the
      // count stays at the max (ally attacks take nothing off at the max) and the next enemy attack asks again (review EA-3).
      if (run.irate >= c.max && this.canInsertAttack(owner)) run.pendingAttack = true
    }
  }

  /** Whether an inserted attack of `enemy` would run now (the game's AbortBehaviorFlags STAT_CTRL / Break / DisableAction). */
  private canInsertAttack(enemy: UnitId): boolean {
    const { enemies } = this.battle
    return enemies.canActOutOfTurn(enemy) && !enemies.isBroken(enemy) && !enemies.isFrozen(enemy)
  }

  /** An ally attack (one per action): each rage counter below its max goes down; taken to 0 from above, the at-zero effect follows. */
  private rageAllyAttack(attacker: UnitId): void {
    if (this.rages.size === 0 || !this.battle.party.has(attacker)) return
    const serial = this.battle.creditedActionSerial
    for (const run of this.rages.values()) {
      const c = run.def.counter
      if (c === undefined || !run.ownerRaging) continue
      if (serial !== undefined && run.allySerial === serial) continue
      run.allySerial = serial
      if (run.irate >= c.max) continue
      const before = run.irate
      run.irate = Math.max(0, run.irate - c.perAllyAttack)
      if (before > 0 && run.irate === 0) run.pendingZero = true
    }
  }

  /** After the action: the at-zero effect, a counter attack at its max. */
  private ragePending(): void {
    const { enemies, timeline } = this.battle
    for (const [owner, run] of this.rages) {
      if (!enemies.has(owner)) continue
      const c = run.def.counter
      if (c === undefined) continue
      if (run.pendingZero) {
        run.pendingZero = false
        if (run.ownerRaging) {
          run.irate = c.atZero.reset
          if (c.atZero.delay > 0) timeline.delay(owner, c.atZero.delay)
          if (c.atZero.toughness > 0 && !enemies.isBroken(owner) && enemies.reduceToughness(owner, c.atZero.toughness, { throughProtection: true })) this.mechanicBreak(owner)
        }
      }
      if (run.pendingAttack) {
        run.pendingAttack = false
        if (run.ownerRaging && this.canInsertAttack(owner)) {
          run.using = true
          // Skill05 itself sets the count to 0: an insert that does not run sets nothing (review EA-3).
          if (enemies.useAttack(owner, c.attack)) run.irate = 0
          run.using = false
        }
      }
    }
  }

  private countdownId(owner: UnitId): string {
    return `${owner}:rage-countdown`
  }

  /** The rage starts: its own part whatever the owner's state (see `rageEnemyAttack`), its summons' part, the countdown. */
  private enterRage(owner: UnitId, run: RageRun): void {
    const { enemies, timeline } = this.battle
    run.raging = true
    run.ownerRaging = true
    const phase = enemies.phaseOf(owner)
    const spd = run.def.spdPct[Math.min(phase, run.def.spdPct.length) - 1] ?? 0
    if (spd !== 0) timeline.modifiers.apply({ id: RAGE_SPD, target: owner, source: owner, spdPct: spd })
    // Its phase's rage loop from the start (MR3: Hoolay's phase-1 rage is his own loop again, AIFlag 1; phase 2 the Barrenness loop).
    const pattern = run.def.patterns[Math.min(phase, run.def.patterns.length) - 1] ?? []
    enemies.setRotation(owner, { opening: [], pattern: pattern.map((id) => this.attackOf(owner, id)) })
    run.irate = run.def.counter?.start ?? 0
    // Acts at once (the game's SetActionDelay 0; its current action's delay cost 0 when it is the one acting).
    const gauge = timeline.gauge(owner)
    if (gauge > 0 && !timeline.isSuspended(owner)) timeline.advance(owner, gauge / ACTION_GAUGE)
    if (run.def.summonsExtraActions > 0) {
      for (const id of enemies.ids) if (enemies.summonerOf(id) === owner) enemies.grantOneMorePerTurn(id, run.def.summonsExtraActions)
    }
    const id = this.countdownId(owner)
    if (!this.battle.isBattleEvent(id)) this.battle.addBattleEvent({ id, baseSpd: run.def.countdownSpd, takeTurn: () => this.endRage(owner, run) })
    else timeline.resume(id, { gauge: ACTION_GAUGE })
    // The countdown's OnAdd (BattleEventAbility_Monster_Lycan_Rage): its own gauge full, then the summon timer's next turn SET to the
    // countdown's + `summonTimerAfterCountdown` AV (framework ledger 128). A set, not a delay: a timer due later comes then too.
    const timer = this.timerId(owner)
    if (timeline.has(timer) && !timeline.isSuspended(timer)) {
      const change = ((timeline.av(id) + run.def.summonTimerAfterCountdown) * timeline.spd(timer) - timeline.gauge(timer)) / ACTION_GAUGE
      if (change > 0) timeline.delay(timer, change)
      else if (change < 0) timeline.advance(timer, -change)
    }
  }

  /** Its own part ends (a Weakness Break, the rage's end): SPD, pattern (its own from the start: AIFlag 1), counter. */
  private endOwnerRage(owner: UnitId, run: RageRun): void {
    const { enemies, timeline } = this.battle
    if (!run.ownerRaging) return
    run.ownerRaging = false
    run.pendingAttack = false
    run.pendingZero = false
    run.irate = 0
    if (timeline.has(owner)) timeline.modifiers.remove(owner, RAGE_SPD)
    if (enemies.known(owner)) enemies.setRotation(owner, undefined)
  }

  /** The rage ends (its countdown's turn, its phase change, its defeat). */
  private endRage(owner: UnitId, run: RageRun): void {
    const { enemies, timeline } = this.battle
    this.endOwnerRage(owner, run)
    if (run.raging) for (const id of enemies.ids) if (enemies.summonerOf(id) === owner) enemies.grantOneMorePerTurn(id, undefined)
    run.raging = false
    const id = this.countdownId(owner)
    if (timeline.has(id) && !timeline.isSuspended(id)) timeline.suspend(id)
  }

  /** Per summon-timer owner: how many of each kind its timer summoned (`timerTurn`'s expected-value pick). */
  private readonly timerPicks = new Map<UnitId, Map<string, number>>()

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
    const full = run.def.counter * enemies.maxHp(owner)
    if (full > 0) run.drained += Math.min(damage, run.counter) / full
    run.counter -= damage
    if (run.counter <= 1e-9) {
      run.counter = 0
      run.pendingBreak = true
    }
  }

  /**
   * The end of an attack (and after each action, for DMG outside an attack): each charge state's `counterHeal` heals every standing
   * ally by the share of the counter taken since the last heal x `counterHeal` x that ally's Max HP. Data: `_Strengthen_Shield`
   * OnListenAfterBeingHitAll (the Guide or its summons hit) HealHP AllLightTeam HealByTargetMaxHP (energy bar before the attack - after)
   * x MDF_ShieldAttack_HealRatio (SkillP03[1]); the last hit that empties it heals its share at once.
   */
  private counterHeals(): void {
    const { party } = this.battle
    for (const [enemy, run] of this.charges) {
      const share = run.drained
      run.drained = 0
      const ratio = run.def.counterHeal
      if (ratio === undefined || !(share > 0)) continue
      for (const unit of party.standing()) party.heal(unit, share * ratio * party.get(unit).maxHp, enemy)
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
    const { enemies, party } = this.battle
    this.counterHeals()
    this.breakPending()
    this.tallyAttack()
    this.killCountInserts()
    this.charmInserts()
    this.ragePending()
    for (const owner of this.pendingClear) for (const def of this.of<ClearSummons>(owner, 'clear-summons')) if (def.onBreak) this.clearSummons(owner, def.summons)
    this.pendingClear.clear()
    const parts = this.partBreaks
    this.partBreaks = []
    for (const { owner, def } of parts) {
      // The game's insert runs only while the summoner stands and is not broken (the part is not broken by its summoner's break).
      if (!enemies.has(owner) || enemies.isBroken(owner) || !(enemies.hp(owner) > 0)) continue
      // In the summoner's charge state the insert heals every ally first (`stateHeal`; data: the Arms' _SkillP01_Insert02_Phase02, run
      // from `_Link`, which Fragrance of Death adds: HealHP AllLightTeam HealByTargetMaxHP SkillP01[3] with the HP Overload display, else [2]).
      if (def.stateHeal !== undefined && this.charges.get(owner)?.mode === 'state') {
        for (const unit of party.standing()) {
          const m = party.get(unit)
          party.heal(unit, (m.hp < 0 ? def.stateHeal.overloaded : def.stateHeal.other) * m.maxHp, owner)
        }
      }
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
    this.startStateAi(enemy, run)
    // The entry is a state change the game inserts at MonsterChangePhase priority with no AbortBehaviorFlags (the Guide's Fragrance of
    // Death, Monster_W4_Pollux_00_IF_Skill05_Phase01): an action block does not stop it (review EA-4; `Enemies.useAttack`).
    if (run.def.enterAttack !== undefined) enemies.useAttack(enemy, run.def.enterAttack, { unblockable: true })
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
        this.endStateAi(enemy, run, true)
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
    if (run !== undefined) this.endSummonsAttack(enemy, run)
    if (run?.mode === 'spent') this.startCharging(enemy, run, false)
  }

  /**
   * Entering the state (`ChargeStateAi`): its phase's state order from the start, its SPD, its linked summons' breaks ended and their
   * state attack. Data: IF_Skill05_Phase02 (AIFlag 3 in phase 2, else 1; _Strengthen adds _Strengthen_SpeedAdded = Skill05[0]; the
   * Arms lose _Reflex and get _Link, whose sub-modifier _PolluxPart_00_IF_Shield runs ExitBreakState + ResetStance; their AI uses
   * Skill02 while holding _Shield).
   */
  private startStateAi(enemy: UnitId, run: ChargeRun): void {
    const ai = run.def.stateAi
    if (ai === undefined) return
    const { enemies, timeline } = this.battle
    const rot = ai.rotations?.find((r) => r.phase === enemies.phaseOf(enemy))
    run.lastStateStep = undefined
    if (rot !== undefined) enemies.setRotation(enemy, { opening: [], pattern: this.attacksOf(enemy, rot.pattern) })
    run.spd = ai.spd ?? 0
    // Entered after its own turn's actions: that turn's end is before the state in the game (the entry is an insert after the turn).
    run.enteredInTurn = timeline.activeTurn?.unit === enemy
    if (run.spd > 0 && timeline.has(enemy)) timeline.modifiers.apply({ id: CHARGE_STATE_SPD, target: enemy, source: enemy, spdPct: run.spd })
    if (ai.summonsAttack === undefined) return
    for (const s of this.linkedOf(enemy)) {
      if (!enemies.has(s)) continue
      enemies.resetToughness(s)
      enemies.setRotation(s, { opening: [], pattern: [this.attackOf(s, ai.summonsAttack)] })
    }
    run.summonsSet = true
  }

  /**
   * The state ends (`ChargeStateAi`; `rotation` false at a phase change, which resets its order itself): the SPD goes, and its own phase
   * order goes on from the step its state order was at (the game's AIFlag: Strengthen's OnDestroy sets 3 back to 1; a step its own order
   * lacks starts it over). Its OneMorePerTurn is back with the break (`statePerTurn` reads the mode).
   */
  private endStateAi(enemy: UnitId, run: ChargeRun, rotation: boolean): void {
    const ai = run.def.stateAi
    if (ai === undefined) return
    const { enemies, timeline } = this.battle
    if (timeline.has(enemy) && timeline.modifiers.has(enemy, CHARGE_STATE_SPD)) timeline.modifiers.remove(enemy, CHARGE_STATE_SPD)
    run.spd = 0
    const rot = ai.rotations?.find((r) => r.phase === enemies.phaseOf(enemy))
    const last = run.lastStateStep
    run.lastStateStep = undefined
    if (!rotation || rot === undefined || !enemies.has(enemy)) return
    const next = last === undefined ? rot.pattern[0] : rot.pattern[(rot.pattern.indexOf(last) + 1) % rot.pattern.length]
    const spec = enemies.specOf(enemy)
    const own = spec.phases?.[enemies.phaseOf(enemy) - 1]?.pattern ?? spec.profile.pattern
    const at = own.findIndex((a) => a.id === next)
    enemies.setRotation(enemy, at > 0 ? { opening: own.slice(at), pattern: own } : undefined)
  }

  /** Its break ended or its phase changed: its linked summons go back to their own order (the game's _Strengthen_Break OnDestroy). */
  private endSummonsAttack(enemy: UnitId, run: ChargeRun): void {
    if (run.summonsSet !== true) return
    run.summonsSet = false
    for (const s of this.linkedOf(enemy)) if (this.battle.enemies.has(s)) this.battle.enemies.setRotation(s, undefined)
  }

  /** The end of one of its turns in the state (`ChargeStateAi.spdPerTurn`): its SPD up by that share more. */
  private stateTurnEnd(enemy: UnitId): void {
    const run = this.charges.get(enemy)
    const per = run?.def.stateAi?.spdPerTurn
    const { timeline } = this.battle
    if (run === undefined || per === undefined || run.mode !== 'state' || !timeline.has(enemy)) return
    if (run.enteredInTurn === true) {
      run.enteredInTurn = false
      return
    }
    run.spd = (run.spd ?? 0) + per
    if (timeline.modifiers.has(enemy, CHARGE_STATE_SPD)) timeline.modifiers.remove(enemy, CHARGE_STATE_SPD)
    timeline.modifiers.apply({ id: CHARGE_STATE_SPD, target: enemy, source: enemy, spdPct: run.spd })
  }

  /**
   * Its per-turn extra action in the state (`Enemies.setPerTurnProbe`, asked after its own action of the turn): none in a turn that
   * used an `alone` step; the restore every other time one of its linked summons is Weakness Broken (Monster_W4_Pollux_00_IF_AI
   * Strengthen groups, "UseSkill01": Break count of CasterSummonedMinions >= 1 and AIFlagSkill04 0 -> 1, Skill04; else AIFlagSkill04 0,
   * Skill01).
   */
  private statePerTurn(enemy: UnitId): EnemyAttack | null | undefined {
    const run = this.charges.get(enemy)
    const ai = run?.def.stateAi
    if (run === undefined || ai === undefined || run.mode !== 'state') return undefined
    const { enemies } = this.battle
    const alone = ai.rotations?.find((r) => r.phase === enemies.phaseOf(enemy))?.alone
    if (run.lastStateStep !== undefined && alone?.includes(run.lastStateStep) === true) return null
    if (ai.restoreAttack === undefined) return undefined
    const broken = this.linkedOf(enemy).some((s) => enemies.has(s) && enemies.isBroken(s))
    if (broken && run.restoreToggle !== true) {
      run.restoreToggle = true
      return this.attackOf(enemy, ai.restoreAttack)
    }
    run.restoreToggle = false
    return undefined
  }

  /**
   * One of its actions (`enemyAction`): a step of its state order is noted; its restore ends every linked summon's break, refills its
   * Toughness and makes it act at once (IF_Skill04_Phase02: Retarget CasterSummonedMinions with Break: ExitBreakState, ResetStance,
   * SetActionDelay 0).
   */
  private chargeStateAction(enemy: UnitId, attack: string): void {
    const run = this.charges.get(enemy)
    const ai = run?.def.stateAi
    if (run === undefined || ai === undefined) return
    const { enemies } = this.battle
    if (run.mode === 'state' && ai.rotations?.find((r) => r.phase === enemies.phaseOf(enemy))?.pattern.includes(attack) === true) run.lastStateStep = attack
    if (attack !== ai.restoreAttack) return
    for (const s of this.linkedOf(enemy)) {
      if (!enemies.has(s) || !enemies.isBroken(s)) continue
      enemies.resetToughness(s)
      this.actsNext(s)
    }
  }

  /** `NegativeHp.fatalAttack`: as that attack of its holder starts, every ally below 0 HP is downed (the Guide's Skill06 Pursued hit). */
  private fatalAction(enemy: UnitId, attack: string): void {
    const def = this.of<NegativeHp>(enemy, 'negative-hp')[0]
    if (def?.fatalAttack !== attack) return
    const { party } = this.battle
    for (const unit of party.standing()) {
      // A memosprite whose owner this loop downed has left the party (job as-n2-calib: Little Ica after Hyacine).
      if (!party.has(unit) || party.get(unit).downed || !(party.get(unit).hp < 0)) continue
      this.countdown.delete(unit)
      party.knockDown(unit)
    }
  }

  // ---------------------------------------------------------------- Apocalyptic Shadow boss traits and helpers (2026-12-06)

  /** Per `timed-vulnerability` holder: when its current phase started (action value). */
  private readonly phaseStart = new Map<UnitId, number>()
  /** Per `skill-state` holder: the state it is in (index into `states`), if any. */
  private readonly stances = new Map<UnitId, number>()
  /** `count-protection` holders whose protection holds now. */
  private readonly counted = new Set<UnitId>()
  /** Per `layered-reduction` holder: layers left and their size. */
  private readonly layers = new Map<UnitId, { left: number, perLayer: number, def: LayeredReduction }>()
  /** Per `marked-summons` summoner: its marked summons. */
  private readonly marked = new Map<UnitId, Set<UnitId>>()
  /** Marked summons the allies defeated, and the team's DMG per one (`MarkedSummons.teamDmgPerKill`). */
  private soulKills = 0
  private soulDmg = 0
  /** Summoners whose summons leave after the action (`ClearSummons.onBreak`). */
  private readonly pendingClear = new Set<UnitId>()
  /** Per `ally-helper` holder: the helper's run. */
  private readonly helpers = new Map<UnitId, HelperRun>()

  /** The `timed-vulnerability` layers `holder` gives now (0 when it is not on the field). */
  frenzyLayers(holder: UnitId): number {
    const def = this.of<TimedVulnerability>(holder, 'timed-vulnerability')[0]
    const start = this.phaseStart.get(holder)
    if (def === undefined || start === undefined || !this.battle.enemies.has(holder)) return 0
    const elapsed = this.battle.timeline.now - start
    if (elapsed < def.first - 1e-9) return 0
    return Math.min(def.maxLayers, 1 + Math.floor((elapsed - def.first) / def.interval + 1e-9))
  }

  /** The other enemies standing, for an `enemy-count-aura` holder (capped). */
  private auraCount(holder: UnitId, def: EnemyCountAura): number {
    const { enemies } = this.battle
    if (!enemies.has(holder)) return 0
    return Math.min(def.maxLayers, enemies.ids.filter((id) => id !== holder).length)
  }

  /**
   * The Weakness Types `enemy` has now (all seven for 'all'), applied ones included: the data's `WeaknessCount` template asks
   * `ByHasStanceWeak` per Type, which sees an implant or Sublimation too (framework ledger 216: 13 hits of rec-0041 / rec-0030 equal
   * the sim with Anaxa's applied Types counted, to 4-5 digits). An expected count when implants landed at a chance (K22).
   */
  private weaknessCount(enemy: UnitId): number {
    return appliedWeaknessTypes(this.battle, enemy)
  }

  /** The trait buffs on hits on `enemy`: time stacks, Weakness count, the count aura, Steam Wash layers, a stance's DMG reduction. */
  private traitBuffs(enemy: UnitId): InjectedBuff[] {
    const { enemies } = this.battle
    const out: InjectedBuff[] = []
    for (const holder of enemies.ids) {
      for (const def of this.of<TimedVulnerability>(holder, 'timed-vulnerability')) {
        const n = this.frenzyLayers(holder)
        if (n > 0 && def.perLayer > 0) out.push({ stat: 'VULNERABILITY', value: n * def.perLayer, target: 'team', label: 'Nightmare of Battlegrounds (enemy DMG taken per layer)' })
      }
      for (const def of this.of<EnemyCountAura>(holder, 'enemy-count-aura')) {
        const n = this.auraCount(holder, def)
        if (n > 0 && def.dmgReduction > 0) out.push({ stat: 'FINAL_DMG_MULTIPLY', value: -Math.min(0.99, n * def.dmgReduction), target: 'team', label: 'Stellar Aegis (enemy DMG reduction per other enemy)' })
      }
    }
    const summoner = enemies.summonerOf(enemy)
    const counted = [
      ...this.of<WeaknessCountDmg>(enemy, 'weakness-count-dmg'),
      ...(summoner !== undefined ? this.of<WeaknessCountDmg>(summoner, 'weakness-count-dmg').filter((d) => d.summons) : []),
    ]
    for (const def of counted.slice(0, 1)) {
      const r = def.base - def.perWeakness * this.weaknessCount(enemy)
      if (r > 1e-12) out.push({ stat: 'FINAL_DMG_MULTIPLY', value: -Math.min(0.99, r), target: 'team', label: 'Tenacious Resolve (DMG reduction by Weakness count)' })
      else if (r < -1e-12) out.push({ stat: 'VULNERABILITY', value: -r, target: 'team', label: 'Tenacious Resolve (DMG taken by Weakness count)' })
    }
    const l = this.layers.get(enemy)
    if (l !== undefined && l.left > 0) out.push({ stat: 'FINAL_DMG_MULTIPLY', value: -Math.min(0.99, l.left * l.perLayer), target: 'team', label: 'Lasting Antibac (DMG reduction per layer)' })
    const st = this.stanceOf(enemy)
    if (st !== undefined && st.dmgReduction > 0) out.push({ stat: 'FINAL_DMG_MULTIPLY', value: -st.dmgReduction, target: 'team', label: `${st.name} (stance DMG reduction)` })
    for (const def of this.of<DmgTakenReduction>(enemy, 'dmg-taken-reduction')) {
      if (!(def.reduction > 0) || !this.dispels.holds(enemy, def)) continue
      if (def.attackTypes.includes('all')) {
        out.push({ stat: 'FINAL_DMG_MULTIPLY', value: -def.reduction, target: 'team', label: def.dispel !== undefined ? 'Dispellable DMG-taken reduction' : 'DMG-taken reduction' })
        continue
      }
      const exceptAbilityKinds = Object.entries(DMG_TAKEN_ATTACK_TYPES).filter(([t]) => !def.attackTypes.includes(t)).flatMap(([, kinds]) => kinds)
      out.push({
        stat: 'FINAL_DMG_MULTIPLY', value: -def.reduction, target: 'team', label: 'DMG-taken reduction by attack type',
        ...(exceptAbilityKinds.length > 0 && { exceptAbilityKinds }), ...(!def.attackTypes.includes('ElationDamage') && { exceptElation: true }),
      })
    }
    return out
  }

  private stanceOf(enemy: UnitId): SkillState['states'][number] | undefined {
    const i = this.stances.get(enemy)
    const def = this.of<SkillState>(enemy, 'skill-state')[0]
    return i === undefined || def === undefined ? undefined : def.states[i]
  }

  /** 1 + an enemy's DMG dealt boosts now: Steam Wash, Stellar Aegis, its stance, a mark. */
  private outgoingOf(enemy: UnitId): number {
    const { enemies } = this.battle
    let up = 0
    const l = this.layers.get(enemy)
    if (l !== undefined && l.left > 0) up += l.def.dmgDealt
    for (const holder of enemies.ids) for (const def of this.of<EnemyCountAura>(holder, 'enemy-count-aura')) up += this.auraCount(holder, def) * def.dmgDealt
    up += this.stanceOf(enemy)?.dmgDealt ?? 0
    up += this.dispels.dmgDealt(enemy)
    up += this.stackShields.dmgDealt(enemy)
    const summoner = enemies.summonerOf(enemy)
    if (summoner !== undefined && this.marked.get(summoner)?.has(enemy) === true) up += this.of<MarkedSummons>(summoner, 'marked-summons')[0]?.markedDmgDealt ?? 0
    // A charm's ATK up (MCommon_AttackRatioUp): the enemy's hits scale with its ATK, a factor of its own.
    return (1 + up) * (1 + (this.charmAtk.get(enemy) ?? 0))
  }

  /**
   * A hit no kit prices (an ally helper's, a death blast) on `enemy`: `amount` x DEF 0.5 (equal levels; a DEF_PEN on it lowers it) x its RES to `element`
   * x the toughness factor (0.9 unbroken) x the DMG taken / reduction rules on it that hold for any attacker (the mode's and these
   * mechanics'). An approximation (no CRIT, no attacker-side buffs): IN-GAME CHECK.
   */
  private plainHit(enemy: UnitId, element: Element, amount: number): number {
    const { enemies } = this.battle
    if (!enemies.has(enemy) || !(amount > 0)) return 0
    if (this.immuneTo(enemy).includes(element)) return 0
    const spec = enemies.specOf(enemy)
    const weak = this.battle.isWeakTo(enemy, element)
    const res = spec.res?.[element] ?? (weak ? 0 : spec.profile.res)
    let resPen = 0
    let defPen = 0
    let vuln = 0
    let final = 0
    let mult = 1
    for (const b of [...this.battle.modeBuffsOn(enemy), ...this.injectedBuffs(enemy, element)]) {
      // A hit no kit prices is none of the AttackTypes a gated reduction lists (a death blast, the helper's True DMG).
      if (b.damageType !== undefined || b.abilityKind !== undefined || b.exceptAbilityKinds !== undefined || b.exceptElation === true) continue
      if (b.stat === 'RES_PEN') resPen += b.value
      else if (b.stat === 'DEF_PEN') defPen += b.value
      else if (b.stat === 'VULNERABILITY') vuln += b.value
      else if (b.stat === 'FINAL_DMG') final += b.value
      else if (b.stat === 'FINAL_DMG_MULTIPLY') mult *= 1 + b.value
    }
    const toughness = enemies.isBroken(enemy) ? 1 : 0.9
    // DEF multiplier at equal levels: (L + 20) / ((L + 20) x (1 - DEF reduction) + (L + 20)) = 1 / (2 - DEF reduction).
    const def = 1 / (1 + Math.max(0, 1 - defPen))
    return amount * def * Math.max(0, 1 - (res - resPen)) * (1 + vuln) * Math.max(0, 1 + final) * mult * toughness
  }

  /**
   * `attacker` (an enemy) emptied a Toughness layer of `enemy` that was not its last by its own Toughness reduction: its own Break DMG
   * (`EnemySpec.ownBreak`). The countdown event goes to the reduction's attacker, the enemy (`DamageStance` AttackerTargetType
   * ModifierOwnerEntity / the Caster), whose `TriggerStanceCountDown_Monster` runs GlobalTaskListTemplate `StanceCountDown_<StanceType>`:
   * ByBreakDamage = AvatarBreakDamage(its level) x element factor x (2 + MaxStance / k) / 4 (k = 30, the unresolved hash read as for
   * an ally, layerBreak in src/battle/battle.ts), priced as `plainHit` (DEF at equal levels, its RES to the element, the DMG taken /
   * reduction rules on it that hold for any attacker, x0.9 unbroken). Ally debuffs (Vulnerability, DEF reduction) are not in it: they
   * are attacker-side buffs in the kernel (an approximation; the three measured popups need the team's x1.12-1.30, TL4). Not credited to
   * an ally (no kill credit, no energy): the game's attacker is the enemy.
   */
  private ownLayerBreak(attacker: UnitId, enemy: UnitId): void {
    const { enemies } = this.battle
    if (!enemies.has(enemy)) return
    const own = enemies.specOf(attacker).ownBreak
    if (own === undefined) {
      throw new Error(`${attacker} emptied a Toughness layer of ${enemy} by its own Toughness reduction but has no own_break (stage file): its Break DMG cannot be priced`)
    }
    const toughnessFactor = 0.5 + enemies.maxToughness(enemy) / 120
    enemies.takeDamage(enemy, this.plainHit(enemy, own.element, own.baseDamage * own.multiplier * toughnessFactor))
  }

  /** An enemy appeared: its phase clock, its ally helper (one per battle: "Allies can only have 1"). */
  private traitAppeared(enemy: UnitId): void {
    const { timeline } = this.battle
    if (this.of(enemy, 'timed-vulnerability').length > 0) this.phaseStart.set(enemy, timeline.now)
    const def = this.of<AllyHelper>(enemy, 'ally-helper')[0]
    if (def === undefined || def.withTimer === true) return
    this.bringHelper(enemy, def)
  }

  /** The ally helper of `enemy` joins (one per battle: "Allies can only have 1"); its first turn after `initialGauge` of a full gauge. */
  private bringHelper(enemy: UnitId, def: AllyHelper): void {
    if (this.helpers.size > 0) return
    const id = `${enemy}:ally-helper`
    const run: HelperRun = { def, id, holder: enemy, charge: 0, insertReady: true, turns: 0, enhanced: 0 }
    this.helpers.set(enemy, run)
    this.battle.addBattleEvent({ id, baseSpd: def.spd, takeTurn: () => this.helperTurn(run) })
    this.firstTurnAfter(id, def.initialGauge)
  }

  /** Charge for an ally helper; at the threshold an extra turn at once (one at a time). */
  private chargeHelper(run: HelperRun, n: number): void {
    if (n > 0) run.charge += n
    if (run.charge >= run.def.threshold - 1e-9 && run.insertReady && this.battle.timeline.has(run.id)) {
      run.insertReady = false
      this.battle.grantExtraTurn(run.id)
    }
  }

  /** The ally helper's turn: the Enhanced attack with a full Charge, else the basic one; both on its holder. */
  private helperTurn(run: HelperRun): void {
    const { enemies } = this.battle
    const { def, holder } = run
    if (!enemies.has(holder)) return
    run.turns += 1
    if (run.charge >= def.threshold - 1e-9) {
      run.enhanced += 1
      run.charge -= def.threshold
      run.insertReady = true
      enemies.takeDamage(holder, def.enhanced.trueDmgMaxHp * enemies.maxHp(holder))
      enemies.takeDamage(holder, this.plainHit(holder, def.element, def.enhanced.hpMultiplier * def.maxHp))
      // Forced (the AS Conductor's ForceStanceDamage): through Weakness Protected, whatever its Weakness; else only through a Weakness to
      // its Type, as the basic attack (MoC 1037 King Pom-Pom: Avatar_W5_PamPart_Skill02_Phase02 has no forced DamageStance; local fork
      // 2026-12-14, a fix: the unforced case reduced Toughness without a Weakness).
      const enhancedWeak = def.enhanced.forced ? 1 : this.immuneTo(holder).includes(def.element) ? 0 : this.battle.weaknessChance(holder, def.element)
      if (def.enhanced.toughness > 0 && enemies.has(holder) && !enemies.isBroken(holder) && enhancedWeak > 0) {
        if (enemies.reduceToughness(holder, def.enhanced.toughness * enhancedWeak, { throughProtection: def.enhanced.forced })) this.mechanicBreak(holder)
      }
      const l = this.layers.get(holder)
      if (l !== undefined && l.left > 0) {
        l.left -= 1
        if (l.left === 0 && l.def.emptyTrueDmg > 0) enemies.takeDamage(holder, l.def.emptyTrueDmg * enemies.maxHp(holder))
      }
      this.chargeHelper(run, 0)
      return
    }
    enemies.takeDamage(holder, this.plainHit(holder, def.element, def.basic.hpMultiplier * def.maxHp))
    // Toughness only through a Weakness to its Type, an applied one (an implant) at its chance (`Battle.weaknessChance`).
    const weak = this.battle.weaknessChance(holder, def.element)
    if (def.basic.toughness > 0 && enemies.has(holder) && !enemies.isBroken(holder) && weak > 0 && !this.immuneTo(holder).includes(def.element)) {
      if (enemies.reduceToughness(holder, def.basic.toughness * weak)) this.mechanicBreak(holder)
    }
    if (def.basic.punchline > 0) this.battle.elation.gainPunchline(def.basic.punchline, run.id)
  }

  /** The ally helper of `holder` (`AllyHelper`), for reports and tests. */
  helperOf(holder: UnitId): { id: UnitId, charge: number, turns: number, enhanced: number } | undefined {
    const r = this.helpers.get(holder)
    return r === undefined ? undefined : { id: r.id, charge: r.charge, turns: r.turns, enhanced: r.enhanced }
  }

  /** `layered-reduction` layers left on `enemy` (0: none), for reports and tests. */
  layersOf(enemy: UnitId): number {
    return this.layers.get(enemy)?.left ?? 0
  }

  /** The stance `enemy` is in (`SkillState`), for reports and tests. */
  stanceNameOf(enemy: UnitId): string | undefined {
    return this.stanceOf(enemy)?.name
  }

  /** The marked summons of `summoner` and the marked summons the allies defeated, for reports and tests. */
  marksOf(summoner: UnitId): { marked: UnitId[], defeated: number } {
    return { marked: [...(this.marked.get(summoner) ?? [])], defeated: this.soulKills }
  }

  /** An enemy used an attack: stances, count protection, Steam Wash layers, marks taken back, summons sent away. */
  private traitAction(enemy: UnitId, attack: string): void {
    const { enemies } = this.battle
    for (const def of this.of<SkillState>(enemy, 'skill-state')) {
      const i = def.states.findIndex((s) => s.by === attack)
      if (i >= 0) this.setStance(enemy, def, i)
      else if (def.endsOn.includes(attack)) this.setStance(enemy, def, undefined)
    }
    for (const def of this.of<CountProtection>(enemy, 'count-protection')) {
      if (def.enteredBy !== attack) continue
      this.counted.add(enemy)
      enemies.setToughnessProtection(enemy, true)
    }
    for (const def of this.of<LayeredReduction>(enemy, 'layered-reduction')) if (def.enteredBy === attack) this.setLayers(enemy, def)
    for (const def of this.of<MarkedSummons>(enemy, 'marked-summons')) if (def.collectedBy.includes(attack)) this.marked.get(enemy)?.clear()
    for (const def of this.of<ClearSummons>(enemy, 'clear-summons')) if (def.onSkills.includes(attack)) this.clearSummons(enemy, def.summons)
  }

  /** Marks after an attack's summons came (`marked-summons`): the unmarked summons furthest from their turn first. */
  private markAfter(enemy: UnitId, attack: string): void {
    const { enemies, timeline } = this.battle
    for (const def of this.of<MarkedSummons>(enemy, 'marked-summons')) {
      const base = def.marks[attack]
      if (base === undefined) continue
      const phase = enemies.phaseOf(enemy)
      const override = [...def.phaseMarks].filter((p) => p.phase <= phase).sort((a, b) => b.phase - a.phase)[0]
      const n = base < 0 ? -1 : override !== undefined ? override.count : base
      const set = this.marked.get(enemy) ?? new Set<UnitId>()
      this.marked.set(enemy, set)
      const free = enemies.ids.filter((id) => enemies.summonerOf(id) === enemy && !set.has(id))
        .sort((a, b) => (timeline.has(b) ? timeline.gauge(b) : 0) - (timeline.has(a) ? timeline.gauge(a) : 0))
      for (const id of n < 0 ? free : free.slice(0, n)) set.add(id)
      this.soulDmg = def.teamDmgPerKill
    }
  }

  private setStance(enemy: UnitId, def: SkillState, i: number | undefined): void {
    const { timeline } = this.battle
    const id = 'enemy.stance-spd'
    if (timeline.has(enemy) && timeline.modifiers.has(enemy, id)) timeline.modifiers.remove(enemy, id)
    if (i === undefined) {
      this.stances.delete(enemy)
      return
    }
    this.stances.set(enemy, i)
    const spd = def.states[i]!.spdPct
    if (spd !== 0 && timeline.has(enemy)) timeline.modifiers.apply({ id, target: enemy, source: enemy, spdPct: spd })
  }

  private setLayers(enemy: UnitId, def: LayeredReduction): void {
    const phase = this.battle.enemies.phaseOf(enemy)
    const p = [...def.phases].filter((x) => x.phase <= phase).sort((a, b) => b.phase - a.phase)[0]
    if (p !== undefined) this.layers.set(enemy, { left: p.layers, perLayer: p.perLayer, def })
  }

  /** Its summons leave (forced: no "defeated" effects); only those of `keys` when given (`ClearSummons.summons`). */
  private clearSummons(owner: UnitId, keys?: readonly string[]): void {
    const { enemies } = this.battle
    for (const id of [...enemies.ids]) {
      if (enemies.summonerOf(id) === owner && (keys === undefined || keys.includes(enemies.specOf(id).name))) enemies.forceDefeat(id)
    }
  }

  /** A phase change: the phase clock and the time stacks start over, Steam Wash again, summons sent away, stance and marks gone. */
  private traitPhase(enemy: UnitId): void {
    if (this.of(enemy, 'timed-vulnerability').length > 0) this.phaseStart.set(enemy, this.battle.timeline.now)
    for (const def of this.of<LayeredReduction>(enemy, 'layered-reduction')) if (def.onPhaseChange) this.setLayers(enemy, def)
    for (const def of this.of<ClearSummons>(enemy, 'clear-summons')) if (def.onPhaseChange) this.clearSummons(enemy, def.summons)
    for (const def of this.of<SkillState>(enemy, 'skill-state')) this.setStance(enemy, def, undefined)
    this.marked.get(enemy)?.clear()
  }

  /** A Weakness Break: a stance that ends on it, summons that leave after the attack. */
  private traitBroken(enemy: UnitId): void {
    for (const def of this.of<SkillState>(enemy, 'skill-state')) if (def.endsOnBreak) this.setStance(enemy, def, undefined)
    for (const def of this.of<ClearSummons>(enemy, 'clear-summons')) if (def.onBreak) this.pendingClear.add(enemy)
  }

  /** Per enemy with a `death-punchline`: the DMG the action in progress (its serial; a blast: its own key) dealt to it so far. */
  private readonly actionDamage = new Map<UnitId, { serial: number | string, total: number }>()
  /**
   * Timed buffs and debuffs these mechanics keep as modifiers (killer buffs, death-blast DEF reduction and DMG taken): modifier id -> the
   * kernel stats it carries (a killer buff: its DMG and its SPD, so the kernel's SPD agrees with the timeline's). Killer buffs sit on
   * allies (`attackerInjectedBuffs`), death-blast debuffs on enemies (`injectedBuffs`): a modifier is on one side only.
   */
  private readonly timedBuffs = new Map<string, { stat: 'ELATION' | 'DEF_PEN' | 'DMG_PERCENT' | 'SPD_PERCENT' | 'VULNERABILITY', value: number, label: string }[]>()
  private deathSerial = 0
  /** Every `killer-buff` given: by which enemy, to whom, when (for reports and tests). */
  readonly killerBuffs: { enemy: UnitId, killer: UnitId, at: number }[] = []

  /** DMG on an enemy that has a `death-punchline`, summed per action (the killing attack's DMG for its rating). */
  private noteActionDamage(enemy: UnitId, damage: number, serial: number | string): void {
    if (this.of(enemy, 'death-punchline').length === 0) return
    const before = this.actionDamage.get(enemy)
    this.actionDamage.set(enemy, { serial, total: (before?.serial === serial ? before.total : 0) + damage })
  }

  /** `DeathBlast`: DMG and Toughness to every other enemy standing, then its DEF reduction; kills resolve in the same settle. */
  private deathBlast(enemy: UnitId, def: DeathBlast, wasMarked: boolean): void {
    const { enemies, timeline } = this.battle
    // Its Max HP at death (DP1): without what modifiers removed at its death added (Pure Fiction's wave HP).
    const amount = (wasMarked ? def.markedHpRatio : def.hpRatio) * enemies.maxHpAtDeath(enemy)
    const toughness = wasMarked ? def.markedToughness : def.toughness
    const blast = `blast:${enemy}`
    for (const other of [...enemies.ids]) {
      if (other === enemy) continue
      const dealt = this.plainHit(other, def.element, amount)
      this.noteActionDamage(other, dealt, blast)
      enemies.takeDamage(other, dealt)
      // Toughness only through a Weakness to the blast's Type (the game's StanceDamageType), as for any attack: an applied one (an
      // implant) at its chance (`Battle.weaknessChance`).
      const weak = toughness > 0 && enemies.has(other) && !enemies.isBroken(other) ? this.battle.weaknessChance(other, def.element) : 0
      if (weak > 0 && enemies.reduceToughness(other, toughness * weak)) this.mechanicBreak(other)
      const up = def.dmgTakenUp
      if (up !== undefined && up.perLayer > 0 && up.turns > 0 && enemies.has(other)) {
        // One modifier for the blasting kind (Monster_SW_Boss_00_DamageTakenUp: +1 layer, MaxLayer, LifeTime refreshed), certain.
        const id = `death-blast.dmg-taken:${enemies.specOf(enemy).name}:${other}`
        const layers = Math.min(up.maxLayers, (timeline.modifiers.has(other, id) ? (this.blastLayers.get(id) ?? 0) : 0) + 1)
        this.blastLayers.set(id, layers)
        this.timedBuffs.set(id, [{ stat: 'VULNERABILITY', value: layers * up.perLayer, label: 'Death blast DMG taken' }])
        timeline.modifiers.apply({ id, target: other, source: enemy, debuff: true, duration: { turns: up.turns, tick: 'turnEnd' } })
      }
      const d = def.defDown
      if (d === undefined || !(d.value > 0) || !(d.turns > 0) || !enemies.has(other)) continue
      const chance = Math.min(1, d.chance * (1 + d.effectHitRate) * (1 - (enemies.specOf(other).effectRes ?? 0)))
      if (!(chance > 0)) continue
      // One per blasting enemy (ReplaceByCaster); expected value: the reduction x the chance it landed.
      const id = `death-blast.def-down:${enemy}:${other}`
      this.timedBuffs.set(id, [{ stat: 'DEF_PEN', value: d.value * chance, label: 'Death blast DEF reduction' }])
      timeline.modifiers.apply({ id, target: other, source: enemy, debuff: true, duration: { turns: d.turns, tick: 'turnEnd' } })
    }
  }

  /**
   * `KillerBuff` (OnBeforeDying, killer on the player's team): SPD +spdPct and DMG dealt +dmg on the killer for `turns` of its own
   * turns; one modifier per game buff modifier (else per enemy kind) and killer, so another kill replaces it (Stacking Replace).
   */
  private killerBuff(enemy: UnitId, def: KillerBuff, killer: UnitId): void {
    const { enemies, party, timeline } = this.battle
    if (!party.has(killer) || party.get(killer).downed) return
    const name = enemies.specOf(enemy).name
    const id = `killer-buff:${def.modifier ?? name}:${killer}`
    // The SPD goes to the kernel too (SPD_PERCENT, on the same modifier): the timeline's modifier alone left the kernel's SPD behind,
    // and a kit that reads its SPD from the kernel (Hyacine's Tempestuous Halt at 200) saw two SPDs (local fork 2026-12-13).
    const buffs: { stat: 'DMG_PERCENT' | 'SPD_PERCENT', value: number, label: string }[] = []
    if (def.dmg > 0) buffs.push({ stat: 'DMG_PERCENT', value: def.dmg, label: `${name} killer buff (DMG dealt)` })
    if (def.spdPct !== 0) buffs.push({ stat: 'SPD_PERCENT', value: def.spdPct, label: `${name} killer buff (SPD)` })
    if (buffs.length > 0) this.timedBuffs.set(id, buffs)
    timeline.modifiers.apply({ id, target: killer, source: enemy, ...(def.spdPct !== 0 && { spdPct: def.spdPct }), duration: { turns: def.turns, tick: 'turnEnd' } })
    this.killerBuffs.push({ enemy, killer, at: timeline.now })
  }

  /** `DeathPunchline`: the team's Punchline by the killing action's DMG / Max HP, and the tier's buff for the killer. */
  private deathPunchline(enemy: UnitId, def: DeathPunchline, killer: UnitId | undefined): void {
    const { enemies, party, timeline } = this.battle
    // The insert reads the caster's MaxHP after its death (DP1: Pure Fiction's wave HP is gone by then).
    const maxHp = enemies.maxHpAtDeath(enemy)
    const ratio = def.ratio !== undefined && maxHp > 0 ? (this.actionDamage.get(enemy)?.total ?? 0) / maxHp : 0
    const tier = def.tiers.find((t) => t.below === undefined || ratio < t.below)
    if (tier === undefined) return
    if (tier.punchline > 0) this.battle.elation.gainPunchline(tier.punchline, enemy)
    if (tier.buff === undefined || !(def.buffTurns > 0)) return
    // The killer (a memosprite's kill: its owner); with none standing, the game picks a random ally: split evenly (expected value).
    const standing = this.battle.members.filter((m) => party.has(m.key) && !party.get(m.key).downed).map((m) => m.key)
    const to = killer !== undefined && standing.includes(killer) ? [killer] : standing
    const n = ++this.deathSerial
    for (const unit of to) {
      const id = `death-punchline:${enemy}:${n}:${unit}`
      this.timedBuffs.set(id, [{ stat: tier.buff.stat, value: tier.buff.value / to.length, label: `${enemies.specOf(enemy).name} death passive (killer buff)` }])
      timeline.modifiers.apply({ id, target: unit, source: enemy, duration: { turns: def.buffTurns, tick: 'turnEnd' } })
    }
  }

  /** An enemy left the field: count protection, an ally helper's Charge, a mark's reward, its death passives. */
  private traitDefeated(enemy: UnitId, forced: boolean, killer: UnitId | undefined): void {
    const { enemies } = this.battle
    const summoner = enemies.summonerOf(enemy)
    const wasMarked = summoner !== undefined && this.marked.get(summoner)?.delete(enemy) === true
    if (!forced && killer !== undefined && summoner !== undefined) {
      const run = this.helpers.get(summoner)
      if (run !== undefined) this.chargeHelper(run, run.def.onSummonDefeated)
      if (wasMarked) this.soulKills += 1
    }
    // Death passives (the game's OnDeathrattle): any defeat by damage, whoever dealt it; not a forced one.
    if (!forced) {
      for (const def of this.of<DeathBlast>(enemy, 'death-blast')) this.deathBlast(enemy, def, wasMarked)
      for (const def of this.of<DeathPunchline>(enemy, 'death-punchline')) this.deathPunchline(enemy, def, killer)
      if (killer !== undefined) for (const def of this.of<KillerBuff>(enemy, 'killer-buff')) this.killerBuff(enemy, def, killer)
    }
    this.actionDamage.delete(enemy)
    // Count protection ends the first time fewer stand than it needs.
    for (const holder of [...this.counted]) {
      const def = this.of<CountProtection>(holder, 'count-protection')[0]
      if (def === undefined || !enemies.has(holder)) {
        this.counted.delete(holder)
        continue
      }
      if (enemies.ids.filter((id) => id !== enemy).length < def.fieldAtLeast) {
        this.counted.delete(holder)
        enemies.setToughnessProtection(holder, false)
      }
    }
  }
}
