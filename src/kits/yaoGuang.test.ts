import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import { AHA_ID } from '../battle/elation'
import type { Path } from '../battle/party'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, HitResult } from '../kernel/types'
import { LevelView } from '../levels/levels'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import { E2_SPD_MODIFIER, fixedPunchlineOf, ULT_RES_PEN_MODIFIER, WOES_WHISPER, YaoGuang, yaoGuangScalings, ZONE_MODIFIER } from './yaoGuang'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const YG = '1502'
/** Her Elation before her Zone in the fake kernel; with `skillZoneActive` the kernel reports 1.2 times it (Fribbels' conversion). */
const YG_ELATION = 0.5

/**
 * A fake kernel. Prices per 100%:
 * - Yao Guang: BASIC hit 0 1,000; ELATION_SKILL hit 0 100 + `punchlineStacks`.
 * - Others: BASIC 1,000, SKILL 2,000, FUA 3,000, ELATION_SKILL 100 + `punchlineStacks`.
 * - Appended hits, as Fribbels' actionModifiers append them (the attacker's own first, then the teammates' in request order), to
 *   every ability but FUA: Yao Guang's Great Boon while her `certifiedBanger` switch is on (as attacker: `certifiedBangerStacks`; as
 *   teammate: `teammateCertifiedBangerStacks`), 0.2 at 1,000 + that count per 100%; and an "appender" teammate's own hit (7 damage).
 */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const c = request.attacker.characterConditionals ?? {}
      const yg = request.attacker.characterId === YG
      const p = Number(c.punchlineStacks ?? 0)
      const boon = (cb: number): HitResult => ({ damage: (1000 + cb) * 0.2, scaling: 0.2 })
      const appended: HitResult[] = []
      if (yg && c.certifiedBanger === true) appended.push(boon(Number(c.certifiedBangerStacks)))
      for (const t of request.teammates) {
        const tc = t.characterConditionals ?? {}
        if (t.characterId === YG && tc.certifiedBanger === true) appended.push(boon(Number(tc.teammateCertifiedBangerStacks)))
        if (t.characterId === 'appender' && tc.proc === true) appended.push({ damage: 7, scaling: 1 })
      }
      const own: Record<string, HitResult[]> = yg
        ? { BASIC: [{ damage: 900, scaling: 0.9 }], ELATION_SKILL: [{ damage: 100 + p, scaling: 1 }] }
        : { BASIC: [{ damage: 1000, scaling: 1 }], SKILL: [{ damage: 2000, scaling: 1 }], ELATION_SKILL: [{ damage: 100 + p, scaling: 1 }] }
      const hits: Record<string, HitResult[]> = { BREAK: [{ damage: 0 }] }
      for (const [ability, list] of Object.entries(own)) hits[ability] = [...list, ...appended]
      if (!yg) hits.FUA = [{ damage: 3000, scaling: 1 }]
      const elation = yg ? YG_ELATION * (c.skillZoneActive === true ? 1.2 : 1) : 0.3
      return fakeResult(hits, { ...ZERO_STATS, elation })
    },
  }
}

