import type { LightConeModule } from './equipment'

/**
 * Solitary Healing (24003), local fork 2026-12-11, from the in-game text (`node tools/gamedata/lc-text.mjs 24003`, dumped in
 * docs/kit-text/lc-24003.txt) and the game's data (`Config/ConfigAbility/Equip/EquipmemtAbility.json`, `Ability24003`). Fribbels:
 * `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/SolitaryHealing.ts`.
 * Summary: Break Effect +20% (S1; always on, Fribbels adds it). When the wearer uses their Ultimate, DoT dealt by the wearer +24% for 2
 * turns (S1; 30 / 36 / 42 / 48% at S2-S5). When an enemy suffering from DoT imposed by the wearer is defeated, the wearer regenerates 4
 * Energy (S1; 4.5 / 5 / 5.5 / 6).
 *
 * The DoT buff: data `OnBeforeSkillUse` with SkillType Ultra adds `MEquip_24003_DotDamageAddedRatio` (LifeTime 2, the default
 * LifeStepMoment: counted at the end of the wearer's turns). The module keeps it as a modifier on the wearer, applied (or refreshed) at
 * the start of each of the wearer's Ultimates (`actionStarted`), and gives Fribbels' switch `postUltDotDmgBuff` its live value.
 * The energy: data `OnListenCharacterDie` on an enemy whose killer is a valid unit that is not an enemy, and that holds a modifier with
 * the STAT_DOT flag from the wearer: the engine's `enemyDefeated` with a killer (a forced defeat, an enemy leaving, gives nothing) and a
 * modifier flagged `STAT_DOT` (`Modifier.flags`) whose source is the wearer on the enemy (its modifiers are still on it while the event runs). Whoever killed it.
 * The energy is scaled by Energy Regeneration Rate: `ModifySPNew` with `AddValue`, whose fixed form is `FixedAddValue` (framework review
 * JQ #16; JQ8 closed).
 */

const DOT_BOOST_TURNS = 2
const ENERGY_BY_SUPERIMPOSITION = [4, 4.5, 5, 5.5, 6] as const

export const solitaryHealingBuffId = (wearer: string) => `lightcone.24003.dot_boost:${wearer}`

export const SolitaryHealing: LightConeModule = {
  kind: 'lightCone',
  id: '24003',
  name: 'Solitary Healing',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    const energy = ENERGY_BY_SUPERIMPOSITION[level - 1]
    if (energy === undefined) throw new Error(`Solitary Healing: superimposition must be 1 to 5, got ${level}`)
    const id = solitaryHealingBuffId(me)

    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (actor !== me || kind !== 'ultimate') return
      timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: DOT_BOOST_TURNS, tick: 'turnEnd' } })
    })
    timeline.bus.on('enemyDefeated', ({ enemy, killer }) => {
      if (killer === undefined || party.get(me).downed) return
      if (!timeline.modifiers.on(enemy).some((m) => m.flags.includes('STAT_DOT') && m.source === me)) return
      party.gainEnergy(me, energy)
    })
    return {
      attackerState: () => ({ lightConeConditionals: { postUltDotDmgBuff: timeline.modifiers.has(me, id) } }),
    }
  },
}
