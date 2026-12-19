import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { stageBattleSetup } from '../run/run'
import type { Path } from '../battle/party'
import { readFileSync } from 'node:fs'
import { repoPath } from '../paths'
import { parseScenario } from '../scenario/load'
import type { Rule, ScenarioStage } from '../scenario/types'
import { loadStage, parseStage, type Stage } from '../stage/stage'
import { STARWARD, starwardScore } from './mode'
import { CONCORDANT_TRUCE_ID, concordantTruceHit, PureFiction } from './pureFiction'
import { ApocalypticShadow } from './apocalypticShadow'
import { loadStageBuffLibrary, resolveStageBuff, stageBuffChoices } from './stageBuffs'
import { applyEnemyEffects, paramValue, parseEffects, type StageEffect, StageEffects } from './stageEffects'

/**
 * Player-chosen run buffs (local fork, 2026-12-05): Pure Fiction's Cacophony and Apocalyptic Shadow's Finality's Axiom. Every
 * number here is the current period's MazeBuff ParamList (the stage files, from game data); the rules are in the modules' headers.
 */

// ---------------------------------------------------------------- choosing

describe('the options a node offers', () => {
  it('reads the generated stage files: 3 Cacophony options on every PF node, 3 Finality\'s Axiom options per AS boss', () => {
    for (const n of [1, 2, 3]) {
      expect(stageBuffChoices(loadStage(`pf-2028-4-node${n}`)).map((c) => c.name)).toEqual(['Euphoria', 'Delirium', 'Riddle Fanatic'])
    }
    expect(stageBuffChoices(loadStage('as-3023-4-node1')).map((c) => [c.id, c.name, c.params])).toEqual([
      [3111094, 'Magic Time', [0.1, 0.2, 0.3, 0.6]], [3111095, 'Empire of Wealth', [0.2, 10]], [3111096, 'Demon City\'s Collapse', [0.5, 10]],
    ])
    expect(stageBuffChoices(loadStage('as-3023-4-node2')).map((c) => [c.id, c.name, c.params])).toEqual([
      [3111065, 'Unstoppable Force', [0.2]], [3111066, 'Innervation', [0.3, 0.01, 0.15]], [3111067, 'Unstoppable Momentum', [1, 0.4, 3]],
    ])
    expect(stageBuffChoices(loadStage('as-3023-4-node3')).map((c) => [c.id, c.name, c.params])).toEqual([
      [3111092, 'Land of Fertility', [0.3, 0.3]], [3111093, 'Literary Brilliance', [0.4]], [3111089, 'Beaming Bliss', [0.3, 0.5]],
    ])
    expect(stageBuffChoices(loadStage('moc-1036-12-node1'))).toEqual([])
  })

  it('resolves by id or by name (case, spaces and punctuation ignored); a wrong choice lists the node\'s options', () => {
    const node1 = loadStage('as-3023-4-node1')
    expect(resolveStageBuff(node1, 3111096).name).toBe('Demon City\'s Collapse')
    expect(resolveStageBuff(node1, '3111096').name).toBe('Demon City\'s Collapse')
    expect(resolveStageBuff(node1, 'demon citys COLLAPSE').id).toBe(3111096)
    expect(() => resolveStageBuff(node1, 'Innervation')).toThrow(/3111094 "Magic Time", 3111095 "Empire of Wealth", 3111096/)
    expect(() => resolveStageBuff(loadStage('moc-1036-12-node1'), 'Magic Time')).toThrow(/offers no player-chosen buff/)
  })

  it('a scenario names it as enemies.stage_buff; a wrong one, or one on an enemy profile, is a scenario error', () => {
    const scenario = (enemies: Record<string, unknown>) => ({
      format: 'nousr-scenario', version: 1, game_version: '4.7', battle: { mode: 'moc', cycles: 10 }, enemies,
      teams: [{ id: 't', members: [{ key: 'a', character: '1308', eidolon: 0, light_cone: { id: '23024', superimposition: 1 } }], policy: [{ unit: 'a', use: 'basic' }] }],
    })
    const s = parseScenario(scenario({ stage: 'as-3023-4-node2', stage_buff: 'Innervation' }))
    expect(s.enemies.stage!.stageBuff).toMatchObject({ id: 3111066, name: 'Innervation', params: [0.3, 0.01, 0.15] })
    expect(parseScenario(scenario({ stage: 'pf-2028-4-node1', stage_buff: 3031354 })).enemies.stage!.stageBuff!.name).toBe('Delirium')
    expect(parseScenario(scenario({ stage: 'pf-2028-4-node1' })).enemies.stage!.stageBuff).toBeUndefined()
    expect(() => parseScenario(scenario({ stage: 'as-3023-4-node2', stage_buff: 'Magic Time' }))).toThrow(/enemies.stage_buff: .*options are 3111065/)
    expect(() => parseScenario(scenario({ profile: 'generic-moc', counts: [1], stage_buff: 'Magic Time' }))).toThrow(/stage_buff applies to a Pure Fiction or Apocalyptic Shadow stage only/)
  })
})

// ---------------------------------------------------------------- small battles

const fireKit = (over: Partial<Kit> & { ult?: boolean, elationSkill?: boolean, memo?: boolean }): Kit => ({
  characterId: 'striker',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  ...over,
  create: (battle, self) => {
    const memoId = `${self.key}.memo`
    if (over.memo) battle.addMemosprite({ id: memoId, owner: self.key, name: 'test_memo', maxHp: 1000, baseAggro: 1, takeTurn: () => undefined })
    if (over.elationSkill) {
      battle.elation.registerElationSkill(self.key, {
        use: () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }),
      })
    }
    let ults = 0
    const act = (name: string, kind: 'basic' | 'skill', shape: 'single' | 'blast') => ({
      kind,
      canUse: () => true,
      use: () => battle.performAction(self.key, name, kind, () => {
        battle.attack({ attacker: self.key, ability: 'BASIC', parts: [shape === 'single' ? { shape, scaling: 1, hit: 0, toughness: 30 } : { shape, scaling: 1, adjacent: 1, hit: 0 }] })
        if (over.elationSkill) battle.elation.gainPunchline(5, self.key)
        if (over.memo) {
          battle.performAction(memoId, 'memo_attack', 'skill', () => {
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'blast', scaling: 1, adjacent: 1, hit: 0 }] })
          })
        }
      }),
    })
    return {
      actions: {
        basic: act('basic', 'basic', 'single'),
        skill: act('skill', 'skill', 'blast'),
        ultimate: {
          kind: 'ultimate',
          canUse: () => over.ult === true && ults < 1,
          use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => {
            ults += 1
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
          }),
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

function fakeKernel(): DamageKernel & { requests: DamageRequest[] } {
  return {
    requests: [],
    actionDamage(request) {
      this.requests.push(request)
      return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 0 }] })
    },
  }
}

