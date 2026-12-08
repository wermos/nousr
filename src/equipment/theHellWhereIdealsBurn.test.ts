import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { lightConeWithoutBehaviour } from './equipment'
import { TheHellWhereIdealsBurn } from './theHellWhereIdealsBurn'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit })
    },
  }
}

/**
 * A kit whose member raises the Skill Point cap by `capRaise` at creation (as Archer's Projection Magecraft does). Actions: basic,
 * skill (kind 'skill'), ult, fua (kind 'followUp'). The member keyed 'm' answers every Skill of 'w' with a follow-up of its own in which
 * 'w' also attacks (as Rin Tohsaka's Joint ATK answers Archer's Skill). With `entryInsert`, 'm' also queues a battle-entry action in
 * which 'w' attacks (as Archer's follow-up to the Trailblazer (Remembrance)'s Technique hit, before `battleStart`).
 */
const kitWith = (capRaise: number, entryInsert = false): Kit => ({
  characterId: 'k',
  path: 'Hunt',
  element: 'Quantum',
  maxEnergy: 0,
  create: (battle, self) => {
    battle.raiseSkillPointCap(capRaise)
    const hit = (who: string, ability: string) => battle.attack({ attacker: who, ability, parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    const act = (name: string, kind: 'basic' | 'skill' | 'ultimate' | 'followUp', ability: string) => ({
      kind: kind === 'followUp' ? 'skill' as const : kind,
      canUse: () => true,
      use: () => battle.performAction(self.key, name, kind, () => hit(self.key, ability)),
    })
    if (self.key === 'm') {
      battle.timeline.bus.on('actionUsed', (a) => {
        if (a.actor !== 'w' || a.kind !== 'skill') return
        battle.performAction('m', 'joint', 'followUp', () => {
          hit('m', 'FUA')
          hit('w', 'FUA')
        })
      })
    }
    return {
      ...(self.key === 'm' && entryInsert && {
        onBattleStart: () => battle.insertAtBattleStart(() => battle.performAction('m', 'entry', 'followUp', () => hit('w', 'FUA'))),
      }),
      actions: { basic: act('basic', 'basic', 'BASIC'), skill: act('skill', 'skill', 'SKILL'), ult: act('ult', 'ultimate', 'ULT'), fua: act('fua', 'followUp', 'FUA') },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

const member = (key: string, hell: boolean, capRaise: number, superimposition = 1, entryInsert = false): MemberSetup => ({
  key,
  kit: kitWith(capRaise, entryInsert),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: key === 'w' ? 100 : 50 },
  kernel: { unit: { characterId: 'k', lightConeId: hell ? '23046' : 'x', eidolon: 0, superimposition }, build: noBuild },
  equipment: { lightCone: hell ? TheHellWhereIdealsBurn : lightConeWithoutBehaviour({ id: 'x', name: 'x', reason: 'test' }), sets: [] },
})

/** `wCap` / `mCap`: each member's cap raise; the base limit is 5. */
function setup(opts: { wCap?: number, mCap?: number, superimposition?: number, cycles?: number, wUses?: string, entryInsert?: boolean } = {}) {
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [member('w', true, opts.wCap ?? 2, opts.superimposition ?? 1), member('m', false, opts.mCap ?? 0, 1, opts.entryInsert ?? false)],
    policy: [{ unit: 'w', use: opts.wUses ?? 'skill', when: [] }, { unit: 'm', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: opts.cycles ?? 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests),
  })
  const use = (who: string, action: string) => battle.member(who).instance.actions[action]!.use()
  /**
   * The wearer's switches at each of its attacks, in order, as the module gives them to the kernel. Read at `attackResolved` (the
   * battle caches identical requests, so the kernel's request list skips repeats); nothing changes them between the pricing and it.
   */
  const seen: { ability: string, spAtkBuff: unknown, atkBuffStacks: unknown }[] = []
  battle.timeline.bus.on('attackResolved', (a) => {
    if (a.attacker !== 'w') return
    const c = battle.member('w').equipmentInstances[0]!.attackerState!('enemy1').lightConeConditionals!
    seen.push({ ability: a.ability, spAtkBuff: c.spAtkBuff, atkBuffStacks: c.atkBuffStacks })
  })
  const own = () => seen
  return { battle, use, own, requests }
}

describe('The Hell Where Ideals Burn: the Skill Point limit ATK', () => {
  it("a limit of 7 (the wearer's own +2) gives it from battle entry: a battle-entry insert, before battleStart, already has it", () => {
    const t = setup({ wCap: 2, entryInsert: true })
    t.battle.run()
    // The entry insert's hit (before battleStart), then the wearer's first Skill: limit ATK on for both, no stack yet.
    expect(t.own().slice(0, 2)).toEqual([{ ability: 'FUA', spAtkBuff: true, atkBuffStacks: 0 }, { ability: 'SKILL', spAtkBuff: true, atkBuffStacks: 0 }])
    // The kernel got the same switches.
    expect(t.requests.find((r) => r.attacker.lightConeId === '23046')!.attacker.lightConeConditionals).toEqual({ spAtkBuff: true, atkBuffStacks: 0 })
  })

  it('read once: the cap is not re-read after the battle starts (the config reads it at entry)', () => {
    const t = setup({ wCap: 0, mCap: 0 })
    t.battle.run()
    t.battle.raiseSkillPointCap(3)
    t.use('w', 'basic')
    expect(t.own().at(-1)!.spAtkBuff).toBe(false)
  })

  it("the threshold is 6: a teammate's +1 (limit 6) is enough, the base limit 5 is not", () => {
    const six = setup({ wCap: 0, mCap: 1 })
    six.battle.run()
    expect(six.own()[0]!.spAtkBuff).toBe(true)
    const five = setup({ wCap: 0, mCap: 0 })
    five.battle.run()
    expect(five.own()[0]!.spAtkBuff).toBe(false)
  })
})

describe('The Hell Where Ideals Burn: the Skill stacks', () => {
  it("one per Skill of the wearer, after it (Skill k has min(k - 1, 4)); the wearer's other actions and a teammate's Skill add none", () => {
    const t = setup()
    t.use('w', 'basic')
    t.use('w', 'ult')
    t.use('w', 'fua')
    t.use('m', 'skill')
    expect(t.own().at(-1)!.atkBuffStacks).toBe(0)
    for (let i = 0; i < 6; i++) t.use('w', 'skill')
    expect(t.own().filter((s) => s.ability === 'SKILL').map((s) => s.atkBuffStacks)).toEqual([0, 1, 2, 3, 4, 4])
  })

  it("the stack from a Skill already counts for the wearer's half of the follow-up that Skill sets off (HW2)", () => {
    const t = setup()
    t.use('w', 'skill')
    // Requests: w's Skill (0 stacks), m's FUA, w's FUA inside m's follow-up (1 stack).
    expect(t.own().map((c) => `${c.ability}:${c.atkBuffStacks}`)).toEqual(['SKILL:0', 'FUA:1'])
  })

  it('the stacks are kept for the battle (no lifetime): 4 after four Skills, still 4 two cycles later', () => {
    const t = setup({ cycles: 6 })
    t.battle.run()
    // SPD 100 over 650 AV: 6 turns (100 to 600), one Skill each: 0, 1, 2, 3, then 4 for the 5th and the 6th (two cycles later).
    const all = t.own()
    expect(all.filter((s) => s.ability === 'SKILL').map((s) => s.atkBuffStacks)).toEqual([0, 1, 2, 3, 4, 4])
    expect(all.at(-1)).toEqual({ ability: 'FUA', spAtkBuff: true, atkBuffStacks: 4 })
  })

  it('a wave change keeps the stacks and the limit ATK (no lifetime, no wave reset; review-lc-23046 finding 4)', () => {
    const t = setup()
    t.battle.run()
    t.use('w', 'skill')
    t.use('w', 'skill')
    t.battle.timeline.bus.emit('waveStarted', { wave: 2, enemies: [], at: t.battle.timeline.now })
    t.use('w', 'skill')
    // The battle's 1st Skill was in the run; the 4th (after the wave change) has 3 stacks.
    expect(t.own().filter((s) => s.ability === 'SKILL').map((s) => `${s.atkBuffStacks}:${s.spAtkBuff}`)).toEqual(['0:true', '1:true', '2:true', '3:true'])
  })

  it('superimposition outside 1-5 is an error', () => {
    expect(() => setup({ superimposition: 6 })).toThrow(/superimposition must be 1 to 5/)
    expect(() => setup({ superimposition: 0 })).toThrow(/superimposition must be 1 to 5/)
  })
})
