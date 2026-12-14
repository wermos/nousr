import type { UnitId } from '../engine/events'
import type { EnemyInteraction, OwnerAttackInsert } from '../stage/interactions'
import type { Battle } from './battle'

/**
 * Summons that attack only after their summoner's attacks (local fork 2026-12-14, framework job moc1037-gaps: the Dark Sun Gryphon's
 * Archers of the Dark Sun, Monster_W4_Griffin_01_Ability.json MMonster_W4_Griffin_01_Skill02_ShadowControl; decode-n1.md section 1a).
 * The summon never takes a turn of its own (`acts: false`, its gauge locked); after each of the summoner's `after` attacks, each of
 * its `summon` summons standing, in field order, inserts its `attack` (TurnInsertAbility at MonsterInsertAttackOthers, aborted by
 * Break / crowd control / a disabled action); one that cannot act instead has its crowd control dispelled and its Weakness Break ended
 * (Skill01_Abort: DispelStatus STAT_CTRL, ExitBreakState), with no attack. IN-GAME CHECK A37-1 (the order of the two Archers; which
 * Gryphon attacks set them off: read as the ones with damage, Skill01 / Skill04).
 */
export class OwnerInsertRules {
  /** Every insert: which summon, after whose attack, whether it attacked or recovered (for reports and tests). */
  readonly log: { summon: UnitId, owner: UnitId, at: number, event: 'attacked' | 'recovered' }[] = []

  constructor(
    private readonly battle: Battle,
    private readonly defsOf: (enemy: UnitId) => readonly EnemyInteraction[],
  ) {
    battle.timeline.bus.on('enemyAttackDone', ({ enemy, attack }) => this.ownerAttacked(enemy, attack))
  }

  private ownerAttacked(owner: UnitId, attack: string): void {
    const { enemies, timeline } = this.battle
    if (!enemies.known(owner)) return
    for (const def of this.defsOf(owner)) {
      if (def.kind !== 'owner-attack-insert' || !(def as OwnerAttackInsert).after.includes(attack)) continue
      const d = def as OwnerAttackInsert
      const summons = enemies.ids.filter((id) => enemies.summonerOf(id) === owner && enemies.specOf(id).name === d.summon)
      for (const id of summons) {
        if (!enemies.has(id)) continue
        if (enemies.isBroken(id) || enemies.isFrozen(id) || !enemies.canActOutOfTurn(id)) {
          if (!d.recover) continue
          enemies.dispelControl(id)
          if (enemies.isBroken(id)) enemies.resetToughness(id)
          this.log.push({ summon: id, owner, at: timeline.now, event: 'recovered' })
          continue
        }
        if (enemies.useAttack(id, d.attack)) this.log.push({ summon: id, owner, at: timeline.now, event: 'attacked' })
      }
    }
  }
}
