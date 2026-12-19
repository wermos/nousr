import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Element } from '../scenario/types'
import { parseInteractions } from '../stage/interactions'
import type { DmgTakenReduction } from '../stage/interactions'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// Dispellable DMG-taken reductions (local fork 2026-12-13; the Aggressive Reading Material's "Book-Smart", decoded by
// tools/gamedata/stages/dispel-reduce.mjs, run by src/battle/reductionDispel.ts). The Reading Material's values (Monster_W5_JK_00,
// SkillP01 [0.5, 0.5, 20]): its DMG dealt +50%, DMG taken -50% (StackProperty AllDamageReduce: every hit), dispelled by the insert
// after an Elation DMG hit on it or after a Punchline gain that leaves the team at 20 or more.

const STRIKE: EnemyAttack = { id: 'strike', target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0 }
const BOOK: DmgTakenReduction = {
  kind: 'dmg-taken-reduction', reduction: 0.5, attackTypes: ['all'], dmgDealt: 0.5,
  dispel: { elationDmg: true, punchline: 20, modifier: 'MMonster_W5_JK_00_Power' },
}

function profile(id: string, hp: number): EnemyProfile {
  return { id, level: 95, atk: 100, spd: 50, hp, toughness: 600, res: 0, controlRes: 0, attacks: [STRIKE], pattern: [STRIKE] }
}
/** A Reading Material (enemy1, the highest HP: every single-target hit goes to it). */
const book = (def: Partial<DmgTakenReduction> = {}, hp = 2e9): EnemySpec => ({
  profile: profile('R', hp), name: 'R', weaknesses: ['Fire'], rank: 'minion', interactions: [{ ...BOOK, ...def }],
})

/**
 * A Fire character, SPD 100: its Basic is one hit of kernel kind `kind` (1,000) on the highest-HP enemy, `aoe` on every enemy; with
 * `punchline` it first gives the team that much Punchline (at `chance`), with `lose` then takes that much away.
 */