/** A teammate: Basic ATK (single), `blast` (Basic ATK on 3), Skill (1 Skill Point, attacks), `buff` (1 Skill Point, no attack), `fua`. */
const makeAlly = (path: Path, proc = false): Kit => ({
  characterId: 'ally',
  path,
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => {
    const key = self.key
    if (path === 'Elation') {
      battle.elation.registerElationSkill(key, {
        use: () => battle.attack({ attacker: key, ability: 'ELATION_SKILL', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] }),
      })
    }
    const attack = (ability: string, shape: 'single' | 'blast' = 'single') =>
      battle.attack({ attacker: key, ability, parts: [shape === 'blast' ? { shape, scaling: 1, adjacent: 1, hit: 0 } : { shape, scaling: 1, hit: 0 }] })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(key, 'basic', 'basic', () => attack('BASIC')) },
        blast: { kind: 'basic', canUse: () => true, use: () => battle.performAction(key, 'blast', 'basic', () => attack('BASIC', 'blast')) },
        skill: {
          kind: 'skill',
          canUse: () => true,
          use: () => battle.performAction(key, 'skill', 'skill', () => {
            battle.spendSkillPoints(1)
            attack('SKILL')
          }),
        },
        buff: { kind: 'skill', canUse: () => true, use: () => battle.performAction(key, 'buff', 'skill', () => battle.spendSkillPoints(1)) },
        fua: { kind: 'basic', canUse: () => true, use: () => battle.performAction(key, 'fua', 'followUp', () => attack('FUA')) },
        additional: {
          kind: 'skill',
          canUse: () => true,
          use: () => battle.performAction(key, 'additional', 'skill', () =>
            battle.attack({ attacker: key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, additional: true }] })),
        },
      },
      attackerState: () => ({ characterConditionals: { punchlineStacks: battle.elation.punchlineTakenIntoAccount() } }),
      teammateState: () => (proc ? { characterConditionals: { proc: true } } : {}),
    }
  },
})

const yaoGuang = (eidolon = 1, levels?: LevelView, baseSpd = 100): MemberSetup => ({
  key: 'yg',
  kit: YaoGuang,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd },
  kernel: { unit: { characterId: YG, lightConeId: '23054', eidolon, superimposition: 1 }, build: noBuild },
  ...(levels && { levels }),
})
const ally = (key: string, path: Path = 'Harmony', proc = false, baseSpd = 90): MemberSetup => ({
  key,
  kit: makeAlly(path, proc),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd },
  kernel: { unit: { characterId: proc ? 'appender' : key, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})
const locked = (...off: (1 | 2 | 3)[]) =>
  new LevelView(undefined, { abilities: {}, majorTraces: [1, 2, 3].map((n) => !off.includes(n as 1 | 2 | 3)), minorTraces: [], source: 'scenario', abilityVersion: 0 }, 0)

function setup(options: { eidolon?: number, enemies?: number, members?: MemberSetup[], skillPoints?: number, levels?: LevelView, policy?: Rule[], extra?: Partial<BattleSetup>, ygSpd?: number } = {}) {
  const requests: DamageRequest[] = []
  const members = options.members ?? [yaoGuang(options.eidolon ?? 1, options.levels, options.ygSpd), ally('a')]
  const battle = new Battle({
    members,
    policy: options.policy ?? members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: options.skillPoints ?? 3, techniques: false },
    kernel: makeKernel(requests),
    ...options.extra,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (d) => actions.push(d))
  const self = battle.member('yg').instance
  const q = (name: string) => self.quantities![name]!()
  const act = (key: string) => battle.member(key).instance.actions
  const step = () => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
  return { battle, requests, dealt, actions, act, q, step, self }
}

const total = (dealt: EngineEvents['damageDealt'][], filter: (d: EngineEvents['damageDealt']) => boolean = () => true) =>
  dealt.filter(filter).reduce((sum, d) => sum + d.damage, 0)
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 9)
const lastFor = (requests: DamageRequest[], key: string) => [...requests].reverse().find((r) => r.attacker.characterId === key)!
const ygAsTeammate = (request: DamageRequest) => request.teammates.find((t) => t.characterId === YG)!.characterConditionals!

describe('scalings', () => {
  it('E0 / E3 / E5 / E6 numbers', () => {
    expect(yaoGuangScalings(0)).toEqual({ basic: 0.9, basicAdjacent: 0.3, zoneShare: 0.2, ultResPen: 0.2, greatBoon: 0.2, elationAoe: 1, elationInstance: 0.2 })
    expect(yaoGuangScalings(3)).toMatchObject({ basic: 0.99, basicAdjacent: 0.33, zoneShare: 0.22, ultResPen: 0.2, greatBoon: 0.2, elationAoe: 1.05, elationInstance: 0.21 })
    expect(yaoGuangScalings(5)).toMatchObject({ basic: 0.99, ultResPen: 0.22, greatBoon: 0.22, elationAoe: 1.1, elationInstance: 0.22 })
    expect(yaoGuangScalings(6)).toMatchObject({ elationAoe: 2.2, elationInstance: 0.44 })
    expect(fixedPunchlineOf(0)).toBe(20)
    expect(fixedPunchlineOf(1)).toBe(40)
  })
})

