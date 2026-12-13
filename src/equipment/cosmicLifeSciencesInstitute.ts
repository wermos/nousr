import { setWithoutBehaviour } from './equipment'

/**
 * Cosmic Life Sciences Institute (ornament set 328), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 328`).
 * Summary: 2 pieces. When entering combat, if the wearer's Max Energy is 200 or more, the wearer's DMG dealt rises 0.2% for every point
 * above 200, at most 32%.
 *
 * The game's data (`RelicSetSkillConfig` 328, 2 pieces: ability `Ability53281`, parameters [200, 0.0019999999, 0.32]; the ability in
 * `.gamedata-full/Config/ConfigAbility/Equip/Equip44.json`, modifiers `MRelic_328_Main` and `MRelic_328_Sub`):
 * - `MRelic_328_Main`, `OnEnterBattle` on wave 1 only (`ByCompareWaveCount Equal 1`): reads the wearer's `MaxSP` once; when it is
 *   greater than 200 it sets `_DamageAdd` = (MaxSP - 200) x 0.002 (postfix `AQABAQMBAgQR`: MaxSP, 200, minus, 0.002, times), caps it at
 *   0.32, and adds `MRelic_328_Sub`.
 * - `MRelic_328_Sub`: `AllDamageTypeAddedRatio` + `_DamageAdd` on the wearer, with no `LifeTime`: it stays for the whole battle, every
 *   wave, and nothing removes it.
 * So the set is a fixed DMG% from the wearer's Max Energy (`AvatarConfig` `SPNeed`), on from battle start to the end. (The text says
 * "greater than or equal to 200" and the config compares "Greater": at exactly 200 both give 0, so they agree.)
 *
 * Registered with `setWithoutBehaviour`: Fribbels prices all of it itself
 * (`vendor/hsr-optimizer/src/lib/sets/ornaments/CosmicLifeSciencesInstitute.ts`: `BOOST` + min(0.32, max(0, baseEnergy - 200) x 0.002)
 * in `p2x`, always applied; `baseEnergy` is the character's `max_sp`). It reads no conditional value (display BOOLEAN, not modifiable,
 * default true), so there is nothing for a module to supply. Fribbels' `max_sp` equals the game's `SPNeed` for every character both
 * have (98 of 98, checked 2026-12-13); the only character Fribbels has with no `SPNeed` is Castorice (special energy: Fribbels 120, below
 * 200, so 0 either way). The game's 0.0019999999 against Fribbels' 0.002 differs by under 2e-8 of DMG%.
 * Max Energy is read once at battle entry, so a later change (Phainon's Transformation, `party.setMaxEnergy`) does not move it, as in
 * Fribbels, which reads `max_sp`.
 * The integration test (`src/kernel/fribbels/cosmicLifeSciencesInstitute.integration.test.ts`) shows the kernel's value at 360, 350,
 * 220 and 130 Max Energy, with benchmark and scanned relics.
 * Memosprites: the bonus sits on the wearer; whether a memosprite's damage (Evernight's Evey, Aglaea's Garmentmaker) inherits it is
 * unverified, and the kernel gives them none. IN-GAME CHECK CLSI-1 (`docs/in-game-checks.md`).
 */

export const CosmicLifeSciencesInstitute = setWithoutBehaviour({
  type: 'ornament',
  name: 'Cosmic Life Sciences Institute',
  setId: '328',
  reason: "its DMG bonus is a fixed function of the wearer's Max Energy that Fribbels evaluates itself, on for the whole battle",
})
