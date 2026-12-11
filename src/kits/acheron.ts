import { certain } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { Kit, KitInstance } from './kit'

/**
 * Acheron (1308), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1308`).
 * All traces are taken as unlocked, as Fribbels does.
 *
 * - No energy. The Ultimate needs 9 Slashed Dream. Points past 9 become Quadrivalent Ascendance
 *   (up to 3), each of which gives 1 Slashed Dream and 1 Crimson Knot back after an Ultimate.
 * - Crimson Knot is a mark on an enemy (not a debuff; `AvatarStatusConfig` StatusType Other), with no cap per enemy
 *   (`MAvatar_Acheron_00_PassiveFlag01` has no MaxLayer; framework review-acheron-1308-2026-12 #13).
 * - Talent: when any unit inflicts a debuff on an enemy while using an ability, +1 Slashed Dream and 1 Crimson Knot, once per ability use.
 *
 * Debuffs outside an ally action (local fork, 2026-12-11; DESIGN.md "Debuffs inflicted and ability uses"), decoded from
 * `MAvatar_Acheron_00_PassiveUltra` and the enemy-side `MAvatar_Acheron_00_OnListenDeBuffAdd`:
 * - The window: `CheckParamFlagCallBack` `CallBackBefore_OnListenBeforeSkillUse` and `CallBackBefore_OnListenInsertAbilityStart` (any
 *   unit, either team) remove the once-per-use mark `MAvatar_Acheron_00_RuondDeBuffCD` and set `MDF_SkillUseFlag` 1;
 *   `CallBack_SettleSkillOrInsertAbility`, `OnListenTurnEnd` and `OnListenTurnPhase2Begin` set it back to 0. The trigger
 *   (`OnListenDeBuffAdd` `OnModifierOnStack`, a Debuff-type modifier on an enemy) needs the flag at 1, no mark and no
 *   `Skill03_Special`; it adds 1 Slashed Dream (`ModifySpecialSP`) and the mark. So the limit is keyed per skill use or inserted
 *   ability, of anyone: each ally action, and each ENEMY action, is one use. The engine: `actionUsed` for ally actions (unchanged),
 *   `abilityUseEnded` for an enemy's action (`Enemies` opens one use per action) and for a Technique's battle entry.
 * - Technique entries: `OnListenModifierOnStack` (on her) also triggers on a debuff on a `TeamDark` unit while `OnEnterBattleFlag` is 1,
 *   set between `CallBackBefore_MazeSkillEnterBattle` and `CallBackAfter_MazeSkillEnterBattle` (each removes the mark): debuffs a
 *   Technique inflicts on entering combat count, once per Technique (`Battle.techniqueEntry`: Jiaoqiu's Ashen Roast, Welt's
 *   Imprisonment, Anaxa's Wind Weakness, Pela's DEF cut, Gallagher's Besotted, Along the Passing Shore's Mirage Fizzle on her own Technique
 *   hit).
 * - Knots: inside the window the knot waits for the settle and goes to `AcheronPassiveSkillTarget`: for an enemy's action that is the
 *   acting enemy (its union with its skill targets, the allies, sorted by knots, rank and debuff count); outside it (a Technique
 *   entry) `Acheron_CheckCurrentSpecialSPChange` places it at once on `AcheronPassiveModifierTarget`, the enemy with the most knots.
 * - Outside every window nothing counts: Seared Scent's stacks on a new wave's enemies, a respawn's (created by the level:
 *   `OnCharacterCreateFlag` clears the flag), her own E4 vulnerability at battle start. Seared Scent on an enemy summoned during an
 *   enemy's action counts for that action (once).
 *
 * Decoded from the ability config (`Config/ConfigAbility/Avatar/Avatar_Acheron_00_Ability.json`; framework review
 * review-acheron-1308-2026-12, fixes 2026-12-10):
 * - Knots follow the Slashed Dream actually gained (`MAvatar_Acheron_00_PassiveUltra` `OnAbilityPropertyChange CurrentSpecialSP`, template
 *   `Acheron_CheckCurrentSpecialSPChange`): a gain clamped away at 9 adds no knot, only Quadrivalent Ascendance (#5). The Skill's own
 *   point, the talent's, E2's, the follow-up's and Quadrivalent Ascendance's all go through it.
 * - Her own Ultimate does not feed her talent: `OnListenDeBuffAdd` and the knot template are gated on her not holding
 *   `MAvatar_Acheron_00_Skill03_Special`, which she holds for the whole Ultimate (#3; text: "Crimson Knot cannot be applied to enemies
 *   during the Ultimate"). So Along the Passing Shore's Mirage Fizzle on her Ultimate's hits gives nothing.
 * - The Ultimate's All-Type RES -20% is a debuff (`MAvatar_Acheron_00_AllDamageTypeResistance`, `AvatarStatusConfig` 10013082 StatusType
 *   Debuff) put on every enemy at `Skill03_Phase02` and removed at the end of `Skill34_Phase02` (#2). The kit puts it on as a debuff for
 *   the whole Ultimate, so her E1, Good Night and Sleep Well and Pioneer Diver count it on every Ultimate hit; the RES itself stays
 *   priced by Fribbels (`talentResPen` on the ULT action kind), so the modifier carries no stat.
 * - Quadrivalent Ascendance pays out every stack at once after the Ultimate (`UltraSkillSpareCount_PointB1` `OnDestroy`:
 *   `ModifySpecialSP + MDF_UltraSkillSpareCount`, its layer count; it removes itself at the Ultimate's settle) (#4).
 * - A defeated enemy's knots (or one that left the field) go to the enemy with the most knots (talent text; `PassiveFlag01`
 *   `OnBeingLimbo` / `OnListenCharacterEscape` add them to `Limbo_Count`); with nobody left in the wave they wait and are placed on the
 *   next wave at its entry (`Acheron_LimboTransfer` at `OnWaveMonster`) or at the next turn start (`OnListenAllowAction`: a Pure Fiction
 *   respawn, which is not a wave) (#1). A dead Acheron leaves none (`RemoveWhenCasterDead`).
 * - Technique (`SkillMaze_Acheron_Modifier` `OnEnterBattle`, no wave predicate on the modifier, never removed, so at every wave entry in
 *   every mode; DESIGN.md "No wave predicate"): one Quadrivalent Ascendance stack (MaxLayer 3) and 200% ATK Lightning to all enemies
 *   (SkillMaze param 0). Wave 1: no Toughness (the `ByCompareWaveCount Greater 1` check fails: its `FailedTaskList` has no StanceValue).
 *   Later waves: `Stance_One` = the Technique's `ShowStanceList` [0] = 60 to each enemy, whatever its weaknesses
 *   (`MAvatar_Acheron_00_SkillMazeWeakType_BUFF` ForceStanceDamage) (#7). The hit is AttackType Maze: dealt with `Battle.techniqueAttack`
 *   (outside any action) and priced per 100% ATK on her Basic ATK request with The Abyss and E6's "regarded as Ultimate DMG" switched
 *   off for it (`nihilityTeammatesBuff`, `e6UltBuffs`: the hit's DamagePercentage is the plain SkillMaze value, not multiplied by
 *   the Abyss ratio). Approximation: a Basic ATK DMG bonus from her gear would apply to it (none in her kit).
 * - E4's Ultimate DMG vulnerability goes on every enemy that enters combat, also later waves and respawns
 *   (`Rank04_Listen_OnCharacterCreate`) (#16).
 *
 * Expected-value stacks (DESIGN.md, K22). A debuff that landed with a probability (a random-target hit) gives the talent's
 * Slashed Dream and Crimson Knot at the chance that at least one debuff landed in the action, so Slashed Dream and knots
 * are numbers that can be fractional. The chance is 1 - the product over the debuffed enemies of the chance none landed on
 * each (`actionUsed.debuffChance`; enemies taken as independent, which overstates it slightly when one random hit can
 * only land on one of them; any enemy hit for certain makes it 1). The knot goes to the debuffed enemy with the most knots:
 * the enemies are ranked (the primary wins ties) and each gets the chance that it is debuffed and no higher-ranked one is,
 * scaled by the share of the gain that was not clamped at 9.
 * Thresholds that read these numbers are thresholds on an expected value (DESIGN.md, "Known approximations"):
 * - the Ultimate at 9 Slashed Dream is available when the expected Slashed Dream is 9 (within 1e-9): a discrete action
 *   cannot be scaled by a chance, so it waits for the expected value, not for the chance of 9;
 * - a Rainblade "hits a knotted enemy" (Thunder Core, the detonation) counts min(1, knots held) of an occurrence, the
 *   chance of a knot being there when the knots are 0 or 1 with that mean (exact for whole knots);
 * - the Affinitive Eidolon follow-up needs "an enemy that has Crimson Knot": it is used at the chance that some enemy the
 *   attack hit had one (K21: the follow-up's damage, toughness and stack are scaled by it, and what it did not use of
 *   its once-per-turn stays available to the next attack). Its `actionUsed` still reports the hits it would have made.
 * All three are exact whenever the knots are whole numbers, as they are with deterministic debuffs.
 *
 * Who she aims at: the enemy with the most Crimson Knots, which is the primary target unless a
 * teammate's debuff put knots elsewhere (DESIGN.md, K2 and K3). Stacks the text puts on "a random enemy" (Red Oni, Quadrivalent
 * Ascendance, knots carried into a new wave) go on the primary target (K2).
 *
 * Thunder Core's +30% is applied from the hit after the Rainblade that grants it (DESIGN.md: settled by Smitty in game 2026-11-15,
 * "the buff icon appears after the slash"). The ability config adds the stack first (`Skill31/32/33_Phase02`: `Acheron_HitFlower`
 * before `DamageByAttackProperty`; framework review #6), which would put it on the granting Rainblade too: kept as recorded until the
 * user decides (design question in the fixes report).
 *
 * IN-GAME CHECKs (framework review-acheron-1308-2026-12; readings kept):
 * - IG-1 (data reading, implemented): three Quadrivalent Ascendance stacks all pay out after one Ultimate (Slashed Dream 3 right after).
 * - IG-2: a teammate's debuffing attack on an enemy without knots right after her Ultimate: the talent's knot is placed first (its
 *   listener is registered first), so the same attack triggers the Affinitive Eidolon follow-up. The data does not order the talent's
 *   knot (placed at the ability's settle) against the follow-up's `OnAfterBeingAttacked`.
 * - IG-5 (data reading, implemented): a debuff landing at 9 Slashed Dream adds no knot.
 * - Where the talent's knot goes when several enemies are debuffed: the debuffed enemy with the most knots (text). The data's target
 *   alias (`AcheronPassiveSkillTarget`) draws from the ability's targets, not only the debuffed ones (review #14: the same enemy in
 *   the usual case).
 * - AC-DT1 (reading, implemented): the window is open when the acting enemy's own `OnBeforeSkillUse` runs (Jiaoqiu's Zone stack),
 *   reading "CallBackBefore" as before the whole skill-use event. Otherwise the Zone's stacks give nothing.
 * - AC-DT2 (reading, implemented): a Technique entry's debuffs count at every wave the Technique acts on, and each Technique is its own
 *   entry (two debuffing Techniques: 2 Slashed Dream). The data shows the flag, not how often the battle opens the window.
 * - AC-DT3 (reading, implemented): Trend of the Universal Market's Burn on an attacking enemy, inside that enemy's action, counts.
 * - AC-DT4 (data reading, implemented): an enemy action's knot goes to the acting enemy, not to the enemy with the most knots.
 * - Downed (data, 2026-12-11 user decision): no Slashed Dream from any use while she is downed, an ally's action included
 *   (`MAvatar_Acheron_00_PassiveUltra`, the enemies' `OnListenDeBuffAdd`: `RemoveWhenCasterDead`). E2's stack is in the same
 *   PassiveUltra (`OnPhase1`, her own turn), which a downed unit never reaches. Her knots go from every enemy when she is downed
 *   (`MAvatar_Acheron_00_PassiveFlag01`: `RemoveWhenCasterDead`), waiting ones too (`Acheron_LimboTransfer` is in PassiveUltra), and
 *   do not come back (no callback re-adds them; the engine has no ally revive). Held at 1 HP or below 0 (guards, a backup, negative
 *   HP) she is not dead and keeps them. Open review item: the Affinitive Eidolon listener (`ExRank01_Listener`, not
 *   `RemoveWhenCasterDead`) has no downed check of its own; it reads the knots, so with them gone it no longer fires.
 *
 * Toughness (K7), internal units from `node tools/gamedata/kit-text.mjs 1308` ("toughness a/b/c": the
 * designated target / every enemy / adjacent): Basic 30/0/0, Skill 60/0/30, each Rainblade 15/15/0, Stygian
 * Resurge 0/15/0. The 15 to every enemy of a Rainblade goes with its Crimson Knot detonation, so a Rainblade on
 * an enemy with no knots removes only the 15 on its target. A full-knot Ultimate removes 105 from the primary
 * target, which is Fribbels' 35 (`toughnessDmg(35)`, vendor/hsr-optimizer/src/lib/conditionals/character/
 * 1300/Acheron.ts:287) times 3. Her Ultimate ignores weaknesses (talent text); from E6 so do her Basic ATK and
 * Skill. Thunder Core's six hits have no toughness in the game data.
 * The Affinitive Eidolon's follow-up, from the data (`ExRank01_Insert_Phase02`; review #9): 30 to every enemy on the 300% AoE part
 * (`StanceValue 30`), none on the bounces, following weaknesses (no `ForceStanceDamage`; not inside the Ultimate).
 */

