import { watchAllyAbilities } from '../kits/allyAbilities'
import type { EquipmentInstance, SetModule } from './equipment'

/**
 * Wavestrider Captain (set 126), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 126`).
 * Summary: 2 pieces: CRIT DMG +16%. 4 pieces: when the wearer becomes the target of another ally target's ability, gains 1 stack of
 * "Help" (up to 2). If there are 2 stacks when the wearer uses their Ultimate, consumes all "Help" to increase the wearer's ATK by
 * 48% for 1 turn.
 *
 * Kind of each part:
 * - CRIT DMG +16%: always on. Fribbels adds it itself (`p2c`).
 * - The 4-piece ATK +48%: Fribbels switch `setConditionals['Wavestrider Captain']` (`enabledWavestriderCaptain`, default ON), given
 *   its live value: whether the wearer holds the modifier `WAVESTRIDER_ATK` (1 turn, the wearer's own turns, counted at their ends;
 *   applied after the Ultimate resolves, so the turn it is cast in does not count).
 * - "Help": an ally action that targets the wearer (`watchAllyAbilities`: during it, the acting ally's side gave the wearer a buff, a
 *   Shield, a heal or energy), one stack per action. The wearer's own actions and enemies' do not count.
 *   IN-GAME CHECK: blast and all-ally abilities (Sparkle's Ultimate, Dan Heng PT's Shields, the Souldragon's actions) count.
 * - "Uses their Ultimate": an `actionUsed` of the wearer of kind 'ultimate'. For Phainon that is the transformation (and his final
 *   hit, which finds no Help: teammates cannot act during the transformation).
 * Nothing for teammates.
 */

const NAME = 'Wavestrider Captain'
export const WAVESTRIDER_ATK = 'set.126.atk'
const HELP_MAX = 2

export const WavestriderCaptain: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '126',

  create(battle, wearer, pieces): EquipmentInstance {
    const me = wearer.key
    const { timeline } = battle
    if (pieces < 4) return { attackerState: () => ({ setConditionals: { [NAME]: false } }) }
    let help = 0

    // A summon's action is not an ally's ability (same reading as Phainon's Coreflame, verified in game 2026-12-04).
    watchAllyAbilities(battle, ({ owner, targets, energized, summon }) => {
      if (summon) return
      if (owner === me) return
      if (targets.has(me) || energized.has(me)) help = Math.min(HELP_MAX, help + 1)
    })
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.kind !== 'ultimate' || help < HELP_MAX) return
      help = 0
      timeline.modifiers.apply({ id: WAVESTRIDER_ATK, target: me, source: me, duration: { turns: 1, tick: 'turnEnd' } })
    })

    return {
      attackerState: () => ({ setConditionals: { [NAME]: timeline.modifiers.has(me, WAVESTRIDER_ATK) } }),
    }
  },
}
