import { certain, expectedCapped } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { BehaviorFlag } from '../engine/modifiers'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Element } from '../scenario/types'
import { ELEMENTS } from '../stage/stage'
import type { Kit, KitInstance } from './kit'

/**
 * Silver Wolf, buffed version 1 (game id 1006, ability_version 1, Fribbels id 1006b1), from the 4.7.0 in-game text
 * (`node tools/gamedata/kit-text.mjs 1006 --version 1`). All traces are taken as unlocked, as Fribbels does.
 *
 * - Energy 110. Basic ATK: +20 energy, +1 Skill Point. Skill: +30 energy, -1 Skill Point. Ultimate: costs 110, then +5.
 *   Trace Inject: +20 energy at the start of battle, +5 energy at the start of each of her turns.
 * - Skill (single target, on the primary enemy): All-Type RES -13% for 2 turns (13.5% at E3), a Weakness implant (WEAKNESS
 *   IMPLANT below), then damage.
 * - Ultimate (AoE): DEF -45% for 3 turns on every enemy (46.8% at E5), then damage.
 * - Talent (Bugs): after each attack of hers, 1 random Bug on each enemy it attacked: ATK -10%, DEF -12% or SPD -6%
 *   (11%, 13.2%, 6.6% at E3). Trace Generate: a Bug lasts 4 turns (3 + 1), and every Weakness Break (anyone's) puts a
 *   Bug on the broken enemy. E2: every attack by another ally also puts a Bug on the enemies it attacked.
 * - E1: after her Ultimate, +7 energy per debuff on the target, at most 5 times per Ultimate.
 * - E2: every enemy takes 20% more DMG from the start of the battle. It is a debuff, as Acheron's E4 is.
 *   IN-GAME CHECK: whether it counts as a debuff for every effect that counts debuffs. Read as yes, so it adds 1 to every
 *   enemy's debuff count from the start of the battle (Pioneer Diver, Good Night and Sleep Well, her E1, E4 and E6, "against
 *   debuffed enemies").
 * - E4: after her Ultimate, Additional DMG of 20% ATK per debuff on each enemy (at most 5 per enemy).
 * - E6: her DMG to an enemy +20% per debuff on it, at most +100% (Fribbels: `targetDebuffs`, kernel-side).
 *
 * Debuffs are modifiers on the enemy (K1), applied with `battle.applyDebuff`, counted in enemy turns (ticking at the
 * enemy's turn end). They carry her id, so every debuff count (Acheron's talent, Pioneer Diver, Good Night and Sleep
 * Well, her own E1, E4 and E6) sees them. Break effects are debuffs too while they last (K24: Entanglement, the shared
 * Imprisoned state, Freeze), so they count in every one of those, and a Weakness Break's Imprisonment is the same status Welt's
 * Imprison is.
 *
 * Random Bug (DESIGN.md, K22): "1 random Bug" is each of the ATK, DEF and SPD Bug with chance 1/3 (the application's chance
 * to land, over 3), through `Battle.applyRandomDebuff`. The Bugs' expected count is exact; they are independent modifiers, so
 * the chance that an enemy has at least one Bug after one application is read as 1 - (2/3)^3 = 0.70, where the game has
 * exactly one (an approximation, DESIGN.md K22 notes). The SPD Bug slows the enemy's timeline at 1/3 of its value
 * (expected SPD). Consumers: the DEF Bug and the other Fribbels switches are boolean and priced in each debuff state
 * (K21); `targetDebuffs` (E6) and her E4 Additional DMG count debuffs up to a cap of 5, which is not linear in the expected
 * count, so E6's count is priced per state and E4's hit is a part whose weight is min(5, debuffs) in each state (`HitPart.worldWeight`:
 * priced in the state that sets its size); E1's energy is the expected number of triggers (up to 5 over all the enemies,
 * `Battle.debuffCountDistribution`). Fribbels' switches for her teammates' damage (`skillResShredDebuff`,
 * `talentDefShredDebuff`, `ultDefShredDebuff`, `e2Vulnerability`) are read per enemy from those modifiers, for her own
 * damage (`attackerState`) and for a teammate's (`teammateState`). `targetDebuffs` is the enemy's debuff count from any
 * source, capped at 5, as Fribbels' slider is.
 *
 * Order inside an action: her debuffs of the Skill and the Ultimate land first, so that the damage is priced with them;
 * the Bug lands after the attack (the talent says "after every attack"), so it never touches the hit that put it there.
 *
 * Toughness (K7), internal units from `node tools/gamedata/kit-text.mjs 1006 --version 1` ("toughness a/b/c": the
 * designated target / every enemy / adjacent): Basic 30/0/0, Skill 60/0/0, Ultimate 0/60/0 (Fribbels: `toughnessDmg`
 * 10, 20 and 20, times 3). The E4 Additional DMG removes none. She follows weaknesses.
 *
 * IN-GAME CHECK: whether E2's "attacked by ally targets" includes Silver Wolf's own attacks (read as no: her own
 * attacks already trigger the talent, so a Bug per attack, not two).
 * IN-GAME CHECK: whether E2's Bug is at most one per enemy per action. Read as one: an ally action that attacks an enemy in
 * several attack calls (Acheron's Ultimate) gives it one Bug in total (at the chance that any of them hit it).
 * IN-GAME CHECK: when E1 and E4 count the target's debuffs. Read as after the Ultimate's own DEF debuff and any Bug a
 * Weakness Break put on, but before the Bug the talent implants after this attack.
 * E1's "up to 5 times in each use of Ultimate" is 5 in total across all enemies: E4's text says "per target" and E1's does
 * not, so the text settles it.
 * IN-GAME CHECK: whether her trace and Eidolon energy (+20 at the start, +5 per turn, E1's 7 per debuff) is scaled by
 * Energy Regeneration Rate. The text does not call it flat, so it is scaled, as for Tribbie's trace energy.
 * IN-GAME CHECK: a Bug that an Ultimate or Skill implants lands on the enemy it attacked even if the Bug of the same
 * type is already there; it then refreshes its duration, which counts as inflicting a debuff for Acheron's talent.
 *
 * WEAKNESS IMPLANT (local fork, 2026-12-10, branch sw-implant; until then the Skill refused any scenario whose weaknesses lacked a
 * team element, so she could not run on a real stage). Text (Skill, v1): "add 1 Weakness of an on-field ally target's Type to one
 * designated enemy target (prioritizing the implant of a Weakness that matches the first character in the team lineup). This also
 * reduces the enemy target's RES to that Weakness Type by 20% for 3 turn(s). If the enemy target already has that Type of Weakness,
 * the RES reduction effect to that Type will not be triggered. Each enemy target can only have 1 Weakness implanted by Silver Wolf
 * ... only the most recent implanted Weakness will be retained." Talent: "When the enemy target gets defeated, the Weakness Silver
 * Wolf implanted on it will be transferred to another surviving enemy on the field that hasn't been implanted with Weakness by Silver
 * Wolf, prioritizing targets at Elite-level and above." Data (Config/ConfigAbility/Avatar/Advanced/Avatar_Advanced_Silwolf_00_Ability.json):
 * - The Skill adds `MAvatar_Advanced_Silwolf_00_BPSkill_WeakType` to its target after the All-Type RES debuff and before the damage
 *   (so her own Skill hit already sees it), with the Skill's LifeTime (3) and `MDF_PropertyValue` (0.2 at every level).
 * - Its `OnStack` runs `AddWeakByTeamAttackType` on its owner: `AddWeakCountMax` 1, `PreferWeak` the first character's Type
 *   (`_TheFirstAvatarWeakType`, set at wave 1 from `LightTeamLeftWithoutServant`), `ResistanceDeltaValue` = 0 - MDF_PropertyValue
 *   (RES -20% of the Type it adds), and `OnNoNewWeak: RemoveSelfModifier` (no Type could be added: the modifier, its RES cut with
 *   it, is gone). `Stacking: ReplaceByCaster`: her next implant on the same enemy replaces it.
 * - `AvatarStatusConfig` row 100100619: StatusType Debuff, CanDispel true ("Additionally implanted Weakness. Corresponding RES is
 *   lowered by #1%"). So it counts as one more debuff on the enemy (Bugs' E1 / E4 / E6, Good Night and Sleep Well, Pioneer Diver,
 *   Acheron) and a dispel removes it.
 * - `OnBeforeDying` (enemy team only): `Avatar_Advanced_Silwolf_00_PassiveSkill01_WeakTypeTransfer` re-adds the modifier, with a
 *   fresh LifeTime and the Type it held as `_WeakType` (its `OnStack` then prefers that Type), on ONE enemy: all enemies alive and on
 *   stage, sorted by rank highest first with ranks above Elite counted as Elite (`TargetSortMonsterRank` MaxRank Elite), without her
 *   implant; only while Silver Wolf is alive.
 * As the kit plays it: one modifier per Type, `silver_wolf.implant_<Type>`, a debuff for 3 of the enemy's turns (ticking at its turn
 * end, as her other debuffs), registered as a source of applied Weaknesses (`Battle.addWeaknessSource`, DESIGN.md "Applied
 * Weaknesses": every attacker's toughness of that Type counts on it). RES: the kernel's weakness flag keeps the enemy's own list
 * (`Battle.isWeakTo`, as for Anaxa's implants) and the 20% is Fribbels' own switch `skillWeaknessResShredDebuff` (RES_PEN 0.20),
 * which the kit turns on only for an attacker of the implanted Type (Fribbels applies it to every attacker), in each debuff state.
 * So an attacker of that Type hits at the stage's RES for it minus 20% (20% - 20% = 0 on a typical enemy), every other attacker at
 * the enemy's RES.
 * Which Type (`AddWeakByTeamAttackType` is engine code; the reading follows its fields and the text): the on-field allies' Types (members
 * not downed) that the enemy lacks now, its own Weaknesses and other applied ones (`Battle.weaknessChance`; her own old implant is
 * replaced first, so it does not count); the first lineup member's Type when it is one of them; else one of the others, each alike;
 * none when it lacks none (no implant, no debuff, no RES: the "already has" case of the text). As expected values (K22): with
 * applied Weaknesses held at a chance (Anaxa's implants) the preferred Type is taken with the chance it is lacking, the rest, up to
 * the other lacking Types' chances summed (applied Weaknesses disjoint: `Battle.weaknessChance`, 2026-12-11), spread over them by
 * their chances (exact when those are whole, as on every enemy without Anaxa).
 * IN-GAME CHECK SW-I1: when the first lineup member's Type is already a Weakness of the enemy (and another team Type is not), the
 *   Skill implants another team Type (read so: "prioritizing" an implant) rather than nothing. Look: Silver Wolf's Skill on an enemy
 *   weak to the first character's Type, with a teammate of a Type it lacks: an "Additional <Type> Weakness" status or none.
 * IN-GAME CHECK SW-I2: among several lacking non-preferred team Types, which one: read as each alike (the original version's random
 *   pick); the data does not say (engine code). Look: repeat the case above with two such teammates over a few battles.
 * IN-GAME CHECK SW-I3: the first lineup member is the leftmost slot (`LightTeamLeftWithoutServant`), the scenario's first member.
 * IN-GAME CHECK SW-I4: a second implant on the same enemy replaces the first before choosing, so it takes the preferred Type again
 *   and lasts 3 turns from then (`ReplaceByCaster`, the text's "only the most recent ... retained").
 * IN-GAME CHECK SW-I5: the transfer goes to the first such enemy in standing order among those of the highest rank (the data sorts by
 *   rank only; ties read as standing order), with a fresh 3 turns, at the moment the carrier is defeated.
 *
 * Approximations:
 * - E2's Bug on another ally's attack lands when the attack call that hit the enemy ends (`attackResolved`), not at the end
 *   of the whole action. An ability made of several attack calls (Acheron's Ultimate) lets the Bug affect its later
 *   parts. Each enemy gets it at the chance the attack hit it (`damageDealt.chance`), once per action.
 * - An implant whose Type is uncertain (only with applied Weaknesses held at a chance, or with several lacking non-preferred Types) is
 *   one modifier per possible Type at its chance, independent as the Bugs are (K22): each Type's chance and the expected debuff count
 *   are exact, the chance of "two implants at once" is not zero as in the game.
 * - The implant counts for a Weakness-count stage trait (AS's Tenacious Resolve, `EnemyMechanics.weaknessCount`; since 2026-12-11,
 *   DESIGN.md "Weakness-count stage traits", IN-GAME CHECK TR-A1), as it does for the kits' and light cones' counts (Anaxa's
 *   Qualitative Disclosure and Shift, The Great Cosmic Enterprise; `weaknessTypes.ts`, user ruling).
 *
 * NOT MODELLED:
 * - Her implant's RES cut and her other debuffs for hits no character makes (Aha's "Let There Be Laughter", `registerEnemyDebuffs`):
 *   the kit registers none of them (as before this change).
 * - An attacker's extra hit of another element than its own (K23) reads the switch for the attacker's own element.
 * - `KeepOnDeathrattle` / `OnBeforeDeathrattle`: an enemy with a death rattle keeps the implant through it (a sub-modifier); the
 *   transfer runs at the defeat.
 * - The ATK Bug's -10% on the enemy's ATK: the enemy deals damage from the profile's fixed ATK, so damage taken is not reduced.
 * - The technique (80% ATK to all enemies, 60 toughness to every enemy whatever its weaknesses): technique damage stays
 *   out (decision of 2026-11-12), and so does its toughness, as for the other kits. Whether it triggers a Bug is unknown.
 * - Effect Hit Rate to ATK needs no code: Fribbels converts it (`ehrToAtkConversion`), and debuffs always land.
 */

