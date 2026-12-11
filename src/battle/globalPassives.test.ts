import { describe, expect, it } from 'vitest'
import type { EnemyAttack, EnemyProfile } from '../enemy/profile'
import { Timeline } from '../engine/timeline'
import type { UnitId } from '../engine/events'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { RunWarning } from '../run/warnings'
import { Battle } from './battle'
import type { BattleSetup, MemberSetup } from './battle'
import { DeathRiskRecorder, simulateDeathRisk, type DeathRiskTrace, type TraceAttack } from './deathRisk'
import type { EnemySpec } from './enemies'
import {
  type ActiveGlobalPassive,
  FIREWALL_MODIFIER,
  globalPassiveData,
  type GlobalPassiveHost,
  GlobalPassives,
  type GlobalPassiveSpec,
  loadGlobalPassives,
  resolveGlobalPassives,
} from './globalPassives'
import { Party } from './party'

// Characters' account-wide passives (local fork 2026-12-10, DESIGN.md "Global passives"): Castorice's Sanctuary of Mooncocoon and
// Silver Wolf LV.999's McAwolfee 999 (Firewall), from data/global-passives.json.

const DATA = globalPassiveData()
const spec = (character: string): GlobalPassiveSpec => DATA.find((s) => s.character === character)!
const active = (character: string, over: Partial<ActiveGlobalPassive['reading']> = {}): ActiveGlobalPassive => {
  const s = spec(character)
  return { character: s.character, characterName: s.character_name, name: s.name, mazeBuff: s.maze_buff, effect: s.effect, why: 'owned', reading: { ...s.reading, ...over } }
}
const MOONCOCOON = active('1407')
const FIREWALL = active('1506')

describe('data/global-passives.json (generated from AvatarGlobalBuffConfig and the GlobalSkill ability files)', () => {
  it('has the three rows with the game\'s numbers and the readings the generator checked against the ability files', () => {
    expect(DATA.map((s) => [s.character, s.maze_buff, s.name, s.effect])).toEqual([
      ['1407', 140703, 'Sanctuary of Mooncocoon', 'mooncocoon'],
      ['1506', 150602, 'McAwolfee 999', 'firewall'],
      ['1511', 151104, 'Aha Instant Incoming', 'aha-instant'],
    ])
    // AvatarGlobalBuffConfig ParamList: Castorice 0.1 (read by the ability, unused by it), Aeon Aha 30.
    expect(spec('1407').params).toEqual([0.1])
    expect(spec('1511').params).toEqual([30])
    // SetHP FixedValue 1; DeathTime kills at MDF_LifeTime >= 2. ImmuneCTRL LifeTime 1; flag 501 IncludeTemplate_RemoveCTRLOnAddEnemyOnly.
    expect(spec('1407').reading).toEqual({ hp: 1, down_at_turn: 2, memosprites: false, once_per: 'battle' })
    expect(spec('1506').reading).toEqual({ turns: 1, once_per: 'wave', memosprites: true })
    for (const s of DATA) expect(s.blacklist).toEqual({ game_mode: [14, 15], stage_type: [17, 19, 37], team_stage_type: [17, 19, 37], team: [15], trial_stage_type_white: [1] })
    // Aeon Aha: battle event 70002's BaseSpeed + max(her BaseSpeed - 80, 0); her base SPD 94 (AvatarPromotionConfig) when not fielded and wearing no light cone in the export.
    expect(spec('1511').ability_file).toBe('Config/ConfigAbility/Avatar/GlobalSkill/Avatar_GlobalSkill_Nihilux_10_Ability.json')
    expect(spec('1511').reading).toEqual({ battle_event: 70002, event_base_spd: 80, base_spd: 94 })
  })

  it('refuses a file with an unknown effect or a reading the effect cannot run on', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { tmpdir } = await import('node:os')
    const dir = mkdtempSync(join(tmpdir(), 'gp-'))
    const write = (passives: unknown[]): string => {
      const file = join(dir, `${Math.random()}.json`)
      writeFileSync(file, JSON.stringify({ format: 'nousr-global-passives', version: 1, passives }))
      return file
    }
    expect(() => loadGlobalPassives(write([{ ...spec('1506'), effect: 'teleport' }]))).toThrow(/unknown effect "teleport"/)
    expect(() => loadGlobalPassives(write([{ ...spec('1407'), reading: { hp: 1, down_at_turn: 0 } }]))).toThrow(/mooncocoon needs/)
    expect(() => loadGlobalPassives(write([{ ...spec('1506'), reading: { turns: 0 } }]))).toThrow(/firewall needs/)
    expect(() => loadGlobalPassives(write([{ ...spec('1511'), reading: { battle_event: 70002, event_base_spd: 80 } }]))).toThrow(/aha-instant needs/)
    expect(loadGlobalPassives(write([spec('1511')]))).toHaveLength(1)
    expect(loadGlobalPassives(write([{ ...spec('1511'), effect: null, reading: {} }]))).toHaveLength(1)
  })
})

