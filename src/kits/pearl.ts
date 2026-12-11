import type { Battle, HitPart, Member } from '../battle/battle'
import { CB_MODIFIER_PREFIX } from '../battle/elation'
import type { EngineEvents, UnitId } from '../engine/events'
import { EXTRA_ABILITY } from '../kernel/types'
import type { ExtraElationHit } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Pearl (game id 1503), an Elation kit on the Elation core (src/battle/elation.ts, docs/elation.md). From the 4.7.0 in-game text
 * (`node tools/gamedata/kit-text.mjs 1503 .gamedata-merged`, dump in framework/kit-text-1503.txt), the ability parameters in
 * AvatarSkillConfig (the level table `data/levels/1503.json`) and Fribbels' `Pearl.ts`
 * (vendor/hsr-optimizer/src/lib/conditionals/character/1500/Pearl.ts). Elation, Ice, 180 energy. A DEF-scaling sustain and buffer.
 *
 * Abilities
 * - Basic ATK (Brushstroke: Trace the Severed Stream): +20 energy, +1 Skill Point, 90% DEF (99% at E3) to one enemy, toughness 30.
 *   BASIC hit 0 with `deepLearning` off.
 * - Enhanced Basic ATK, while "Deep Learning" has Charge (the policy's `basic`): "Brushstroke: Imagenate the Starry Night" when the
 *   Aesthetic Archetype is on the Elation path, else "Brushstroke: Render the Great Wave". +30 energy, +1 Skill Point, 100% DEF (110%
 *   at E3) to all enemies, toughness 90 on each (the text's 0/90/0); heals all allies 8% DEF + 160 and the lowest-HP% ally once more
 *   (BASIC_HEAL hit 0, read with `Battle.healAmount`). Imagenate only, while Pearl holds Certified Banger: +15% Ice Elation DMG to all
 *   enemies (16.25% at E3), BASIC hit 1, priced with her Certified Banger as the Punchline count (Fribbels' `certifiedBangerStacks`).
 *   Each Enhanced Basic ATK uses 1 Charge; with none left after the action, Deep Learning ends.
 * - Skill (Relume Life's Light): -1 Skill Point, +30 energy. 15 Certified Banger; heals all allies 12% DEF + 240 and the lowest-HP%
 *   ally once more (SKILL_HEAL hit 0). Deals no damage.
 * - Ultimate (Appraise Soul's Ground): 180 energy, +5 energy. 20 Certified Banger; "Deep Learning" with 3 Charge on the policy rule's
 *   `target` (an ally character other than Pearl), the "Aesthetic Archetype": advanced 10% / 15% / 30% with 1 / 2 / 3+ Elation
 *   characters on the team (`Elation.elationCount`), and with 4+ an extra turn, at whose start the Archetype gains 30 Certified Banger
 *   (a named indefinite state on it) and the team 60 Punchline, both removed at the end of that extra turn. A new Deep Learning
 *   replaces the old one (Charge back to 3).
 * - Talent (Grow Grace from Grit): Pearl's Certified Banger lasts indefinitely, capped at 50: the kit keeps it as ONE named indefinite
 *   state (`grantCertifiedBanger(me, points, { id: 'pearl', indefinite: true })`), and every other state the core gives her (battle
 *   start, Aha Instants) is folded into it at once. Each point is 200 Repellency; "when an ally target takes DMG, Pearl can consume
 *   Repellency to offset 60% of that DMG". Allies at 50% HP or lower take 30% less DMG (26.25% at talent Lv8, 33% at E5).
 * - Elation Skill (Dissolve Reason into Elation), used in every Aha Instant: +5 energy. Every ally's next attack additionally deals
 *   Elation DMG of its own Type to the attack target: 10% / 15% / 20% / 40% with 1 / 2 / 3 / 4+ Elation characters (read when the
 *   skill is used). The proc's targets and count, from the config (`Avatar_Pearl_00_Ability.json`, modifier
 *   `MAvatar_Pearl_00_Skill04_Buff`: OnAfterAttack -> `DamageByAttackProperty` on `AttackTargetList.GetAliveOnly`, `ByElationDamage`,
 *   `IsIndirect`, the owner's damage type, then removed): EVERY enemy the attack hit that is still standing (each at its hit chance),
 *   priced with the attacker's own Certified Banger as the Punchline count, like every Elation hit outside an Elation Skill (framework
 *   ledger 75: K3 recording, the proc on the Conductor 46,859 vs 46,921 priced with Yao Guang's 133 Certified Banger; 28,905 with the
 *   Instant's 40 Punchline). Pearl's own: ELATION_SKILL hit 0 (Fribbels prices her Elation Skill as exactly this hit, on her stats,
 *   with `punchlineStacks`, set to her Certified Banger while it is dealt), after her next attack.
 *   Each other ally's: an Elation extra hit (K23, `ExtraHit` 'ELATION') her `teammateState` gives that ally while the proc is being
 *   dealt, priced on the ALLY's stats, its own element; dealt by that ally (ability EXTRA, an Additional part, so it is not itself an
 *   attack) after its next attack. This is Fribbels' own proc hit (Pearl.ts `actionModifiers`: the same builder), moved from the
 *   ally's next Elation Skill to its next attack (text), on the attack's targets and with the attacker's Certified Banger (config).
 * - Technique (Recast Masterwork in Nacre): with her technique on, 20 Certified Banger and Deep Learning with 2 Charge at battle start
 *   on the "currently active character". NouSR has no overworld leader: the kit option `technique_target` (a member key;
 *   schema/kit-options/1503.schema.json) names it; without it the kit picks the first other Elation character in party order (else
 *   the first other member). Seen in game (recording 21.56.14.24, ledger row 41): the active character at combat entry was Silver
 *   Wolf LV.999 (her technique), not the first slot; Pearl's first Ultimate followed SW LV.999's Ultimate at once (Aesthetic Firewall's
 *   90 Energy from the Archetype's Ultimate).
 *
 * Traces (B1 / B2 / B3 in the game tree's order)
 * - Panoptic Vision (B1): DEF to Elation and Elation to Outgoing Healing: Fribbels' `traceDefToElation` / `traceElationToHealing`.
 * - Sensory Latitude (B2): while she holds Certified Banger, all allies' Effect RES +50% (Fribbels' `traceEffectRes`, gated on her
 *   `certifiedBangerStacks`); when an ally's turn begins (hers and extra turns included), she gains 5 Certified Banger, at most 50 from
 *   this effect between two of her turn starts (the budget resets at the start of her turn, before that turn's 5).
 * - Aesthetic Firewall (B3): after battle start (the technique's Archetype) or her Ultimate, if the Archetype is an Elation character,
 *   its next Ultimate regenerates a fixed 90 Energy for Pearl; not stacking (one pending at a time).
 *
 * Eidolons (Fribbels' keys in brackets)
 * - E1: Elation for all allies +10/20/60% with 2/3/4+ Elation characters [`e1ElationShare`]; a fatal blow on an ally restores 50% of its
 *   Max HP instead, twice per battle (`Party.addKnockdownGuard`).
 * - E2: all allies' Elation DMG Merrymake +15% [`e2Merrymake`]; the Ultimate also advances the other Elation characters (not Pearl, not
 *   the Archetype); the extra turn's Certified Banger and Punchline +100% (60 / 120).
 * - E3 / E5: ability levels (the numbers above; the level table gives the levels).
 * - E4: the Elation Skill's Elation DMG x2 [`e4ElationSkillBoost`].
 * - E6: while Deep Learning, all allies' All-Type RES PEN +20% [`e6Buffs`]; every Enhanced Basic ATK (Imagenate or Great Wave: the text
 *   says "Pearl's Enhanced Basic ATK") additionally deals 240% Ice Elation DMG on the Archetype's stats, as the Ultimate's 60% below.
 *
 * Elation DMG on the Aesthetic Archetype's stats (the Ultimate's "after attacking, additionally deals 60% Ice Elation DMG. This Elation
 * DMG is calculated based on the Aesthetic Archetype's stats", 66% at E3; E6's 240%): after each Imagenate (the 60%; the kit's reading
 * of the text, below) and each Enhanced Basic ATK at E6 (the 240%), Pearl's `teammateState` gives the Archetype an Ice Elation extra hit
 * (K23) and the kit deals it as the Archetype's (ability EXTRA, an Additional part) on every enemy, with the Punchline taken into account
 * then. It is priced on the Archetype's Elation, Merrymake, CRIT and buffs, as Ice (the battle prices it against the enemy's weakness to
 * Ice, not to the Archetype's element), and is credited to the Archetype in the damage by member.
 *
 * Levels (K15, K15a): Basic ATK (both Basic multiples, the 15% Elation hit, the enhanced heal), Skill (its heal), Ultimate (the 60%
 * Elation DMG; the rest modelled from it is level-independent), Talent (the low-HP DMG reduction; the rest is level-independent) and the Elation Skill follow
 * the member's levels. The account's Pearl: talent Lv8 of 10 -> 26.25% instead of 30%. All three major traces follow the scan.
 *
 * Where game text and Fribbels differ, and which the kit follows:
 * - Fribbels gives the 15% Elation hit whenever the team has 2+ Elation characters; the kit only when the actual Archetype is on the
 *   Elation path (the text's "Imagenate").
 * - Fribbels prices allies' procs inside their next ELATION_SKILL action; the text says "their next attack". The kit follows the text
 *   for the trigger (any action of theirs that hits an enemy, an attacking Elation Skill included), and prices them with Fribbels' hit.
 * - Fribbels prices neither the Ultimate's "after attacking, additionally deals 60% Ice Elation DMG ... based on the Aesthetic
 *   Archetype's stats" nor E6's 240%; the kit prices both as Elation extra hits of the Archetype (above).
 *
 * Repellency, modelled on the party's damage path: on each enemy attack (`enemyAttack`, before the attack is planned) every ally gets
 * a 60% damage reduction while Pearl holds Certified Banger; after each ally's hit (`allyHit`) the offset that reduction stood for
 * (damage x 60 / 40) is paid from Repellency (Certified Banger / 200), and the part Repellency could not pay is dealt to the ally after
 * all (`Party.takeDamage`). So Repellency drains her Certified Banger, which prices the 15% Elation hit.
 *
 * IN-GAME CHECK notes:
 * - Repellency offsets 60% of the DMG after the ally's other reductions and before its shields; Pearl herself is covered.
 * - The low-HP reduction reads current HP when the attack is planned; it holds while Pearl is on the field.
 * - The Elation Skill's tier is read when the skill is used; a second Elation Skill before an ally's attack replaces its pending proc.
 * - "Next attack" = the ally's next action that hits an enemy (an attacking Elation Skill counts).
 * - The proc on a non-Elation ally is priced with its own Certified Banger, i.e. 0 Punchline (framework review PE-1; ledger 75 matched
 *   it for an Elation ally only). docs/in-game-checks.md, Elation item 7.
 * - The Imagenate 15% Elation DMG hits all enemies (the attack's own targets; the text names none).
 * - The Ultimate's extra turn comes on top of the 30% advance (the text gives both for 4+ Elation characters).
 * - The extra turn's 60 Punchline is a gain: it counts in `accumulatedPunchline` (Ever-Glorious Magical Girl, Silver Wolf LV.999's
 *   Hidden MMR "when gaining Punchline"). Its removal at the end of the turn takes back at most what the pool still has.
 * - Sensory Latitude's budget counts the 5 points per trigger even when the 50 cap wastes some.
 * - The lowest-HP% ally for the second heal is chosen before the heals.
 * - The core's battle-start 20 Certified Banger and the Instant's states are folded into her indefinite one (the talent).
 * - The Archetype's 60% (and E6's 240%): only after an Imagenate for the 60% (the text's "And after attacking" follows the Imagenate
 *   sentence); on every enemy (the text names no target); with the Punchline taken into account when it is dealt (the text names no
 *   count: not a Certified Banger hit); dealt after the Enhanced Basic ATK's own hits; credited to the Archetype (whose stats price it).
 *
 * NOT MODELLED:
 * - Dispels (Sensory Latitude; allies are never debuffed in NouSR). Effect RES has no effect in NouSR.
 * - Aeon Aha's ascension (the Certified Banger cap 75): no kit.
 */

const MAX_ENERGY = 180
const BASIC_ENERGY = 20
const ENHANCED_ENERGY = 30
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const ELATION_SKILL_ENERGY = 5

const SKILL_CB = 15
const ULT_CB = 20
const TECHNIQUE_CB = 20
const CB_CAP = 50
const REPELLENCY_PER_CB = 200
const REPELLENCY_OFFSET = 0.6
const LOW_HP = 0.5
const DEEP_LEARNING_CHARGE = 3
const TECHNIQUE_CHARGE = 2
const ARCHETYPE_CB = 30
const ARCHETYPE_PUNCHLINE = 60
const SENSORY_CB = 5
const SENSORY_BUDGET = 50
const FIREWALL_ENERGY = 90
const E1_RESTORE = 0.5
const E1_TRIGGERS = 2

const TOUGHNESS_BASIC = 30
const TOUGHNESS_ENHANCED = 90

export const PEARL_CB_ID = 'pearl'
export const ARCHETYPE_CB_ID = 'pearl.archetype_turn'
export const DEEP_LEARNING_MODIFIER = 'pearl.deep_learning'
export const REPELLENCY_KEY = 'pearl.repellency'
export const LOW_HP_KEY = 'pearl.low_hp'
const ATTACK_KINDS: ReadonlySet<string> = new Set(['basic', 'skill', 'ultimate', 'followUp', 'elationSkill'])
const EPSILON = 1e-9

/** Ability numbers at the eidolon's maximum levels: the in-game Lv6/Lv7, Lv10/Lv12 lines, and the table's Lv11 for the Elation Skill. */
export function pearlScalings(eidolon: number) {
  const e3 = eidolon >= 3 // Ultimate +2, Basic ATK +1, Elation Skill +1
  const e5 = eidolon >= 5 // Skill +2, Talent +2, Elation Skill +1
  const elationLevel = 10 + (e3 ? 1 : 0) + (e5 ? 1 : 0)
  const tiers: Record<number, [number, number, number, number]> = {
    10: [0.1, 0.15, 0.2, 0.4],
    11: [0.105, 0.1575, 0.21, 0.42],
    12: [0.11, 0.165, 0.22, 0.44],
  }
  return {
    basic: e3 ? 0.99 : 0.9,
    enhanced: e3 ? 1.1 : 1.0,
    enhancedElation: e3 ? 0.1625 : 0.15,
    elationSkill: tiers[elationLevel]!,
    lowHpReduction: e5 ? 0.33 : 0.3,
    /** The Ultimate's "60% Ice Elation DMG" on the Archetype's stats (66% at E3), after each Imagenate. */
    archetypeElation: e3 ? 0.66 : 0.6,
    /** E6: "Pearl's Enhanced Basic ATK additionally deals 240% Ice Elation DMG" on the Archetype's stats. */
    e6Elation: 2.4,
  }
}

/** The ids of the Elation extra hits (K23) Pearl's `teammateState` gives: an ally's proc, and the Archetype's Ice Elation DMG. */
export const procHitId = (pearl: string) => `${pearl}.elation_proc`
export const archetypeHitId = (pearl: string) => `${pearl}.archetype_elation`

/** The Ultimate's advance on the Archetype by Elation characters on the team: 10% / 15% / 30%. */
export function archetypeAdvance(elationCharacters: number): number {
  if (elationCharacters >= 3) return 0.3
  if (elationCharacters === 2) return 0.15
  if (elationCharacters === 1) return 0.1
  return 0
}

/** The Elation Skill's tier index (0 to 3) by Elation characters on the team; -1 for none. */
export const elationSkillTier = (elationCharacters: number): number => Math.min(4, elationCharacters) - 1

/** Kit options (schema/kit-options/1503.schema.json). */
export interface PearlOptions {
  /**
   * The member that holds "Aesthetic Archetype" when the battle starts: the active character in the overworld ("transfers to the
   * currently active character"). Undefined: the first other Elation character in party order, else the first other member.
   */
  techniqueTarget?: string
}

export function makePearl(options: PearlOptions = {}): Kit {
  return {
    characterId: '1503',
    path: 'Elation',
    element: 'Ice',
    maxEnergy: MAX_ENERGY,
    abilityVersions: [0],
    levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent', 'elation'], majorTraces: [1, 2, 3] },

    create(battle: Battle, self: Member): KitInstance {
      const { timeline, party, elation } = battle
      const { modifiers } = timeline
      const me = self.key
      const e = self.eidolon
      const s = pearlScalings(e)
      const lv = levelsOf(self)
      const panoptic = lv.major(1)
      const sensory = lv.major(2)
      const firewall = lv.major(3)
      const hasTable = lv.table !== undefined
      const basicMultiple = s.basic * lv.ratio('basic', '150301', 0)
      const enhancedMultiple = s.enhanced * lv.ratio('basic', '150308', 0)
      const enhancedElation = s.enhancedElation * lv.ratio('basic', '150308', 4)
      const enhancedHealRatio = lv.ratio('basic', '150308', 1)
      const skillHealRatio = lv.ratio('skill', '150302', 1)
      const lowHpReduction = s.lowHpReduction + (hasTable ? lv.delta('talent', '150304', 3) : 0)
      const tierRatio = (tier: number) => lv.ratio('elation', '150320', tier)
      const archetypeMultiple = s.archetypeElation * lv.ratio('ult', '150303', 1)

      const fullCbId = `${CB_MODIFIER_PREFIX}${PEARL_CB_ID}`
      let cb = 0
      let archetype: string | undefined
      let charge = 0
      let firewallArmed: string | undefined
      let sensoryBudget = SENSORY_BUDGET
      /** Pending Elation Skill procs: member -> Elation multiple. */
      const procs = new Map<string, number>()
      /** True while Pearl's own proc is priced: her `punchlineStacks` is then her Certified Banger (config, header). */
      let pricingOwnProc = false
      /** The Elation extra hit being dealt now, and to whom `teammateState` gives it (`dealElation`). */
      let dealing: { unit: string, hit: ExtraElationHit } | undefined
      /** Archetypes owed the Ultimate's extra turn, in grant order; the one in progress. */
      const owedTurns: string[] = []
      let archetypeTurn: { info: EngineEvents['turnStart'], unit: string, punchline: number } | undefined
      let repellencyArmed = false
      let e1Left = E1_TRIGGERS

      const alive = () => !party.get(me).downed
      const holdsCb = () => cb > EPSILON
      const dlActive = () => archetype !== undefined && charge > 0
      const onField = (key: string) => party.has(key) && !party.get(key).downed
      const characters = () => battle.members.filter((m) => onField(m.key))
      const isElation = (key: string | undefined) => key !== undefined && battle.member(key).kit.path === 'Elation'

      // ---------------------------------------------------------------- Certified Banger (indefinite, capped)
      const setCb = (points: number, gain: boolean) => {
        cb = Math.min(CB_CAP, Math.max(0, points))
        if (cb <= EPSILON) {
          cb = 0
          elation.removeCertifiedBanger(me, PEARL_CB_ID)
        } else if (gain) {
          elation.grantCertifiedBanger(me, cb, { id: PEARL_CB_ID, indefinite: true })
        } else if (!party.get(me).downed) {
          // A decrease is not a gain: the state is rewritten without a `certifiedBangerGained` event.
          modifiers.apply({ id: fullCbId, target: me, source: me, stacks: cb })
        }
      }
      const gainCb = (points: number) => {
        if (!alive() || !(points > 0)) return
        setCb(cb + points, true)
      }

      timeline.bus.on('certifiedBangerGained', (g) => {
        if (g.member !== me || g.id === fullCbId) return
        // "Pearl's Certified Banger lasts indefinitely and has a max limit of 50": every state she is given joins hers.
        elation.removeCertifiedBanger(me, g.id)
        gainCb(g.points)
      })

      // ---------------------------------------------------------------- Elation DMG on another member's stats (K23 extra hits)
      /**
       * Deals Elation DMG as `unit`'s (priced on its stats): while it is dealt, `teammateState` gives `unit` the extra hit, so a
       * request that is not this one never carries it. A part of 1.0 x the hit's price per 100%, scaled by `multiple`, on `shape`.
       */
      const dealElation = (unit: string, hit: ExtraElationHit, multiple: number, shape: 'single' | 'aoe', hitSplit?: readonly number[]) => {
        if (!(multiple > 0)) return
        dealing = { unit, hit }
        try {
          const index = battle.extraHitIndex(unit, hit.id)
          battle.attack({ attacker: unit, ability: EXTRA_ABILITY, parts: [{ shape, scaling: multiple, hit: index, additional: true, ...(hitSplit !== undefined && { hitSplit }) }] })
        } finally {
          dealing = undefined
        }
      }
      /** The Archetype's Ice Elation DMG (the Ultimate's 60%, E6's 240%), on every enemy. */
      const archetypeElation = (multiple: number, hitSplit?: readonly number[]) => {
        if (archetype === undefined || !onField(archetype)) return
        const hit: ExtraElationHit = { id: archetypeHitId(me), damageType: 'ELATION', element: 'Ice', multiple: 1, punchline: elation.punchlineTakenIntoAccount() }
        dealElation(archetype, hit, multiple, 'aoe', hitSplit)
      }

      // ---------------------------------------------------------------- Deep Learning
      const endDeepLearning = () => {
        if (archetype !== undefined && modifiers.has(archetype, DEEP_LEARNING_MODIFIER)) modifiers.remove(archetype, DEEP_LEARNING_MODIFIER)
        charge = 0
      }
      const applyDeepLearning = (target: string, charges: number) => {
        if (archetype !== undefined && archetype !== target && modifiers.has(archetype, DEEP_LEARNING_MODIFIER)) {
          modifiers.remove(archetype, DEEP_LEARNING_MODIFIER)
        }
        archetype = target
        charge = charges
        modifiers.apply({ id: DEEP_LEARNING_MODIFIER, target, source: me })
        if (firewall && isElation(target)) firewallArmed = target
      }

      const lowestHpAlly = (): string | undefined => {
        let best: string | undefined
        let share = Infinity
        for (const m of characters()) {
          const st = party.get(m.key)
          const r = st.hp / st.maxHp
          if (r < share - EPSILON) {
            share = r
            best = m.key
          }
        }
        return best
      }
      const healAll = (amount: number) => {
        const lowest = lowestHpAlly()
        for (const m of characters()) party.heal(m.key, amount, me)
        if (lowest !== undefined && onField(lowest)) party.heal(lowest, amount, me)
      }

      const enhancedBasic = () => {
        const imagenate = isElation(archetype)
        battle.performAction(me, imagenate ? 'imagenate' : 'great_wave', 'basic', () => {
          battle.gainSkillPoints(1)
          party.gainEnergy(me, ENHANCED_ENERGY)
          const parts: HitPart[] = [{ shape: 'aoe', scaling: enhancedMultiple, hit: 0, toughness: TOUGHNESS_ENHANCED }]
          if (imagenate && holdsCb()) parts.push({ shape: 'aoe', scaling: enhancedElation, hit: 1 })
          battle.attack({ attacker: me, ability: 'BASIC', parts })
          healAll(battle.healAmount(me, 'BASIC_HEAL') * enhancedHealRatio)
          // "After attacking, additionally deals 60% Ice Elation DMG ... based on the Aesthetic Archetype's stats" (Imagenate), and
          // E6's 240% on every Enhanced Basic ATK: one Elation extra hit of the Archetype, priced once per 100% and scaled.
          const imagenateShare = imagenate ? archetypeMultiple : 0
          const e6Share = e >= 6 ? s.e6Elation : 0
          const onArchetype = imagenateShare + e6Share
          // Two in-game hits when both apply (E6's 240% inside Skill11_Phase02, then the 60% from `MAvatar_Pearl_00_Skill03_Caster_BuffA`
          // OnAfterAttack): their shares, for the Monte Carlo crit draw only (`HitPart.hitSplit`, NouSR DESIGN.md "One crit per in-game hit").
          archetypeElation(onArchetype, imagenateShare > 0 && e6Share > 0 ? [e6Share / onArchetype, imagenateShare / onArchetype] : undefined)
          charge -= 1
        })
        if (charge <= 0) endDeepLearning()
      }

      // ---------------------------------------------------------------- Elation Skill and its procs
      elation.registerElationSkill(me, {
        name: 'dissolve_reason',
        use: () => {
          party.gainEnergy(me, ELATION_SKILL_ENERGY)
          const tier = elationSkillTier(elation.elationCount())
          if (tier < 0) return
          const multiple = s.elationSkill[tier]! * tierRatio(tier) * (e >= 4 ? 2 : 1)
          for (const m of characters()) procs.set(m.key, multiple)
        },
      })

      timeline.bus.on('actionUsed', (action) => {
        const actor = action.owner ?? action.actor
        if (action.kind === 'ultimate' && firewallArmed !== undefined && actor === firewallArmed) {
          firewallArmed = undefined
          if (alive()) party.gainEnergy(me, FIREWALL_ENERGY, { fixed: true })
        }
        const multiple = procs.get(actor)
        if (multiple === undefined || !ATTACK_KINDS.has(action.kind) || !(action.expectedEnemiesHit > 0)) return
        procs.delete(actor)
        // `AttackTargetList.GetAliveOnly`: every enemy the attack hit that still stands, each at the chance the attack hit it.
        const targets = action.enemiesHit.filter((x) => battle.enemies.has(x)).map((x) => ({ x, chance: action.hitChance[x] ?? 0 })).filter((t) => t.chance > 0)
        if (targets.length === 0) return
        if (actor === me) {
          pricingOwnProc = true
          try {
            battle.attack({ attacker: me, ability: 'ELATION_SKILL', parts: targets.map((t) => ({ shape: 'single', target: t.x, scaling: multiple * t.chance, hit: 0, additional: true })) })
          } finally {
            pricingOwnProc = false
          }
        } else if (onField(actor)) {
          // "Additionally deal Elation DMG of their corresponding Type to the attack target": the ally's own element, stats and
          // Certified Banger (header).
          const hit: ExtraElationHit = { id: procHitId(me), damageType: 'ELATION', multiple: 1, punchline: elation.certifiedBanger(actor) }
          dealing = { unit: actor, hit }
          try {
            const index = battle.extraHitIndex(actor, hit.id)
            battle.attack({ attacker: actor, ability: EXTRA_ABILITY, parts: targets.map((t) => ({ shape: 'single', target: t.x, scaling: multiple * t.chance, hit: index, additional: true })) })
          } finally {
            dealing = undefined
          }
        }
      })

      // ---------------------------------------------------------------- Ultimate's extra turn, Sensory Latitude
      timeline.bus.on('turnStart', (turn) => {
        if (turn.unit === me) sensoryBudget = SENSORY_BUDGET
        if (turn.extra === true && owedTurns[0] === turn.unit) {
          owedTurns.shift()
          if (onField(turn.unit) && alive()) {
            const mult = e >= 2 ? 2 : 1
            elation.grantCertifiedBanger(turn.unit, ARCHETYPE_CB * mult, { id: ARCHETYPE_CB_ID, indefinite: true, source: me })
            elation.gainPunchline(ARCHETYPE_PUNCHLINE * mult, me)
            archetypeTurn = { info: turn, unit: turn.unit, punchline: ARCHETYPE_PUNCHLINE * mult }
          }
        }
        if (sensory && alive() && battle.isCharacter(turn.unit) && sensoryBudget > 0) {
          const points = Math.min(SENSORY_CB, sensoryBudget)
          sensoryBudget -= points
          gainCb(points)
        }
      })
      timeline.bus.on('turnEnd', (turn) => {
        if (archetypeTurn === undefined || archetypeTurn.info !== turn) return
        const { unit, punchline } = archetypeTurn
        archetypeTurn = undefined
        elation.removeCertifiedBanger(unit, ARCHETYPE_CB_ID)
        elation.losePunchline(Math.min(punchline, elation.punchline), me)
      })

      // ---------------------------------------------------------------- Talent: Repellency and the low-HP reduction
      const syncLowHp = (key: string) => {
        if (!party.has(key)) return
        const st = party.get(key)
        const low = alive() && !st.downed && st.hp <= LOW_HP * st.maxHp + EPSILON
        party.setDamageReduction(key, LOW_HP_KEY, low ? lowHpReduction : undefined)
      }
      timeline.bus.on('hpLost', ({ unit }) => battle.isCharacter(unit) && syncLowHp(unit))
      timeline.bus.on('healed', ({ unit }) => battle.isCharacter(unit) && syncLowHp(unit))
      timeline.bus.on('unitDowned', ({ unit }) => {
        if (unit !== me) return
        for (const m of battle.members) {
          if (!party.has(m.key)) continue
          party.setDamageReduction(m.key, LOW_HP_KEY, undefined)
          party.setDamageReduction(m.key, REPELLENCY_KEY, undefined)
        }
        procs.clear()
      })

      timeline.bus.on('enemyAttack', () => {
        repellencyArmed = alive() && holdsCb()
        for (const m of battle.members) {
          if (party.has(m.key)) party.setDamageReduction(m.key, REPELLENCY_KEY, repellencyArmed ? REPELLENCY_OFFSET : undefined)
        }
      })
      timeline.bus.on('allyHit', ({ unit, enemy, damage }) => {
        if (!repellencyArmed || !battle.isCharacter(unit) || !(damage > 0)) return
        const wanted = (damage * REPELLENCY_OFFSET) / (1 - REPELLENCY_OFFSET)
        const paid = Math.min(wanted, cb * REPELLENCY_PER_CB)
        if (paid > 0) setCb(cb - paid / REPELLENCY_PER_CB, false)
        const rest = wanted - paid
        if (rest > EPSILON) party.takeDamage(unit, rest, enemy)
      })

      if (e >= 1) {
        party.addKnockdownGuard(`${me}.e1`, ({ unit }) => {
          if (e1Left <= 0 || !alive() || !battle.isCharacter(unit) || unit === me) return undefined
          e1Left -= 1
          return E1_RESTORE * party.get(unit).maxHp
        })
      }

      return {
        actions: {
          basic: {
            kind: 'basic',
            canUse: () => true,
            use: () => {
              if (dlActive()) {
                enhancedBasic()
                return
              }
              battle.performAction(me, 'basic', 'basic', () => {
                battle.gainSkillPoints(1)
                party.gainEnergy(me, BASIC_ENERGY)
                battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: basicMultiple, hit: 0, toughness: TOUGHNESS_BASIC }] })
              })
            },
          },

          skill: {
            kind: 'skill',
            canUse: () => battle.skillPoints >= 1 - EPSILON,
            use: () =>
              battle.performAction(me, 'skill', 'skill', () => {
                battle.spendSkillPoints(1, me)
                party.gainEnergy(me, SKILL_ENERGY)
                gainCb(SKILL_CB)
                healAll(battle.healAmount(me, 'SKILL_HEAL') * skillHealRatio)
              }),
          },

          ultimate: {
            kind: 'ultimate',
            canUse: () => party.get(me).energy >= MAX_ENERGY,
            use: (target?: string) => {
              if (target === undefined) throw new Error(`${me}'s Ultimate needs a target: an ally character other than Pearl (the policy rule's "target")`)
              if (target === me) throw new Error(`${me}'s Ultimate cannot target Pearl herself ("on one designated ally character other than this unit")`)
              if (!battle.isCharacter(target)) throw new Error(`${me}'s Ultimate target ${target} is not an ally character`)
              battle.performAction(me, 'ultimate', 'ultimate', () => {
                battle.targetAlly(me, target)
                party.setEnergy(me, 0)
                party.gainEnergy(me, ULT_ENERGY)
                gainCb(ULT_CB)
                applyDeepLearning(target, DEEP_LEARNING_CHARGE)
                const n = elation.elationCount()
                const advance = archetypeAdvance(n)
                if (advance > 0 && timeline.has(target)) timeline.advance(target, advance)
                if (e >= 2 && advance > 0) {
                  for (const m of elation.elationCharacters()) {
                    if (m.key !== me && m.key !== target && timeline.has(m.key)) timeline.advance(m.key, advance)
                  }
                }
                if (n >= 4) {
                  owedTurns.push(target)
                  battle.grantExtraTurn(target)
                }
              })
            },
          },
        },

        quantities: {
          repellency: () => cb * REPELLENCY_PER_CB,
          deep_learning: () => dlActive(),
          deep_learning_charge: () => (dlActive() ? charge : 0),
          proc_pending: () => procs.has(me),
        },

        attackerState: () => ({
          characterConditionals: {
            deepLearning: dlActive(),
            certifiedBanger: holdsCb(),
            certifiedBangerStacks: cb,
            punchlineStacks: pricingOwnProc ? elation.certifiedBanger(me) : elation.punchlineTakenIntoAccount(),
            lowestHpTargetHeal: false,
            traceDefToElation: panoptic,
            traceElationToHealing: panoptic,
            traceEffectRes: sensory,
            talentLowHpDmgReduction: false,
            e1ElationShare: e >= 1,
            e2Merrymake: e >= 2,
            e4ElationSkillBoost: e >= 4,
            e6Buffs: e >= 6 && dlActive(),
          },
        }),

        teammateState: (attacker: Member, _enemy: UnitId): TeammateState => ({
          // The Elation DMG Pearl makes `attacker` deal, only while it is being dealt (`dealElation`).
          ...(dealing !== undefined && dealing.unit === attacker.key && { extraHits: [dealing.hit] }),
          characterConditionals: {
            deepLearning: dlActive(),
            elationSkillProc: false,
            certifiedBangerStacks: alive() ? cb : 0,
            punchlineStacks: elation.punchline,
            traceEffectRes: sensory && alive(),
            talentLowHpDmgReduction: false,
            e1ElationShare: e >= 1 && alive(),
            e2Merrymake: e >= 2 && alive(),
            e4ElationSkillBoost: e >= 4,
            e6Buffs: e >= 6 && alive() && dlActive(),
          },
        }),

        onBattleStart: ({ techniques }) => {
          for (const m of battle.members) syncLowHp(m.key)
          if (!techniques) return
          gainCb(TECHNIQUE_CB)
          const others = battle.members.filter((m) => m.key !== me && onField(m.key))
          const named = options.techniqueTarget === undefined ? undefined : others.find((m) => m.key === options.techniqueTarget)
          const pick = named ?? others.find((m) => m.kit.path === 'Elation') ?? others[0]
          if (pick !== undefined) applyDeepLearning(pick.key, TECHNIQUE_CHARGE)
        },
      }
    },
  }
}

export const Pearl: Kit = makePearl()
