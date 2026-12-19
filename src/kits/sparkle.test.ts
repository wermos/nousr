import { afterEach, describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { Path } from '../battle/party'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { LevelTable } from '../levels/levels'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import { CIPHER_MODIFIER, E1_SPD_MODIFIER, FIGMENT_MODIFIER, SKILL_MODIFIER, Sparkle, sparkleScalings } from './sparkle'

const profile = loadEnemyProfile('generic-moc')

/**
 * Her level table: the committed one (data/levels/1306_v1.json) if the repository has it, else built from the game data in
 * .gamedata/ by the same generator (tools/gamedata/level-tables.mjs). The level tests are skipped when neither is there.
 */
const ROOT = resolve(import.meta.dirname, '../..')
async function sparkleTable(): Promise<LevelTable | undefined> {
  const committed = loadLevelTable('1306', 1)
  if (committed) return committed
  if (!existsSync(resolve(ROOT, '.gamedata/SOURCE.txt'))) return undefined
  const gen = (await import(pathToFileURL(resolve(ROOT, 'tools/gamedata/level-tables.mjs')).href)) as {
    loadDb: (dir: string) => unknown
    buildTable: (db: unknown, id: number, version: number) => LevelTable
  }
  return gen.buildTable(gen.loadDb(resolve(ROOT, '.gamedata')), 1306, 1)
}
const TABLE = await sparkleTable()
const withTable = it.skipIf(TABLE === undefined)
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** Sparkle's CRIT DMG in the fake kernel's stats. */
const cd = { value: 2.0 }
/** The part of her CRIT DMG the fake kernel reports as unconvertible (the game's CriticalDamageConvert, e.g. Mem's buff). */
const cdConvert = { value: 0 }

/**
 * A teammate with a Basic ATK (100%, +1 SP) and `spend2`, an action that consumes 2 Skill Points (an Archer-like Skill), and
 * `spend1`, one that consumes 1.
 */
const makeAlly = (path: Path = 'Hunt'): Kit => ({
  characterId: 'ally',
  path,
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => {
    const spend = (n: number) => ({
      kind: 'skill' as const,
      canUse: () => battle.skillPoints >= n,
      use: () =>
        battle.performAction(self.key, `spend${n}`, 'skill', () => {
          battle.spendSkillPoints(n)
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
        }),
    })
    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(self.key, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
            }),
        },
        spend1: spend(1),
        spend2: spend(2),
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      // Her own Skill boost (skillBuffs on her) adds 1.0 CRIT DMG here, so a snapshot that wrongly includes it shows.
      const selfBoost = request.attacker.characterId === '1306b1' && request.attacker.characterConditionals?.skillBuffs === true ? 1 : 0
      const stats = { ATK: 0, DEF: 0, HP: 0, SPD: 0, CR: 0, CD: cd.value + selfBoost, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0, unconvertibleCD: cdConvert.value }
      if (request.attacker.characterId !== '1306b1') return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] }, stats)
      const s = sparkleScalings(request.attacker.eidolon)
      return fakeResult({ BASIC: [{ damage: 1000 * s.basic, scaling: s.basic }] }, stats)
    },
  }
}

const sparkle = (eidolon = 0, options: { baseSpd?: number, energyRegen?: number, levels?: LevelView } = {}): MemberSetup => ({
  key: 'sparkle',
  kit: Sparkle,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: options.baseSpd ?? 100, ...(options.energyRegen !== undefined && { energyRegen: options.energyRegen }) },
  kernel: { unit: { characterId: '1306b1', lightConeId: '21018', eidolon, superimposition: 5 }, build: noBuild },
  ...(options.levels && { levels: options.levels }),
})

