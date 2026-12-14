import type { UnitId } from '../engine/events'
import type { EnemyAttack } from '../enemy/profile'
import type { InjectedBuff } from '../kernel/types'
import type { Devour, EnemyInteraction } from '../stage/interactions'
import type { Battle } from './battle'

/** The `Party` unrestorable-HP key of a Devour (one per devourer). */
const KEY = 'devour:'
/** Ability names of damage that is not an attack (OnAfterBeingAttacked does not see it). */
const NOT_ATTACKS = new Set(['DOT', 'BREAK', 'SUPER_BREAK'])

/** One devourer's Devour now: each character's chance to be the devoured one, its ATK loss, the count left. */
interface DevourRun {
  def: Devour
  /** Per character: the chance it is the devoured one (its aggro share among the characters when it was cast; 0 once downed). */
  shares: Map<UnitId, number>
  /** Per character: min(BaseAttack x ratio, max). */
  loss: Map<UnitId, number>
  count: number
}

/**
 * Devour (local fork 2026-12-14, framework job moc1037-gaps: MoC 1037 Node 2's God-Devourer Offspring, Monster_W5_Eater_00_Ability.json
 * MMonster_W5_Eater_00_Skill02_Ate / _LoseAttack / _BlackBlood / _Eater, Skill03_Phase02 / Phase03; decode-n2-other.md section 3,
 * decode-n3.md section 3). Engine, in expected value over who is devoured:
 * - `skill` (while not devouring) devours one character: its aggro share among the characters standing (no memosprite: EnemySelect
 *   AllowEnemyServant Forbidden; the AI's selector has no sort) is the chance it is the one. That character: ATK -L, L = min(BaseAttack
 *   x `atkLoss.ratio`, `atkLoss.max`) (the game's AttackAddedRatio -L / BaseAttack: flat -L on the ATK total; a member without a known
 *   base ATK counts as `atkLoss.max`), Max HP x `unrestorable` unrestorable (Party.setUnrestorable), each times its chance; the devourer's
 *   ATK +`selfAtk` (its attacks' ATK multiples). While it devours, its `skill` steps are `instead` (its AI: Skill04 while holding Eater).
 * - each ally attack on the devourer (once per action per attacker; DoT and Break DMG are not attacks): count -1, then the devoured
 *   character is healed Max HP x `unrestorable` / `count` (under the lowered cap), and both effects scale by count / `count`.
 * - the end: count 0 (the 6th attacker), the devourer's Weakness Break (the breaker) or its defeat (the killer, when an ally): that unit
 *   gains flat ATK `reward.ratio` x the stolen ATK (Σ chance x L over the characters still standing) for `reward.turns` of its turns
 *   (Stacking Multiple); the character is healed the share left and its effects end. A devoured character downed: its chance leaves.
 * Not run: under Taunt the pool is the taunting characters (no taunt in our kits on this stage); the Monte Carlo does not draw who is
 * devoured. IN-GAME CHECK D37-1 (current HP above the cap is kept), D37-2 (one count per attack, memosprites included).
 */
export class DevourRules {
  private readonly runs = new Map<UnitId, DevourRun>()
  /** Rewards standing: modifier id -> the unit and its flat ATK. */
  private readonly rewards = new Map<string, { unit: UnitId, atk: number }>()
  /** Attackers that hit a devourer in the current action (counted once each). */
  private readonly hitNow = new Map<UnitId, Set<UnitId>>()
  private serial = 0
  /** Every Devour start, count step and end (for reports and tests). */
  readonly log: { enemy: UnitId, at: number, event: 'devoured' | 'count' | 'ended', unit?: UnitId, count?: number }[] = []

  constructor(
    private readonly battle: Battle,
    private readonly defsOf: (enemy: UnitId) => readonly EnemyInteraction[],
  ) {
    const { timeline, party, enemies } = battle
    const bus = timeline.bus
    enemies.addAttackSwap((enemy, attack) => {
      const run = this.runs.get(enemy)
      return run !== undefined && attack === run.def.skill ? run.def.instead : undefined
    })
    enemies.addAttackScaler((enemy, attack) => this.scaled(enemy, attack))
    bus.on('enemyAction', ({ enemy, attack }) => {
      const def = this.defOf(enemy)
      if (def === undefined || attack !== def.skill || this.runs.has(enemy)) return
      const characters = party.standing().filter((u) => party.get(u).kind === 'character')
      if (characters.length === 0) return
      const aggro = enemies.targetSharesOf(enemy)
      const total = characters.reduce((t, u) => t + (aggro.get(u) ?? 0), 0)
      const shares = new Map(characters.map((u) => [u, total > 0 ? (aggro.get(u) ?? 0) / total : 1 / characters.length]))
      const loss = new Map(characters.map((u) => {
        const base = this.battle.members.some((m) => m.key === u) ? this.battle.member(u).stats.baseAtk : undefined
        return [u, Math.min(base === undefined ? Number.POSITIVE_INFINITY : base * def.atkLoss.ratio, def.atkLoss.max)]
      }))
      const run: DevourRun = { def, shares, loss, count: def.count }
      this.runs.set(enemy, run)
      this.applyCap(enemy, run)
      this.log.push({ enemy, at: timeline.now, event: 'devoured' })
    })
    bus.on('actionStarted', () => this.hitNow.clear())
    bus.on('damageDealt', ({ attacker, enemy, ability, chance }) => {
      if (!this.runs.has(enemy) || NOT_ATTACKS.has(ability) || !(chance > 0) || !party.has(attacker)) return
      const set = this.hitNow.get(enemy) ?? new Set<UnitId>()
      this.hitNow.set(enemy, set)
      set.add(attacker)
    })
    bus.on('actionUsed', () => {
      for (const [enemy, set] of [...this.hitNow]) {
        for (const attacker of set) {
          const run = this.runs.get(enemy)
          if (run === undefined || !enemies.has(enemy)) break
          this.counted(enemy, run, attacker)
        }
      }
      this.hitNow.clear()
    })
    bus.on('weaknessBroken', ({ enemy, attacker }) => {
      if (this.runs.has(enemy)) this.end(enemy, party.has(attacker) ? attacker : undefined)
    })
    bus.on('enemyDefeated', ({ enemy, killer, forced }) => {
      // The killer: the attacker of the killing hit (a memosprite's kill: the memosprite, the data's ParamEntity).
      const unit = killer === undefined ? undefined : killer.unit
      if (this.runs.has(enemy)) this.end(enemy, forced !== true && unit !== undefined && party.has(unit) ? unit : undefined)
    })
    bus.on('unitDowned', ({ unit }) => {
      for (const [enemy, run] of this.runs) {
        if (!(run.shares.get(unit)! > 0)) continue
        run.shares.set(unit, 0)
        party.setUnrestorable(unit, KEY + enemy, undefined)
        if ([...run.shares.values()].every((p) => !(p > 0))) this.end(enemy, undefined)
      }
    })
  }

