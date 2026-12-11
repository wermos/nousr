import type { TurnInfo, UnitId } from '../engine/events'
import type { Battle, Member } from './battle'
import { elationBasicLevelDamage, punchlineFactor } from './elationLevels'

/**
 * The Elation path's shared mechanic (docs/elation.md): the team's Punchline pool, Aha as a battle-event unit with its Aha
 * Instants, the Elation Skills used in them, and Certified Banger. One instance per battle, `Battle.elation`; kits of Elation
 * characters register their Elation Skill here and read Punchline and Certified Banger from here. Nothing here prices damage: an
 * Elation Skill is the kit's own `battle.attack` on the kernel's ELATION_SKILL hits, with the Punchline amount the kit passes to
 * Fribbels as a conditional (`punchlineTakenIntoAccount`, `certifiedBanger`).
 *
 * Sources. The game's own text (TextMapEN, 4.7.0; `.gamedata/TextMapEN.json`):
 * - Aha: "When taking action, triggers an Aha Instant and causes units capable of using Elation Skills to each use their Elation Skill
 *   1 time. If there are no units capable of using Elation Skills when Aha takes action, Aha will use 'Let There Be Laughter.' The Aha
 *   Instant lasts until the final Elation Skill finishes this time. When the Aha Instant ends, participating characters gain the
 *   'Certified Banger' state for the Punchline points taken into account this time, lasting for 2 turns. After Aha takes action, all
 *   Punchlines will be consumed." (key 1412695862979858577)
 * - "Punchline is shared by the whole team." (8389201339365092983) "After gaining Punchline, Aha is added to the action bar. Aha's SPD
 *   increases based on the number of Elation characters present. After Aha's turn, all Punchline stacks are consumed." (10594060111712304466)
 * - "At the start of battle, gains a certain number of Punchlines based on the number of Elation characters present." and "After Aha
 *   takes action, gains a certain amount of Punchline based on the number of Elation characters present." (tutorial lines)
 * - Certified Banger: "Punchline points taken into account for multiple 'Certified Banger' states are combined for the calculation. The
 *   duration of each 'Certified Banger' state is tracked independently." (11698072079872326089) "When combat starts or Aha Instant
 *   ends, Elation characters enter the 'Certified Banger' state" (3260130445892077511). "The Participant ID determines the order in
 *   which Elation Skills are used during the Aha Instant. The lower the Participant ID, the earlier" (323820147500718317).
 * The numbers the text leaves out come from the HSR fandom wiki pages "Aha Instant", "Punchline" and "Certified Banger" (as scraped in
 * tools/FiniteHSR/hsr-data/data/combat_mechanics.json; facts only, no code): Aha's SPD = 80 + SPD of the fastest Elation ally / 5 +
 * second / 10 + third / 20 + fourth / 40; the team gains 1 Punchline per Elation character at battle start and after every Aha turn
 * (natural or extra; only a natural turn consumes the pool first; the text, TextMap 6372320562691139826); every Elation character gains 20 Certified Banger when entering battle; extra turns granted to Aha use a fixed amount and do
 * not clear the pool; Ultimates and extra turns activated during an Aha Instant are queued after all its Elation Skills. Each of these
 * is an IN-GAME CHECK (constants below). Fribbels prices one Elation hit and takes the Punchline count as a conditional; it has no
 * pool, no Aha and no Certified Banger timing ("Not modeled: ... Aha Instant base SPD", AeonAha.ts).
 *
 * The model:
 * - Punchline is one team pool (`punchline`), an expected value. `gainPunchline` adds to it, puts Aha on the action bar the first
 *   time (full gauge), and counts the total ever gained (`accumulatedPunchline`, for Ever-Glorious Magical Girl).
 * - Aha is a battle-event unit (`AHA_ID`) on the timeline, not an ally: no HP, no aggro, never targeted, run by this module. Its SPD is
 *   `ahaSpd()`, live (the timeline reads it every time). It acts on its own turns ("natural" Aha Instants) and on extra turns granted
 *   with a fixed Punchline amount (`grantAhaExtraTurn`: Yao Guang's Ultimate, the period's cycle start). The battle opens the
 *   Ultimate window before and after its turn, never inside it.
 * - An Aha Instant: every Elation character on the field with a registered Elation Skill (`registerElationSkill`) and able to use it
 *   is a participant, ordered by Participant ID (`PARTICIPANT_ID`, from the game data; ties in party order). Each uses its skill once, as an action of kind
 *   'elationSkill' (`actionUsed`) that begins with `elationSkillStarted`. During it, `punchlineTakenIntoAccount()` is the live pool on a
 *   natural turn (it may grow during the Instant) and the fixed amount on an extra turn. At the end: the amount taken into account
 *   (the pool at the end, or the fixed amount) becomes a new Certified Banger state on each participant (2 turns, plus the member's
 *   duration bonus), then on a natural turn the pool is consumed to 0 and refilled with 1 per Elation character. Then
 *   `ahaInstantEnded`.
 * - Certified Banger is per character: a sum of independent states, each a modifier on the character (`CB_MODIFIER_PREFIX`) whose
 *   `stacks` are its points, counted down on the holder's own turn ends (the state given during the holder's own turn does not count
 *   that turn: the engine's rule). `certifiedBanger(member)` is the sum; a kit passes it to Fribbels as the Punchline count of the hits
 *   its Certified Banger state produces. A kit with its own kind of Certified Banger (Pearl's, indefinite and capped) keeps one named
 *   state with `grantCertifiedBanger(..., { id, indefinite: true })` and replaces or removes it.
 * - Battle start (`Battle.run`, before the kits' `onBattleStart`): for a team with an Elation character, each Elation character gets a
 *   20-point state and the team gains 1 Punchline per Elation character. A team with none: nothing at all, so its results are unchanged.
 *
 * - "Let There Be Laughter" (local fork, 2026-12-09; framework ledger, hoolay-gaps rows): Aha's turn with no participant and no stage
 *   Elation Skill (a team with no Elation character in a period that gives it Punchline: MoC "Survival of the Fittest"; or every
 *   Elation character downed). From the game data (`LAUGHTER`): BattleEventAbility_Elation_00_Skill41_Phase2 (StageAbility_Elation.json)
 *   loops 10 times; each loop picks, with odds 0.5 / 0.5 (BattleEventSkillConfig 7000103 params 2 and 3), a uniformly random ally
 *   (AllLightTeam, `Bounce_SelectTarget`: HP > 0) hit for a fixed 1 Quantum DMG plus `ModifySPNew` 2 (param 4) Energy, or a random
 *   enemy hit for Quantum Elation DMG at 300% (param 1, `ByElationDamage`). It is not an Aha Instant (Skill03_Entry with no participant
 *   inserts skill index 2 with no StartElationTime): no `ahaInstantStarted` / `ahaInstantEnded`, no Certified Banger; the event
 *   `letThereBeLaughter` instead. After it, a natural turn consumes the pool, and the team gains 1 Punchline per Elation character.
 *   Expected values: each enemy takes 5 / n of the 300% hits (n enemies on the field), each ally unit alive 5 / m of the ally hits.
 *   One hit: ElationBasicLevelDamage at Aha's level x 3 x Punchline factor x DEF x RES x (1 + DMG taken) x 0.9 while unbroken
 *   (`laughterHit`). READING (framework assumptions): Aha's level is the stage's (the target enemy's level here): base 9398.516 at
 *   level 95, DEF 0.5; it reproduces the game's 18,551 (P 20, 32% DMG taken), 21,924 (P 35, 32%), 15,740 (P 20, 12%) and 62,520 (3
 *   hits, P 30, 32%) to the unit. The DMG-taken, DEF and RES debuffs on the enemy are the ones kits register (`Battle.enemyDebuffs`:
 *   Sparkle's Figment, Rin Tohsaka's Ultimate, The Finale of a Lie's Umbra Devourer); any other source is left out (under-priced).
 *   READINGS (IN-GAME CHECK): the 2 Energy is scaled by Energy Regeneration Rate; a memosprite hit gives its owner the Energy (KE2).
 *
 * NOT MODELLED:
 * - Dispelling Crowd Control from Elation characters at the start of an Instant: allies are never crowd-controlled in NouSR.
 * - Wave changes, kills, and enemies entering mid-Instant are only partly modelled: with an enemy profile nothing dies (DESIGN.md S6); in a
 *   stage run each Elation Skill is its own action, so enemies it defeats are settled before the next one, and an Instant that
 *   clears a wave goes on against the next wave.
 * - Aeon Aha (1511, src/kits/aeonAha.ts): the kit gives Fribbels "Faces of Elation" (the ascension of every Elation kit's Innate Trace)
 *   while she holds it; the kit-side halves of the other Elation kits' Innate Traces are not modelled (her kit's header).
 *
 * Aha's base SPD (local fork, 2026-12-11): `AHA_BASE_SPD` unless a global passive sets it (`setAhaBaseSpd`: Aeon Aha's "Aha Instant
 * Incoming", src/battle/globalPassives.ts, makes it her own BaseSpeed).
 */

