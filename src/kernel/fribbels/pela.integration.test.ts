import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { ResolutionShinesAsPearlsOfSweat } from '../../equipment/resolutionShinesAsPearlsOfSweat'
import type { Kit } from '../../kits/kit'
import { Pela, pelaScalings, TECHNIQUE_DEF_MODIFIER } from '../../kits/pela'
import { LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import type { MemberLevels } from '../../levels/levels'
import { levelsFromScan } from '../../levels/resolve'
import type { DamageRequest, InjectedBuff, KernelBuild, KernelTeammate } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Pela (1106) with Resolution Shines As Pearls of Sweat (21015) S5, through the real kernel (K3, K11): every hit the battle records equals
 * Fribbels' number for a request written here by hand from the in-game text (docs/kit-text/1106.txt), with each debuff's state spelled
 * out, not read back from the kit. Her hits are all on a certain state here (every debuff she puts on lands: decision 4), so no world
 * weighting is needed.
 */

const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MessengerTraversingHackerspace,
  ornamentSet: Sets.BelobogOfTheArchitects,
  body: Stats.EHR,
  feet: Stats.SPD,
  planarSphere: Stats.Ice_DMG,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.SPD]: 10, [Stats.EHR]: 8, [Stats.ATK_P]: 6 },
}
const acheronBuild: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.IzumoGenseiAndTakamaDivineRealm,
  body: Stats.CD,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 10, [Stats.CD]: 10 },
}
const profile = loadEnemyProfile('generic-moc')
const table = loadLevelTable('1106', 0)!
const pelaUnit = (eidolon: number) => ({ characterId: '1106', lightConeId: '21015', eidolon, superimposition: 5 })
const acheronUnit = { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }

/** The state of the enemy Pela or a teammate hits, as the text gives it. */
interface State {
  debuffed: boolean
  exposed?: boolean
  e4Res?: boolean
  ensnared?: boolean
}

const enemyOf = (count: number) => ({ count, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false })

/** Pela attacking an enemy in this state (B2's team EHR on; Wipe Out never; her own light cone always counts the target as Ensnared). */
const pelaRequest = (eidolon: number, s: State, enemies = 1, injectedBuffs?: InjectedBuff[]): DamageRequest => ({
  attacker: {
    ...pelaUnit(eidolon),
    characterConditionals: { teamEhrBuff: true, enemyDebuffed: s.debuffed, skillRemovedBuff: false, ultDefPenDebuff: s.exposed ?? false, e4SkillResShred: s.e4Res ?? false },
    lightConeConditionals: { targetEnsnared: true },
  },
  teammates: [],
  build,
  enemy: enemyOf(enemies),
  ...(injectedBuffs && { injectedBuffs }),
})

/** Acheron's Basic ATK with Pela next to her, on an enemy in this state. */
const allyRequest = (pelaEidolon: number, s: State, injectedBuffs?: InjectedBuff[]): DamageRequest => ({
  attacker: acheronUnit,
  teammates: [{
    ...pelaUnit(pelaEidolon),
    characterConditionals: { teamEhrBuff: true, ultDefPenDebuff: s.exposed ?? false, e4SkillResShred: s.e4Res ?? false },
    lightConeConditionals: { targetEnsnared: s.ensnared ?? false },
  } as KernelTeammate],
  build: acheronBuild,
  enemy: enemyOf(1),
  ...(injectedBuffs && { injectedBuffs }),
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hitsOf = (request: DamageRequest, ability: string) => kernel.actionDamage(request).hits[ability]!

const pelaMember = (eidolon: number, levels?: LevelView): MemberSetup => ({
  key: 'pela',
  kit: Pela,
  eidolon,
  affinitiveEidolon: false,
  ...(levels && { levels }),
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
  kernel: { unit: pelaUnit(eidolon), build },
  equipment: { lightCone: ResolutionShinesAsPearlsOfSweat, sets: [] },
})

/** A plain ally with Acheron's identity: one Basic ATK on a chosen enemy, so the real kernel prices a teammate's hit. */
const Striker: Kit = {
  characterId: 'stub',
  path: 'Nihility',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: (target) => battle.performAction(self.key, 'basic', 'basic', () =>
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, ...(target && { target }) }] })),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}
const strikerMember: MemberSetup = {
  key: 'striker',
  kit: Striker,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
  kernel: { unit: acheronUnit, build: acheronBuild },
}

