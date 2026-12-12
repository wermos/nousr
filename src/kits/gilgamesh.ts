import type { Battle, Member } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'
import { GILGAMESH_SABER_ULT_MODIFIER, SABER_ID } from './saber'

/**
 * Gilgamesh (1509), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1509 .gamedata-merged`, dump `docs/kit-text/1509.txt`;
 * the collab characters live in the merged tables only) and his ability config (`.gamedata-full/Config/ConfigAbility/Avatar/
 * Avatar_Gilgamesh_00_Ability.json`; dynamic-value names from the character config's `DynamicValues` (`ConfigCharacter/Avatar/
 * Avatar_Gilgamesh_00_Config.json`: SkillParam / SkillTreeParam / SkillRank indexes) and the game's string hash). Destruction, Lightning,
 * 360 energy, ability version 0. Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/character/1500/Gilgamesh.ts`. Ability levels and
 * the three major traces follow the member's levels (K15, K15a; level table `data/levels/1509.json`, written by
 * `node tools/gamedata/level-tables.mjs 1509 --data .gamedata-merged`). Skill parameters below are `AvatarSkillConfig` ParamList
 * indexes: Basic ATK 150901, Skill 150902, Ultimate 150903, Talent 150904 ("Amuse Me to the Fullest", `SkillP01`) and 150905 ("I Grant
 * You Permission To Strike", `SkillP02`; both Talents are levelled by the one Talent node 1509004), Technique 150907 (`SkillMaze`).
 *
 * Interest (the config's `Avatar_Gilgamesh_00_KingCount`) is the kit's resource. Every gain goes through the template
 * `TAvatar_Gilgamesh_00_KingCount`: the count rises, the SPD modifier `MAvatar_Gilgamesh_00_PassiveSpeed` is set to SpeedAddedRatio =
 * Interest x 10% (SkillP01[3]; no cap in the data), and when Interest is 10 or more (SkillP01[1]) for the first time
 * (`Avatar_Gilgamesh_00_IsFirstTime`) he enters "Interest Piqued!" (the modifier `Avatar_Gilgamesh_00_Lazy` is removed and
 * `Avatar_Gilgamesh_00_DamageUp` disables his Basic ATK for the rest of the battle).
 *
 * Abilities
 * - Basic ATK (Halfhearted Blow): +1 Skill Point, +20 energy, 100% (E3: 110%) ATK to one enemy, toughness 30, 3 in-game hits 0.3 / 0.3 /
 *   0.4 (`Skill01_Phase02`). Before Interest Piqued he can use only it ("automatically uses Basic ATK": `Avatar_Gilgamesh_00_Lazy`,
 *   `AttachSkillTypeDisable Skill`); in the state it is disabled (`Avatar_Gilgamesh_00_DamageUp`, `AttachSkillTypeDisable Normal`).
 *   Fribbels BASIC hit 0.
 * - Skill (Gate of Babylon), only in Interest Piqued: no Skill Point cost (`AvatarSkillConfig` BPNeed -1, Saber's Skill has 1; Fribbels
 *   `skillPointsUsed(0)`), +30 energy. First "King's Acknowledgement" (`Avatar_Gilgamesh_DroneAnalysis`, LifeTime Skill02[5] = 3 of his
 *   turns): ignores 30% (E3: 33%; Skill02[4]) DEF (Fribbels `kingsAcknowledgement`). Then blast 280% (E3: 308%; Skill02[0]) / 140% (154%;
 *   Skill02[1]), toughness 60 / 30, 5 in-game hits 0.1 / 0.1 / 0.2 / 0.2 / 0.4 on the target and on each adjacent enemy. After it
 *   (`MAvatar_Gilgamesh_00_PassiveSpeed` OnAfterSkillUse Skill) Interest is cleared to 0 and the SPD modifier removed. Fribbels SKILL hit 0
 *   (the kit gives both parts' multiples).
 * - Ultimate (Enuma Elish): costs 360 (paid before the action starts, as Saber's), +5 energy, 400% (E5: 440%; Skill03[0]) ATK to all
 *   enemies (toughness 120 each), then 10 hits of 100% (110%; Skill03[1]) on random enemies (toughness 6 each). Fribbels ULT hit 0 for both
 *   parts. Usable before Interest Piqued too (the Lazy modifier's AI is `NoUltra`: it never casts it itself; READING GG-U).
 * - Talent 1 (Amuse Me to the Fullest): when a teammate (another ally, memosprites included: `AllTeammateWithUnselectable`) uses an
 *   Ultimate (`OnListenBeforeSkillUse`: at its `actionStarted`), "King's Burden" (`Avatar_Gilgamesh_Overcharge`, LifeTime SkillP01[0] = 3
 *   of his turns): his Ultimate DMG +40% (E5: 44%; SkillP01[2]; Fribbels `kingsBurden`). When another ally takes action
 *   (`Avatar_Gilgamesh_00_KingPassive_ListenAction`, `OnListenBeforeAction` of a light-team unit other than him, not a battle event):
 *   +1 Interest (READING GG-A: a Basic ATK or Skill action, as Cyrene's "take action"; not an Ultimate or a follow-up).
 * - Talent 2 (I Grant You Permission To Strike), the Joint ATK with Saber (1014). The attack tally (`Saber_Chain`, shown on Saber's team
 *   status) rises by 1 before each attack of Gilgamesh or Saber while it is below 8 (`Avatar_Gilgamesh_00_KingPassive`
 *   `OnListenBeforeAttack`, ParamEntity Saber or him, SkillP02[4] = 8). After any unit's attack, with the tally at 8, Saber in the team,
 *   both alive, neither Crowd Controlled (`STAT_CTRL`, `DisableAction`) nor departed (`MAvatar_Gilgamesh_00_Passive_Insert_Listener`
 *   `OnListenAfterAttack`), he inserts the Joint ATK (`TurnInsertAbility`, priority `AvatarInsertAttackSelf`; one queued at most):
 *   - his half (`Insert_Phase02`): 400% (E5: 440%; SkillP02[0]) ATK Lightning to all enemies, AttackType Insert (follow-up), toughness 60
 *     each (Stance_All), 4 in-game hits 0.2 / 0.2 / 0.2 / 0.4; +10 energy (the Talent's SPBase, its hits carry SPHitRatio 1); +3 Interest
 *     (SkillP02[2]); then the tally is reset to 0. Fribbels UNIQUE hit 0 (his `standardFua`).
 *   - Saber's half (`Insert_Phase02_Saber`, run by Saber): 600% (SkillP02[1] copied from HIS row, so his Talent level, not hers) of HER
 *     ATK Wind to all enemies, AttackType Insert, no toughness (no StanceValue), one hit; then `ModifySPNew FixedAddValue` 120
 *     (SkillP02[3]) fixed energy for her (overflow goes to her Blessing of the Lake store); then `Avatar_Gilgamesh_00_SaberUltraBuff` on
 *     her: her next Ultimate's DMG x 200% (E5: 216%; SkillP02[5]; `Avatar_Gilgamesh_00_SaberUltraBuff2` `Attacker_BaseDamageMultiRatio`,
 *     added OnBeforeSkillUse of her Ultimate and removed with the buff OnAfterSkillUse). Priced as her Fribbels UNIQUE hit 0 with her own
 *     conditionals (`src/kits/saber.ts`); the x2 is injected here (FINAL_DMG_MULTIPLY on her ULT attack while she holds
 *     `GILGAMESH_SABER_ULT_MODIFIER`), since Fribbels' `gilgameshFuaBuff` is all-or-nothing at Gilgamesh's E5 and the text's 120% at Talent
 *     Lv1 needs the level.
 *   If there is no enemy standing when it would insert (the attack that reached 8 cleared the wave), the config's
 *   `MAvatar_Gilgamesh_00_InsertCheckSelf` inserts it when the next wave appears (`OnWaveMonster`): the kit holds it until the field
 *   settles with enemies standing (IN-GAME CHECK GG-H).
 * - Technique (Enkidu): techniques on, wave 1 entry (`SkillMaze_Avatar_Gilgamesh_00_Modifier`, `ByCompareWaveCount Equal 1`): 200%
 *   (SkillMaze[1]) ATK Lightning to all enemies, no toughness, AttackType Maze (`Battle.techniqueAttack`, priced per 100% ATK on his plain
 *   BASIC hit 0 as Gallagher's and the Trailblazer (Remembrance)'s; Basic ATK DMG bonuses would wrongly apply, none in his kit), then +3
 *   Interest (SkillMaze[2]). It counts as his attack for the tally (READING GG-T).
 * - Epic's Opening (B1, PointB1 [2, 0.3, 2]): his own Ultimate +2 Interest (before its hits); another ally CHARACTER's Ultimate
 *   (`AllTeammateWithUnselectable.RemoveServant`): +2 Interest and fixed energy = 30% of the energy that Ultimate consumed
 *   (`Avatar_Gilgamesh_00_UltraSPListener`: the Ultimate's cost; 0 for a unit with a special energy (`MaxSpecialSP` > 0), which our kits
 *   declare as `maxEnergy` 0). Built as 30% of that member's Max Energy (`Party.maxEnergy`): every kit's Ultimate costs its full bar
 *   (IN-GAME CHECK GG-B1).
 * - Hero's Hauteur (B2, PointB2 [0.25, 6]): each Interest gained adds a layer of CRIT DMG +25%, at most 6, for the battle
 *   (`Avatar_Gilgamesh_TreeBuff2`, layers added by the raw positive change of Interest). Fribbels `herosHauteurStacks`.
 * - Hegemon's Strife (B3, PointB3 [0.2, 0.2, 140, 0.01, 1]): while he is on the field (`RemoveWhenCasterDead`), every ally
 *   (`AllTeamMemberWithUnselectable`, himself included) ATK +20% and CRIT DMG +20%, plus 1% each per point of that ally's Max Energy above
 *   140, at most +100% (Saber and he at 360: +120% / +120%). Fribbels `a6TeamBuff` (its mutual container reads the attacker's
 *   `baseEnergy`: the same formula).
 * - E1: King's Acknowledgement also gives his ATK +60% (Rank01[0]) and its DEF ignore to the teammates (halo `Avatar_Gilgamesh_
 *   DroneAnalysis_Halo`; Fribbels `kingsAcknowledgement` as attacker and as teammate); a Skill gives 40 fixed energy before its hits
 *   (`Avatar_Gilgamesh_00_Rank01_Happy` OnBeforeSkillUse). E2: +5 Interest at wave-1 entry (`Avatar_Gilgamesh_00_KingHappy`) and +5 at the
 *   start of each Ultimate (Skill03_Phase02, before the hits); the Skill's multiples +100% / +50% (Rank02[2] / [3]). E4: Energy
 *   Regeneration Rate +20% (Fribbels adds it to the combat stats only; the kit adds it to the party's rate, which the out-of-combat
 *   stats set). E6: the Ultimate's bounces +80% (Rank06[0]); every ally
 *   character All-Type RES PEN +20% (Fribbels `e6ResPen`); a teammate's Ultimate gives 1 Golden Rule (at most 3); his Ultimate consumes
 *   them all for CRIT DMG +100% each on that Ultimate (Fribbels `goldenRuleStacks`, while it is priced).
 *
 * Levels: below an ability's maximum the multiples scale by the table's ratio; the buffs Fribbels applies at the maximum (King's
 * Acknowledgement's DEF ignore, King's Burden's Ultimate DMG) get the difference injected (`DEF_PEN`, `DMG_PERCENT` on ULT). The Joint
 * ATK's two multiples and Saber's Ultimate factor follow HIS Talent level. A locked major trace turns its effect off.
 *
 * Pricing switches, all live: `herosHauteurStacks`, `interestSpdStacks` (Interest now), `kingsAcknowledgement`, `kingsBurden`,
 * `a6TeamBuff`, `e6ResPen`, `goldenRuleStacks` (only while his Ultimate is priced). As a teammate: `a6TeamBuff`, `kingsAcknowledgement`
 * (E1), `e6ResPen`, while he is not downed; Saber's Ultimate factor (injected).
 *
 * READINGS and IN-GAME CHECKs (also docs/in-game-checks.md):
 * - GG-A: "another ally target takes action" = a Basic ATK or Skill action of another ally (a character or a memosprite; not a summon
 *   such as Lightning-Lord); Ultimates, follow-ups (Saber's Joint half included: it is his action) and Elation Skills do not count.
 *   Check: Interest is the counter on his energy bar; does it rise after a teammate's Ultimate (beyond Epic's Opening's 2) or
 *   follow-up?
 * - GG-T: the tally counts every attack of the two, his Technique hit at battle entry included (Archer's `OnAfterAttack` reacts to a
 *   Technique hit, framework creator clears of MoC 1036 node 1). Check: after entering with his Technique, is Saber's counter at 1?
 * - GG-R: the Joint ATK's two halves run in parallel in the config and the tally reset is in his half; the kit resets after both, so
 *   neither half adds to it ("After using Joint Follow-Up ATK, resets the attack tally"). Check: Saber's counter right after a Joint ATK
 *   is 0 (built) or 1.
 * - GG-U: the Ultimate can be used before Interest Piqued.
 * - GG-E: Saber's x2 multiplies her whole next Ultimate (the AoE and the 10 hits), not the Break DMG or Additional DMG it sets off
 *   (`Attacker_BaseDamageMultiRatio` while her Ultimate is used; Fribbels gives it on ULT DMG only); a second Joint ATK before it does
 *   not stack (`AddModifier` again: one modifier).
 *
 * NOT MODELLED:
 * - The Talents' own "energy +10" lines other than the Joint ATK's (Talent 1 is never an action).
 * - Charm (`Skill21`, a Basic ATK mapped in under Charm): no enemy in our stages charms.
 * - The Technique's overworld part ("King's Permission"); its battle part is modelled.
 */

