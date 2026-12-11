import { certain } from '../battle/battle'
import type { AttackSpec } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { ExtraAdditionalHit } from '../kernel/types'
import type { LightConeModule } from './equipment'

/**
 * Long May Rainbows Adorn the Sky (23042), from the in-game text (`node tools/gamedata/lc-text.mjs 23042 .gamedata-merged`). Local fork
 * 2026-12-11, for Hyacine (1409) and Little Ica. Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/
 * MayRainbowsRemainInTheSky.ts` (`vulnerability`, default ON, mutual: DMG taken by every enemy, for every attacker).
 * Text (S1; S2-S5 in brackets): "Increases the wearer's SPD by 18% [21 / 24 / 27 / 30%]. When the wearer uses Basic ATK, Skill, or
 * Ultimate, consumes all allies' HP equal to 1% [1.25 / 1.5 / 1.75 / 2%] of their current HP, and after the next attack of the wearer's
 * memosprite, enables it to additionally deal 1 instance of Additional DMG equal to 250% [312.5 / 375 / 437.5 / 500%] of the total
 * consumed HP to the attacked target, with the damage type based on the memosprite's type. Then, the total consumed HP is reset. When
 * the wearer's memosprite uses Memosprite Skill, increases the DMG taken by all enemies by 18% [22.5 / 27 / 31.5 / 36%], lasting for 2
 * turn(s). Effects of the same type cannot stack."
 *
 * Config (`.gamedata-full/Config/ConfigAbility/Equip/Equip33.json`, `Ability23042`; params [SPD, HP share, 0, DMG taken, 2, Additional
 * DMG ratio]):
 * - `MEquip_23042_Main` on the wearer, `OnBeforeSkillUse` of a Basic ATK, Skill or Ultimate: a `Retarget` of `AllLightTeam` (every ally
 *   unit, memosprites included) and, on each, `LoseHPByRatio` of its current HP (param 1, `Floor 1`: never below 1 HP); the HP each
 *   lost is added to `_LoseHPTotal`.
 * - `MEquip_23042_Sub` on the wearer's memosprite (added when it is created, its caster the memosprite): `OnAfterAttack`, when the
 *   wearer's `_LoseHPTotal` is above 0, `DamageByAttackProperty` on `AttackTargetList` (every target of that attack), damage type the
 *   memosprite's, `DamageValue` = total x param 5, `AttackType Pursued` (Additional DMG); then the total is set to 0. `OnBeforeSkillUse` of
 *   SkillType `Servant`: `AddModifier MEquip_23042_AllDamageTypeTakenRatio` (StatusConfig 4023042: a Debuff; `Stacking Replace`) on
 *   `AllDarkTeam` with param 3, `LifeTime` param 4 (2).
 *
 * Kind of each part:
 * - SPD: always on; a light cone stat (the scenario's SPD and Fribbels have it).
 * - The HP consumption: before each of the wearer's own Basic ATK, Skill and Ultimate (`actionStarted`, `actor` the wearer) every standing
 *   party character and every memosprite on the field spends the share of its current HP (`Party.consumeHp`, stops at 1 HP, source the
 *   wearer), and what they lost is added to the total. This is what feeds Hyacine's kit: every ally that lost HP is in Little Ica's next
 *   "Take Sky in Hand" heal (and her E2's SPD), and those heals go into her tally.
 * - The Additional DMG: after an attack by the wearer's memosprite (an attack of the wearer whose kernel ability is a `MEMO_` one or
 *   that names one of the wearer's memosprites as `dealtBy`, as Hero of Triumphant Song reads it), when the total is above 0, each enemy
 *   that attack hit (its `damageDealt` events, at their `chance`) takes one hit of (total x ratio) as the memosprite's Additional DMG, and
 *   the total goes to 0. It is dealt once the action has ended (the next `actionUsed`, credited to it, K35), with a bare
 *   `battle.attack({ ability: 'EXTRA' })` per enemy (parts marked `additional`). Fribbels prices no such hit, so the module gives the
 *   wearer an extra hit (K23) while it deals one: an `ADDITIONAL` hit scaling on 100% of the wearer's HP with `source: 'memosprite'`
 *   (the memosprite's buffs and CRIT, e.g. Hyacine's Talent DMG on Little Ica), and the part's multiple is (total x ratio) / the wearer's
 *   HP (`Battle.combatStats`), so the hit deals (total x ratio) x every damage multiplier of the memosprite.
 * - The DMG taken: when the wearer's memosprite starts a Memosprite Skill (`actionStarted`, `actor` a memosprite of the wearer, kind
 *   'skill': the engine's kind for a memosprite's Memosprite Skill), every enemy on the field gets a debuff (`Battle.applyDebuff`) for 2 of
 *   its own turns, counted at their end, refreshed by the next one. Fribbels' `vulnerability` switch is on, for the wearer's hits and every
 *   teammate's, against an enemy that has it.
 *
 * Readings:
 * - IN-GAME CHECK (RB-1): the Additional DMG hits every target of the memosprite's attack, each for the full (total x ratio)
 *   (`AttackTargetList`; the text says "the attacked target"). Little Ica's Rainclouds is an AoE, so every enemy takes it.
 * - IN-GAME CHECK (RB-2): the HP a memosprite spends counts in the total and is lost by it (`AllLightTeam`); Little Ica's own 4% cost in
 *   Take Sky in Hand is Hyacine's kit, not this light cone.
 * - IN-GAME CHECK (RB-3): the Additional DMG is the memosprite's damage (the Sub's caster is the memosprite: `InheritCaster TargetSelf`),
 *   so the memosprite's DMG buffs apply; it can crit with the memosprite's CRIT (Fribbels' Additional DMG function).
 * - The debuff counts as a debuff inflicted by the memosprite's action (StatusConfig `Debuff`), so "debuffed enemy" effects see it.
 * NOT MODELLED:
 * - Two wearers on one team: "Effects of the same type cannot stack" is one shared debuff here, but Fribbels would count each wearer's
 *   switch; no team in NouSR has two.
 * - A kill by the Additional DMG is credited to the wearer, not to the memosprite (the attack names no `dealtBy`, so that Hero of
 *   Triumphant Song does not count it as a memosprite attack).
 * - A memosprite attack that deals 0 damage to an enemy (no `damageDealt` for it) gives that enemy no Additional DMG.
 */

