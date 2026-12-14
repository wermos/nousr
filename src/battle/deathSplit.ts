import type { UnitId } from '../engine/events'
import type { DeathSplit, EnemyInteraction } from '../stage/interactions'
import type { Battle } from './battle'

/**
 * Splitting on death (local fork, 2026-12-14; MoC 1037 Node 3: Joy Ascendant's "Illwish Fission", Monster_XP_Elite02_03_Ability.json
 * Modifier_Monster_XP_Elite02_03_Deathrattle OnDeathrattle -> Deathrattle_LV1 / LV2; src/stage/interactions.ts `death-split`).
 *
 * Readings (IN-GAME CHECK J37-1..J37-4, docs/in-game-checks.md "MoC 1037"):
 * - The split is a real defeat (the game's SetDieImmediately; the children are new SummonMonster entities): the dying unit's kill credit,
 *   kill Energy and on-kill effects happen as for any defeat, and nothing on it carries over to the children.
 * - The children come at once, in the same settle as the defeat (the game's TurnInsertAbility at MonsterDeathRattle priority resolves
 *   before the next action), so the wave is never cleared in between.
 * - "Left" (ByIsTeamLocationIndexType Left) is read as: no enemy standing left of it.
 */
export class DeathSplitRules {
  /** Every split: which enemy, when, the children (for reports and tests). */
  readonly splits: { enemy: UnitId, at: number, children: UnitId[] }[] = []

  constructor(
    private readonly battle: Battle,
    private readonly defsOf: (enemy: UnitId) => readonly EnemyInteraction[],
    private readonly appeared: (enemy: UnitId) => void,
  ) {
    battle.timeline.bus.on('enemyDefeated', ({ enemy, forced }) => {
      if (forced === true) return
      for (const def of this.defsOf(enemy)) if (def.kind === 'death-split') this.split(enemy, def)
    })
  }

  private split(dead: UnitId, def: DeathSplit): void {
    if (def.children.length === 0) return
    const { enemies, timeline, elation } = this.battle
    const own = enemies.specOf(dead)
    const swap = def.swapUnlessLeft && def.children.length === 2 && !enemies.stoodLeftmost(dead)
    const out: UnitId[] = []
    def.children.forEach((c, i) => {
      const spec = own.summons?.find((s) => s.spec.name === c.key)?.spec
      if (spec === undefined) throw new Error(`${own.name}: split child "${c.key}" is not one of its summons`)
      const delay = swap ? def.children[1 - i]!.delay : c.delay
      const id = enemies.splitChild(dead, spec, c.place, delay, def.hpRatio, def.toughnessRatio)
      if (id !== undefined) out.push(id)
    })
    this.splits.push({ enemy: dead, at: timeline.now, children: out })
    if (def.punchline > 0) elation.gainPunchline(def.punchline, dead)
    for (const id of out) this.appeared(id)
  }
}
