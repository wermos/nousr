import type { LightConeModule } from './equipment'

/**
 * For Tomorrow's Journey (22002), from the in-game text (`node tools/gamedata/lc-text.mjs 22002 .gamedata-merged`). Local fork
 * 2026-12-10, for Robin (1309). Fribbels: `vendor/hsr-optimizer/src/lib/conditionals/lightcone/4star/ForTomorrowsJourney.ts`.
 * Text (S1; S2-S5 in brackets): "Increases the wearer's ATK by 16% [20 / 24 / 28 / 32%]. After the wearer uses their Ultimate, increases
 * their DMG dealt by 18% [21 / 24 / 27 / 30%], lasting for 1 turn(s)."
 *
 * Config (`.gamedata-full/Config/ConfigAbility/Equip/EquipmemtAbility.json`, `MEquip_22002_Main`): `OnAfterSkillUse` with `SkillType
 * Ultra` -> `MEquip_22002_Sub` (`AllDamageTypeAddedRatio` param 1, `Stacking ReplaceByCaster`) on the wearer with `LifeTime` param 2 (1
 * turn of the wearer).
 *
 * Kind of each part:
 * - ATK: always on, Fribbels adds it itself.
 * - The DMG: Fribbels' switch `ultDmgBuff` (default ON, a BOOST on the wearer's own damage). The module keeps it as a modifier on the
 *   wearer, applied (or refreshed) after the wearer's Ultimate has resolved (`actionUsed`, so the Ultimate's own damage does not have
 *   it), for 1 turn counted at the end of the wearer's turns, the engine's default (the application turn does not count). The switch
 *   is on while the modifier is there.
 *
 * On Robin: her Ultimate takes her out of the Action Order for Concerto (`robin.ts`: `Timeline.suspend`), so she takes no turn until
 * it ends; the 1 turn is her first turn after Concerto, and every Concerto Additional DMG she deals until then has the 18%. That is the
 * data's reading (the modifier counts its holder's turns; the Concerto countdown is another entity).
 * IN-GAME CHECK (FTJ-1): Robin's Concerto Additional DMG has the +18% for the whole Concerto (until the end of her next turn).
 */

export const JOURNEY_DMG = 'lightcone.22002.dmg'
const TURNS = 1

export const ForTomorrowsJourney: LightConeModule = {
  kind: 'lightCone',
  id: '22002',
  name: "For Tomorrow's Journey",

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(Number.isInteger(level) && level >= 1 && level <= 5)) throw new Error(`For Tomorrow's Journey: superimposition must be 1 to 5, got ${level}`)

    timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.kind !== 'ultimate') return
      timeline.modifiers.apply({ id: JOURNEY_DMG, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })

    return {
      attackerState: () => ({ lightConeConditionals: { ultDmgBuff: timeline.modifiers.has(me, JOURNEY_DMG) } }),
    }
  },
}
