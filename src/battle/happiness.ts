import type { EnemyAttack, PuppetTurnRules } from '../enemy/profile'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import type { Battle } from './battle'

/**
 * Happiness, Happiness Puppet and Inverted Severance (local fork 2026-12-13, job pf-cc; DESIGN.md "Ally crowd control"): the Paramount
 * Bliss Inverted Illwish Archlotus of PF 2028 node 3 (Monster_W5_Ripper_00_Ability.json, the `_FantasticStory` variants; framework
 * decode `.work/runs-out/pf-cc-archlotus-decode.md`). Every step is certain (no Chance field), so it runs in the expected-value battle
 * too; only the Puppet's turn (Outrage or Dominance, its 10% roll, the teammate it hits) is a draw: drawn with `random.allyCc`, else
 * weighted by its chances.
 *
 * - `EnemyAttack.allyHappiness` (Illwish Spray): +`stacks` Happiness on each character it hits that is not a Puppet (one made by
 *   Euphoric Embrace can), up to `max`; a first one lasts `turns` of the ally's turns, not refreshed (ReplaceButKeepLifeTime).
 *   At the ally's turn start +`turnGain` (not while a Puppet); -1 per attack it makes and per enemy it defeats; at 0 it ends and
 *   Inverted Severance comes (+`severanceCritDmg` CRIT DMG for `severanceTurns` turns, no Puppet meanwhile); at its turn end with
 *   >= `puppetAt` it ends and the ally becomes a Puppet for `puppetTurns` turns (not with Inverted Severance). Gone when its caster dies.
 * - `EnemyAttack.allyPuppet` (Euphoric Embrace): every character without Inverted Severance becomes a Puppet for `turns` turns when
 *   the attacker holds at least one `needsStack` (Wicked Grin: `EnemyAttack.bossStack`, +1 per Illwish Lotus turn up to 10, all gone
 *   when the attacker's `kill-count-vulnerability` fires: Laughter's End). Its Happiness stays (its turn-start gain pauses).
 * - A Puppet's turn is lost to the player (no Ultimate while it lasts): with chance `outrage` (1 with no teammate standing) Outrage, an
 *   attack on a random enemy (its DMG is not modelled), +`punchline` Punchline, or with the `crit` roll on a Minion +`critPunchline`;
 *   else Dominance, an attack on a random teammate for `charm` (x `charmCrit` on the `crit` roll, then +`critPunchline` instead of
 *   +`punchline`) x the Archlotus' ATK x clamp(its ATK / the team's mean ATK, `atkRatio`), through the teammate's DEF. Either attack
 *   costs 1 Happiness.
 * - `EnemyAttack.siphon` (Siphon Woe): `maxHpRatio` of each afflicted ally's (Happiness or Puppet) Max HP through its DEF, 10 Energy,
 *   and the attacker heals `heal` of its Max HP per afflicted ally. Its AI uses it instead of Rift Pistil while any ally is afflicted
 *   (pattern branch "afflicted?a:b").
 */
export type PuppetTurn = PuppetTurnRules

interface HappinessRun { stacks: number, turns: number, enemy: UnitId, def: NonNullable<EnemyAttack['allyHappiness']> }
interface PuppetRun { turns: number, enemy: UnitId, rules: PuppetTurn, fromEmbrace: boolean }

const MAX_BOSS_STACKS = 10

export class Happiness {
  private readonly happiness = new Map<UnitId, HappinessRun>()
  private readonly puppets = new Map<UnitId, PuppetRun>()
  private readonly severance = new Map<UnitId, { turns: number, critDmg: number }>()
  /** Per enemy, its stacks by name (Wicked Grin). */
  private readonly bossStacks = new Map<UnitId, Map<string, number>>()
  /** Counts for reports and tests. */
  readonly counts = { puppetsFromHappiness: 0, puppetsFromEmbrace: 0, severances: 0, puppetTurns: 0, punchline: 0 }