/** Aha's timeline unit id. A dotted id, so no scenario member key (a slug) can collide with it. */
export const AHA_ID = 'elation.aha'

/**
 * Participant ID per character: the order of Elation Skills in an Aha Instant ("The lower the Participant ID, the earlier",
 * 323820147500718317). It is fixed per character, not the lineup: the `PriorityValue` of the character's Elation Skill (skill id
 * <character>20) in the game data's ExcelOutput/ElationSkill.json (DimbreathBot/TurnBasedGameData @ 957e082; fetched by
 * tools/gamedata/fetch.mjs). Silver Wolf LV.999's 999 puts her last. A character missing here goes after those listed; ties keep
 * lineup order.
 */
export const PARTICIPANT_ID: Readonly<Record<string, number>> = {
  '1501': 144, // Sparxie
  '1502': 116, // Yao Guang
  '1503': 104, // Pearl
  '1505': 146,
  '1506': 999, // Silver Wolf LV.999 (150620 and 150621)
  // Aeon Aha (151120 has no PriorityValue): her Elation Skill "is always used last" in an Aha Instant (her kit's text). After every
  // listed id and every unlisted one (src/kits/aeonAha.ts).
  '1511': 100_000,
  '1513': 156,
  '8009': 120, // Trailblazer (Elation)
  '8010': 120,
}
const UNLISTED_PARTICIPANT_ID = 10_000

