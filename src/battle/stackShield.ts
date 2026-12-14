import type { UnitId } from '../engine/events'
import type { EnemyAttack } from '../enemy/profile'
import type { InjectedBuff } from '../kernel/types'
import type { Element } from '../scenario/types'
import type { EnemyInteraction, StackShield } from '../stage/interactions'
import type { Battle } from './battle'

/** A `StackShield` holder's run. */
interface ShieldRun {
  def: StackShield
  /** Layers left while it stands. */
  layers: number
  standing: boolean
  /** Its charge (DMG dealt up, the charged attack's Imprisonment) holds. */
  charged: boolean
}

/** What the shield needs from the War Armor it suspends (src/battle/enemyMechanics.ts). */
export interface ArmorControl {
  /** 'off': no layers while the shield stands; 'empty': back at 0 layers (destroyed state); 'full': back at full layers. */
  set: (enemy: UnitId, state: 'off' | 'empty' | 'full') => void
}

/**
 * Stack shields with a team buff and a charge (local fork, 2026-12-14; MoC 1037 Node 2: the Savage God's Calamity Eternal, Titanic Corpus
 * (Monster_W4_Nikadory_00_EnhanceShield), Glory (Monster_W4_Nikadory_00_Brave) and Charge (Monster_W4_Nikadory_00_Charge);
 * src/stage/interactions.ts `stack-shield`).
 *
 * Readings (IN-GAME CHECK G37-10..G37-14, docs/in-game-checks.md "MoC 1037"):
 * - An attack "hit" it as for War Armor (the same calls, at least one half chance, once per game attack, the first attacker credited);
 *   the layers it removes are the credited attacker's stacks (a memosprite's attack: its owner's).
 * - Glory's +1 comes before the holder's Skill / Ultimate (OnBeforeSkillUse / OnUltraSkillPrepare), so that attack already counts the
 *   new stack; a memosprite's own Skill adds none (its stacks are its owner's).
 * - At 0 layers War Armor comes back at 0 layers (the re-add with LayerAddWhenStack 0), so until its next refill each hit on it deals
 *   War Armor's after-damage.
 * - The charge's Imprisonment is chance-based crowd control: it is in the drawn runs only (`EnemyAttack.allyImprison`).
 */
export class StackShieldRules {
  private readonly runs = new Map<UnitId, ShieldRun>()
  /** Per holder: each character's buff stacks. */
  private readonly stacks = new Map<UnitId, Map<UnitId, number>>()
  /** Every shield break: which enemy, by whom, when (for reports and tests). */
  readonly breaks: { enemy: UnitId, by: UnitId, at: number }[] = []

  constructor(
    private readonly battle: Battle,
    private readonly defsOf: (enemy: UnitId) => readonly EnemyInteraction[],
    private readonly armor: ArmorControl,
    private readonly selfHit: (enemy: UnitId, element: Element, amount: number) => void,
  ) {
    const { timeline, enemies } = battle
    const bus = timeline.bus
    bus.on('enemyAttackDone', ({ enemy, attack }) => this.attackDone(enemy, attack))
    bus.on('actionStarted', ({ actor, owner, kind }) => {
      if (kind !== 'skill' && kind !== 'ultimate') return
      // A memosprite's own action: its stacks are its owner's (none added).
      if (owner !== undefined && owner !== actor) return
      for (const [holder, map] of this.stacks) {
        const def = this.defOf(holder)
        const n = map.get(actor)
        if (def === undefined || n === undefined || n <= 0) continue
        if ((kind === 'skill' && !def.buff.gainOnSkill) || (kind === 'ultimate' && !def.buff.gainOnUltimate)) continue
        this.setStacks(holder, actor, Math.min(def.buff.max, n + 1))
      }
    })
    bus.on('enemyDefeated', ({ enemy }) => {
      this.runs.delete(enemy)
      this.clearBuff(enemy)
    })
    bus.on('unitDowned', ({ unit }) => { for (const holder of this.stacks.keys()) this.setStacks(holder, unit, 0) })
    enemies.addAttackScaler((enemy, attack) => this.scaled(enemy, attack))
  }

  /** Whether `enemy` has a shield standing (its War Armor is off meanwhile). */
  holds(enemy: UnitId): boolean {
    return this.runs.get(enemy)?.standing === true
  }

  /** Layers left on `enemy`'s shield (undefined: none standing), for reports and tests. */
  layersOf(enemy: UnitId): number | undefined {
    const run = this.runs.get(enemy)
    return run?.standing === true ? run.layers : undefined
  }

  /** `ally`'s buff stacks from `holder` (0: none), for reports and tests. */
  stacksOf(holder: UnitId, ally: UnitId): number {
    return this.stacks.get(holder)?.get(ally) ?? 0
  }

  /** Whether `enemy`'s charge holds, for reports and tests. */
  isCharged(enemy: UnitId): boolean {
    return this.runs.get(enemy)?.charged === true
  }

  /** Whether `enemy` has a `stack-shield` at all (its hits are counted like War Armor's). */
  has(enemy: UnitId): boolean {
    return this.defOf(enemy) !== undefined
  }