const ally = (key: string, baseSpd = 100, path: Path = 'Hunt'): MemberSetup => ({
  key,
  kit: makeAlly(path),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

afterEach(() => {
  cd.value = 2.0
  cdConvert.value = 0
})

const basicPolicy: Rule[] = [
  { unit: 'sparkle', use: 'basic', when: [] },
  { unit: 'dps', use: 'basic', when: [] },
  { unit: 'sup', use: 'basic', when: [] },
]

function setup(overrides: Partial<BattleSetup> & { eidolon?: number, energyRegen?: number, sparkleSpd?: number, levels?: LevelView, fill?: number } = {}) {
  const { eidolon, energyRegen, sparkleSpd, levels, fill, ...rest } = overrides
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [sparkle(eidolon ?? 0, { baseSpd: sparkleSpd, energyRegen, levels }), ally('dps', 80), ally('sup', 90, 'Abundance')],
    policy: basicPolicy,
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 4,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests),
    ...rest,
  })
  // The battle caps the starting Skill Points at the base 5; fill up to her raised cap afterwards.
  if (fill !== undefined) battle.gainSkillPoints(fill - battle.skillPoints)
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const act = battle.member('sparkle').instance.actions
  const allyAct = (key: string) => battle.member(key).instance.actions
  /** What the kit tells the kernel about Sparkle when `key` attacks. */
  const told = (key: string) => battle.member('sparkle').instance.teammateState(battle.member(key), battle.primary)
  const own = () => battle.member('sparkle').instance.attackerState(battle.primary)
  const read = (name: string) => battle.member('sparkle').instance.quantities![name]!()
  const energy = () => battle.party.get('sparkle').energy
  return { battle, dealt, requests, act, allyAct, told, own, read, energy }
}

describe('Sparkle: ability numbers from the kit text', () => {
  it('multiples by eidolon', () => {
    expect(sparkleScalings(0)).toEqual({
      basic: 1.0, skillCdShare: 0.24, skillCdFlat: 0.45, cipherPerStack: 0.06, figmentPerStack: 0.04, ultSkillPoints: 6, capRaise: 2,
    })
    // E3: Skill +2 (Lv12), Basic ATK +1 (Lv7).
    const e3 = sparkleScalings(3)
    expect([e3.basic, e3.skillCdShare, e3.skillCdFlat, e3.cipherPerStack, e3.figmentPerStack]).toEqual([1.1, 0.264, 0.486, 0.06, 0.04])
    // E4: Ultimate +1 Skill Point, cap +1 more. E5: Ultimate and Talent Lv12.
    const e5 = sparkleScalings(5)
    expect([e5.ultSkillPoints, e5.capRaise, e5.cipherPerStack, e5.figmentPerStack]).toEqual([7, 3, 0.0648, 0.044])
    expect([sparkleScalings(3).ultSkillPoints, sparkleScalings(3).capRaise]).toEqual([6, 2])
  })

  withTable('the numbers agree with the level table at the maximum level', () => {
    const table = TABLE!
    const row = (key: 'basic' | 'skill' | 'ult' | 'talent', id: string, level: number) => table.abilities[key]!.skills[id]!.levels[level - 1]!
    expect(row('basic', '1130601', 6)[0]).toBeCloseTo(sparkleScalings(0).basic, 9)
    expect(row('basic', '1130601', 7)[0]).toBeCloseTo(sparkleScalings(3).basic, 9)
    expect(row('skill', '1130602', 10).slice(0, 2)).toEqual([0.24, 0.45])
    expect(row('skill', '1130602', 12).slice(0, 2)).toEqual([0.264, 0.486])
    expect(row('ult', '1130603', 10)[2]).toBeCloseTo(0.06, 9)
    expect(row('ult', '1130603', 12)[2]).toBeCloseTo(0.0648, 9)
    expect(row('talent', '1130604', 10)[1]).toBeCloseTo(0.04, 9)
    expect(row('talent', '1130604', 12)[1]).toBeCloseTo(0.044, 9)
  })

  it('Basic ATK: +1 SP, 20 + 10 (Almanac) energy, 30 toughness, BASIC hit 0; E3 makes it 110%', () => {
    const { battle, dealt, act, energy } = setup({ start: { energy: 0, skillPoints: 2, techniques: false } })
    act.basic!.use()
    expect(battle.skillPoints).toBe(3)
    expect(energy()).toBe(30)
    expect(dealt[0]).toMatchObject({ ability: 'BASIC', scaling: 1, damage: 1000, attacker: 'sparkle' })
    expect(battle.enemies.toughness(battle.primary)).toBe(profile.toughness - 30)
    const e3 = setup({ eidolon: 3 })
    e3.act.basic!.use()
    expect(e3.dealt[0]).toMatchObject({ scaling: 1.1 })
  })

  it('has 110 energy and the Ultimate needs all of it', () => {
    const { battle, act } = setup()
    expect(battle.party.get('sparkle').maxEnergy).toBe(110)
    battle.party.setEnergy('sparkle', 109)
    expect(act.ultimate!.canUse()).toBe(false)
    battle.party.setEnergy('sparkle', 110)
    expect(act.ultimate!.canUse()).toBe(true)
  })

  it('E6 is refused with a clear error', () => {
    expect(() => setup({ eidolon: 6 })).toThrow(/NOT MODELLED: Sparkle E6/)
    expect(() => setup({ eidolon: 5 })).not.toThrow()
  })
})