const MAX_ENERGY = 110
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const BATTLE_START_ENERGY = 20
const TURN_START_ENERGY = 5
const E1_ENERGY_PER_DEBUFF = 7
const E1_MAX_TRIGGERS = 5
const E4_ADDITIONAL_PER_DEBUFF = 0.2
const E4_MAX_DEBUFFS = 5
/** Fribbels' `targetDebuffs` slider goes to 5. */
const MAX_TARGET_DEBUFFS = 5

/** Toughness per part, internal units (see the header). */
const TOUGHNESS_BASIC = 30
/** Basic ATK: 3 in-game hits (Avatar_Advanced_Silwolf_00_Ability.json Skill01_Phase02 HitSplitRatio 0.25, 0.25, 0.5) (`HitPart.hitSplit`, the opt-in Monte Carlo crit draw only; NouSR DESIGN.md "One crit per in-game hit"). */
const BASIC_SPLIT: readonly number[] = [0.25, 0.25, 0.5]
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ULT = 60

const SKILL_RES_TURNS = 2
/** The Skill's Weakness implant and its RES cut: one modifier, 3 turns (text and the Skill's LifeTime). */
const IMPLANT_TURNS = 3
/** A chance this small is none (float noise of the expected-value sums). */
const EPSILON = 1e-12
const ULT_DEF_TURNS = 3
/** 3 turns, plus 1 from the Generate trace. */
const BUG_TURNS = 4

