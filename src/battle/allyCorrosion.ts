import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import type { AllyCorrosion, EnemyInteraction } from '../stage/interactions'
import type { Battle } from './battle'

const EPS = 1e-9

/** One ally's Corrosion: the controller's numbers (the first enemy that gave it), the recoverable HP. */
interface CorrosionRun {
  def: AllyCorrosion
  /** HP under Corrosion (the game's RallyHP line minus current HP), expected value. */
  amount: number
}

/**
 * Corrosion on allies (local fork 2026-12-14, framework job moc1037-gaps; the game's "RallyHP": MoC 1037 Node 1's Dark Sun Gryphon
 * Skill01 and its Archers' Fated End, Monster_AML_Minion02_01_Ability.json MMonster_AML_Minion02_01_RallyHP_Controller_V2 / RallyHP_V2 /
 * RallyHP_V2_Strongth; decode-n1.md section 1b / 1c). Engine:
 * - its `apply` attacks give every ally they target the controller before their hits (AoE: every standing ally; the game's
 *   GriffinTarget_0n.WithServant / AllEnemy);
 * - while it holds, `transfer` of the HP each enemy hit takes stays recoverable (capped at Max HP); no duration, not a debuff;
 * - each attack of the ally heals `heal` x its Corrosion per distinct enemy it hit (a heal: other heals shrink it too); a heal that
 *   reaches the line ends it and the ally's next attack deals +`dmgBonus` DMG;
 * - its `detonate.attack` deals `detonate.ratio` x each ally's Corrosion as extra DMG (DEF and DMG taken apply, as for any enemy hit),
 *   then every ally's Corrosion is gone (no bonus).
 * Readings (IN-GAME CHECK C37-1..C37-4, docs/in-game-checks.md "MoC 1037"): Corrosion survives the wave change; DoT ticks do not
 * convert; a memosprite's attack is credited to its owner (the owner heals); Carol's flat part is not split by its HitSplitRatio.
 */
export class AllyCorrosionRules {
  private readonly runs = new Map<UnitId, CorrosionRun>()
  /** Allies whose next attack has the full-recovery DMG bonus (the value). */
  private readonly strong = new Map<UnitId, number>()
  /** Per attacker in its current action: the enemies it hit; whether it used a bonus. */
  private readonly hitNow = new Map<UnitId, Set<UnitId>>()
  /** Carol's flat DMG per ally, owed at the end of the attack. */
  private detonating: { enemy: UnitId, def: AllyCorrosion, amounts: Map<UnitId, number> } | undefined
  /** Every Corrosion heal and detonation (for reports and tests). */
  readonly log: { ally: UnitId, at: number, event: 'healed' | 'cleared' | 'detonated', amount: number }[] = []