describe('Basic ATK', () => {
  it('90% / 30% blast, +1 Skill Point, +30 energy, toughness 30 / 15, then 3 Punchline', () => {
    const { battle, act, dealt, actions } = setup({ enemies: 3 })
    act('yg').basic!.use()
    const [left, right] = battle.adjacentEnemies(battle.primary)
    close(total(dealt, (d) => d.enemy === battle.primary), 900)
    close(total(dealt, (d) => d.enemy === left), 300)
    close(total(dealt, (d) => d.enemy === right), 300)
    expect(battle.skillPoints).toBe(4)
    expect(battle.party.get('yg').energy).toBe(30)
    expect(battle.elation.punchline).toBe(3)
    expect(battle.enemies.toughness(battle.primary)).toBe(profile.toughness - 30)
    expect(battle.enemies.toughness(left!)).toBe(profile.toughness - 15)
    expect(actions.map((a) => [a.actor, a.kind])).toEqual([['yg', 'basic']])
  })
})

describe('Skill and the Zone', () => {
  it('-1 Skill Point, +30 energy, a 3-turn Zone counted at her turn starts, 3 Punchline; no damage', () => {
    const { battle, act, dealt, q } = setup()
    act('yg').skill!.use()
    expect(battle.skillPoints).toBe(2)
    expect(battle.party.get('yg').energy).toBe(30)
    expect(battle.elation.punchline).toBe(3)
    expect(q('zone_active')).toBe(true)
    const zone = battle.timeline.modifiers.get('yg', ZONE_MODIFIER)!
    expect(zone.duration).toMatchObject({ turns: 3, tick: 'turnStart', clock: 'yg' })
    expect(dealt).toEqual([])
  })

  it('needs a Skill Point', () => {
    const { act } = setup({ skillPoints: 0 })
    expect(act('yg').skill!.canUse()).toBe(false)
  })

  it('in a battle, recast when the Zone is gone: Skill, Basic ATK, Basic ATK, Skill, ...', () => {
    const policy: Rule[] = [
      { unit: 'yg', use: 'skill', when: [{ what: 'yg.zone_active', is: false }] },
      { unit: 'yg', use: 'basic', when: [] },
      { unit: 'a', use: 'basic', when: [] },
    ]
    const { battle, actions } = setup({ policy, ygSpd: 300, extra: { cycles: 2 } })
    battle.run()
    const mine = actions.filter((a) => a.actor === 'yg' && a.kind !== 'elationSkill').map((a) => a.action)
    expect(mine.slice(0, 7)).toEqual(['skill', 'basic', 'basic', 'skill', 'basic', 'basic', 'skill'])
  })

  it('teammates get skillZoneActive and her Elation before the Zone (the kernel reports 1.2 times it with the Zone)', () => {
    const { act, requests, self } = setup()
    self.onBattleStart!({ techniques: false }) // her Elation is read from the kernel at battle start (and at every action)
    act('a').basic!.use()
    expect(ygAsTeammate(lastFor(requests, 'a'))).toMatchObject({ skillZoneActive: false, teammateElationValue: YG_ELATION })
    act('yg').skill!.use()
    act('a').basic!.use()
    const told = ygAsTeammate(lastFor(requests, 'a'))
    expect(told.skillZoneActive).toBe(true)
    close(Number(told.teammateElationValue), YG_ELATION)
    expect(lastFor(requests, YG).attacker.characterConditionals).toMatchObject({ skillZoneActive: true })
  })

  it('E2: every ally SPD +12% while the Zone lasts, clocked on her turns; not before E2', () => {
    const e2 = setup({ eidolon: 2 })
    e2.act('yg').skill!.use()
    for (const key of ['yg', 'a']) {
      const m = e2.battle.timeline.modifiers.get(key, E2_SPD_MODIFIER)!
      expect(m.spdPct).toBe(0.12)
      expect(m.duration).toMatchObject({ turns: 3, tick: 'turnStart', clock: 'yg' })
    }
    const e1 = setup({ eidolon: 1 })
    e1.act('yg').skill!.use()
    expect(e1.battle.timeline.modifiers.has('a', E2_SPD_MODIFIER)).toBe(false)
  })

  it('technique: at battle start the Zone, the Skill\'s 30 energy and 3 Punchline, with no Skill Point', () => {
    const { battle, self, q } = setup()
    self.onBattleStart!({ techniques: true })
    expect(q('zone_active')).toBe(true)
    expect(battle.party.get('yg').energy).toBe(30)
    expect(battle.elation.punchline).toBe(3)
    expect(battle.skillPoints).toBe(3)
  })
})

