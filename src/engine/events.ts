import type { HitPart } from '../battle/battle'
import type { EnemyAttack } from '../enemy/profile'
import type { Modifier } from './modifiers'

export type UnitId = string

/**
 * Why an enemy's turn passed without an action. 'break-extended': a recovery hold kept it Weakness Broken (`Enemies.addRecoveryHold`,
 * Ruan Mei's Thanatoplum Rebloom).
 */
export type SkipReason = 'frozen' | 'sublimation' | 'break-extended' | 'charm-stun'

/** One ally an enemy attack could hit, with what one hit of each kind would deal to it (`enemyAttackPlanned`). */
export interface PlannedTarget {
  unit: UnitId
  /** Place in the line from the left (`CombatantInit.position`). */
  position: number
  aggro: number
  main: number
  adjacent: number
  mainExtra: number
  /** Redirect rules a hit on it goes through (`Party.activeRedirects`), in order; left out when none. */
  redirects?: { to: UnitId, share: number, factor: number }[]
}

/**
 * One ability use in the game's sense (local fork, 2026-12-11; DESIGN.md "Debuffs inflicted and ability uses"): the span from a unit's
 * skill use or inserted ability start to its settle, or one Technique's battle-entry effect. `kind`: 'action' an ally action
 * (`Battle.performAction`; `serial` is its `actionUsed.serial`), 'enemyAction' one enemy action (`enemyAction`), 'technique' one
 * Technique's effect on entering combat (`Battle.techniqueEntry`). `serial` is unique within a kind; the pair names the use.
 */
export interface AbilityUse {
  kind: 'action' | 'enemyAction' | 'technique'
  actor: UnitId
  serial: number
}

/** One turn of one unit. The same object is passed to turnStart, the turn handler and turnEnd. */
export interface TurnInfo {
  unit: UnitId
  /** Counts every turn taken by anyone in the battle, from 1. */
  serial: number
  /** Counts this unit's own turns, from 1. */
  index: number
  /** Elapsed action value when the turn happens. */
  at: number
  /** Cycle the turn falls in. The first cycle is 1. */
  cycle: number
  /** True for an extra turn (`Timeline.grantExtraTurn`): taken outside the gauge, right after an action. Absent otherwise. */
  extra?: true
}

/**
 * Every event the simulator can emit, with its payload.
 * Steps 5 and 6 add the kit-facing events from DESIGN.md here (attack, Ultimate, follow-up,
 * debuff applied, SP spent, HP lost, energy gained).
 */
export interface EngineEvents {
  battleStart: { at: number }
  cycleStart: { cycle: number, startsAt: number, endsAt: number }
  cycleEnd: { cycle: number, at: number }
  /** The unit's gauge is still 0 here; it refills right after this event, before the unit acts. */
  turnStart: TurnInfo
  turnEnd: TurnInfo
  /**
   * A turn of an enemy, summon, memosprite or battle event has run its body (its actions, if any); the Ultimate window after it comes
   * next, then `turnEnd` (`Battle.takeTurn`; local fork 2026-12-08). A turn may hold no action at all (Dan Heng PT's shield-only
   * Souldragon turn), so a listener that waits for "the turn's unit has acted" (Phainon's Ultimate window) also listens here. A
   * character's own turn has no such event: the windows after each of its actions follow its `actionUsed`.
   */
  turnActionsDone: TurnInfo
  unitAdded: { unit: UnitId, at: number }
  unitRemoved: { unit: UnitId, at: number }
  /** `Timeline.suspend`: the unit left the order but keeps its gauge. */
  unitSuspended: { unit: UnitId, at: number }
  /** `Timeline.resume`: the unit is back in the order with `gauge`. */
  unitResumed: { unit: UnitId, at: number, gauge: number }
  gaugeChanged: { unit: UnitId, before: number, after: number, cause: 'advance' | 'delay' }
  modifierApplied: { modifier: Modifier, previous: Modifier | undefined }
  modifierRemoved: { modifier: Modifier, reason: 'expired' | 'removed' | 'unitRemoved' }