const member = (key: string, kit: Kit, baseSpd = 100): MemberSetup => ({
  key,
  kit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd },
  kernel: {
    unit: { characterId: key, lightConeId: 'none', eidolon: 0, superimposition: 1 },
    build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
  },
})

function run(stage: Stage, members: MemberSetup[], policy: Rule[], cycles: number, buff?: string | number) {
  const kernel = fakeKernel()
  const scenarioStage: ScenarioStage = { stage, targeting: 'highest-hp', bigHelp: false, ...(buff !== undefined && { stageBuff: resolveStageBuff(stage, buff) }) }
  const setup = stageBattleSetup(scenarioStage)
  const battle = new Battle({
    members, policy, profile: setup.waves[0]![0]!.profile, enemyCount: 5, weaknesses: ['Fire'], cycles,
    start: { energy: 0, skillPoints: 3, techniques: false }, kernel, stage: setup,
  })
  return { battle, kernel, setup }
}

const has = (r: DamageRequest, label: string) => (r.injectedBuffs ?? []).filter((b: InjectedBuff) => b.label === label)
const WAIT = [{ id: 'wait', target: 'none', multiplier: 0, energy: 0, kind: 'charge' }]
const enemy = (over: Record<string, unknown>) => ({
  rank: 'MinionLv2', level: 85, atk: 100, def: 1050, spd: 50, toughness: 60, weaknesses: ['fire'], res_by_element: { fire: 0 },
  pattern: ['wait'], attacks: WAIT, ...over,
})

// ---------------------------------------------------------------- Pure Fiction: Cacophony

const CACOPHONY_CHOICES = [
  { id: 3031353, name: 'Euphoria', params: [0.3, 20, 0], text: 'Euphoria', source: 'MazeBuff 3031353' },
  { id: 3031354, name: 'Delirium', params: [0.5, 1, 3], text: 'Delirium', source: 'MazeBuff 3031354' },
  { id: 3031366, name: 'Riddle Fanatic', params: [0.5, 2, 3], text: 'Riddle Fanatic', source: 'MazeBuff 3031366' },
]

const PF_FILE = (queue: string[], first: string[], bossHp = 1e9) => ({
  format: 'nousr-stage', version: 1, id: 'pf-test', mode: 'pf', name: 'PF test node 1', level: 85,
  cycles: { first: 150, later: 100, limit: 4 },
  waves: [{ enemies: first }],
  enemies: { grunt: enemy({ hp: 500 }), boss: enemy({ rank: 'LittleBoss', hp: bossHp, toughness: 300 }), ensemble: enemy({ monster_id: 8003060, rank: 'Elite', hp: 1000, toughness: 0, weaknesses: [] }) },
  pf: {
    waves: [{ wave: 1, spawn_queue: queue, max_on_field: 5, max_monster_count: 45, wave_ability: { params: [0, 0] }, ...(queue.includes('boss') && { boss_from_stage_config: 'boss' }) }],
    score_targets: [{ value: 40000 }, { value: 50000 }, { value: 60000 }],
    grit: { cacophony_choices: CACOPHONY_CHOICES, concordant_truce_and_surging: [{ id: 3031222, params: [2] }, { id: 3031223, params: [15, 3.5, 1] }, { id: 3031224, params: [20, 0.5, 0.5, 40] }] },
  },
})
const pfStage = (bossHp: number, queue: string[], first: string[]) => parseStage(PF_FILE(queue, first, bossHp))
const grunts = (n: number) => Array.from({ length: n }, () => 'grunt')
const skillAt = (target: string, unit = 'a'): Rule[] => [{ unit, use: 'skill', when: [], enemyTarget: target }]