describe('Ultimate', () => {
  it('costs 180, +5 energy, 5 Punchline, RES PEN for 3 turns on every ally, and an Aha extra turn with 40 (E1) Punchline', () => {
    const { battle, act, requests, step, actions } = setup({ members: [yaoGuang(1), ally('a', 'Elation')] })
    battle.party.setEnergy('yg', 180)
    expect(act('yg').ultimate!.canUse()).toBe(true)
    act('yg').ultimate!.use()
    expect(battle.party.get('yg').energy).toBe(5)
    expect(battle.elation.punchline).toBe(5)
    for (const key of ['yg', 'a']) {
      expect(battle.timeline.modifiers.get(key, ULT_RES_PEN_MODIFIER)!.duration).toMatchObject({ turns: 3, tick: 'turnEnd' })
    }
    const started: EngineEvents['ahaInstantStarted'][] = []
    battle.timeline.bus.on('ahaInstantStarted', (s) => started.push(s))
    step()
    expect(started).toHaveLength(1)
    expect(started[0]).toMatchObject({ kind: 'extra', fixedPunchline: 40, source: 'yg', participants: ['yg', 'a'] })
    // Both Elation Skills priced with 40 and with her switch on (as attacker and as teammate).
    const mine = lastFor(requests, YG)
    expect(mine.attacker.characterConditionals).toMatchObject({ punchlineStacks: 40, yaoguangAhaInstant: true, ultResPenBuff: true })
    const theirs = requests.filter((r) => r.attacker.characterId === 'a').at(-1)!
    expect(theirs.attacker.characterConditionals).toMatchObject({ punchlineStacks: 40 })
    expect(ygAsTeammate(theirs)).toMatchObject({ yaoguangAhaInstant: true, ultResPenBuff: true })
    // The pool is not consumed; Aha's refill (+1 per Elation character) comes after every Aha action.
    expect(battle.elation.punchline).toBe(5 + 2)
    expect(actions.filter((a) => a.kind === 'elationSkill').map((a) => a.actor)).toEqual(['yg', 'a'])
    // After the extra turn the switch is off again.
    act('a').basic!.use()
    expect(ygAsTeammate(lastFor(requests, 'a')).yaoguangAhaInstant).toBe(false)
  })

  it('E0: the extra turn takes 20 into account', () => {
    const { battle, act, step } = setup({ eidolon: 0 })
    battle.party.setEnergy('yg', 180)
    act('yg').ultimate!.use()
    const started: EngineEvents['ahaInstantStarted'][] = []
    battle.timeline.bus.on('ahaInstantStarted', (s) => started.push(s))
    step()
    expect(started[0]).toMatchObject({ fixedPunchline: 20, source: 'yg' })
  })

  it('needs 180 energy; is not an attack', () => {
    const { battle, act, dealt } = setup()
    battle.party.setEnergy('yg', 179)
    expect(act('yg').ultimate!.canUse()).toBe(false)
    battle.party.setEnergy('yg', 180)
    battle.elation.grantCertifiedBanger('yg', 20)
    act('yg').ultimate!.use()
    expect(dealt).toEqual([])
  })

  it('RES PEN is read per attacker: an ally that has it, and not one whose 3 turns have ended', () => {
    const { battle, act, requests } = setup()
    battle.party.setEnergy('yg', 180)
    act('yg').ultimate!.use()
    act('a').basic!.use()
    expect(ygAsTeammate(lastFor(requests, 'a')).ultResPenBuff).toBe(true)
    battle.timeline.modifiers.remove('a', ULT_RES_PEN_MODIFIER)
    act('a').basic!.use()
    expect(ygAsTeammate(lastFor(requests, 'a')).ultResPenBuff).toBe(false)
  })
})

