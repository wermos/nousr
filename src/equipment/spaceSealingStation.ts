import type { SetModule } from './equipment'

/**
 * Space Sealing Station (set 301), an ornament, from the in-game text (`node tools/gamedata/lc-text.mjs --set 301 .gamedata-merged`).
 * Local fork 2026-12-10. Fribbels: `vendor/hsr-optimizer/src/lib/sets/ornaments/SpaceSealingStation.ts`.
 * Text: 2 pieces, "Increases the wearer's ATK by 12%. When the wearer's SPD reaches 120 or higher, the wearer's ATK increases by an extra
 * 12%."
 *
 * Config (`.gamedata-full/Config/ConfigAbility/Equip/RelicAbility.json`, `MRelic_301_Main`): `OnAbilityPropertyChange` on `Speed`
 * adds `MRelic_301_Sub` (ATK% param 2) when the SPD leaves [0, 120) and removes it when it enters it, plus the same check `GreaterEqual`
 * 120 when the set is applied: the live in-battle SPD, 120 counts.
 *
 * Kind of each part:
 * - ATK +12%: always on, Fribbels adds it itself (`p2c`).
 * - The extra ATK: Fribbels' dynamic conditional (`SpaceSealingStationConditional`) adds 12% of base ATK when the wearer's in-combat SPD
 *   in the priced action is 120 or more (its boolean set switch is not read). So Fribbels decides on the kernel's SPD (basic SPD plus
 *   every SPD buff the request carries) and there is nothing to supply.
 *
 * Which SPD. The sim holds the wearer's SPD twice: the kernel's (what Fribbels' check reads) and the timeline's (basic SPD plus the timed
 * SPD modifiers). They should agree; where an SPD buff reaches only one side they could fall on different sides of 120, and the ATK
 * would be priced on an SPD the timeline does not have. As Fleet of the Ageless does at the same threshold, the module compares the two
 * at the start of every turn and after every action of anyone, and STOPS with an error naming both when they disagree about 120.
 * Downed wearer: nothing is checked.
 */

const NAME = 'Space Sealing Station'
const THRESHOLD = 120
/** A float comparison at the threshold. */
const EPSILON = 1e-9

const reached = (spd: number): boolean => spd + EPSILON >= THRESHOLD

export const SpaceSealingStation: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: NAME,
  setId: '301',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle

    /** Stops the run when the timeline's SPD and the kernel's are on different sides of 120. Called from listeners only (it asks the kernel). */
    const check = (): void => {
      if (!timeline.has(me) || party.get(me).downed) return
      const live = timeline.spd(me)
      const priced = battle.combatStats(me).SPD
      if (reached(live) === reached(priced)) return
      throw new Error(
        `${NAME} on ${me}: the timeline has ${me} at SPD ${live.toFixed(2)} and the kernel at ${priced.toFixed(2)}, on different sides of the ` +
          `${THRESHOLD} SPD threshold, so the extra 12% ATK (Fribbels reads the kernel's SPD) would not follow the SPD the timeline acts on. ` +
          "Make the two agree (an SPD buff one side does not carry), see the module's header.",
      )
    }
    timeline.bus.on('turnStart', check)
    timeline.bus.on('actionUsed', check)

    return {}
  },
}