  // ---- HP, shields, energy (src/battle/party.ts). Amounts are expected values and can be fractional.
  /**
   * HP actually lost, after shields. `cause` is 'damage' for a hit and 'consume' for HP a unit
   * spends itself. `source` is who caused it.
   */
  hpLost: { unit: UnitId, amount: number, cause: 'damage' | 'consume', source: UnitId }
  /** `amount` is HP actually restored; `overheal` is the part that did not fit under max HP. */
  healed: { unit: UnitId, amount: number, overheal: number, source: UnitId }
  /** `amount` is energy actually added, after Energy Regeneration Rate and the cap. */
  energyGained: { unit: UnitId, amount: number }
  /**
   * Energy a gain could not add because the bar was full (local fork, 2026-12-11; DESIGN.md "Energy overflow"): the gain after Energy
   * Regeneration Rate (or the fixed amount) minus what fit. Emitted after `energyGained` (or alone when nothing fit). Saber's "overflow
   * Energy" (trace Blessing of the Lake) stores it; nothing else reads it.
   */
  energyOverflow: { unit: UnitId, amount: number }
  /**
   * Skill points went up or down (`Battle.gainSkillPoints` / `spendSkillPoints`). `delta` is the change that actually
   * happened (a gain at the cap is 0), `requested` what was asked for. `by` is who recovered or consumed them: the caller's
   * `by`, else the actor of the action in progress, else undefined.
   */
  skillPointsChanged: {
    by: UnitId | undefined
    requested: number
    delta: number
    before: number
    after: number
    at: number
    /**
     * Set when the consumption was paid from a unit's own offset resource instead of the team's pool (`Battle.consumeSkillPointOffset`;
     * Sparxie's "Thrill", "considered as consuming Skill Points"): the resource's name. `delta` is then the amount consumed (negative) and
     * `before` / `after` are the team pool, unchanged. Listeners that count consumption see it as consumed Skill Points; listeners that
     * track the pool read `after`.
     */
    offset?: string
  }
  unitDowned: { unit: UnitId, at: number }
  /**
   * A knockdown guard (`Party.addKnockdownGuard`) held `unit` at `hp` instead of letting it be downed. `hpLost` for the
   * blow came just before it. `by` is the guard's id, `source` who caused the loss.
   */
  knockdownPrevented: { unit: UnitId, hp: number, by: string, source: UnitId }
  /**
   * A shield was applied or refreshed upward (`Party.setShield`): `amount` is the new value of the shield stored under `key`,
   * `previous` what that key held before (0 for a new one). `source` is who provided it (the shielded unit itself when the
   * caller did not say). Not emitted when a shield is removed, lowered, or set to the amount it already has.
   */
  shieldGranted: { unit: UnitId, key: string, amount: number, previous: number, source: UnitId }
  /**
   * Every `Party.setShield` call, also a removal or a lowering (`amount` 0 = removed): the value now stored under `key`. Shields worn
   * down by hits do not emit it. For src/battle/deathRisk.ts, which keeps its own shields per trial.
   */
  shieldChanged: { unit: UnitId, key: string, amount: number }
  /**
   * A memosprite's HP reached 0 (src/battle/party.ts). The battle removes it and then emits `memospriteRemoved`. It is NOT a
   * `unitDowned`: a memosprite is not a character, so it never fails the "no downed characters" objective.
   */
  memospriteDefeated: { unit: UnitId, at: number }
  /** An ally departed the field or came back (`Battle.setDeparted`: Phainon's transformation). */
  allyDeparted: { unit: UnitId, departed: boolean, at: number }
  /** A memosprite joined the field (`Battle.addMemosprite`). */
  memospriteAdded: { unit: UnitId, owner: UnitId, at: number }
  /** A memosprite left the field: its HP reached 0, its owner was downed, or its kit removed it. */
  memospriteRemoved: { unit: UnitId, owner: UnitId, reason: 'hp' | 'ownerDowned' | 'removed', at: number }
  /**
   * Damage moved from one ally to another by a redirect rule (`Party.addRedirect`; Fu Xuan's Matrix of Prescience).
   * `amount` is what `from` would have taken and `to` is given instead (before `to`'s shields). `source` is the attacker.
   */
  damageRedirected: { from: UnitId, to: UnitId, amount: number, source: UnitId }
  /**
   * A backup rule (`Party.addBackup`; Netherwing) made `by` bear HP loss that `unit` could not: `unit` was held at 1 HP, `excess`
   * is the part of the loss it did not take, `requested` is `excess` times the rule's multiplier, `lost` is what `by` actually
   * lost. `by`'s own `hpLost` event comes just before this one (source: the original cause), so listeners that only count
   * hpLost see both the covered unit's and the backup's loss.
   */
  hpBorne: { unit: UnitId, by: UnitId, excess: number, requested: number, lost: number, cause: 'damage' | 'consume', source: UnitId }

