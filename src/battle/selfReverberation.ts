import type { UnitId } from '../engine/events'
import type { EnemyInteraction, SelfReverberation } from '../stage/interactions'
import type { Battle } from './battle'

/** Ability names of damage that is not an attack. */
const NOT_ATTACKS = new Set(['DOT', 'BREAK', 'SUPER_BREAK'])

/**
 * An enemy's Reverberation on itself (local fork 2026-12-14, framework job moc1037-gaps: MoC 1037 Node 2's Furiae Warrior,
 * Monster_W4_Strongman_00_Ability.json Skill01_Phase02: with no War Armor layer, AddModifier MCommon_Unstable_Monster on the Caster,
 * no Chance, LifeTime Skill01[2], MDF_Shake_ActionDelayRatio Skill01[3]; decode-n2-other.md section 4). Engine: its `attack` with
 * no War Armor layer left (and not already Reverberated) marks it until the end of its next turn; the next ally attack on it (not DoT
 * or Break DMG) ends the mark: its next turn passes without an action (`Enemies.skipNextTurn`, 'shake') and it is delayed by `delay`.
 * Readings (IN-GAME CHECK S37-1): the LifeTime counts from its next turn; its Control RES does not stop its own Shake.
 */
export class SelfReverberationRules {
  /** Marked enemies: whether the turn it was marked in has ended. */
  private readonly marked = new Map<UnitId, { turnEnded: boolean, def: SelfReverberation }>()
  /** Every mark and Shake (for reports and tests). */
  readonly log: { enemy: UnitId, at: number, event: 'reverberated' | 'shaken' }[] = []

  constructor(
    private readonly battle: Battle,
    private readonly defsOf: (enemy: UnitId) => readonly EnemyInteraction[],
    /** War Armor layers left on `enemy` (undefined: it has none). */
    private readonly layersOf: (enemy: UnitId) => number | undefined,
  ) {
    const { timeline, enemies, party } = battle
    const bus = timeline.bus
    bus.on('enemyAttackDone', ({ enemy, attack }) => {
      const def = this.defOf(enemy)
      if (def === undefined || attack !== def.attack || this.marked.has(enemy) || this.layersOf(enemy) !== 0) return
      this.marked.set(enemy, { turnEnded: false, def })
      this.log.push({ enemy, at: timeline.now, event: 'reverberated' })
    })
    bus.on('turnEnd', ({ unit }) => {
      const m = this.marked.get(unit)
      if (m === undefined) return
      // LifeTime 1: through the end of its next turn.
      if (!m.turnEnded) m.turnEnded = true
      else if (m.def.turns <= 1) this.marked.delete(unit)
    })
    bus.on('damageDealt', ({ attacker, enemy, ability, chance }) => {
      const m = this.marked.get(enemy)
      if (m === undefined || NOT_ATTACKS.has(ability) || !(chance > 0) || !party.has(attacker) || !enemies.has(enemy)) return
      this.marked.delete(enemy)
      enemies.skipNextTurn(enemy, 'shake')
      if (m.def.delay > 0 && timeline.has(enemy)) timeline.delay(enemy, m.def.delay)
      this.log.push({ enemy, at: timeline.now, event: 'shaken' })
    })
    bus.on('enemyDefeated', ({ enemy }) => { this.marked.delete(enemy) })
  }

  /** Whether `enemy` holds its own Reverberation now (for reports and tests). */
  isReverberated(enemy: UnitId): boolean {
    return this.marked.has(enemy)
  }

  private defOf(enemy: UnitId): SelfReverberation | undefined {
    return this.defsOf(enemy).find((x): x is SelfReverberation => x.kind === 'self-reverberation')
  }
}
