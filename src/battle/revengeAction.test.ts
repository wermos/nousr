import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { Element } from '../scenario/types'
import { parseInteractions } from '../stage/interactions'
import type { RevengeAction } from '../stage/interactions'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import type { EnemySpec } from './enemies'

// Revenge actions (local fork 2026-12-13, framework job pf-dmg; Black Tide's Corroded Axe's "Bitter Fracture", decoded by
// tools/gamedata/stages/revenge-action.mjs, run by src/battle/revengeAction.ts): another enemy's defeat sets off one free holder,
// which acts at once with its revenge skill; the others are blocked until that skill is used.

const STRIKE: EnemyAttack = { id: 'skill01', target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0 }
const REVENGE: EnemyAttack = { id: 'skill02', target: 'aoe', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0 }
const OTHER: EnemyAttack = { ...STRIKE, id: 'skill03' }
const DEF: RevengeAction = { kind: 'revenge-action', attack: 'skill02', modifier: 'MMonster_W2_Valkyrie01_02_SkillP01' }

function profile(id: string, hp: number, attacks: EnemyAttack[]): EnemyProfile {
  return { id, level: 95, atk: 100, spd: 50, hp, toughness: 30, res: 0, controlRes: 0, attacks, pattern: [STRIKE] }
}
/** An Axe (a holder) with `hp`. */
const axe = (hp = 1e9, toughness = 600): EnemySpec => ({
  profile: { ...profile('A', hp, [STRIKE, REVENGE, OTHER]), toughness, pattern: [STRIKE, OTHER] }, name: 'Axe', weaknesses: ['Fire'], rank: 'minion', interactions: [DEF],
})
/** A minion that one 1,000 hit defeats; with the highest HP it is the striker's single target. */
const minion = (hp = 1000): EnemySpec => ({ profile: profile('M', hp, [STRIKE]), name: 'M', weaknesses: ['Fire'], rank: 'minion' })

/** A Fire character, SPD 100: its Basic is one 1,000 hit (single on the highest-HP enemy, or `aoe`) with `toughness`. */
const striker = (o: { aoe?: boolean, toughness?: number } = {}): Kit => ({
  characterId: 'striker',
  path: 'Hunt',
  element: 'Fire' as Element,
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: o.aoe === true ? 'aoe' : 'single', scaling: 1, hit: 0, toughness: o.toughness ?? 0 }] })
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})
const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 0, scaling: 1 }] }) }
const member = (kit: Kit): MemberSetup => ({
  key: 'a', kit, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 1e9, def: 0, baseSpd: 100 },
  kernel: { unit: { characterId: 'striker', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
})

function battle(wave: EnemySpec[], kit: Kit, over: Partial<BattleSetup> = {}): Battle {
  return new Battle({
    members: [member(kit)],
    policy: [{ unit: 'a', use: 'basic', when: [] }],
    profile: wave[0]!.profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles: 2,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'axe', waves: [wave], targeting: 'highest-hp' },
    ...over,
  })
}

interface Log { enemy: string, at: number, event: string }
const revenge = (b: Battle) => (b as unknown as { enemyMechanics: { revenge: { log: Log[], pending: string | undefined } } }).enemyMechanics.revenge

/** Runs the battle: every enemy action [enemy, attack, AV rounded to 0.1]. */
function play(b: Battle): [string, string, number][] {
  const out: [string, string, number][] = []
  b.timeline.bus.on('enemyAction', ({ enemy, attack }) => { out.push([enemy, attack, Math.round(b.timeline.now * 10) / 10]) })
  b.run()
  return out
}

