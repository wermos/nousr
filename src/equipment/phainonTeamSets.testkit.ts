import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { fakeResult } from '../kernel/testing'
import type { DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { LightConeModule, SetModule, SetPieces } from './equipment'
import { noBuild, noCone, profile } from './setTestKit'

/**
 * Scaffolding for the Wavestrider Captain, Arcadia of Woven Dreams and A Grounded Ascent tests (not a test itself): a character whose
 * actions are aimed at a named ally (a buff, a Shield, energy), at every ally at once, or at nobody, and an Ultimate (aimed, or one
 * that hits the enemy).
 */
export const Actor: Kit = {
  characterId: 'actor',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: 100,
  create: (battle, self) => {
    const me = self.key
    const aimed = (name: string, kind: 'skill' | 'ultimate', body: (target: string) => void) => ({
      kind,
      canUse: () => true,
      use: (target?: string) => battle.performAction(me, name, kind, () => body(target ?? me)),
    })
    const buff = (t: string) => battle.timeline.modifiers.apply({ id: `${me}.buff`, target: t, source: me, duration: { turns: 2, tick: 'turnEnd' } })
    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => battle.performAction(me, 'basic', 'basic', () => battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
        },
        skill: aimed('skill', 'skill', buff),
        shield: aimed('shield', 'skill', (t) => battle.party.setShield(t, `${me}.shield`, 100, me)),
        energy: aimed('energy', 'skill', (t) => battle.party.gainEnergy(t, 5, { fixed: true })),
        team: aimed('team', 'skill', () => {
          for (const m of battle.members) buff(m.key)
        }),
        ultimate: aimed('ultimate', 'ultimate', buff),
        // An Ultimate that hits, for effects that must be live during the Ultimate's own damage (Wavestrider Captain).
        ultimate_hit: {
          kind: 'ultimate',
          canUse: () => true,
          use: () => battle.performAction(me, 'ultimate_hit', 'ultimate', () => battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

export function member(key: string, options: { set?: { module: SetModule, pieces: SetPieces }, cone?: LightConeModule, superimposition?: number } = {}): MemberSetup {
  return {
    key,
    kit: Actor,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1000, def: 1000, baseSpd: 100, energyRegen: 0 },
    kernel: { unit: { characterId: key, lightConeId: 'x', eidolon: 0, superimposition: options.superimposition ?? 1 }, build: noBuild },
    equipment: { lightCone: options.cone ?? noCone, sets: options.set ? [options.set] : [] },
  }
}

export function battleOf(members: MemberSetup[]) {
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: { actionDamage: (r) => (requests.push(r), fakeResult({ BASIC: [{ damage: 1, scaling: 1 }], ULT: [{ damage: 1, scaling: 1 }] })) },
  })
  const use = (who: string, action: string, target?: string) => battle.member(who).instance.actions[action]!.use(target)
  /** The last request priced with `who` as the attacker. */
  const last = (who: string) => requests.filter((r) => r.attacker.characterId === who).at(-1)!
  return { battle, requests, use, last }
}
