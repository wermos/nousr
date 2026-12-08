import type { TurnInfo, UnitId } from '../engine/events'
import type { Battle, Member } from './battle'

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
 * NOT MODELLED:
 * - "Let There Be Laughter" (Aha's turn with no participant: 10 random Quantum Elation hits on both sides). The turn still consumes the
 *   pool; it deals nothing and the run gets an `elation-not-modelled` warning. It can only happen once every Elation character is
 *   downed (or has no kit Elation Skill), since an Elation team always has participants.
 * - Dispelling Crowd Control from Elation characters at the start of an Instant: allies are never crowd-controlled in NouSR.
 * - Wave changes, kills, and enemies entering mid-Instant are only partly modelled: with an enemy profile nothing dies (DESIGN.md S6); in a
 *   stage run each Elation Skill is its own action, so enemies it defeats are settled before the next one, and an Instant that
 *   clears a wave goes on against the next wave.
 * - Aeon Aha (1511) as a teammate ("Faces of Elation" ascension of every Elation kit): no kit; Fribbels reads it from the team, so it is
 *   off whenever 1511 is not a member.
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

  /** The team gains `n` Punchline (n may be fractional: an expected value). Puts Aha on the action bar if it was not. */
  gainPunchline(n: number, source?: UnitId): void {
    if (!(n >= 0)) throw new Error(`gainPunchline needs a non-negative amount, got ${n}`)
    if (n === 0) return
    const before = this.pool
    this.pool += n
    this.gained += n
    this.emit(before, 'gain', source)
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

  private emit(before: number, reason: 'gain' | 'consume' | 'lose', source: UnitId | undefined): void {
    const { timeline } = this.battle
    timeline.bus.emit('punchlineChanged', { delta: this.pool - before, before, after: this.pool, reason, source, at: timeline.now })
  }

  // ---------------------------------------------------------------- Aha

  /** Aha's SPD now: 80 plus shares of the Elation characters' SPD, fastest first (the timeline's SPD of each). */
  ahaSpd(): number {
    const { timeline } = this.battle
    const speeds = this.elationCharacters()
      .filter((m) => timeline.has(m.key))
      .map((m) => timeline.spd(m.key))
      .sort((a, b) => b - a)
    return AHA_BASE_SPD + speeds.reduce((sum, spd, i) => sum + spd * (AHA_SPD_SHARES[i] ?? 0), 0)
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
    this.instantInProgress = instant
    try {
      timeline.bus.emit('ahaInstantStarted', {
        serial: instant.serial, kind, fixedPunchline: instant.fixedPunchline, source: instant.source,
        participants: [...instant.participants], punchline: this.punchlineTakenIntoAccount(), at: timeline.now,
      })
      if (instant.participants.length === 0 && this.stageElationSkill === undefined) this.warnLaughter()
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

  private warnLaughter(): void {
    this.battle.warn({
      severity: 'warning',
      code: 'elation-not-modelled',
      message:
        'Aha took a turn with no character able to use an Elation Skill, so in game it would use "Let There Be Laughter" (10 random ' +
        'Quantum Elation DMG hits on both sides). That is not modelled: the turn dealt nothing.',
    })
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