const MAX_ENERGY = 360
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const JOINT_ENERGY = 10
const PIQUED_AT = 10
const SPD_PER_INTEREST = 0.1
const KINGS_BURDEN_TURNS = 3
const KA_TURNS = 3
const TALLY_MAX = 8
const JOINT_INTEREST = 3
const SABER_JOINT_ENERGY = 120
const TECHNIQUE_ATK = 2
const TECHNIQUE_INTEREST = 3
const B1_TEAM_INTEREST = 2
const B1_ENERGY_SHARE = 0.3
const B1_OWN_INTEREST = 2
const B2_CD_PER_LAYER = 0.25
const B2_MAX_LAYERS = 6
const E1_SKILL_ENERGY = 40
const E2_ENTRY_INTEREST = 5
const E2_ULT_INTEREST = 5
const E2_SKILL_MAIN = 1.0
const E2_SKILL_ADJACENT = 0.5
const E4_ERR = 0.2
const E6_BOUNCE = 0.8
const E6_GOLDEN_MAX = 3
const ULT_HITS = 10

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT = 120
const TOUGHNESS_ULT_HIT = 6
const TOUGHNESS_JOINT = 60
/** In-game hits (`HitPart.hitSplit`: the opt-in Monte Carlo crit draw only). */
const BASIC_SPLIT = [0.3, 0.3, 0.4] as const
const SKILL_SPLIT = [0.1, 0.1, 0.2, 0.2, 0.4] as const
const JOINT_SPLIT = [0.2, 0.2, 0.2, 0.4] as const
/**
 * Saber's Ultimate factor multiplies her Ultimate's own hits only (Fribbels: `damageType ULT`), not the Break DMG or Additional DMG
 * the Ultimate sets off (READING GG-E).
 */