  /** Whether a stage enemy has any of these attacks. */
  static needed(battle: Battle): boolean {
    return battle.enemies.anySpec((s) => s.profile.attacks.some((a) =>
      a.allyHappiness !== undefined || a.allyPuppet !== undefined || a.siphon !== undefined || a.bossStack !== undefined))
  }

  constructor(private readonly battle: Battle) {
    const { timeline, enemies } = battle
    const bus = timeline.bus
    bus.on('allyHit', ({ unit, enemy, attack, hits }) => {
      const def = this.attackOf(enemy, attack)?.allyHappiness
      if (def !== undefined && hits > 0) this.addHappiness(unit, enemy, def)
    })
    bus.on('enemyAction', ({ enemy, attack }) => {
      const a = this.attackOf(enemy, attack)
      if (a?.bossStack !== undefined) this.addBossStack(a.bossStack)
      if (a?.siphon !== undefined) this.siphon(enemy, a.siphon)
    })
    bus.on('enemyAttackDone', ({ enemy, attack }) => {
      const def = this.attackOf(enemy, attack)?.allyPuppet
      if (def !== undefined) this.embrace(enemy, def)
    })
    bus.on('turnStart', ({ unit }) => {
      const run = this.happiness.get(unit)
      if (run !== undefined && !this.puppets.has(unit)) run.stacks = Math.min(run.def.max, run.stacks + run.def.turnGain)
    })
    bus.on('attackResolved', ({ attacker }) => this.lose(attacker, 1))
    bus.on('enemyDefeated', ({ enemy, killer }) => {
      if (killer !== undefined && !killer.memosprite) this.lose(killer.unit, 1)
      // Happiness goes with its caster (RemoveWhenCasterDead); so do its stacks.
      for (const [ally, run] of this.happiness) if (run.enemy === enemy) this.happiness.delete(ally)
      this.bossStacks.delete(enemy)
    })
    bus.on('turnEnd', ({ unit }) => this.turnEnd(unit))
    for (const event of ['unitDowned', 'unitRemoved'] as const) {
      bus.on(event, ({ unit }) => {
        this.happiness.delete(unit)
        this.puppets.delete(unit)
        this.severance.delete(unit)
      })
    }
    // Laughter's End removes Wicked Grin from its holder (Monster_W5_Ripper_00_TriggerSummon RemoveModifier Monster_W5_RipperPart_00_Buff).
    battle.onKillCountFired((holder) => {
      for (const a of enemies.has(holder) ? enemies.specOf(holder).profile.attacks : []) {
        const name = a.allyPuppet?.needsStack
        if (name !== undefined) this.bossStacks.get(holder)?.delete(name)
      }
    })
    // Its AI: Siphon Woe instead of Rift Pistil while an ally holds Happiness or is a Puppet.
    enemies.setAfflictedProbe(() => this.afflicted().length > 0)
  }

  /** Allies holding Happiness or a Puppet now (standing ones). */
  afflicted(): UnitId[] {
    const { party } = this.battle
    return party.standing().filter((u) => this.happiness.has(u) || this.puppets.has(u))
  }

  happinessOf(ally: UnitId): number {
    return this.happiness.get(ally)?.stacks ?? 0
  }

  isPuppet(ally: UnitId): boolean {
    return this.puppets.has(ally)
  }

  hasSeverance(ally: UnitId): boolean {
    return this.severance.has(ally)
  }

  bossStackOf(enemy: UnitId, name: string): number {
    return this.bossStacks.get(enemy)?.get(name) ?? 0
  }

  /** A dispel of crowd control (Firewall): the Puppet ends. Returns whether there was one. */
  dispel(ally: UnitId): boolean {
    return this.puppets.delete(ally)
  }

  /** Inverted Severance's CRIT DMG for `attacker`'s hits. */
  injectedBuffs(attacker: UnitId): InjectedBuff[] {
    const s = this.severance.get(attacker)
    return s === undefined ? [] : [{ stat: 'CRIT_DMG', value: s.critDmg, target: 'self', label: 'Inverted Severance (Illwish Archlotus)' }]
  }