describe('revenge action (Bitter Fracture)', () => {
  it("another enemy's defeat: the first free holder acts at once with its revenge skill, then on its own order again", () => {
    // The AoE Basic defeats the minion at 100; enemy1 acts at once with skill02. Natural turns (SPD 50) at 200; enemy1's next comes
    // 200 AV after 100, at 300, with the first step of its own order (skill01, not skill03: the revenge skill took no step).
    const b = battle([axe(), axe(), minion()], striker({ aoe: true }), { cycles: 3 })
    const acts = play(b)
    expect(acts.filter(([, a]) => a === 'skill02')).toEqual([['enemy1', 'skill02', 100]])
    expect(acts).toContainEqual(['enemy2', 'skill01', 200])
    expect(acts.filter(([e]) => e === 'enemy1')).toEqual([['enemy1', 'skill02', 100], ['enemy1', 'skill01', 300]])
    expect(revenge(b).log.map((x) => x.event)).toEqual(['set-off', 'acted'])
    expect(revenge(b).pending).toBeUndefined()
  })

  it('one at a time: two defeats in one action set off one holder; a defeat after its skill sets off the next', () => {
    // AoE kills both minions at 100 (one revenge); the Axes (1e9) stand.
    const two = battle([axe(), axe(), minion(1000), minion(1000)], striker({ aoe: true }))
    expect(play(two).filter(([, a]) => a === 'skill02')).toEqual([['enemy1', 'skill02', 100]])
    expect(revenge(two).log.map((x) => x.event)).toEqual(['set-off', 'acted'])
    // A third minion (2,000 HP) falls at 200, after enemy1's skill: enemy1 is free again and the first in field order.
    const three = battle([axe(), axe(), minion(1000), minion(1000), minion(2000)], striker({ aoe: true }))
    expect(play(three).filter(([, a]) => a === 'skill02')).toEqual([['enemy1', 'skill02', 100], ['enemy1', 'skill02', 200]])
  })

  it('called off when the one set off cannot act at its turn (control): no revenge skill', () => {
    const b = battle([axe(), axe(), minion()], striker({ aoe: true }))
    let held: string | undefined
    b.enemies.addActionBlock((e) => e === held && b.timeline.now < 150)
    b.timeline.bus.on('enemyDefeated', () => { held ??= revenge(b).pending })
    expect(play(b).filter(([, a]) => a === 'skill02')).toEqual([])
    expect(revenge(b).log.map((x) => x.event)).toEqual(['set-off', 'called-off'])
  })

  it('not a broken holder: an AoE that breaks the first Axe and defeats the minion sets off the second', () => {
    const b = battle([axe(1e9, 10), axe(1e9, 600), minion(1000)], striker({ aoe: true, toughness: 10 }))
    expect(play(b).filter(([, a]) => a === 'skill02')).toEqual([['enemy2', 'skill02', 100]])
  })

  it('called off by a Weakness Break of the one set off: its next action is its own again', () => {
    const b = battle([axe(), axe(), minion()], striker({ aoe: true }))
    // An ally's break between the defeat and its turn (an Ultimate or follow-up there): what Battle.attack does at a Weakness Break.
    b.timeline.bus.on('enemyDefeated', () => {
      const p = revenge(b).pending
      if (p !== undefined && b.enemies.breakNow(p)) b.timeline.bus.emit('weaknessBroken', { enemy: p, attacker: 'a', element: 'Fire', at: b.timeline.now, cycle: 1 })
    })
    const acts = play(b)
    expect(acts.filter(([, a]) => a === 'skill02')).toEqual([])
    expect(revenge(b).log.map((x) => x.event)).toEqual(['set-off', 'called-off'])
  })

  it('the one set off removed (a forced defeat): the others are free again, but a forced defeat sets nothing off', () => {
    const b = battle([axe(), axe(), minion(), minion(2000)], striker({ aoe: true }), { cycles: 3 })
    let removed = false
    b.timeline.bus.on('enemyDefeated', () => {
      const p = revenge(b).pending
      if (p !== undefined && !removed) { removed = true; b.enemies.forceDefeat(p) }
    })
    const acts = play(b)
    // At 100 the minion falls: enemy1 set off and removed (forced: no new pick); at 200 the second minion falls: enemy2 acts at once.
    expect(acts.filter(([, a]) => a === 'skill02')).toEqual([['enemy2', 'skill02', 200]])
  })

  it('the Monte Carlo option draws the holder evenly', () => {
    const picks = new Set<string>()
    for (let seed = 1; seed <= 12; seed++) {
      const b = battle([axe(), axe(), minion()], striker({ aoe: true }), { random: { seed } })
      for (const [e, a] of play(b)) if (a === 'skill02') picks.add(e)
    }
    expect([...picks].sort()).toEqual(['enemy1', 'enemy2'])
  })

  it('the stage reader: attack and modifier; an unknown attack is a problem', () => {
    const problems: string[] = []
    expect(parseInteractions('A', 'e', [{ kind: 'revenge-action', attack: 'skill02', modifier: DEF.modifier }], problems, [], [])).toEqual([DEF])
    expect(problems).toEqual([])
    const bad: string[] = []
    parseInteractions('A', 'e', [{ kind: 'revenge-action', modifier: 'm' }], bad, [], [])
    expect(bad.join()).toMatch(/revenge-action/)
  })
})
