import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { BattleSetup, MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { EQUIPMENT } from '../../equipment'
import { TextureOfMemories } from '../../equipment/textureOfMemories'
import { Aventurine, aventurineScalings, BINGO_SHIELD, FRIBBELS_BINGO_SHARE } from '../../kits/aventurine'
import { JingYuan } from '../../kits/jingYuan'
import { planTeam, type RunOptions } from '../../run/run'
import { parseScenario } from '../../scenario/load'
import type { ScenarioFile } from '../../scenario/types'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Aventurine (1304) through the real kernel. What these pin (K11):
 * - His Basic ATK, Ultimate and Talent Follow-Up are Fribbels' own hits for the same state (Fortified Wager held or not, Unnerved, E2's
 *   RES shred, E4's DEF, E6's shield count), at E0, E1, E2, E4, E6 on 1, 3 and 5 enemies.
 * - His Shields: the Skill's Fortified Wager equals the kernel's SKILL_SHIELD hit (Knight of Purity Palace 4-pc x1.2 against Musketeer
 *   x1.0, both Fribbels' own); Bingo!'s is 7.2% DEF + 96 with the same Shield Effect (Fribbels' FUA shield hit uses 7%: the difference
 *   is pinned).
 * - What a teammate is told: Fortified Wager's switch (Effect RES, E1 CRIT DMG) only for an attacker holding it; Unnerved on its enemy.
 * - A real stage with waves (MoC 1036 node 1, Archer / Sparkle / Robin / Aventurine through the scenario loader): enemy attacks fill
 *   Blind Bet, Follow-Ups come, every number stays finite.
 */

const knightBuild: KernelBuild = {
  relicSet1: Sets.KnightOfPurityPalace,
  relicSet2: Sets.KnightOfPurityPalace,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.DEF_P,
  feet: Stats.SPD,
  planarSphere: Stats.DEF_P,
  linkRope: Stats.DEF_P,
  substatRolls: { [Stats.DEF_P]: 10, [Stats.DEF]: 4, [Stats.CD]: 6, [Stats.SPD]: 4 },
}
const musketeerBuild: KernelBuild = { ...knightBuild, relicSet1: Sets.MusketeerOfWildWheat, relicSet2: Sets.MusketeerOfWildWheat }
const jyBuild: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.CD,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 10, [Stats.CD]: 10 },
}
const profile = loadEnemyProfile('generic-moc')
const TEXTURE = '24002'
const TODAY = '21034'

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const av = (eidolon: number, build: KernelBuild = knightBuild): MemberSetup => ({
  key: 'av',
  kit: Aventurine,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 106 },
  kernel: { unit: { characterId: '1304', lightConeId: TEXTURE, eidolon, superimposition: 5 }, build },
  equipment: { lightCone: TextureOfMemories, sets: [] },
})
const jy = (key: string): MemberSetup => ({
  key,
  kit: JingYuan,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: '1204', lightConeId: TODAY, eidolon: 0, superimposition: 4 }, build: jyBuild },
})

function setup(eidolon: number, o: { enemies?: number, build?: KernelBuild } = {}) {
  const members = [av(eidolon, o.build), jy('jy'), jy('jy2')]
  const s: BattleSetup = {
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: o.enemies ?? 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
  }
  const battle = new Battle(s)
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const fill = (points: number) => {
    // Enemy attacks on Aventurine while he holds Fortified Wager: 2 points each.
    for (let i = 0; i < points / 2; i++) {
      battle.timeline.bus.emit('enemyAttack', { enemy: battle.primary, attack: 'strike' })
      battle.timeline.bus.emit('allyHit', { unit: 'av', enemy: battle.primary, attack: 'strike', hits: 1, damage: 0, targeted: 1 })
      battle.timeline.bus.emit('enemyAttackDone', { enemy: battle.primary, attack: 'strike' })
    }
    battle.timeline.bus.emit('turnActionsDone', { unit: battle.primary, serial: 0, index: 1, at: battle.timeline.now, cycle: 1 })
  }
  return { battle, members, dealt, act: battle.member('av').instance.actions, fill }
}

interface AvState {
  fw?: boolean
  unnerved?: boolean
  e2?: boolean
  e4?: boolean
  e6Stacks?: number
  textureShield?: boolean
}