const MAX_SLASHED_DREAM = 9
const MAX_QUADRIVALENT = 3
const MAX_THUNDER_CORE = 3
/** Thunder Core lasts 3 turns of hers (PointB3 param 2). */
const THUNDER_CORE_TURNS = 3
/** Expected-value stacks (K22) are compared with this tolerance, so a sum that should reach 9 does. */
const EPSILON = 1e-9
const THUNDER_CORE_HIT = 0.25
const THUNDER_CORE_HITS = 6
const FOLLOW_UP_AOE = 3.0
const FOLLOW_UP_BOUNCE = 0.8
const FOLLOW_UP_BOUNCES = 6
/** The Technique's wave-start hit: 200% ATK to all enemies (Technique 130807 param 0). */
const TECHNIQUE_ATK = 2.0

/** Toughness per part, internal units (see the header). */
const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_RAINBLADE = 15
const TOUGHNESS_RAINBLADE_ALL = 15
const TOUGHNESS_STYGIAN_RESURGE = 15
const TOUGHNESS_FOLLOW_UP_AOE = 30
/** The Technique's hit from wave 2 on: `Stance_One`, its `ShowStanceList` [0] (130807 toughness 60/0/0), on each enemy. */
const TOUGHNESS_TECHNIQUE = 60

/**
 * In-game hits of the multi-hit parts (`HitPart.hitSplit`: the opt-in Monte Carlo crit draw only; local fork 2026-12-11, NouSR DESIGN.md
 * "One crit per in-game hit"), from `Avatar_Acheron_00_Ability.json` HitSplitRatio (the BySkillPointActivated Success / Failed branches
 * hold the same hits): Skill 4 hits on the target and on each adjacent enemy (Skill02_Phase02); Rainblades 1, 2 and 3 are Skill31,
 * Skill32 and Skill33_Phase02 (2 hits, 3 hits, 1 hit); Stygian Resurge 2 hits (Skill34_Phase02). Every other part is one hit (the
 * knot detonation `Acheron_TiggerFlower`, each Thunder Core and Affinitive bounce, the Affinitive AoE, Basic ATK).
 */
