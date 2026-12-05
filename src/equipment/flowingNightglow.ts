import type { LightConeModule } from './equipment'

/**
 * Flowing Nightglow (23026), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23026`). Fribbels:
 * `vendor/hsr-optimizer/src/lib/conditionals/lightcone/5star/FlowingNightglow.ts`.
 * Summary: every time an ally attacks, the wearer gains 1 stack of "Cantillation" (max 5): Energy Regeneration Rate +3% each
 * (S1; 3.5 / 4 / 4.5 / 5%). When the wearer uses their Ultimate, Cantillation is removed and the wearer gains "Cadenza" for 1 turn:
 * the wearer's ATK +48% (S1; 60 / 72 / 84 / 96%) and all allies' DMG +24% (S1; 28 / 32 / 36 / 40%). The cone has no always-on stat.
 *
 * Fribbels has two switches. `cantillationStacks` (0 to 5, the wearer's ERR as the attacker) and `cadenzaActive` (the wearer's ATK% as
 * the attacker, and the team's DMG boost from a teammate wearer). Both defaults are on (5 stacks, Cadenza), so both are given live.
 * Fribbels puts Cadenza's "all allies' DMG" only in its teammate effects (FlowingNightglow.ts, `precomputeTeammateEffectsContainer`),
 * so the wearer's own hits would miss it: while the wearer holds Cadenza, the module injects it on the wearer's own price
 * (`injectedBuffs`: DMG_PERCENT, 'self', the same value). Found by the independent review of Robin (2026-12-04), whose kit carried it
 * until equipment modules could inject buffs.
 *
 * The timeline's energy: the party's Energy Regeneration Rate (what scales every energy gain) is kept in step with the stacks, by a
 * tracked delta (`Party.setStats`), as World-Remaking Deliverer keeps Max HP.
 *
 * Modelled:
 * - An ally attack: an action (`actionUsed`) of a member, memosprite or summon (credited to its owner) during which a `Battle.attack`
 *   with a non-Additional part resolved, the wearer's own included. One stack per action.
 * - The Ultimate: on the wearer's `actionUsed` of kind 'ultimate', the stacks go to 0 and Cadenza is a modifier on the wearer, 1 of
 *   the wearer's turns counted at its end (applied outside the wearer's turn it lasts to the end of the next one; applied inside it,
 *   to the end of the following one). A wearer that leaves the order (Robin's Concerto) keeps it until a turn of hers ends.
 *
 * IN-GAME CHECK: "an ally attacks" counts the wearer's own attacks, and is once per action.
 * IN-GAME CHECK: Cadenza and the stack removal are applied when the Ultimate has resolved, so an Ultimate that deals damage is not
 *   priced with Cadenza, and its own energy is gained with the stacks still on. An Ultimate that attacks leaves 0 stacks (its own
 *   attack does not add one after the removal).
 * IN-GAME CHECK: "lasting for 1 turn" is the wearer's turn, counted at its end.
 *
 * NOT MODELLED: two wearers' Cadenza DMG boosts are each given on their own (no "same effect does not stack" check).
 */

const ERR_BY_SUPERIMPOSITION = [0.03, 0.035, 0.04, 0.045, 0.05] as const
/** Cadenza's "all allies' DMG dealt" by superimposition. */
export const CADENZA_DMG_BY_SUPERIMPOSITION = [0.24, 0.28, 0.32, 0.36, 0.4] as const
const MAX_STACKS = 5
const CADENZA_TURNS = 1

export const cadenzaId = (wearer: string) => `lightcone.23026.cadenza:${wearer}`

export const FlowingNightglow: LightConeModule = {
  kind: 'lightCone',
  id: '23026',
  name: 'Flowing Nightglow',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    const errPerStack = ERR_BY_SUPERIMPOSITION[level - 1]
    const cadenzaDmg = CADENZA_DMG_BY_SUPERIMPOSITION[level - 1]
    if (errPerStack === undefined || cadenzaDmg === undefined) throw new Error(`Flowing Nightglow: superimposition must be 1 to 5, got ${level}`)
    const cadenza = cadenzaId(me)

    let stacks = 0
    /** The ERR the module has added to the party's, so it can be taken off again. */
    let applied = 0
    const setStacks = (n: number) => {
      stacks = n
      const target = stacks * errPerStack
      if (party.has(me) && target !== applied) {
        party.setStats(me, { energyRegen: party.get(me).energyRegen - applied + target })
        applied = target
      }
    }

    const attacked = new Set<number>()
    timeline.bus.on('attackResolved', (attack) => {
      const serial = battle.actionSerialInProgress
      if (serial === undefined || attack.parts.every((p) => p.additional === true)) return
      attacked.add(serial)
    })
    timeline.bus.on('actionUsed', (action) => {
      const wasAttack = attacked.delete(action.serial)
      if (party.get(me).downed) return
      if (action.actor === me && action.kind === 'ultimate') {
        setStacks(0)
        timeline.modifiers.apply({ id: cadenza, target: me, source: me, duration: { turns: CADENZA_TURNS, tick: 'turnEnd' } })
        return
      }
      if (wasAttack && battle.ownerOf(action.actor) !== undefined && stacks < MAX_STACKS) setStacks(stacks + 1)
    })

    const holds = () => timeline.modifiers.has(me, cadenza) && !party.get(me).downed

    return {
      attackerState: () => ({
        lightConeConditionals: { cantillationStacks: stacks, cadenzaActive: holds() },
        ...(holds() && {
          injectedBuffs: [{ stat: 'DMG_PERCENT' as const, value: cadenzaDmg, target: 'self' as const, label: 'Flowing Nightglow Cadenza (wearer)' }],
        }),
      }),
      teammateState: () => ({ lightConeConditionals: { cadenzaActive: holds() } }),
    }
  },
}