describe('Sparkle: Talent (Red Herring)', () => {
  it('raises the Skill Point cap by 2 (3 from E4)', () => {
    expect(setup().battle.skillPointCap).toBe(7)
    expect(setup({ eidolon: 3 }).battle.skillPointCap).toBe(7)
    expect(setup({ eidolon: 4 }).battle.skillPointCap).toBe(8)
  })

  it('one Figment stack per Skill Point consumed, at most 3, none for a gain', () => {
    const { allyAct, read, battle, told } = setup({ start: { energy: 0, skillPoints: 5, techniques: false } })
    expect(read('figment_stacks')).toBe(0)
    allyAct('dps').basic!.use()
    expect(read('figment_stacks')).toBe(0)
    allyAct('dps').spend1!.use()
    expect(read('figment_stacks')).toBe(1)
    expect(told('dps').characterConditionals).toMatchObject({ talentStacks: 1 })
    allyAct('sup').spend2!.use()
    expect(read('figment_stacks')).toBe(3)
    allyAct('sup').spend2!.use()
    expect(read('figment_stacks')).toBe(3)
    expect(battle.timeline.modifiers.get('sparkle', FIGMENT_MODIFIER)?.stacks).toBe(3)
    // Everyone's price carries the stacks, the attacker's own price too.
    expect(told('sup').characterConditionals).toMatchObject({ talentStacks: 3 })
  })

  it('registers Figment for hits no character makes: 4% DMG taken per stack on every enemy (4.4% at E5), nothing more', () => {
    const { allyAct, battle } = setup({ start: { energy: 0, skillPoints: 5, techniques: false } })
    const enemy = battle.primary
    expect(battle.enemyDebuffs(enemy)).toEqual({ vulnerability: 0, defReduction: 0, resReduction: 0 })
    allyAct('sup').spend2!.use()
    expect(battle.enemyDebuffs(enemy).vulnerability).toBeCloseTo(0.08, 12)
    expect(battle.enemyDebuffSourceNames).toEqual(['sparkle Figment'])
    const e5 = setup({ eidolon: 5, start: { energy: 0, skillPoints: 5, techniques: false } })
    e5.allyAct('sup').spend2!.use()
    e5.allyAct('dps').spend1!.use()
    expect(e5.battle.enemyDebuffs(e5.battle.primary)).toEqual({ vulnerability: 3 * 0.044, defReduction: 0, resReduction: 0 })
  })

  it('Figment lasts 2 of her own turns, renewed by every new stack', () => {
    const { battle, allyAct, read } = setup({ sparkleSpd: 100 })
    allyAct('dps').spend1!.use()
    const seen: Array<[string, number]> = []
    battle.timeline.bus.on('turnStart', (t) => {
      if (t.unit === 'sparkle') seen.push(['start', read('figment_stacks') as number])
    })
    battle.timeline.bus.on('turnEnd', (t) => {
      if (t.unit === 'sparkle') seen.push(['end', read('figment_stacks') as number])
    })
    battle.run()
    // Nobody consumes Skill Points in the basic policy. Read before the turn-end countdown: on through her first and second turns, gone by the third.
    expect(seen.slice(0, 5)).toEqual([['start', 1], ['end', 1], ['start', 1], ['end', 1], ['start', 0]])
  })

  it('a stack gained after her first turn renews the 2 turns from then', () => {
    const { battle, allyAct, read } = setup()
    allyAct('dps').spend1!.use()
    let renewed = false
    const at: number[] = []
    battle.timeline.bus.on('turnEnd', (t) => {
      if (t.unit === 'sparkle') at.push(read('figment_stacks') as number)
      if (t.unit === 'sparkle' && !renewed) {
        renewed = true
        allyAct('sup').spend1!.use()
      }
    })
    battle.run()
    // Renewed during her first turn (its end does not count): 2 stacks through her 2nd and 3rd turns, gone by the 4th.
    expect(at.slice(0, 4)).toEqual([1, 2, 2, 0])
  })

  it('stacks give nothing while she is downed', () => {
    const { battle, allyAct, told } = setup()
    allyAct('dps').spend1!.use()
    battle.party.takeDamage('sparkle', 10_000_000, battle.primary)
    expect(told('dps').characterConditionals).toMatchObject({ talentStacks: 0, teamAtkBuff: false })
    allyAct('dps').spend1!.use()
    expect(told('dps').characterConditionals).toMatchObject({ talentStacks: 0 })
  })
})