function battleOf(members: MemberSetup[], enemyCount = 1, techniques = false) {
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const use = (key: string, action: string, target?: string) => battle.member(key).instance.actions[action]!.use(target)
  const ult = () => {
    battle.party.setEnergy('pela', 110)
    use('pela', 'ultimate')
  }
  /** What an enemy took from an ability's attack calls, in order: one entry per call (the E6 Additional DMG is its own call). */
  const calls = (attacker: string, ability: string, enemy = 'enemy1') => dealt.filter((d) => d.attacker === attacker && d.ability === ability && d.enemy === enemy)
  return { battle, dealt, use, ult, calls }
}

const levelsWith = (eidolon: number, change: (l: MemberLevels) => MemberLevels) => new LevelView(table, change(maxLevels(table, eidolon)), eidolon)

describe('Pela through the real kernel: every hit equals Fribbels\' for the same state, at every eidolon', () => {
  for (let eidolon = 0; eidolon <= 6; eidolon++) {
    it(`E${eidolon}: Basic ATK on a clean enemy, then Skill, then Ultimate (and E6's Additional DMG)`, () => {
      const { use, ult, calls } = battleOf([pelaMember(eidolon)])
      const s = pelaScalings(eidolon)
      const e4 = eidolon >= 4
      const e6 = eidolon >= 6

      // Basic ATK: the enemy is clean when the hit is priced (B1 off); the light cone's Ensnare lands on the hit, so E6 then finds a debuff.
      use('pela', 'basic')
      const basic = hitsOf(pelaRequest(eidolon, { debuffed: false }), 'BASIC')
      expect(basic[0]!.scaling).toBeCloseTo(s.basic, 12)
      const b = calls('pela', 'BASIC')
      expect(b[0]!.damage).toBeCloseTo(basic[0]!.damage, 6)
      const debuffedBasic = hitsOf(pelaRequest(eidolon, { debuffed: true }), 'BASIC')
      if (e6) {
        expect(b).toHaveLength(2)
        expect(debuffedBasic[1]!.scaling).toBe(0.4)
        expect(b[1]!.damage).toBeCloseTo(debuffedBasic[1]!.damage, 6)
      } else expect(b).toHaveLength(1)

      // Skill: the Ensnare holds (no enemy turn yet), so B1 is on; E4's Ice RES -12% lands before the damage.
      use('pela', 'skill')
      const skill = hitsOf(pelaRequest(eidolon, { debuffed: true, e4Res: e4 }), 'SKILL')
      expect(skill[0]!.scaling).toBeCloseTo(s.skill, 12)
      const k = calls('pela', 'SKILL')
      expect(k[0]!.damage).toBeCloseTo(skill[0]!.damage, 6)
      expect(k).toHaveLength(e6 ? 2 : 1)
      if (e6) expect(k[1]!.damage).toBeCloseTo(skill[1]!.damage, 6)

      // Ultimate: Exposed lands before the damage.
      ult()
      const ultHits = hitsOf(pelaRequest(eidolon, { debuffed: true, exposed: true, e4Res: e4 }), 'ULT')
      expect(ultHits[0]!.scaling).toBeCloseTo(s.ult, 12)
      const u = calls('pela', 'ULT')
      expect(u[0]!.damage).toBeCloseTo(ultHits[0]!.damage, 6)
      expect(u).toHaveLength(e6 ? 2 : 1)
      if (e6) expect(u[1]!.damage).toBeCloseTo(ultHits[1]!.damage, 6)
    })
  }

  it('the switches change Fribbels\' numbers the way the text says (none is ignored)', () => {
    const base = hitsOf(pelaRequest(6, { debuffed: true }), 'ULT')[0]!.damage
    expect(hitsOf(pelaRequest(6, { debuffed: false }), 'ULT')[0]!.damage).toBeLessThan(base)
    expect(hitsOf(pelaRequest(6, { debuffed: true, exposed: true }), 'ULT')[0]!.damage).toBeGreaterThan(base)
    expect(hitsOf(pelaRequest(6, { debuffed: true, e4Res: true }), 'ULT')[0]!.damage).toBeGreaterThan(base)
    // E6's Additional DMG exists only with a debuffed enemy, and only from E6.
    expect(hitsOf(pelaRequest(6, { debuffed: false }), 'ULT')).toHaveLength(1)
    expect(hitsOf(pelaRequest(5, { debuffed: true }), 'ULT')).toHaveLength(1)
  })
})

