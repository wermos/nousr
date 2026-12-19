import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Sparkle, buffed version 1 (game id 1306, ability_version 1, Fribbels id 1306b1), from the 4.7.0 in-game text
 * (`node tools/gamedata/kit-text.mjs 1306 --version 1`) and Fribbels' `SparkleB1.ts`
 * (vendor/hsr-optimizer/src/lib/conditionals/character/1300/SparkleB1.ts). Harmony, Quantum, 110 energy. Ability levels and
 * the three major traces follow the member's levels (K15, K15a). The level table `data/levels/1306_v1.json` is not committed yet
 * (`node tools/gamedata/level-tables.mjs 1306:1`, plus [1306, 1] in the generator's ROSTER and in src/levels/levelTables.test.ts);
 * until it is, a run has no levels for her and she runs at the maximum for her eidolon.
 *
 * Abilities
 * - Basic ATK (Monodrama): +20 energy, +1 Skill Point, 100% ATK Quantum to one enemy (110% at E3), toughness 30. The Almanac trace
 *   adds 10 energy (30 in all). Fribbels' `BASIC` hit 0.
 * - Skill (Dreamdiver): +30 energy, -1 Skill Point, no damage, aimed at one ally character (the policy rule's `target`; herself
 *   allowed). The target's CRIT DMG rises by 24% of Sparkle's CRIT DMG + 45% (26.4% + 48.6% at E3) for 2 turns, and a target other than
 *   herself is advanced 50%. Kept as the modifier `SKILL_MODIFIER` on the target (2 of its turns, counted at their ends), with the CRIT
 *   DMG it was given read from `Battle.combatStats` when the Skill is used (a snapshot: IN-GAME CHECK). Fribbels: `skillBuffs` +
 *   `teammateCDValue` for a teammate; for herself `skillBuffs` alone (Fribbels converts her own live CRIT DMG).
 * - Ultimate (The Hero with a Thousand Faces): costs 110, +5 energy. Recovers 6 Skill Points (7 at E4); what does not fit under the
 *   cap is recorded, at most 10 in the record. At the end of every ally character's turn, if Skill Points are below the cap, the record
 *   pays for Skill Points up to the cap. Then every ally character gets "Cipher" for 3 turns (each holder's own turns, counted at their
 *   ends): for a holder, each Figment stack's DMG taken rises by a further 6% (6.48% at E5). Fribbels: `cipherBuff`, per attacker.
 * - Talent (Red Herring): the Skill Point cap is raised by 2 (3 at E4, `Battle.raiseSkillPointCap`) when the battle is built. Every
 *   Skill Point an ally consumes (`skillPointsChanged` with a negative delta, one stack per point) gives Sparkle a stack of "Figment"
 *   (at most 3, all stacks renewed to 2 of Sparkle's turns, counted at their ends): all enemies take 4% (4.4% at E5) more DMG per
 *   stack. Fribbels: `talentStacks` (Vulnerability on everyone's price).
 * - Technique (Unreliable Narrator): with techniques on, +3 Skill Points for the team and 20 energy for her at the start of the battle.
 * - Traces: Almanac (B1: Basic ATK +10 energy; when an ally character holding the Skill's CRIT DMG boost consumes Skill Points,
 *   +1 energy, once per consumption), Artificial Flower (B2: an ally character that consumes 3 or more Skill Points within one
 *   turn makes her next Skill cost no Skill Point), Nocturne (B3: all allies' ATK +45%, Fribbels `teamAtkBuff`; a holder of the
 *   Skill's CRIT DMG boost has All-Type RES PEN +10%, which Fribbels gates on the same `skillBuffs` switch).
 * - E1: Cipher holders' ATK +40% (Fribbels `cipherBuff` with E1); at the start of the battle and on each Skill her SPD +15% for 2 of
 *   her turns (a timeline modifier, Fribbels `e1SpdBuff`). E2: each Figment stack also makes enemies' DEF -10% (Fribbels `e2DefPen`,
 *   which multiplies by the stacks itself). E3 / E5: the ability levels above. E4: Ultimate +1 Skill Point, cap +1 more.
 * - E6: NOT MODELLED; the kit stops with an error (see below).
 *
 * Pricing. Every Fribbels switch is given its live value, never Fribbels' defaults (its teammate defaults have every buff on, its own
 * defaults Cipher and 3 stacks):
 * - Her own attacks (`attackerState`): `skillBuffs` while she holds her own Skill's boost, `cipherBuff` while she holds Cipher,
 *   `talentStacks` (Figment), `teamAtkBuff` (Nocturne unlocked), `e1SpdBuff` (the E1 SPD modifier on her), `e2DefPen` (E2).
 * - A teammate's attack (`teammateState`): `skillBuffs` and `teammateCDValue` (the snapshot) while the attacker holds her Skill's
 *   boost; `cipherBuff` while it holds Cipher; `talentStacks`, `teamAtkBuff`, `e2DefPen` as above. With Sparkle downed, Figment and
 *   Nocturne give nothing; the Skill's boost and Cipher stay on their holders (they are on the holders).
 * - Below the maximum level (K15a): the difference between the member's level and the maximum is injected for the Skill's CRIT DMG
 *   (share and flat part), the Figment Vulnerability and Cipher's extra Vulnerability. A locked Nocturne switches `teamAtkBuff` off and
 *   injects -10% RES PEN for a holder of the Skill's boost (Fribbels ties the RES PEN to `skillBuffs`).
 *
 * Where game text and Fribbels differ, and which the kit follows:
 * - Fribbels has no Skill Point economy, no stored Skill Points, no Artificial Flower and no Almanac energy; the kit does them from the
 *   text. Fribbels treats the Figment stacks, Cipher and the Skill's boost as switches; the kit gives them their live values.
 * - Nocturne's RES PEN: the text says "when an ally character holds the CRIT DMG Boost effect provided by the Skill, All-Type RES PEN
 *   increases by 10%", without saying whose. Fribbels gives it to the holder only (`TargetTag.SingleTarget` on `skillBuffs`); the kit
 *   follows Fribbels. IN-GAME CHECK.
 *
 * IN-GAME CHECK notes (readings the text does not settle):
 * - The Skill's CRIT DMG is a snapshot of her CRIT DMG when the Skill is used (`Battle.combatStats`), kept until the boost expires or a
 *   new Skill on the same ally replaces it. The CRIT DMG read is her `CriticalDamageBase` (ability data): `CD` minus the
 *   `CriticalDamageConvert` buffs she holds (`unconvertibleCD`, e.g. Mem's Friends! Together!; built 2026-12-19, data + MoC 1036
 *   Node 1 recordings, ledger 221). When she targets herself, Fribbels converts her live CRIT DMG instead (its own model).
 * - The Skill's 2 turns, Cipher's 3 turns: counted on each holder's own turns, at their ends; the turn the effect was given in does not
 *   count (the engine's rule for a buff given during that unit's own turn).
 * - Figment's 2 turns are Sparkle's own turns ("Sparkle gains 1 stack"), at their ends; every new stack renews all stacks; a Skill
 *   Point consumed at 3 stacks still renews them. One stack per Skill Point consumed (2 for a 2-point Skill).
 * - Almanac's +1 energy is once per consumption, not per Skill Point, and scaled by Energy Regeneration Rate, as are the Basic ATK's
 *   extra 10 and the Technique's 20 (the text does not call them fixed).
 * - Artificial Flower's "in a single turn": the Skill Points an ally character consumes between one turn start and the next (anyone's
 *   turn), counted per character (a memosprite's consumption counts for its owner). The free Skill does not stack: at most one is
 *   banked. A free Skill consumes nothing, so it gives no Figment stack and no Almanac energy.
 * - The stored Skill Points are spent at the end of any ally character's turn (Sparkle's own included), and are kept with no time limit.
 * - Cipher goes to every ally character on the field (Sparkle included), not to memosprites (their damage is priced as the owner's,
 *   which holds Cipher). The Skill targets characters only.
 *
 * NOT MODELLED:
 * - E6 (the Skill's boost +30% of her CRIT DMG, spread to Cipher holders on Skill and Ultimate): the kit refuses E6 with an error.
 * - "While Sparkle is on the battlefield": the Skill Point cap is not lowered again when she is downed (the engine can only raise it).
 * - The Skill on a memosprite (in-game targeting rules unknown): it takes characters only.
 * - The Technique's Misdirect (out-of-combat stealth).
 * - Fribbels' Skill boost for herself is its own live conversion of her CRIT DMG; below the maximum Skill level the injected
 *   difference uses the snapshot instead.
 */

const MAX_ENERGY = 110
const BASIC_ENERGY = 20
const ALMANAC_BASIC_ENERGY = 10
const ALMANAC_SP_ENERGY = 1
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const TECHNIQUE_ENERGY = 20
const TECHNIQUE_SKILL_POINTS = 3

const SKILL_TURNS = 2
const SKILL_ADVANCE = 0.5
const CIPHER_TURNS = 3
const FIGMENT_TURNS = 2
const FIGMENT_MAX_STACKS = 3
const RECORD_MAX = 10
const ARTIFICIAL_FLOWER_SP = 3
const E1_SPD = 0.15
const E1_TURNS = 2
const NOCTURNE_RES_PEN = 0.1

const TOUGHNESS_BASIC = 30

export const SKILL_MODIFIER = 'sparkle.skill_crit_dmg'
export const CIPHER_MODIFIER = 'sparkle.cipher'
export const FIGMENT_MODIFIER = 'sparkle.figment'
export const E1_SPD_MODIFIER = 'sparkle.e1_spd'

/** Ability numbers by eidolon, from the in-game Lv6 / Lv7 (Basic ATK) and Lv10 / Lv12 lines. */
export function sparkleScalings(eidolon: number) {
  const e3 = eidolon >= 3 // Skill +2, Basic ATK +1
  const e5 = eidolon >= 5 // Ultimate +2, Talent +2
  return {
    basic: e3 ? 1.1 : 1.0,
    skillCdShare: e3 ? 0.264 : 0.24,
    skillCdFlat: e3 ? 0.486 : 0.45,
    cipherPerStack: e5 ? 0.0648 : 0.06,
    figmentPerStack: e5 ? 0.044 : 0.04,
    ultSkillPoints: eidolon >= 4 ? 7 : 6,
    capRaise: eidolon >= 4 ? 3 : 2,
  }
}

export const Sparkle: Kit = {
  characterId: '1306',
  path: 'Harmony',
  element: 'Quantum',
  maxEnergy: MAX_ENERGY,
  // The buffed version (Nova Flare, Fribbels' 1306b1). The original kit is a different kit (K13).
  abilityVersions: [1],
  // Ability levels and major traces (K15, K15a): every ability, and Almanac (B1), Artificial Flower (B2), Nocturne (B3).
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    if (e >= 6) {
      throw new Error(
        `NOT MODELLED: Sparkle E6 (the Skill's CRIT DMG boost +30% of her CRIT DMG, spread to every Cipher holder on Skill and ` +
          `Ultimate). Run her at E5 or lower.`,
      )
    }
    const s = sparkleScalings(e)
    const lv = levelsOf(self)
    const basicMultiple = s.basic * lv.ratio('basic', '1130601', 0)
    const skillShareDelta = lv.delta('skill', '1130602', 0)
    const skillFlatDelta = lv.delta('skill', '1130602', 1)
    const cipherDelta = lv.delta('ult', '1130603', 2)
    const figmentDelta = lv.delta('talent', '1130604', 1)
    const almanac = lv.major(1)
    const artificialFlower = lv.major(2)
    const nocturne = lv.major(3)

    // Red Herring: the cap is raised while she is on the field.
    battle.raiseSkillPointCap(s.capRaise)

    /** Skill Points the Ultimate could not fit under the cap. */
    let recorded = 0
    /** Artificial Flower: the next Skill costs nothing. */
    let freeSkill = false
    /** Skill Points consumed since the last turn start, per ally character (Artificial Flower). */
    const consumedThisTurn = new Map<string, number>()
    /** The CRIT DMG of Sparkle's that each holder's Skill boost was given with. */
    const snapshotCd = new Map<string, number>()

    const alive = () => !party.get(me).downed
    // A downed Sparkle leaves the timeline and her modifiers with her (`Timeline.removeUnit`), Figment included.
    const figment = () => modifiers.get(me, FIGMENT_MODIFIER)?.stacks ?? 0
    // Figment for hits no character makes (the MoC period's Let There Be Laughter): all enemies take the DMG-taken boost. Cipher (per
    // attacker) and E2 (DEF ignore, Fribbels files it on the attacker) are left out of it.
    battle.registerEnemyDebuffs(`${me} Figment`, () => ({ vulnerability: figment() * (s.figmentPerStack + figmentDelta) }))
    /** True while the Skill reads her CRIT DMG for its snapshot: her own Skill boost is left out of that reading. */
    let snapshotting = false
    const holdsSkill = (ally: string) => !(snapshotting && ally === me) && modifiers.has(ally, SKILL_MODIFIER)
    const holdsCipher = (ally: string) => modifiers.has(ally, CIPHER_MODIFIER)
    const ownTurns = (turns: number) => ({ turns, tick: 'turnEnd' as const })

    const checkTarget = (target: string | undefined): string => {
      if (target === undefined) throw new Error(`${me}'s Skill needs a target: an ally (the policy rule's "target")`)
      if (!battle.isCharacter(target)) throw new Error(`${me}'s Skill target "${target}" is not an ally character`)
      if (party.get(target).downed) throw new Error(`${me}'s Skill target "${target}" is downed`)
      return target
    }

    const giveE1Spd = () => {
      if (e >= 1) modifiers.apply({ id: E1_SPD_MODIFIER, target: me, source: me, spdPct: E1_SPD, duration: ownTurns(E1_TURNS) })
    }

    // Talent, Almanac and Artificial Flower: every consumption of Skill Points.
    timeline.bus.on('skillPointsChanged', ({ by, delta, removed }) => {
      // An enemy taking Skill Points (`removed`) is no ally's consumption.
      if (!(delta < 0) || removed === true) return
      const consumed = -delta
      if (alive()) {
        const stacks = Math.min(FIGMENT_MAX_STACKS, (modifiers.get(me, FIGMENT_MODIFIER)?.stacks ?? 0) + consumed)
        modifiers.apply({ id: FIGMENT_MODIFIER, target: me, source: me, stacks, duration: ownTurns(FIGMENT_TURNS) })
      }
      const consumer = by === undefined ? undefined : battle.ownerOf(by)
      if (consumer === undefined || !battle.isCharacter(consumer)) return
      if (almanac && holdsSkill(consumer)) party.gainEnergy(me, ALMANAC_SP_ENERGY)
      const total = (consumedThisTurn.get(consumer) ?? 0) + consumed
      consumedThisTurn.set(consumer, total)
      if (artificialFlower && total >= ARTIFICIAL_FLOWER_SP) freeSkill = true
    })
    timeline.bus.on('turnStart', () => consumedThisTurn.clear())

    // The Ultimate's record pays for Skill Points at the end of every ally character's turn.
    timeline.bus.on('turnEnd', (turn) => {
      if (!battle.isCharacter(turn.unit) || recorded <= 0 || !alive()) return
      const room = battle.skillPointCap - battle.skillPoints
      if (room <= 0) return
      const n = Math.min(recorded, room)
      recorded -= n
      battle.gainSkillPoints(n, me)
    })

    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === SKILL_MODIFIER) snapshotCd.delete(modifier.target)
    })

    /** What Sparkle gives `who` beyond Fribbels' switches: level differences (K15a) and a locked Nocturne. */
    const injected = (who: string): InjectedBuff[] => {
      const stacks = figment()
      const skill = holdsSkill(who)
      return [
        ...levelBuff('VULNERABILITY', stacks * (figmentDelta + (holdsCipher(who) ? cipherDelta : 0)), 'team', 'Sparkle Figment'),
        ...(skill ? levelBuff('CRIT_DMG', skillShareDelta * (snapshotCd.get(who) ?? 0) + skillFlatDelta, 'team', 'Sparkle Skill CRIT DMG') : []),
        ...(skill && !nocturne ? [{ stat: 'RES_PEN' as const, value: -NOCTURNE_RES_PEN, target: 'team' as const, label: 'Sparkle Nocturne locked' }] : []),
      ]
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY + (almanac ? ALMANAC_BASIC_ENERGY : 0))
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [{ shape: 'single', scaling: basicMultiple, hit: 0, toughness: TOUGHNESS_BASIC }],
              })
            }),
        },

        skill: {
          kind: 'skill',
          canUse: () => freeSkill || battle.skillPoints >= 1,
          use: (target) => {
            const ally = checkTarget(target)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.targetAlly(me, ally)
              if (freeSkill) freeSkill = false
              else battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              // "24% of Sparkle's CRIT DMG": her CRIT DMG now, before the boost lands (she may be the target), and without
              // a boost she still holds from an earlier Skill on herself (independent review 2026-12-04: Fribbels marks
              // that boost unconvertible; same pattern as fuXuan.ts maxHpWithoutKnowledge).
              // The game reads her `CriticalDamageBase` (Avatar_Advanced_Sparkle_00_Ability.json), which leaves out every
              // `CriticalDamageConvert` buff she holds, e.g. Mem's Friends! Together! (Servant_PlayerBoyServant_30_Ability.json
              // writes CriticalDamageConvert): `CD - unconvertibleCD`. Recordings: Archer's hits under Sparkle's Skill with Mem
              // on matched only without Mem's share (MoC 1036 Node 1, 3 recordings, ledger 218 / 221).
              snapshotting = true
              try {
                const stats = battle.combatStats(me)
                snapshotCd.set(ally, stats.CD - (stats.unconvertibleCD ?? 0))
              } finally {
                snapshotting = false
              }
              modifiers.apply({ id: SKILL_MODIFIER, target: ally, source: me, duration: ownTurns(SKILL_TURNS) })
              if (ally !== me) timeline.advance(ally, SKILL_ADVANCE)
              giveE1Spd()
            })
          },
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () => {
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              const before = battle.skillPoints
              battle.gainSkillPoints(s.ultSkillPoints)
              const overflow = s.ultSkillPoints - (battle.skillPoints - before)
              recorded = Math.min(RECORD_MAX, recorded + overflow)
              for (const member of battle.members) {
                if (party.get(member.key).downed) continue
                modifiers.apply({ id: CIPHER_MODIFIER, target: member.key, source: me, duration: ownTurns(CIPHER_TURNS) })
              }
            })
          },
        },
      },

      quantities: {
        figment_stacks: () => figment(),
        stored_skill_points: () => recorded,
        free_skill: () => freeSkill,
        cipher_on: () => battle.members.some((m) => holdsCipher(m.key)),
        ...Object.fromEntries(
          battle.members.map((m) => [`skill_buff_turns.${m.key}`, () => modifiers.get(m.key, SKILL_MODIFIER)?.turnsLeft ?? 0]),
        ),
      },

      attackerState: () => {
        const buffs = injected(me)
        return {
          ...(buffs.length > 0 && { injectedBuffs: buffs }),
          characterConditionals: {
            skillBuffs: holdsSkill(me),
            cipherBuff: holdsCipher(me),
            talentStacks: figment(),
            teamAtkBuff: nocturne,
            e1SpdBuff: e >= 1 && modifiers.has(me, E1_SPD_MODIFIER),
            e2DefPen: e >= 2,
          },
        }
      },

      teammateState: (attacker: Member): TeammateState => {
        const who: UnitId = attacker.key
        const skill = holdsSkill(who)
        const buffs = injected(who)
        return {
          ...(buffs.length > 0 && { injectedBuffs: buffs }),
          characterConditionals: {
            skillBuffs: skill,
            teammateCDValue: skill ? (snapshotCd.get(who) ?? 0) : 0,
            cipherBuff: holdsCipher(who),
            talentStacks: figment(),
            teamAtkBuff: nocturne && alive(),
            e2DefPen: e >= 2,
          },
        }
      },

      onBattleStart: ({ techniques }) => {
        giveE1Spd()
        if (techniques) {
          battle.gainSkillPoints(TECHNIQUE_SKILL_POINTS, me)
          party.gainEnergy(me, TECHNIQUE_ENERGY)
        }
      },
    }
  },
}