/** Aha's SPD with no Elation character (wiki "Aha Instant"). IN-GAME CHECK. */
export const AHA_BASE_SPD = 80
/** Shares of the 1st to 4th fastest Elation character's SPD added to Aha's (wiki: /5, /10, /20, /40). IN-GAME CHECK. */
export const AHA_SPD_SHARES: readonly number[] = [1 / 5, 1 / 10, 1 / 20, 1 / 40]
/** Punchline per Elation character at battle start and after every Aha turn (TextMap 6372320562691139826; the amount from the wiki "Punchline"). IN-GAME CHECK. */
export const PUNCHLINE_PER_ELATION_CHARACTER = 1
/** Certified Banger every Elation character has on entering battle (wiki "Certified Banger"). IN-GAME CHECK: its 2 turns. */
export const START_CERTIFIED_BANGER = 20
/** "lasting for 2 turns", counted on the holder's own turn ends. IN-GAME CHECK: turn ends, not turn starts. */
export const CERTIFIED_BANGER_TURNS = 2
/**
 * "Let There Be Laughter" from the game data (see the header): BattleEventSkillConfig 7000103 ParamList [0.02, 3, 0.5, 0.5, 2] and the
 * loop count of BattleEventAbility_Elation_00_Skill41_Phase2.
 */
export const LAUGHTER = {
  hits: 10,
  /** Odds of an ally hit and of an enemy hit (params 2 and 3). */
  allyOdds: 0.5,
  enemyOdds: 0.5,
  /** ElationDamagePercentage of an enemy hit (param 1). */
  multiple: 3,
  /** An ally hit's fixed DMG (DamageValue 1) and Energy (ModifySPNew, param 4). */
  allyDamage: 1,
  allyEnergy: 2,
  element: 'Quantum',
} as const

/** One "Let There Be Laughter" hit on one enemy: the DMG before the share of hits it gets. */
export function laughterHit(o: {
  /** Aha's level (READING: the stage's). */
  attackerLevel: number
  enemyLevel: number
  punchline: number
  /** The enemy's Quantum RES before reductions (0 when weak to Quantum). */
  res: number
  vulnerability: number
  defReduction: number
  resReduction: number
  broken: boolean
}): number {
  const def = (o.attackerLevel + 20) / ((o.enemyLevel + 20) * Math.max(0, 1 - o.defReduction) + o.attackerLevel + 20)
  const res = 1 - Math.min(0.9, Math.max(-1, o.res - o.resReduction))
  return elationBasicLevelDamage(o.attackerLevel) * LAUGHTER.multiple * punchlineFactor(o.punchline) * def * res * (1 + o.vulnerability) *
    (o.broken ? 1 : 0.9)
}

/** Modifier id prefix of Certified Banger states. */
export const CB_MODIFIER_PREFIX = 'elation.cb.'

/** An Elation Skill a kit registers (`Elation.registerElationSkill`). */
export interface ElationSkillSpec {
  /** The action's name in the log. Default 'elation_skill'. */
  name?: string
  /** Whether the member can use it in this Instant (e.g. an enhanced form). Default: always, while the member is on the field. */
  canUse?(instant: AhaInstant): boolean
  /**
   * The skill's body: its attacks, Punchline gains, resources. Runs inside `battle.performAction(member, name, 'elationSkill', ...)`;
   * prices with `punchlineTakenIntoAccount()` read from the kit's `attackerState` (the ELATION_SKILL hits' `punchlineStacks`).
   */
  use(instant: AhaInstant): void
}

/**
 * A stage's own Elation Skill (local fork, 2026-12-08): a battle event's Elation Skill that the stage adds to every Aha Instant (Pure
 * Fiction's Concordant Truce, battle event 30505). Not a member: no action, no Certified Banger, not in `AhaInstant.participants`.
 */