describe('Sparkle: Skill (Dreamdiver)', () => {
  it('costs 1 SP, gives 30 energy, needs an ally character', () => {
    const { battle, act, energy } = setup()
    expect(() => act.skill!.use()).toThrow(/needs a target/)
    expect(() => act.skill!.use('nobody')).toThrow(/not an ally character/)
    act.skill!.use('dps')
    expect(battle.skillPoints).toBe(2)
    expect(energy()).toBe(30)
  })

  it('cannot be used without a Skill Point', () => {
    const { act } = setup({ start: { energy: 0, skillPoints: 0, techniques: false } })
    expect(act.skill!.canUse()).toBe(false)
  })

  it('advances another ally 50% (a Harmony or Abundance ally too), herself not at all', () => {
    const { battle, act } = setup()
    const before = battle.timeline.gauge('dps')
    act.skill!.use('dps')
    expect(battle.timeline.gauge('dps')).toBeCloseTo(before - 5000, 9)
    const sup = battle.timeline.gauge('sup')
    act.skill!.use('sup')
    expect(battle.timeline.gauge('sup')).toBeCloseTo(sup - 5000, 9)
    const mine = battle.timeline.gauge('sparkle')
    act.skill!.use('sparkle')
    expect(battle.timeline.gauge('sparkle')).toBe(mine)
  })

  it('the CRIT DMG boost is on the target only, with her CRIT DMG when the Skill was used (a snapshot)', () => {
    const { act, told } = setup()
    expect(told('dps').characterConditionals).toMatchObject({ skillBuffs: false, teammateCDValue: 0 })
    cd.value = 2.5
    act.skill!.use('dps')
    expect(told('dps').characterConditionals).toMatchObject({ skillBuffs: true, teammateCDValue: 2.5 })
    expect(told('sup').characterConditionals).toMatchObject({ skillBuffs: false, teammateCDValue: 0 })
    // Her CRIT DMG changes later: the boost keeps the value it was given with.
    cd.value = 3
    expect(told('dps').characterConditionals).toMatchObject({ teammateCDValue: 2.5 })
  })

  it('the snapshot leaves out a boost she still holds from a Skill on herself (review finding)', () => {
    const { act, told, own } = setup()
    cd.value = 2
    act.skill!.use('sparkle')
    expect(own().characterConditionals).toMatchObject({ skillBuffs: true })
    act.skill!.use('dps')
    // Her CRIT DMG with her own boost would read 3 in the fake kernel; the snapshot must be the unboosted 2.
    expect(told('dps').characterConditionals).toMatchObject({ skillBuffs: true, teammateCDValue: 2 })
  })

  it('the snapshot leaves out CRIT DMG she holds as a Convert buff (Mem\'s Friends! Together!: the game reads CriticalDamageBase)', () => {
    const { act, told } = setup()
    cd.value = 2.5
    cdConvert.value = 0.6
    act.skill!.use('dps')
    expect(told('dps').characterConditionals).toMatchObject({ skillBuffs: true, teammateCDValue: 1.9 })
  })

  it('on herself: her own `skillBuffs` switch', () => {
    const { act, own } = setup()
    expect(own().characterConditionals).toMatchObject({ skillBuffs: false })
    act.skill!.use('sparkle')
    expect(own().characterConditionals).toMatchObject({ skillBuffs: true })
  })

  it('the boost lasts 2 of the target\'s turns', () => {
    const { battle, act, told, read } = setup()
    act.skill!.use('dps')
    expect(read('skill_buff_turns.dps')).toBe(2)
    expect(read('skill_buff_turns.sup')).toBe(0)
    const seen: boolean[] = []
    battle.timeline.bus.on('turnStart', (t) => {
      if (t.unit === 'dps') seen.push(told('dps').characterConditionals!.skillBuffs as boolean)
    })
    battle.run()
    expect(seen.slice(0, 3)).toEqual([true, true, false])
  })

  it('E1: SPD +15% for 2 of her turns at the start of the battle and on each Skill; E0 none', () => {
    const e1 = setup({ eidolon: 1 })
    e1.battle.member('sparkle').instance.onBattleStart!({ techniques: false })
    expect(e1.battle.timeline.modifiers.get('sparkle', E1_SPD_MODIFIER)).toMatchObject({ spdPct: 0.15, turnsLeft: 2 })
    expect(e1.own().characterConditionals).toMatchObject({ e1SpdBuff: true })
    e1.battle.timeline.modifiers.remove('sparkle', E1_SPD_MODIFIER)
    expect(e1.own().characterConditionals).toMatchObject({ e1SpdBuff: false })
    e1.act.skill!.use('dps')
    expect(e1.battle.timeline.modifiers.has('sparkle', E1_SPD_MODIFIER)).toBe(true)
    const e0 = setup()
    e0.battle.member('sparkle').instance.onBattleStart!({ techniques: false })
    e0.act.skill!.use('dps')
    expect(e0.battle.timeline.modifiers.has('sparkle', E1_SPD_MODIFIER)).toBe(false)
    expect(e0.own().characterConditionals).toMatchObject({ e1SpdBuff: false })
  })

  it('her own Skill Point gives a Figment stack', () => {
    const { act, read } = setup()
    act.skill!.use('dps')
    expect(read('figment_stacks')).toBe(1)
  })
})