  // ---- ally actions (src/battle/battle.ts)
  /**
   * An ally finished a Basic ATK, Skill, Ultimate or follow-up. `debuffed` lists the enemies it put a
   * debuff on. `serial` numbers actions from 1.
   *
   * Two views of "who was hit" (DESIGN.md, K17):
   * - `enemiesHit` is the set of enemies the action COULD have hit: every enemy any part of it reaches,
   *   including every enemy a random-target part (a bounce, Lightning-Lord's hits) may land on. Use it where
   *   the set itself matters (candidates for a choice, "does any hit enemy carry X").
   * - `hitChance` is, per enemy of that set, the probability that the action hit it at least once. A
   *   single, blast or AoE part hits with probability 1. Each random hit lands on a given enemy with
   *   probability 1/N (a blast's splash also reaches the neighbours of the chosen enemy); an enemy missed by all
   *   random hits has probability the product of (1 - p) over the hits, and any deterministic hit makes it 1.
   *   `expectedEnemiesHit` is the sum of `hitChance`: use it for every effect that counts "per enemy hit".
   *   For 3 random single hits on 5 enemies it is 5 x (1 - (4/5)^3) = 2.44, while `enemiesHit` has all 5.
   */
  actionUsed: {
    actor: UnitId
    /**
     * Set when the actor is a memosprite: the member that owns it. The damage is priced as, and credited to, the owner
     * (`damageDealt.attacker` is the owner); `actor` is the memosprite so the log shows who acted.
     */
    owner?: UnitId
    action: string
    /** 'elationSkill': an Elation Skill used in an Aha Instant, or inserted (`Elation.useElationSkillNow`) (src/battle/elation.ts). */
    kind: 'basic' | 'skill' | 'ultimate' | 'followUp' | 'elationSkill'
    serial: number
    /** Action value when the action started (`timeline.now`). */
    at: number
    /** Cycle the action started in (the timeline's own count, which keeps counting past the battle's last cycle). */
    cycle: number
    /**
     * Damage booked while this action was the innermost one in progress: what resolved inside it, Break DMG included. Damage
     * a unit deals in reaction to this action (Tribbie's Additional DMG, listened for on `actionUsed`) is booked after the action
     * has ended and is added to it (K35), as is a reaction to that reaction; a follow-up the listener performs is its own action
     * with its own line. The log's damage plus `BattleResult.unattributedDamage` is the run's total. So this number can grow after
     * the event is emitted: read it from the log, not in a listener.
     */
    damage: number
    /** Team Skill Points when the action started and when it finished. */
    skillPointsBefore: number
    skillPointsAfter: number
    enemiesHit: UnitId[]
    hitChance: Record<UnitId, number>
    expectedEnemiesHit: number
    debuffed: UnitId[]
    /**
     * Per enemy of `debuffed`, the probability that at least one debuff landed on it during the action (K22), the way
     * `hitChance` is for hits: 1 for a deterministic application, the chance it landed there for a random-target one,
     * independent applications combined as 1 - the product of their misses. `debuffed` stays 'could have been debuffed'.
     * Break effects count as debuffs on the enemy while they last (K24) but are not recorded here: a break is not an
     * ability inflicting a debuff (the IN-GAME CHECK in `Battle.weaknessBreak`).
     */
    debuffChance: Record<UnitId, number>
    /**
     * Stages only: the primary target when the action started (`Battle.primary`, a policy rule's `enemy_target` included), so the
     * log says which enemy each action aimed at. Left out for an enemy profile (always the middle enemy, K3).
     */
    target?: UnitId
  }
  /**
   * One `Battle.attack` call has resolved (after its `damageDealt` events), with the parts it was given, read-only.
   * `damageDealt` is one event per enemy with the parts summed, so it cannot say how many hits an attack had; a
   * listener that counts hits (The Ashblazing Grand Duke) reads the parts here. Do not mutate them.
   */
  /**
   * An ally action is starting (`Battle.performAction`, before its body): for effects the game applies "before the skill is used"
   * (local fork, 2026-12-05: Apocalyptic Shadow's Finality's Axiom). `owner` as in `actionUsed`. Nothing has resolved yet.
   */
  actionStarted: { actor: UnitId, owner?: UnitId, action: string, kind: EngineEvents['actionUsed']['kind'], serial: number, at: number }
  /**
   * One `Battle.attack` call is about to price its hits (local fork, 2026-12-10): `enemies` are the enemies a deterministic part (single,
   * blast, AoE) reaches, `chance` the chance the attack happens at all (`AttackSpec.chance`, default 1). For effects the game applies
   * `OnBeforeHit` (Along the Passing Shore's Mirage Fizzle: framework review-acheron-1308-2026-12 #15), so the hit already sees them.
   * Enemies only a random-target part (a bounce) reaches are not listed: who they are is known only once the hits are shared out.
   */
  attackLanding: { attacker: UnitId, ability: string, enemies: UnitId[], chance: number }
  /** `dealtBy`: the memosprite that dealt it, when the attack names one (`AttackSpec.dealtBy`). */
  attackResolved: { attacker: UnitId, ability: string, parts: readonly HitPart[], dealtBy?: UnitId }
  /** One enemy's damage from one part of an attack. `scaling` is the ATK multiple that produced it. */
  damageDealt: {
    attacker: UnitId
    enemy: UnitId
    ability: string
    scaling: number
    damage: number
    /**
     * Set only for a flat amount of damage (`Battle.dealFlatDamage`), which the kernel did not price: 'TRUE' for True DMG.
     * Absent for everything the kernel priced. A tally of "non-True DMG" skips `kind === 'TRUE'`.
     * 'DOT' (local fork, 2026-12-11): a damage-over-time tick (`Battle.dealDot`), kernel-priced but not a hit, so what reacts to
     * an enemy being hit (retaliation, counters, hit tallies: `kind === undefined`) skips it.
     */
    kind?: 'TRUE' | 'FLAT' | 'DOT'
    /**
     * The probability that the enemy was hit at least once by the attack call this event belongs to (K17): 1 for a
     * single, blast or AoE part or for Break DMG, below 1 for an enemy only random-target parts reach, and 0 for an
     * enemy reached only by Additional DMG that rides on hits dealt elsewhere. Effects that react to "the wearer hit an
     * enemy" apply at this chance (Along the Passing Shore's Mirage Fizzle).
     */
    chance: number
    /** Set when some of the hits priced here are Elation DMG (an attack that "deals Elation DMG" to this enemy; `TallyState`). */
    elation?: true
    at: number
    cycle: number
  }
  /**
   * One enemy's HP after an ally's damage (`Battle.recordDamage`: a kernel-priced attack, Break DMG, `dealFlatDamage`), emitted right
   * after that damage's `damageDealt`: one event per enemy per `Battle.attack` call, with the parts summed. Only for an enemy whose
   * profile has HP. `before` / `after` are its current HP around the damage (an enemy profile's HP goes below 0; a stage enemy's stops at
   * what its rules leave, and a defeated one's does not change), `maxHp` its Max HP then. `attacker` is the member credited (a
   * memosprite's hit is its owner's). Not emitted for HP an enemy loses without an ally's damage (a mode's or a mechanic's HP loss).
   * For effects on an HP threshold ("an ally's attack causes an enemy's HP percentage to fall to 50% or lower"): `hpFellTo`.
   */
  enemyHpChanged: { enemy: UnitId, attacker: UnitId, ability: string, before: number, after: number, maxHp: number, at: number }