const SABER_ULT_FACTOR_EXCEPT = ['BREAK', 'SUPER_BREAK', 'DOT', 'EXTRA'] as const

export const GILGAMESH_ID = '1509'
export const INTEREST_SPD_MODIFIER = 'gilgamesh.interest_spd'
export const KINGS_BURDEN_MODIFIER = 'gilgamesh.kings_burden'
export const KINGS_ACK_MODIFIER = 'gilgamesh.kings_acknowledgement'

/** Skill ids in the level table (data/levels/1509.json). */
const ID = { basic: '150901', skill: '150902', ult: '150903', talent1: '150904', talent2: '150905' }

/** Ability numbers at the maximum level his eidolon allows (the in-game Lv6 / Lv7 and Lv10 / Lv12 lines). */
export function gilgameshScalings(eidolon: number) {
  const e3 = eidolon >= 3 // Skill +2, Basic ATK +1
  const e5 = eidolon >= 5 // Ultimate +2, Talent +2
  return {
    basic: e3 ? 1.1 : 1.0,
    skill: e3 ? 3.08 : 2.8,
    skillAdjacent: e3 ? 1.54 : 1.4,
    defIgnore: e3 ? 0.33 : 0.3,
    ult: e5 ? 4.4 : 4.0,
    ultHit: e5 ? 1.1 : 1.0,
    kingsBurden: e5 ? 0.44 : 0.4,
    joint: e5 ? 4.4 : 4.0,
    jointSaber: e5 ? 6.6 : 6.0,
    saberUlt: e5 ? 2.16 : 2.0,
  }
}