describe('Sparkle: Almanac (energy when a boost holder consumes Skill Points)', () => {
  it('+1 energy per consumption by a holder, none by others; scaled by Energy Regeneration Rate', () => {
    const { act, allyAct, energy } = setup({ start: { energy: 0, skillPoints: 5, techniques: false }, fill: 7, energyRegen: 0.2 })
    act.skill!.use('dps')
    expect(energy()).toBeCloseTo(36, 9) // 30 x 1.2; she was not a holder when she spent it
    allyAct('sup').spend1!.use()
    expect(energy()).toBeCloseTo(36, 9)
    allyAct('dps').spend2!.use()
    expect(energy()).toBeCloseTo(37.2, 9) // once per consumption, not per point
    allyAct('dps').spend1!.use()
    expect(energy()).toBeCloseTo(38.4, 9)
  })

  withTable('a locked Almanac (B1) gives neither this nor the Basic ATK 10', () => {
    const table = TABLE!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [false, true, true]
    const { act, allyAct, energy } = setup({ levels: new LevelView(table, levels, 0), start: { energy: 0, skillPoints: 5, techniques: false } })
    act.skill!.use('dps')
    allyAct('dps').spend1!.use()
    expect(energy()).toBe(30)
    act.basic!.use()
    expect(energy()).toBe(50)
  })
})