describe('which global passives a battle has (resolveGlobalPassives)', () => {
  const owned = (...ids: string[]) => new Set(ids)
  it('owned (the account export) or in the team; why is reported', () => {
    const r = resolveGlobalPassives(DATA, { owned: owned('1506', '1006'), team: ['1407', '1308'] })
    expect(r.active.map((a) => [a.character, a.why, a.effect])).toEqual([['1407', 'team', 'mooncocoon'], ['1506', 'owned', 'firewall']])
    expect(r.lines[2]).toMatch(/Aha Instant Incoming .*: off \(not owned, not in the team\)/)
    expect(r.lines[1]).toMatch(/McAwolfee 999 \(Silver Wolf LV.999, 1506\): active \(owned \(account export\)\), effect firewall/)
  })

  it('no account and no such character in the team: none', () => {
    expect(resolveGlobalPassives(DATA, { owned: owned(), team: ['1308'] }).active).toEqual([])
  })

  it('the scenario override turns one on or off by character id; an id with no passive is an error', () => {
    const on = resolveGlobalPassives(DATA, { owned: owned(), team: [], override: { 1407: true } })
    expect(on.active.map((a) => [a.character, a.why])).toEqual([['1407', 'scenario']])
    const off = resolveGlobalPassives(DATA, { owned: owned('1506'), team: ['1506'], override: { 1506: false } })
    expect(off.active).toEqual([])
    expect(off.lines[1]).toMatch(/off \(battle.global_passives turns it off\)/)
    expect(() => resolveGlobalPassives(DATA, { owned: owned(), team: [], override: { 1308: true } })).toThrow(/1308 has no global passive/)
  })

  it('every game mode: the blacklists are raw data and never read (user, 2026-12-11)', () => {
    const everything = DATA.map((s) => ({ ...s, blacklist: { game_mode: [1, 2, 3, 4, 5], stage_type: [1, 17, 19, 37], team: [1, 15] } }))
    const r = resolveGlobalPassives(everything, { owned: owned('1506', '1407'), team: [] })
    expect(r.active.map((a) => a.character)).toEqual(['1407', '1506'])
  })

  it('an owned passive the engine does not model is active but says so', () => {
    const unmodelled = DATA.map((s) => (s.character === '1511' ? { ...s, effect: null, reading: {} } : s))
    const r = resolveGlobalPassives(unmodelled, { owned: owned('1511'), team: [] })
    expect(r.active.map((a) => [a.character, a.effect])).toEqual([['1511', null]])
    expect(r.lines[2]).toMatch(/ACTIVE \(owned \(account export\)\) but NOT MODELLED/)
  })

  it('Aeon Aha owned: active with its effect', () => {
    const r = resolveGlobalPassives(DATA, { owned: owned('1511'), team: [] })
    expect(r.active.map((a) => [a.character, a.effect])).toEqual([['1511', 'aha-instant']])
    expect(r.lines[2]).toMatch(/Aha Instant Incoming \(Aeon .*Aha, 1511\): active \(owned \(account export\)\), effect aha-instant/)
  })
})

// ---------------------------------------------------------------- battles

const atk = (id: string, over: Partial<EnemyAttack> = {}): EnemyAttack => ({ id, target: 'single', multiplier: 0, adjacentMultiplier: 0, hits: 1, energy: 0, ...over })
const quiet = (id: string): EnemyAttack => atk(id, { target: 'none' })
const imprison = (over: Partial<NonNullable<EnemyAttack['allyImprison']>> = {}) => ({ chance: 1, effectHitRate: 0, delay: 0.5, rolls: 1, ...over })

function boss(pattern: EnemyAttack[], o: { spd?: number, key?: string } = {}): EnemySpec {
  const profile: EnemyProfile = { id: o.key ?? 'boss', level: 95, atk: 1000, spd: o.spd ?? 125, hp: 1e9, toughness: 600, res: 0.2, controlRes: 0, attacks: pattern, pattern }
  return { profile, name: o.key ?? 'boss', weaknesses: ['Fire'], rank: 'boss', interactions: [] }
}

/** Basic: deals nothing; with `heal` it heals the user that much first, with `shield` it puts that Shield on the user. */
const plain = (o: { heal?: number, shield?: number } = {}): Kit => ({
  characterId: 'plain',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => {
          if (o.heal !== undefined) battle.party.heal(self.key, o.heal, self.key)
          if (o.shield !== undefined) battle.party.setShield(self.key, 'test', o.shield)
        }),
      },
      skill: { kind: 'skill', canUse: () => false, use: () => undefined },
      ultimate: { kind: 'ultimate', canUse: () => false, use: () => undefined },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const member = (key: string, spd: number, o: { hp?: number, heal?: number, shield?: number } = {}): MemberSetup => ({
  key,
  kit: plain(o),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: o.hp ?? 1e9, def: 0, baseSpd: spd },
  kernel: {
    unit: { characterId: 'plain', lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 0, scaling: 1 }] }, { ...ZERO_STATS }) }