  constructor(
    private readonly battle: Battle,
    private readonly defsOf: (enemy: UnitId) => readonly EnemyInteraction[],
  ) {
    const { timeline, party, enemies } = battle
    const bus = timeline.bus
    bus.on('enemyAction', ({ enemy, attack }) => {
      const def = this.defOf(enemy)
      if (def === undefined) return
      if (def.apply.includes(attack)) {
        const a = enemies.profileOf(enemy).attacks.find((x) => x.id === attack)
        if (a?.target === 'aoe') for (const ally of party.standing()) if (!this.runs.has(ally)) this.runs.set(ally, { def, amount: 0 })
      }
      // Carol reads each target's Corrosion before its hits (Skill04_Phase02: _RallyHP per target, then the hit).
      if (def.detonate !== undefined && attack === def.detonate.attack) this.detonating = { enemy, def, amounts: new Map([...this.runs].map(([ally, run]) => [ally, run.amount])) }
    })
    // Single-target appliers (none on MoC 1037): the allies the attack hit.
    bus.on('allyHit', ({ unit, enemy, attack }) => {
      const def = this.defOf(enemy)
      if (def === undefined || !def.apply.includes(attack) || this.runs.has(unit)) return
      const a = enemies.profileOf(enemy).attacks.find((x) => x.id === attack)
      if (a?.target !== 'aoe') this.runs.set(unit, { def, amount: 0 })
    })
    bus.on('hpLost', ({ unit, amount, cause, source }) => {
      const run = this.runs.get(unit)
      if (run === undefined || cause !== 'damage' || !(amount > 0) || !enemies.known(source)) return
      const m = party.get(unit)
      run.amount = Math.min(Math.max(0, m.maxHp - Math.max(0, m.hp)), run.amount + run.def.transfer * amount)
    })
    bus.on('healed', ({ unit, amount }) => this.healed(unit, amount))
    bus.on('enemyAttackDone', ({ enemy }) => {
      const d = this.detonating
      if (d === undefined || d.enemy !== enemy) return
      this.detonating = undefined
      for (const ally of [...this.runs.keys()]) {
        const flat = d.def.detonate!.ratio * (d.amounts.get(ally) ?? 0)
        if (flat > 0 && party.has(ally) && !party.get(ally).downed) {
          party.takeDamage(ally, flat * enemies.defMultiplier(ally, enemy) * party.damageTakenMultiplier(ally), enemy)
          this.log.push({ ally, at: timeline.now, event: 'detonated', amount: flat })
        }
        this.runs.delete(ally)
      }
    })
    bus.on('actionStarted', ({ actor, owner }) => this.hitNow.set(owner ?? actor, new Set()))
    bus.on('damageDealt', ({ attacker, enemy, chance, kind, ability }) => {
      if (kind !== undefined || ability === 'DOT' || !(chance > 0)) return
      const who = battle.ownerOf(attacker) ?? attacker
      let set = this.hitNow.get(who)
      if (set === undefined) this.hitNow.set(who, (set = new Set()))
      set.add(enemy)
    })
    bus.on('actionUsed', ({ actor, owner }) => this.attackEnd(owner ?? actor))
    bus.on('unitDowned', ({ unit }) => { this.runs.delete(unit); this.strong.delete(unit) })
  }

  /** `ally`'s HP under Corrosion (0: none), for reports and tests. */
  amountOf(ally: UnitId): number {
    return this.runs.get(ally)?.amount ?? 0
  }

  /** Whether `ally` holds the controller. */
  holds(ally: UnitId): boolean {
    return this.runs.has(ally)
  }

  /** Kernel buffs for an attacker's hits: the full-recovery DMG bonus on its next attack. */
  attackerBuffs(attacker: UnitId): InjectedBuff[] {
    const v = this.strong.get(this.battle.ownerOf(attacker) ?? attacker)
    return v !== undefined && v > 0 ? [{ stat: 'DMG_PERCENT', value: v, target: 'self', label: 'Corrosion recovered (next attack)' }] : []
  }

  private defOf(enemy: UnitId): AllyCorrosion | undefined {
    if (!this.battle.enemies.known(enemy)) return undefined
    return this.defsOf(enemy).find((x): x is AllyCorrosion => x.kind === 'ally-corrosion')
  }

  private healed(ally: UnitId, amount: number): void {
    const run = this.runs.get(ally)
    if (run === undefined || !(amount > 0) || !(run.amount > 0)) return
    run.amount -= amount
    if (run.amount > EPS) return
    // Healed to the line: Corrosion ends, the next attack +dmgBonus (RallyHP_V2 OnHPChange -> RallyHP_V2_Strongth).
    this.runs.delete(ally)
    this.strong.set(ally, run.def.dmgBonus)
    this.log.push({ ally, at: this.battle.timeline.now, event: 'cleared', amount })
  }

  /** The end of `ally`'s action: an attack heals heal x Corrosion per distinct enemy hit; a bonus it attacked with is used. */
  private attackEnd(ally: UnitId): void {
    const hit = this.hitNow.get(ally)
    this.hitNow.delete(ally)
    if (hit === undefined || hit.size === 0) return
    const { party } = this.battle
    this.strong.delete(ally)
    const run = this.runs.get(ally)
    if (run === undefined || !(run.amount > 0) || !party.has(ally) || party.get(ally).downed) return
    const amount = Math.min(run.amount, hit.size * run.def.heal * run.amount)
    this.log.push({ ally, at: this.battle.timeline.now, event: 'healed', amount })
    party.heal(ally, amount, ally)
  }
}