  /**
   * The end of a game attack that hit `enemy` (EnemyMechanics' War Armor flush): while its shield stands, the credited attacker's stacks
   * come off its layers (the last one breaks it); returns true then (War Armor is off: nothing else happens).
   */
  attacked(enemy: UnitId, attacker: UnitId): boolean {
    const run = this.runs.get(enemy)
    if (run === undefined || !run.standing) return false
    const who = this.battle.ownerOf(attacker) ?? attacker
    const n = this.stacksOf(enemy, who)
    if (n <= 0) return true
    run.layers = Math.max(0, run.layers - n)
    if (run.layers === 0) this.shieldBroken(enemy, run, who)
    return true
  }

  /** Kernel buffs for an attacker's hits: its buff stacks' DMG up (a memosprite's hits: its owner's). */
  attackerBuffs(attacker: UnitId): InjectedBuff[] {
    const who = this.battle.ownerOf(attacker) ?? attacker
    const out: InjectedBuff[] = []
    for (const [holder, map] of this.stacks) {
      const def = this.defOf(holder)
      const n = map.get(who) ?? 0
      if (def !== undefined && n > 0 && def.buff.dmgPerStack > 0) out.push({ stat: 'DMG_PERCENT', value: n * def.buff.dmgPerStack, target: 'self', label: `${def.buff.name} (enemy buff on allies)` })
    }
    return out
  }

  /** Kernel buffs for hits on `enemy`: the shield's DMG reduction while it stands. */
  enemyBuffs(enemy: UnitId): InjectedBuff[] {
    const run = this.runs.get(enemy)
    if (run?.standing !== true || !(run.def.dmgReduction > 0)) return []
    return [{ stat: 'FINAL_DMG_MULTIPLY', value: -run.def.dmgReduction, target: 'team', label: 'Stack shield (DMG reduction)' }]
  }

  /** `enemy`'s DMG dealt up from its charge. */
  dmgDealt(enemy: UnitId): number {
    const run = this.runs.get(enemy)
    return run?.charged === true ? run.def.charge.dmgDealt : 0
  }

  private defOf(enemy: UnitId): StackShield | undefined {
    if (!this.battle.enemies.known(enemy)) return undefined
    return this.defsOf(enemy).find((x): x is StackShield => x.kind === 'stack-shield')
  }

  private attackDone(enemy: UnitId, attack: string): void {
    const def = this.defOf(enemy)
    if (def === undefined || !this.battle.enemies.has(enemy)) return
    const run = this.runs.get(enemy)
    if (attack === def.buff.removedBy) {
      this.clearBuff(enemy)
      if (run !== undefined) run.charged = false
    }
    if (run?.standing === true && attack !== def.skill) {
      // Its next action ends it (OnAfterSkillUse, the second use): War Armor back at full (the removing attack re-adds it when absent).
      run.standing = false
      run.charged = false
      this.armor.set(enemy, 'full')
    }
    if (attack === def.skill) this.raise(enemy, def)
  }

  private raise(enemy: UnitId, def: StackShield): void {
    const { party } = this.battle
    this.runs.set(enemy, { def, layers: def.layers, standing: true, charged: true })
    this.armor.set(enemy, 'off')
    this.clearBuff(enemy)
    for (const ally of party.standing()) if (party.get(ally).kind === 'character') this.setStacks(enemy, ally, Math.min(def.buff.max, def.buff.start))
  }

  private shieldBroken(enemy: UnitId, run: ShieldRun, by: UnitId): void {
    const { enemies, party, timeline } = this.battle
    const { def } = run
    run.standing = false
    run.charged = false
    this.armor.set(enemy, 'empty')
    this.breaks.push({ enemy, by, at: timeline.now })
    if (def.breakDelay > 0 && timeline.has(enemy) && !timeline.isSuspended(enemy)) timeline.delay(enemy, def.breakDelay)
    for (const ally of party.standing()) {
      const m = party.get(ally)
      if (m.kind === 'character' && def.energyRatio > 0) party.gainEnergy(ally, def.energyRatio * m.maxEnergy)
    }
    if (def.selfDamage > 0 && enemies.has(enemy)) this.selfHit(enemy, def.element, def.selfDamage * enemies.maxHp(enemy))
  }

  private setStacks(holder: UnitId, ally: UnitId, n: number): void {
    const def = this.defOf(holder)
    let map = this.stacks.get(holder)
    if (map === undefined) this.stacks.set(holder, (map = new Map()))
    if (n > 0) map.set(ally, n)
    else map.delete(ally)
    if (this.battle.party.has(ally)) this.battle.party.setEnergyRegenBonus(ally, `stack-shield-buff:${holder}`, n > 0 && def !== undefined ? n * def.buff.errPerStack : undefined)
  }

  private clearBuff(holder: UnitId): void {
    for (const ally of [...(this.stacks.get(holder)?.keys() ?? [])]) this.setStacks(holder, ally, 0)
  }

  /** The charged attack carries the charge's Imprisonment (drawn runs only). */
  private scaled(enemy: UnitId, attack: EnemyAttack): EnemyAttack {
    const run = this.runs.get(enemy)
    if (run?.charged !== true || attack.id !== run.def.charge.attack || !(run.def.charge.imprison.chance > 0)) return attack
    const i = run.def.charge.imprison
    return { ...attack, allyImprison: { chance: i.chance, effectHitRate: i.effectHitRate, delay: i.delay, rolls: 1 } }
  }
}