export const RAINBOWS_VULNERABILITY = 'lightcone.23042.vulnerability'
/** The extra hit's id in the wearer's kernel request (K23). */
export const RAINBOWS_HIT = 'lightcone.23042.additional'
/** Share of each ally's current HP consumed, by superimposition (S1 to S5). */
export const RAINBOWS_HP_SHARE = [0.01, 0.0125, 0.015, 0.0175, 0.02] as const
/** Additional DMG as a multiple of the total consumed HP, by superimposition. */
export const RAINBOWS_DMG_RATIO = [2.5, 3.125, 3.75, 4.375, 5] as const
const VULNERABILITY_TURNS = 2

export const LongMayRainbowsAdornTheSky: LightConeModule = {
  kind: 'lightCone',
  id: '23042',
  name: 'Long May Rainbows Adorn the Sky',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(Number.isInteger(level) && level >= 1 && level <= 5)) throw new Error(`Long May Rainbows Adorn the Sky: superimposition must be 1 to 5, got ${level}`)
    const hpShare = RAINBOWS_HP_SHARE[level - 1]!
    const ratio = RAINBOWS_DMG_RATIO[level - 1]!
    const extraHit: ExtraAdditionalHit = { id: RAINBOWS_HIT, damageType: 'ADDITIONAL', scalingStat: 'HP', multiple: 1, source: 'memosprite' }

    /** HP consumed since the memosprite's last attack. */
    let total = 0
    /** Per enemy, the chance the memosprite attack in progress hit it. */
    let hitNow = new Map<UnitId, number>()
    /** Additional DMG owed, dealt once the action in progress has ended. */
    const owed: Array<{ amount: number, targets: Map<UnitId, number> }> = []
    let dealing = false

    const isMemoAttack = (spec: { attacker: UnitId, ability: string, dealtBy?: UnitId } | Readonly<AttackSpec> | undefined): boolean =>
      spec !== undefined &&
      spec.attacker === me &&
      (spec.ability.startsWith('MEMO_') || (spec.dealtBy !== undefined && battle.isMemosprite(spec.dealtBy) && battle.ownerOf(spec.dealtBy) === me))

    timeline.bus.on('actionStarted', (action) => {
      if (party.get(me).downed) return
      if (action.actor === me && (action.kind === 'basic' || action.kind === 'skill' || action.kind === 'ultimate')) {
        const units = battle.members.flatMap((m) => [m.key, ...battle.memospritesOf(m.key)])
        for (const unit of units) {
          if (!party.has(unit) || party.get(unit).downed) continue
          total += party.consumeHp(unit, hpShare * party.get(unit).hp, me)
        }
      } else if (action.owner === me && action.actor !== me && action.kind === 'skill') {
        for (const enemy of battle.enemies.ids) {
          battle.applyDebuff({ id: RAINBOWS_VULNERABILITY, target: enemy, source: me, duration: { turns: VULNERABILITY_TURNS, tick: 'turnEnd' } })
        }
      }
    })

    timeline.bus.on('damageDealt', (hit) => {
      if (dealing || hit.attacker !== me || !(hit.chance > 0) || !isMemoAttack(battle.attackInProgress)) return
      hitNow.set(hit.enemy, Math.max(hitNow.get(hit.enemy) ?? 0, hit.chance))
    })
    timeline.bus.on('attackResolved', (spec) => {
      if (dealing || !isMemoAttack(spec) || spec.parts.every((p) => p.additional === true)) return
      const targets = hitNow
      hitNow = new Map()
      if (total > 0 && targets.size > 0 && !party.get(me).downed) owed.push({ amount: total, targets })
      total = 0
    })
    timeline.bus.on('actionUsed', () => {
      if (dealing || owed.length === 0) return
      const due = owed.splice(0)
      dealing = true
      try {
        const hp = battle.combatStats(me).HP
        for (const { amount, targets } of due) {
          for (const [enemy, chance] of targets) {
            if (!battle.enemies.has(enemy)) continue
            battle.attack({
              attacker: me,
              ability: 'EXTRA',
              chance,
              parts: [{ shape: 'single', target: enemy, scaling: (chance * amount * ratio) / hp, hit: battle.extraHitIndex(me, RAINBOWS_HIT, enemy), additional: true }],
            })
          }
        }
      } finally {
        dealing = false
      }
    })

    const vulnerable = (enemy: UnitId) => certain(battle.presence(enemy, RAINBOWS_VULNERABILITY))
    return {
      attackerState: (enemy) => ({
        lightConeConditionals: { vulnerability: vulnerable(enemy) },
        ...(dealing && { extraHits: [extraHit] }),
      }),
      teammateState: (_attacker, enemy) => ({ lightConeConditionals: { vulnerability: vulnerable(enemy) } }),
    }
  },
}
