import type { SetModule } from './equipment'

/**
 * Penacony, Land of the Dreams (set 312), an ornament, from the in-game text (`node tools/gamedata/lc-text.mjs --set 312
 * .gamedata-merged`). Local fork 2026-12-11, for Ruan Mei (1303). Fribbels: `vendor/hsr-optimizer/src/lib/sets/ornaments/
 * PenaconyLandOfTheDreams.ts`.
 * Text: "2-piece: Increases wearer's Energy Regeneration Rate by 5%. Increases DMG by 10% for all other allies that are of the same Type
 * as the wearer."
 *
 * Config (`.gamedata-full/Config/ConfigAbility/Equip/RelicAbility.json`, `Ability53121`): `MRelic_312_Main` adds `MRelic_312_Sub`
 * (`StackProperty AllDamageTypeAddedRatio` param 1, 10%; `BehaviorFlagList RemoveWhenCasterDead`; `Stacking ReplaceByCaster`) at
 * `OnEnterBattle` to every `AllTeammate` (the wearer excluded) of the wearer's damage Type, and at `OnListenCharacterCreate` to every
 * ally unit created later of that Type (a memosprite summoned in the fight, the wearer's own included).
 *
 * Kind of each part:
 * - Energy Regeneration Rate: always on; Fribbels adds it, and the scenario's energy regen has it.
 * - The DMG for teammates: Fribbels' team ornament effect (`teamOrnamentSet`), which Fribbels applies to the attacker and its memosprite
 *   only when the attacker's element is the wearer's (`characterElement != teammateElement` returns). The module gives the flag while
 *   the wearer is not downed (`RemoveWhenCasterDead`); after that no teammate has the 10%.
 * - The wearer's own memosprite: Fribbels' set switch `setConditionals['Penacony, Land of the Dreams']` (default on) gives the wearer's
 *   memosprite hits the 10% (its `p2x`, `TargetTag.Memosprite`), never the wearer's own hits. The module passes it on while the wearer is
 *   not downed (a memosprite of the wearer is created with the wearer's Type, so the config gives it the Sub).
 *
 * Readings:
 * - IN-GAME CHECK (PN-1): a memosprite of a teammate of the wearer's Type gets the 10% (`OnListenCharacterCreate`), as Fribbels prices
 *   it (`SelfAndMemosprite`); memosprite hits are priced as their owner's in NouSR, so both follow the owner's element.
 * - Two wearers of the same Type: each gives its own Sub (`ReplaceByCaster`), so they stack, as Fribbels counts each teammate's flag.
 */

const NAME = 'Penacony, Land of the Dreams'

export const PenaconyLandOfTheDreams: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: NAME,
  setId: '312',

  create(battle, wearer) {
    const me = wearer.key
    const up = () => !battle.party.get(me).downed
    return {
      attackerState: () => ({ setConditionals: { [NAME]: up() } }),
      teammateState: () => (up() ? { teamOrnamentSet: NAME } : {}),
    }
  },
}
