import { isDeparted } from '../kits/allyAbilities'
import type { EquipmentInstance, SetModule } from './equipment'

/**
 * Arcadia of Woven Dreams (set 321), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 321`).
 * Summary: an ornament, 2 pieces: when the number of ally targets on the field is not 4, for every 1 additional / missing ally
 * target, the wearer's and their memosprite's DMG +9% / +12%, up to 4 / 3 stacks.
 *
 * Fribbels' switch `setConditionals['Arcadia of Woven Dreams']` (`valueArcadiaOfWovenDreams`) is the number of ally targets, 1 to 8
 * (36%, 24%, 12%, 0%, 9%, 18%, 27%, 36%); its presets assume 1 for Phainon and 4 plus the Remembrance memosprites for others. Here it
 * is counted live at every pricing: every character not downed and every memosprite on the field, less those that have departed
 * (`isDeparted`: Phainon's teammates during his transformation, which leaves 1), and less Demiurge (Cyrene's, "Out-of-Bounds",
 * which Fribbels leaves out too). Summons (Lightning-Lord, the Souldragon) are not ally targets. Clamped to 1..8.
 * IN-GAME CHECK: an untargetable memosprite (Netherwing, "backup") counts as an ally target on the field, as Fribbels counts it.
 * Nothing for teammates (it is the wearer's own DMG).
 */

const NAME = 'Arcadia of Woven Dreams'

export const ArcadiaOfWovenDreams: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: NAME,
  setId: '321',

  create(battle): EquipmentInstance {
    const allyTargets = (): number => {
      let count = 0
      for (const member of battle.members) {
        if (battle.party.get(member.key).downed) continue
        if (!isDeparted(battle, member.key)) count += 1
        for (const memo of battle.memospritesOf(member.key)) {
          if (!memo.endsWith('.demiurge') && !isDeparted(battle, memo)) count += 1
        }
      }
      return Math.min(8, Math.max(1, count))
    }
    return {
      attackerState: () => ({ setConditionals: { [NAME]: allyTargets() } }),
    }
  },
}