export const Gilgamesh: Kit = {
  characterId: GILGAMESH_ID,
  path: 'Destruction',
  element: 'Lightning',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const s = gilgameshScalings(e)
    const m = {
      basic: s.basic * lv.ratio('basic', ID.basic, 0),
      skill: s.skill * lv.ratio('skill', ID.skill, 0) + (e >= 2 ? E2_SKILL_MAIN : 0),
      skillAdjacent: s.skillAdjacent * lv.ratio('skill', ID.skill, 1) + (e >= 2 ? E2_SKILL_ADJACENT : 0),
      ult: s.ult * lv.ratio('ult', ID.ult, 0),
      ultHit: s.ultHit * lv.ratio('ult', ID.ult, 1) + (e >= 6 ? E6_BOUNCE : 0),
      joint: s.joint * lv.ratio('talent', ID.talent2, 0),
      jointSaber: s.jointSaber * lv.ratio('talent', ID.talent2, 1),
      saberUlt: s.saberUlt * lv.ratio('talent', ID.talent2, 5),
    }
    const defIgnoreDelta = lv.delta('skill', ID.skill, 4)
    const kingsBurdenDelta = lv.delta('talent', ID.talent1, 2)
    const b1 = lv.major(1)
    const b2 = lv.major(2)
    const b3 = lv.major(3)
    const saber = battle.members.find((x) => x !== self && x.kit.characterId === SABER_ID)
    // E4: a stat of his for the whole battle. Fribbels adds it in the kernel's combat stats only; the party's Energy Regeneration Rate
    // comes from the out-of-combat stats, so it is added here.
    if (e >= 4) party.setStats(me, { energyRegen: party.get(me).energyRegen + E4_ERR })

    let interest = 0
    let piqued = false
    let heroLayers = 0
    let tally = 0
    let goldenRule = 0
    /** Golden Rule consumed by the Ultimate being priced. */
    let pricingGolden = 0
    /** The Joint ATK is due but no enemy stood (`InsertCheckSelf`): insert it when the field settles with enemies. */
    let jointHeld = false
    /** (action serial, attacker) pairs already counted for the tally. */
    const counted = new Set<string>()

    const down = (unit: UnitId) => party.get(unit).downed
    const alive = () => !down(me)
    const ownTurns = (turns: number) => ({ turns, tick: 'turnEnd' as const })

    const refreshSpd = () => {
      if (interest > 0) modifiers.apply({ id: INTEREST_SPD_MODIFIER, target: me, source: me, spdPct: SPD_PER_INTEREST * interest })
      else modifiers.remove(me, INTEREST_SPD_MODIFIER)
    }
    const gainInterest = (n: number) => {
      if (n <= 0) return
      interest += n
      if (b2) heroLayers = Math.min(B2_MAX_LAYERS, heroLayers + n)
      refreshSpd()
      if (!piqued && interest >= PIQUED_AT) piqued = true
    }

    // ---- Talent 1: other allies' actions and Ultimates.
    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (actor === me || !battle.isAlly(actor) || !alive()) return
      if (kind === 'basic' || kind === 'skill') {
        gainInterest(1)
        return
      }
      if (kind !== 'ultimate') return
      modifiers.apply({ id: KINGS_BURDEN_MODIFIER, target: me, source: me, duration: ownTurns(KINGS_BURDEN_TURNS) })
      if (e >= 6) goldenRule = Math.min(E6_GOLDEN_MAX, goldenRule + 1)
      if (b1 && battle.isCharacter(actor)) {
        const consumed = party.get(actor).maxEnergy
        if (consumed > 0) party.gainEnergy(me, B1_ENERGY_SHARE * consumed, { fixed: true })
        gainInterest(B1_TEAM_INTEREST)
      }
    })

    // ---- Talent 2: the attack tally and the Joint ATK.
    // An attack of his or Saber's (one per action and attacker; a part that is only Additional DMG is not an attack). Counted when it
    // has resolved: the config counts it before (`OnListenBeforeAttack`), but nothing reads the tally in between.
    const attacked = new Set<number>()
    timeline.bus.on('attackResolved', ({ attacker, parts }) => {
      if (parts.every((p) => p.additional === true)) return
      const serial = battle.actionSerialInProgress
      // "After any unit attacks": the action in progress had an attack part.
      if (serial !== undefined) attacked.add(serial)
      if (attacker !== me && attacker !== saber?.key) return
      if (saber === undefined || tally >= TALLY_MAX) return
      if (serial !== undefined) {
        const key = `${serial}:${attacker}`
        if (counted.has(key)) return
        counted.add(key)
      }
      tally += 1
    })

    const canJoin = (): boolean => {
      if (saber === undefined || tally < TALLY_MAX) return false
      const sk = saber.key
      if (down(me) || down(sk)) return false
      if (battle.isImprisoned(me) || battle.isImprisoned(sk)) return false
      if (battle.isDeparted(me) || battle.isDeparted(sk)) return false
      return true
    }
    const joint = (saberKey: string) => {
      battle.performAction(me, 'joint_follow_up', 'followUp', () => {
        battle.attack({ attacker: me, ability: 'UNIQUE', parts: [{ shape: 'aoe', scaling: m.joint, hit: 0, toughness: TOUGHNESS_JOINT, hitSplit: JOINT_SPLIT }] })
        battle.attack({ attacker: saberKey, ability: 'UNIQUE', parts: [{ shape: 'aoe', scaling: m.jointSaber, hit: 0 }] })
        party.gainEnergy(saberKey, SABER_JOINT_ENERGY, { fixed: true })
        modifiers.apply({ id: GILGAMESH_SABER_ULT_MODIFIER, target: saberKey, source: me })
        party.gainEnergy(me, JOINT_ENERGY)
        gainInterest(JOINT_INTEREST)
        tally = 0
      })
    }
    const tryJoint = () => {
      if (!canJoin()) return
      if (battle.enemies.ids.length === 0) {
        jointHeld = true
        return
      }
      jointHeld = false
      joint(saber!.key)
    }

    timeline.bus.on('actionUsed', (action: EngineEvents['actionUsed']) => {
      const hadAttack = attacked.delete(action.serial)
      // Saber's Ultimate spends the Joint ATK's factor (OnAfterSkillUse), before anything it sets off.
      if (saber !== undefined && action.actor === saber.key && action.kind === 'ultimate') modifiers.remove(saber.key, GILGAMESH_SABER_ULT_MODIFIER)
      if (hadAttack) tryJoint()
    })
    timeline.bus.on('techniqueAttack', () => tryJoint())
    timeline.bus.on('enemyAttackDone', () => tryJoint())
    timeline.bus.on('fieldSettled', ({ standing }) => {
      if (jointHeld && standing > 0) tryJoint()
    })

    const basicAttack = () =>
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: m.basic, hit: 0, toughness: TOUGHNESS_BASIC, hitSplit: BASIC_SPLIT }] })
        party.gainEnergy(me, BASIC_ENERGY)
      })

    const skill = () =>
      battle.performAction(me, 'skill', 'skill', () => {
        if (e >= 1) party.gainEnergy(me, E1_SKILL_ENERGY, { fixed: true })
        modifiers.apply({ id: KINGS_ACK_MODIFIER, target: me, source: me, duration: ownTurns(KA_TURNS) })
        battle.attack({
          attacker: me,
          ability: 'SKILL',
          parts: [{
            shape: 'blast',
            scaling: m.skill,
            adjacent: m.skillAdjacent,
            hit: 0,
            toughness: TOUGHNESS_SKILL,
            adjacentToughness: TOUGHNESS_SKILL_ADJACENT,
            hitSplit: SKILL_SPLIT,
          }],
        })
        party.gainEnergy(me, SKILL_ENERGY)
        interest = 0
        refreshSpd()
      })

    const ultimate = () => {
      party.setEnergy(me, 0)
      battle.performAction(me, 'ultimate', 'ultimate', () => {
        party.gainEnergy(me, ULT_ENERGY)
        if (b1) gainInterest(B1_OWN_INTEREST)
        if (e >= 2) gainInterest(E2_ULT_INTEREST)
        pricingGolden = goldenRule
        goldenRule = 0
        try {
          battle.attack({
            attacker: me,
            ability: 'ULT',
            parts: [
              { shape: 'aoe', scaling: m.ult, hit: 0, toughness: TOUGHNESS_ULT },
              { shape: 'bounce', scaling: m.ultHit, hits: ULT_HITS, hit: 0, toughness: TOUGHNESS_ULT_HIT },
            ],
          })
        } finally {
          pricingGolden = 0
        }
      })
    }

    const kingsAck = () => modifiers.has(me, KINGS_ACK_MODIFIER)
    const injected = (): InjectedBuff[] => [
      ...(kingsAck() ? levelBuff('DEF_PEN', defIgnoreDelta, 'self', "Gilgamesh King's Acknowledgement DEF ignore") : []),
      ...(modifiers.has(me, KINGS_BURDEN_MODIFIER) ? levelBuff('DMG_PERCENT', kingsBurdenDelta, 'self', "Gilgamesh King's Burden", { abilityKind: 'ULT' }) : []),
    ]

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => !piqued, use: () => {
          if (piqued) throw new Error(`${me}: Basic ATK is disabled in Interest Piqued`)
          basicAttack()
        } },
        skill: { kind: 'skill', canUse: () => piqued, use: () => {
          if (!piqued) throw new Error(`${me}: Skill is disabled until Interest Piqued (Interest ${interest} < ${PIQUED_AT})`)
          skill()
        } },
        ultimate: { kind: 'ultimate', canUse: () => party.get(me).energy >= MAX_ENERGY - 1e-9, use: () => ultimate() },
      },

      quantities: {
        interest: () => interest,
        interest_piqued: () => piqued,
        attack_tally: () => tally,
        heros_hauteur: () => heroLayers,
        golden_rule: () => goldenRule,
        kings_acknowledgement: () => kingsAck(),
        kings_burden: () => modifiers.has(me, KINGS_BURDEN_MODIFIER),
        joint_held: () => jointHeld,
      },

      attackerState: () => {
        const buffs = injected()
        return {
          ...(buffs.length > 0 && { injectedBuffs: buffs }),
          characterConditionals: {
            herosHauteurStacks: b2 ? heroLayers : 0,
            interestSpdStacks: interest,
            kingsAcknowledgement: kingsAck(),
            kingsBurden: modifiers.has(me, KINGS_BURDEN_MODIFIER),
            a6TeamBuff: b3,
            e6ResPen: e >= 6,
            goldenRuleStacks: pricingGolden,
          },
        }
      },

      teammateState: (attacker: Member): TeammateState => {
        const on = alive()
        const buffs: InjectedBuff[] = []
        if (on && e >= 1 && kingsAck()) buffs.push(...levelBuff('DEF_PEN', defIgnoreDelta, 'team', "Gilgamesh King's Acknowledgement DEF ignore (E1)"))
        const spec = battle.attackInProgress
        if (saber !== undefined && attacker === saber && spec?.attacker === saber.key && spec.ability === 'ULT' && modifiers.has(saber.key, GILGAMESH_SABER_ULT_MODIFIER)) {
          buffs.push({
            stat: 'FINAL_DMG_MULTIPLY',
            value: m.saberUlt - 1,
            target: 'team',
            label: 'Gilgamesh Joint ATK: Saber Ultimate DMG x',
            exceptAbilityKinds: SABER_ULT_FACTOR_EXCEPT,
            exceptElation: true,
          })
        }
        return {
          ...(buffs.length > 0 && { injectedBuffs: buffs }),
          characterConditionals: {
            a6TeamBuff: b3 && on,
            kingsAcknowledgement: e >= 1 && on && kingsAck(),
            e6ResPen: e >= 6 && on,
          },
        }
      },

      onBattleStart: ({ techniques }) => {
        if (e >= 2) gainInterest(E2_ENTRY_INTEREST)
        if (techniques && battle.techniqueAffectsWave(1)) {
          battle.insertAtBattleStart(() => {
            if (!alive()) return
            battle.techniqueEntry(me, () => {
              battle.techniqueAttack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: TECHNIQUE_ATK, hit: 0, toughness: 0 }] }, 1)
            })
            gainInterest(TECHNIQUE_INTEREST)
          })
        }
      },
    }
  },
}