describe('Elation Skill', () => {
  it("Woe's Whisper on all enemies first, then 100% to all and 5 x 20% at random, priced with the pool; +5 energy, +1 Skill Point", () => {
    const { battle, dealt, requests, step } = setup({ enemies: 3, members: [yaoGuang(1)], skillPoints: 2 })
    battle.elation.gainPunchline(30)
    battle.timeline.advance(AHA_ID, 1)
    step()
    close(total(dealt, (d) => d.ability === 'ELATION_SKILL'), (100 + 30) * (3 * 1 + 5 * 0.2))
    for (const enemy of battle.enemies.ids) {
      expect(battle.timeline.modifiers.get(enemy, WOES_WHISPER)!.duration).toMatchObject({ turns: 3, tick: 'turnEnd' })
    }
    expect(lastFor(requests, YG).attacker.characterConditionals).toMatchObject({ woesWhisperVulnerability: true, punchlineStacks: 30 })
    expect(battle.party.get('yg').energy).toBe(5)
    expect(battle.skillPoints).toBe(3)
    // Toughness: 60 to all, and 5 x 15 spread over 3.
    expect(battle.enemies.toughness(battle.primary)).toBeCloseTo(profile.toughness - 60 - (5 * 15) / 3, 9)
  })

  it("Woe's Whisper is registered per enemy for hits no kit prices (Truce, Laughter): 16% where it is, 0 elsewhere (ledger 221)", () => {
    const { battle } = setup({ enemies: 3 })
    const other = battle.enemies.ids.find((id) => id !== battle.primary)!
    expect(battle.enemyDebuffs(battle.primary).vulnerability).toBe(0)
    battle.applyDebuff({ id: WOES_WHISPER, target: battle.primary, source: 'yg', duration: { turns: 3, tick: 'turnEnd' } })
    expect(battle.enemyDebuffs(battle.primary).vulnerability).toBeCloseTo(0.16, 12)
    expect(battle.enemyDebuffs(other).vulnerability).toBe(0)
  })

  it("Woe's Whisper is read per enemy for a teammate's price", () => {
    const { battle, act, requests } = setup({ enemies: 3 })
    battle.applyDebuff({ id: WOES_WHISPER, target: battle.primary, source: 'yg', duration: { turns: 3, tick: 'turnEnd' } })
    act('a').basic!.use()
    expect(ygAsTeammate(lastFor(requests, 'a')).woesWhisperVulnerability).toBe(true)
    const other = battle.enemies.ids.find((id) => id !== battle.primary)!
    const state = battle.member('yg').instance.teammateState(battle.member('a'), other)
    expect(state.characterConditionals!.woesWhisperVulnerability).toBe(false)
  })

  it('Poised and Sated locked: no Skill Point, and the kernel\'s CRIT DMG +60% is taken back out', () => {
    const { battle, step, requests } = setup({ members: [yaoGuang(1, locked(2))], skillPoints: 2 })
    battle.elation.gainPunchline(10)
    battle.timeline.advance(AHA_ID, 1)
    step()
    expect(battle.skillPoints).toBe(2)
    expect(lastFor(requests, YG).injectedBuffs).toEqual([expect.objectContaining({ stat: 'CRIT_DMG', value: -0.6, target: 'self' })])
  })
})

