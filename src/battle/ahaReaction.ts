import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import type { Element } from '../scenario/types'
import type { AhaReaction, EnemyInteraction } from '../stage/interactions'
import type { Battle } from './battle'

const TAKEN = 'aha-reaction.dmg-taken:'
const SPD = 'aha-reaction.spd:'

/**
 * Enemy reactions to an Aha Instant (local fork 2026-12-14, framework job moc1037-gaps: MoC 1037 Node 1's Rocking Rebel,
 * Monster_W4_Claymore_02_Ability.json Skill03_Aim / Skill042 / Skill05 / Skill052, MModifier_Monster_W4_Claymore_02_Status; decode-n1.md
 * section 3). Engine:
 * - `charge`: from its `attack` until its `release` it charges. An Aha Instant's start (`ahaInstantStarted`, any Aha Instant: the
 *   game's OnListenElationTimeStart) while it charges and is not Weakness Broken: the charge ends (its insert costs it no turn), the
 *   player team gains `punchline` Punchline, it takes +`dmgTaken` DMG for `turns` of its turns (Stacking Replace), and its turns go
 *   on with `then`, then its pattern from step `resumeAt` (the Aim's OnDestroy: AIFlag 2, OneMorePerTurn back). A Weakness Break
 *   during the charge ends it the same way without the bonus (the insert is immediate here, so no Instant is pending at a break).
 * - `hype`: Frenzied Rendition is set at any Aha Instant's start and lasts until its next `attack`. That `attack` without it: SPD
 *   +`spdPct` for `spdTurns` turns on each other enemy standing; with it: each other enemy takes `frenzied.hpRatio` x its Max HP as
 *   `frenzied.element` DMG (its DMG reductions apply; `frenzied.toughness` Toughness through a Weakness to that Type), the player team
 *   gains `frenzied.punchline` Punchline, and the Rendition ends. Its Revelry (a 50% chance crowd control on up to 2 other enemies)
 *   is a note, not run (the stage file says why).
 * Readings (IN-GAME CHECK R37-1 / R37-2, docs/in-game-checks.md "MoC 1037"): any Aha Instant (also a fixed-Punchline one) counts; the
 * cancel costs it no turn; the Frenzied blast takes Toughness only through an Imaginary Weakness.
 */
export class AhaReactionRules {
  private readonly charging = new Set<UnitId>()
  private readonly frenzied = new Set<UnitId>()
  /** Every cancel and Get Hyped (for reports and tests). */
  readonly log: { enemy: UnitId, at: number, event: 'cancelled' | 'broken' | 'hype' | 'frenzied-hype' }[] = []

  constructor(
    private readonly battle: Battle,
    private readonly defsOf: (enemy: UnitId) => readonly EnemyInteraction[],
    /** DMG of `amount` (`element`) and `toughness` through a Weakness to it on `enemy` from an enemy effect (EnemyMechanics). */
    private readonly blast: (enemy: UnitId, element: Element, amount: number, toughness: number) => void,
  ) {
    const { timeline, enemies } = battle
    const bus = timeline.bus
    bus.on('enemyAction', ({ enemy, attack }) => {
      const def = this.defOf(enemy)
      if (def === undefined) return
      if (def.charge !== undefined) {
        if (attack === def.charge.attack) this.charging.add(enemy)
        if (attack === def.charge.release) this.charging.delete(enemy)
      }
      if (def.hype !== undefined && attack === def.hype.attack) this.hype(enemy, def.hype)
    })
    bus.on('ahaInstantStarted', () => {
      for (const enemy of [...enemies.ids, ...enemies.offLineStanding()]) {
        const def = this.defOf(enemy)
        if (def === undefined || !enemies.has(enemy)) continue
        if (def.hype !== undefined) this.frenzied.add(enemy)
        const c = def.charge
        if (c === undefined || !this.charging.has(enemy) || enemies.isBroken(enemy)) continue
        this.endCharge(enemy, c)
        if (c.punchline > 0) battle.elation.gainPunchline(c.punchline, enemy)
        if (c.dmgTaken > 0 && c.turns > 0) timeline.modifiers.apply({ id: TAKEN + enemy, target: enemy, source: enemy, debuff: true, duration: { turns: c.turns, tick: 'turnEnd' } })
        this.log.push({ enemy, at: timeline.now, event: 'cancelled' })
      }
    })
    bus.on('weaknessBroken', ({ enemy }) => {
      const c = this.defOf(enemy)?.charge
      if (c === undefined || !this.charging.has(enemy)) return
      this.endCharge(enemy, c)
      this.log.push({ enemy, at: timeline.now, event: 'broken' })
    })
    bus.on('enemyDefeated', ({ enemy }) => {
      this.charging.delete(enemy)
      this.frenzied.delete(enemy)
    })
  }

  /** Whether `enemy` charges now / is in Frenzied Rendition (for reports and tests). */
  isCharging(enemy: UnitId): boolean {
    return this.charging.has(enemy)
  }

  isFrenzied(enemy: UnitId): boolean {
    return this.frenzied.has(enemy)
  }

  /** Kernel buffs for hits on `enemy`: the cancelled charge's DMG taken. */
  enemyBuffs(enemy: UnitId): InjectedBuff[] {
    const c = this.defOf(enemy)?.charge
    if (c === undefined || !(c.dmgTaken > 0) || !this.battle.timeline.modifiers.has(enemy, TAKEN + enemy)) return []
    return [{ stat: 'VULNERABILITY', value: c.dmgTaken, target: 'team', label: 'Performance Rehearsal cancelled (DMG taken)' }]
  }

  private endCharge(enemy: UnitId, c: NonNullable<AhaReaction['charge']>): void {
    const { enemies } = this.battle
    this.charging.delete(enemy)
    enemies.jumpRotation(enemy, c.then, c.resumeAt)
    if (c.restartOneMore) enemies.restartOneMore(enemy)
  }

  private hype(enemy: UnitId, h: NonNullable<AhaReaction['hype']>): void {
    const { enemies, timeline } = this.battle
    const others = enemies.ids.filter((o) => o !== enemy)
    if (this.frenzied.delete(enemy)) {
      const amount = h.frenzied.hpRatio * enemies.maxHp(enemy)
      for (const o of others) if (enemies.has(o)) this.blast(o, h.frenzied.element, amount, h.frenzied.toughness)
      if (h.frenzied.punchline > 0) this.battle.elation.gainPunchline(h.frenzied.punchline, enemy)
      this.log.push({ enemy, at: timeline.now, event: 'frenzied-hype' })
      return
    }
    if (h.spdPct > 0 && h.spdTurns > 0) {
      for (const o of others) timeline.modifiers.apply({ id: SPD + enemy, target: o, source: enemy, spdPct: h.spdPct, duration: { turns: h.spdTurns, tick: 'turnEnd' } })
    }
    this.log.push({ enemy, at: timeline.now, event: 'hype' })
  }

  private defOf(enemy: UnitId): AhaReaction | undefined {
    return this.defsOf(enemy).find((x): x is AhaReaction => x.kind === 'aha-reaction')
  }
}
