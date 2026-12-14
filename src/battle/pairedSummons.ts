import type { UnitId } from '../engine/events'
import type { EnemyAttack } from '../enemy/profile'
import type { InjectedBuff } from '../kernel/types'
import type { AbsorbSummons, EnemyInteraction, LinkedSummons, PairedSummons, TurnLink } from '../stage/interactions'
import type { Battle } from './battle'

/** The `Party` damage-reduction key of a `PairedSummons.mark` (one per summoner). */
const MARK_KEY = 'paired-summons-mark:'
/** The `Party` unrestorable-HP key of a `PairedSummons.unrestorable` (Conquered; one per summoner). */
const CONQUERED_KEY = 'paired-summons-conquered:'

/**
 * Hidden holders and paired summons (local fork, 2026-12-14; MoC 1037 Node 2: The Giver, Master of Legions (Monster_W4_Hearse_00), the
 * Savage God (Monster_W4_Nikadory_00, its HP shared group) and Conquer or Be Conquered (Monster_W4_HearsePart_00); src/stage/interactions.ts
 * "Hidden holders and paired summons"; the decode: framework .work notes, docs/in-game-checks.md "MoC 1037"):
 * - `turn-link`: the holder is off the action order from its appearance (BaseSpeed 0); after its leader's turn number `first` of the
 *   holder's phase, then every `every`-th, it takes a turn (Timeline.grantExtraTurn: right after the leader's turn ends).
 * - `linked-summons` `followsPhase`: at the holder's phase change each linked summon enters its next phase and its War Armor is full.
 * - `paired-summons`: the summons, their pairs, the pair's DMG taken, the mark (DMG taken up, Imprisonment only on its holders), Conquered
 *   (`unrestorable`: Max HP x the share x the summon's HP fraction that heals cannot restore; Monster_W4_HearsePart_00_BlackBlood
 *   DirtyHPRatio, reset at each hit on the summon to Skill01[0] x its HP ratio, not re-added at 0 HP; removed with Fear by Skill03; IN-GAME CHECK G37-15).
 * - `absorb-summons`: the absorbed count, the attack it scales, the linked summons' recovery and Toughness Protection.
 */
export class PairedSummonRules {
  /** Per turn-linked holder: its leader's turns ended in the holder's current phase. */
  private readonly leaderTurns = new Map<UnitId, number>()
  /** Per paired summon: the character it is paired with. */
  private readonly pairs = new Map<UnitId, UnitId>()
  /** Per summoner: the paired summons it brought last (a new `skill` sends them away). */
  private readonly brought = new Map<UnitId, UnitId[]>()
  /** Per summoner with Conquered (`unrestorable`): the characters holding it. */
  private readonly conquered = new Map<UnitId, Set<UnitId>>()
  /** Per summoner: the characters holding its mark. */
  private readonly marks = new Map<UnitId, Set<UnitId>>()
  /** Per summoner and `AbsorbSummons` entry: the summons its `skill` absorbed, waiting for its `attack`. */
  private readonly absorbed = new Map<AbsorbSummons, { owner: UnitId, n: number }[]>()
  /** Linked summons under Toughness Protection from an absorb, per summoner (until the absorb's attack). */
  private readonly protectedBy = new Map<UnitId, UnitId[]>()
  /** Every turn a holder took after its leader's (for reports and tests). */
  readonly linkedTurns: { holder: UnitId, at: number, leaderTurn: number }[] = []
  /** Every absorb: who, when, how many (for reports and tests). */
  readonly absorbs: { enemy: UnitId, at: number, count: number }[] = []