describe('Pela through the real kernel: three enemies, the Ultimate prices each enemy and adds E6 on each', () => {
  it('E6 on 3 enemies: the 108% hit and the 40% Additional DMG on each, equal to Fribbels\' at 3 targets', () => {
    const { ult, calls } = battleOf([pelaMember(6)], 3)
    ult()
    // A clean wave: the enemies have no debuff before the Ultimate, but Exposed lands first, so B1 and E6 are on for all three.
    const hits = hitsOf(pelaRequest(6, { debuffed: true, exposed: true }, 3), 'ULT')
    for (const enemy of ['enemy1', 'enemy2', 'enemy3']) {
      const u = calls('pela', 'ULT', enemy)
      expect(u, enemy).toHaveLength(2)
      expect(u[0]!.damage, enemy).toBeCloseTo(hits[0]!.damage, 6)
      expect(u[1]!.damage, enemy).toBeCloseTo(hits[1]!.damage, 6)
    }
  })
})

describe('Pela through the real kernel: a teammate\'s hits carry her debuffs', () => {
  for (const eidolon of [0, 4, 5, 6]) {
    it(`E${eidolon}: an ally's Basic ATK on a clean enemy, then after her Skill and Ultimate (Exposed, E4 RES, Ensnare)`, () => {
      const { use, ult, calls } = battleOf([pelaMember(eidolon), strikerMember])
      use('striker', 'basic')
      expect(calls('striker', 'BASIC')[0]!.damage).toBeCloseTo(hitsOf(allyRequest(eidolon, { debuffed: false }), 'BASIC')[0]!.damage, 6)
      use('pela', 'skill')
      ult()
      use('striker', 'basic')
      const after = { debuffed: true, exposed: true, e4Res: eidolon >= 4, ensnared: true }
      expect(calls('striker', 'BASIC')[1]!.damage).toBeCloseTo(hitsOf(allyRequest(eidolon, after), 'BASIC')[0]!.damage, 6)
      expect(calls('striker', 'BASIC')[1]!.damage).toBeGreaterThan(calls('striker', 'BASIC')[0]!.damage)
    })
  }
})