  /** Whether `enemy` is devouring, and its count left (for reports and tests). */
  countOf(enemy: UnitId): number | undefined {
    return this.runs.get(enemy)?.count
  }

  /** Kernel buffs for `attacker`'s hits: its expected ATK loss while devoured, its rewards standing. */
  attackerBuffs(attacker: UnitId): InjectedBuff[] {
    const out: InjectedBuff[] = []
    let loss = 0
    for (const run of this.runs.values()) loss += (run.shares.get(attacker) ?? 0) * (run.loss.get(attacker) ?? 0) * run.count / run.def.count
    if (loss > 0) out.push({ stat: 'ATK', value: -loss, target: 'self', label: 'Devoured (ATK down, expected over who is devoured)' })
    const { modifiers } = this.battle.timeline
    let gain = 0
    for (const [id, r] of this.rewards) if (r.unit === attacker && modifiers.has(attacker, id)) gain += r.atk
    if (gain > 0) out.push({ stat: 'ATK', value: gain, target: 'self', label: 'Rite of Expiation (flat ATK from Devour)' })
    return out
  }

  private counted(enemy: UnitId, run: DevourRun, attacker: UnitId): void {
    const { party } = this.battle
    run.count = Math.max(0, run.count - 1)
    this.log.push({ enemy, at: this.battle.timeline.now, event: 'count', unit: attacker, count: run.count })
    this.applyCap(enemy, run)
    // Then the heal (HealByTargetMaxHP Skill02[0] / Skill02[3]) under the cap just lowered.
    for (const [ally, p] of run.shares) {
      if (p > 0 && party.has(ally) && !party.get(ally).downed) party.heal(ally, p * party.get(ally).maxHp * run.def.unrestorable / run.def.count, enemy)
    }
    if (run.count === 0) this.end(enemy, attacker)
  }

  /** The end: the reward to `closer` (an ally), the heal of the share left, the effects gone. */
  private end(enemy: UnitId, closer: UnitId | undefined): void {
    const run = this.runs.get(enemy)
    if (run === undefined) return
    this.runs.delete(enemy)
    const { party, timeline } = this.battle
    for (const [ally, p] of run.shares) {
      if (!party.has(ally)) continue
      party.setUnrestorable(ally, KEY + enemy, undefined)
      if (p > 0 && run.count > 0 && !party.get(ally).downed) party.heal(ally, p * party.get(ally).maxHp * run.def.unrestorable * run.count / run.def.count, enemy)
    }
    const stolen = [...run.shares].reduce((t, [ally, p]) => t + p * (run.loss.get(ally) ?? 0), 0)
    const atk = run.def.reward.ratio * stolen
    if (closer !== undefined && atk > 0 && run.def.reward.turns > 0 && party.has(closer) && !party.get(closer).downed) {
      const id = `devour.reward:${enemy}:${++this.serial}`
      this.rewards.set(id, { unit: closer, atk })
      timeline.modifiers.apply({ id, target: closer, source: enemy, duration: { turns: run.def.reward.turns, tick: 'turnEnd' } })
    }
    this.log.push({ enemy, at: timeline.now, event: 'ended', ...(closer !== undefined && { unit: closer }) })
  }

  /** Each character's unrestorable share: chance x `unrestorable` x count / `count`. */
  private applyCap(enemy: UnitId, run: DevourRun): void {
    const { party } = this.battle
    for (const [ally, p] of run.shares) {
      if (party.has(ally)) party.setUnrestorable(ally, KEY + enemy, p * run.def.unrestorable * run.count / run.def.count)
    }
  }

  /** The devourer's ATK +`selfAtk` x count / `count` while it devours: its attacks' ATK multiples. */
  private scaled(enemy: UnitId, attack: EnemyAttack): EnemyAttack {
    const run = this.runs.get(enemy)
    if (run === undefined || !(run.def.selfAtk > 0)) return attack
    const f = 1 + run.def.selfAtk * run.count / run.def.count
    return {
      ...attack, multiplier: attack.multiplier * f, adjacentMultiplier: attack.adjacentMultiplier * f,
      ...(attack.mainMultiplier !== undefined && { mainMultiplier: attack.mainMultiplier * f }),
    }
  }

  private defOf(enemy: UnitId): Devour | undefined {
    return this.defsOf(enemy).find((x): x is Devour => x.kind === 'devour')
  }
}