  constructor(
    private readonly battle: Battle,
    private readonly defsOf: (enemy: UnitId) => readonly EnemyInteraction[],
    private readonly linkedOf: (owner: UnitId) => UnitId[],
    private readonly refillArmor: (enemy: UnitId) => void,
    private readonly appeared: (enemy: UnitId) => void,
  ) {
    const { timeline, enemies, party } = battle
    const bus = timeline.bus
    bus.on('turnEnd', ({ unit }) => this.leaderTurnEnded(unit))
    bus.on('enemyPhaseChanged', ({ enemy }) => {
      if (this.of<TurnLink>(enemy, 'turn-link').length > 0) this.leaderTurns.set(enemy, 0)
      if (this.conquered.has(enemy)) this.clearConquered(enemy)
      if (this.of<LinkedSummons>(enemy, 'linked-summons').some((x) => x.followsPhase === true)) {
        for (const s of this.linkedOf(enemy)) {
          enemies.followPhase(s)
          this.refillArmor(s)
        }
      }
    })
    bus.on('enemyAction', ({ enemy, attack }) => {
      for (const def of this.of<PairedSummons>(enemy, 'paired-summons')) {
        if (attack === def.skill) this.summonPaired(enemy, def)
        if (def.mark !== undefined && attack === def.mark.skill) this.markPairs(enemy, def.mark.dmgTaken)
      }
      this.updateConquered()
      for (const def of this.of<AbsorbSummons>(enemy, 'absorb-summons')) if (attack === def.skill) this.absorb(enemy, def)
    })
    bus.on('enemyAttackDone', ({ enemy, attack }) => {
      for (const def of this.of<PairedSummons>(enemy, 'paired-summons')) {
        if (def.mark !== undefined && attack === def.mark.until) {
          this.clearMarks(enemy)
          this.clearConquered(enemy)
        }
      }
      for (const def of this.of<AbsorbSummons>(enemy, 'absorb-summons')) if (attack === (def.attack ?? def.skill)) this.release(enemy, def)
    })
    bus.on('enemyDefeated', ({ enemy, forced }) => {
      if (this.conquered.has(enemy)) this.clearConquered(enemy)
      const ally = this.pairs.get(enemy)
      if (ally === undefined) return
      // A defeat by the players: its Conquered is not re-added (0 HP); a forced one (a new summon, an absorb) keeps it.
      if (forced !== true) this.setConquered(enemy, ally, 0)
      this.pairs.delete(enemy)
      const owner = enemies.summonerOf(enemy)
      // An ally's defeat of the summon removes its pair's mark (the Conquer's OnBeforeDying, MDF_KillByHearse 0); a forced one keeps it.
      if (forced !== true && owner !== undefined) this.unmark(owner, ally)
    })
    // The paired character downed: its summon leaves (forced, KillByHearse 1: no "defeated" effects).
    bus.on('unitDowned', ({ unit }) => {
      for (const [s, ally] of [...this.pairs]) if (ally === unit && enemies.has(s)) enemies.forceDefeat(s)
      for (const owner of this.marks.keys()) this.unmark(owner, unit)
    })
    bus.on('unitRemoved', ({ unit }) => { for (const set of this.marks.values()) set.delete(unit) })
    // Each hit on a paired summon resets its pair's Conquered to the share x its HP fraction (settled after each action and hit).
    bus.on('enemyHpChanged', () => this.updateConquered())
    bus.on('actionUsed', () => this.updateConquered())
    enemies.addAttackScaler((enemy, attack) => this.scaled(enemy, attack))
    enemies.setImprisonFilter((enemy, attackId, ally) => this.mayImprison(enemy, attackId, ally))
  }

  /** A turn-linked holder appeared: off the action order (its turns come only after its leader's). */
  holderAppeared(enemy: UnitId): void {
    if (this.of<TurnLink>(enemy, 'turn-link').length === 0) return
    const { timeline } = this.battle
    if (timeline.has(enemy)) timeline.suspend(enemy)
    this.leaderTurns.set(enemy, 0)
  }

  /** The paired character of a summon (undefined: not a paired summon), for reports and tests. */
  pairOf(enemy: UnitId): UnitId | undefined {
    return this.pairs.get(enemy)
  }

  /** The characters holding `owner`'s mark, for reports and tests. */
  markedBy(owner: UnitId): UnitId[] {
    return [...(this.marks.get(owner) ?? [])]
  }

  /** Kernel buffs for `attacker`'s hits on `enemy`: a paired summon takes more DMG from its own character and that character's memosprite. */
  injectedBuffs(attacker: UnitId, enemy: UnitId): InjectedBuff[] {
    const ally = this.pairs.get(enemy)
    if (ally === undefined || (attacker !== ally && this.battle.ownerOf(attacker) !== ally)) return []
    const owner = this.battle.enemies.summonerOf(enemy)
    const name = this.battle.enemies.specOf(enemy).name
    const def = owner === undefined ? undefined : this.of<PairedSummons>(owner, 'paired-summons').find((d) => d.summon === name)
    if (def === undefined || !(def.pairDmgTaken > 0)) return []
    return [{ stat: 'VULNERABILITY', value: def.pairDmgTaken, target: 'team', label: 'Paired summon (DMG taken from its paired character)' }]
  }

