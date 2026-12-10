import { setWithoutBehaviour } from './equipment'

/**
 * Knight of Purity Palace (set 103), from the in-game text (`node tools/gamedata/lc-text.mjs --set 103`):
 * 2 pieces: "Increases DEF by 15%." 4 pieces: "Increases the max DMG that can be absorbed by the Shield created by the wearer by 20%."
 *
 * Both are always on, and Fribbels applies both itself (`KnightOfPurityPalace.ts`: `p2c` DEF% +15%; `p4x` BOOST +20% filtered on the
 * SHIELD output, so it scales the wearer's own kernel shield hits and no damage hit). It reads no conditional, so there is nothing
 * for a module to supply.
 *
 * Who gets the 4-piece: a kit that sizes its shields from the kernel's shield hit of the wearer (Aventurine, `aventurine.ts`, reads
 * his `SKILL_SHIELD` hit) gets the +20%. A kit that computes its shields itself from its stats (Dan Heng PT, `danHengPT.ts`) does not:
 * its shields stay without it (survival only; the same gap as Self-Enshrouded Recluse's Shield Effect there).
 */
export const KnightOfPurityPalace = setWithoutBehaviour({
  type: 'relic',
  name: 'Knight of Purity Palace',
  setId: '103',
  reason: 'always-on stats only: DEF +15% and the wearer\'s Shield Effect +20%, both applied by Fribbels (no conditional)',
})
