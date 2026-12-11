import type { Battle, HitPart, Member } from '../battle/battle'
import { certain } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { ARCHER_ID } from './archer'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Rin Tohsaka (1508), from the in-game text (`node tools/gamedata/kit-text.mjs 1508 .gamedata-merged`; the collab characters live in
 * the game's `*LD` tables). Erudition, Quantum, 160 energy, ability version 0. Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/
 * character/1500/RinTohsaka.ts`. All traces are taken as unlocked, as Fribbels does, and every ability is at the level the eidolon gives
 * (Fribbels' `SKILL_BASIC_3_ULT_TALENT_5`, the same eidolons as the text). There is no level table for her (data/levels).
 *
 * Abilities
 * - Basic ATK (Bajiquan): +20 energy, +1 Skill Point, 100% (E3: 110%) ATK to one enemy, toughness 30.
 * - Skill (Jeweled Sword Zelretch): +30 energy, -1 Skill Point, 180% (E3: 198%) ATK to one enemy, toughness 60.
 * - Enhanced Skill (Second Magic Experiment), used instead while she holds 15 or more Gem Energy or there are 7 or more Skill Points
 *   (or, from E1, while she holds Shadow Gem): +30 energy, no fixed Skill Point cost. If there are more than 2 Skill Points it consumes
 *   them down to 2 and gains 2 Gem Energy per point (the Talent adds its own 1 per point on top, see below). Then 90% (E3: 99%) ATK to
 *   every enemy, toughness 60 each, then n = min(33, floor(Gem / 3)) bounces of 90% (99%), toughness 6 each, consuming 3 Gem each.
 *   Ladylike Poise refreshes after it.
 * - Ultimate (An Gal Ta Ki Gal Šè): costs 160, +5 energy. +1 Skill Point and every enemy takes 20% (E5: 22%) more DMG for 3 of its
 *   turns (a debuff; Fribbels' `ultDmgTakenDebuff`), both "when used", so before the hit. Then 600% (E5: 660%) ATK to the primary
 *   target (toughness 90) and 200% (220%) to every other enemy (toughness 60). Inbound Prosperity: +12 Gem.
 * - Talent (Gem Magecraft): 20 Gem at the start of battle. When an ally consumes or recovers Skill Points (`skillPointsChanged` with a
 *   non-zero delta), that ally (the event's `by`; a memosprite's owner) gets CRIT DMG +70% (E5: 77%) for 2 of its turns (Fribbels'
 *   `talentCdBuff`), and she gains 1 Gem per point changed.
 * - Talent (Freeform Tohsaka Style): after Archer's Skill (an `actionUsed` of the Archer member with action 'skill'), if there are 3 or
 *   fewer Skill Points or that was the 5th Skill of his Circuit Connection (his `circuit_skills` quantity), and it has not triggered
 *   since her last turn ended: a Joint follow-up (one action of hers, 'joint_follow_up'): her 300% (E5: 330%) ATK to every enemy
 *   (toughness 60, Fribbels' UNIQUE hit 0), Archer's 300% (330% at HER E5) of his ATK to every enemy (his UNIQUE hit 0, his damage), then
 *   +4 Skill Points (hers) and +10 energy for her.
 * - Technique (Conversion Charge): +10 Gem at the start of battle (techniques on).
 * - Elegant Conduct (trace): the Skill Point cap +2 (`Battle.raiseSkillPointCap`); ATK +150% and Quantum RES PEN +15% for her and for
 *   Archer (Fribbels' `elegantConduct`, which it applies to a teammate only when that teammate is Archer), always on.
 * - Ladylike Poise (trace): SPD +20% for 3 of her turns at the start of battle and after each Enhanced Skill (a timeline modifier, and
 *   Fribbels' `ladylikePoise` while it is up).
 * - Inbound Prosperity (trace): +12 Gem on each Ultimate.
 * - E1: an Enhanced Skill that consumes 30 or more Gem gives that much Shadow Gem. While she holds Shadow Gem the Skill is the Enhanced
 *   Skill, which then spends all the Shadow Gem instead (floor(Shadow / 3) bounces, at most 33), consumes no Skill Points, gains no Gem
 *   and consumes no Gem. E2: her Skill DMG +30%, and every ally's Skill DMG x1.3 while she is on the field (Fribbels' `e2Buffs`). E4: the
 *   Talent's CRIT DMG stacks twice on her (`e4TalentCdStacks`). E6: All-Type RES PEN +20% (`e6ResPen`); the Ultimate gives 24 more Gem
 *   and an extra turn (`Battle.grantExtraTurn`).
 *
 * Pricing: BASIC hit 0, SKILL hit 0 (Fribbels' one Skill hit: with `enhancedSkill` its multiple is 90% + 90% x `skillBounces` / enemies,
 * priced per 100%, so the kit asks for the AoE and the bounces itself), ULT hit 0, UNIQUE hit 0. Switches, all live: `enhancedSkill`,
 * `skillBounces`, `enhancedSkillSpConsumed` (the action's own values while it is priced), `talentCdBuff`, `elegantConduct`,
 * `ladylikePoise`, `ultDmgTakenDebuff` (the debuff on the priced enemy), `e2Buffs`, `e4TalentCdStacks`, `e6ResPen`.
 *
 * IN-GAME CHECK notes (the text does not settle these; Fribbels has none of them, so the most literal reading is taken):
 * - "When an ally consumes or recovers Skill Points": the buff goes to the ally who did (`by`); Skill Points recovered "for allies" by an
 *   ability (her Ultimate, the Joint ATK, Archer's E1) count as recovered by its user. A gain at the cap (delta 0) recovers nothing: no
 *   buff and no Gem.
 * - The Skill Point change of an action comes before its hit, so the CRIT DMG buff it gives counts for that same hit (an ally's Basic
 *   ATK, her Skill's cost, her Ultimate's +1). Fribbels' default (`talentCdBuff` on) agrees for her own Skill.
 * - The Enhanced Skill's Gem: 2 per point from the Skill plus 1 per point from the Talent (3 per point consumed), all before the bounces
 *   are counted. Gem has no cap.
 * - The Ultimate's toughness 90/60/0 read as 90 on the primary target and 60 on every other enemy (Fribbels prices 30 = 90 on the
 *   primary).
 * - The Joint ATK: the Skill Point check reads the pool right after Archer's Skill cost, before his E1 +2 (verified in game, ledger
 *   row 19; was read after the E1 Skill Points before); it triggers once his Skill action has resolved; its +4 Skill
 *   Points come after both halves of the damage; it is her action and counts as her attack (Archer's talent can follow it); her +10
 *   energy is the Freeform Tohsaka Style line's.
 * - E1's Shadow Gem Skill consumes no Skill Points ("does not trigger the effect that converts Skill Points into Gem Energy").
 * - The Gem Magecraft line's "energy +10" is not given (it has no attack and the text names no moment for it).
 *
 * NOT MODELLED:
 * - "Until there are no enemies with HP above 0" for the bounces, and the cap's loss when she leaves the field (enemies do not die, S6;
 *   a downed Rin keeps the raised cap).
 * - Ability levels below the maximum: there is no level table for her yet.
 */

const MAX_ENERGY = 160
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const JOINT_ENERGY = 10
const CAP_RAISE = 2
const START_GEM = 20
const TECHNIQUE_GEM = 10
const ENHANCE_GEM = 15
const ENHANCE_SKILL_POINTS = 7
const SP_FLOOR = 2
const GEM_PER_SP_SKILL = 2
const GEM_PER_BOUNCE = 3
const MAX_BOUNCES = 33
const ULT_GEM = 12
const E6_ULT_GEM = 24
const E1_SHADOW_THRESHOLD = 30
const JOINT_SKILL_POINTS = 4
const JOINT_SP_THRESHOLD = 3
const ARCHER_CIRCUIT_MAX = 5
const TALENT_CD_TURNS = 2
const POISE_SPD = 0.2
const POISE_TURNS = 3
const VULN_TURNS = 3
/** Fribbels' slider maximum for `enhancedSkillSpConsumed`. */
const FRIBBELS_MAX_SP_CONSUMED = 14

const TOUGHNESS_BASIC = 30
/**
 * Enhanced Skill AoE: 4 in-game hits of 0.25 (Avatar_TohsakaRin_00_Ability.json Skill21_Phase02: a loop of 3 then one more; the
 * ByCompareDynamicValue branches hold the same hits). Joint ATK: her half 5 hits of 0.2 (Insert_Phase02), Archer's half 4 hits of
 * 0.25 (Insert_Phase02_Archer) (`HitPart.hitSplit`, the opt-in Monte Carlo crit draw only; NouSR DESIGN.md "One crit per in-game hit").
 */
const ENHANCED_SKILL_SPLIT: readonly number[] = [0.25, 0.25, 0.25, 0.25]
const JOINT_RIN_SPLIT: readonly number[] = [0.2, 0.2, 0.2, 0.2, 0.2]
const JOINT_ARCHER_SPLIT: readonly number[] = [0.25, 0.25, 0.25, 0.25]
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ENHANCED_AOE = 60
const TOUGHNESS_BOUNCE = 6
const TOUGHNESS_ULT_PRIMARY = 90
const TOUGHNESS_ULT_OTHER = 60
const TOUGHNESS_JOINT = 60

export const RIN_ID = '1508'
export const TALENT_CD_MODIFIER = 'rin.gem_magecraft_crit_dmg'
export const POISE_MODIFIER = 'rin.ladylike_poise'
export const VULNERABILITY_MODIFIER = 'rin.ult_dmg_taken'

/** Ability numbers by eidolon (the in-game Lv6 / Lv7, Lv10 / Lv12 lines). */
export function rinScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e3 ? 1.1 : 1.0,
    skill: e3 ? 1.98 : 1.8,
    enhancedAoe: e3 ? 0.99 : 0.9,
    enhancedBounce: e3 ? 0.99 : 0.9,
    ult: e5 ? 6.6 : 6.0,
    ultOther: e5 ? 2.2 : 2.0,
    ultVulnerability: e5 ? 0.22 : 0.2,
    joint: e5 ? 3.3 : 3.0,
    talentCritDmg: e5 ? 0.77 : 0.7,
  }
}

interface Pricing {
  enhanced: boolean
  bounces: number
  spConsumed: number
}

export const RinTohsaka: Kit = {
  characterId: RIN_ID,
  path: 'Erudition',
  element: 'Quantum',
  maxEnergy: MAX_ENERGY,
  // Fribbels has no buffed version of her: only the original kit (K13).
  abilityVersions: [0],

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const me = self.key
    const e = self.eidolon
    const s = rinScalings(e)
    const modifiers = timeline.modifiers
    const archer = battle.members.find((m) => m !== self && m.kit.characterId === ARCHER_ID)

    // Elegant Conduct.
    battle.raiseSkillPointCap(CAP_RAISE)

    let gem = 0
    let shadow = 0
    let jointUsed = false
    let pricing: Pricing = { enhanced: false, bounces: 0, spConsumed: 0 }

    const down = () => party.get(me).downed
    // The Ultimate's DMG-taken debuff for hits no character makes (the MoC period's Let There Be Laughter).
    battle.registerEnemyDebuffs(`${me} Ultimate DMG taken`, (enemy) => ({
      vulnerability: battle.presence(enemy, VULNERABILITY_MODIFIER) * s.ultVulnerability,
    }))
    const cdStacks = (unit: UnitId) => modifiers.get(unit, TALENT_CD_MODIFIER)?.stacks ?? 0
    const enhancedNow = () => (e >= 1 && shadow > 0) || gem >= ENHANCE_GEM || battle.skillPoints >= ENHANCE_SKILL_POINTS
    const poise = () => modifiers.apply({ id: POISE_MODIFIER, target: me, source: me, spdPct: POISE_SPD, duration: { turns: POISE_TURNS, tick: 'turnEnd' } })

    // Gem Magecraft.
    timeline.bus.on('skillPointsChanged', (change) => {
      if (change.delta === 0 || down()) return
      gem += Math.abs(change.delta)
      const who = change.by === undefined ? undefined : battle.ownerOf(change.by)
      if (who === undefined || party.get(who).downed) return
      const stacks = who === me && e >= 4 ? Math.min(2, cdStacks(me) + 1) : 1
      modifiers.apply({ id: TALENT_CD_MODIFIER, target: who, source: me, stacks, duration: { turns: TALENT_CD_TURNS, tick: 'turnEnd' } })
    })

    // The Joint ATK's "3 or fewer" reads the pool right after the Skill's cost, before anything the Skill then recovers (Archer's
    // E1 +2). In game (ledger row 19, video 20.54.45 at 0:42–0:46): 5 -> 3 (cost) -> 5 (E1) and the Joint triggered.
    let afterArcherSkillCost: number | undefined
    timeline.bus.on('skillPointsChanged', (change) => {
      if (archer !== undefined && change.by === archer.key && change.delta < 0 && change.offset === undefined) afterArcherSkillCost = change.after
    })

    timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit === me) jointUsed = false
    })

    // Freeform Tohsaka Style.
    const joint = (archerKey: string) => {
      battle.performAction(me, 'joint_follow_up', 'followUp', () => {
        party.gainEnergy(me, JOINT_ENERGY)
        battle.attack({ attacker: me, ability: 'UNIQUE', parts: [{ shape: 'aoe', scaling: s.joint, hit: 0, toughness: TOUGHNESS_JOINT, hitSplit: JOINT_RIN_SPLIT }] })
        battle.attack({ attacker: archerKey, ability: 'UNIQUE', parts: [{ shape: 'aoe', scaling: s.joint, hit: 0, hitSplit: JOINT_ARCHER_SPLIT }] })
        battle.gainSkillPoints(JOINT_SKILL_POINTS)
      })
    }
    timeline.bus.on('actionUsed', (action) => {
      if (archer === undefined || action.actor !== archer.key || action.action !== 'skill') return
      const pool = afterArcherSkillCost ?? battle.skillPoints
      afterArcherSkillCost = undefined
      if (jointUsed || down() || battle.isDeparted(me) || party.get(archer.key).downed) return
      const fifth = Number(archer.instance.quantities?.circuit_skills?.() ?? 0) >= ARCHER_CIRCUIT_MAX
      if (!(pool <= JOINT_SP_THRESHOLD + 1e-9 || fifth)) return
      jointUsed = true
      joint(archer.key)
    })

    const priceWith = (p: Pricing, attack: () => void) => {
      pricing = p
      try {
        attack()
      } finally {
        pricing = { enhanced: false, bounces: 0, spConsumed: 0 }
      }
    }

    const enhancedSkill = () => {
      let bounces: number
      let spConsumed = 0
      let shadowGained = 0
      if (e >= 1 && shadow > 0) {
        bounces = Math.min(MAX_BOUNCES, Math.floor(shadow / GEM_PER_BOUNCE + 1e-9))
        shadow = 0
      } else {
        if (battle.skillPoints > SP_FLOOR) {
          spConsumed = battle.skillPoints - SP_FLOOR
          battle.spendSkillPoints(spConsumed)
          gem += GEM_PER_SP_SKILL * spConsumed
        }
        bounces = Math.min(MAX_BOUNCES, Math.floor(gem / GEM_PER_BOUNCE + 1e-9))
        gem -= GEM_PER_BOUNCE * bounces
        if (e >= 1 && GEM_PER_BOUNCE * bounces >= E1_SHADOW_THRESHOLD) shadowGained = GEM_PER_BOUNCE * bounces
      }
      const parts: HitPart[] = [{ shape: 'aoe', scaling: s.enhancedAoe, hit: 0, toughness: TOUGHNESS_ENHANCED_AOE, hitSplit: ENHANCED_SKILL_SPLIT }]
      if (bounces > 0) parts.push({ shape: 'bounce', scaling: s.enhancedBounce, hits: bounces, hit: 0, toughness: TOUGHNESS_BOUNCE })
      priceWith({ enhanced: true, bounces, spConsumed }, () => battle.attack({ attacker: me, ability: 'SKILL', parts }))
      shadow += shadowGained
      poise()
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => enhancedNow() || battle.skillPoints >= 1 - 1e-9,
          use: () => {
            const enhanced = enhancedNow()
            battle.performAction(me, enhanced ? 'enhanced_skill' : 'skill', 'skill', () => {
              party.gainEnergy(me, SKILL_ENERGY)
              if (enhanced) {
                enhancedSkill()
                return
              }
              battle.spendSkillPoints(1)
              battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'single', scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL }] })
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              // "When used": the Skill Point and the debuff come before the hit.
              battle.gainSkillPoints(1)
              for (const enemy of battle.enemies.ids) {
                battle.applyDebuff({ id: VULNERABILITY_MODIFIER, target: enemy, source: me, duration: { turns: VULN_TURNS, tick: 'turnEnd' } })
              }
              battle.attack({
                attacker: me,
                ability: 'ULT',
                parts: battle.enemies.ids.map((id) =>
                  id === battle.primary
                    ? { shape: 'single' as const, target: id, scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT_PRIMARY }
                    : { shape: 'single' as const, target: id, scaling: s.ultOther, hit: 0, toughness: TOUGHNESS_ULT_OTHER },
                ),
              })
              gem += ULT_GEM + (e >= 6 ? E6_ULT_GEM : 0)
              if (e >= 6) battle.grantExtraTurn(me)
            }),
        },
      },

      quantities: {
        gem_energy: () => gem,
        shadow_gem: () => shadow,
        skill_enhanced: () => enhancedNow(),
        /** The Joint ATK can still trigger before her turn ends. */
        joint_ready: () => !jointUsed,
      },

      attackerState: (enemy: UnitId) => ({
        characterConditionals: {
          enhancedSkill: pricing.enhanced,
          skillBounces: pricing.bounces,
          enhancedSkillSpConsumed: Math.min(FRIBBELS_MAX_SP_CONSUMED, pricing.spConsumed),
          talentCdBuff: cdStacks(me) > 0,
          elegantConduct: true,
          ladylikePoise: modifiers.has(me, POISE_MODIFIER),
          ultDmgTakenDebuff: certain(battle.presence(enemy, VULNERABILITY_MODIFIER)),
          e2Buffs: e >= 2,
          e4TalentCdStacks: e >= 4 && cdStacks(me) >= 2,
          e6ResPen: e >= 6,
        },
      }),

      teammateState: (attacker: Member, enemy: UnitId): TeammateState => ({
        characterConditionals: {
          // Fribbels gives it to the attacker only when the attacker is Archer, as the text says.
          elegantConduct: true,
          talentCdBuff: cdStacks(attacker.key) > 0,
          ultDmgTakenDebuff: certain(battle.presence(enemy, VULNERABILITY_MODIFIER)),
          e2Buffs: e >= 2 && !down(),
        },
      }),

      onBattleStart: ({ techniques }) => {
        gem += START_GEM + (techniques ? TECHNIQUE_GEM : 0)
        poise()
      },
    }
  },
}