  private of<T extends EnemyInteraction>(enemy: UnitId, kind: T['kind']): readonly T[] {
    return this.defsOf(enemy).filter((x): x is T => x.kind === kind)
  }

  private leaderTurnEnded(unit: UnitId): void {
    const { enemies, timeline } = this.battle
    if (!enemies.known(unit)) return
    const holder = enemies.summonerOf(unit)
    if (holder === undefined || !enemies.has(holder)) return
    const name = enemies.specOf(unit).name
    for (const def of this.of<TurnLink>(holder, 'turn-link')) {
      if (def.leader !== name) continue
      const count = (this.leaderTurns.get(holder) ?? 0) + 1
      this.leaderTurns.set(holder, count)
      const p = def.phases.find((x) => x.phase === enemies.phaseOf(holder))
      if (p === undefined || count < p.first || (count - p.first) % p.every !== 0) continue
      timeline.grantExtraTurn(holder)
      this.linkedTurns.push({ holder, at: timeline.now, leaderTurn: count })
    }
  }

  /** `def.skill`: the earlier paired summons leave (forced), then one per character standing, paired left to right. */
  private summonPaired(owner: UnitId, def: PairedSummons): void {
    const { enemies, party } = this.battle
    for (const s of this.brought.get(owner) ?? []) if (enemies.has(s)) enemies.forceDefeat(s)
    const spec = enemies.specOf(owner).summons?.find((s) => s.spec.name === def.summon)?.spec
    if (spec === undefined) throw new Error(`${enemies.specOf(owner).name}: paired summon "${def.summon}" is not one of its summons`)
    const ratio = def.hpRatioByPhase.find((h) => h.phase === enemies.phaseOf(owner))?.ratio ?? 1
    const characters = party.standing().filter((u) => party.get(u).kind === 'character').sort((a, b) => party.get(a).position - party.get(b).position)
    const out: UnitId[] = []
    for (const ally of characters) {
      const id = enemies.summonOne(owner, spec, def.delay, ratio)
      if (id === undefined) break
      this.pairs.set(id, ally)
      if (def.unrestorable !== undefined && def.unrestorable > 0) this.setConquered(id, ally, def.unrestorable)
      out.push(id)
      this.appeared(id)
    }
    this.brought.set(owner, out)
  }

  /** The mark on every character whose paired summon stands (the game gives it to every character; each has one). */
  private markPairs(owner: UnitId, dmgTaken: number): void {
    const { enemies, party } = this.battle
    const set = this.marks.get(owner) ?? new Set<UnitId>()
    for (const [s, ally] of this.pairs) {
      if (enemies.summonerOf(s) !== owner || !enemies.has(s) || !party.has(ally) || party.get(ally).downed) continue
      set.add(ally)
      party.setDamageReduction(ally, MARK_KEY + owner, -dmgTaken)
    }
    this.marks.set(owner, set)
  }

  /** The Conquered share each character holds now (for reports and tests). */
  conqueredOf(ally: UnitId): number {
    let total = 0
    for (const owner of this.conquered.keys()) if (this.conquered.get(owner)!.has(ally)) total += this.conqueredShare.get(`${owner}|${ally}`) ?? 0
    return total
  }

  private readonly conqueredShare = new Map<string, number>()

  /** Sets a character's Conquered from `summon`'s summoner to `share` (0: removes it). */
  private setConquered(summon: UnitId, ally: UnitId, share: number): void {
    const { enemies, party } = this.battle
    const owner = enemies.summonerOf(summon)
    if (owner === undefined || !party.has(ally)) return
    const set = this.conquered.get(owner) ?? new Set<UnitId>()
    this.conquered.set(owner, set)
    if (share > 0) set.add(ally)
    else set.delete(ally)
    this.conqueredShare.set(`${owner}|${ally}`, share)
    party.setUnrestorable(ally, CONQUERED_KEY + owner, share > 0 ? share : undefined)
  }