/** The request the runner sends for Aventurine against one enemy that is not broken. */
function avRequest(members: MemberSetup[], eidolon: number, state: AvState, enemies: number): DamageRequest {
  const me = members.find((m) => m.key === 'av')!
  return {
    attacker: {
      ...me.kernel.unit,
      characterConditionals: {
        defToCrBoost: true,
        fuaHitsOnTarget: aventurineScalings(eidolon).followUpHits,
        fortifiedWagerBuff: state.fw ?? false,
        enemyUnnervedDebuff: state.unnerved ?? false,
        e2ResShred: state.e2 ?? false,
        e4DefBuff: state.e4 ?? false,
        e6ShieldStacks: state.e6Stacks ?? 0,
      },
      lightConeConditionals: { activeShieldDmgDecrease: state.textureShield ?? false },
    },
    teammates: members.filter((m) => m.key !== 'av').map((m) => ({ ...m.kernel.unit })),
    build: me.kernel.build,
    enemy: { count: enemies, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
  }
}

const sum = (dealt: EngineEvents['damageDealt'][], ability: string) => dealt.filter((d) => d.ability === ability && d.attacker === 'av').reduce((t, d) => t + d.damage, 0)

describe('his hits, priced as Fribbels prices them', () => {
  it('Basic ATK, Ultimate and Follow-Up equal the kernel number for the same state, E0 / E1 / E2 / E4 / E6 on 1 / 3 / 5 enemies', () => {
    for (const eidolon of [0, 1, 2, 4, 6]) {
      for (const enemies of [1, 3, 5]) {
        const { battle, members, dealt, act, fill } = setup(eidolon, { enemies })
        const at = `E${eidolon} x${enemies}`
        const s = aventurineScalings(eidolon)
        // No Shield yet: every switch off, but E2's RES shred, which lands before the Basic ATK's own hit.
        act.basic!.use()
        const plain = kernel.actionDamage(avRequest(members, eidolon, { e2: eidolon >= 2 }, enemies))
        expect(sum(dealt, 'BASIC'), `basic ${at}`).toBeCloseTo(plain.damage.BASIC!, 6)
        expect(plain.hits.BASIC![0]!.scaling).toBeCloseTo(s.basic, 12)
        // Skill: Fortified Wager on all three (E6: two teammates hold a Shield), Texture's shield switch on.
        act.skill!.use()
        battle.party.setEnergy('av', 110)
        act.ultimate!.use()
        const held: AvState = { fw: true, unnerved: true, e2: eidolon >= 2, e6Stacks: eidolon >= 6 ? 2 : 0, textureShield: true }
        const ult = kernel.actionDamage(avRequest(members, eidolon, held, enemies))
        expect(sum(dealt, 'ULT'), `ult ${at}`).toBeCloseTo(ult.damage.ULT!, 6)
        expect(ult.hits.ULT![0]!.scaling).toBeCloseTo(s.ult, 12)
        // The Ultimate's 4 points + 4 from two attacks on him: the Follow-Up (all hits on the primary target with 1 enemy).
        fill(4)
        const fuaHits = dealt.filter((d) => d.ability === 'FUA' && d.attacker === 'av')
        expect(fuaHits.length, `fua ${at}`).toBeGreaterThan(0)
        const fua = kernel.actionDamage(avRequest(members, eidolon, { ...held, e4: eidolon >= 4 }, enemies))
        expect(fua.hits.FUA![0]!.scaling).toBeCloseTo(s.followUpPerHit * s.followUpHits, 12)
        if (enemies === 1) expect(sum(dealt, 'FUA'), `fua ${at}`).toBeCloseTo(fua.hits.FUA![0]!.damage, 6)
        // Per enemy: the bounce's even split of the same per-hit price (Unnerved and E2 only on the primary target).
        else expect(fuaHits.reduce((t, d) => t + d.scaling, 0), `fua ${at}`).toBeCloseTo(s.followUpPerHit * s.followUpHits, 12)
      }
    }
  })
})

describe('his Shields', () => {
  it("the Skill's Fortified Wager is the kernel's SKILL_SHIELD hit: x1.2 with Knight of Purity Palace 4-pc, x1.0 with Musketeer", () => {
    for (const [build, factor] of [[knightBuild, 1.2], [musketeerBuild, 1]] as const) {
      for (const eidolon of [0, 5]) {
        const { battle, members, act } = setup(eidolon, { build })
        act.skill!.use()
        const r = kernel.actionDamage(avRequest(members, eidolon, {}, 1))
        const hit = r.hits.SKILL_SHIELD![0]!
        expect(hit.output).toBe('SHIELD')
        const def = r.stats.DEF
        const f = aventurineScalings(eidolon).skillShield
        expect(hit.damage).toBeCloseTo((f.defShare * def + f.flat) * factor, 6)
        for (const unit of ['av', 'jy', 'jy2']) expect(battle.party.shieldOf(unit, 'av.fortified_wager'), `${unit} E${eidolon} x${factor}`).toBeCloseTo(hit.damage, 6)
      }
    }
    // Knight of Purity Palace is registered with no behaviour of its own (Fribbels applies both pieces).
    expect(EQUIPMENT.setsById.get('103')?.name).toBe('Knight of Purity Palace')
  })

  it("Bingo!'s Shield is 7.2% DEF + 96 with the same Shield Effect; Fribbels' FUA shield hit is 7% (difference pinned)", () => {
    const { battle, members, act, fill } = setup(0)
    act.skill!.use()
    const r = kernel.actionDamage(avRequest(members, 0, {}, 1))
    const def = r.stats.DEF
    const skill = r.hits.SKILL_SHIELD![0]!.damage
    const factor = skill / (0.24 * def + 320)
    // jy2 is worn down below jy and below him: it gets the extra one (every ally holds a Shield).
    battle.party.takeDamage('jy2', 100, battle.primary)
    fill(8)
    const bingo = (BINGO_SHIELD.defShare * def + BINGO_SHIELD.flat) * factor
    expect(battle.party.shieldOf('jy', 'av.fortified_wager')).toBeCloseTo(Math.min(skill + bingo, 2 * skill), 6)
    expect(battle.party.shieldOf('jy2', 'av.fortified_wager')).toBeCloseTo(Math.min(skill - 100 + 2 * bingo, 2 * skill), 6)
    const fribbels = kernel.actionDamage(avRequest(members, 0, { fw: true, textureShield: true }, 1)).hits.FUA![1]!
    expect(fribbels.output).toBe('SHIELD')
    expect(fribbels.damage).toBeCloseTo((FRIBBELS_BINGO_SHARE * def + 96) * factor, 6)
    expect(bingo - fribbels.damage).toBeCloseTo(0.002 * def * factor, 6)
  })
})

describe('what a teammate is told', () => {
  it("Jing Yuan's Basic ATK: Fortified Wager's switch only while he holds it; Unnerved on its enemy", () => {
    const { battle, members, act, dealt } = setup(1)
    const jyRequest = (fw: boolean, unnerved: boolean): DamageRequest => ({
      attacker: { ...members[1]!.kernel.unit, characterConditionals: battle.member('jy').instance.attackerState('enemy1').characterConditionals! },
      teammates: members
        .filter((m) => m.key !== 'jy')
        .map((m) => (m.key === 'av'
          ? { ...m.kernel.unit, characterConditionals: { fortifiedWagerBuff: fw, enemyUnnervedDebuff: unnerved, e2ResShred: false } }
          : { ...m.kernel.unit })),
      build: jyBuild,
      enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
    })
    const jyBasic = () => {
      const before = dealt.length
      battle.member('jy').instance.actions.basic!.use()
      return dealt.slice(before).filter((d) => d.attacker === 'jy' && d.ability === 'BASIC').reduce((t, d) => t + d.damage, 0)
    }
    expect(jyBasic()).toBeCloseTo(kernel.actionDamage(jyRequest(false, false)).damage.BASIC!, 6)
    act.skill!.use()
    battle.party.setEnergy('av', 110)
    act.ultimate!.use()
    const held = jyBasic()
    expect(held).toBeCloseTo(kernel.actionDamage(jyRequest(true, true)).damage.BASIC!, 6)
    // E1's CRIT DMG +20% and Unnerved's +15% make a difference.
    expect(held).toBeGreaterThan(kernel.actionDamage(jyRequest(false, false)).damage.BASIC! * 1.05)
    battle.party.takeDamage('jy', 1e6, battle.primary)
    expect(battle.party.shieldOf('jy', 'av.fortified_wager')).toBe(0)
    expect(jyBasic()).toBeCloseTo(kernel.actionDamage(jyRequest(false, true)).damage.BASIC!, 6)
  })
})

describe('a real stage with waves', () => {
  it('MoC 1036 node 1 with Archer / Sparkle / Robin / Aventurine: Blind Bet from enemy attacks, Follow-Ups, finite numbers', () => {
    const file: ScenarioFile = {
      format: 'nousr-scenario',
      version: 1,
      game_version: '4.7',
      name: 'aventurine stage',
      battle: { mode: 'moc', cycles: 6, start: { energy: 0.5, skill_points: 3, techniques: true } },
      enemies: { stage: 'moc-1036-12-node1' },
      teams: [{
        id: 'archer_aventurine',
        members: [
          { key: 'archer', character: '1015', eidolon: 1, light_cone: { id: '23056', superimposition: 1 }, relics: 'standard', levels: 'max' },
          { key: 'sparkle', character: '1306', eidolon: 0, ability_version: 1, light_cone: { id: '21018', superimposition: 5 }, relics: 'standard', levels: 'max' },
          { key: 'robin', character: '1309', eidolon: 0, light_cone: { id: '23026', superimposition: 1 }, relics: 'standard', levels: 'max' },
          { key: 'aventurine', character: '1304', eidolon: 0, light_cone: { id: TEXTURE, superimposition: 5 }, relics: 'standard', levels: 'max' },
        ],
        policy: [
          { unit: 'archer', use: 'ultimate' }, { unit: 'sparkle', use: 'ultimate' }, { unit: 'robin', use: 'ultimate' }, { unit: 'aventurine', use: 'ultimate' },
          { unit: 'archer', use: 'skill' }, { unit: 'archer', use: 'basic' },
          { unit: 'sparkle', use: 'skill', target: 'archer', when: [{ what: 'team.skill_points', min: 3 }] }, { unit: 'sparkle', use: 'basic' },
          { unit: 'robin', use: 'skill', when: [{ what: 'robin.skill_turns', max: 0 }, { what: 'team.skill_points', min: 3 }] }, { unit: 'robin', use: 'basic' },
          { unit: 'aventurine', use: 'skill', when: [{ what: 'aventurine.fw_missing', min: 1 }, { what: 'team.skill_points', min: 1 }] },
          { unit: 'aventurine', use: 'basic' },
        ],
      }],
    }
    const builds: Record<string, KernelBuild> = {
      1015: { relicSet1: Sets.GeniusOfBrilliantStars, relicSet2: Sets.GeniusOfBrilliantStars, ornamentSet: Sets.TengokuLivestream, body: Stats.CR, feet: Stats.SPD, planarSphere: Stats.Quantum_DMG, linkRope: Stats.ATK_P, substatRolls: { [Stats.CR]: 10, [Stats.CD]: 12, [Stats.ATK_P]: 2 } },
      1306: { relicSet1: Sets.SacerdosRelivedOrdeal, relicSet2: Sets.SacerdosRelivedOrdeal, ornamentSet: Sets.LushakaTheSunkenSeas, body: Stats.CD, feet: Stats.SPD, planarSphere: Stats.HP_P, linkRope: Stats.ERR, substatRolls: { [Stats.CD]: 12, [Stats.SPD]: 8, [Stats.RES]: 4 } },
      1309: { relicSet1: Sets.MusketeerOfWildWheat, relicSet2: Sets.MusketeerOfWildWheat, ornamentSet: Sets.SprightlyVonwacq, body: Stats.ATK_P, feet: Stats.ATK_P, planarSphere: Stats.ATK_P, linkRope: Stats.ERR, substatRolls: { [Stats.ATK_P]: 12, [Stats.SPD]: 8, [Stats.ATK]: 4 } },
      1304: knightBuild,
    }
    const options: RunOptions = { kernel, standardBuild: ({ member }) => builds[member.character]! }
    const scenario = parseScenario(file)
    const battle = new Battle(planTeam(scenario, scenario.teams[0]!, scenario.enemies.counts[0]!, options).setup)
    const fuas: number[] = []
    const waves: number[] = []
    let bet = 0
    battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'aventurine' && a.kind === 'followUp') fuas.push(battle.timeline.now)
      bet = Math.max(bet, battle.member('aventurine').instance.quantities!.blind_bet!() as number)
    })
    battle.timeline.bus.on('waveStarted', (w) => waves.push(w.wave))
    const result = battle.run()
    expect(Number.isFinite(result.totalDamage) && result.totalDamage > 0).toBe(true)
    expect(fuas.length).toBeGreaterThan(0)
    expect(bet).toBeLessThanOrEqual(10)
    expect(waves).toContain(2)
    for (const m of battle.members) expect(Number.isFinite(battle.party.shield(m.key))).toBe(true)
  }, 120_000)
})