export interface StageElationSkill {
  /** Its name, for messages. */
  name: string
  /**
   * Its Participant ID: the `PriorityValue` of its ElationSkill row, compared with `PARTICIPANT_ID`. A character with the same value goes
   * first (READING: no tie is known in the data).
   */
  priority: number
  /** Its body, at its turn in the Instant; reads the live Punchline from `Elation.punchlineTakenIntoAccount()`. */
  use(instant: AhaInstant): void
}

/** The Aha Instant in progress. */
export interface AhaInstant {
  /** Numbers Instants from 1. */
  serial: number
  /**
   * 'natural': Aha's own turn on the bar; 'extra': an extra turn with a fixed Punchline amount; 'insert': not an Aha Instant at all but
   * one Elation Skill an ability makes a member use at once with a fixed amount (`useElationSkillNow`: the Elation Trailblazer's
   * Ultimate). An 'insert' has one participant, emits no `ahaInstantStarted` / `ahaInstantEnded`, grants no Certified Banger and
   * neither consumes nor refills the pool.
   */
  kind: 'natural' | 'extra' | 'insert'
  /** The fixed amount taken into account on an extra turn or an insert; undefined on a natural one. */
  fixedPunchline: number | undefined
  /** Who granted the extra turn or the insert (a member key, or e.g. 'period'); undefined on a natural one. */
  source: string | undefined
  /** The members using their Elation Skill in it, in order. */
  participants: string[]
  /** The member whose Elation Skill is being used now, if any. */
  current: string | undefined
}

export interface CertifiedBangerOptions {
  /** Turns the state lasts, counted on the holder's turn ends. Default `CERTIFIED_BANGER_TURNS` plus the member's duration bonus. */
  turns?: number
  /** No duration: the state stays until replaced or removed (Pearl's own Certified Banger). */
  indefinite?: boolean
  /**
   * A name for the state. A new grant with the same id replaces the old state (points and duration); without one every grant is a new,
   * independent state, as the text has it.
   */
  id?: string
  /** Who gave it. Default the holder. */
  source?: UnitId
}

export class Elation {
  private pool = 0
  private gained = 0
  private ahaShown = false
  private instantInProgress: AhaInstant | undefined
  private instantSerial = 0
  private cbSerial = 0
  private started = false
  private readonly skills = new Map<string, ElationSkillSpec>()
  private readonly durationBonus = new Map<string, number>()
  /**
   * A stage's own Elation Skill that takes part in every Aha Instant (Pure Fiction's "Concordant Truce", src/modes/pureFiction.ts).
   * It takes its turn in the Instant by its Participant ID like a character's (`StageElationSkill.priority`), and the enemies it
   * defeats are settled right after it, as after a character's Elation Skill. When set, an Instant with no character participant is
   * not "Let There Be Laughter".
   */
  stageElationSkill: StageElationSkill | undefined
  /** Fixed Punchline amounts of the extra turns granted to Aha and not yet taken, in order. */
  private readonly pendingExtra: { fixedPunchline: number, source: string }[] = []
  /** Aha's base SPD now (`setAhaBaseSpd`); `AHA_BASE_SPD` by default. */
  private baseSpdOf: () => number = () => AHA_BASE_SPD

  constructor(private readonly battle: Battle) {
    battle.addBattleEvent({
      id: AHA_ID,
      baseSpd: AHA_BASE_SPD,
      baseSpdFn: () => this.ahaSpd(),
      onTimeline: false,
      takeTurn: (turn) => this.ahaTurn(turn),
    })
  }

  // ---------------------------------------------------------------- Elation characters

  /** The Elation-path characters on the field (not downed), in party order. */
  elationCharacters(): Member[] {
    return this.battle.members.filter((m) => m.kit.path === 'Elation' && !this.battle.party.get(m.key).downed)
  }

  /** How many Elation-path characters are on the field: "the number of Elation characters" of the texts. */
  elationCount(): number {
    return this.elationCharacters().length
  }

  /** Whether the team has any Elation-path character at all (downed or not). */
  get teamHasElation(): boolean {
    return this.battle.members.some((m) => m.kit.path === 'Elation')
  }

  // ---------------------------------------------------------------- Punchline

  /** The team's Punchline now ("Punchline currently owned"). */
  get punchline(): number {
    return this.pool
  }

  /** Every Punchline the team has gained in the battle (gains only; consumption does not lower it). */
  get accumulatedPunchline(): number {
    return this.gained
  }

  /**
   * The Punchline an Elation hit takes into account now: the fixed amount during an extra Aha turn, else the live pool (during a
   * natural Instant too, where it can grow). For the `punchlineStacks` a kit passes the kernel for its Elation Skill.
   */
  punchlineTakenIntoAccount(): number {
    const instant = this.instantInProgress
    if (instant?.fixedPunchline !== undefined) return instant.fixedPunchline
    return this.pool
  }