function setup(members: MemberSetup[], waves: EnemySpec[][], o: Partial<BattleSetup> = {}): BattleSetup {
  return {
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile: waves[0]![0]!.profile,
    enemyCount: waves.flat().length,
    weaknesses: ['Fire'],
    cycles: 4,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    stage: { id: 'gp', waves, targeting: 'highest-hp' },
    ...o,
  }
}

function play(s: BattleSetup): { battle: Battle, acts: string[], result: ReturnType<Battle['run']> } {
  const battle = new Battle(s)
  const acts: string[] = []
  battle.timeline.bus.on('actionUsed', (e) => acts.push(`${Math.round(battle.timeline.now * 10) / 10} ${e.actor}`))
  const result = battle.run()
  return { battle, acts, result }
}

/** One killing hit at the boss's first turn (AV 80), then nothing. */
const killOnce = (target: EnemyAttack['target'] = 'single') => boss([atk('kill', { target, multiplier: 50 }), quiet('q1'), quiet('q2'), quiet('q3'), quiet('q4')])

describe('Mooncocoon (Castorice\'s Sanctuary of Mooncocoon)', () => {
  it('the killing blow holds the ally at 1 HP; it plays its next turn and is downed as its second turn starts (READING MC-T)', () => {
    // Boss SPD 125 hits at 80 AV; 'a' (SPD 100, 10 HP) would be downed at 80. In Mooncocoon: acts at 100, downed at 200 before acting.
    const s = setup([member('a', 100, { hp: 10 })], [[killOnce()]])
    const without = play(s)
    expect(without.result.downedAt).toEqual([{ member: 'a', at: 80, cycle: 1 }])
    const { battle, acts, result } = play({ ...s, globalPassives: [MOONCOCOON] })
    expect(acts).toEqual(['100 a'])
    expect(result.downedAt).toEqual([{ member: 'a', at: 200, cycle: 2 }])
    expect(battle.party.get('a').downed).toBe(true)
    expect(result.globalPassives![0]!.events.map((e) => [e.what, e.units, Math.round(e.at)])).toEqual([
      ['Mooncocoon', ['a'], 80],
      ['Mooncocoon ran out: downed', ['a'], 200],
    ])
    expect(result.warnings.find((w) => w.code === 'global-passive')?.message).toMatch(/Sanctuary of Mooncocoon: Mooncocoon \(a\) at 80.0 AV, cycle 1; Mooncocoon ran out: downed \(a\) at 200.0 AV/)
  })

  it('a heal that restores HP removes it: the ally stays up', () => {
    const { battle, acts, result } = play({ ...setup([member('a', 100, { hp: 10, heal: 3 })], [[killOnce()]]), globalPassives: [MOONCOCOON] })
    expect(result.downed).toEqual([])
    expect(acts.slice(0, 3)).toEqual(['100 a', '200 a', '300 a'])
    // 1 HP + 3 at each of its turns: back at its 10 Max HP by the third.
    expect(battle.party.get('a').hp).toBe(10)
    expect(result.globalPassives![0]!.events.map((e) => e.what)).toEqual(['Mooncocoon', 'Mooncocoon removed by a heal'])
  })

  it('a new Shield removes it; nothing at all leaves it to run out', () => {
    const shielded = play({ ...setup([member('a', 100, { hp: 10, shield: 5 })], [[killOnce()]]), globalPassives: [MOONCOCOON] })
    expect(shielded.result.downed).toEqual([])
    expect(shielded.result.globalPassives![0]!.events.map((e) => e.what)).toEqual(['Mooncocoon', 'Mooncocoon removed by a Shield'])
    expect(shielded.battle.party.get('a').hp).toBe(1)
    // A heal at full HP restores nothing: no removal (the data's OnHPChange needs a rise).
    const nothing = play({ ...setup([member('a', 100, { hp: 10, heal: 0 })], [[killOnce()]]), globalPassives: [MOONCOCOON] })
    expect(nothing.result.downedAt.map((d) => d.at)).toEqual([200])
  })

  it('every ally given a killing blow in the same action enters it (two allies, one AoE)', () => {
    const s = setup([member('a', 100, { hp: 10 }), member('b', 110, { hp: 10 })], [[killOnce('aoe')]], { globalPassives: [MOONCOCOON] })
    const { acts, result } = play(s)
    expect(result.globalPassives![0]!.events[0]!.units).toEqual(['a', 'b'])
    // b (SPD 110) acts at 90.9, downed at its second turn 181.8; a acts at 100, downed at 200.
    expect(acts).toEqual(['90.9 b', '100 a'])
    expect(result.downedAt.map((d) => [d.member, Math.round(d.at * 10) / 10])).toEqual([['b', 181.8], ['a', 200]])
  })

  it('once per battle: a later killing blow (after a heal saved the first) downs', () => {
    const twice = boss([atk('kill', { multiplier: 50 }), quiet('q1'), atk('kill2', { multiplier: 50 }), quiet('q3'), quiet('q4')])
    const { result } = play({ ...setup([member('a', 100, { hp: 10, heal: 3 })], [[twice]]), globalPassives: [MOONCOCOON] })
    // Boss turns at 80, 160, 240: the third is the second kill.
    expect(result.downedAt.map((d) => Math.round(d.at))).toEqual([240])
  })
})