type BugType = 'def' | 'atk' | 'spd'

/**
 * The game's behavior flag of her DEF reductions (`Avatar_Silwolf_00_Ability.json`: `Ultra_DefenceRatioDown` and the DEF Bug `Normal_Bug2`
 * carry STAT_DefenceDown), for effects on "DEF-reduced enemies" (Before the Tutorial Mission Starts; local fork 2026-12-10).
 */
const DEF_DOWN: readonly BehaviorFlag[] = ['STAT_DefenceDown']

/** The Bugs a random Bug is one of, each with the same chance (K22). */
const BUG_TYPES: readonly BugType[] = ['atk', 'def', 'spd']

/** The distribution of the sum of two independent counts. */
function convolve(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(a.length + b.length - 1).fill(0)
  a.forEach((p, i) => b.forEach((q, j) => (out[i + j]! += p * q)))
  return out
}

/** The kernel hit that is the Ultimate's E4 Additional DMG (hit 0 is the Ultimate itself). */
const E4_ADDITIONAL_HIT = 1

/** Ability multiples and debuff values by eidolon. E3 raises the Skill and Talent; E5 the Ultimate and Basic ATK. */
export function silverWolfScalings(eidolon: number) {
  return {
    basic: eidolon >= 5 ? 1.1 : 1.0,
    skill: eidolon >= 3 ? 2.156 : 1.96,
    skillResShred: eidolon >= 3 ? 0.135 : 0.13,
    ult: eidolon >= 5 ? 4.104 : 3.8,
    ultDefShred: eidolon >= 5 ? 0.468 : 0.45,
    bugAtk: eidolon >= 3 ? 0.11 : 0.1,
    bugDef: eidolon >= 3 ? 0.132 : 0.12,
    bugSpd: eidolon >= 3 ? 0.066 : 0.06,
  }
}