  // ---- enemy turns (src/battle/enemies.ts)
  enemyAttack: { enemy: UnitId, attack: string }
  /** Any enemy action, with or without damage (`enemyAttack` is only for one that targets allies); before it resolves. */
  enemyAction: { enemy: UnitId, attack: string }
  /**
   * The enemy's turn came and it did not act: Freeze, a kit's `Enemies.skipNextTurn` (Anaxa's Sublimation), or a recovery hold
   * (`Enemies.addRecoveryHold`: Ruan Mei's Thanatoplum Rebloom).
   */
  enemyTurnSkipped: { enemy: UnitId, reason: SkipReason }

  // ---- toughness (src/battle/enemies.ts, src/battle/battle.ts; DESIGN.md K7 and K7b)
  /**
   * An attack took the last of an enemy's toughness. Emitted after the Break DMG has been dealt and the
   * delays and element effect applied. `element` is the breaker's element.
   */
  weaknessBroken: { enemy: UnitId, attacker: UnitId, element: string, at: number, cycle: number }
  /** The bar refilled at the start of the enemy's turn and the broken state ended. */
  toughnessRecovered: { enemy: UnitId, at: number }
  /**
   * A Toughness layer that was not the last emptied (`EnemySpec.toughnessLayers`): the next one, full, took its place; no break.
   * `layersLeft` counts the new one. By an ally's attack the battle deals that attacker's Break DMG right after (src/battle/battle.ts).
   * `by`: the enemy whose own Toughness reduction emptied it (`Enemies.reduceToughness`); src/battle/enemyMechanics.ts deals that
   * enemy's own Break DMG (`EnemySpec.ownBreak`) at once.
   */
  toughnessLayerDepleted: { enemy: UnitId, layersLeft: number, at: number, by?: UnitId }
  /**
   * One ally's share of an enemy attack. `hits` is the expected number of times it was hit:
   * for a single-target attack that is its chance of being the target. `targeted`: the chance that the attack has it among its
   * targets at all (hit at least once): `min(1, hits)` for every shape but a bounce, where k hits at its share s give
   * 1 - (1 - s)^k (an effect "when targeted by an ability", once per ability: Phainon's Coreflame, framework review PH-R17). Optional
   * so a test may emit the event by hand; read it as `targeted ?? Math.min(1, hits)`. `lost`: the HP the ally itself lost to it, after
   * its shields (`Party.takeDamage`; 0 when a shield took it all, or for a downed ally). An effect "when it loses HP" reads it
   * (Evernight's Talent, framework review EV #7). Optional so a test may emit the event by hand; read it as `lost ?? damage`.
   */
  allyHit: { unit: UnitId, enemy: UnitId, attack: string, hits: number, damage: number, targeted?: number, lost?: number }
  /**
   * An enemy attack is about to be applied (src/battle/enemies.ts `act`), before the expected-value shares are dealt: the attack and,
   * for each ally that could be hit (standing and targetable, left to right), its aggro and what ONE hit of each kind would deal to
   * it after its DEF, damage reductions and the enemy's DMG dealt (`main`: a single-target, bounce, AoE or blast-main hit;
   * `adjacent`: a blast's adjacent hit; `mainExtra`: the extra an AoE's main target takes, `EnemyAttack.mainMultiplier`). `forced`:
   * the ally a forced target (taunt) makes it aim at. Lets a reader draw the real targets (src/battle/deathRisk.ts). `enemyAttackDone`
   * follows once the attack's hits are applied; HP lost in between is this attack's.
   */
  enemyAttackPlanned: { enemy: UnitId, attack: EnemyAttack, at: number, forced?: UnitId, allies: PlannedTarget[] }
  enemyAttackDone: { enemy: UnitId, attack: string }

