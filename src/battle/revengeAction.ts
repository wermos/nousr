import type { UnitId } from '../engine/events'
import { ACTION_GAUGE } from '../engine/timeline'
import type { RevengeAction } from '../stage/interactions'
import type { Battle } from './battle'

/**
 * Revenge actions (`RevengeAction`; local fork 2026-12-13, framework job pf-dmg: Black Tide's Corroded Axe's "Bitter Fracture",
 * Monster_W2_Valkyrie01_02_Ability.json, decoded by tools/gamedata/stages/revenge-action.mjs). The game's mechanism:
 * - another enemy (not a battle event) is defeated while no holder is set off: one random holder that is free (not Weakness Broken,
 *   controlled or disabled) is chosen (Flag_RevengeTrigger 1, AIFlag 2: its next action is the skill), `SetActionDelay 0` (it acts
 *   at once); every other holder is blocked (2), holders that appear meanwhile too;
 * - the skill's ability sets every holder back to 0;
 * - a Weakness Break or control on the chosen one calls it off (all 0, AIFlag 1: its next action is its own again; the gauge stays);
 * - the chosen one defeated: the others are free again, and that same defeat may set one of them off.
 * Engine: at a defeat that is not forced (`enemyDefeated.forced`: a summon that leaves with its summoner, a mode's sweep), the holder
 * chosen is the first free one in field order (expected value; the Monte Carlo option draws it evenly), `Enemies.setNextAttack`, its
 * gauge to 0. Called off at its Weakness Break, or at its turn start if it is Frozen or cannot act. IN-GAME CHECKs BF1-BF3.
 */
export class RevengeActions {
  /** The holder set off, waiting for its turn (at most one). */
  private chosen: UnitId | undefined
  /** Every revenge action set off or called off (for reports and tests). */
  readonly log: { enemy: UnitId, at: number, event: 'set-off' | 'called-off' | 'acted' }[] = []

  constructor(
    private readonly battle: Battle,
    private readonly defsOf: (enemy: UnitId) => readonly RevengeAction[],
  ) {
    const { timeline, enemies } = battle
    const bus = timeline.bus
    bus.on('enemyDefeated', ({ enemy, forced }) => {
      if (this.chosen === enemy) this.chosen = undefined
      if (forced === true || this.chosen !== undefined) return
      this.setOff(enemy)
    })
    bus.on('weaknessBroken', ({ enemy }) => { if (this.chosen === enemy) this.callOff() })
    bus.on('turnStart', ({ unit }) => {
      if (this.chosen === unit && (enemies.isFrozen(unit) || !enemies.canActOutOfTurn(unit))) this.callOff()
    })
    bus.on('enemyAction', ({ enemy, attack }) => {
      const def = this.defsOf(enemy)[0]
      if (def !== undefined && attack === def.attack) {
        if (this.chosen === enemy) this.log.push({ enemy, at: timeline.now, event: 'acted' })
        this.chosen = undefined
      }
    })
  }

  /** The holder set off now, if any. */
  get pending(): UnitId | undefined {
    return this.chosen
  }

  private free(id: UnitId, defeated: UnitId): boolean {
    const { enemies } = this.battle
    return id !== defeated && enemies.has(id) && enemies.hp(id) > 0 && !enemies.isBroken(id) && !enemies.isFrozen(id) && enemies.canActOutOfTurn(id)
  }

  private setOff(defeated: UnitId): void {
    const { enemies, timeline } = this.battle
    const free = enemies.ids.filter((id) => this.defsOf(id).length > 0 && this.free(id, defeated))
    if (free.length === 0) return
    const draws = this.battle.random
    const pick = draws === undefined ? free[0]! : free[draws.choose(free.map(() => 1 / free.length))] ?? free[0]!
    const def = this.defsOf(pick)[0]!
    if (!enemies.setNextAttack(pick, def.attack)) return
    this.chosen = pick
    this.log.push({ enemy: pick, at: timeline.now, event: 'set-off' })
    const gauge = timeline.gauge(pick)
    if (gauge > 0 && !timeline.isSuspended(pick)) timeline.advance(pick, gauge / ACTION_GAUGE)
  }

  private callOff(): void {
    const id = this.chosen
    if (id === undefined) return
    this.chosen = undefined
    this.battle.enemies.setNextAttack(id, undefined)
    this.log.push({ enemy: id, at: this.battle.timeline.now, event: 'called-off' })
  }
}