describe('Certified Banger (Felicity Ensemble)', () => {
  it('every state she gains lasts 3 turns (2 + 1), the battle-start one included; 2 with the trace locked', () => {
    const on = setup({ members: [yaoGuang(1), ally('a', 'Elation')] })
    on.battle.elation.onBattleStart()
    const turns = (b: Battle, key: string) => b.timeline.modifiers.on(key).filter((m) => m.id.startsWith('elation.cb.')).map((m) => m.turnsLeft)
    expect(turns(on.battle, 'yg')).toEqual([3])
    expect(turns(on.battle, 'a')).toEqual([2])
    const off = setup({ members: [yaoGuang(1, locked(3)), ally('a', 'Elation')] })
    off.battle.elation.onBattleStart()
    expect(turns(off.battle, 'yg')).toEqual([2])
  })

  it('Amaze-In Grace is the kernel switch traceSpdElation (off when locked)', () => {
    const on = setup()
    on.act('yg').basic!.use()
    expect(lastFor(on.requests, YG).attacker.characterConditionals).toMatchObject({ traceSpdElation: true, e1DefPen: true, e6Merrymaking: false })
    const off = setup({ levels: locked(1) })
    off.act('yg').basic!.use()
    expect(lastFor(off.requests, YG).attacker.characterConditionals).toMatchObject({ traceSpdElation: false })
  })
})