  /**
   * The team gains `n` Punchline (n may be fractional: an expected value). Puts Aha on the action bar if it was not.
   * `chance` (default 1): the chance that the gain happened at all, for an effect that only may have occurred (Silver Wolf LV.999's
   * Funky Munch Bean box: `n` is then 3 x that chance). It travels on `punchlineChanged`, so that a rule counting gain EVENTS (Pure
   * Fiction's Grit, "+2 each time Punchline is gained") counts this one as `chance` of an event, not a whole one (local fork
   * 2026-12-09, framework job elation-pf-n1). A gain that surely happened with an expected amount (Sparxie's gifts) keeps 1.
   */
  gainPunchline(n: number, source?: UnitId, chance = 1): void {
    if (!(n >= 0)) throw new Error(`gainPunchline needs a non-negative amount, got ${n}`)
    if (!(chance > 0 && chance <= 1 + 1e-12)) throw new Error(`gainPunchline needs a chance in (0, 1], got ${chance}`)
    if (n === 0) return
    const before = this.pool
    this.pool += n
    this.gained += n
    this.emit(before, 'gain', source, Math.min(1, chance))
    this.showAha()
  }

  /** Takes up to `n` Punchline away (never below 0): an effect that removes Punchline it gave (Pearl's extra turn). */
  losePunchline(n: number, source?: UnitId): void {
    if (!(n >= 0)) throw new Error(`losePunchline needs a non-negative amount, got ${n}`)
    const before = this.pool
    this.pool = Math.max(0, this.pool - n)
    if (this.pool !== before) this.emit(before, 'lose', source)
    this.hideAhaIfEmpty()
  }

  private emit(before: number, reason: 'gain' | 'consume' | 'lose', source: UnitId | undefined, chance = 1): void {
    const { timeline } = this.battle
    timeline.bus.emit('punchlineChanged', { delta: this.pool - before, before, after: this.pool, reason, source, chance, at: timeline.now })
  }

  // ---------------------------------------------------------------- Aha

  /** Aha's SPD now: its base SPD (80, or `setAhaBaseSpd`'s) plus shares of the Elation characters' SPD, fastest first (the timeline's SPD of each). */
  ahaSpd(): number {
    const { timeline } = this.battle
    const speeds = this.elationCharacters()
      .filter((m) => timeline.has(m.key))
      .map((m) => timeline.spd(m.key))
      .sort((a, b) => b - a)
    return this.ahaBaseSpd() + speeds.reduce((sum, spd, i) => sum + spd * (AHA_SPD_SHARES[i] ?? 0), 0)
  }

  /** Aha's base SPD now: `AHA_BASE_SPD` unless `setAhaBaseSpd` changed it. */
  ahaBaseSpd(): number {
    return this.baseSpdOf()
  }

  /**
   * Replaces Aha's base SPD with a live value (read every time Aha's SPD is: Aeon Aha's global passive "Aha Instant Incoming",
   * src/battle/globalPassives.ts). A value that is not a finite number of at least 0 stops the battle when read (fail fast).
   */
  setAhaBaseSpd(baseSpd: () => number): void {
    this.baseSpdOf = () => {
      const v = baseSpd()
      if (!(Number.isFinite(v) && v >= 0)) throw new Error(`Aha's base SPD must be a finite number >= 0, got ${v}`)
      return v
    }
  }

  /** Whether Aha is on the action bar now. */
  get ahaOnBar(): boolean {
    return this.ahaShown && !this.battle.timeline.isSuspended(AHA_ID)
  }

  /** The Aha Instant in progress, or undefined. Read-only. */
  get instant(): Readonly<AhaInstant> | undefined {
    return this.instantInProgress
  }

  /**
   * Aha gains an extra turn with `fixedPunchline` taken into account, which does not consume the pool ("Aha immediately gains 1 extra
   * turn where a fixed amount of 20 Punchline is taken into account. This turn does not consume Punchline": Yao Guang's Ultimate, the
   * period's cycle start). Taken right after the action in progress, like any extra turn; several queue in order.
   */
  grantAhaExtraTurn(spec: { fixedPunchline: number, source: string }): void {
    if (!(spec.fixedPunchline >= 0)) throw new Error(`grantAhaExtraTurn needs a non-negative fixedPunchline, got ${spec.fixedPunchline}`)
    this.pendingExtra.push({ ...spec })
    this.battle.grantExtraTurn(AHA_ID)
  }

  private showAha(): void {
    const { timeline } = this.battle
    if (!this.ahaShown) {
      this.ahaShown = true
      this.battle.showBattleEvent(AHA_ID)
    } else if (timeline.has(AHA_ID) && timeline.isSuspended(AHA_ID)) {
      // IN-GAME CHECK: Aha back on the bar keeps the gauge it had when it left.
      timeline.resume(AHA_ID)
    }
  }