describe('Sparkle: Artificial Flower (a free Skill)', () => {
  it('an ally consuming 3 or more in one turn makes her next Skill free (one banked, not stacking)', () => {
    const { battle, act, allyAct, read } = setup({ start: { energy: 0, skillPoints: 5, techniques: false }, fill: 7 })
    allyAct('dps').spend2!.use()
    expect(read('free_skill')).toBe(false)
    allyAct('dps').spend1!.use()
    expect(read('free_skill')).toBe(true)
    allyAct('dps').spend2!.use()
    expect(battle.skillPoints).toBe(2)
    act.skill!.use('dps')
    expect(battle.skillPoints).toBe(2) // free
    expect(read('free_skill')).toBe(false)
    act.skill!.use('dps')
    expect(battle.skillPoints).toBe(1)
  })

  it('the free Skill can be used at 0 Skill Points and gives no Figment stack', () => {
    const { battle, act, allyAct, read } = setup({ start: { energy: 0, skillPoints: 3, techniques: false } })
    allyAct('dps').spend2!.use()
    allyAct('dps').spend1!.use()
    expect(battle.skillPoints).toBe(0)
    expect(act.skill!.canUse()).toBe(true)
    const stacks = read('figment_stacks')
    battle.timeline.modifiers.remove('sparkle', FIGMENT_MODIFIER)
    act.skill!.use('dps')
    expect(stacks).toBe(3)
    expect(read('figment_stacks')).toBe(0)
  })

  it('counts per character, and the count starts again at every turn start', () => {
    const { battle, allyAct, read } = setup({ start: { energy: 0, skillPoints: 5, techniques: false }, fill: 7 })
    allyAct('dps').spend2!.use()
    allyAct('sup').spend1!.use()
    expect(read('free_skill')).toBe(false)
    allyAct('sup').spend1!.use()
    expect(read('free_skill')).toBe(false)
    battle.timeline.bus.emit('turnStart', { unit: 'dps', serial: 1, index: 1, at: 0, cycle: 1 })
    allyAct('dps').spend1!.use()
    expect(read('free_skill')).toBe(false)
  })

  withTable('a locked Artificial Flower (B2) gives no free Skill', () => {
    const table = TABLE!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, false, true]
    const { allyAct, read } = setup({ levels: new LevelView(table, levels, 0), start: { energy: 0, skillPoints: 5, techniques: false }, fill: 7 })
    allyAct('dps').spend2!.use()
    allyAct('dps').spend2!.use()
    expect(read('free_skill')).toBe(false)
  })
})