describe('Cacophony (Pure Fiction, FantasticStory_BaseAbility_2210)', () => {
  // One Skill (blast, 3 grunts hit and killed) on the Ensemble wave: Grit 3 x 5 (kills) + 3 x 2 (1 Punchline per kill) = 21 without a
  // Cacophony (the pureFiction test). Delirium adds 3 per enemy hit (9) and 1 Punchline (2 more Grit).
  it('Delirium: +3 Grit per enemy a Basic ATK / Skill hits and +1 Punchline (+2 Grit) after it', () => {
    const stage = pfStage(1e9, ['ensemble', ...grunts(24)], grunts(5))
    const plain = run(stage, [member('a', fireKit({}))], skillAt('enemy3'), 1).battle.run()
    const delirium = run(stage, [member('a', fireKit({}))], skillAt('enemy3'), 1, 'Delirium')
    const punchline: number[] = []
    delirium.battle.timeline.bus.on('punchlineChanged', (e) => { if (e.source === 'stage-buff') punchline.push(e.delta) })
    const result = delirium.battle.run()
    expect(plain.stage!.score!.stats).toMatchObject({ grit_left: 21 })
    expect(result.stage!.score!.stats).toMatchObject({ kills: 3, grit_left: 21 + 9 + 2 })
    expect(punchline).toEqual([1])
    expect(result.stage!.score!.buff).toEqual({ id: 3031354, name: 'Delirium' })
  })

  it('Riddle Fanatic: a memosprite attack gives 2 Punchline and +3 Grit per enemy it hits; Basic ATKs / Skills give nothing', () => {
    const stage = pfStage(1e9, ['ensemble', ...grunts(24)], grunts(5))
    // The owner's blast kills enemy2-4; the memosprite's blast (a new action inside the owner's Skill) aims at an enemy still standing:
    // enemy1 and its neighbour enemy5 (the dead left the field at once, ledger row 45): Grit +6, and one gain of 2 Punchline (+2 Grit:
    // "each time Punchline is gained").
    const withMemo = run(stage, [member('a', fireKit({ memo: true }))], skillAt('enemy3'), 1, 'Riddle Fanatic')
    const plainMemo = run(stage, [member('a', fireKit({ memo: true }))], skillAt('enemy3'), 1)
    const a = withMemo.battle.run().stage!.score!.stats!
    const b = plainMemo.battle.run().stage!.score!.stats!
    expect(a.kills).toBe(b.kills)
    expect(a.grit_left! - b.grit_left!).toBeCloseTo(6 + 2, 9)
    // Without a memosprite it changes nothing.
    const noMemo = run(stage, [member('a', fireKit({}))], skillAt('enemy3'), 1, 'Riddle Fanatic').battle.run()
    expect(noMemo.stage!.score!.stats).toMatchObject({ grit_left: 21 })
  })

  it('during Surging Grit: Euphoria +30% Elation DMG taken and Aha SPD +20; Delirium +50% DMG; Riddle Fanatic +50% memosprite DMG', () => {
    // A Boss that does not fall so the kills go on (the pureFiction Surging Grit test): Striker at SPD 300 kills 2 grunts per Skill.
    const stage = pfStage(1e9, ['grunt', 'grunt', 'boss', ...grunts(40)], ['boss'])
    const surgingRequests = (buff?: string) => {
      const { battle, kernel } = run(stage, [member('a', fireKit({}), 300)], skillAt('enemy2'), 4, buff)
      let ahaSpd = 0
      battle.timeline.bus.on('ahaInstantStarted', (e) => { if (e.source === 'pf.surging-grit') ahaSpd = battle.timeline.spd('elation.aha') })
      battle.run()
      const surging = kernel.requests.filter((r) => has(r, 'Surging Grit (Pure Fiction)').length > 0)
      const calm = kernel.requests.filter((r) => has(r, 'Surging Grit (Pure Fiction)').length === 0)
      return { surging, calm, ahaSpd }
    }
    const none = surgingRequests()
    const eu = surgingRequests('Euphoria')
    expect(eu.surging.length).toBeGreaterThan(0)
    expect(eu.surging.every((r) => has(r, 'Euphoria').some((b) => b.stat === 'VULNERABILITY' && b.value === 0.3 && b.damageType === 'ELATION'))).toBe(true)
    expect(eu.calm.every((r) => has(r, 'Euphoria').length === 0)).toBe(true)
    expect(eu.ahaSpd - none.ahaSpd).toBeCloseTo(20, 9)
    const de = surgingRequests('Delirium')
    expect(de.surging.every((r) => has(r, 'Delirium').some((b) => b.stat === 'DMG_PERCENT' && b.value === 0.5 && b.damageType === undefined))).toBe(true)
    expect(de.calm.every((r) => has(r, 'Delirium').length === 0)).toBe(true)
    const rf = surgingRequests('Riddle Fanatic')
    expect(rf.surging.every((r) => has(r, 'Riddle Fanatic (memosprites)').some((b) => b.stat === 'DMG_PERCENT' && b.value === 0.5 && b.damageType === 'MEMO'))).toBe(true)
  })

  it('Euphoria adds its 30% to the Concordant Truce hits during Surging Grit', () => {
    const stage = pfStage(1e9, ['grunt', 'grunt', 'boss', ...grunts(40)], ['boss'])
    const truce = (buff?: string) => {
      const { battle } = run(stage, [member('a', fireKit({}), 300)], skillAt('enemy2'), 4, buff)
      const hits: number[] = []
      battle.timeline.bus.on('ahaInstantStarted', (e) => { if (e.source === 'pf.surging-grit') hits.push(e.at) })
      return { score: battle.run().stage!.score!, hits }
    }
    const none = truce()
    const eu = truce('Euphoria')
    expect(eu.hits.length).toBeGreaterThan(0)
    // Same kills and Surging Grit entries (Euphoria changes no Grit); Concordant Truce damage is higher.
    expect(eu.score.stats!.surging_grit).toBe(none.score.stats!.surging_grit)
    expect(eu.score.stats!.concordant_truce_damage!).toBeGreaterThan(none.score.stats!.concordant_truce_damage!)
  })
})

