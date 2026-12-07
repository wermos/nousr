import type { AttackSpec } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { EquipmentInstance, SetModule, SetPieces } from './equipment'

/**
 * Hero of Triumphant Song (set 123), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 123`) and its config
 * (`.gamedata-full/Config/ConfigAbility/Equip/Equip30.json`, `MRelic_123_Main` / `_Sub1` / `_Sub2` / `_Sub3`).
 * Summary: 2 pieces: ATK +12%. 4 pieces: while the wearer's memosprite is on the field, the wearer's SPD +6%. When the wearer's
 * memosprite attacks, the wearer's and the memosprite's CRIT DMG +30% for 2 turns.
 *
 * Kind of each part:
 * - ATK +12% (2 pieces): always on; Fribbels adds it itself (`p2c`).
 * - SPD +6% (4 pieces, config `_Sub1`, `SpeedAddedRatio`, added when a memosprite of the wearer is created or is on the field at battle
 *   entry, removed when it dies): a timeline modifier on the wearer while it has a memosprite on the field.
 * - CRIT DMG +30% (4 pieces, config `_Sub2` on the memosprite: `OnBeforeAttack`, the attacking hit itself gets +30% through
 *   `ModifyDamageData` unless the memosprite already holds the buff, then `_Sub3` (`CriticalDamageBase` +30%) is added to the
 *   memosprite and to the wearer, `LifeTime` 2 each): modifiers on both, 2 of each holder's own turns, counted at the end of each.
 *
 * Fribbels has one switch, `setConditionals['Hero of Triumphant Song']`, which gates both its SPD% and its CRIT DMG (on the wearer and
 * its memosprite). The SPD of the timeline is this module's modifier; the switch is given the CRIT DMG state, so the kernel's SPD% follows
 * the CRIT DMG buff (it only matters for an effect that scales with the kernel's SPD, which no memosprite owner here has).
 *
 * A memosprite's attack: an attack (`Battle.attack`) of the wearer whose kernel ability is a `MEMO_` one, or that names one of the
 * wearer's memosprites as `dealtBy` (Trailblazer (Remembrance)'s Ultimate and the Mem half of her Enhanced Basic ATK). While one is priced
 * the switch is on (the attacking hit has the +30% either way); when it has resolved both modifiers are applied. Any other hit of the
 * wearer (its own Basic ATK, Skill, ...) reads the wearer's modifier. Kits whose memosprite damage is neither (Castorice's Boneclaw is her
 * `SKILL` hit 1) are not recognised: NOT MODELLED for them.
 *
 * The CRIT DMG modifiers carry `critDmgBase` 0.3 (the config's `CriticalDamageBase`), which a memosprite's own effect can read through
 * `ModifierStore.critDmgBase` (Trailblazer (Remembrance)'s Mem: its team CRIT DMG buff re-reads Mem's live `CriticalDamageBase`).
 *
 * IN-GAME CHECK: the memosprite's own modifier is not read separately: a memosprite's hit is always a memosprite attack, which has the
 * buff at its hit. So the wearer's 2 turns decide only the wearer's own hits.
 * IN-GAME CHECK: the SPD +6% follows the memosprite being on the field, from the moment it is summoned to the moment it leaves.
 */

const NAME = 'Hero of Triumphant Song'
const SPD_PCT = 0.06
const CD_TURNS = 2
const CD_PCT = 0.3
export const HOTS_SPD_MODIFIER = 'heroOfTriumphantSong.spd'
export const HOTS_CD_MODIFIER = 'heroOfTriumphantSong.crit_dmg'

export const HeroOfTriumphantSong: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '123',

  create(battle, wearer, pieces: SetPieces): EquipmentInstance {
    if (pieces < 4) return { attackerState: () => ({ setConditionals: { [NAME]: false } }) }
    const me = wearer.key
    const { timeline } = battle
    const modifiers = timeline.modifiers

    const isMemoAttack = (spec: { attacker: UnitId, ability: string, dealtBy?: UnitId } | Readonly<AttackSpec> | undefined): boolean =>
      spec !== undefined &&
      spec.attacker === me &&
      (spec.ability.startsWith('MEMO_') || (spec.dealtBy !== undefined && battle.isMemosprite(spec.dealtBy) && battle.ownerOf(spec.dealtBy) === me))

    const syncSpd = () => {
      if (!timeline.has(me)) return
      const on = !battle.party.get(me).downed && battle.memospritesOf(me).length > 0
      if (on) modifiers.apply({ id: HOTS_SPD_MODIFIER, target: me, source: me, spdPct: SPD_PCT })
      else modifiers.remove(me, HOTS_SPD_MODIFIER)
    }
    timeline.bus.on('battleStart', syncSpd)
    timeline.bus.on('memospriteAdded', ({ owner }) => {
      if (owner === me) syncSpd()
    })
    timeline.bus.on('memospriteRemoved', ({ owner }) => {
      if (owner === me) syncSpd()
    })

    timeline.bus.on('attackResolved', (spec) => {
      if (!isMemoAttack(spec) || battle.party.get(me).downed) return
      const duration = { turns: CD_TURNS, tick: 'turnEnd' as const }
      // `_Sub3` stacks `CriticalDamageBase`: recorded on the modifier for effects that read the holder's live CRIT DMG (Mem's team buff).
      modifiers.apply({ id: HOTS_CD_MODIFIER, target: me, source: me, duration, critDmgBase: CD_PCT })
      for (const unit of battle.memospritesOf(me)) modifiers.apply({ id: HOTS_CD_MODIFIER, target: unit, source: me, duration, critDmgBase: CD_PCT })
    })

    return {
      attackerState: () => ({ setConditionals: { [NAME]: isMemoAttack(battle.attackInProgress) || modifiers.has(me, HOTS_CD_MODIFIER) } }),
    }
  },
}
