import type { UnitId } from '../engine/events'
import type { AllyMark, EnemyInteraction } from '../stage/interactions'
import type { Battle } from './battle'

/**
 * Marks enemies put on allies that a later attack of theirs consumes (local fork, 2026-12-14; MoC 1037 Node 3: Joy Ascendant's
 * "Paramount Bliss", Modifier_Monster_XP_Elite02_03_ElationControl; src/stage/interactions.ts `ally-mark`).
 *
 * Expected value: each ally carries the chance it holds the mark, 1 - (1 - before) x (1 - chance)^hits x (1 - chance x ratio)^(hits x
 * minis) over the hits it takes (its share of the attack's hits, and the attack's `family-assist` mini hits on it); an ally holds it, for
 * what it does (Skill Points, delay), when that chance is 1/2 or more (the engine's "it was hit" cut); the Skill Points on the holder's
 * Basic ATK at a chance of 1/2 or more count in full. IN-GAME CHECK J37-6 / J37-7, docs/in-game-checks.md "MoC 1037".
 */
export class AllyMarkRules {
  /** Per mark and ally: the chance it holds it. */
  private readonly held = new Map<string, number>()
  /** Every consumed mark: who, by which enemy, when (for reports and tests). */
  readonly consumed: { ally: UnitId, enemy: UnitId, mark: string, at: number }[] = []

  constructor(private readonly battle: Battle, private readonly defsOf: (enemy: UnitId) => readonly EnemyInteraction[]) {
    const { timeline, enemies } = battle
    const bus = timeline.bus
    bus.on('allyHit', ({ unit, enemy, attack, hits }) => {
      if (!enemies.known(enemy) || !(hits > 0)) return
      for (const def of this.marks(enemy)) {
        if (attack === def.consume.attack) this.consume(unit, enemy, def)
        if (attack === def.apply.attack) this.apply(unit, enemy, def, hits)
      }
    })
    bus.on('actionUsed', ({ actor, kind }) => {
      if (kind !== 'basic') return
      for (const [k, p] of [...this.held]) {
        const [mark, ally] = k.split('|') as [string, string]
        if (ally !== actor) continue
        this.held.delete(k)
        const def = this.defFor(mark)
        if (def !== undefined && p >= 0.5 && def.onBasic.chance >= 0.5 && def.onBasic.sp > 0) battle.gainSkillPoints(def.onBasic.sp, actor)
      }
    })
    bus.on('unitDowned', ({ unit }) => { for (const k of [...this.held.keys()]) if (k.endsWith(`|${unit}`)) this.held.delete(k) })
  }

  /** The chance `ally` holds `mark` (0: none), for reports and tests. */
  chanceOf(mark: string, ally: UnitId): number {
    return this.held.get(`${mark}|${ally}`) ?? 0
  }

  private marks(enemy: UnitId): AllyMark[] {
    return this.defsOf(enemy).filter((x): x is AllyMark => x.kind === 'ally-mark')
  }

  /** The definition of a mark by name (any enemy on the field or that stood: the first one known). */
  private readonly defs = new Map<string, AllyMark>()
  private defFor(mark: string): AllyMark | undefined {
    return this.defs.get(mark)
  }

  private apply(ally: UnitId, enemy: UnitId, def: AllyMark, hits: number): void {
    this.defs.set(def.mark, def)
    const { enemies } = this.battle
    const attack = enemies.profileOf(enemy).attacks.find((a) => a.id === def.apply.attack)
    const assist = attack === undefined ? { count: 0, energyRatio: 0 } : enemies.assistsFor(enemy, attack)
    const c = Math.min(1, def.apply.chance)
    const miss = (1 - c) ** hits * (1 - c * assist.energyRatio) ** (hits * assist.count)
    const k = `${def.mark}|${ally}`
    this.held.set(k, 1 - (1 - (this.held.get(k) ?? 0)) * miss)
  }

  private consume(ally: UnitId, enemy: UnitId, def: AllyMark): void {
    const k = `${def.mark}|${ally}`
    const p = this.held.get(k) ?? 0
    this.held.delete(k)
    if (p < 0.5) return
    const { battle } = this
    if (def.consume.spLoss > 0) battle.removeSkillPoints(def.consume.spLoss, enemy)
    if (def.consume.delay > 0 && battle.timeline.has(ally) && battle.party.has(ally) && !battle.party.get(ally).downed) battle.timeline.delay(ally, def.consume.delay)
    this.consumed.push({ ally, enemy, mark: def.mark, at: battle.timeline.now })
  }
}