describe('Concordant Truce takes its turn in the Aha Instant (ElationSkill 3050501, PriorityValue 149)', () => {
  // Two Elation characters around Concordant Truce's 149: Sparxie's Participant ID 144 and Silver Wolf LV.999's 999 (ElationSkill.json).
  // Each one's Elation Skill hits the primary target for the fake kernel's 1,000; the first also gains 7 Punchline in it.
  const elationAt = (characterId: string, gain: number): Kit => {
    const base = elationKit({ characterId })
    return {
      ...base,
      create: (battle, self) => {
        const instance = base.create(battle, self)
        battle.elation.registerElationSkill(self.key, {
          use: () => {
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
            if (gain > 0) battle.elation.gainPunchline(gain, self.key)
          },
        })
        return instance
      },
    }
  }
  const firstInstant = (queue: string[], withSw = true, before?: (battle: Battle) => void) => {
    const stage = pfStage(1e9, queue, ['boss'])
    const team = [member('sparxie', elationAt('1501', 7)), ...(withSw ? [member('sw', elationAt('1506', 0))] : [])]
    const { battle } = run(stage, team, team.flatMap((m) => basic(m.key)), 2)
    before?.(battle)
    const fieldHp = () => battle.enemies.ids.reduce((sum, id) => sum + battle.enemies.hp(id), 0)
    const log: { what: string, hp: number, punchline: number, field: string[] }[] = []
    let instants = 0
    const note = (what: string) => { if (instants === 1) log.push({ what, hp: fieldHp(), punchline: battle.elation.punchlineTakenIntoAccount(), field: [...battle.enemies.ids] }) }
    battle.timeline.bus.on('ahaInstantStarted', (e) => { if (e.kind === 'natural') instants += 1; note('start') })
    battle.timeline.bus.on('elationSkillStarted', ({ member: m }) => note(`${m} starts`))
    battle.timeline.bus.on('actionUsed', (e) => { if (e.kind === 'elationSkill') note(`${e.actor} done`) })
    battle.timeline.bus.on('ahaInstantEnded', () => { note('end'); if (instants === 1) instants = 2 })
    battle.run()
    return { log, stage }
  }

  it('kits\' debuffs on the enemy reach its hits (Tribbie\'s Zone, ...) and it ends as one attack for War Armor (ledger 221)', () => {
    const attacks: Array<[string, number]> = []
    const plain = firstInstant(['boss'])
    const withZone = firstInstant(['boss'], true, (battle) => {
      battle.registerEnemyDebuffs('test Zone', () => ({ vulnerability: 0.3 }))
      const original = battle.stageAttack.bind(battle)
      battle.stageAttack = (by, hit) => { attacks.push([by, hit.get(battle.enemies.ids[0]!) ?? 0]); original(by, hit) }
    })
    const truce = (log: typeof plain.log) => log.find((x) => x.what === 'sparxie done')!.hp - log.find((x) => x.what === 'sw starts')!.hp
    expect(truce(withZone.log) / truce(plain.log)).toBeCloseTo(1.3, 9)
    expect(attacks[0]).toEqual([CONCORDANT_TRUCE_ID, expect.closeTo(1, 6)])
  })

  it('the holder\'s own DMG taken adds to its DMG taken and its reductions multiply (Safeguard, Entomon Eulogy: ledger 224)', () => {
    const plain = firstInstant(['boss'])
    // An unbroken Safeguard (x0.4) and, apart, a broken one's +0.5 with one Eulogy layer (+0.1): the battle's accessors, as
    // EnemyMechanics gives them (its own tests: enemyMechanics.test.ts / deathPassives.test.ts).
    const held = firstInstant(['boss'], true, (battle) => { battle.stageHitMultiplier = () => 0.4 })
    const taken = firstInstant(['boss'], true, (battle) => { battle.stageHitVulnerability = () => 0.5 + 0.1 })
    const truce = (log: typeof plain.log) => log.find((x) => x.what === 'sparxie done')!.hp - log.find((x) => x.what === 'sw starts')!.hp
    expect(truce(held.log) / truce(plain.log)).toBeCloseTo(0.4, 9)
    expect(truce(taken.log) / truce(plain.log)).toBeCloseTo(1.6, 9)
  })

  it('after Sparxie (144) and before Silver Wolf LV.999 (999), priced with the Punchline then', () => {
    const { log, stage } = firstInstant(['boss'])
    expect(log.map((x) => x.what)).toEqual(['start', 'sparxie starts', 'sparxie done', 'sw starts', 'sw done', 'end'])
    const at = (what: string) => log.find((x) => x.what === what)!
    // Nothing between the Instant's start and Sparxie's skill (before 2026-12-08 the 15 hits landed here).
    expect(at('sparxie starts').hp).toBe(at('start').hp)
    // Sparxie's skill: her 1,000 on the boss and +7 Punchline.
    expect(at('start').hp - at('sparxie done').hp).toBeCloseTo(1000, 6)
    expect(at('sparxie done').punchline - at('start').punchline).toBeCloseTo(7, 9)
    // Between Sparxie's and Silver Wolf LV.999's skills: the 15 hits of 350% Imaginary Elation DMG on the boss (its only enemy), priced
    // with the pool as it is then (start + 7): the boss's Imaginary RES is the profile's 0 (no res_by_element entry: 0 here), at the
    // stage's level 85 for attacker and enemy (PF-T2, ledger 224: rec-0151's 21 hits are level 85 to the unit).
    const boss = stage.enemies.boss!
    expect(boss.profile.level).toBe(85)
    const per = concordantTruceHit({ multiple: 3.5, punchline: at('sparxie done').punchline, attackerLevel: 85, enemyLevel: 85, res: boss.profile.res, vulnerability: 0, defReduction: 0, resReduction: 0, broken: false, elationSkillScale: 1, reduction: 1 })
    expect(at('sparxie done').hp - at('sw starts').hp).toBeCloseTo(15 * per, 3)
    expect(15 * per).not.toBeCloseTo(15 * concordantTruceHit({ multiple: 3.5, punchline: at('start').punchline, attackerLevel: 85, enemyLevel: 85, res: boss.profile.res, vulnerability: 0, defReduction: 0, resReduction: 0, broken: false, elationSkillScale: 1, reduction: 1 }), 3)
  })

  it('settles its kills before the next Elation Skill', () => {
    // 500-HP grunts next to the boss (the field fills to 5 from the queue): the 15 hits (3 in expectation on each) kill them; they
    // are gone before Silver Wolf LV.999's skill starts, and each took 3% of the boss's Max HP and gave 1 Punchline.
    const { log } = firstInstant(['boss', ...grunts(40)])
    const at = (what: string) => log.find((x) => x.what === what)!
    const grunt = at('sparxie done').field.find((id) => id !== at('sparxie done').field[0])!
    expect(at('sparxie done').field).toContain(grunt)
    expect(at('sw starts').field).not.toContain(grunt)
    expect(at('sw starts').punchline - at('sparxie done').punchline).toBeCloseTo(4, 9)
  })

  it('still comes when every participant goes before it (Sparxie alone)', () => {
    const { log } = firstInstant(['boss'], false)
    expect(log.map((x) => x.what)).toEqual(['start', 'sparxie starts', 'sparxie done', 'end'])
    const at = (what: string) => log.find((x) => x.what === what)!
    // Her 1,000, then the 15 hits before the Instant ends (at least 15 x the Punchline-0 price of one hit on a level-85 enemy).
    expect(at('sparxie done').hp - at('end').hp).toBeGreaterThan(15 * 1000)
  })
})

// ---------------------------------------------------------------- Apocalyptic Shadow: Finality's Axiom

const AXIOMS = [
  { id: 3111094, name: 'Magic Time', params: [0.1, 0.2, 0.3, 0.6] },
  { id: 3111095, name: 'Empire of Wealth', params: [0.2, 10] },
  { id: 3111096, name: 'Demon City\'s Collapse', params: [0.5, 10] },
  { id: 3111065, name: 'Unstoppable Force', params: [0.2] },
  { id: 3111066, name: 'Innervation', params: [0.3, 0.01, 0.15] },
  { id: 3111067, name: 'Unstoppable Momentum', params: [1, 0.4, 3] },
  { id: 3111092, name: 'Land of Fertility', params: [0.3, 0.3] },
  { id: 3111093, name: 'Literary Brilliance', params: [0.4] },
  { id: 3111089, name: 'Beaming Bliss', params: [0.3, 0.5] },
].map((a) => ({ ...a, text: a.name, source: `MazeBuff ${a.id}` }))

