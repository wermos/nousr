import type { SetModule } from './equipment'

/**
 * Broken Keel (set 310), an ornament, from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 310`).
 * Summary: 2 pieces +10% Effect RES for the wearer. While the wearer's Effect RES is 30% or more, all allies' CRIT DMG
 * is +10%.
 *
 * The wearer's own attacks are right without a module value: Fribbels' dynamic conditional (BrokenKeelConditional)
 * reads the wearer's Effect RES from the build and applies the team CRIT DMG only at 30% or more.
 *
 * A teammate's attack takes the team effect from Fribbels' teamOrnamentSet flag, which Fribbels applies with no Effect
 * RES check. So the module decides the flag: `teammateState` gives `teamOrnamentSet: 'Broken Keel'` only when the
 * wearer's Effect RES is 30% or more.
 *
 * APPROXIMATION: the wearer's Effect RES is the member's basic (out-of-combat) Effect RES, `wearer.stats.effectRes`,
 * which the runner fills from the kernel's basic stats (it includes this set's own +10%). In-combat Effect RES buffs
 * (a teammate's or the wearer's own) are ignored, so a wearer just under 30% who is buffed over it in the fight still
 * reads as under, and the reverse cannot happen (no in-combat effect lowers it here).
 *
 * A wearer without `stats.effectRes` (a test member built by hand) is refused at create(): without the number the flag
 * cannot be decided.
 *
 * In-battle `CriticalDamageBase` (local fork, 2026-12-08; framework review-bronya-1101-2026-12-08 row 1): the team effect is the
 * in-battle modifier `MRelic_310_Sub` (Config/ConfigAbility/RelicAbility.json: `StackProperty CriticalDamageBase` 0.1,
 * `RemoveWhenCasterDead`), added by `MRelic_310_Main` OnEnterBattle (wave 1) to `AllLightTeam` when the wearer's Effect RES is 30% or
 * more. Effects that read a unit's live `CriticalDamageBase` (Bronya's Ultimate snapshot, Mem's Friends! Together!) see it, so the
 * module also records it (`BROKEN_KEEL_CD_MODIFIER`, `critDmgBase` 0.1, priced nothing: the kernel has the CRIT DMG from the flags
 * above) on every character at the battle start, removed when the wearer is downed. Memosprites summoned later do not get it (the
 * config adds it once, with no listener for new units); whether `AllLightTeam` includes a memosprite already on the field at the
 * battle start is not decoded (none is in NouSR).
 */

/** The wearer's Effect RES, as a fraction, at which the team effect turns on. */
const THRESHOLD = 0.3
/** The team effect's CRIT DMG, as recorded for `CriticalDamageBase` readers. */
const TEAM_CD = 0.1
/** The id of the in-battle `CriticalDamageBase` record a wearer gives (`MRelic_310_Sub`). */
export const brokenKeelCdModifier = (wearer: string): string => `set.310.cd:${wearer}`

export const BrokenKeel: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: 'Broken Keel',
  setId: '310',

  create(battle, wearer) {
    const effectRes = wearer.stats.effectRes
    if (effectRes === undefined) {
      throw new Error(`Broken Keel (wearer ${wearer.key}): the member has no stats.effectRes, so whether its Effect RES is 30% or more is unknown`)
    }
    const on = effectRes >= THRESHOLD
    if (on) {
      const me = wearer.key
      const { timeline } = battle
      const id = brokenKeelCdModifier(me)
      timeline.bus.on('battleStart', () => {
        if (battle.party.get(me).downed) return
        for (const m of battle.members) {
          if (!battle.party.get(m.key).downed) timeline.modifiers.apply({ id, target: m.key, source: me, critDmgBase: TEAM_CD })
        }
      })
      timeline.bus.on('unitDowned', ({ unit }) => {
        if (unit === me) for (const m of battle.members) timeline.modifiers.remove(m.key, id)
      })
    }
    return {
      teammateState: () => (on ? { teamOrnamentSet: 'Broken Keel' } : {}),
    }
  },
}