  // ---- stages (src/battle/enemies.ts `settle`; never emitted for an enemy profile, whose enemies never die)
  /** A stage enemy reached 0 HP and left the field (after the action that defeated it). */
  /** `forced`: not by damage (it left with its summoner, its summoner changed phase, a mode's rule). */
  /**
   * `killer`: the character whose hit took it to 0 HP (`memosprite` when it was that character's memosprite's hit); absent for a
   * forced defeat or HP lost without an attacker (a mode's or a mechanic's HP loss).
   */
  enemyDefeated: { enemy: UnitId, wave: number, at: number, cycle: number, forced?: true, killer?: { unit: UnitId, memosprite: boolean } }
  /** A barrier (src/stage/interactions.ts `Barrier`) came up on an enemy after an action, or is gone. */
  enemyBarrier: { enemy: UnitId, up: boolean, at: number }
  /**
   * A charge state (src/stage/interactions.ts `ChargeState`) changed: charging (its gauge starts at 0), active (the gauge was full:
   * protections gone, the counter runs) or spent (the state ended in a Weakness Break).
   */
  enemyChargeState: { enemy: UnitId, state: 'charging' | 'active' | 'spent', at: number }
  /** A Voracity-Corroded enemy took its first fatal hit and revived with `maxHp` (`CORROSION_RULES`). */
  enemyRevived: { enemy: UnitId, maxHp: number, at: number }
  /**
   * A multi-phase enemy whose HP reached 0 before its last phase entered phase `phase` (from 2) with `maxHp`, at full HP
   * (`EnemySpec.phases`). Not a defeat: no `enemyDefeated`.
   */
  enemyPhaseChanged: { enemy: UnitId, phase: number, maxHp: number, at: number }
  /**
   * The debuffs on `enemy` were dispelled (a phase change whose `enter` dispels, `EnemyPhase`). The battle removes its debuff
   * modifiers itself; a kit that keeps a debuff as its own state (Anaxa's Weakness implants) drops it here (local fork, 2026-12-09).
   */
  enemyDebuffsDispelled: { enemy: UnitId, at: number }
  /** Every enemy of the wave is defeated. */
  waveCleared: { wave: number, at: number, cycle: number }
  /** The next wave appeared, with full action gauges. `wave` counts from 1. */
  waveStarted: { wave: number, enemies: UnitId[], at: number }
  /** The last wave is cleared: the battle ends after the turn in progress. */
  stageCleared: { at: number, cycle: number }
  /**
   * A stage's `Enemies.settle` pass is over (after every top-level action and every turn): every enemy at 0 HP has been defeated or
   * brought back, and the next wave, a mode's reinforcements or a boss's next phase are on the field. `standing`: the enemies on the
   * field now. For an effect that waits until "attackable enemy targets appear" (Silver Wolf LV.999's Enhanced Basic ATK continuation,
   * her Zone's Top Loot Box held for a new target). Not emitted for an enemy profile. Never nested: a listener whose effect needs another
   * settle (damage it deals) gets the event again after this one, once that pass is done.
   */
  fieldSettled: { at: number, standing: number }
  /**
   * An ally's Technique hit at the start of a wave (`Battle.techniqueAttack`): an attack outside any action (no `actionUsed`), the
   * game's `DamageByAttackProperty` with AttackType Maze from an `OnEnterBattle` callback. For kits that react to a teammate's attack
   * whatever it is (Archer's Talent). `wave` counts from 1.
   */
  techniqueAttack: { attacker: UnitId, wave: number, at: number }