/** A battle-like host for the effects alone: a timeline, a party, Crowd Control held in a set. */
function host(units: { id: UnitId, kind?: 'character' | 'memosprite', hp?: number }[]) {
  const timeline = new Timeline()
  const party = new Party(timeline.bus, () => timeline.now)
  units.forEach((u, i) => party.add({ id: u.id, kind: u.kind ?? 'character', maxHp: u.hp ?? 100, def: 0, baseAggro: 100, position: i }))
  const cc = new Set<UnitId>()
  const warnings: RunWarning[] = []
  const h = {
    timeline,
    party,
    isCharacter: (u: UnitId) => party.has(u) && party.get(u).kind === 'character',
    isAlly: (u: UnitId) => party.has(u),
    enemyCrowdControlled: () => [...cc],
    removeEnemyCrowdControl: (u: UnitId) => cc.delete(u),
    warn: (w: RunWarning) => warnings.push(w),
  }
  return { h: h as unknown as GlobalPassiveHost, timeline, party, cc, warnings }
}

describe('Mooncocoon, the effect alone', () => {
  it('a kit\'s knockdown guard registered before it goes first and does not spend it', () => {
    const { h, party } = host([{ id: 'c' }])
    let fuXuanE2 = true
    party.addKnockdownGuard('kit.e2', () => {
      if (!fuXuanE2) return undefined
      fuXuanE2 = false
      return 50
    })
    const gp = new GlobalPassives(h, [MOONCOCOON])
    party.takeDamage('c', 500, 'enemy')
    expect(party.get('c').hp).toBe(50)
    expect(gp.records[0]!.events).toEqual([])
    party.takeDamage('c', 500, 'enemy')
    expect(party.get('c').hp).toBe(1)
    expect(gp.records[0]!.events.map((e) => e.what)).toEqual(['Mooncocoon'])
  })

  it('a heal that restores no HP (the holder is at its Max HP) does not remove it; the second turn start downs it', () => {
    // Max HP 1: held at 1 HP is full HP, so a heal restores 0 (the data's OnHPChange needs a rise).
    const { h, party, timeline } = host([{ id: 'c', hp: 1 }])
    const gp = new GlobalPassives(h, [MOONCOCOON])
    party.takeDamage('c', 5, 'enemy')
    party.heal('c', 5, 'healer')
    const turn = { unit: 'c', serial: 1, kind: 'regular' } as never
    timeline.bus.emit('turnStart', turn)
    expect(party.get('c').downed).toBe(false)
    timeline.bus.emit('turnStart', turn)
    expect(party.get('c').downed).toBe(true)
    expect(gp.records[0]!.events.map((e) => e.what)).toEqual(['Mooncocoon', 'Mooncocoon ran out: downed'])
  })

  it('a memosprite is not held (the data adds it to characters only)', () => {
    const { h, party } = host([{ id: 'c' }, { id: 'm', kind: 'memosprite' }])
    const gp = new GlobalPassives(h, [MOONCOCOON])
    party.takeDamage('m', 500, 'enemy')
    expect(party.has('m') ? party.get('m').downed : true).toBe(true)
    expect(gp.records[0]!.events).toEqual([])
    party.takeDamage('c', 500, 'enemy')
    expect(party.get('c').hp).toBe(1)
    expect(gp.records[0]!.events.map((e) => [e.what, e.units])).toEqual([['Mooncocoon', ['c']]])
  })

  it('inside an action: held until the action ends, a second hit in it keeps it at 1, a heal in it saves it before the insert', () => {
    const { h, party, timeline } = host([{ id: 'c' }, { id: 'd' }])
    const gp = new GlobalPassives(h, [MOONCOCOON])
    timeline.bus.emit('actionStarted', { actor: 'x', action: 'a', kind: 'basic', serial: 1, at: 0 })
    party.takeDamage('c', 500, 'enemy')
    party.takeDamage('c', 500, 'enemy')
    party.takeDamage('d', 500, 'enemy')
    expect([party.get('c').hp, party.get('d').hp]).toEqual([1, 1])
    party.heal('d', 10, 'healer')
    expect(gp.records[0]!.events).toEqual([])
    timeline.bus.emit('actionUsed', { actor: 'x', action: 'a', kind: 'basic' } as never)
    expect(gp.records[0]!.events.map((e) => [e.what, e.units])).toEqual([['Mooncocoon', ['c']]])
    // Spent: the next killing blow downs.
    party.takeDamage('d', 500, 'enemy')
    expect(party.get('d').downed).toBe(true)
  })
})