  /**
   * `ally`'s turn while it is a Puppet: the player gets no action; Outrage or Dominance per `PuppetTurn`. Returns false when it is not
   * a Puppet (the turn goes on as usual). The Puppet's turns tick at the turn end.
   */
  puppetTurn(ally: UnitId): boolean {
    const run = this.puppets.get(ally)
    if (run === undefined) return false
    const { battle } = this
    const { party, enemies } = battle
    this.counts.puppetTurns++
    const rules = run.rules
    const mates = party.standing().filter((u) => u !== ally)
    const outrage = mates.length === 0 ? 1 : rules.outrage
    const field = enemies.ids.filter((e) => enemies.has(e))
    const minions = field.length === 0 ? 0 : field.filter((e) => enemies.specOf(e).rank === 'minion').length / field.length
    const draw = battle.drawsAllyCc ? battle.random : undefined
    let punchline: number
    if (draw !== undefined) {
      const isOutrage = draw.uniform() < outrage
      const crit = draw.uniform() < rules.crit
      if (isOutrage) {
        const onMinion = field.length > 0 && enemies.specOf(field[draw.index(field.length)]!).rank === 'minion'
        punchline = crit && onMinion ? rules.critPunchline : rules.punchline
      } else {
        const target = mates[draw.index(mates.length)]!
        this.charm(ally, target, run, crit ? rules.charm * rules.charmCrit : rules.charm)
        punchline = crit ? rules.critPunchline : rules.punchline
      }
    } else {
      const outragePl = (1 - rules.crit) * rules.punchline + rules.crit * (minions * rules.critPunchline + (1 - minions) * rules.punchline)
      const charmPl = (1 - rules.crit) * rules.punchline + rules.crit * rules.critPunchline
      punchline = outrage * outragePl + (1 - outrage) * charmPl
      const charm = (1 - outrage) * ((1 - rules.crit) * rules.charm + rules.crit * rules.charm * rules.charmCrit)
      if (charm > 0) for (const target of mates) this.charm(ally, target, run, charm / mates.length)
    }
    if (punchline > 0) {
      battle.elation.gainPunchline(punchline, run.enemy)
      this.counts.punchline += punchline
    }
    // Either action is an attack by the Puppet (OnAfterAttack): one Happiness.
    this.lose(ally, 1)
    return true
  }

  private charm(ally: UnitId, target: UnitId, run: PuppetRun, multiplier: number): void {
    const { battle } = this
    const atkOf = (u: UnitId): number | undefined => battle.members.some((m) => m.key === u) ? battle.combatStats(u).ATK : undefined
    const own = atkOf(ally)
    const atks = battle.members.filter((m) => battle.party.has(m.key)).map((m) => battle.combatStats(m.key).ATK)
    const mean = atks.length > 0 ? atks.reduce((s, x) => s + x, 0) / atks.length : 0
    const [lo, hi] = run.rules.atkRatio
    const ratio = own === undefined || !(mean > 0) ? 1 : Math.min(hi, Math.max(lo, own / mean))
    battle.enemies.allyAdditionalDamage(target, run.enemy, multiplier * ratio)
  }

  private attackOf(enemy: UnitId, id: string): EnemyAttack | undefined {
    const { enemies } = this.battle
    if (!enemies.has(enemy)) return undefined
    const find = (list: readonly EnemyAttack[]): EnemyAttack | undefined => {
      for (const a of list) {
        if (a.id === id) return a
        const inner = find([...(a.branch !== undefined ? [a.branch.then, a.branch.else] : []), ...(a.chain ?? [])])
        if (inner !== undefined) return inner
      }
      return undefined
    }
    return find(enemies.specOf(enemy).profile.attacks)
  }

  private isCharacter(unit: UnitId): boolean {
    const { party } = this.battle
    return party.has(unit) && !party.get(unit).downed && party.get(unit).kind === 'character'
  }