describe('Sparkle: Ultimate', () => {
  it('costs 110, gives back 5, recovers 6 Skill Points (7 at E4)', () => {
    const { battle, act, energy } = setup({ start: { energy: 0, skillPoints: 0, techniques: false } })
    battle.party.setEnergy('sparkle', 110)
    act.ultimate!.use()
    expect(energy()).toBe(5)
    expect(battle.skillPoints).toBe(6)
    const e4 = setup({ eidolon: 4, start: { energy: 0, skillPoints: 0, techniques: false } })
    e4.battle.party.setEnergy('sparkle', 110)
    e4.act.ultimate!.use()
    expect(e4.battle.skillPoints).toBe(7)
  })

  it('records the overflow (at most 10) and pays it out at the end of an ally character\'s turn, up to the cap', () => {
    const { battle, act, read } = setup({ start: { energy: 0, skillPoints: 5, techniques: false } })
    battle.party.setEnergy('sparkle', 110)
    act.ultimate!.use()
    expect(battle.skillPoints).toBe(7)
    expect(read('stored_skill_points')).toBe(4) // 5 + 6 = 11, cap 7
    battle.party.setEnergy('sparkle', 110)
    act.ultimate!.use()
    expect(read('stored_skill_points')).toBe(10) // 4 + 6, at most 10
    battle.party.setEnergy('sparkle', 110)
    act.ultimate!.use()
    expect(read('stored_skill_points')).toBe(10)
    battle.member('dps').instance.actions.spend2!.use()
    battle.member('dps').instance.actions.spend1!.use()
    expect(battle.skillPoints).toBe(4)
    // Not on an enemy's turn end, nor before the turn ends.
    battle.timeline.bus.emit('turnEnd', { unit: battle.primary, serial: 1, index: 1, at: 0, cycle: 1 })
    expect(battle.skillPoints).toBe(4)
    battle.timeline.bus.emit('turnEnd', { unit: 'dps', serial: 2, index: 1, at: 0, cycle: 1 })
    expect(battle.skillPoints).toBe(7)
    expect(read('stored_skill_points')).toBe(7)
  })

  it('the payout through a battle: after an ally spends, its turn end refills', () => {
    const policy: Rule[] = [
      { unit: 'sparkle', use: 'basic', when: [] },
      { unit: 'dps', use: 'spend2', when: [] },
      { unit: 'sup', use: 'basic', when: [] },
    ]
    const { battle, act, read } = setup({ policy, start: { energy: 0, skillPoints: 5, techniques: false }, fill: 7 })
    battle.party.setEnergy('sparkle', 110)
    act.ultimate!.use()
    expect(read('stored_skill_points')).toBe(6)
    const after: number[] = []
    battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'dps') after.push(battle.skillPoints)
    })
    const ends: number[] = []
    battle.timeline.bus.on('turnEnd', (t) => {
      if (t.unit === 'dps') ends.push(battle.skillPoints)
    })
    battle.run()
    expect(after[0]).toBe(5)
    expect(ends[0]).toBe(7)
    expect(read('stored_skill_points')).toBeLessThan(6)
  })

  it('gives every ally character Cipher for 3 of its own turns; Cipher holders get `cipherBuff`', () => {
    const { battle, act, told, own, read } = setup()
    expect(read('cipher_on')).toBe(false)
    battle.party.setEnergy('sparkle', 110)
    act.ultimate!.use()
    expect(read('cipher_on')).toBe(true)
    for (const key of ['sparkle', 'dps', 'sup']) expect(battle.timeline.modifiers.get(key, CIPHER_MODIFIER)?.turnsLeft).toBe(3)
    expect(told('dps').characterConditionals).toMatchObject({ cipherBuff: true })
    expect(own().characterConditionals).toMatchObject({ cipherBuff: true })
    const seen: boolean[] = []
    battle.timeline.bus.on('turnStart', (t) => {
      if (t.unit === 'sup') seen.push(told('sup').characterConditionals!.cipherBuff as boolean)
    })
    battle.run()
    expect(seen.slice(0, 4)).toEqual([true, true, true, false])
  })

  it('a downed ally gets no Cipher', () => {
    const { battle, act } = setup()
    battle.party.takeDamage('sup', 10_000_000, battle.primary)
    battle.party.setEnergy('sparkle', 110)
    act.ultimate!.use()
    expect(battle.timeline.modifiers.has('sup', CIPHER_MODIFIER)).toBe(false)
  })
})