  // ---- debuffs inflicted (src/battle/battle.ts; local fork, 2026-12-11, DESIGN.md "Debuffs inflicted and ability uses")
  /**
   * `Battle.applyDebuff` / `applyRandomDebuff` put a debuff on `enemy` (a modifier `id`, from `source`), inside or outside an action.
   * `chance`: the probability it landed (K22; one draw of `applyRandomDebuff` counts once, at its landing chance). `use`: the innermost
   * ability use in progress (an ally action, an enemy action, a Technique's battle entry); left out when the debuff came outside every
   * one (a wave's entry, a turn start). A Weakness Break's Entanglement / Imprisonment / Freeze go through `applyDebuff` and are
   * reported (`Battle.weaknessBreak`); modifiers a kit applies directly with `debuff: true` are not.
   */
  debuffInflicted: { enemy: UnitId, id: string, source: UnitId, chance: number, use?: AbilityUse, at: number }
  /**
   * An enemy action or a Technique's battle entry has ended (an ally action ends with `actionUsed`, which carries the same two fields).
   * `debuffed` / `debuffChance`: as in `actionUsed`, the debuffs inflicted during this use (not inside an ally action nested in it).
   */
  abilityUseEnded: { use: AbilityUse, debuffed: UnitId[], debuffChance: Record<UnitId, number>, at: number }