describe('Firewall (Silver Wolf LV.999\'s McAwolfee 999), with enemy Imprisonment drawn (random.allyCc)', () => {
  const veilOnce = (o: { spd?: number, key?: string, target?: EnemyAttack['target'] } = {}) =>
    boss([atk('veil', { target: o.target ?? 'single', allyImprison: imprison() }), quiet('q1'), quiet('q2'), quiet('q3'), quiet('q4')], o)
  const mc = { random: { seed: 1, allyCc: true } }

  it('the first Imprisonment lands (delay and all); the insert after the attack frees the ally (READING FW-C): no lost turn', () => {
    // Boss at 80 Imprisons 'a' (due at 100): +50 AV -> 150. Without Firewall that turn is lost (next at 250); with it, played at 150.
    const s = setup([member('a', 100)], [[veilOnce()]], mc)
    expect(play(s).acts.slice(0, 2)).toEqual(['250 a', '350 a'])
    const { acts, result, battle } = play({ ...s, globalPassives: [FIREWALL] })
    expect(acts.slice(0, 2)).toEqual(['150 a', '250 a'])
    expect(result.allyCrowdControl).toEqual({ landed: 1, blocked: 0, resisted: 0, dispelled: 1 })
    expect(result.globalPassives![0]!.events.map((e) => [e.what, e.units, Math.round(e.at)])).toEqual([['Firewall', ['a'], 80], ['Firewall freed', ['a'], 80]])
    expect(battle.timeline.modifiers.has('a', `${FIREWALL_MODIFIER}.150602`)).toBe(false)
  })

  it('a second enemy\'s Imprisonment before the ally\'s turn is blocked, for every ally', () => {
    // b1 (SPD 125) AoE at 80 Imprisons a and b; the insert frees both and gives both Firewall; b2 (SPD 120) AoE at 83.3 is blocked twice.
    const two = [veilOnce({ key: 'b1', target: 'aoe' }), veilOnce({ key: 'b2', spd: 120, target: 'aoe' })]
    const s = setup([member('a', 100), member('b', 90)], [two], mc)
    const without = play(s)
    expect(without.result.allyCrowdControl).toEqual({ landed: 2, blocked: 0, resisted: 0, dispelled: 0 })
    const { result, acts } = play({ ...s, globalPassives: [FIREWALL] })
    expect(result.allyCrowdControl).toEqual({ landed: 2, blocked: 2, resisted: 0, dispelled: 2 })
    // Half a gauge each: a 100 + 50 = 150, b (SPD 90) 111.1 + 55.6 = 166.7; both played.
    expect(acts.slice(0, 2)).toEqual(['150 a', '166.7 b'])
  })

  // With a kit's crowd-control guard (`Battle.addCrowdControlGuard`, Aventurine's Fortified Wager; integration acct-integration
  // 2026-12-11). A resisted Imprisonment never lands, so it does not trigger Firewall; an ally holding Firewall is immune before its
  // guard is asked, so the guard's cooldown is not spent.
  it('a crowd-control guard that resists: nothing lands, Firewall is not triggered, no delay', () => {
    // Boss at 80 would Imprison 'a' (due at 100); the guard resists, so 'a' plays at 100 and 200, and Firewall stays unspent.
    const battle = new Battle({ ...setup([member('a', 100)], [[veilOnce()]], mc), globalPassives: [FIREWALL] })
    battle.addCrowdControlGuard('a', 'test', () => true)
    const acts: string[] = []
    battle.timeline.bus.on('actionUsed', (e) => acts.push(`${Math.round(battle.timeline.now * 10) / 10} ${e.actor}`))
    const result = battle.run()
    expect(acts.slice(0, 2)).toEqual(['100 a', '200 a'])
    expect(result.allyCrowdControl).toEqual({ landed: 0, blocked: 0, resisted: 1, dispelled: 0 })
    expect(battle.allyCrowdControlResisted).toBe(1)
    expect(result.globalPassives![0]!.events).toEqual([])
  })

  it('Firewall\'s immunity is asked before a crowd-control guard: the guard is not asked while Firewall holds', () => {
    // As above (b1 at 80, b2 at 83.3, both AoE). a's guard lets the first land (a cooldown, say) and would resist any later one.
    // b1's lands on a and b and triggers Firewall; b2's is blocked by Firewall on both, so a's guard is asked once, never resists.
    const two = [veilOnce({ key: 'b1', target: 'aoe' }), veilOnce({ key: 'b2', spd: 120, target: 'aoe' })]
    const battle = new Battle({ ...setup([member('a', 100), member('b', 90)], [two], mc), globalPassives: [FIREWALL] })
    const asked: number[] = []
    battle.addCrowdControlGuard('a', 'test', () => {
      asked.push(Math.round(battle.timeline.now * 10) / 10)
      return asked.length > 1
    })
    const result = battle.run()
    expect(asked).toEqual([80])
    expect(result.allyCrowdControl).toEqual({ landed: 2, blocked: 2, resisted: 0, dispelled: 2 })
    expect(battle.allyCrowdControlResisted).toBe(0)
  })

  it('a Crowd Control on a memosprite triggers it too (Mem in the recording): Mem is freed, the delay stays', () => {
    // The kernel gives the character Effect RES 1 (never Imprisoned); a memosprite counts Effect RES 0. The boss's AoE at 80 Imprisons
    // only the memosprite (SPD 50, due at 200): +100 AV -> 300, played there (freed); without Firewall that turn is lost (4 cycles: none).
    const resOne: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 0, scaling: 1 }] }, { ...ZERO_STATS, RES: 1 }) }
    const s = setup([member('a', 100)], [[veilOnce({ target: 'aoe' })]], { ...mc, kernel: resOne })
    const memoTurns = (passives: BattleSetup['globalPassives']): { at: string[], result: ReturnType<Battle['run']> } => {
      const battle = new Battle({ ...s, ...(passives !== undefined && { globalPassives: passives }) })
      const at: string[] = []
      battle.addMemosprite({ id: 'a.mem', owner: 'a', name: 'mem', maxHp: 1e9, baseAggro: 4, baseSpd: 50, targetable: true, takeTurn: () => at.push(`${Math.round(battle.timeline.now)}`) })
      return { at, result: battle.run() }
    }
    expect(memoTurns(undefined).at).toEqual([])
    const { at, result } = memoTurns([FIREWALL])
    expect(at).toEqual(['300'])
    expect(result.allyCrowdControl).toEqual({ landed: 1, blocked: 0, resisted: 0, dispelled: 1 })
    expect(result.globalPassives![0]!.events.map((e) => [e.what, e.units])).toEqual([['Firewall', ['a', 'a.mem']], ['Firewall freed', ['a.mem']]])
  })

  it('a second hit of the same enemy action still lands (the insert comes after the action)', () => {
    // One AoE Imprisons a and b in one action: both land, then one insert frees both.
    const s = setup([member('a', 100), member('b', 90)], [[veilOnce({ target: 'aoe' })]], { ...mc, globalPassives: [FIREWALL] })
    const { result } = play(s)
    expect(result.allyCrowdControl).toEqual({ landed: 2, blocked: 0, resisted: 0, dispelled: 2 })
    expect(result.globalPassives![0]!.events.filter((e) => e.what === 'Firewall')).toHaveLength(1)
  })

  it('Firewall lasts to the end of each holder\'s next own turn; later Crowd Control in the wave lands (once per wave)', () => {
    // Boss Imprisons at 80 and again at 160: a's Firewall (from 80) ended with its turn at 150, the passive is spent: it lands.
    const again = boss([atk('veil', { allyImprison: imprison() }), atk('veil2', { allyImprison: imprison() }), quiet('q2'), quiet('q3'), quiet('q4')])
    const { result, acts } = play({ ...setup([member('a', 100)], [[again]], mc), globalPassives: [FIREWALL] })
    expect(result.allyCrowdControl).toEqual({ landed: 2, blocked: 0, resisted: 0, dispelled: 1 })
    expect(result.globalPassives![0]!.events.filter((e) => e.what === 'Firewall')).toHaveLength(1)
    // 150 played; the second (at 160) delays 'a' (due 250) to 300, and that turn is lost: next at 400.
    expect(acts.slice(0, 2)).toEqual(['150 a', '400 a'])
  })

  it('the expected-value run and a Monte Carlo run without allyCc: Firewall never triggers', () => {
    const s = setup([member('a', 100)], [[veilOnce()]], { globalPassives: [FIREWALL] })
    const ev = play(s)
    expect(ev.acts[0]).toBe('100 a')
    expect(ev.result.globalPassives![0]!.events).toEqual([])
    expect(ev.result.allyCrowdControl).toBeUndefined()
    expect(play({ ...s, random: { seed: 1, allyTargets: true } }).result.globalPassives![0]!.events).toEqual([])
  })

  it('a blocked draw is still made: the seed\'s other draws do not move', () => {
    const two = [veilOnce({ key: 'b1', target: 'aoe' }), veilOnce({ key: 'b2', spd: 120, target: 'aoe' })]
    const s = setup([member('a', 100), member('b', 90)], [two], { random: { seed: 7, allyCc: true }, globalPassives: [FIREWALL] })
    const draws: number[] = []
    const battle = new Battle(s)
    const random = (battle as unknown as { random: { uniform(): number } }).random
    const uniform = random.uniform.bind(random)
    random.uniform = () => {
      const x = uniform()
      draws.push(x)
      return x
    }
    battle.run()
    expect(draws).toHaveLength(4)
  })
})

