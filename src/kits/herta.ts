import type { Battle, HitPart, Member } from '../battle/battle'
import { certain, FROZEN } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'
import { hpFellTo } from '../engine/events'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Herta (1013, the 4-star Erudition character; not The Herta 1401), local fork 2026-12-06. Sources:
 * - the 4.7.0 in-game text: `node tools/gamedata/kit-text.mjs 1013 .gamedata-merged`;
 * - her ability config (`node tools/gamedata/fetch.mjs --extra Config/ConfigAbility/Avatar/Avatar_Herta_00_Ability.json`), read for
 *   what the text leaves open (hit split, when the HP checks happen, how Talent triggers add up); quoted below as "data";
 * - Fribbels' `vendor/hsr-optimizer/src/lib/conditionals/character/1000/Herta.ts` (the kernel prices every hit).
 * Ice, 110 energy. Fribbels prices the abilities at the levels her eidolon gives (E3: Skill Lv12, Basic ATK Lv7; E5: Ultimate Lv12,
 * Talent Lv12).
 *
 * Levels (K15, K15a; local fork 2026-12-11, data/levels/1013.json): every ability and the three major traces follow the member's
 * levels (`levelsModelled`). Below an ability's maximum its multiple is the one below times the table's ratio (Basic ATK 101301
 * parameter 0, Skill 101302 parameter 0, Ultimate 101303 parameter 0, Talent 101304 parameter 1; the Skill's +20% DMG, parameter 2,
 * and the 50% HP line, Talent parameter 0, are the same at every level). Major traces (AvatarSkillTreeConfig 1013101..1013103, the
 * text's order): B1 Efficiency (Skill DMG +25% more at >= 50% HP: Fribbels adds it with the Skill's own 20% on `enemyHpGte50`, so a
 * locked Efficiency injects -25% `DMG_PERCENT` on her Skill where that switch is on), B2 Puppet (Crowd Control resistance: not modelled
 * either way, so locked changes nothing), B3 Icing (Ultimate DMG +20% to Frozen enemies: `targetFrozen` gates only it in Fribbels, so it
 * stays off when locked). Minor traces: the kernel drops a locked one's stat.
 *
 * Numbers (kit text; base -> raised level): Basic 100% -> 110% (E3). Skill 100% -> 110% (E3), +20% DMG to an enemy at >= 50% HP,
 * +25% more with the trace Efficiency. Ultimate 200% -> 216% (E5), +20% DMG to Frozen enemies (trace Icing). Talent 40% -> 43% (E5).
 * Technique ATK +40% for 3 turns. Energy: Basic +20 and +1 SP, Skill +30 and -1 SP, Ultimate costs 110 and gives +5, Talent +5.
 * Toughness (internal units): Basic 30, Skill 30 (AoE), Ultimate 60 (AoE), Talent 15 per hit (AoE).
 *
 * Basic ATK: 110% on the primary target. E1: if that enemy's HP is at 50% or less, 40% Additional DMG on it (Fribbels' BASIC hit 1,
 * `enemyHpLte50`). Data: the HP is checked before the Basic's hit lands (Skill01 `OnBeforeHit`), so the Basic that takes it under 50%
 * gets no Additional DMG.
 * Skill: 110% on all enemies as two hits of 30% and 70% (data: `HitSplitRatio` 0.3 / 0.7, toughness split the same way: 9 / 21), each
 * hit checking the enemy's HP before it lands (Skill02 `OnBeforeHit`): +45% DMG (20% + Efficiency's 25%; Fribbels' `enemyHpGte50`)
 * while the enemy is at 50% HP or more. So the 70% hit loses the bonus on an enemy the 30% hit took under 50%.
 * Ultimate: 216% on all enemies; +20% DMG to an enemy that is Frozen (Fribbels' `targetFrozen`, read per enemy from the Freeze of an
 * Ice break). E6: after the hit, ATK +25% for 1 turn (Fribbels' `e6UltAtkBuff`). Data: the buff has `LifeStepImmediately`, read as
 * the engine's `countApplicationTurn`: cast in her own turn it ends with that turn, cast between turns it lasts to the end of her next.
 * IN-GAME CHECK (HE3): whether E6's ATK buff, from an Ultimate cast right after her own action, is still up in her next turn.
 *
 * Talent "Fine, I'll Do It Myself" (data: `Avatar_Herta_PassiveSkill01`, `Avatar_Herta_00_PassiveAtkReady_Ability`):
 * - A trigger is an ally's damage taking an enemy's HP from above 50% of its Max HP to 50% or lower (`enemyHpChanged` + `hpFellTo`).
 *   Data: `OnListenHPChange` on every enemy, the source on the allies' team (Herta herself included: "ally target" in the text), a
 *   per-enemy flag that is set when the enemy's HP is at or below 50% and cleared only when an HP change leaves it above 50%. So each
 *   enemy triggers once per fall below the line (again only after it was healed or entered a new phase above it). A defeating hit
 *   from above counts. Any ally damage counts (Break DMG and Additional DMG too: the data checks the source's team, not the attack
 *   type). Triggers add up (`Herta_Count`), and are dropped when a new wave appears (`OnWaveMonster`).
 * - The Follow-Up ATK: after an ally's attack (`OnListenAfterAttack`: an action with an attack part, `actionUsed`) with triggers
 *   pending, one Follow-Up action that hits ALL enemies once per pending trigger (data: a loop "while Herta_Count > 0 and an enemy is
 *   alive", 43% per hit, toughness 15 and +5 energy per hit: each loop hit has `SPHitRatio` 1). Her own Follow-Up hits that take
 *   another enemy under 50% add to the count during the loop, so the loop goes on. Her Follow-Up does not start another one when it
 *   ends (data: `MAvatar_Herta_Passive_Flag`); triggers left by reactions to it wait for the next ally attack. The listener runs after
 *   other reactions to the same action (low priority), so a teammate's after-attack Additional DMG that crosses the line is caught.
 *   Fribbels lumps the hits into one (`fuaStacks` x 43%); NouSR prices each hit as its own attack (fuaStacks 1), so a hit that breaks
 *   or crosses the line changes the next one. With 4 pieces of The Ashblazing Grand Duke (her equipped set) the stacks build across
 *   the loop's hits, all one Follow-Up: the set module prices hit k at the mean of its own instances' stacks (3 enemies: 2, 5, 7.67),
 *   which is Fribbels' lumped price at fuaStacks = k minus that at k - 1 (review-herta-1013.md item 1) except at the cap of 8, which
 *   Fribbels applies to the hit's mean (8) and the module to each instance (7 + 8 + 8). The kernel adapter hides the
 *   set from Fribbels' Herta finalizer, whose own model priced every hit as the first of a fresh Follow-Up (2026-12-06 fix).
 * - E2: each trigger (each loop hit, before it lands) adds CRIT Rate +3%, up to 5 stacks, for the rest of the battle (data: the stack
 *   is added inside the loop and never removed). Fribbels' `e2TalentCritStacks`.
 * - E4: Talent DMG +10% (Fribbels applies it to every FUA hit at E4).
 * IN-GAME CHECK (HE1): one Talent hit per enemy that fell under 50% (Fribbels' `fuaStacks` reading, and the data's loop): bring 3
 *   enemies under 50% with one AoE and count Herta's Follow-Up hits (3 expected).
 * IN-GAME CHECK (HE2): energy +5 per Talent hit (not per Follow-Up): note her energy before and after a 3-hit Follow-Up (+15 x ERR).
 *
 * HP needs an enemy profile with HP (both the generic MoC profile and every stage have it). Literal fallback for a profile without HP:
 * no Talent triggers (no HP to cross), the Skill's bonus on (the enemy counts as at full HP), no E1 Additional DMG.
 * On an enemy profile (enemies never die and are never healed) each enemy triggers the Talent at most once per battle.
 * HP is the engine's expected HP, so the 50% line is crossed by the expected damage (DESIGN.md, "Known approximations").
 *
 * Quantities: `talent_pending` (triggers waiting for an ally attack), `e2_stacks`, `e6_buff`, `technique_buff`.
 *
 * NOT MODELLED
 * - Puppet (+35% chance to resist Crowd Control debuffs) and the data's check that Herta is not crowd-controlled when a trigger
 *   happens: no ally CC in the engine.
 * - The Technique's own Attack hit (no toughness-only hit in the engine).
 */

const MAX_ENERGY = 110
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const TALENT_ENERGY = 5

const HP_LINE = 0.5
const SKILL_SPLIT = [0.3, 0.7] as const
const E1_ADDITIONAL = 0.4
/** Efficiency (B1): the Skill's DMG boost "increases by an extra 25%" (AvatarSkillTreeConfig 1013101 ParamList [0.25]). */
const EFFICIENCY_DMG = 0.25
const E2_MAX_STACKS = 5
const TECHNIQUE_TURNS = 3
const E6_TURNS = 1
/** A Follow-Up loop longer than this is a bug (every hit needs a new enemy falling under the line). */
const MAX_LOOP = 500

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 30
const TOUGHNESS_ULT = 60
const TOUGHNESS_TALENT = 15

export const TECHNIQUE_MODIFIER = 'herta.technique_atk'
export const E6_MODIFIER = 'herta.e6_atk'
export const TALENT_ACTION = 'talent_follow_up'

/** Ability multiples by eidolon (E3: Skill Lv12 and Basic ATK Lv7; E5: Ultimate and Talent Lv12). */
export function hertaScalings(eidolon: number) {
  const l3 = eidolon >= 3
  const l5 = eidolon >= 5
  return {
    basic: l3 ? 1.1 : 1.0,
    skill: l3 ? 1.1 : 1.0,
    ult: l5 ? 2.16 : 2.0,
    talent: l5 ? 0.43 : 0.4,
  }
}

export const Herta: Kit = {
  characterId: '1013',
  path: 'Erudition',
  element: 'Ice',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  // Ability levels and major traces (K15, K15a): every ability, and Efficiency (B1), Puppet (B2, not modelled), Icing (B3).
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = hertaScalings(e)
    // Below the maximum level the multiples scale by the table's ratio (1 at the maximum: nothing changes).
    const s = {
      basic: base.basic * lv.ratio('basic', '101301', 0),
      skill: base.skill * lv.ratio('skill', '101302', 0),
      ult: base.ult * lv.ratio('ult', '101303', 0),
      talent: base.talent * lv.ratio('talent', '101304', 1),
    }
    const efficiency = lv.major(1)
    const icing = lv.major(3)
    const modifiers = timeline.modifiers
    const enemies = battle.enemies

    let pending = 0
    let e2Stacks = 0
    let inTalent = false

    const downed = () => party.get(me).downed
    /** The enemy's HP as a share of its Max HP; 1 (full) when its profile has no HP (the literal fallback, see the header). */
    const hpShare = (enemy: UnitId): number => {
      if (enemies.specOf(enemies.hpHolder(enemy)).profile.hp === undefined) return 1
      const max = enemies.maxHp(enemy)
      return max > 0 ? enemies.hp(enemy) / max : 0
    }

    // ---- Talent: triggers
    timeline.bus.on('enemyHpChanged', (change) => {
      if (!hpFellTo(change, HP_LINE) || downed()) return
      // Data: a trigger needs an enemy still alive ("ByHaveEnemyAlive").
      if (enemies.ids.length === 0) return
      pending += 1
    })
    timeline.bus.on('waveStarted', () => {
      pending = 0
    })

    // ---- Talent: the Follow-Up after an ally's attack
    const attacked = new Set<number>()
    timeline.bus.on('attackResolved', (attack) => {
      const serial = battle.actionSerialInProgress
      if (serial === undefined || attack.parts.every((p) => p.additional === true)) return
      attacked.add(serial)
    })

    const talentFollowUp = () => {
      battle.performAction(me, TALENT_ACTION, 'followUp', () => {
        inTalent = true
        try {
          let hits = 0
          while (pending > 0 && enemies.ids.length > 0) {
            if (++hits > MAX_LOOP) throw new Error(`Herta's Talent: more than ${MAX_LOOP} hits in one Follow-Up`)
            pending -= 1
            if (e >= 2) e2Stacks = Math.min(E2_MAX_STACKS, e2Stacks + 1)
            party.gainEnergy(me, TALENT_ENERGY)
            battle.attack({ attacker: me, ability: 'FUA', parts: [{ shape: 'aoe', scaling: s.talent, hit: 0, toughness: TOUGHNESS_TALENT }] })
          }
        } finally {
          inTalent = false
        }
      })
    }

    timeline.bus.on('actionUsed', (action: EngineEvents['actionUsed']) => {
      const hadAttack = attacked.delete(action.serial)
      if (!hadAttack || !battle.isAlly(action.actor)) return
      // Her own Talent Follow-Up does not set off another (data: MAvatar_Herta_Passive_Flag).
      if (action.actor === me && action.action === TALENT_ACTION) return
      if (inTalent || pending <= 0 || downed() || battle.isDeparted(me) || enemies.ids.length === 0) return
      talentFollowUp()
    }, { priority: -10 })

    const single = (scaling: number, toughness: number): HitPart[] => [{ shape: 'single', scaling, hit: 0, toughness }]

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              const target = battle.primary
              // E1: checked before the hit lands (the kernel's BASIC hit 1 exists only while `enemyHpLte50` is on, the same reading).
              const e1 = e >= 1 && hpShare(target) <= HP_LINE
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [
                  ...single(s.basic, TOUGHNESS_BASIC),
                  ...(e1 ? [{ shape: 'single' as const, target, scaling: E1_ADDITIONAL, hit: 1, additional: true }] : []),
                ],
              })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              // Two hits, each priced with the enemy's HP as it is when the hit lands (`attackerState` reads it live).
              for (const share of SKILL_SPLIT) {
                if (enemies.ids.length === 0) break
                battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'aoe', scaling: s.skill * share, hit: 0, toughness: TOUGHNESS_SKILL * share }] })
              }
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY - 1e-9,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              party.gainEnergy(me, ULT_ENERGY)
              if (e >= 6) {
                modifiers.apply({
                  id: E6_MODIFIER,
                  target: me,
                  source: me,
                  duration: { turns: E6_TURNS, tick: 'turnEnd', countApplicationTurn: true },
                })
              }
            }),
        },
      },

      quantities: {
        talent_pending: () => pending,
        e2_stacks: () => e2Stacks,
        e6_buff: () => modifiers.has(me, E6_MODIFIER),
        technique_buff: () => modifiers.has(me, TECHNIQUE_MODIFIER),
      },

      attackerState: (enemy) => {
        const share = hpShare(enemy)
        const hpGte50 = share >= HP_LINE
        return {
          characterConditionals: {
            // Each Talent hit is its own attack (see the header); Fribbels multiplies its lumped hit's multiple by this, which NouSR
            // normalises away (K11). Ashblazing comes from the set module's stack count, not from this.
            fuaStacks: 1,
            techniqueBuff: modifiers.has(me, TECHNIQUE_MODIFIER),
            targetFrozen: icing && certain(battle.presence(enemy, FROZEN)),
            e2TalentCritStacks: e2Stacks,
            e6UltAtkBuff: modifiers.has(me, E6_MODIFIER),
            enemyHpGte50: hpGte50,
            enemyHpLte50: e >= 1 && share <= HP_LINE,
          },
          // Efficiency locked: Fribbels' `enemyHpGte50` still adds its 25%, so take it back on her Skill.
          injectedBuffs: hpGte50 && !efficiency ? [{ stat: 'DMG_PERCENT', value: -EFFICIENCY_DMG, target: 'self', abilityKind: 'SKILL', label: 'Herta Efficiency locked' }] : [],
        }
      },

      // Herta gives her teammates nothing; Fribbels' Herta has no teammate conditionals.
      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        if (techniques) {
          modifiers.apply({ id: TECHNIQUE_MODIFIER, target: me, source: me, duration: { turns: TECHNIQUE_TURNS, tick: 'turnEnd' } })
        }
      },
    }
  },
}