const striker = (o: { kind?: string, aoe?: boolean, punchline?: number, chance?: number, lose?: number } = {}): Kit => ({
  characterId: 'striker',
  path: 'Hunt',
  element: 'Fire' as Element,
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {
          if (o.punchline !== undefined) battle.elation.gainPunchline(o.punchline, self.key, o.chance)
          if (o.lose !== undefined) battle.elation.losePunchline(o.lose, self.key)
          battle.attack({ attacker: self.key, ability: o.kind ?? 'BASIC', parts: [{ shape: o.aoe === true ? 'aoe' : 'single', scaling: 1, hit: 0, toughness: 0 }] })
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})
const kernelOf = (elation: boolean): DamageKernel => ({
  actionDamage: () => fakeResult(Object.fromEntries(['BASIC', 'DOT', 'BREAK'].map((k) => [k, [{ damage: 1000, scaling: 1, ...(elation && k !== 'BREAK' && { elation: true as const }) }]]))),
})
const member = (kit: Kit): MemberSetup => ({
  key: 'a', kit, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 100_000, def: 0, baseSpd: 100 },
  kernel: { unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
})

function battle(wave: EnemySpec[], kit: Kit, elation = false, over: Partial<BattleSetup> = {}): Battle {
  return new Battle({
    members: [member(kit)],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: wave[0]!.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles: 2,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: kernelOf(elation),
    stage: { id: 'book', waves: [wave], targeting: 'highest-hp' },
    ...over,
  })
}

interface Mechanics {
  outgoingOf(e: string): number
  dispels: { dispelled: { enemy: string, at: number }[] }
}
const mechanics = (b: Battle) => (b as unknown as { enemyMechanics: Mechanics }).enemyMechanics

/** Runs the battle: the DMG each enemy took per ally action (AV rounded to 0.1). */
function play(b: Battle): Record<string, [number, number][]> {
  const out: Record<string, [number, number][]> = {}
  b.timeline.bus.on('damageDealt', (d) => { (out[d.enemy] ??= []).push([Math.round(b.timeline.now * 10) / 10, Math.round(d.damage)]) })
  b.run()
  return out
}

describe('dispellable DMG-taken reduction (Book-Smart)', () => {
  it('every hit x0.5 while held (Basic, DoT), and its own DMG dealt x1.5; with no Elation DMG and no Punchline it stays', () => {
    // Striker at 100, 200, 300 (2 cycles: 150 + 100 AV, then the run stops at 250; the third action is out): 1,000 x 0.5 = 500 each.
    const b = battle([book()], striker())
    expect(play(b).enemy1).toEqual([[100, 500], [200, 500]])
    expect(mechanics(b).outgoingOf('enemy1')).toBeCloseTo(1.5, 12)
    expect(mechanics(b).dispels.dispelled).toEqual([])
    const dot = battle([book()], striker({ kind: 'DOT' }))
    expect(play(dot).enemy1).toEqual([[100, 500], [200, 500]])
  })

  it('an Elation DMG hit: that hit and the rest of its action are still reduced; after the action (the insert) it is gone', () => {
    const b = battle([book()], striker(), true)
    expect(play(b).enemy1).toEqual([[100, 500], [200, 1000]])
    expect(mechanics(b).dispels.dispelled).toEqual([{ enemy: 'enemy1', at: 100 }])
    // Its DMG dealt boost goes with it.
    expect(mechanics(b).outgoingOf('enemy1')).toBe(1)
  })

  it('Punchline: a gain that leaves the team at 20 or more dispels every holder on the field; 19 does not', () => {
    // Two holders; the AoE Basic hits both. 20 Punchline at the first action: both unreduced from the second action on.
    const two = battle([book(), book({}, 1e9)], striker({ aoe: true, punchline: 20 }))
    const dealt = play(two)
    expect(dealt.enemy1).toEqual([[100, 500], [200, 1000]])
    expect(dealt.enemy2).toEqual([[100, 500], [200, 1000]])
    expect(mechanics(two).dispels.dispelled.map((d) => d.enemy).sort()).toEqual(['enemy1', 'enemy2'])
    // 10 per action: 10 after the first (stays), 20 after the second (gone from the third on; the battle has 3 actions in 3 cycles).
    const step = battle([book()], striker({ punchline: 10 }), false, { cycles: 3 })
    expect(play(step).enemy1).toEqual([[100, 500], [200, 500], [300, 1000]])
    const short = battle([book()], striker({ punchline: 9.5 }))
    expect(play(short).enemy1).toEqual([[100, 500], [200, 500]])
    // A gain at chance 0.3 is not one in expected value; nor is a loss while the team holds 20 or more.
    const unlikely = battle([book()], striker({ punchline: 25, chance: 0.3 }))
    expect(play(unlikely).enemy1).toEqual([[100, 500], [200, 500]])
    const lose = battle([book()], striker({ punchline: 25, chance: 0.3, lose: 1 }))
    expect(play(lose).enemy1).toEqual([[100, 500], [200, 500]])
  })

  it('an Elation hit dispels only the enemy it hit; a reduction without the Elation path is not dispelled by Elation DMG', () => {
    const two = battle([book(), book({}, 1e9)], striker(), true)
    const dealt = play(two)
    expect(dealt.enemy1).toEqual([[100, 500], [200, 1000]])
    expect(dealt.enemy2).toBeUndefined()
    expect(mechanics(two).dispels.dispelled).toEqual([{ enemy: 'enemy1', at: 100 }])
    const noElation = battle([book({ dispel: { elationDmg: false, punchline: 20, modifier: 'x' } })], striker(), true)
    expect(play(noElation).enemy1).toEqual([[100, 500], [200, 500]])
  })

  it("a mode's own Elation DMG (stageElationHit, Concordant Truce): dispelled once the action's chances reach one half", () => {
    // Two hits at chance 0.3: 1 - 0.7 x 0.7 = 0.51 >= 0.5 -> dispelled after the action; one at 0.4 alone is not.
    const run = (chances: number[], every = false) => {
      const b = battle([book()], striker(), false, { cycles: 3 })
      b.timeline.bus.on('actionStarted', () => {
        if (every || b.timeline.now < 150) for (const c of chances) b.timeline.bus.emit('stageElationHit', { enemy: 'enemy1', chance: c, at: b.timeline.now })
      })
      return play(b).enemy1
    }
    expect(run([0.3, 0.3])).toEqual([[100, 500], [200, 1000], [300, 1000]])
    expect(run([0.4])).toEqual([[100, 500], [200, 500], [300, 500]])
    // The chances combine within one action only: 0.4 in each of three actions is never one half in one action.
    expect(run([0.4], true)).toEqual([[100, 500], [200, 500], [300, 500]])
  })

  it('Book-Smart halves a mode battle event\'s hits too (stageHitMultiplier 0.5 while held, 1 once dispelled; ledger 221)', () => {
    const b = battle([book()], striker(), false, { cycles: 3 })
    const seen: number[] = []
    b.timeline.bus.on('actionStarted', () => {
      seen.push(b.stageHitMultiplier('enemy1'))
      if (b.timeline.now < 150) b.timeline.bus.emit('stageElationHit', { enemy: 'enemy1', chance: 1, at: b.timeline.now })
    })
    play(b)
    expect(seen.slice(0, 2)).toEqual([0.5, 1])
  })

  it('a hit between actions (at a turn start): the insert comes before the next action', () => {
    const b = battle([book()], striker())
    b.timeline.bus.on('turnStart', () => {
      if (b.timeline.now < 150) b.timeline.bus.emit('stageElationHit', { enemy: 'enemy1', chance: 1, at: b.timeline.now })
    })
    expect(play(b).enemy1).toEqual([[100, 1000], [200, 1000]])
  })

  it('the stage reader: attack_types "all", dmg_dealt and dispel; a bad dispel is a problem', () => {
    const problems: string[] = []
    const parsed = parseInteractions('R', 'e', [{
      kind: 'dmg-taken-reduction', reduction: 0.5, attack_types: 'all', dmg_dealt: 0.5,
      dispel: { modifier: 'MMonster_W5_JK_00_Power', elation_dmg: true, punchline: 20 },
    }], problems, [], [])
    expect(problems).toEqual([])
    expect(parsed).toEqual([BOOK])
    for (const dispel of [{ modifier: 'm' }, { elation_dmg: true }, { modifier: 'm', punchline: 0 }]) {
      const bad: string[] = []
      parseInteractions('R', 'e', [{ kind: 'dmg-taken-reduction', reduction: 0.5, attack_types: 'all', dispel }], bad, [], [])
      expect(bad.join()).toMatch(/dispel must be/)
    }
  })
})