describe('Firewall, the effect alone', () => {
  it('the insert does nothing (and is not spent) when no ally is Crowd Controlled any more (ActivePredicate)', () => {
    const { h, cc, timeline } = host([{ id: 'c' }])
    const gp = new GlobalPassives(h, [FIREWALL])
    gp.crowdControlLanded('c')
    expect(gp.records[0]!.events).toEqual([])
    cc.add('c')
    gp.crowdControlLanded('c')
    expect(gp.records[0]!.events.map((e) => e.what)).toEqual(['Firewall', 'Firewall freed'])
    expect(gp.blocks('c')).toBe(true)
    expect(timeline.modifiers.get('c', `${FIREWALL_MODIFIER}.150602`)?.duration).toMatchObject({ turns: 1, tick: 'turnEnd' })
  })

  it('memosprites get it too (AllLightTeam); spent until the next wave, then again', () => {
    const { h, cc, timeline } = host([{ id: 'c' }, { id: 'm', kind: 'memosprite' }])
    const gp = new GlobalPassives(h, [FIREWALL])
    cc.add('c')
    gp.crowdControlLanded('c')
    expect([gp.blocks('c'), gp.blocks('m')]).toEqual([true, true])
    timeline.modifiers.remove('c', `${FIREWALL_MODIFIER}.150602`)
    cc.add('c')
    gp.crowdControlLanded('c')
    expect(gp.records[0]!.events.filter((e) => e.what === 'Firewall')).toHaveLength(1)
    timeline.bus.emit('waveStarted', { wave: 2, enemies: [], at: 0 })
    gp.crowdControlLanded('c')
    expect(gp.records[0]!.events.filter((e) => e.what === 'Firewall')).toHaveLength(2)
  })
})