const asStage = (bossHp = 1e9, res: Record<string, number> = { fire: 0 }) => parseStage({
  format: 'nousr-stage', version: 1, id: 'as-test', mode: 'as', name: 'AS test node 1', level: 90,
  cycles: { first: 150, later: 100 },
  waves: [{ enemies: ['boss'] }],
  enemies: { boss: enemy({ rank: 'LittleBoss', hp: bossHp, toughness: 60, max_phase: 2, spd: 10, res_by_element: res }) },
  period_buff: { id: 3110018, params: [0.25, 0.15] },
  as: { boss: 'boss', steadfast_safeguard: { params: [0.5, 1, 1.5] }, score_targets: [{ value: 4000 }, { value: 5200 }, { value: 6600 }], finality_axiom_choices: AXIOMS },
})
const basic = (unit = 'a'): Rule[] => [{ unit, use: 'basic', when: [] }]
const elationKit = (over: Parameters<typeof fireKit>[0] = {}) => fireKit({ path: 'Elation' as Path, elationSkill: true, ...over })

describe('Finality\'s Axiom (Apocalyptic Shadow, StrongChallengeEX_Talent_StageAbility_0NN)', () => {
  it('Magic Time: Elation +10/20/30/60% for 1/2/3/4+ Elation-path characters, nothing with none', () => {
    for (const [n, want] of [[1, 0.1], [3, 0.3], [4, 0.6], [5, 0.6]] as const) {
      const team = Array.from({ length: n }, (_, i) => member(`e${i}`, elationKit()))
      const r = run(asStage(), team, team.map((m) => ({ unit: m.key, use: 'basic', when: [] })), 1, 'Magic Time')
      r.battle.run()
      expect(has(r.kernel.requests[0]!, `Magic Time (${n} Elation)`).map((b) => b.value), String(n)).toEqual([want])
    }
    const two = run(asStage(), [member('a', elationKit()), member('b', elationKit()), member('c', fireKit({}))], [...basic('a'), ...basic('b'), ...basic('c')], 2, 'Magic Time')
    two.battle.run()
    expect(two.kernel.requests.every((r) => has(r, 'Magic Time (2 Elation)').some((b) => b.stat === 'ELATION' && b.value === 0.2 && b.target === 'team'))).toBe(true)
    const none = run(asStage(), [member('a', fireKit({}))], basic(), 2, 'Magic Time')
    none.battle.run()
    expect(none.kernel.requests.every((r) => (r.injectedBuffs ?? []).every((b) => b.stat !== 'ELATION'))).toBe(true)
  })

  it('Empire of Wealth: the first character\'s Elation Skill merrymakes +20% and gains 10 Punchline; the second character\'s does not', () => {
    const { battle, kernel } = run(asStage(), [member('a', elationKit()), member('b', elationKit())], [...basic('a'), ...basic('b')], 3, 'Empire of Wealth')
    const gains: { source: string | undefined, delta: number }[] = []
    const merry: string[] = []
    battle.timeline.bus.on('punchlineChanged', (e) => { if (e.reason === 'gain') gains.push({ source: e.source, delta: e.delta }) })
    battle.timeline.bus.on('elationSkillStarted', ({ member: m }) => { merry.push(m) })
    battle.run()
    const axiomGains = gains.filter((g) => g.source === 'stage-buff')
    const firstSkills = merry.filter((m) => m === 'a').length
    expect(firstSkills).toBeGreaterThan(0)
    expect(axiomGains).toEqual(Array.from({ length: firstSkills }, () => ({ source: 'stage-buff', delta: 10 })))
    // Identical requests are priced once (the battle's cache), so the requests are checked by attacker, not counted.
    const withMerry = kernel.requests.filter((r) => has(r, 'Empire of Wealth (position 1)').length > 0)
    expect(withMerry.length).toBeGreaterThan(0)
    expect(withMerry.every((r) => r.attacker.characterId === 'a')).toBe(true)
    expect(kernel.requests.some((r) => r.attacker.characterId === 'a' && has(r, 'Empire of Wealth (position 1)').length === 0)).toBe(true)
    expect(withMerry.every((r) => has(r, 'Empire of Wealth (position 1)')[0]!.stat === 'MERRYMAKING' && has(r, 'Empire of Wealth (position 1)')[0]!.value === 0.2)).toBe(true)
  })

  it('Demon City\'s Collapse: +50% DMG on Skill and Ultimate hits for everyone, 10 Punchline as an Ultimate starts', () => {
    const { battle, kernel } = run(asStage(), [member('a', fireKit({ ult: true }))], [{ unit: 'a', use: 'ultimate', when: [] }, ...basic()], 2, 'Demon City\'s Collapse')
    const gains: number[] = []
    battle.timeline.bus.on('punchlineChanged', (e) => { if (e.source === 'stage-buff') gains.push(battle.actionSerialInProgress ?? -1) })
    battle.run()
    expect(gains).toHaveLength(1)
    const boosts = has(kernel.requests[0]!, 'Demon City\'s Collapse')
    expect(boosts.map((b) => [b.stat, b.value, b.damageType])).toEqual([['DMG_PERCENT', 0.5, 'SKILL'], ['DMG_PERCENT', 0.5, 'ULT']])
  })

  it('Unstoppable Force: DEF ignore 20% on memosprite (MEMO) hits only', () => {
    const { battle, kernel } = run(asStage(), [member('a', fireKit({}))], basic(), 2, 'Unstoppable Force')
    battle.run()
    expect(has(kernel.requests[0]!, 'Unstoppable Force (memosprites)').map((b) => [b.stat, b.value, b.damageType])).toEqual([['DEF_PEN', 0.2, 'MEMO']])
  })

  it('Innervation: +30% DMG on Skill hits; its 1% HP heal is a run note', () => {
    const { battle, kernel } = run(asStage(), [member('a', fireKit({}))], basic(), 2, 'Innervation')
    battle.run()
    expect(has(kernel.requests[0]!, 'Innervation').map((b) => [b.stat, b.value, b.damageType])).toEqual([['DMG_PERCENT', 0.3, 'SKILL']])
    const notes = ApocalypticShadow.notes(asStage(), { buff: resolveStageBuff(asStage(), 'Innervation') })
    expect(notes.notModelled.join(' ')).toMatch(/Innervation's heal .* not modelled/)
    expect(notes.modelled.join(' ')).toMatch(/Finality's Axiom 3111066 "Innervation" \(StrongChallengeEX_Talent_StageAbility_066; data\/stage-buffs\/effects.json\) with parameters \[0.3, 0.01, 0.15\]/)
  })

  it('Unstoppable Momentum: CRIT DMG +40% and Break Efficiency +100% from the Ultimate (its own hits too) to 3 turns of the user later', () => {
    const { battle, kernel } = run(asStage(), [member('a', fireKit({ ult: true }))], [{ unit: 'a', use: 'ultimate', when: [] }, ...basic()], 6, 'Unstoppable Momentum')
    const held: string[] = []
    battle.timeline.bus.on('actionUsed', (e) => { held.push(`${e.kind}:${battle.timeline.modifiers.has('a', 'stage-buff.3111067.0')}`) })
    battle.run()
    // The Ultimate, then Basic ATKs on turns 1-3 hold it (it ends at the 3rd turn end); the 4th does not.
    expect(held.slice(0, 5)).toEqual(['ultimate:true', 'basic:true', 'basic:true', 'basic:true', 'basic:false'])
    // The Ultimate's own request carries both buffs.
    expect(has(kernel.requests[0]!, 'Unstoppable Momentum').map((b) => `${b.stat}:${b.value}`).sort()).toEqual(['BREAK_EFFICIENCY:1', 'CRIT_DMG:0.4'])
    expect(kernel.requests.some((r) => has(r, 'Unstoppable Momentum').length === 0)).toBe(true)
  })

  it('Land of Fertility: +30% Skill / Ultimate DMG for everyone, +30% more for the first character in the lineup', () => {
    const { battle, kernel } = run(asStage(), [member('a', fireKit({})), member('b', fireKit({}))], [...basic('a'), ...basic('b')], 2, 'Land of Fertility')
    battle.run()
    const sums = kernel.requests.map((r) => (r.injectedBuffs ?? []).filter((b) => (b.label ?? '').startsWith('Land of Fertility') && b.damageType === 'SKILL').reduce((s, b) => s + b.value, 0))
    // Two attackers alternate; the first's requests have 0.6, the second's 0.3.
    expect(new Set(sums.map((s) => Math.round(s * 10) / 10))).toEqual(new Set([0.6, 0.3]))
  })

  it('Literary Brilliance: the enemies\' Wind and Lightning RES -40% (other elements unchanged)', () => {
    const stage = asStage(1e9, { fire: 0.2, wind: 0.2, lightning: 0.4 })
    const setup = stageBattleSetup({ stage, targeting: 'highest-hp', bigHelp: false, stageBuff: resolveStageBuff(stage, 'Literary Brilliance') })
    const plain = stageBattleSetup({ stage, targeting: 'highest-hp', bigHelp: false })
    const boss = setup.waves[0]![0]!
    expect(boss.res!.Wind).toBeCloseTo(plain.waves[0]![0]!.res!.Wind! - 0.4, 9)
    expect(boss.res!.Lightning).toBeCloseTo(plain.waves[0]![0]!.res!.Lightning! - 0.4, 9)
    expect(boss.res!.Fire).toBe(plain.waves[0]![0]!.res!.Fire)
    expect(boss.phaseRefill).toBe(true)
    // A Wind attacker's request carries the lowered RES.
    const windKit = fireKit({ element: 'Wind' })
    const { battle, kernel } = run(stage, [member('a', windKit)], basic(), 2, 'Literary Brilliance')
    battle.run()
    expect(kernel.requests[0]!.enemy?.resistance).toBeCloseTo(plain.waves[0]![0]!.res!.Wind! - 0.4, 9)
  })

  it('Beaming Bliss: Elation DMG taken +30%; Break Efficiency +50% only with an Elation-path character', () => {
    const fire = run(asStage(), [member('a', fireKit({}))], basic(), 2, 'Beaming Bliss')
    fire.battle.run()
    expect(has(fire.kernel.requests[0]!, 'Beaming Bliss').map((b) => [b.stat, b.value, b.damageType])).toEqual([['VULNERABILITY', 0.3, 'ELATION']])
    expect(has(fire.kernel.requests[0]!, 'Beaming Bliss (Elation team)')).toEqual([])
    const el = run(asStage(), [member('a', elationKit()), member('b', fireKit({}))], [...basic('a'), ...basic('b')], 2, 'Beaming Bliss')
    el.battle.run()
    expect(has(el.kernel.requests[0]!, 'Beaming Bliss (Elation team)').map((b) => [b.stat, b.value])).toEqual([['BREAK_EFFICIENCY', 0.5]])
  })

  it('no choice: no axiom buff in any request (old scenarios unchanged)', () => {
    const { battle, kernel } = run(asStage(), [member('a', fireKit({}))], basic(), 2)
    battle.run()
    const labels = new Set(kernel.requests.flatMap((r) => (r.injectedBuffs ?? []).map((b) => b.label ?? '')))
    expect([...labels].filter((l) => !l.startsWith('Ruinous Embers') && !l.startsWith('Steadfast Safeguard'))).toEqual([])
  })
})

describe('Starward pace (the user plays Starward, 3 nodes)', () => {
  it('AS: 6,000 / 7,800 / 9,900 and the Prismatic 10,200 over 3 nodes; PF: 60,000 / 75,000 / 90,000 and 99,000', () => {
    expect(starwardScore('as', 3300)).toMatchObject({ targets: [6000, 7800, 9900], nodes: 3, paceThresholds: [2000, 2600, 3300], stars: 3, prismatic: { target: 10200, pace: 3400, reached: false } })
    expect(starwardScore('as', 3400).prismatic!.reached).toBe(true)
    expect(starwardScore('pf', 29999)).toMatchObject({ paceThresholds: [20000, 25000, 30000], stars: 2, prismatic: { target: 99000, pace: 33000, reached: false } })
    // The Starward node's own file has the same targets (ChallengeBossTargetConfig 5001-5003, special 5000).
    const node3 = loadStage('as-3023-4-node3')
    const as = node3.as as { score_targets: { value: number }[], score_targets_special: { value: number }[] }
    expect(as.score_targets.map((t) => t.value)).toEqual([...STARWARD.as.targets])
    expect(as.score_targets_special[0]!.value).toBe(STARWARD.as.prismatic)
    const pf3 = loadStage('pf-2028-4-node3').pf as { score_targets: { value: number }[], score_targets_special: { value: number }[] }
    expect(pf3.score_targets.map((t) => t.value)).toEqual([...STARWARD.pf.targets])
    expect(pf3.score_targets_special[0]!.value).toBe(STARWARD.pf.prismatic)
  })

  it('a node\'s result carries the Starward pace and the chosen buff', () => {
    const { battle } = run(asStage(2500), [member('a', fireKit({}))], basic(), 20, 'Innervation')
    const score = battle.run().stage!.score!
    expect(score).toMatchObject({ targets: [6000, 7800, 9900], nodes: 3, paceThresholds: [2000, 2600, 3300], buff: { id: 3111066, name: 'Innervation' } })
  })
})

describe('notes', () => {
  it('PF names the chosen Cacophony as modelled, and says when none is chosen', () => {
    const stage = pfStage(1e9, ['ensemble', ...grunts(24)], grunts(5))
    expect(PureFiction.notes(stage, { buff: resolveStageBuff(stage, 'Delirium') }).modelled.join(' ')).toMatch(/Cacophony 3031354 "Delirium" \(FantasticStory_PlusAbility_2212/)
    expect(PureFiction.notes(stage).notModelled.join(' ')).toMatch(/no Cacophony is chosen/)
    // An option whose binding has no effects entry: chosen, not applied, a warning.
    const odd = parseStage({ ...JSON.parse(JSON.stringify(PF_FILE(['ensemble', ...grunts(24)], grunts(5)))), pf: { ...PF_FILE(['ensemble', ...grunts(24)], grunts(5)).pf, grit: { ...PF_FILE(['ensemble', ...grunts(24)], grunts(5)).pf.grit, cacophony_choices: [{ id: 1, name: 'Mystery', params: [1], text: 'x' }] } } })
    const mystery = resolveStageBuff(odd, 'Mystery')
    expect(mystery).toMatchObject({ known: false, effects: [] })
    expect(PureFiction.notes(odd, { buff: mystery }).notModelled.join(' ')).toMatch(/Cacophony 1 "Mystery" \(binding unknown\) has no effects .* not applied/)
  })

  it('PF no longer warns that respawns miss the kits\' on-enter effects (they get them through unitAdded; TH-D, 2026-12-13)', () => {
    const stage = pfStage(1e9, ['ensemble', ...grunts(24)], grunts(5))
    const notes = PureFiction.notes(stage, { buff: resolveStageBuff(stage, 'Delirium') })
    expect(notes.notModelled.join(' ')).not.toMatch(/on enter|entering mid-wave/)
    expect(notes.notModelled).toEqual([])
  })
})

// ---------------------------------------------------------------- the data and the primitives

describe('data/stage-buffs', () => {
  it('every option of the current periods has effects; options.json agrees with the stage files (ids, names, params)', () => {
    const lib = loadStageBuffLibrary()
    const options = (JSON.parse(readFileSync(repoPath('data/stage-buffs/options.json'), 'utf8')) as { options: Record<string, { name: string, params: number[] }> }).options
    for (const id of ['pf-2028-4-node1', 'pf-2028-4-node2', 'pf-2028-4-node3', 'as-3023-4-node1', 'as-3023-4-node2', 'as-3023-4-node3']) {
      for (const c of stageBuffChoices(loadStage(id), lib)) {
        expect(c.known, `${id} ${c.name}`).toBe(true)
        expect(c.effects.length).toBeGreaterThan(0)
        expect(options[c.id]).toMatchObject({ name: c.name, params: c.params })
      }
    }
  })

  it('every parameter an effect names exists on the options that use it', () => {
    const lib = loadStageBuffLibrary()
    const options = (JSON.parse(readFileSync(repoPath('data/stage-buffs/options.json'), 'utf8')) as { options: Record<string, { params: number[], binding: string }> }).options
    for (const [id, o] of Object.entries(options)) {
      const effects = lib.effects.get(o.binding)
      if (!effects) continue
      const refs = JSON.stringify(effects).match(/"-?\$\d+"/g) ?? []
      for (const r of refs) expect(() => paramValue(JSON.parse(r) as string, o.params, `${id}`)).not.toThrow()
    }
  })
})

describe('effect primitives (src/modes/stageEffects.ts)', () => {
  it('rejects malformed data, naming each problem', () => {
    expect(() => parseEffects([{ type: 'buff', stat: 'NOPE', value: '$1' }], 'x')).toThrow(/x.effects\[0\].stat: "NOPE" is not one of/)
    expect(() => parseEffects([{ type: 'buff', stat: 'ATK', value: '$0' }], 'x')).toThrow(/value: must be a number or "\$n"/)
    expect(() => parseEffects([{ type: 'punchline', amount: 1, on: { event: 'action-start', attack: true } }], 'x')).toThrow(/only an 'action-end' trigger/)
    expect(() => parseEffects([{ type: 'grit', per_enemy_hit: 1, on: { event: 'action-start' } }], 'x')).toThrow(/needs an 'action-end' trigger/)
    expect(() => parseEffects([{ type: 'buff', stat: 'ATK', value: 1, who: 'memosprites', damage_types: ['SKILL'] }], 'x')).toThrow(/leave damage_types out/)
    expect(() => parseEffects([{ type: 'teleport' }], 'x')).toThrow(/not a known primitive/)
    expect(parseEffects([{ type: 'enemy-res', elements: ['Fire'], value: '-$1' }], 'x')).toHaveLength(1)
  })

  it('parameters: "$n" is ParamList[n-1], "-$n" its negative; a missing one is an error', () => {
    expect(paramValue('$2', [0.1, 0.2], 'x')).toBe(0.2)
    expect(paramValue('-$1', [0.4], 'x')).toBe(-0.4)
    expect(paramValue(7, [], 'x')).toBe(7)
    expect(() => paramValue('$3', [1, 2], 'opt')).toThrow(/opt: the option has no parameter #3/)
  })

  it('enemy-res changes only the named elements, from the profile RES where the element has none', () => {
    const spec = { profile: { res: 0.2 }, res: { Fire: 0.1 } } as unknown as Parameters<typeof applyEnemyEffects>[3]
    const out = applyEnemyEffects([{ type: 'enemy-res', elements: ['Fire', 'Wind'], value: '-$1' }], [0.4], 'x', spec)
    expect(out.res!.Fire).toBeCloseTo(-0.3, 9)
    expect(out.res!.Wind).toBeCloseTo(-0.2, 9)
    expect(out.res!.Ice).toBeUndefined()
    expect(spec.res!.Fire).toBe(0.1)
  })

  const battleWith = (effects: StageEffect[], params: number[], members: MemberSetup[], hooks = {}) => {
    const { battle } = run(asStage(), members, members.flatMap((m) => basic(m.key)), 1)
    return { battle, fx: new StageEffects(battle, effects, params, 'Test', hooks, 'test') }
  }

  it('buff scopes: all (team), position1 (self, first only), memosprites (MEMO), if team_has_path, while conditions', () => {
    const team = [member('a', fireKit({})), member('b', elationKit())]
    let surging = false
    const { fx } = battleWith([
      { type: 'buff', stat: 'ATK_PERCENT', value: '$1' },
      { type: 'buff', stat: 'CRIT_DMG', value: '$2', who: 'position1' },
      { type: 'buff', stat: 'DEF_PEN', value: 0.2, who: 'memosprites' },
      { type: 'buff', stat: 'BREAK_EFFICIENCY', value: 0.5, if: { team_has_path: 'Elation' } },
      { type: 'buff', stat: 'BREAK_EFFICIENCY', value: 0.7, if: { team_has_path: 'Nihility' } },
      { type: 'buff', stat: 'DMG_PERCENT', value: 0.5, while: 'surging-grit' },
      { type: 'buff', stat: 'DMG_PERCENT', value: 0.25, damage_types: ['SKILL', 'ULT'], while: 'not-surging-grit' },
    ], [0.1, 0.4], team, { surging: () => surging })
    const a = fx.injectedBuffs('a').map((b) => [b.stat, b.value, b.target, b.damageType ?? '-'])
    expect(a).toEqual([
      ['ATK_PERCENT', 0.1, 'team', '-'], ['CRIT_DMG', 0.4, 'self', '-'], ['DEF_PEN', 0.2, 'team', 'MEMO'], ['BREAK_EFFICIENCY', 0.5, 'team', '-'],
      ['DMG_PERCENT', 0.25, 'team', 'SKILL'], ['DMG_PERCENT', 0.25, 'team', 'ULT'],
    ])
    expect(fx.injectedBuffs('b').map((b) => b.stat)).not.toContain('CRIT_DMG')
    surging = true
    expect(fx.injectedBuffs('b').filter((b) => b.stat === 'DMG_PERCENT').map((b) => b.value)).toEqual([0.5])
  })

  it('triggers: action kinds and who; Punchline per trigger; Grit x expected enemies hit while the condition holds', () => {
    const grit: number[] = []
    const { battle } = battleWith([], [], [member('a', fireKit({})), member('b', fireKit({}))])
    let surging = false
    const fx = new StageEffects(battle, [
      { type: 'grit', per_enemy_hit: '$1', on: { event: 'action-end', kinds: ['basic'], attack: true }, while: 'not-surging-grit' },
      { type: 'punchline', amount: '$2', on: { event: 'action-end', kinds: ['skill'], who: 'position1' } },
    ], [3, 5], 'T', { surging: () => surging, addGrit: (n: number) => grit.push(n) }, 't')
    const punch: number[] = []
    battle.timeline.bus.on('punchlineChanged', (e) => { if (e.source === 'stage-buff') punch.push(e.delta) })
    const emit = (actor: string, kind: 'basic' | 'skill', hit: number) => battle.timeline.bus.emit('actionUsed', {
      actor, action: kind, kind, serial: 1, at: 0, cycle: 1, damage: 0, skillPointsBefore: 3, skillPointsAfter: 3,
      enemiesHit: [], hitChance: {}, expectedEnemiesHit: hit, debuffed: [], debuffChance: {},
    })
    emit('a', 'basic', 2.5)
    emit('a', 'basic', 0)
    emit('a', 'skill', 1)
    emit('b', 'skill', 1)
    surging = true
    emit('b', 'basic', 1)
    expect(grit).toEqual([7.5])
    expect(punch).toEqual([5])
    expect(fx.ahaSpd()).toBe(0)
  })

  it('a grit effect outside Pure Fiction is an error', () => {
    const { battle } = battleWith([], [], [member('a', fireKit({}))])
    expect(() => new StageEffects(battle, [{ type: 'grit', per_enemy_hit: 1, on: { event: 'action-end' } }], [], 'G')).toThrow(/needs Pure Fiction/)
  })

  it('vulnerability() and ahaSpd() read only the effects active now', () => {
    let surging = false
    const { fx } = battleWith([
      { type: 'buff', stat: 'VULNERABILITY', value: '$1', damage_types: ['ELATION'], while: 'surging-grit' },
      { type: 'buff', stat: 'VULNERABILITY', value: 0.1 },
      { type: 'buff', stat: 'VULNERABILITY', value: 0.05, damage_types: ['SKILL'] },
      { type: 'aha-spd', value: '$2', while: 'surging-grit' },
    ], [0.3, 20], [member('a', fireKit({}))], { surging: () => surging })
    expect(fx.vulnerability('ELATION')).toBeCloseTo(0.1, 9)
    expect(fx.ahaSpd()).toBe(0)
    surging = true
    expect(fx.vulnerability('ELATION')).toBeCloseTo(0.4, 9)
    expect(fx.ahaSpd()).toBe(20)
  })

  it('a "character" trigger skips memosprite actions (owner set); "memosprite" takes only those', () => {
    const { battle } = battleWith([], [], [member('a', fireKit({}))])
    new StageEffects(battle, [
      { type: 'punchline', amount: 10, on: { event: 'action-start', kinds: ['ultimate', 'skill'], who: 'character' } },
      { type: 'punchline', amount: 1, on: { event: 'action-start', who: 'memosprite' } },
    ], [], 'C', {}, 'c')
    const punch: number[] = []
    battle.timeline.bus.on('punchlineChanged', (e) => { if (e.source === 'stage-buff') punch.push(e.delta) })
    battle.timeline.bus.emit('actionStarted', { actor: 'a', action: 'ultimate', kind: 'ultimate', serial: 1, at: 0 })
    battle.timeline.bus.emit('actionStarted', { actor: 'a.memo', owner: 'a', action: 'memo_skill', kind: 'skill', serial: 2, at: 0 })
    expect(punch).toEqual([10, 1])
  })

  it('the data: Euphoria\'s Aha SPD and Elation DMG taken hold only during Surging Grit', () => {
    const euphoria = resolveStageBuff(loadStage('pf-2028-4-node1'), 'Euphoria')
    let surging = false
    const { fx } = battleWith(euphoria.effects, euphoria.params, [member('a', fireKit({}))], { surging: () => surging, addGrit: () => undefined })
    expect([fx.ahaSpd(), fx.vulnerability('ELATION')]).toEqual([0, 0])
    surging = true
    expect(fx.ahaSpd()).toBe(20)
    expect(fx.vulnerability('ELATION')).toBeCloseTo(0.3, 9)
  })
})