describe('Great Boon', () => {
  const boon = (cb: number) => 0.2 * (1000 + cb)

  it('none without Certified Banger (and no warning: nothing was looked for)', () => {
    const { battle, act, dealt, q } = setup()
    const warnings: unknown[] = []
    battle.warn = (w) => warnings.push(w)
    act('a').basic!.use()
    close(total(dealt), 1000)
    expect(q('great_boon_damage')).toBe(0)
    expect(warnings).toEqual([])
  })

  it("after an ally's attack: 1 instance of 20%, priced at the hit the kernel appends to that ally's ability, booked to the ally", () => {
    const { battle, act, dealt, q, actions, requests } = setup()
    battle.elation.grantCertifiedBanger('yg', 20)
    act('a').basic!.use()
    const boons = dealt.slice(1)
    expect(boons).toHaveLength(1)
    expect(boons[0]).toMatchObject({ attacker: 'a', ability: 'BASIC', enemy: battle.primary })
    close(boons[0]!.damage, boon(20))
    close(Number(q('great_boon_damage')), boon(20))
    // Not an action, and Fribbels' double proc is never asked for (the kit counts instances itself).
    expect(actions).toHaveLength(1)
    const priced = requests.filter((r) => r.attacker.characterId === 'a').map(ygAsTeammate)
    expect(priced).toContainEqual(expect.objectContaining({ certifiedBanger: true, teammateCertifiedBangerStacks: 20, consumesSkillPoints: false }))
    expect(priced.every((c) => c.consumesSkillPoints === false)).toBe(true)
  })

  it('2 instances when the attack consumed Skill Points', () => {
    const { battle, act, dealt } = setup()
    battle.elation.grantCertifiedBanger('yg', 20)
    act('a').skill!.use()
    close(total(dealt, (d) => d.scaling < 1), 2 * boon(20))
    close(total(dealt), 2000 + 2 * boon(20))
  })

  it('Skill Points consumed before the action (a livestream) count; a non-attack consumes its own and leaves none for the next attack', () => {
    const { battle, act, dealt } = setup()
    battle.elation.grantCertifiedBanger('yg', 20)
    battle.spendSkillPoints(1, 'a')
    act('a').basic!.use()
    close(total(dealt) - 1000, 2 * boon(20))
    const before = total(dealt)
    act('a').buff!.use()
    act('a').basic!.use()
    close(total(dealt) - before - 1000, boon(20))
  })

  it('a turn end clears Skill Points consumed with no attack', () => {
    const { battle, act, dealt, step } = setup({ members: [yaoGuang(1, undefined, 50), ally('a', 'Harmony', false, 200)] })
    battle.elation.grantCertifiedBanger('yg', 20, { indefinite: true })
    battle.spendSkillPoints(1, 'a')
    step() // a's turn: a Basic ATK (the policy). It consumed the earlier point: 2 instances.
    close(total(dealt) - 1000, 2 * boon(20))
    battle.spendSkillPoints(1, 'a')
    battle.timeline.bus.emit('turnEnd', { unit: 'a', serial: 999, index: 9, at: 0, cycle: 1 } as TurnInfo)
    const before = total(dealt)
    act('a').basic!.use()
    close(total(dealt) - before - 1000, boon(20))
  })

  it('on her own Basic ATK (BASIC hit 1), spread over the enemies it hit', () => {
    const { battle, act, dealt } = setup({ enemies: 3 })
    battle.elation.grantCertifiedBanger('yg', 30)
    act('yg').basic!.use()
    const boons = dealt.filter((d) => d.scaling < 0.25)
    expect(boons.map((d) => d.enemy).sort()).toEqual([...battle.enemies.ids.slice(0, 3)].sort())
    for (const d of boons) close(d.damage, boon(30) / 3)
  })

  it("an ally's blast on 3: 1 random hit target, each with chance 1/3", () => {
    const { battle, act, dealt } = setup({ enemies: 3 })
    battle.elation.grantCertifiedBanger('yg', 20)
    act('a').blast!.use()
    const boons = dealt.filter((d) => d.scaling < 1)
    expect(boons).toHaveLength(3)
    for (const d of boons) {
      close(d.damage, boon(20) / 3)
      close(d.chance, 1 / 3)
    }
  })

  it('finds her hit when another teammate also appends one, before or after hers', () => {
    for (const order of [['yg', 'a', 'app'], ['app', 'a', 'yg']]) {
      const members = order.map((k) => (k === 'yg' ? yaoGuang(1) : k === 'a' ? ally('a') : ally('app', 'Harmony', true)))
      const { battle, act, dealt } = setup({ members })
      battle.elation.grantCertifiedBanger('yg', 20)
      act('a').basic!.use()
      close(total(dealt) - 1000, boon(20))
    }
  })

  it('after every Elation Skill of an Aha Instant, hers included', () => {
    const { battle, dealt, step, q } = setup({ members: [yaoGuang(1), ally('a', 'Elation')] })
    battle.elation.grantCertifiedBanger('yg', 20, { indefinite: true })
    battle.elation.gainPunchline(10)
    battle.timeline.advance(AHA_ID, 1)
    step()
    const boons = dealt.filter((d) => d.scaling > 0.19 && d.scaling < 0.21)
    expect(boons.map((d) => d.attacker)).toEqual(['yg', 'a'])
    close(Number(q('great_boon_damage')), 2 * boon(20))
  })

  it('an ability the kernel appends no hit to: no Great Boon, one warning', () => {
    const { battle, act, dealt } = setup()
    battle.elation.grantCertifiedBanger('yg', 20)
    act('a').fua!.use()
    act('a').fua!.use()
    close(total(dealt), 6000)
    const warnings = battle.run().warnings.filter((w) => w.code === 'elation-not-modelled')
    expect(warnings).toHaveLength(1)
  })

  it('not after an action that deals only Additional DMG (not an attack)', () => {
    const { battle, act, dealt } = setup()
    battle.elation.grantCertifiedBanger('yg', 20)
    act('a').additional!.use()
    close(total(dealt), 1000)
  })

  it('not after an action that does not attack (her Skill, her Ultimate)', () => {
    const { battle, act, dealt } = setup()
    battle.elation.grantCertifiedBanger('yg', 20)
    act('yg').skill!.use()
    battle.party.setEnergy('yg', 180)
    act('yg').ultimate!.use()
    expect(dealt).toEqual([])
  })
})