  /** With no Punchline Aha leaves the bar ("When you have Punchline, Aha will appear"); its gauge is kept. */
  private hideAhaIfEmpty(): void {
    const { timeline } = this.battle
    if (this.pool <= 0 && this.ahaShown && timeline.has(AHA_ID) && this.instantInProgress === undefined) timeline.suspend(AHA_ID)
  }

  // ---------------------------------------------------------------- Elation Skills and the Aha Instant

  /** A kit's Elation Skill. One per member; registering again replaces it. Call from the kit's `create`. */
  registerElationSkill(member: string, spec: ElationSkillSpec): void {
    this.battle.member(member)
    this.skills.set(member, spec)
  }

  /** Whether `member` has a registered Elation Skill ("If the target has Elation Skill": the Elation Trailblazer's Ultimate). */
  hasElationSkill(member: string): boolean {
    return this.skills.has(member)
  }

  /**
   * `member` "immediately" uses its Elation Skill once, outside any Aha Instant, "taking into account a fixed amount of
   * `fixedPunchline` Punchline" (the Elation Trailblazer's Ultimate, 8010/8009: `Avatar_PlayerGirl_40_Skill03_Phase02` inserts the
   * target's Elation Skill as an action of its own with the fixed amount, datamine 957e082). Runs now, as its own action of kind
   * 'elationSkill' that begins with `elationSkillStarted` (with `insertedBy`): call it after the ability that grants it has resolved.
   * While it runs, `instant` is an 'insert' context with this one participant, so `punchlineTakenIntoAccount()` is the fixed amount.
   * Nothing of the Aha Instant happens: no `ahaInstantStarted` / `ahaInstantEnded`, no Certified Banger for the amount (the game grants
   * that "when the Aha Instant ends", `StageAbility_Elation` OnListenElationTimeEnd), no consumption, no refill. Returns false (and does
   * nothing) when the member has no Elation Skill, cannot use it now (`canUse`), is downed, or an Aha Instant is in progress.
   */
  useElationSkillNow(member: string, spec: { fixedPunchline: number, source: string }): boolean {
    if (!(spec.fixedPunchline >= 0)) throw new Error(`useElationSkillNow needs a non-negative fixedPunchline, got ${spec.fixedPunchline}`)
    const skill = this.skills.get(member)
    if (skill === undefined || this.instantInProgress !== undefined) return false
    if (this.battle.party.get(member).downed || !this.battle.timeline.has(member)) return false
    const instant: AhaInstant = {
      serial: ++this.instantSerial,
      kind: 'insert',
      fixedPunchline: spec.fixedPunchline,
      source: spec.source,
      participants: [member],
      current: undefined,
    }
    if (!(skill.canUse?.(instant) ?? true)) {
      this.instantSerial -= 1
      return false
    }
    const { timeline } = this.battle
    this.instantInProgress = instant
    try {
      instant.current = member
      this.battle.performAction(member, skill.name ?? 'elation_skill', 'elationSkill', () => {
        timeline.bus.emit('elationSkillStarted', { member, instant: instant.serial, insertedBy: spec.source, at: timeline.now })
        skill.use(instant)
      })
    } finally {
      this.instantInProgress = undefined
    }
    this.hideAhaIfEmpty()
    return true
  }