  /** Each standing paired summon with Conquered: its pair's share = `unrestorable` x the summon's HP fraction. */
  private updateConquered(): void {
    if (this.conquered.size === 0) return
    const { enemies } = this.battle
    for (const [s, ally] of this.pairs) {
      if (!enemies.has(s)) continue
      const owner = enemies.summonerOf(s)
      if (owner === undefined || !this.conquered.get(owner)?.has(ally)) continue
      const name = enemies.specOf(s).name
      const def = this.of<PairedSummons>(owner, 'paired-summons').find((d) => d.summon === name)
      if (def?.unrestorable === undefined) continue
      const max = enemies.maxHp(s)
      this.setConquered(s, ally, max > 0 ? def.unrestorable * Math.max(0, enemies.hp(s)) / max : 0)
    }
  }

  /** Every character's Conquered from `owner` is removed. */
  private clearConquered(owner: UnitId): void {
    const set = this.conquered.get(owner)
    if (set === undefined) return
    for (const ally of set) if (this.battle.party.has(ally)) this.battle.party.setUnrestorable(ally, CONQUERED_KEY + owner, undefined)
    this.conquered.delete(owner)
  }

  private unmark(owner: UnitId, ally: UnitId): void {
    const set = this.marks.get(owner)
    if (set === undefined || !set.delete(ally)) return
    if (this.battle.party.has(ally)) this.battle.party.setDamageReduction(ally, MARK_KEY + owner, undefined)
  }

  private clearMarks(owner: UnitId): void {
    for (const ally of [...(this.marks.get(owner) ?? [])]) this.unmark(owner, ally)
  }

  private mayImprison(enemy: UnitId, attackId: string, ally: UnitId): boolean {
    const gated = this.of<PairedSummons>(enemy, 'paired-summons').some((d) => d.mark?.until === attackId)
    return !gated || this.marks.get(enemy)?.has(ally) === true
  }

  /** `def.skill`: up to `max` of its living `summons` leave (forced); the count waits for `def.attack`; linked summons recover. */
  private absorb(owner: UnitId, def: AbsorbSummons): void {
    const { enemies, timeline } = this.battle
    const living = enemies.ids.filter((id) => enemies.summonerOf(id) === owner && def.summons.includes(enemies.specOf(id).name))
    const taken = living.slice(0, def.max ?? living.length)
    for (const id of taken) enemies.forceDefeat(id)
    const list = (this.absorbed.get(def) ?? []).filter((x) => x.owner !== owner)
    list.push({ owner, n: taken.length })
    this.absorbed.set(def, list)
    this.absorbs.push({ enemy: owner, at: timeline.now, count: taken.length })
    if (def.recoverLinked !== true) return
    const linked = this.linkedOf(owner)
    for (const s of linked) {
      enemies.dispelControl(s)
      if (enemies.isBroken(s)) enemies.resetToughness(s)
      enemies.setToughnessProtection(s, true)
    }
    this.protectedBy.set(owner, linked)
  }

  /** `def.attack` was used: the count is spent and the linked summons' Toughness Protection ends. */
  private release(owner: UnitId, def: AbsorbSummons): void {
    const list = this.absorbed.get(def)
    if (list !== undefined) this.absorbed.set(def, list.filter((x) => x.owner !== owner))
    const { enemies } = this.battle
    for (const s of this.protectedBy.get(owner) ?? []) if (enemies.known(s) && enemies.has(s)) enemies.setToughnessProtection(s, false)
    this.protectedBy.delete(owner)
  }

  /** The attack's hits with the absorbed count (`perAbsorbed`, `maxHpByCount`); n = 0 when nothing was absorbed for it. */
  private scaled(enemy: UnitId, attack: EnemyAttack): EnemyAttack {
    let out = attack
    for (const def of this.of<AbsorbSummons>(enemy, 'absorb-summons')) {
      if ((def.attack ?? def.skill) !== attack.id) continue
      const n = this.absorbed.get(def)?.find((x) => x.owner === enemy)?.n ?? 0
      const table = def.maxHpByCount
      out = {
        ...out,
        multiplier: out.multiplier + (def.perAbsorbed ?? 0) * n,
        ...(table !== undefined && table.length > 0 && { maxHpRatio: table[Math.min(n, table.length - 1)]! }),
      }
    }
    return out
  }
}