describe('Mooncocoon in the death-risk replay', () => {
  const unit = (id: string, hp = 10) => ({ unit: id, kind: 'character' as const, maxHp: hp, hp })
  const hitAll = (at: number, main: number, target: EnemyAttack['target'] = 'single', ids = ['a']): TraceAttack => ({
    type: 'attack', at, cycle: 1, wave: 1, enemy: 'e', enemyName: 'e', attack: 'x', target, hits: 1,
    allies: ids.map((id) => ({ unit: id, aggro: 1, main, adjacent: 0, mainExtra: 0, redirects: [] } as unknown as TraceAttack['allies'][number])),
  })
  const MC = { hp: 1, downAtTurn: 2, memosprites: false, guard: 'global.140703.mooncocoon' }
  const run = (trace: DeathRiskTrace) => simulateDeathRisk(trace, { trials: 50, seed: 1 })

  it('the recorder keeps the run\'s Mooncocoon and the turn starts; the replay downs at the second turn, not at the blow', () => {
    // The engine run of the first Mooncocoon test (killed at 80, downed at 200), recorded: no "guard not replayed" note.
    const battle = new Battle({ ...setup([member('a', 100, { hp: 10 })], [[boss([atk('kill', { multiplier: 50 }), quiet('q1'), quiet('q2'), quiet('q3'), quiet('q4')])]]), globalPassives: [MOONCOCOON] })
    const recorder = new DeathRiskRecorder(battle)
    battle.run()
    const trace = recorder.trace()
    expect(trace.mooncocoon).toEqual({ hp: 1, downAtTurn: 2, memosprites: false, guard: 'global.140703.mooncocoon' })
    expect(trace.notes).toEqual([])
    expect(trace.steps.filter((s) => s.type === 'turn').map((s) => [s.unit, Math.round(s.at)])).toEqual([['a', 100], ['a', 200]])
    const r = simulateDeathRisk(trace, { trials: 20, seed: 1 })
    expect(r.downs).toEqual([expect.objectContaining({ unit: 'a', p: 1, at: 200, attack: 'mooncocoon' })])
    // Without the passive the recorder adds no turn steps.
    const plainRun = new Battle(setup([member('a', 100, { hp: 10 })], [[killOnce()]]))
    const plainRecorder = new DeathRiskRecorder(plainRun)
    plainRun.run()
    expect(plainRecorder.trace().steps.some((s) => s.type === 'turn')).toBe(false)
    expect(plainRecorder.trace().mooncocoon).toBeUndefined()
  })

  it('held at 1 HP by the killing blow, downed at its second turn start', () => {
    const steps: DeathRiskTrace['steps'] = [hitAll(80, 20), { type: 'turn', at: 100, unit: 'a' }, { type: 'turn', at: 200, unit: 'a' }]
    expect(run({ units: [unit('a')], steps, notes: [] }).downs).toEqual([expect.objectContaining({ unit: 'a', step: 0, p: 1 })])
    const r = run({ units: [unit('a')], steps, notes: [], mooncocoon: MC })
    expect(r.downs).toEqual([expect.objectContaining({ unit: 'a', step: 2, p: 1, attack: 'mooncocoon' })])
    expect(r.units[0]!.meanLowestHp).toBe(0)
  })

  it('a heal or a new Shield after the step saves it; once per trial; both allies of one AoE', () => {
    const healed: DeathRiskTrace['steps'] = [hitAll(80, 20), { type: 'heal', at: 90, unit: 'a', amount: 3, maxHp: 10 }, { type: 'turn', at: 100, unit: 'a' }, { type: 'turn', at: 200, unit: 'a' }]
    expect(run({ units: [unit('a')], steps: healed, notes: [], mooncocoon: MC }).noneDowned.p).toBe(1)
    const shielded: DeathRiskTrace['steps'] = [hitAll(80, 20), { type: 'shield', at: 90, unit: 'a', key: 's', amount: 5 }, { type: 'turn', at: 100, unit: 'a' }, { type: 'turn', at: 200, unit: 'a' }]
    expect(run({ units: [unit('a')], steps: shielded, notes: [], mooncocoon: MC }).noneDowned.p).toBe(1)
    const again = [...healed, hitAll(250, 20)]
    expect(run({ units: [unit('a')], steps: again, notes: [], mooncocoon: MC }).downs).toEqual([expect.objectContaining({ unit: 'a', step: 4, p: 1 })])
    const aoe: DeathRiskTrace['steps'] = [hitAll(80, 20, 'aoe', ['a', 'b']), { type: 'turn', at: 90, unit: 'b' }, { type: 'heal', at: 95, unit: 'a', amount: 3, maxHp: 10 }]
    const r = run({ units: [unit('a'), unit('b')], steps: aoe, notes: [], mooncocoon: { ...MC, downAtTurn: 1 } })
    expect(r.units.map((u) => [u.unit, u.pDowned])).toEqual([['a', 0], ['b', 1]])
  })
})