  private ahaTurn(turn: TurnInfo): void {
    const extra = turn.extra === true ? this.pendingExtra.shift() : undefined
    if (turn.extra === true && extra === undefined) throw new Error('Aha took an extra turn that no grantAhaExtraTurn asked for')
    const natural = extra === undefined
    const kind: 'natural' | 'extra' = natural ? 'natural' : 'extra'
    const instant: AhaInstant = {
      serial: ++this.instantSerial,
      kind,
      fixedPunchline: extra?.fixedPunchline,
      source: extra?.source,
      participants: [],
      current: undefined,
    }
    const participantId = (m: Member) => PARTICIPANT_ID[m.kit.characterId] ?? UNLISTED_PARTICIPANT_ID
    instant.participants = this.elationCharacters()
      .filter((m) => {
        const skill = this.skills.get(m.key)
        return skill !== undefined && (skill.canUse?.(instant) ?? true)
      })
      .sort((a, b) => participantId(a) - participantId(b)) // stable: ties keep lineup order
      .map((m) => m.key)
    const { timeline } = this.battle
    if (instant.participants.length === 0 && this.stageElationSkill === undefined) {
      this.letThereBeLaughter(kind, extra)
      return
    }
    this.instantInProgress = instant
    try {
      timeline.bus.emit('ahaInstantStarted', {
        serial: instant.serial, kind, fixedPunchline: instant.fixedPunchline, source: instant.source,
        participants: [...instant.participants], punchline: this.punchlineTakenIntoAccount(), at: timeline.now,
      })
      const stage = this.stageElationSkill
      let stageDone = stage === undefined
      const runStage = () => {
        stageDone = true
        stage!.use(instant)
        // Its kills leave (and Pure Fiction's reinforcements come) before the next Elation Skill, as after a character's action.
        this.battle.enemies.settle()
      }
      for (const key of instant.participants) {
        if (!stageDone && stage!.priority < participantId(this.battle.member(key))) runStage()
        // A participant downed by an earlier skill's effects (nothing does that today) skips its skill.
        if (this.battle.party.get(key).downed) continue
        const skill = this.skills.get(key)!
        instant.current = key
        this.battle.performAction(key, skill.name ?? 'elation_skill', 'elationSkill', () => {
          // Inside the action, so what a listener does here (a debuff: Mushy Shroomy's Adventures) counts as done during the skill.
          timeline.bus.emit('elationSkillStarted', { member: key, instant: instant.serial, at: timeline.now })
          skill.use(instant)
        })
        instant.current = undefined
      }
      if (!stageDone) runStage()
      const amount = this.punchlineTakenIntoAccount()
      for (const key of instant.participants) {
        if (this.battle.party.get(key).downed) continue
        if (amount > 0) this.grantCertifiedBanger(key, amount, { source: AHA_ID })
      }
      if (natural) {
        const before = this.pool
        this.pool = 0
        if (before !== 0) this.emit(before, 'consume', AHA_ID)
      }
      // "After Aha takes action, gains a certain amount of Punchline based on the number of Elation characters present"
      // (TextMap 6372320562691139826): every Aha turn, extra ones included — only the consumption is skipped on an extra turn
      // ("This turn does not consume Punchline"). Independent review 2026-12-04; the amount (1 each) is from the wiki.
      this.gainPunchline(PUNCHLINE_PER_ELATION_CHARACTER * this.elationCount(), AHA_ID)
      this.instantInProgress = undefined
      timeline.bus.emit('ahaInstantEnded', {
        serial: instant.serial, kind, fixedPunchline: instant.fixedPunchline, source: instant.source,
        participants: [...instant.participants], punchline: amount, at: timeline.now,
      })
    } finally {
      this.instantInProgress = undefined
    }
    this.hideAhaIfEmpty()
  }

  /** Aha's turn with no participant and no stage Elation Skill (see the header and `LAUGHTER`): not an Aha Instant. */
  private letThereBeLaughter(kind: 'natural' | 'extra', extra: { fixedPunchline: number, source: string } | undefined): void {
    const { timeline, enemies, party } = this.battle
    const punchline = extra?.fixedPunchline ?? this.pool
    const enemyDamage: Record<string, number> = {}
    const allyEnergy: Record<string, number> = {}
    /** One enemy hit's DMG on `id` as the enemy is now. */
    const enemyHit = (id: UnitId): number => {
      const spec = enemies.specOf(id)
      const weak = this.battle.isWeakTo(id, LAUGHTER.element)
      const debuffs = this.battle.enemyDebuffs(id)
      return laughterHit({
        attackerLevel: spec.profile.level,
        enemyLevel: spec.profile.level,
        punchline,
        res: weak ? 0 : (spec.res?.[LAUGHTER.element] ?? spec.profile.res),
        vulnerability: debuffs.vulnerability,
        defReduction: debuffs.defReduction,
        resReduction: debuffs.resReduction,
        broken: enemies.isBroken(id),
      })
    }
    /** One ally hit on `id`: 1 DMG, and Energy to the character (a memosprite's owner). */
    const allyHit = (id: UnitId, share: number): void => {
      party.takeDamage(id, share * LAUGHTER.allyDamage, AHA_ID)
      // A memosprite has no Energy of its own: its owner gains it (READING, as for kill Energy: KE2).
      const owner = this.battle.isCharacter(id) ? id : this.battle.ownerOf(id)
      if (owner === undefined) return
      const gained = party.gainEnergy(owner, share * LAUGHTER.allyEnergy)
      allyEnergy[owner] = (allyEnergy[owner] ?? 0) + gained
    }
    const draws = this.battle.random
    if (draws !== undefined) {
      // The Monte Carlo option (DESIGN.md "Random targets on crowds"): each of the 10 loops drawn, ally or enemy by the odds, then the
      // unit uniformly among those with HP left (`Bounce_SelectTarget`), each hit landing before the next is drawn.
      for (let i = 0; i < LAUGHTER.hits; i++) {
        const side = draws.choose([LAUGHTER.enemyOdds, LAUGHTER.allyOdds])
        if (side === 0) {
          const standing = enemies.ids.filter((id) => enemies.hp(id) > 0)
          if (standing.length === 0) continue
          const id = standing[draws.index(standing.length)]!
          const amount = enemyHit(id)
          enemyDamage[id] = (enemyDamage[id] ?? 0) + amount
          enemies.takeDamage(id, amount, 1)
        } else if (side === 1) {
          const allies = party.alive()
          if (allies.length > 0) allyHit(allies[draws.index(allies.length)]!, 1)
        }
      }
    }
    const targets = draws === undefined ? [...enemies.ids] : []
    if (targets.length > 0) {
      const share = (LAUGHTER.hits * LAUGHTER.enemyOdds) / targets.length
      for (const id of targets) {
        const amount = share * enemyHit(id)
        enemyDamage[id] = amount
        enemies.takeDamage(id, amount, 1)
      }
    }
    const allies = draws === undefined ? party.alive() : []
    if (allies.length > 0) {
      const share = (LAUGHTER.hits * LAUGHTER.allyOdds) / allies.length
      for (const id of allies) allyHit(id, share)
    }
    timeline.bus.emit('letThereBeLaughter', { kind, source: extra?.source, punchline, enemyDamage, allyEnergy, at: timeline.now })
    // Its kills leave before anything else acts, as after a character's action.
    enemies.settle()
    if (kind === 'natural') {
      const before = this.pool
      this.pool = 0
      if (before !== 0) this.emit(before, 'consume', AHA_ID)
    }
    this.gainPunchline(PUNCHLINE_PER_ELATION_CHARACTER * this.elationCount(), AHA_ID)
    this.hideAhaIfEmpty()
  }

