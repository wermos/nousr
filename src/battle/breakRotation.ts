import type { UnitId } from '../engine/events'
import type { BreakRotation, EnemyInteraction } from '../stage/interactions'
import type { Battle } from './battle'

/**
 * A Weakness Break that moves an enemy's turns (local fork, 2026-12-14; the game's OnBeingBreak setting AIFlag: MoC 1037's Dark Sun
 * Gryphon (any break: AIFlag 1), Furiae Praetor (a break while charging: AIFlag 1, OneMorePerTurn back), Joy Ascendant (a break while
 * Budding: AIFlag 7); src/stage/interactions.ts `break-rotation`). The charge is tracked by the attacks themselves: charging from its
 * `charge` attack until its `release` attack. IN-GAME CHECK B37-1 (docs/in-game-checks.md "MoC 1037").
 */
export class BreakRotationRules {
  /** Enemies charging now (after a `charge`, before its `release`). */
  private readonly charging = new Set<UnitId>()
  /** Every jump: who, when (for reports and tests). */
  readonly jumps: { enemy: UnitId, at: number }[] = []

  constructor(private readonly battle: Battle, private readonly defsOf: (enemy: UnitId) => readonly EnemyInteraction[]) {
    const { timeline, enemies } = battle
    const bus = timeline.bus
    bus.on('enemyAction', ({ enemy, attack }) => {
      for (const def of this.of(enemy)) {
        if (def.when !== 'charging') continue
        if (attack === def.charge) this.charging.add(enemy)
        if (attack === def.release) this.charging.delete(enemy)
      }
    })
    bus.on('weaknessBroken', ({ enemy }) => {
      if (!enemies.known(enemy) || !enemies.has(enemy)) return
      for (const def of this.of(enemy)) {
        if (def.when === 'charging' && !this.charging.has(enemy)) continue
        this.charging.delete(enemy)
        enemies.jumpRotation(enemy, def.then, def.resumeAt)
        if (def.restartOneMore) enemies.restartOneMore(enemy)
        this.jumps.push({ enemy, at: timeline.now })
      }
    })
    bus.on('enemyDefeated', ({ enemy }) => { this.charging.delete(enemy) })
  }

  /** Whether `enemy` is charging (for reports and tests). */
  isCharging(enemy: UnitId): boolean {
    return this.charging.has(enemy)
  }

  private of(enemy: UnitId): BreakRotation[] {
    return this.defsOf(enemy).filter((x): x is BreakRotation => x.kind === 'break-rotation')
  }
}
