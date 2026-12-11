import { watchAllyAbilities } from '../kits/allyAbilities'
import type { EquipmentInstance, SetModule } from './equipment'

/**
 * Wavestrider Captain (set 126), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 126`) and its ability
 * (`.gamedata-full/Config/ConfigAbility/Equip/Equip33.json`, `Ability51261`; parameters `SkillRelic` 126_4 = [2 layers, ATK 0.48, 1 turn]).
 * Summary: 2 pieces: CRIT DMG +16%. 4 pieces: when the wearer becomes the target of another ally target's ability, gains 1 stack of
 * "Help" (up to 2). If there are 2 stacks when the wearer uses their Ultimate, consumes all "Help" to increase the wearer's ATK by
 * 48% for 1 turn.
 *
 * Kind of each part:
 * - CRIT DMG +16%: always on. Fribbels adds it itself (`p2c`).
 * - The 4-piece ATK +48%: Fribbels switch `setConditionals['Wavestrider Captain']` (`enabledWavestriderCaptain`, default ON), given
 *   its live value: whether the wearer holds the modifier `WAVESTRIDER_ATK` (`MRelic_126_Sub2`, `LifeTime` 1: the wearer's own turns,
 *   counted at their ends; a turn it is gained in does not count, the engine's rule, as the data sets no `LifeStepImmediately`).
 * - "Uses their Ultimate" (`MRelic_126_Sub` on `OnBeforeSkillUse` with `ByCurrentSkillType Ultra` and `_Layer` equal to the max layer
 *   2: `AddModifier MRelic_126_Sub2`, then `RemoveSelfModifier`): at the wearer's `actionStarted` of kind 'ultimate', BEFORE its hits,
 *   so the Ultimate that spends the Help is itself priced with ATK +48%; all Help is spent there. With 1 stack nothing happens and the
 *   stack stays. (Fixed 2026-12-11, review-saber-1014-2026-12 finding 1: it was applied at `actionUsed`, after the Ultimate.)
 *   For Phainon that is the transformation (and his final hit, which finds no Help: teammates cannot act during the transformation).
 *   The buff now exists when the transformation extends the buffs of the character whose turn it is by 1 turn, so it is extended too
 *   when he casts in his own turn (the game's order: `OnBeforeSkillUse` runs before the skill's own tasks).
 * - "Help" (`MRelic_126_Main` on `OnListenBeforeSkillUse`: a teammate other than the wearer uses a skill whose target list or sub-target
 *   list holds the wearer; +1 layer, max 2): the engine publishes no ally target lists, so this module infers them
 *   (`watchAllyAbilities`: during the action, the acting ally's side gave the wearer a buff, a Shield, a heal or energy), one stack per
 *   action, counted when the action ends rather than before it. The wearer's own actions and enemies' do not count. Known gap
 *   (review-saber-1014-2026-12 finding 2): an ally ability that targets the wearer with no effect on it gives no Help here, and energy
 *   given without targeting it gives Help here.
 *   IN-GAME CHECK: blast and all-ally abilities (Sparkle's Ultimate, Dan Heng PT's Shields, the Souldragon's actions) count.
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
    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (actor !== me || kind !== 'ultimate' || help < HELP_MAX) return
      help = 0
      timeline.modifiers.apply({ id: WAVESTRIDER_ATK, target: me, source: me, duration: { turns: 1, tick: 'turnEnd' } })
    })

    return {
      attackerState: () => ({ setConditionals: { [NAME]: timeline.modifiers.has(me, WAVESTRIDER_ATK) } }),
    }
  },
}
