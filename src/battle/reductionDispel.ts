import type { UnitId } from '../engine/events'
import type { DmgTakenReduction } from '../stage/interactions'
import type { Battle } from './battle'

/** "It was hit" for an expected-value engine: the chance that at least one Elation DMG hit landed in the action is one half or more. */
export const DISPEL_HIT_CHANCE = 0.5

/**
 * Dispellable DMG-taken reductions (`DmgTakenReduction.dispel`; local fork 2026-12-13, the Aggressive Reading Material's "Book-Smart",
 * Monster_W5_JK_00_Ability.json). The game's mechanism:
 * - its passive (SkillP01) adds `MMonster_W5_JK_00_Power` to itself at its appearance (StackProperty AllDamageTypeAddedRatio = SkillP01[0],
 *   AllDamageReduce = SkillP01[1]), and an ElationPoint listener on the level entity (threshold SkillP01[2]);
 * - Power's own `_ElationPointListener_02` OnAfterBeingHitAll, ByAttackType ElationDamage: PowerOutReady on that holder and, unless one
 *   is already queued (InsertFlag), TurnInsertAbility `Monster_W5_JK_00_PowerOut` (priority MonsterBuffSelf);
 * - the level listener OnElationPointChange: the team's Punchline leaving [0, threshold] upwards, or rising while at or above it, gives
 *   PowerOutReady to EVERY Power holder and queues the same insert;
 * - the insert removes Power from every holder with PowerOutReady.
 * Engine: an Elation DMG hit (an ally's kernel-priced hit with `elation`, or a mode's `stageElationHit`) marks its holder when the chance
 * that one landed in the action reaches `DISPEL_HIT_CHANCE` (the chances of the action's hits on it combined as 1 - prod(1 - c)); a
 * Punchline gain that leaves the pool at the threshold or more marks every holder on the field. The insert comes after the action: the
 * marks are applied at the next settle or the next action / turn start, whichever comes first. A holder that appears later keeps its
 * state until a new mark. Not modelled: Sparxie's branch (in her turn, with her Skill02 taunt, the Punchline path removes it at once,
 * without the insert): only the rest of that action's hits differ.
 */
export class ReductionDispels {
  /** Holders whose reduction is gone (unit ids are per appearance). */
  private readonly gone = new Set<UnitId>()
  /** Holders marked (PowerOutReady): dispelled at the insert. */
  private readonly ready = new Set<UnitId>()
  /** Per holder: the chance no Elation DMG hit landed on it in the action in progress. */
  private notHit = new Map<UnitId, number>()
  /** Every dispel: which enemy and when (for reports and tests). */
  readonly dispelled: { enemy: UnitId, at: number }[] = []

  constructor(
    private readonly battle: Battle,
    private readonly defsOf: (enemy: UnitId) => readonly DmgTakenReduction[],
  ) {
    const { timeline, enemies } = battle
    const bus = timeline.bus
    const elationHit = (enemy: UnitId, chance: number): void => {
      if (!(chance > 0) || !enemies.known(enemy) || this.gone.has(enemy)) return
      if (!this.defsOf(enemy).some((d) => d.dispel?.elationDmg === true)) return
      const before = this.notHit.get(enemy) ?? 1
      const after = before * (1 - Math.min(1, chance))
      this.notHit.set(enemy, after)
      if (1 - after >= DISPEL_HIT_CHANCE - 1e-12) this.ready.add(enemy)
    }
    bus.on('damageDealt', ({ enemy, chance, elation, kind }) => {
      if (elation === true && kind === undefined) elationHit(enemy, chance)
    })
    bus.on('stageElationHit', ({ enemy, chance }) => elationHit(enemy, chance))
    // A gain that happens only by chance (`chance` below the cut, e.g. a chance-weighted share) is not one in expected value.
    bus.on('punchlineChanged', ({ reason, delta, after, chance }) => {
      if (reason !== 'gain' || !(delta > 0) || chance < DISPEL_HIT_CHANCE - 1e-12) return
      for (const id of enemies.ids) {
        if (this.gone.has(id)) continue
        if (this.defsOf(id).some((d) => d.dispel?.punchline !== undefined && after >= d.dispel.punchline - 1e-9)) this.ready.add(id)
      }
    })
    const flush = (): void => this.flush()
    enemies.onSettle(flush)
    bus.on('actionStarted', flush)
    bus.on('elationSkillStarted', flush)
    bus.on('turnStart', flush)
  }

  /** The insert runs: every marked holder still standing loses the state; the action's hit chances start over. */
  private flush(): void {
    this.notHit = new Map()
    if (this.ready.size === 0) return
    const at = this.battle.timeline.now
    for (const id of this.ready) {
      if (this.gone.has(id)) continue
      this.gone.add(id)
      this.dispelled.push({ enemy: id, at })
    }
    this.ready.clear()
  }

  /** Whether `def` holds on `enemy` now (a reduction without `dispel` always does). */
  holds(enemy: UnitId, def: DmgTakenReduction): boolean {
    return def.dispel === undefined || !this.gone.has(enemy)
  }

  /** Its DMG dealt boost now from the reductions it still holds (`DmgTakenReduction.dmgDealt`). */
  dmgDealt(enemy: UnitId): number {
    let up = 0
    for (const def of this.defsOf(enemy)) if ((def.dmgDealt ?? 0) > 0 && this.holds(enemy, def)) up += def.dmgDealt!
    return up
  }
}