  // ---- the Elation path (src/battle/elation.ts, docs/elation.md). Never emitted for a team that gains no Punchline.
  /**
   * The team's shared Punchline pool changed. `delta` is the change (an expected value, may be fractional); `reason` is 'gain'
   * (`Elation.gainPunchline`), 'consume' (a natural Aha turn spending the whole pool) or 'lose' (`Elation.losePunchline`, an effect
   * that takes Punchline away). `source` is who gained or removed them, when known. `chance` is the chance that the change happened
   * at all (1 unless a kit gains Punchline from an effect that only may have occurred: `Elation.gainPunchline`'s `chance`); a rule
   * that counts gain events (not amounts) counts this one as `chance` of an event.
   */
  punchlineChanged: { delta: number, before: number, after: number, reason: 'gain' | 'consume' | 'lose', source: UnitId | undefined, chance: number, at: number }
  /**
   * Aha's turn began an Aha Instant. `kind` 'natural' is Aha's own turn on the action bar (the pool is taken into account and consumed
   * after); 'extra' an extra turn granted with a fixed Punchline amount (`fixedPunchline`), which consumes nothing. `participants` are
   * the members that will use their Elation Skill, in order. `punchline` is the amount taken into account at the start.
   */
  ahaInstantStarted: {
    serial: number
    kind: 'natural' | 'extra'
    fixedPunchline: number | undefined
    source: string | undefined
    participants: string[]
    punchline: number
    at: number
  }
  /**
   * A member is using its Elation Skill inside the Aha Instant `instant`: emitted inside its action, before any of its damage. With
   * `insertedBy`, the skill is not part of an Aha Instant but used at once because of that unit's ability (`Elation.useElationSkillNow`,
   * the Elation Trailblazer's Ultimate); `instant` then numbers that insert in the same series.
   */
  elationSkillStarted: { member: string, instant: number, insertedBy?: string, at: number }
  /**
   * An ability in progress (action `serial`, by `actor`) is aimed at the ally `target` (`Battle.targetAlly`): "uses Skill or Ultimate on
   * one ally character" (Elation Brimming With Blessings). Every registered kit's Skill or Ultimate on one ally calls it (review EMC-R1:
   * Trailblazer (Elation), Pearl, Sparkle, Sunday, Bronya, Dan Heng • Permansor Terrae, Robin • Summeretto).
   */
  allyTargeted: { actor: UnitId, target: UnitId, serial: number, at: number }
  /**
   * The Aha Instant ended. `punchline` is the amount the participants' Certified Banger was granted for (the pool at the end for a
   * natural turn, else the fixed amount). For a natural turn the pool has already been consumed and refilled by then.
   */
  ahaInstantEnded: {
    serial: number
    kind: 'natural' | 'extra'
    fixedPunchline: number | undefined
    source: string | undefined
    participants: string[]
    punchline: number
    at: number
  }
  /**
   * Aha used "Let There Be Laughter" (its turn with no Elation Skill user and no stage Elation Skill; not an Aha Instant: no
   * `ahaInstantStarted` / `ahaInstantEnded`). `punchline` is the amount its hits took into account; `enemyDamage` the expected DMG dealt
   * to each enemy and `allyEnergy` the expected Energy each ally character gained (after its Energy Regeneration Rate and cap).
   */
  letThereBeLaughter: {
    kind: 'natural' | 'extra'
    source: string | undefined
    punchline: number
    enemyDamage: Record<string, number>
    allyEnergy: Record<string, number>
    at: number
  }
  /** A member gained a Certified Banger state (`Elation.grantCertifiedBanger`): `points` on the state `id`, for `turns` (undefined: indefinite). */
  certifiedBangerGained: { member: string, id: string, points: number, turns: number | undefined, source: UnitId, at: number }
}