  private addHappiness(ally: UnitId, enemy: UnitId, def: NonNullable<EnemyAttack['allyHappiness']>): void {
    if (!this.isCharacter(ally)) return
    // Not a Puppet, unless Euphoric Embrace made it (its Retarget: not Flesh, or holding Skill06_SpecialFlesh).
    const puppet = this.puppets.get(ally)
    if (puppet !== undefined && !puppet.fromEmbrace) return
    const run = this.happiness.get(ally)
    if (run === undefined) this.happiness.set(ally, { stacks: Math.min(def.max, def.stacks), turns: def.turns, enemy, def })
    else run.stacks = Math.min(def.max, run.stacks + def.stacks)
  }

  /** `n` Happiness off `ally` (an attack, a defeat): at 0 it ends with Inverted Severance. */
  private lose(ally: UnitId, n: number): void {
    const run = this.happiness.get(ally)
    if (run === undefined) return
    run.stacks -= n
    if (run.stacks > 0) return
    this.happiness.delete(ally)
    this.severance.set(ally, { turns: run.def.severanceTurns, critDmg: run.def.severanceCritDmg })
    this.counts.severances++
  }

  private addBossStack(name: string): void {
    // The Lotus' First Bloom targets the holder of the Archlotus passive (FriendSelect): every enemy whose attacks need that stack.
    const { enemies } = this.battle
    for (const e of enemies.ids) {
      if (!enemies.has(e) || !enemies.specOf(e).profile.attacks.some((a) => a.allyPuppet?.needsStack === name)) continue
      let stacks = this.bossStacks.get(e)
      if (stacks === undefined) this.bossStacks.set(e, (stacks = new Map()))
      stacks.set(name, Math.min(MAX_BOSS_STACKS, (stacks.get(name) ?? 0) + 1))
    }
  }

  private embrace(enemy: UnitId, def: NonNullable<EnemyAttack['allyPuppet']>): void {
    if (def.needsStack !== undefined && this.bossStackOf(enemy, def.needsStack) < 1) return
    for (const ally of this.battle.party.standing()) {
      if (!this.isCharacter(ally) || this.severance.has(ally)) continue
      const before = this.puppets.get(ally)
      // Stacking Prolong: the turns add up.
      this.puppets.set(ally, { turns: (before?.turns ?? 0) + def.turns, enemy, rules: def.puppet, fromEmbrace: true })
      this.counts.puppetsFromEmbrace++
    }
  }

  private siphon(enemy: UnitId, def: NonNullable<EnemyAttack['siphon']>): void {
    const { party, enemies } = this.battle
    const hit = this.afflicted()
    for (const ally of hit) {
      enemies.allyAdditionalDamage(ally, enemy, 0, def.maxHpRatio)
      if (party.has(ally) && !party.get(ally).downed) party.gainEnergy(ally, 10)
    }
    if (hit.length > 0 && def.heal > 0) enemies.heal(enemy, def.heal * hit.length * enemies.maxHp(enemy))
  }

  private turnEnd(unit: UnitId): void {
    const puppet = this.puppets.get(unit)
    if (puppet !== undefined && (puppet.turns -= 1) <= 0) this.puppets.delete(unit)
    const sev = this.severance.get(unit)
    if (sev !== undefined && (sev.turns -= 1) <= 0) this.severance.delete(unit)
    const run = this.happiness.get(unit)
    if (run === undefined) return
    // OnPhase2: at or above the threshold it becomes a Puppet (FleshChange: not with Inverted Severance), Happiness removed.
    if (run.stacks >= run.def.puppetAt && !this.severance.has(unit) && !this.puppets.has(unit)) {
      this.happiness.delete(unit)
      this.puppets.set(unit, { turns: run.def.puppetTurns, enemy: run.enemy, rules: run.def.puppet, fromEmbrace: false })
      this.counts.puppetsFromHappiness++
      return
    }
    if ((run.turns -= 1) <= 0) this.happiness.delete(unit)
  }
}
