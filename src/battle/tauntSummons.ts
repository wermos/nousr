import type { UnitId } from '../engine/events'
import type { Element } from '../scenario/types'
import type { EnemyInteraction, TauntSummons } from '../stage/interactions'
import type { Battle } from './battle'

/**
 * Summons that taunt one character each (local fork 2026-12-18, framework job as-n3-calib: the Silver Knight's Shield's Retribution;
 * Monster_W2_Argenti_00_Ability_IF.json Skill15_IF_Phase02 marks the character at TeamLight position k with Taunt0k_MarkModifier and
 * triggers every Shield's Monster_W2_ArgentiTotem_02_IF_AssistSkill01_Phase02, which gives the Shield marked Summon0k's character
 * MCommon_CTRL_Taunt_ArgentiTotem_02_IF: TargetSelectRestrict Caster / EnemySelect, RemoveWhenCasterDead / Unstage; its OnStack gives
 * the Shield MMonster_W2_ArgentiTotem_02_IF_WeaknessChange0N for the character's damage type: ClearWeakness all Types, StackWeakness
 * that Type, StackWeakResistance Delta -0.2 on it). Engine (`taunt-summons`):
 * - the summoner's attack `skill`: each standing `summon` with line mark k (`skill-summons` summons' `slot`) taunts the character at
 *   party position k (`Battle.members[k - 1]`, when standing): it is weak only to that character's Type, `resDown` less RES to it;
 * - while that summon stands, the character's own actions aim their primary target (single-target / blast picks) at it; a policy
 *   rule's `enemy_target` cannot pick another (the game's restriction); its memosprite's actions are not taunted (the Taunt is on the
 *   character entity). AoE hits and random bounces are not changed;
 * - the summon's defeat (forced or not) ends the taunt.
 */
export class TauntSummonRules {
  /** Per taunted character: the summon its picks go to. */
  private readonly taunts = new Map<UnitId, UnitId>()
  /** The taunt override set for the action in progress, and the override it replaced (restored at the action's end). */
  private aimed: { enemy: UnitId, before: UnitId | undefined } | undefined
  /** Every taunt that started (for reports and tests). */
  readonly log: { at: number, ally: UnitId, summon: UnitId }[] = []

  constructor(
    private readonly battle: Battle,
    private readonly defsOf: (enemy: UnitId) => readonly EnemyInteraction[],
    private readonly slotOf: (summon: UnitId) => number | undefined,
    private readonly setWeakness: (enemy: UnitId, weaknesses: readonly Element[], resDown: number) => void,
  ) {
    const bus = battle.timeline.bus
    bus.on('enemyAction', ({ enemy, attack }) => {
      for (const def of this.defsOf(enemy)) if (def.kind === 'taunt-summons' && def.skill === attack) this.taunt(enemy, def)
    })
    bus.on('enemyDefeated', ({ enemy }) => {
      for (const [ally, summon] of this.taunts) if (summon === enemy) this.taunts.delete(ally)
    })
    bus.on('actionStarted', ({ actor }) => this.aim(actor))
    bus.on('elationSkillStarted', () => this.unaim())
    bus.on('actionUsed', () => this.unaim())
  }

  /** The summon `ally` is taunted by now, if any. */
  tauntOf(ally: UnitId): UnitId | undefined {
    const summon = this.taunts.get(ally)
    return summon !== undefined && this.battle.enemies.has(summon) ? summon : undefined
  }

  private taunt(owner: UnitId, def: TauntSummons): void {
    const { enemies, party, members, timeline } = this.battle
    for (const summon of enemies.ids) {
      if (!enemies.has(summon) || enemies.summonerOf(summon) !== owner || enemies.specOf(summon).name !== def.summon) continue
      const slot = this.slotOf(summon)
      const member = slot === undefined ? undefined : members[slot - 1]
      if (member === undefined || !party.has(member.key) || party.get(member.key).downed) continue
      this.taunts.set(member.key, summon)
      this.setWeakness(summon, [member.kit.element], def.resDown)
      this.log.push({ at: timeline.now, ally: member.key, summon })
    }
  }

  private aim(actor: UnitId): void {
    this.unaim()
    const summon = this.tauntOf(actor)
    if (summon === undefined) return
    const { enemies } = this.battle
    this.aimed = { enemy: summon, before: enemies.primaryOverride }
    enemies.setPrimaryOverride(summon)
  }

  private unaim(): void {
    if (this.aimed === undefined) return
    const { enemies } = this.battle
    if (enemies.primaryOverride === this.aimed.enemy) enemies.setPrimaryOverride(this.aimed.before)
    this.aimed = undefined
  }
}
