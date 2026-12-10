import type { SetModule } from './equipment'

/**
 * Hunter of Glacial Forest (set 104), from the in-game text (`node tools/gamedata/lc-text.mjs --set 104 .gamedata-merged`). Local fork
 * 2026-12-10. Fribbels: `vendor/hsr-optimizer/src/lib/sets/relics/HunterOfGlacialForest.ts`.
 * Text: 2 pieces, "Increases Ice DMG by 10%." 4 pieces, "After the wearer uses their Ultimate, their CRIT DMG increases by 25% for 2
 * turn(s)."
 *
 * Config (`.gamedata-full/Config/ConfigAbility/Equip/RelicAbility.json`, `MRelic_104_Main`): `OnBeforeSkillUse` with `SkillType Ultra`
 * -> `MRelic_104_CriticalDamage` (`CriticalDamageBase` param 0, `Stacking ReplaceByCaster`) on the wearer with `LifeTime` param 1 (2
 * turns of the wearer). Applied BEFORE the Ultimate resolves, so the Ultimate's own hits have it, although the text says "after".
 *
 * Kind of each part:
 * - Ice DMG +10%: always on, Fribbels adds it itself (`p2c`).
 * - The CRIT DMG: Fribbels' switch `enabledHunterOfGlacialForest` (default ON). The module keeps it as a modifier on the wearer, applied
 *   (or refreshed to 2 turns) when the wearer's Ultimate starts (`actionStarted`), counted at the end of the wearer's turns (the engine's
 *   default: the turn it was applied in does not count; an Ultimate between turns then covers the wearer's next 2 turns). The switch
 *   is on while the modifier is there. The modifier also carries the 25% as `critDmgBase` (the game's property is
 *   `CriticalDamageBase`), for effects that read a unit's live CRIT DMG base; it prices nothing itself.
 *
 * IN-GAME CHECK (HG-1): the Ultimate's own damage has the +25% CRIT DMG (the config applies it before the skill; the text says "after").
 */

const NAME = 'Hunter of Glacial Forest'
export const HUNTER_CD = 'set.104.crit_dmg'
const CD = 0.25
const TURNS = 2

export const HunterOfGlacialForest: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '104',

  create(battle, wearer, pieces) {
    if (pieces !== 4) return {}
    const me = wearer.key
    const { timeline } = battle
    timeline.bus.on('actionStarted', (action) => {
      if (action.actor !== me || action.kind !== 'ultimate') return
      timeline.modifiers.apply({ id: HUNTER_CD, target: me, source: me, critDmgBase: CD, duration: { turns: TURNS, tick: 'turnEnd' } })
    })
    return {
      attackerState: () => ({ setConditionals: { [NAME]: timeline.modifiers.has(me, HUNTER_CD) } }),
    }
  },
}