describe('Sparkle: Technique and the kernel state', () => {
  it('Technique: +3 Skill Points and 20 energy, only with techniques on', () => {
    const on = setup()
    on.battle.member('sparkle').instance.onBattleStart!({ techniques: true })
    expect(on.battle.skillPoints).toBe(6)
    expect(on.energy()).toBe(20)
    const off = setup()
    off.battle.member('sparkle').instance.onBattleStart!({ techniques: false })
    expect(off.battle.skillPoints).toBe(3)
    expect(off.energy()).toBe(0)
  })

  it('switches: Nocturne on, E2 from E2, nothing else at the start', () => {
    const { told, own } = setup()
    expect(told('dps').characterConditionals).toEqual({
      skillBuffs: false, teammateCDValue: 0, cipherBuff: false, talentStacks: 0, teamAtkBuff: true, e2DefPen: false,
    })
    expect(own().characterConditionals).toEqual({
      skillBuffs: false, cipherBuff: false, talentStacks: 0, teamAtkBuff: true, e1SpdBuff: false, e2DefPen: false,
    })
    expect(own().injectedBuffs).toBeUndefined()
    expect(setup({ eidolon: 2 }).told('dps').characterConditionals).toMatchObject({ e2DefPen: true })
    expect(setup({ eidolon: 1 }).told('dps').characterConditionals).toMatchObject({ e2DefPen: false })
    expect(setup({ eidolon: 1 }).own().characterConditionals).toMatchObject({ e2DefPen: false })
  })

  withTable('a locked Nocturne (B3): no team ATK, and -10% RES PEN injected for the boost holder', () => {
    const table = TABLE!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, true, false]
    const { act, told } = setup({ levels: new LevelView(table, levels, 0) })
    expect(told('dps').characterConditionals).toMatchObject({ teamAtkBuff: false })
    expect(told('dps').injectedBuffs).toBeUndefined()
    act.skill!.use('dps')
    expect(told('dps').injectedBuffs).toEqual([expect.objectContaining({ stat: 'RES_PEN', value: -0.1, target: 'team' })])
    expect(told('sup').injectedBuffs).toBeUndefined()
  })

  withTable('below the maximum level the differences are injected (K15a)', () => {
    const table = TABLE!
    const levels = maxLevels(table, 0)
    levels.abilities = { basic: 3, skill: 6, ult: 6, talent: 6 }
    const view = new LevelView(table, levels, 0)
    const { battle, act, told, dealt } = setup({ levels: view, start: { energy: 0, skillPoints: 5, techniques: false } })
    act.basic!.use()
    // Basic Lv3: 70% over 100%.
    expect(dealt[0]!.scaling).toBeCloseTo(0.7, 9)
    cd.value = 2
    act.skill!.use('dps')
    // Before the Ultimate, no Cipher: the Talent's difference alone, 3% against 4% for 1 stack.
    expect(told('dps').injectedBuffs!.find((b) => b.stat === 'VULNERABILITY')!.value).toBeCloseTo(-0.01, 9)
    battle.party.setEnergy('sparkle', 110)
    act.ultimate!.use()
    const buffs = told('dps').injectedBuffs!
    // Skill Lv6: 18% + 36% against 24% + 45%: (0.18 - 0.24) x 2 + (0.36 - 0.45).
    expect(buffs.find((b) => b.stat === 'CRIT_DMG')!.value).toBeCloseTo(-0.06 * 2 - 0.09, 9)
    // 1 stack (her Skill), with Cipher: Talent Lv6 3% against 4%, Ultimate Lv6 4.8% against 6%.
    expect(buffs.find((b) => b.stat === 'VULNERABILITY')!.value).toBeCloseTo(1 * (-0.01 - 0.012), 9)
    expect(told('sup').injectedBuffs!.map((b) => b.stat)).toEqual(['VULNERABILITY'])
  })
})