const SKILL_SPLIT: readonly number[] = [0.1, 0.1, 0.1, 0.7]
const RAINBLADE_SPLITS: readonly (readonly number[] | undefined)[] = [[0.5, 0.5], [0.3, 0.3, 0.4], undefined]
const STYGIAN_RESURGE_SPLIT: readonly number[] = [0.1, 0.9]

const KNOT = 'acheron.crimson_knot'
const THUNDER_CORE = 'acheron.thunder_core'
const E4_VULNERABILITY = 'acheron.e4_ultimate_vulnerability'
/** The Ultimate's All-Type RES reduction, a debuff on every enemy while the Ultimate lasts (priced by Fribbels, so no stat here). */
const ULTIMATE_RES_DOWN = 'acheron.ultimate_res_down'

/** Ability multipliers by eidolon. E3 raises the Ultimate and Basic ATK, E5 the Skill. */
export function acheronScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skillMain: eidolon >= 5 ? 1.76 : 1.6,
    skillAdjacent: eidolon >= 5 ? 0.66 : 0.6,
    rainblade: eidolon >= 3 ? 0.2592 : 0.24,
    /** Per Rainblade that removes knots: this much to all enemies, plus this much again per knot removed. */
    knot: eidolon >= 3 ? 0.162 : 0.15,
    stygianResurge: eidolon >= 3 ? 1.296 : 1.2,
  }
}