describe('Pela through the real kernel: levels below the maximum and locked traces', () => {
  it('E6 at Ultimate Lv10 (a total): a teammate\'s hit on an Exposed enemy is priced at DEF -40%, which is Fribbels\' E4 number (Lv10 there)', () => {
    const low = levelsWith(6, (l) => ({ ...l, abilities: { basic: 2, skill: 6, ult: 10, talent: 10 } }))
    const { ult, use, calls } = battleOf([pelaMember(6, low), strikerMember])
    ult()
    use('striker', 'basic')
    // Fribbels prices Exposed by eidolon alone: E5+ = Lv12 (-42%), E4 = Lv10 (-40%); her other teammate switches are the same at E4 and E6.
    const atE4 = hitsOf(allyRequest(4, { debuffed: true, exposed: true, ensnared: true }), 'BASIC')[0]!.damage
    const atE6 = hitsOf(allyRequest(6, { debuffed: true, exposed: true, ensnared: true }), 'BASIC')[0]!.damage
    expect(atE6).toBeGreaterThan(atE4)
    expect(calls('striker', 'BASIC')[0]!.damage).toBeCloseTo(atE4, 6)
  })

  it('E6 at totals Basic ATK Lv2 60%, Skill Lv6 157.5%, Ultimate Lv10 100%: Fribbels\' max-level hit times the ratio', () => {
    const low = levelsWith(6, (l) => ({ ...l, abilities: { basic: 2, skill: 6, ult: 10, talent: 10 } }))
    const { use, calls } = battleOf([pelaMember(6, low)])
    use('pela', 'basic')
    const max = hitsOf(pelaRequest(6, { debuffed: false }), 'BASIC')[0]!
    expect(calls('pela', 'BASIC')[0]!.scaling).toBeCloseTo(0.6, 12)
    expect(calls('pela', 'BASIC')[0]!.damage).toBeCloseTo(max.damage * 0.6 / 1.1, 6)
  })

  it('the account\'s scan (E6; base Basic 2 / Skill 6 / Ultimate 10 / Talent 10, reading SCAN-BASE) is totals 3 / 8 / 12 / 12: Exposed at Fribbels\' own E6 DEF -42%, Basic ATK Lv3 70%', () => {
    const traces = Object.fromEntries([...[1, 2, 3].map((n) => `ability_${n}`), ...Array.from({ length: 10 }, (_, i) => `stat_${i + 1}`)].map((k) => [k, true]))
    const fromScan = levelsFromScan(table, { skills: { basic: 2, skill: 6, ult: 10, talent: 10 }, traces }, 6)!
    expect(fromScan.abilities).toEqual({ basic: 3, skill: 8, ult: 12, talent: 12 })
    const account = new LevelView(table, fromScan, 6)
    const { ult, use, calls } = battleOf([pelaMember(6, account), strikerMember])
    ult()
    use('striker', 'basic')
    expect(calls('striker', 'BASIC')[0]!.damage).toBeCloseTo(hitsOf(allyRequest(6, { debuffed: true, exposed: true, ensnared: true }), 'BASIC')[0]!.damage, 6)
    use('pela', 'basic')
    const max = hitsOf(pelaRequest(6, { debuffed: true, exposed: true, ensnared: true }), 'BASIC')[0]!
    expect(calls('pela', 'BASIC')[0]!.scaling).toBeCloseTo(0.7, 12)
    expect(calls('pela', 'BASIC')[0]!.damage).toBeCloseTo(max.damage * 0.7 / 1.1, 6)
  })

  it('Bash (B1) locked: her hit on a debuffed enemy equals Fribbels\' hit with `enemyDebuffed` off (E0, where it only gates B1)', () => {
    const locked = levelsWith(0, (l) => ({ ...l, majorTraces: [false, true, true] }))
    const { use, ult, calls } = battleOf([pelaMember(0, locked)])
    ult()
    use('pela', 'basic')
    const off = hitsOf(pelaRequest(0, { debuffed: false, exposed: true }), 'BASIC')[0]!.damage
    const on = hitsOf(pelaRequest(0, { debuffed: true, exposed: true }), 'BASIC')[0]!.damage
    expect(on).toBeGreaterThan(off)
    expect(calls('pela', 'BASIC')[0]!.damage).toBeCloseTo(off, 6)
  })
})

describe('Pela through the real kernel: the Technique', () => {
  it('80% ATK on the one enemy before the fight (no B1: a clean enemy), then DEF -20% for a teammate\'s hit as DEF_PEN', () => {
    const { battle, use, calls } = battleOf([pelaMember(0), strikerMember], 1, true)
    // The ally hits as soon as the reduction is on (inside the battle-start insert); nobody else acts in the 1 cycle (SPD 1).
    battle.timeline.bus.on('modifierApplied', ({ modifier }) => modifier.id === TECHNIQUE_DEF_MODIFIER && use('striker', 'basic'))
    battle.run()
    const tech = calls('pela', 'BASIC')
    expect(tech).toHaveLength(1)
    expect(tech[0]!.scaling).toBeCloseTo(0.8, 12)
    const basic = hitsOf(pelaRequest(0, { debuffed: false }), 'BASIC')[0]!
    expect(tech[0]!.damage).toBeCloseTo(basic.damage * 0.8 / basic.scaling!, 6)
    // The Technique hit Ensnared the enemy too (the light cone reacts to every hit of the wearer's).
    const def = [{ stat: 'DEF_PEN', value: 0.2, target: 'team', label: 'Pela Technique DEF reduction' }] as InjectedBuff[]
    const withDef = hitsOf(allyRequest(0, { debuffed: true, ensnared: true }, def), 'BASIC')[0]!.damage
    expect(withDef).toBeGreaterThan(hitsOf(allyRequest(0, { debuffed: true, ensnared: true }), 'BASIC')[0]!.damage)
    expect(calls('striker', 'BASIC')[0]!.damage).toBeCloseTo(withDef, 6)
  })
})
