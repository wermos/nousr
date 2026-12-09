import type { LightConeModule } from './equipment'

/**
 * Flickering Stars (23061), from the in-game text (`node tools/gamedata/lc-text.mjs 23061 .gamedata-merged`; dump
 * `framework/kit-text-23061.txt`) and its ability config (`.gamedata-full/Config/ConfigAbility/Equip/Equip44.json`, `Ability23061`,
 * datamine 957e082). Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/FlickeringStars.ts`. Erudition.
 * Summary (S1; S5): the wearer's CRIT Rate +18% (30%). When any ally character consumes a total of 4 or more Skill Points in a single
 * turn, the wearer gains "Radiant Crown" for 3 turns. While the wearer holds it: all allies' DMG ignores 20% (36%) of the target's DEF,
 * and the wearer's Skill DMG +72% (120%). "Effects of the same type cannot stack."
 *
 * Kind of each part:
 * - CRIT Rate +18%: always on. Fribbels adds it itself (the cone's passive in its game data).
 * - Radiant Crown: Fribbels' switch `radiantCrown` (default on), both as the wearer's own (`precomputeEffectsContainer`: BOOST on
 *   SKILL damage) and as a teammate (`precomputeMutualEffectsContainer`: DEF_PEN for the full team, the wearer's own hits included). The
 *   module keeps it as a modifier on the wearer (3 of the wearer's turns, counted at the end of the turn; applied in the wearer's own
 *   turn it lasts to the end of its third turn after) and gives the switch its live value both ways.
 * - The trigger, from the config (`MEquip_23061_Main`): `OnListenBpChange` with a negative change (`ByCompareParamValue` Less 0) whose
 *   entity is an ally (`TeamLight`) character (`EntityTypeMask` Avatar) that is the current turn's owner (`ByCompareTarget`
 *   `CurrentTurnOwnerEntity`) adds the amount to `MDF_BPSpendCount`; when that reaches param 2 (4) and it has not triggered yet this
 *   turn (`MDF_BPTriggered` < 1), it adds `MEquip_23061_Sub` (LifeTime param 3 = 3) and sets the flag. `OnListenTurnEnd` (any turn)
 *   clears the count and the flag. The module: each `skillPointsChanged` with a negative delta whose `by` is a team member (a character,
 *   not a memosprite) and the owner of `Timeline.activeTurn` is added to that turn's tally; at 4 the modifier is applied (once per turn;
 *   a later turn that reaches 4 again refreshes it, as `Stacking` ReplaceByCaster). Archer's Circuit Connection is one turn (the battle
 *   keeps it open), so his second Skill (2 + 2) triggers it; Rin Tohsaka's Enhanced Skill does when it consumes 4 or more (6 or more
 *   Skill Points before it). A consumption outside any turn, or by someone who is not the turn's owner (an Ultimate used in another
 *   unit's turn), is not counted.
 * - Skill DMG +72%: config `MEquip_23061_Sub` `OnBeforeHitAll` with `ByAttackType` BPSkill, `Attacker_AllDamageTypeAddedRatio`: the
 *   wearer's own Skill hits only (Fribbels' SKILL damage type; Rin Tohsaka's Skill and Enhanced Skill are her SKILL hit).
 * - DEF ignore 20%: the halo `MEquip_23061_Sub_Team` on every ally (`AllLightTeamWithAllLightTeamUnselectable`), `OnBeforeHitAll`
 *   `Defender_DefenceAddedRatio` -20%, removed when the Sub ends (`OnDestroy`).
 *
 * IN-GAME CHECK (FS1): Radiant Crown is applied at the Skill Point change, so the rest of that action's hits already have it (the
 *   engine changes Skill Points before an action's hit). The same rule is seen in game for Tengoku@Livestream (TG1, settled from two
 *   recordings, framework ledger 158: its buff lands at the Skill Point change; the AS node 2 recording's later buff was Rin Tohsaka's
 *   Joint ATK restarting Tengoku's count). Whether Radiant Crown's per-turn tally also restarts at that Joint ATK is FS4 (open).
 * IN-GAME CHECK (FS2): "3 turns" are the wearer's turns, counted at the end of the turn, as for every other "lasting for N turns" buff on
 *   the wearer (Tengoku@Livestream, The Finale of a Lie).
 * IN-GAME CHECK (FS3): a Skill Point consumption paid from an offset resource (Sparxie's Thrill, `consumeSkillPointOffset`) counts, as
 *   its text says it "is considered as consuming Skill Points".
 *
 * NOT MODELLED: "Effects of the same type cannot stack" for two wearers (or another DEF-ignore source Fribbels files under the same
 *   type): each wearer's switch is given on its own.
 */

const DEF_IGNORE = [0.2, 0.24, 0.28, 0.32, 0.36] as const
const SKILL_DMG = [0.72, 0.84, 0.96, 1.08, 1.2] as const
const THRESHOLD = 4
const TURNS = 3

export const radiantCrownId = (wearer: string) => `lightcone.23061.radiant_crown:${wearer}`

export const FlickeringStars: LightConeModule = {
  kind: 'lightCone',
  id: '23061',
  name: 'Flickering Stars',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    if (DEF_IGNORE[level - 1] === undefined || SKILL_DMG[level - 1] === undefined) {
      throw new Error(`Flickering Stars: superimposition must be 1 to 5, got ${level}`)
    }
    const id = radiantCrownId(me)
    const holds = () => timeline.modifiers.has(me, id) && !party.get(me).downed

    let turn: number | undefined
    let consumed = 0
    let triggered = false

    timeline.bus.on('skillPointsChanged', (change) => {
      if (!(change.delta < 0)) return
      const active = timeline.activeTurn
      if (active === undefined || change.by === undefined || change.by !== active.unit) return
      if (!battle.members.some((m) => m.key === change.by)) return
      if (active.serial !== turn) {
        turn = active.serial
        consumed = 0
        triggered = false
      }
      consumed += -change.delta
      if (triggered || consumed < THRESHOLD - 1e-9 || party.get(me).downed) return
      triggered = true
      timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })

    return {
      attackerState: () => ({ lightConeConditionals: { radiantCrown: holds() } }),
      teammateState: () => ({ lightConeConditionals: { radiantCrown: holds() } }),
    }
  },
}