export const Acheron: Kit = {
  characterId: '1308',
  path: 'Nihility',
  element: 'Lightning',
  maxEnergy: 0,
  // Fribbels has no buffed version of her: only the original kit (K13).
  abilityVersions: [0],

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const s = acheronScalings(e)

    let slashedDream = 0
    let quadrivalent = 0
    /** How much of the follow-up's once-per-turn has been used this turn: 0 to 1 (K21, fractional when it fired at a chance). */
    let followUpUsed = 0
    /** Knots of enemies that left the field with nobody left to take them (`Limbo_Count`), placed when enemies are back. */
    let limboKnots = 0
    /** Her Technique was used before the battle: its effects come at every wave. */
    let techniqueUsed = false
    /** True while her Technique's wave-start hit is being priced (The Abyss and E6 do not apply to it). */
    let techniqueHitting = false

    const knots = (enemy: UnitId) => timeline.modifiers.get(enemy, KNOT)?.stacks ?? 0
    const setKnots = (enemy: UnitId, stacks: number) => {
      if (stacks > EPSILON) timeline.modifiers.apply({ id: KNOT, target: enemy, source: me, stacks })
      else timeline.modifiers.remove(enemy, KNOT)
    }
    /** The enemy with the most knots among the candidates; the primary target wins ties. */
    const mostKnotted = (candidates: readonly UnitId[] = battle.enemies.ids) => {
      let best = candidates.includes(battle.primary) ? battle.primary : candidates[0]!
      for (const enemy of candidates) if (knots(enemy) > knots(best) + EPSILON) best = enemy
      return best
    }
    /** The candidates in the order the knot would go to them: most knots first, the primary target first among equals, then in the order given. */
    const rankByKnots = (candidates: readonly UnitId[]) =>
      [...candidates].sort((a, b) => {
        const byKnots = knots(b) - knots(a)
        if (Math.abs(byKnots) > EPSILON) return byKnots
        return (a === battle.primary ? 0 : 1) - (b === battle.primary ? 0 : 1) || candidates.indexOf(a) - candidates.indexOf(b)
      })
    const thunderCore = () => timeline.modifiers.get(me, THUNDER_CORE)?.stacks ?? 0

    /** Adds Slashed Dream up to 9, the rest to Quadrivalent Ascendance (up to 3). Returns the Slashed Dream actually gained. */
    const gainSlashedDream = (n: number) => {
      const before = slashedDream
      const total = before + n
      slashedDream = Math.min(MAX_SLASHED_DREAM, total)
      quadrivalent = Math.min(MAX_QUADRIVALENT, quadrivalent + Math.max(0, total - MAX_SLASHED_DREAM))
      return slashedDream - before
    }
    /** `amount` Slashed Dream, and a knot on `enemy` for each point actually gained (a gain clamped at 9 adds none). */
    const gainStack = (enemy: UnitId, amount = 1) => {
      const gained = gainSlashedDream(amount)
      if (gained > EPSILON) setKnots(enemy, knots(enemy) + gained)
    }
    /** Knots waiting for an enemy (`Acheron_LimboTransfer`): onto the enemy with the most, once there is one. */
    const placeLimboKnots = () => {
      if (limboKnots <= EPSILON || battle.enemies.ids.length === 0) return
      const target = mostKnotted()
      setKnots(target, knots(target) + limboKnots)
      limboKnots = 0
    }

    /** The Technique's hit at a wave: 200% ATK to all enemies; from wave 2 on with 60 Toughness whatever the weakness. */
    const techniqueHit = (wave: number) => {
      techniqueHitting = true
      try {
        // One Technique entry: a debuff its hit inflicts (Along the Passing Shore's Mirage Fizzle) feeds the Talent (see the header).
        battle.techniqueEntry(me, () => {
          battle.techniqueAttack({
            attacker: me,
            ability: 'BASIC',
            parts: [{ shape: 'aoe', scaling: TECHNIQUE_ATK, hit: 0, ...(wave > 1 && { toughness: TOUGHNESS_TECHNIQUE, ignoresWeakness: true }) }],
          }, wave)
        })
      } finally {
        techniqueHitting = false
      }
    }

    /**
     * The Talent for one ability use that inflicted debuffs on `debuffed` (K22 chances): 1 Slashed Dream at the chance that at least one
     * landed, and its knot (for the points actually gained, #5) on `knotOn` when given, else shared over the debuffed enemies as the
     * landing chances say, the one with the most knots first.
     */
    const talent = (debuffed: readonly UnitId[], debuffChance: Record<UnitId, number>, knotOn?: UnitId) => {
      if (debuffed.length === 0) return
      let none = 1
      for (const enemy of debuffed) none *= 1 - (debuffChance[enemy] ?? 0)
      const landed = 1 - none
      if (landed <= EPSILON) return
      const gained = gainSlashedDream(landed)
      if (gained <= EPSILON) return
      if (knotOn !== undefined) {
        setKnots(knotOn, knots(knotOn) + gained)
        return
      }
      const share = gained / landed
      let nobodyAhead = 1
      for (const enemy of rankByKnots(debuffed)) {
        const chance = debuffChance[enemy] ?? 0
        setKnots(enemy, knots(enemy) + share * nobodyAhead * chance)
        nobodyAhead *= 1 - chance
      }
    }

    // Talent: a debuff landing during any ally action. Once per action, on the debuffed enemy with the most knots, at the chance
    // that a debuff landed (K22, see the header). Not during her own Ultimate (`Skill03_Special` gate, #3). None while she is downed:
    // `MAvatar_Acheron_00_PassiveUltra` and the enemies' `OnListenDeBuffAdd` are `RemoveWhenCasterDead` (2026-12-11, user decision).
    timeline.bus.on('actionUsed', (action) => {
      if (battle.party.get(me).downed) return
      if (action.actor === me && action.kind === 'ultimate') return
      talent(action.debuffed, action.debuffChance)
    })
    // The same for the ability uses that are not ally actions (see the header, "Debuffs outside an ally action"): an enemy's action
    // (once per action; the knot on the acting enemy, `AcheronPassiveSkillTarget`) and a Technique's battle entry (once per Technique;
    // the knot at once on the enemy with the most, `AcheronPassiveModifierTarget`). None while she is downed (`RemoveWhenCasterDead`).
    timeline.bus.on('abilityUseEnded', ({ use, debuffed, debuffChance }) => {
      if (battle.party.get(me).downed || battle.enemies.ids.length === 0) return
      if (use.kind === 'enemyAction') talent(debuffed, debuffChance, battle.enemies.has(use.actor) ? use.actor : undefined)
      else if (use.kind === 'technique') talent(debuffed, debuffChance, mostKnotted())
    })

    timeline.bus.on('turnStart', (turn) => {
      placeLimboKnots()
      if (turn.unit !== me) return
      followUpUsed = 0
      // E2: at the start of her turn, 1 Slashed Dream and 1 knot on the enemy with the most.
      if (e >= 2) gainStack(mostKnotted())
    })

    // A defeated enemy's knots (or one that left the field) go to the enemy with the most knots, or wait for the next enemies (#1).
    timeline.bus.on('enemyDefeated', ({ enemy }) => {
      const held = knots(enemy)
      if (held <= EPSILON) return
      timeline.modifiers.remove(enemy, KNOT)
      if (battle.party.get(me).downed) return
      limboKnots += held
      placeLimboKnots()
    })

    // Downed: every Crimson Knot goes (`MAvatar_Acheron_00_PassiveFlag01` is `RemoveWhenCasterDead`), and so do knots waiting
    // for new enemies (`Acheron_LimboTransfer` runs only from `MAvatar_Acheron_00_PassiveUltra`, also `RemoveWhenCasterDead`).
    // Nothing brings them back: the modifier has no callback that re-adds them. A unit held up by a knockdown guard, a backup or
    // negative HP is not dead and keeps them (2026-12-11, user decision).
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit !== me) return
      for (const enemy of battle.enemies.ids) setKnots(enemy, 0)
      limboKnots = 0
    })

    timeline.bus.on('waveStarted', ({ wave }) => {
      // `OnWaveMonster`: the last wave's knots go to the new wave.
      placeLimboKnots()
      if (!techniqueUsed || battle.party.get(me).downed) return
      // Technique at a later wave: a Quadrivalent Ascendance stack, then 200% ATK with 60 Toughness on every enemy (#7).
      quadrivalent = Math.min(MAX_QUADRIVALENT, quadrivalent + 1)
      techniqueHit(wave)
    })

    // E4: every enemy that enters combat later (a new wave, a respawn, a summon) gets the vulnerability too (#16).
    if (e >= 4) {
      timeline.bus.on('unitAdded', ({ unit }) => {
        if (battle.enemies.known(unit)) timeline.modifiers.apply({ id: E4_VULNERABILITY, target: unit, source: me, debuff: true })
      })
    }

    // Affinitive Eidolon: after a teammate attacks an enemy that has Crimson Knot. Once per turn of hers.
    if (self.affinitiveEidolon) {
      timeline.bus.on('actionUsed', (action) => {
        if (followUpUsed >= 1 - EPSILON || action.actor === me || !battle.isAlly(action.actor) || battle.isDeparted(me)) return
        // The chance that some enemy the attack hit had a knot (a knot count below 1 is the chance of one being there).
        let none = 1
        for (const enemy of action.enemiesHit) none *= 1 - (action.hitChance[enemy] ?? 0) * Math.min(1, knots(enemy))
        const chance = 1 - none
        if (chance <= EPSILON) return
        const weight = Math.min(chance, 1) * (1 - followUpUsed)
        followUpUsed += weight
        battle.performAction(me, 'affinitive_follow_up', 'followUp', () => {
          battle.attack({
            attacker: me,
            ability: 'FUA',
            parts: [
              { shape: 'aoe', scaling: FOLLOW_UP_AOE * weight, hit: 0, toughness: TOUGHNESS_FOLLOW_UP_AOE * weight },
              { shape: 'bounce', scaling: FOLLOW_UP_BOUNCE * weight, hits: FOLLOW_UP_BOUNCES, hit: 0 },
            ],
          })
          gainStack(mostKnotted(), weight)
        })
      })
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, target: mostKnotted(), hit: 0, toughness: TOUGHNESS_BASIC, ignoresWeakness: e >= 6 }],
              })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              const target = mostKnotted()
              gainStack(target)
              battle.attack({
                attacker: me,
                ability: 'SKILL',
                parts: [{
                  shape: 'blast',
                  scaling: s.skillMain,
                  adjacent: s.skillAdjacent,
                  target,
                  hit: 0,
                  toughness: TOUGHNESS_SKILL,
                  adjacentToughness: TOUGHNESS_SKILL_ADJACENT,
                  ignoresWeakness: e >= 6,
                  hitSplit: SKILL_SPLIT,
                }],
              })
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => slashedDream >= MAX_SLASHED_DREAM - EPSILON,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              slashedDream = 0
              // The talent's RES reduction: a debuff on every enemy for the whole Ultimate (#2).
              for (const enemy of battle.enemies.ids) battle.applyDebuff({ id: ULTIMATE_RES_DOWN, target: enemy, source: me })
              for (let blade = 0; blade < 3; blade++) {
                const target = mostKnotted()
                const held = knots(target)
                const bladeSplit = RAINBLADE_SPLITS[blade]
                battle.attack({
                  attacker: me,
                  ability: 'ULT',
                  parts: [{
                    shape: 'single', scaling: s.rainblade, target, hit: 0, toughness: TOUGHNESS_RAINBLADE, ignoresWeakness: true,
                    ...(bladeSplit !== undefined && { hitSplit: bladeSplit }),
                  }],
                })
                if (held <= EPSILON) continue
                // Thunder Core: a Rainblade that hits a knotted enemy (min(1, knots) of one, see the header). 3 turns, refreshed each time.
                timeline.modifiers.apply({
                  id: THUNDER_CORE,
                  target: me,
                  source: me,
                  stacks: Math.min(MAX_THUNDER_CORE, thunderCore() + Math.min(1, held)),
                  duration: { turns: THUNDER_CORE_TURNS, tick: 'turnEnd' },
                })
                const removed = Math.min(3, held)
                setKnots(target, held - removed)
                battle.attack({
                  attacker: me,
                  ability: 'ULT',
                  parts: [{
                    shape: 'aoe',
                    scaling: s.knot * (Math.min(1, removed) + removed),
                    hit: 0,
                    toughness: TOUGHNESS_RAINBLADE_ALL,
                    ignoresWeakness: true,
                  }],
                })
              }
              // Stygian Resurge: all enemies, then every remaining knot is removed without detonating.
              battle.attack({
                attacker: me,
                ability: 'ULT',
                parts: [{ shape: 'aoe', scaling: s.stygianResurge, hit: 0, toughness: TOUGHNESS_STYGIAN_RESURGE, ignoresWeakness: true, hitSplit: STYGIAN_RESURGE_SPLIT }],
              })
              for (const enemy of battle.enemies.ids) setKnots(enemy, 0)
              battle.attack({
                attacker: me,
                ability: 'ULT',
                parts: [{ shape: 'bounce', scaling: THUNDER_CORE_HIT, hits: THUNDER_CORE_HITS, hit: 0 }],
              })
              // The end of `Skill34_Phase02`: the RES reduction goes.
              for (const enemy of [...battle.enemies.ids, ...battle.enemies.limbo]) timeline.modifiers.remove(enemy, ULTIMATE_RES_DOWN)
              // Quadrivalent Ascendance: after the Ultimate every stack pays out at once (#4), its knots on a random enemy (the primary, K2).
              if (quadrivalent > EPSILON) {
                const stacks = quadrivalent
                quadrivalent = 0
                gainStack(battle.primary, stacks)
              }
            }),
        },
      },

      quantities: {
        slashed_dream: () => slashedDream,
        crimson_knots: () => knots(mostKnotted()),
        quadrivalent_ascendance: () => quadrivalent,
        thunder_core: () => thunderCore(),
      },

      attackerState: (enemy) => ({
        characterConditionals: {
          // The kit deals the knot detonations and Thunder Core hits itself, part by part.
          crimsonKnotStacks: 0,
          stygianResurgeHitsOnTarget: 0,
          thunderCoreStacks: thunderCore(),
          // The Technique's hit is AttackType Maze: not Basic, Skill or Ultimate DMG, so neither The Abyss nor E6 applies to it.
          nihilityTeammatesBuff: !techniqueHitting,
          // A boolean kernel switch: priced in each debuff state and weighted (K21, `Battle.kernelResult`).
          e1EnemyDebuffed: certain(battle.debuffChance(enemy)),
          e4UltVulnerability: true,
          e6UltBuffs: !techniqueHitting,
        },
      }),

      // E4: enemies take 8% more Ultimate DMG from everyone. Fribbels checks the eidolon itself.
      teammateState: () => ({ characterConditionals: { e4UltVulnerability: true } }),

      onBattleStart: ({ techniques }) => {
        // Red Oni: 5 Slashed Dream, and 5 Crimson Knots on a random enemy (the primary target, K2).
        gainStack(battle.primary, 5)
        // Technique: one stack of Quadrivalent Ascendance at the start of the wave, and its 200% ATK hit (no Toughness at wave 1)
        // after every battle-start effect.
        if (techniques) {
          techniqueUsed = true
          quadrivalent = Math.min(MAX_QUADRIVALENT, quadrivalent + 1)
          battle.insertAtBattleStart(() => techniqueHit(1))
        }
        // E4: enemies entering combat are inflicted with the Ultimate DMG vulnerability. Fribbels
        // adds the 8% itself; what matters here is that every enemy now counts as debuffed (her
        // E1, and anyone else's "against debuffed enemies"). Not an ability use, so no talent stack.
        if (e >= 4) {
          for (const enemy of battle.enemies.ids) {
            timeline.modifiers.apply({ id: E4_VULNERABILITY, target: enemy, source: me, debuff: true })
          }
        }
      },
    }
  },
}