  // ---------------------------------------------------------------- Certified Banger

  /** The member's Certified Banger: the points of all its states, combined. 0 when it holds none. */
  certifiedBanger(member: string): number {
    let total = 0
    for (const modifier of this.battle.timeline.modifiers.on(member)) {
      if (modifier.id.startsWith(CB_MODIFIER_PREFIX)) total += modifier.stacks
    }
    return total
  }

  /** Whether the member holds the "Certified Banger" state (any points). */
  holdsCertifiedBanger(member: string): boolean {
    return this.certifiedBanger(member) > 0
  }

  /**
   * Gives `member` a Certified Banger state of `points` (see `CertifiedBangerOptions`). Returns the state's modifier id. A member that
   * is downed or off the timeline gets nothing (returns undefined).
   */
  grantCertifiedBanger(member: string, points: number, options: CertifiedBangerOptions = {}): string | undefined {
    if (!(points >= 0)) throw new Error(`grantCertifiedBanger needs non-negative points, got ${points}`)
    const { timeline } = this.battle
    if (!this.battle.isCharacter(member)) throw new Error(`grantCertifiedBanger: ${member} is not a character`)
    if (!timeline.has(member) || this.battle.party.get(member).downed) return undefined
    const id = `${CB_MODIFIER_PREFIX}${options.id ?? String(++this.cbSerial)}`
    const turns = options.indefinite ? undefined : (options.turns ?? CERTIFIED_BANGER_TURNS + (this.durationBonus.get(member) ?? 0))
    const source = options.source ?? member
    timeline.modifiers.apply({
      id,
      target: member,
      source,
      stacks: points,
      ...(turns !== undefined && { duration: { turns, tick: 'turnEnd' as const } }),
    })
    timeline.bus.emit('certifiedBangerGained', { member, id, points, turns, source, at: timeline.now })
    return id
  }

  /** Removes one named state (`grantCertifiedBanger` with `id`). A state that is not there is ignored. */
  removeCertifiedBanger(member: string, id: string): void {
    const full = id.startsWith(CB_MODIFIER_PREFIX) ? id : `${CB_MODIFIER_PREFIX}${id}`
    if (this.battle.timeline.modifiers.has(member, full)) this.battle.timeline.modifiers.remove(member, full)
  }

  /** Extra turns on every Certified Banger state `member` gains from now on (Yao Guang's "Felicity Ensemble": +1). */
  addCertifiedBangerDuration(member: string, turns: number): void {
    this.durationBonus.set(member, (this.durationBonus.get(member) ?? 0) + turns)
  }

  // ---------------------------------------------------------------- battle start

  /** Called by `Battle.run` before the kits' `onBattleStart`. Does nothing for a team with no Elation character. */
  onBattleStart(): void {
    if (this.started) return
    this.started = true
    const elation = this.elationCharacters()
    if (elation.length === 0) return
    for (const m of elation) this.grantCertifiedBanger(m.key, START_CERTIFIED_BANGER, { source: AHA_ID })
    this.gainPunchline(PUNCHLINE_PER_ELATION_CHARACTER * elation.length, AHA_ID)
  }
}
