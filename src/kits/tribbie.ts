import type { Battle, Member } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Tribbie (1403), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1403`).
 * All traces are taken as unlocked, as Fribbels does. Her damage scales on her Max HP.
 *
 * - Energy 120. Basic ATK: +20 energy, +1 Skill Point. Skill: +30 energy, -1 Skill Point, no damage.
 *   Ultimate: costs all 120, then +5 energy.
 * - Numinosity (Skill, and the technique at battle start): 3 turns, counted down at the start of her turns.
 *   While it lasts, every ally's All-Type RES PEN goes up (24%, 26.4% at E5). E4 adds 18% DEF ignored.
 * - Zone (Ultimate): 2 turns, counted down at the start of her turns. While it lasts, enemies take 30%
 *   more DMG (33% at E3), and Tribbie's Max HP is raised by 9% of all allies' Max HP, hers included (trace).
 *   After any ally attacks, the Zone deals one Quantum Additional DMG instance per enemy that attack hit,
 *   all to the hit enemy with the highest current HP (K10). E1 adds True DMG on top, E2 enlarges it.
 * - Talent (Busy as Tribbie): when another ally uses its Ultimate, she follows up against all enemies,
 *   once per ally until she uses her own Ultimate. Each follow-up gives her +5 energy.
 * - Trace (Lamb Outside the Wall...): after her talent follow-up, +72% DMG for 3 turns, up to 3 stacks.
 * - Trace (Pebble at Crossroads?): 30 energy at the start of battle, and 1.5 energy per enemy hit by another
 *   ally's attack. The text does not call this flat, so both scale with Energy Regeneration Rate.
 *
 * Who she aims at: the primary target (K2, K3, DESIGN.md). Adjacent enemies take half the Basic's primary
 * multiple.
 *
 * The Zone's Additional DMG has two sources:
 * - Her own Basic ATK, Ultimate and follow-up. Fribbels builds these as two hits, hit 0 the ability and hit 1
 *   the Additional DMG. After the main hit lands, the kit deals one instance per enemy the attack hit, all on
 *   the hit enemy with the highest current HP (ties go to the primary target), priced at hit 1 (K11).
 * - Another ally's attack. Priced as Fribbels' UNIQUE ability (its only hit), one instance per enemy hit,
 *   same target rule. It is a bare attack, not an action: Additional DMG is not an attack, so it triggers no
 *   "after an ally attacks" effect of any kit and adds no enemy to any action's hit list.
 *
 * NOT MODELLED:
 * - Cyrene's effect is read from `Battle.cyreneEffect` (off unless a Cyrene kit turns it on for her), see "Cyrene" below.
 * - Memosprite attacks now count: `isAlly` covers memosprites, so a memosprite's action triggers the Zone's Additional DMG
 *   and the Pebble energy like an ally target's attack (the text says "ally target"). The Additional DMG is priced as hers.
 * - The technique's own Attack hit: Fribbels does not price it and the engine has no toughness-only hit.
 * - (Modelled since 2026-12-18, local fork: the Zone's Max HP trace now also raises her battle Max HP, `syncGlassBall`; before, it was
 *   only in the damage multiple, through Fribbels' own HP buff, the alliesMaxHp conditional.)
 *
 * Toughness (K7), internal units from `node tools/gamedata/kit-text.mjs 1403` ("toughness a/b/c": the designated
 * target / every enemy / adjacent): Basic 30/0/15, Ultimate 0/60/0, talent follow-up 0/15/0 (Fribbels:
 * `toughnessDmg` 10, 20 and 5, times 3). The Zone's Additional DMG removes none. She follows weaknesses.
 *
 * Cyrene's "Ode to Passage" (`node tools/gamedata/kit-text.mjs 1415`, the skill for teammate Tribbie, Lv6 / Lv7 at Cyrene E3): "causes DMG
 * dealt by Tribbie to ignore 12% (13.2%) of enemies' DEF. When Tribbie launches Follow-Up ATK and triggers the Additional DMG from Tribbie's
 * Zone, it further deals 1 instance(s) of Additional DMG." When `Battle.cyreneEffect` is active for her:
 * - The DEF ignore is Fribbels' (`Tribbie.ts` ~337-339): the kit passes `cyreneSpecialEffect` as the effect's `active`, and Fribbels reads the
 *   12% / 13.2% from Cyrene's eidolon. It reaches every attack of hers, and the Zone's Additional DMG (UNIQUE) is hers too.
 * - The extra instance is the kit's: one more Additional DMG instance of the same size per enemy the follow-up hit (E2's size, if E2),
 *   so her follow-up's Zone hit is priced at twice its multiple. Fribbels (`Tribbie.ts` ~233-237) doubles the Additional hit of EVERY
 *   ability it builds (Basic ATK, Ultimate, follow-up and the ally-triggered UNIQUE hit), but the text names her Follow-Up ATK only. The
 *   kit follows the text (`CYRENE_EXTRA_INSTANCE_ON`), and Fribbels' pricing per 100% is unchanged by it (the kernel's hit and its multiple
 *   double together). AMBIGUOUS, for Smitty: follow the text (follow-up only) or Fribbels (every Zone hit of her own and the allies').
 *
 * IN-GAME CHECK notes mark the readings Smitty will check in game. AMBIGUOUS notes mark other places where
 * the text can be read two ways.
 */

const MAX_ENERGY = 120
const MAX_TRACE_STACKS = 3

const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const TALENT_ENERGY = 5
const PEBBLE_START_ENERGY = 30
const PEBBLE_PER_HIT = 1.5

/** Toughness per part, internal units (see the header). */
const TOUGHNESS_BASIC = 30
const TOUGHNESS_BASIC_ADJACENT = 15
const TOUGHNESS_ULT = 60
const TOUGHNESS_TALENT = 15

const NUMINOSITY_TURNS = 3
const ZONE_TURNS = 2
const LAMB_TURNS = 3

/** Glass Ball with Wings! (trace): "While the Zone lasts, Tribbie's Max HP increases by ... 9% of the sum of all ally characters' Max HP". */
const GLASS_BALL_HP_SHARE = 0.09
const GLASS_BALL_EPSILON = 1e-9

const NUMINOSITY = 'tribbie.numinosity'
const ZONE = 'tribbie.zone'
const LAMB = 'tribbie.lamb'

/** Fribbels builds BASIC, ULT and FUA as hit 0, her own damage, then hit 1, the Zone's Additional DMG while the Zone is up. */
const ZONE_ADDITIONAL_HIT = 1

/** Fribbels prices an ally-triggered instance as the only hit of its UNIQUE ability. */
const ALLY_ADDITIONAL_ABILITY = 'UNIQUE'

/**
 * The abilities whose Zone Additional DMG gets Cyrene's one further instance: the text says "when Tribbie launches Follow-Up ATK and
 * triggers the Additional DMG from Tribbie's Zone". Fribbels doubles every ability's; add 'BASIC', 'ULT' and ALLY_ADDITIONAL_ABILITY
 * here to follow it.
 */
const CYRENE_EXTRA_INSTANCE_ON: ReadonlySet<string> = new Set(['FUA'])

/** Ability multiples by eidolon. E3 raises the Basic ATK, Ultimate and Zone additional; E5 the Talent. */
export function tribbieScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 0.33 : 0.3,
    ult: eidolon >= 3 ? 0.33 : 0.3,
    /** Per Zone Additional DMG instance, before E2. */
    zoneAdditional: eidolon >= 3 ? 0.132 : 0.12,
    talent: eidolon >= 5 ? 0.198 : 0.18,
  }
}

/**
 * The Zone's Additional DMG for one enemy hit, as a multiple of her Max HP: one instance, or 2.4 times it
 * at E2 (two instances at 120% each).
 */
// IN-GAME CHECK: E2 raises the Zone's Additional DMG to 120% and adds one more instance, without saying how
// big the extra one is. Read as another 120%, once per instance (2N instances for N hit enemies), which is
// what Fribbels does (1.20 x 2 in its additionalScaling). Total: 2.4 x the base instance, per enemy hit.
export function tribbieZoneAdditional(eidolon: number): number {
  return tribbieScalings(eidolon).zoneAdditional * (eidolon >= 2 ? 2.4 : 1)
}

export const Tribbie: Kit = {
  characterId: '1403',
  path: 'Harmony',
  element: 'Quantum',
  maxEnergy: MAX_ENERGY,
  // Fribbels has no buffed version of her: only the original kit (K13).
  abilityVersions: [0],
  // Ability levels (K15, K15a): all four abilities. Her three major traces are not modelled: a locked one warns.
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    // Ability levels (K15, K15a): multiples scale by the table's ratio; the buffs Fribbels applies at the maximum level (Numinosity's
    // RES PEN, the Zone's Vulnerability) are corrected by injecting the difference.
    const lv = levelsOf(self)
    const base = tribbieScalings(e)
    const s = {
      ...base,
      basic: base.basic * lv.ratio('basic', '140301', 0),
      basicAdjacent: (base.basic / 2) * lv.ratio('basic', '140301', 1),
      ult: base.ult * lv.ratio('ult', '140303', 0),
      talent: base.talent * lv.ratio('talent', '140304', 0),
    }
    const zoneAdditional = tribbieZoneAdditional(e) * lv.ratio('ult', '140303', 2)
    const resPenDelta = lv.delta('skill', '140302', 0)
    const vulnDelta = lv.delta('ult', '140303', 1)

    /** Allies whose Ultimate has already triggered her talent since her last Ultimate. */
    const talentUsedBy = new Set<UnitId>()

    const numinosity = () => timeline.modifiers.has(me, NUMINOSITY)
    const zoneUp = () => timeline.modifiers.has(me, ZONE)
    const levelBuffs = () => [
      ...(numinosity() ? levelBuff('RES_PEN', resPenDelta, 'team', 'Tribbie Numinosity RES PEN') : []),
      ...(zoneUp() ? levelBuff('VULNERABILITY', vulnDelta, 'team', 'Tribbie Zone Vulnerability') : []),
    ]
    // The Zone's DMG taken reaches hits no kit prices too (the Concordant Truce, Aha's Laughter): its debuff is an unfiltered
    // `AllDamageTypeTakenRatio` (Avatar_Tribbie_00_Ability.json; local fork 2026-12-19, HSR ledger 221: rec-0933's Truce hits x1.2).
    // Kernel hits get it from Fribbels' `ultZone` (+ `vulnDelta` below the maximum level), so it is registered for the others only.
    const zoneVulnerability = (e >= 3 ? 0.33 : 0.3) + vulnDelta
    battle.registerEnemyDebuffs(`${me} Zone`, () => ({ vulnerability: zoneUp() ? zoneVulnerability : 0 }))
    const lambStacks = () => timeline.modifiers.get(me, LAMB)?.stacks ?? 0
    // The Max HP trace adds 9% of the sum of all ally characters' Max HP, Tribbie's own included (review TB-1). Data:
    // `MAvatar_Tribbie_00_SKL03_PointB2` sums `MaxHP - HPConvert` over every team member with `EntityTypeMask: Avatar`
    // (memosprites out), so her own Max HP counts without the part this trace converts (no self-loop). The party Max HP
    // here never carries that part (NOT MODELLED above). Fribbels takes the sum as an input (alliesMaxHp).
    // IN-GAME CHECK TB-C1: her non-crit Basic ATK in the Zone, about 5% apart between the two readings.
    // Her own part is counted without the Glass Ball HP the battle adds to her below (`glassApplied`: the data's `- HPConvert`).
    const alliesMaxHp = () => battle.members.reduce((sum, m) => sum + battle.party.get(m.key).maxHp, 0) - glassApplied

    // The same trace on her battle Max HP (local fork 2026-12-18, framework job as-n2-calib round 2): while the Zone lasts her live Max HP
    // is raised by GLASS_BALL_HP_SHARE x `alliesMaxHp()`, the amount Fribbels buffs her HP by (`Tribbie.ts` 334: 0.09 x alliesMaxHp), so
    // %-of-Max-HP hits on her, heals and the HP floor read it. Resized whenever an ally's Max HP changes (`maxHpChanged`). Recording
    // rec-0041 / rec-0030 (framework decode rec-1218-n2 section 9 item 8): Fragrance of Death's entry took 11,957 from her = 1.2 x 9,964;
    // 7,846 + 0.09 x 23,526 = 9,963.
    let glassApplied = 0
    let glassSyncing = false
    const syncGlassBall = () => {
      if (glassSyncing || !battle.party.has(me)) return
      const target = zoneUp() && !battle.party.get(me).downed ? GLASS_BALL_HP_SHARE * alliesMaxHp() : 0
      if (Math.abs(target - glassApplied) < GLASS_BALL_EPSILON) return
      glassSyncing = true
      try {
        battle.party.setStats(me, { maxHp: battle.party.get(me).maxHp - glassApplied + target })
        glassApplied = target
      } finally {
        glassSyncing = false
      }
    }
    timeline.bus.on('modifierApplied', ({ modifier }) => {
      if (modifier.id === ZONE && modifier.target === me) syncGlassBall()
    })
    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === ZONE && modifier.target === me) syncGlassBall()
    })
    timeline.bus.on('maxHpChanged', ({ unit }) => {
      if (glassApplied > 0 && battle.members.some((m) => m.key === unit)) syncGlassBall()
    })

    /**
     * The Zone's Additional DMG after an attack of hers, if the Zone is up: one instance per enemy the
     * attack hit, all on the hit enemy with the highest current HP, read after the main hit has landed.
     * The choice is `Battle.highestHpAmong` (K10), which guards its undecided tie-break.
     */
    /** Instances per enemy hit: Cyrene's effect adds one more of the same size for the abilities in `CYRENE_EXTRA_INSTANCE_ON`. */
    const instances = (ability: string) => (CYRENE_EXTRA_INSTANCE_ON.has(ability) && battle.cyreneEffect(me).active ? 2 : 1)

    const ownZoneAdditional = (ability: string, hit: readonly UnitId[]) => {
      if (!zoneUp() || hit.length === 0) return
      battle.attack({
        attacker: me,
        ability,
        parts: [{
          shape: 'single',
          target: battle.highestHpAmong(hit, { attacker: me, ability, hit: ZONE_ADDITIONAL_HIT }),
          scaling: hit.length * zoneAdditional * instances(ability),
          hit: ZONE_ADDITIONAL_HIT,
          additional: true,
        }],
      })
    }

    /**
     * The same, after another ally's attack. One instance per enemy hit, counted as the expected number of
     * distinct enemies (K17), so the multiple is `expectedEnemiesHit` times the per-instance value.
     * The target is still chosen among every enemy the attack could have hit (`enemiesHit`): see the report
     * note on K17 and K10 (the highest-HP choice over a random hit set is not probability-weighted).
     */
    const allyZoneAdditional = (action: EngineEvents['actionUsed']) => {
      if (!zoneUp() || action.enemiesHit.length === 0 || !(action.expectedEnemiesHit > 0)) return
      // A bare attack, deliberately not an action. It is emitted after the ally's action has resolved, so
      // it is never counted into an action's hit list.
      battle.attack({
        attacker: me,
        ability: ALLY_ADDITIONAL_ABILITY,
        parts: [{
          shape: 'single',
          target: battle.highestHpAmong(action.enemiesHit, { attacker: me, ability: ALLY_ADDITIONAL_ABILITY, hit: 0 }),
          scaling: action.expectedEnemiesHit * zoneAdditional * instances(ALLY_ADDITIONAL_ABILITY),
          hit: 0,
          additional: true,
        }],
      })
    }

    /**
     * Her talent: one follow-up against all enemies. +5 energy, then the Lamb trace stacks (after the hit,
     * so the hit itself uses the stacks she already had).
     */
    const talentFollowUp = () => {
      battle.performAction(me, 'talent_follow_up', 'followUp', () => {
        battle.party.gainEnergy(me, TALENT_ENERGY)
        battle.attack({ attacker: me, ability: 'FUA', parts: [{ shape: 'aoe', scaling: s.talent, hit: 0, toughness: TOUGHNESS_TALENT }] })
        ownZoneAdditional('FUA', battle.enemies.ids)
        // AMBIGUOUS: the Lamb trace triggers "after using Talent's Follow-Up ATK". Read as: each talent
        // follow-up adds a stack and refreshes the 3-turn duration. The E6 follow-up counts too.
        timeline.modifiers.apply({
          id: LAMB,
          target: me,
          source: me,
          stacks: Math.min(MAX_TRACE_STACKS, lambStacks() + 1),
          duration: { turns: LAMB_TURNS, tick: 'turnEnd' },
        })
      })
    }

    // After another ally has attacked (its action has resolved): the Zone's Additional DMG, the Pebble
    // energy, and, if it was an Ultimate, her talent (one follow-up per ally until she uses her own). TB-C2 SETTLED as this (framework
    // ledger 210, recording rec-0041 173.5-191 s): two Ultimates in a row (The Herta's queued during Hyacine's) give two follow-ups.
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me || !battle.isAlly(action.actor)) return
      allyZoneAdditional(action)
      battle.party.gainEnergy(me, PEBBLE_PER_HIT * action.expectedEnemiesHit)
      if (action.kind === 'ultimate' && !talentUsedBy.has(action.actor)) {
        talentUsedBy.add(action.actor)
        talentFollowUp()
      }
    })

    // E6: after her own Ultimate has resolved (its actionUsed event), her talent follow-up against all enemies.
    if (e >= 6) {
      timeline.bus.on('actionUsed', (action) => {
        if (action.actor === me && action.kind === 'ultimate') talentFollowUp()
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
              battle.party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [{
                  shape: 'blast',
                  scaling: s.basic,
                  adjacent: s.basicAdjacent,
                  hit: 0,
                  toughness: TOUGHNESS_BASIC,
                  adjacentToughness: TOUGHNESS_BASIC_ADJACENT,
                }],
              })
              ownZoneAdditional('BASIC', [battle.primary, ...battle.adjacentEnemies(battle.primary)])
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              battle.party.gainEnergy(me, SKILL_ENERGY)
              // Refreshes Numinosity if it is already up.
              timeline.modifiers.apply({
                id: NUMINOSITY,
                target: me,
                source: me,
                duration: { turns: NUMINOSITY_TURNS, tick: 'turnStart' },
              })
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              battle.party.setEnergy(me, 0)
              talentUsedBy.clear()
              // IN-GAME CHECK: the text lists the Zone before the damage. Read as the Zone being up for this
              // hit, so it gets the vulnerability and the Zone's Additional DMG. The Zone is applied first.
              timeline.modifiers.apply({
                id: ZONE,
                target: me,
                source: me,
                duration: { turns: ZONE_TURNS, tick: 'turnStart' },
              })
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              ownZoneAdditional('ULT', battle.enemies.ids)
              battle.party.gainEnergy(me, ULT_ENERGY)
            }),
        },
      },

      quantities: {
        zone: () => zoneUp(),
        numinosity: () => numinosity(),
        lamb_stacks: () => lambStacks(),
      },

      attackerState: () => ({
        injectedBuffs: levelBuffs(),
        characterConditionals: {
          numinosity: numinosity(),
          ultZone: zoneUp(),
          alliesMaxHp: alliesMaxHp(),
          talentFuaStacks: lambStacks(),
          // Fribbels multiplies a UNIQUE hit by this (its default is 8). One instance per priced hit.
          uniqueTickCoefficient: 1,
          // Cyrene's "Ode to Passage" on her (Battle.cyreneEffect, off by default): Fribbels' 12% / 13.2% DEF ignore. The extra instance
          // is priced by the kit itself (see the header).
          cyreneSpecialEffect: battle.cyreneEffect(me).active,
          // E1 is on whenever the Zone is up, since the Zone deals Additional DMG after every ally attack
          // that hits a target. Fribbels gates it on the eidolon and the Zone itself.
          e1TrueDmg: true,
          // E2, E4 and E6 are read by Fribbels from the eidolon itself.
          e2AdditionalDmg: true,
          e4DefPen: true,
          e6FuaScaling: true,
        },
      }),

      teammateState: () => ({
        injectedBuffs: levelBuffs(),
        characterConditionals: {
          numinosity: numinosity(),
          ultZone: zoneUp(),
          e1TrueDmg: true,
          e4DefPen: true,
        },
      }),

      onBattleStart: ({ techniques }) => {
        // Technique (If You're Happy and You Know It): Numinosity for 3 turns on entering battle.
        if (techniques) {
          timeline.modifiers.apply({
            id: NUMINOSITY,
            target: me,
            source: me,
            duration: { turns: NUMINOSITY_TURNS, tick: 'turnStart' },
          })
        }
        // Pebble at Crossroads?: 30 energy at the start of battle, scaled by Energy Regeneration Rate. Data (framework review TB-3, 2026-12-08):
        // MAvatar_Tribbie_00_PointB3_AddSpModifier / _AddSpAura use ModifySPNew AddValue, the ERR-scaled form (FixedAddValue is not).
        battle.party.gainEnergy(me, PEBBLE_START_ENERGY)
      },
    }
  },
}