/**
 * Whether an `enemyHpChanged` took the enemy's HP from above `ratio` of its Max HP to `ratio` or lower ("causes an enemy's HP
 * percentage to fall to 50% or lower"). A change that starts at or below the threshold is not a fall to it, so an enemy re-arms only by
 * being above the threshold again (healed, a new phase at full HP). A defeating hit from above counts.
 */
export function hpFellTo(change: EngineEvents['enemyHpChanged'], ratio: number): boolean {
  const line = ratio * change.maxHp
  return change.before > line && change.after <= line
}

export type Handler<P> = (payload: P) => void
export type Unsubscribe = () => void

interface Subscription {
  handler: Handler<never>
  priority: number
  seq: number
  active: boolean
}

/**
 * Synchronous publish/subscribe with a fixed, reproducible call order: higher priority first, then
 * the order the handlers subscribed in. A handler that emits another event has that event fully
 * delivered before the outer delivery continues.
 */
export class EventBus<E extends object> {
  private readonly subs = new Map<keyof E, Subscription[]>()
  private seq = 0

  on<K extends keyof E>(type: K, handler: Handler<E[K]>, options: { priority?: number } = {}): Unsubscribe {
    const sub: Subscription = {
      handler: handler as Handler<never>,
      priority: options.priority ?? 0,
      seq: this.seq++,
      active: true,
    }
    const list = this.subs.get(type) ?? []
    list.push(sub)
    list.sort((a, b) => b.priority - a.priority || a.seq - b.seq)
    this.subs.set(type, list)

    return () => {
      sub.active = false
      const current = this.subs.get(type)
      if (current) this.subs.set(type, current.filter((s) => s !== sub))
    }
  }

  /** Whether anything listens to `type` (so an emitter can skip building a payload nobody reads). */
  listened<K extends keyof E>(type: K): boolean {
    return (this.subs.get(type)?.length ?? 0) > 0
  }

  emit<K extends keyof E>(type: K, payload: E[K]): void {
    const list = this.subs.get(type)
    if (!list) return
    // Iterate a copy: handlers added during delivery start with the next emit, and handlers
    // removed during delivery are skipped.
    for (const sub of [...list]) {
      if (sub.active) (sub.handler as Handler<E[K]>)(payload)
    }
  }
}