export const SilverWolf: Kit = {
  characterId: '1006',
  path: 'Nihility',
  element: 'Quantum',
  maxEnergy: MAX_ENERGY,
  // The buffed version (Nova Flare, Fribbels' 1006b1). The original kit is a different kit (K13).
  abilityVersions: [1],
  // Ability levels and major traces (K15, K15a): every ability and all three major traces.
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    // Ability levels and major traces (K15, K15a): multiples scale by the table's ratio; the debuff values Fribbels applies at the
    // maximum level are corrected by injecting the difference whenever the debuff is on the enemy being priced. Her major traces:
    // Generate (a Bug lasts 1 turn longer, a Weakness Break implants one), Inject (the energy), Side Note (EHR to ATK).
    const lv = levelsOf(self)
    const base = silverWolfScalings(e)
    const s = {
      ...base,
      basic: base.basic * lv.ratio('basic', '1100601', 0),
      skill: base.skill * lv.ratio('skill', '1100602', 0),
      ult: base.ult * lv.ratio('ult', '1100603', 0),
      bugSpd: base.bugSpd * lv.ratio('talent', '1100604', 2),
    }
    const skillResDelta = lv.delta('skill', '1100602', 5)
    const ultDefDelta = lv.delta('ult', '1100603', 2)
    const bugDefDelta = lv.delta('talent', '1100604', 1)
    const bugTurns = BUG_TURNS - (lv.major(1) ? 0 : 1)

    const id = {
      skillRes: `silver_wolf.skill_res:${me}`,
      ultDef: `silver_wolf.ult_def:${me}`,
      bug: (type: BugType) => `silver_wolf.bug_${type}:${me}`,
      e2Vulnerability: `silver_wolf.e2_vulnerability:${me}`,
      implant: (type: Element) => `silver_wolf.implant_${type}:${me}`,
    }

    /** A kernel switch: whether the modifier is on the enemy in the debuff state being priced (K21, `Battle.kernelResult`). */
    const has = (enemy: UnitId, modifier: string) => certain(battle.presence(enemy, modifier))
    const alive = () => !battle.party.get(me).downed
    const targetDebuffs = (enemy: UnitId) => Math.min(MAX_TARGET_DEBUFFS, battle.debuffCount(enemy))

    /** 1 random Bug (ATK, DEF or SPD, 1/3 each) on `enemy`. `landing` is the chance the Bug was implanted at all (K22). */
    const implantBug = (enemy: UnitId, landing = 1, typeChance = landing / BUG_TYPES.length) => {
      battle.applyRandomDebuff(
        BUG_TYPES.map((type) => ({
          id: id.bug(type),
          target: enemy,
          source: me,
          ...(type === 'spd' && { spdPct: -s.bugSpd }),
          // The DEF Bug (`MAvatar_Silwolf_00_Normal_Bug2`) carries the game's STAT_DefenceDown flag (local fork 2026-12-10).
          ...(type === 'def' && { flags: DEF_DOWN }),
          duration: { turns: bugTurns, tick: 'turnEnd' as const },
        })),
        landing,
        typeChance,
      )
    }

    // ---------------------------------------------------------------- the Skill's Weakness implant (header: WEAKNESS IMPLANT)

    /** The Type the implant prefers: the first lineup member's (`_TheFirstAvatarWeakType`, read once, at wave 1). */
    const preferredType = battle.members[0]!.kit.element
    /** The chance her implant on `enemy` is of Type `type` (raw presence, not a priced debuff state). */
    const implanted = (enemy: UnitId, type: Element) => timeline.modifiers.presence(enemy, id.implant(type))
    /** The chance `enemy` holds her implant at all (its Types exclude each other). */
    const implantChance = (enemy: UnitId) => ELEMENTS.reduce((sum, type) => sum + implanted(enemy, type), 0)
    // Her implant is a Weakness for every attacker's toughness (DESIGN.md "Applied Weaknesses").
    battle.addWeaknessSource(me, (enemy, element) => Math.min(1, implanted(enemy, element)))

    /**
     * Per Type, the chance an implant on `enemy` that prefers `prefer` takes it (`AddWeakByTeamAttackType`): the on-field allies'
     * Types the enemy lacks; `prefer` when it is one of them; else the other lacking ones alike. Sums to the chance any is lacking,
     * applied Weaknesses read as disjoint (`Battle.weaknessChance`, 2026-12-11): min(1, the lacking chances' sum), so the others share
     * min(1 - P(prefer lacking), their lacking sum) (exact when the chances are whole; until 2026-12-11 the rest times min(1, sum)).
     */
    const implantTypes = (enemy: UnitId, prefer: Element): Map<Element, number> => {
      const team = [...new Set(battle.members.filter((m) => !battle.party.get(m.key).downed).map((m) => m.kit.element))]
      const lacking = (type: Element) => 1 - battle.weaknessChance(enemy, type)
      const out = new Map<Element, number>()
      let rest = 1
      if (team.includes(prefer)) {
        const p = lacking(prefer)
        if (p > EPSILON) out.set(prefer, p)
        rest = 1 - p
      }
      const others = team.filter((type) => type !== prefer)
      const total = others.reduce((sum, type) => sum + lacking(type), 0)
      if (rest > EPSILON && total > EPSILON) {
        for (const type of others) {
          const mass = (Math.min(rest, total) * lacking(type)) / total
          if (mass > EPSILON) out.set(type, mass)
        }
      }
      return out
    }

    /**
     * Her implant on `enemy`, replacing hers there (`ReplaceByCaster`: the old one goes first, so the choice does not see it). `pieces`:
     * the Type each part prefers and the chance it lands (the Skill: the first member's Type, 1; a transfer: each Type the carrier
     * held, at its chance). `inflicted`: the Skill's, a debuff inflicted in the action; a transfer is not an ability's.
     */
    const implant = (enemy: UnitId, pieces: ReadonlyArray<{ prefer: Element, landing: number }>, inflicted: boolean) => {
      for (const type of ELEMENTS) timeline.modifiers.remove(enemy, id.implant(type))
      const masses = new Map<Element, number>()
      for (const { prefer, landing } of pieces) {
        for (const [type, mass] of implantTypes(enemy, prefer)) masses.set(type, (masses.get(type) ?? 0) + landing * mass)
      }
      for (const [type, mass] of masses) {
        if (!(mass > EPSILON)) continue
        const spec = { id: id.implant(type), target: enemy, source: me, chance: Math.min(1, mass), duration: { turns: IMPLANT_TURNS, tick: 'turnEnd' as const } }
        if (inflicted) battle.applyDebuff(spec)
        else timeline.modifiers.apply({ ...spec, debuff: true })
      }
    }

    // The Talent: a defeated carrier's implant moves to an enemy on the field without one, the highest rank first (boss and elite
    // alike: MaxRank Elite), then standing order; a fresh 3 turns, preferring the Type it held. Only while she is alive.
    timeline.bus.on('enemyDefeated', ({ enemy }) => {
      const pieces = ELEMENTS.map((type) => ({ prefer: type, landing: implanted(enemy, type) })).filter((p) => p.landing > EPSILON)
      if (pieces.length === 0) return
      for (const type of ELEMENTS) timeline.modifiers.remove(enemy, id.implant(type))
      if (!alive()) return
      const rank = (x: UnitId) => ((battle.enemies.specOf(x).rank ?? 'elite') === 'minion' ? 0 : 1)
      const free = battle.enemies.ids.filter((x) => x !== enemy && battle.enemies.has(x) && implantChance(x) <= EPSILON)
      const to = [...free].sort((a, b) => rank(b) - rank(a))[0]
      if (to !== undefined) implant(to, pieces, false)
    })

    // Inject: +5 energy when her turn starts.
    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === me && lv.major(2)) battle.party.gainEnergy(me, TURN_START_ENERGY)
    })

    // Generate: a Bug on every enemy whose Weakness gets broken, by anyone.
    timeline.bus.on('weaknessBroken', ({ enemy }) => {
      if (alive() && lv.major(1)) implantBug(enemy)
    })

    // E2: a Bug on the enemies another ally's attack hit, each at the chance the attack hit it (K22). Collected per attack
    // call, applied when it ends, at most one per enemy per action (the later calls add only what the earlier ones did not).
    // A bare attack (not inside an action) is not an attack by an ally target and is skipped.
    if (e >= 2) {
      let actionSerial: number | undefined
      /** Per enemy, the chance a Bug has been implanted by E2 so far in this action. */
      let bugged = new Map<UnitId, number>()
      /** Per enemy, the chance the attack call in progress hit it. */
      let attacked = new Map<UnitId, number>()
      timeline.bus.on('damageDealt', (hit) => {
        if (hit.attacker === me || !battle.isAlly(hit.attacker) || battle.actionSerialInProgress === undefined) return
        attacked.set(hit.enemy, 1 - (1 - (attacked.get(hit.enemy) ?? 0)) * (1 - hit.chance))
      })
      timeline.bus.on('attackResolved', (attack) => {
        const pending = attacked
        attacked = new Map()
        if (attack.attacker === me || !battle.isAlly(attack.attacker) || !alive()) return
        const serial = battle.actionSerialInProgress
        if (serial === undefined) return
        if (serial !== actionSerial) {
          actionSerial = serial
          bugged = new Map()
        }
        for (const [enemy, chance] of pending) {
          const already = bugged.get(enemy) ?? 0
          const landing = chance * (1 - already)
          if (landing <= 0) continue
          bugged.set(enemy, already + landing)
          // The attack calls are independent, so the action's chance of a Bug is their union (`landing` is the new part, `chance`
          // is what the debuff record multiplies in). Each type's presence must rise by landing / 3 in total, not by an
          // independent draw on top of the earlier call's: the extra draw's chance is landing / 3 over what is still free.
          implantBug(enemy, chance, landing / BUG_TYPES.length / (1 - already / BUG_TYPES.length))
        }
      })
    }

    /** The level corrections for the debuffs on `enemy` (K15a): Fribbels' value at the maximum level is on whenever its switch is. */
    const levelBuffs = (enemy: UnitId) => [
      ...(has(enemy, id.skillRes) ? levelBuff('RES_PEN', skillResDelta, 'team', 'Silver Wolf Skill RES') : []),
      ...(has(enemy, id.ultDef) ? levelBuff('DEF_PEN', ultDefDelta, 'team', 'Silver Wolf Ultimate DEF') : []),
      ...(has(enemy, id.bug('def')) ? levelBuff('DEF_PEN', bugDefDelta, 'team', 'Silver Wolf DEF Bug') : []),
    ]

    /** The debuff switches Fribbels reads about an enemy, for her damage and her teammates' alike; `element`: the attacker's. */
    const debuffState = (enemy: UnitId, element: Element) => ({
      skillResShredDebuff: has(enemy, id.skillRes),
      // The implant's RES -20% is for its own Type only: on for an attacker of that Type (Fribbels gives it to every attacker).
      skillWeaknessResShredDebuff: has(enemy, id.implant(element)),
      talentDefShredDebuff: has(enemy, id.bug('def')),
      ultDefShredDebuff: has(enemy, id.ultDef),
      targetDebuffs: targetDebuffs(enemy),
      e2Vulnerability: has(enemy, id.e2Vulnerability),
    })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.party.gainEnergy(me, BASIC_ENERGY)
              const target = battle.primary
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, target, hit: 0, toughness: TOUGHNESS_BASIC, hitSplit: BASIC_SPLIT }] })
              implantBug(target)
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              battle.party.gainEnergy(me, SKILL_ENERGY)
              const target = battle.primary
              battle.applyDebuff({ id: id.skillRes, target, source: me, duration: { turns: SKILL_RES_TURNS, tick: 'turnEnd' } })
              // The implant after the RES debuff and before the damage (data order), so her own hit already sees it.
              implant(target, [{ prefer: preferredType, landing: 1 }], true)
              battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'single', scaling: s.skill, target, hit: 0, toughness: TOUGHNESS_SKILL }] })
              implantBug(target)
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              battle.party.setEnergy(me, 0)
              battle.party.gainEnergy(me, ULT_ENERGY)
              const enemies = battle.enemies.ids
              for (const enemy of enemies) {
                battle.applyDebuff({ id: id.ultDef, target: enemy, source: me, flags: DEF_DOWN, duration: { turns: ULT_DEF_TURNS, tick: 'turnEnd' } })
              }
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })

              // E4 and E1 read each enemy's debuffs once, after the attack (see the IN-GAME CHECK in the header). The counts
              // are random (K22), so each is a distribution and the caps are applied to it.
              const counts = enemies.map((enemy) => ({ enemy, distribution: battle.debuffCountDistribution(enemy) }))
              if (e >= 4) {
                // One part per enemy: 20% per debuff up to 5. The count is random, so the part's weight is read in each debuff state
                // (min(5, debuffs) there) and the hit is priced in that state: its expected scaling is 20% of the expected capped
                // count and the price follows the count, as Fribbels' own hit 1 does (it exists only with at least 1 debuff).
                const parts = counts
                  .filter(({ distribution }) => expectedCapped(distribution, E4_MAX_DEBUFFS) > 0)
                  .map(({ enemy }) => ({
                    shape: 'single' as const,
                    target: enemy,
                    scaling: E4_ADDITIONAL_PER_DEBUFF,
                    hit: E4_ADDITIONAL_HIT,
                    additional: true,
                    worldWeight: () => Math.min(E4_MAX_DEBUFFS, battle.debuffCount(enemy)),
                  }))
                if (parts.length > 0) battle.attack({ attacker: me, ability: 'ULT', parts })
              }
              if (e >= 1) {
                // 7 energy per debuff, at most 5 debuffs over all the enemies: the expected value of min(5, total count).
                let total = [1]
                for (const { distribution } of counts) total = convolve(total, distribution)
                battle.party.gainEnergy(me, E1_ENERGY_PER_DEBUFF * expectedCapped(total, E1_MAX_TRIGGERS))
              }
              for (const enemy of enemies) implantBug(enemy)
            }),
        },
      },

      quantities: {
        /** Debuffs on the primary target, from any source. */
        target_debuffs: () => battle.debuffCount(battle.primary),
        /** The chance the primary target holds her Weakness implant (any Type): 0 where none could be added. */
        target_implant: () => implantChance(battle.primary),
      },

      attackerState: (enemy) => ({
        // Side Note (major trace 3) is the EHR to ATK conversion.
        characterConditionals: { ehrToAtkConversion: lv.major(3), ...debuffState(enemy, self.kit.element) },
        injectedBuffs: levelBuffs(enemy),
      }),

      // The debuffs are on the enemy, so a teammate's damage to this enemy is priced with exactly the ones it has (K1).
      teammateState: (attacker, enemy) => ({ characterConditionals: debuffState(enemy, attacker.kit.element), injectedBuffs: levelBuffs(enemy) }),

      onBattleStart: () => {
        if (lv.major(2)) battle.party.gainEnergy(me, BATTLE_START_ENERGY)
        // E2: enemies entering combat take 20% more DMG. A debuff on every enemy, from the start; not an action, so no
        // talent of anyone's fires for it. Fribbels adds the 20% itself, from the eidolon and its `e2Vulnerability` switch.
        if (e >= 2) {
          for (const enemy of battle.enemies.ids) {
            timeline.modifiers.apply({ id: id.e2Vulnerability, target: enemy, source: me, debuff: true })
          }
        }
      },
    }
  },
}