// ---------------------------------------------------------------- Aha Instant Incoming (Aeon Aha, kit-aha 2026-12-11)

describe("Aha Instant Incoming (Aeon Aha's global passive): Aha's base SPD becomes her BaseSpeed", () => {
  const AHA = active('1511')
  const ahaMember = (spd: number): MemberSetup => ({ ...member('aha', spd), kit: { ...plain(), characterId: '1511', path: 'Elation' } })
  const quietBoss = () => boss([quiet('q1')], { spd: 1 })

  it('owned, not in the team: base SPD 94 (reading.base_spd) instead of 80; no Elation character, so that is all of it', () => {
    const without = new Battle(setup([member('a', 100)], [[quietBoss()]]))
    expect([without.elation.ahaBaseSpd(), without.elation.ahaSpd()]).toEqual([80, 80])
    const on = new Battle(setup([member('a', 100)], [[quietBoss()]], { globalPassives: [AHA] }))
    expect([on.elation.ahaBaseSpd(), on.elation.ahaSpd()]).toEqual([94, 94])
  })

  it("fielded: her member's base SPD (character + light cone: 94 + 12 = 106), plus her share as the fastest Elation character", () => {
    const b = new Battle(setup([ahaMember(106)], [[quietBoss()]], { globalPassives: [{ ...AHA, why: 'team' }] }))
    expect(b.elation.ahaBaseSpd()).toBe(106)
    // 106 + 106 / 5 (the fastest Elation character's share).
    expect(b.elation.ahaSpd()).toBeCloseTo(127.2, 9)
  })

  it('never below the event\'s own 80 (max(BaseSpeed - 80, 0))', () => {
    const b = new Battle(setup([ahaMember(70)], [[quietBoss()]], { globalPassives: [{ ...AHA, why: 'team' }] }))
    expect(b.elation.ahaBaseSpd()).toBe(80)
  })

  it('is logged once at battle start, with where the BaseSpeed came from', () => {
    const { result } = play(setup([member('a', 100)], [[quietBoss()]], { globalPassives: [AHA], cycles: 1 }))
    expect(result.globalPassives![0]!.events.map((e) => e.what)).toEqual([
      "Aha's base SPD 94 (Aeon ★ Aha's BaseSpeed 94, owned, not in the team, no light cone in the account export: reading AA-GP)",
    ])
  })

  const echo = { id: '23065', name: 'Upon the First Echo of "Aha"', superimposition: 1 }
  it('owned, not in the team, wearing a light cone in the export: her BaseSpeed with it (106 with 23065 S1), named in the log', () => {
    const owned = { ...AHA, owner: { baseSpd: 106, lightCone: echo } }
    const b = new Battle(setup([member('a', 100)], [[quietBoss()]], { globalPassives: [owned] }))
    expect([b.elation.ahaBaseSpd(), b.elation.ahaSpd()]).toEqual([106, 106])
    const { result } = play(setup([member('a', 100)], [[quietBoss()]], { globalPassives: [owned], cycles: 1 }))
    expect(result.globalPassives![0]!.events.map((e) => e.what)).toEqual([
      "Aha's base SPD 106 (Aeon ★ Aha's BaseSpeed 106, owned, not in the team, wearing Upon the First Echo of \"Aha\" S1 (23065) in the account export: reading AA-GP)",
    ])
  })

  it('fielded: the member\'s own base SPD wins over an owner build (one character, one build)', () => {
    const b = new Battle(setup([ahaMember(100)], [[quietBoss()]], { globalPassives: [{ ...AHA, why: 'team', owner: { baseSpd: 106, lightCone: echo } }] }))
    expect(b.elation.ahaBaseSpd()).toBe(100)
  })

  it('an owner base SPD that is not a finite number > 0 stops the battle (fail fast)', () => {
    for (const bad of [Number.NaN, 0, -5]) {
      expect(() => new Battle(setup([member('a', 100)], [[quietBoss()]], { globalPassives: [{ ...AHA, owner: { baseSpd: bad, lightCone: echo } }] }))).toThrow(/BaseSpeed must be a finite number > 0/)
    }
  })

  it('a base SPD that is not a finite number stops the battle when read (fail fast)', () => {
    const b = new Battle(setup([member('a', 100)], [[quietBoss()]]))
    b.elation.setAhaBaseSpd(() => Number.NaN)
    expect(() => b.elation.ahaSpd()).toThrow(/finite number/)
  })
})
