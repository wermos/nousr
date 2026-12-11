import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EnemySpec } from '../battle/enemies'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { SolitaryHealing, solitaryHealingBuffId } from '../equipment/solitaryHealing'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { ashenRoastId, e4AtkDownId, e6ResDownId, Jiaoqiu, jiaoqiuScalings, zoneHaloId, zoneId } from './jiaoqiu'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const JQ = 'jq'
const ROAST = ashenRoastId(JQ)
const HALO = zoneHaloId(JQ)

/**
 * Prices per 100% ATK, so every price shows the Ashen Roast count it was priced with: Jiaoqiu's BASIC / SKILL / ULT hit 0 is
 * 1,000 + 100 x `ashenRoastStacks`; his DOT hit is 2,000 per 100% at Fribbels' multiple (180%, + 300% with E2), and 0 without a stack
 * (as Fribbels: `atkScaling` 0), times a landing factor min(1, 1.25 x (1 - the enemy's Effect RES)) as Fribbels' (reported as
 * `dotLanding`; 1 with no Effect RES). Another ally's BASIC is 1,000.
 */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      if (request.attacker.characterId !== '1218') return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 100 }] })
      const e = request.attacker.eidolon
      const s = jiaoqiuScalings(e)
      const stacks = Number(request.attacker.characterConditionals?.ashenRoastStacks ?? 0)
      const unit = 1000 + 100 * stacks
      const hit = (scaling: number) => ({ damage: unit * scaling, scaling })
      const dot = stacks > 0 ? s.dot + (e >= 2 ? 3 : 0) : 0
      const landing = Math.min(1, 1.25 * (1 - (request.enemy?.effectResistance ?? 0)))
      return fakeResult({
        BASIC: [hit(s.basic)],
        SKILL: [hit(s.skill)],
        ULT: [hit(s.ult)],
        DOT: [{ damage: 2000 * dot * landing, scaling: dot, dotLanding: landing }],
        BREAK: [{ damage: 100 }],
      })
    },
  }
}

/** Another kit: a Basic ATK on the primary. */
const Ally: Kit = {
  characterId: 'ally',
  path: 'Destruction',
  element: 'Lightning',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }),
          ),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

interface Options extends Partial<BattleSetup> {
  eidolon?: number
  levels?: LevelView
  energyRegen?: number
  superimposition?: number
  /** Jiaoqiu's base SPD (default 1: he never takes a turn unless a test moves him up). */
  spd?: number
}

const enemyProfile = (id: string, hp: number) => ({ ...profile, id, hp, spd: 1 })
const spec = (name: string, hp: number): EnemySpec => ({ profile: enemyProfile(name, hp), name, weaknesses: ['Fire'], rank: 'elite' })
const stage = (waves: number[][]) => ({
  profile: enemyProfile('w', waves[0]![0]!),
  enemyCount: Math.max(...waves.map((w) => w.length)),
  stage: { id: 't', targeting: 'highest-hp' as const, waves: waves.map((w, i) => w.map((hp, j) => spec(`w${i}e${j}`, hp))) },
})

function setup(options: Options = {}) {
  const { eidolon = 0, levels, energyRegen = 0, superimposition = 1, spd = 1, ...overrides } = options
  const requests: DamageRequest[] = []
  const jq: MemberSetup = {
    key: JQ,
    kit: Jiaoqiu,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: spd, energyRegen },
    kernel: { unit: { characterId: '1218', lightConeId: '24003', eidolon, superimposition }, build: noBuild },
    equipment: { lightCone: SolitaryHealing, sets: [] },
    ...(levels && { levels }),
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: Ally,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
    kernel: { unit: { characterId: 'ally', lightConeId: '20000', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  const members = [jq, ally]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 5,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests),
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const self = battle.member(JQ).instance
  const use = (action: string) => self.actions[action]!.use()
  const ult = () => {
    battle.party.setEnergy(JQ, 100)
    use('ultimate')
  }
  const stacks = (enemy: string) => battle.timeline.modifiers.get(enemy, ROAST)?.stacks ?? 0
  const all = () => battle.enemies.ids.map(stacks)
  const q = (name: string) => self.quantities![name]!()
  const cone = () => battle.member(JQ).equipmentInstances[0]!.attackerState!(battle.primary).lightConeConditionals
  const step = () => battle.timeline.step((turn: TurnInfo) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
  /** `unit` takes its next turn now. */
  const turnOf = (unit: string) => {
    battle.timeline.advance(unit, 1)
    const s = step()
    expect(s).toMatchObject({ kind: 'turn', unit })
  }
  const start = (techniques = false) => self.onBattleStart?.({ techniques })
  return { battle, requests, dealt, self, use, ult, stacks, all, q, cone, turnOf, start }
}

const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 9)

describe('Jiaoqiu: scalings and identity', () => {
  it('E0 / E3 / E5 / E6 multiples, from the in-game text (Lv6 / Lv10 / Lv10 / Lv10; E3 Lv7 / Lv12, E5 Lv12)', () => {
    expect(jiaoqiuScalings(0)).toEqual({ basic: 1, skill: 1.5, skillAdjacent: 0.9, ult: 1, dot: 1.8, talentStacks: 1, maxStacks: 5 })
    expect(jiaoqiuScalings(1)).toMatchObject({ talentStacks: 2, maxStacks: 5 })
    expect(jiaoqiuScalings(3)).toMatchObject({ basic: 1.1, skill: 1.65, skillAdjacent: 0.99, ult: 1, dot: 1.8 })
    expect(jiaoqiuScalings(5)).toMatchObject({ basic: 1.1, skill: 1.65, ult: 1.08, dot: 1.98, maxStacks: 5 })
    expect(jiaoqiuScalings(6)).toMatchObject({ maxStacks: 9 })
  })

  it('the multiples are the level table\'s at the maximum level of each eidolon', () => {
    const table = loadLevelTable('1218', 0)!
    for (const e of [0, 3, 5]) {
      const lv = new LevelView(table, maxLevels(table, e), e)
      const s = jiaoqiuScalings(e)
      close(lv.value('basic', '121801', 0), s.basic)
      close(lv.value('skill', '121802', 0), s.skill)
      close(lv.value('skill', '121802', 1), s.skillAdjacent)
      close(lv.value('ult', '121803', 0), s.ult)
      close(lv.value('talent', '121804', 5), s.dot)
      // Zone: 6 triggers, 3 turns; Ashen Roast: cap 5, 2 turns.
      expect([lv.value('ult', '121803', 3), lv.value('ult', '121803', 4), lv.value('talent', '121804', 3), lv.value('talent', '121804', 4)]).toEqual([3, 6, 5, 2])
    }
  })

  it('is a Nihility Fire character with 100 energy, version 0, every ability and major trace followed', () => {
    expect(Jiaoqiu).toMatchObject({ characterId: '1218', path: 'Nihility', element: 'Fire', maxEnergy: 100, abilityVersions: [0] })
    expect(Jiaoqiu.levelsModelled).toEqual({ abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] })
  })
})

describe('Basic ATK and Skill', () => {
  it('Basic ATK: +1 SP, +20 energy, toughness 30; the Talent\'s stack lands BEFORE the hit (priced at 1 stack)', () => {
    const t = setup()
    const target = t.battle.primary
    const toughness = t.battle.enemies.toughness(target)
    t.use('basic')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.party.get(JQ).energy).toBe(20)
    expect(t.battle.enemies.toughness(target)).toBe(toughness - 30)
    expect(t.dealt.map((d) => [d.enemy, d.ability, d.scaling, d.damage])).toEqual([[target, 'BASIC', 1, 1100]])
    expect(t.stacks(target)).toBe(1)
    expect(t.battle.timeline.modifiers.get(target, ROAST)).toMatchObject({ debuff: true, flags: ['STAT_DOT', 'STAT_DOT_Burn'], duration: { turns: 2, tick: 'turnStart' } })
  })

  it('E1: the Talent gives 2 stacks', () => {
    const t = setup({ eidolon: 1 })
    t.use('basic')
    expect(t.stacks(t.battle.primary)).toBe(2)
    expect(t.dealt[0]!.damage).toBe(1200)
  })

  it('Skill: -1 SP, +30 energy; Talent stack on the 3 it hits before the damage, then 1 more on the primary after', () => {
    const t = setup()
    const target = t.battle.primary
    const adjacent = t.battle.adjacentEnemies(target)
    expect(adjacent).toHaveLength(2)
    const toughness = t.battle.enemies.ids.map((x) => t.battle.enemies.toughness(x))
    t.use('skill')
    expect(t.battle.skillPoints).toBe(2)
    expect(t.battle.party.get(JQ).energy).toBe(30)
    // 150% at 1,100 per 100% on the primary, 90% on each neighbour: priced before the second stack.
    const byEnemy = Object.fromEntries(t.dealt.map((d) => [d.enemy, d.damage]))
    close(byEnemy[target]!, 1650)
    for (const x of adjacent) close(byEnemy[x]!, 990)
    expect(t.stacks(target)).toBe(2)
    for (const x of adjacent) expect(t.stacks(x)).toBe(1)
    const after = t.battle.enemies.ids.map((x) => t.battle.enemies.toughness(x))
    expect(t.battle.enemies.ids.map((x, i) => toughness[i]! - after[i]!)).toEqual(t.battle.enemies.ids.map((x) => (x === target ? 60 : 30)))
  })

  it('E1 Skill: 3 on the primary, 2 on each neighbour; the cap is 5 (E6: 9)', () => {
    const t = setup({ eidolon: 1 })
    t.use('skill')
    const target = t.battle.primary
    expect(t.stacks(target)).toBe(3)
    t.use('skill')
    expect(t.stacks(target)).toBe(5)
    const u = setup({ eidolon: 6 })
    for (let i = 0; i < 3; i++) u.use('skill')
    expect(u.stacks(u.battle.primary)).toBe(9)
  })

  // acct-integration (2026-12-11): friend-gear's behavior flags meet kit-jiaoqiu's `dot`. Ashen Roast (`MAvatar_Jiaoqiu_00_Debuff_Flavor`)
  // carries STAT_DOT, so a DoT count by flag (Prisoner in Deep Confinement: `countPresent` of STAT_DOT) sees it: ONE DoT however many
  // stacks (one debuff with a stack count). After two Skills the primary holds 4 stacks (2 + 2) and each neighbour 2: 1 DoT each.
  it('Ashen Roast carries STAT_DOT as well as dot: a DoT count by flag sees one per enemy, whatever the stacks', () => {
    const t = setup()
    t.use('skill')
    t.use('skill')
    const target = t.battle.primary
    const hit = [target, ...t.battle.adjacentEnemies(target)]
    expect(hit.map((x) => t.stacks(x))).toEqual([4, 2, 2])
    const dots = (x: string) => t.battle.countPresent(x, (m) => m.flags.includes('STAT_DOT'))
    expect(hit.map(dots)).toEqual([1, 1, 1])
    expect(t.battle.timeline.modifiers.get(target, ROAST)).toMatchObject({ flags: ['STAT_DOT', 'STAT_DOT_Burn'] })
  })

  it('every Ashen Roast he puts on in an action counts as a debuff that action inflicted (Acheron\'s Slashed Dream)', () => {
    const t = setup()
    const used: EngineEvents['actionUsed'][] = []
    t.battle.timeline.bus.on('actionUsed', (a) => used.push(a))
    t.use('skill')
    expect([...used[0]!.debuffed].sort()).toEqual([...t.battle.enemies.ids].sort())
  })
})

describe('Ultimate and the Zone', () => {
  it('raises every enemy to the highest count (0 included), then the Zone, then +1 each, then 100% AoE priced at the new count', () => {
    const t = setup()
    const [a, b, c] = t.battle.enemies.ids as [string, string, string]
    t.battle.timeline.modifiers.apply({ id: ROAST, target: a, source: JQ, stacks: 3, debuff: true, flags: ['STAT_DOT'] })
    t.battle.timeline.modifiers.apply({ id: ROAST, target: c, source: JQ, stacks: 1, debuff: true, flags: ['STAT_DOT'] })
    t.ult()
    expect(t.all()).toEqual([4, 4, 4])
    expect(t.dealt.map((d) => [d.enemy, d.ability, d.damage])).toEqual([[a, 'ULT', 1400], [b, 'ULT', 1400], [c, 'ULT', 1400]])
    expect(t.battle.party.get(JQ).energy).toBe(5)
    expect(t.q('zone_active')).toBe(true)
    expect(t.q('zone_turns_left')).toBe(3)
    expect(t.q('zone_triggers_left')).toBe(6)
    for (const x of [a, b, c]) expect(t.battle.timeline.modifiers.get(x, HALO)).toMatchObject({ debuff: true })
    expect(t.battle.timeline.modifiers.get(JQ, zoneId(JQ))?.duration).toMatchObject({ turns: 3, tick: 'turnStart' })
  })

  it('with no Ashen Roast on the field: 1 stack each (the Talent\'s), no raise', () => {
    const t = setup()
    t.ult()
    expect(t.all()).toEqual([1, 1, 1])
  })

  it('an enemy\'s action adds 1 stack (no E1 bonus), once per enemy per turn, 6 per Zone; the Ultimate resets the count', () => {
    const t = setup({ eidolon: 1 })
    t.ult()
    const [a, b] = t.battle.enemies.ids as [string, string]
    expect(t.all()).toEqual([2, 2, 2])
    t.battle.timeline.bus.emit('enemyAction', { enemy: a, attack: 'x' })
    t.battle.timeline.bus.emit('enemyAction', { enemy: a, attack: 'x' })
    expect(t.stacks(a)).toBe(3)
    expect(t.q('zone_triggers_left')).toBe(5)
    // The flag clears at that enemy's turn end.
    t.battle.timeline.bus.emit('turnEnd', { unit: a, serial: 1, index: 1, at: 0, cycle: 1 })
    for (let i = 0; i < 6; i++) {
      t.battle.timeline.bus.emit('enemyAction', { enemy: i % 2 === 0 ? a : b, attack: 'x' })
      t.battle.timeline.bus.emit('turnEnd', { unit: i % 2 === 0 ? a : b, serial: 1, index: 1, at: 0, cycle: 1 })
    }
    // 1 + 5 more = 6 triggers: a got 3 in the loop (cap 5), b got 2.
    expect(t.q('zone_triggers_left')).toBe(0)
    expect([t.stacks(a), t.stacks(b)]).toEqual([5, 4])
    t.ult()
    expect(t.q('zone_triggers_left')).toBe(6)
  })

  it('the Zone lasts 3 of his turns (count drops at each turn start), then the halos go; an enemy\'s action does nothing more', () => {
    const t = setup()
    t.ult()
    t.turnOf(JQ)
    expect(t.q('zone_turns_left')).toBe(2)
    t.turnOf(JQ)
    expect(t.q('zone_turns_left')).toBe(1)
    t.turnOf(JQ)
    expect(t.q('zone_active')).toBe(false)
    for (const x of t.battle.enemies.ids) expect(t.battle.timeline.modifiers.has(x, HALO)).toBe(false)
    const before = t.all()
    t.battle.timeline.bus.emit('enemyAction', { enemy: t.battle.enemies.ids[0]!, attack: 'x' })
    expect(t.all()).toEqual(before)
  })

  it('dispelled when he is knocked down', () => {
    const t = setup()
    t.ult()
    t.battle.party.knockDown(JQ)
    expect(t.q('zone_active')).toBe(false)
    for (const x of t.battle.enemies.ids) expect(t.battle.timeline.modifiers.has(x, HALO)).toBe(false)
  })

  it('E4: an ATK-down debuff on every enemy while the Zone exists (counted, not priced)', () => {
    const t = setup({ eidolon: 4 })
    const x = t.battle.enemies.ids[0]!
    t.ult()
    expect(t.battle.timeline.modifiers.get(x, e4AtkDownId(JQ))).toMatchObject({ debuff: true })
    // Ashen Roast + halo + E4.
    expect(t.battle.debuffCount(x)).toBe(3)
    t.battle.party.knockDown(JQ)
    expect(t.battle.timeline.modifiers.has(x, e4AtkDownId(JQ))).toBe(false)
  })

  it('a dispel takes Ashen Roast and the halo; the Zone puts the halo back', () => {
    const t = setup()
    t.ult()
    const x = t.battle.enemies.ids[0]!
    for (const m of [...t.battle.timeline.modifiers.on(x)]) if (m.debuff) t.battle.timeline.modifiers.remove(x, m.id)
    t.battle.timeline.bus.emit('enemyDebuffsDispelled', { enemy: x, at: 0 })
    expect(t.stacks(x)).toBe(0)
    expect(t.battle.timeline.modifiers.has(x, HALO)).toBe(true)
  })
})

describe('Ashen Roast DoT', () => {
  it('ticks at the enemy\'s turn start, 180% x the kernel\'s DOT per 100%, for 2 turns; a DoT, not a hit', () => {
    const t = setup()
    const resolved: string[] = []
    t.battle.timeline.bus.on('attackResolved', (a) => resolved.push(a.attacker))
    t.use('basic')
    const x = t.battle.primary
    resolved.length = 0
    t.dealt.length = 0
    t.turnOf(x)
    expect(t.dealt.filter((d) => d.kind === 'DOT').map((d) => [d.enemy, d.ability, d.scaling, d.damage])).toEqual([[x, 'DOT', 1.8, 3600]])
    expect(resolved.filter((r) => r === JQ)).toEqual([])
    expect(t.stacks(x)).toBe(1)
    t.dealt.length = 0
    t.turnOf(x)
    expect(t.dealt.filter((d) => d.kind === 'DOT')).toHaveLength(1)
    expect(t.stacks(x)).toBe(0)
    t.dealt.length = 0
    t.turnOf(x)
    expect(t.dealt.filter((d) => d.kind === 'DOT')).toHaveLength(0)
  })

  it('E2: +300% (480% in all); it stays when he is downed (no RemoveWhenCasterDead)', () => {
    const t = setup({ eidolon: 2 })
    t.use('basic')
    const x = t.battle.primary
    t.battle.party.knockDown(JQ)
    t.dealt.length = 0
    t.turnOf(x)
    expect(t.dealt.filter((d) => d.kind === 'DOT').map((d) => [d.scaling, d.damage])).toEqual([[4.8, 9600]])
  })

  it('the enemy\'s action in the Zone refreshes it: its turn start ticks, its action re-applies for 2 more turns', () => {
    const t = setup()
    t.ult()
    const x = t.battle.enemies.ids[0]!
    t.turnOf(x)
    // Ticked to 1, then its action added a stack and refreshed it to 2.
    expect(t.stacks(x)).toBe(2)
    expect(t.battle.timeline.modifiers.get(x, ROAST)!.turnsLeft).toBe(2)
  })
})

describe('traces, levels and conditionals', () => {
  it('B1: +15 energy at battle start, scaled by ERR; B2 is ehrToAtkBoost; locked traces turn them off', () => {
    const t = setup({ energyRegen: 0.2 })
    t.start()
    close(t.battle.party.get(JQ).energy, 18)
    expect(t.self.attackerState(t.battle.primary).characterConditionals).toMatchObject({ ehrToAtkBoost: true })
    const table = loadLevelTable('1218', 0)!
    const off = { ...maxLevels(table, 0), majorTraces: [false, false, false] }
    const u = setup({ levels: new LevelView(table, off, 0) })
    u.start()
    expect(u.battle.party.get(JQ).energy).toBe(0)
    expect(u.self.attackerState(u.battle.primary).characterConditionals).toMatchObject({ ehrToAtkBoost: false })
  })

  it('the switches per enemy, for his hits and his teammates\': stacks and the Zone\'s halo', () => {
    const t = setup()
    const [a, b] = t.battle.enemies.ids as [string, string]
    t.battle.timeline.modifiers.apply({ id: ROAST, target: a, source: JQ, stacks: 3, debuff: true, flags: ['STAT_DOT'] })
    expect(t.self.attackerState(a).characterConditionals).toEqual({ ashenRoastStacks: 3, ultFieldActive: false, e1DmgBoost: true, e6ResShred: true, ehrToAtkBoost: true, e2Dot: true })
    expect(t.self.teammateState(t.battle.member('ally'), b).characterConditionals).toEqual({ ashenRoastStacks: 0, ultFieldActive: false, e1DmgBoost: true, e6ResShred: true })
    t.ult()
    expect(t.self.teammateState(t.battle.member('ally'), b).characterConditionals).toMatchObject({ ashenRoastStacks: 4, ultFieldActive: true })
    // The ally's hit is priced with them.
    t.battle.member('ally').instance.actions.basic!.use()
    const req = t.requests.filter((r) => r.attacker.characterId === 'ally').at(-1)!
    expect(req.teammates.find((m) => m.characterId === '1218')!.characterConditionals).toMatchObject({ ashenRoastStacks: 4, ultFieldActive: true })
  })

  it('levels below the maximum (Basic Lv5, Skill Lv8, Ult Lv8, Talent Lv8): multiples by the table\'s ratio, vulnerabilities injected', () => {
    const table = loadLevelTable('1218', 0)!
    const max = maxLevels(table, 0)
    const levels = { ...max, abilities: { ...max.abilities, basic: 5, skill: 8, ult: 8, talent: 8 } }
    const t = setup({ levels: new LevelView(table, levels, 0) })
    t.use('basic')
    t.use('skill')
    t.ult()
    const scale = (ability: string) => t.dealt.filter((d) => d.ability === ability).map((d) => d.scaling)
    close(scale('BASIC')[0]!, 0.9)
    // Skill Lv8 (data/levels/1218.json): 131.25% / 78.75%.
    expect(scale('SKILL').map((x) => Math.round(x * 1e6) / 1e6).sort()).toEqual([0.7875, 0.7875, 1.3125])
    close(scale('ULT')[0]!, 0.9)
    const x = t.battle.primary
    const stacks = t.stacks(x)
    // Talent Lv8: 13.125% + 4.375% per further stack (the table's), Fribbels' 15% + 5% corrected by the difference.
    const vuln = t.self.attackerState(x).injectedBuffs!.filter((b) => b.stat === 'VULNERABILITY')
    close(vuln.find((b) => b.damageType === undefined)!.value, (0.13125 - 0.15) + (0.04375 - 0.05) * (stacks - 1))
    // Ult Lv8: Zone 13.5%.
    close(vuln.find((b) => b.damageType === 'ULT')!.value, 0.135 - 0.15)
    close(t.battle.enemyDebuffs(x).vulnerability, 0.13125 + 0.04375 * (stacks - 1))
    // The DoT at Talent Lv8: 157.5%.
    t.dealt.length = 0
    t.turnOf(x)
    close(t.dealt.find((d) => d.kind === 'DOT')!.scaling, 1.575)
  })

  it('Ashen Roast for hits no character makes (Laughter): 15% + 5% per further stack; E6 adds 3% RES per stack', () => {
    const t = setup()
    const x = t.battle.enemies.ids[0]!
    expect(t.battle.enemyDebuffs(x)).toEqual({ vulnerability: 0, defReduction: 0, resReduction: 0 })
    t.battle.timeline.modifiers.apply({ id: ROAST, target: x, source: JQ, stacks: 5, debuff: true, flags: ['STAT_DOT'] })
    close(t.battle.enemyDebuffs(x).vulnerability, 0.35)
    const u = setup({ eidolon: 6 })
    u.battle.timeline.modifiers.apply({ id: ROAST, target: x, source: JQ, stacks: 9, debuff: true, flags: ['STAT_DOT'] })
    close(u.battle.enemyDebuffs(x).vulnerability, 0.165 + 0.055 * 8)
    close(u.battle.enemyDebuffs(x).resReduction, 0.27)
  })

  it('quantities', () => {
    const t = setup()
    expect([t.q('ashen_roast'), t.q('max_ashen_roast'), t.q('enemies_without_ashen_roast'), t.q('zone_active'), t.q('zone_turns_left'), t.q('zone_triggers_left')])
      .toEqual([0, 0, 3, false, 0, 0])
    t.use('skill')
    expect([t.q('ashen_roast'), t.q('max_ashen_roast'), t.q('enemies_without_ashen_roast')]).toEqual([2, 2, 0])
  })
})

describe('Technique, waves, Seared Scent and E6 (a stage)', () => {
  it('Technique: 100% ATK to all at battle entry, then 1 stack each', () => {
    const t = setup({ start: { energy: 0, skillPoints: 3, techniques: true }, cycles: 1 })
    const at: Array<[string, number]> = []
    t.battle.timeline.bus.on('techniqueAttack', () => at.push(...t.battle.enemies.ids.map((x) => [x, t.stacks(x)] as [string, number])))
    t.battle.run()
    // The hit came first (priced at 0 stacks: 1,000), then the stacks.
    expect(t.dealt.filter((d) => d.ability === 'BASIC').slice(0, 3).map((d) => d.damage)).toEqual([1000, 1000, 1000])
    expect(at.map(([, s]) => s)).toEqual([0, 0, 0])
  })

  it('Technique at E1: 1 stack each, not the Talent\'s 2 (its stack is the Technique\'s own; framework review JQ #26)', () => {
    const t = setup({ start: { energy: 0, skillPoints: 3, techniques: true }, cycles: 1, eidolon: 1 })
    const roast: number[] = []
    t.battle.timeline.bus.on('modifierApplied', ({ modifier }) => { if (modifier.id === ROAST) roast.push(modifier.stacks ?? 0) })
    t.battle.run()
    expect(roast.slice(0, 3)).toEqual([1, 1, 1])
  })

  it('Seared Scent: at least 1 stack, even with a count of 0 since the Ultimate (framework review JQ #26)', () => {
    const t = setup(stage([[1e9], [1e9]]))
    // The Zone with no stack seen since an Ultimate (state set directly: the count is 0).
    t.battle.timeline.modifiers.apply({ id: zoneId(JQ), target: JQ, source: JQ, duration: { turns: 3, tick: 'turnStart' } })
    t.battle.enemies.takeDamage(t.battle.enemies.ids[0]!, 2e9)
    t.battle.enemies.settle()
    expect(t.stacks(t.battle.enemies.ids[0]!)).toBe(1)
  })

  it('Seared Scent: a new wave entering while the Zone exists gets the halo and the highest count since the Ultimate', () => {
    for (const b3 of [true, false]) {
      const table = loadLevelTable('1218', 0)!
      const levels = { ...maxLevels(table, 0), majorTraces: [true, true, b3] }
      const t = setup({ ...stage([[1e9], [1e9, 1e9]]), levels: new LevelView(table, levels, 0) })
      t.use('skill')
      t.use('skill')
      t.ult()
      const first = t.battle.enemies.ids[0]!
      expect(t.stacks(first)).toBe(5)
      t.battle.enemies.takeDamage(first, 2e9)
      t.battle.enemies.settle()
      const wave2 = t.battle.enemies.ids
      expect(wave2).toHaveLength(2)
      expect(wave2.map((x) => t.battle.timeline.modifiers.has(x, HALO))).toEqual([true, true])
      expect(wave2.map(t.stacks)).toEqual(b3 ? [5, 5] : [0, 0])
    }
  })

  it('Seared Scent: the highest count the Zone saw, even after it is gone from the field; nothing without a Zone', () => {
    const t = setup(stage([[1e9], [1e9]]))
    t.ult()
    // The only stack the Zone saw is removed from the field; the count since the Ultimate stays 1.
    const first = t.battle.enemies.ids[0]!
    t.battle.timeline.modifiers.remove(first, ROAST)
    t.battle.enemies.takeDamage(first, 2e9)
    t.battle.enemies.settle()
    expect(t.stacks(t.battle.enemies.ids[0]!)).toBe(1)
    const u = setup(stage([[1e9], [1e9]]))
    u.battle.enemies.takeDamage(u.battle.enemies.ids[0]!, 2e9)
    u.battle.enemies.settle()
    expect(u.stacks(u.battle.enemies.ids[0]!)).toBe(0)
  })

  it('E6: a defeated enemy\'s stacks go to the enemy with the fewest (first in order on a tie), up to 9; the RES debuff goes with Ashen Roast', () => {
    const t = setup({ ...stage([[1e9, 1e9, 1e9]]), eidolon: 6 })
    const [a, b, c] = t.battle.enemies.ids as [string, string, string]
    const put = (x: string, n: number) => t.battle.timeline.modifiers.apply({ id: ROAST, target: x, source: JQ, stacks: n, debuff: true, flags: ['STAT_DOT'] })
    put(a, 6)
    put(b, 2)
    put(c, 4)
    t.battle.enemies.takeDamage(a, 2e9)
    t.battle.enemies.settle()
    expect([t.stacks(b), t.stacks(c)]).toEqual([8, 4])
    expect(t.battle.timeline.modifiers.has(b, e6ResDownId(JQ))).toBe(true)
    t.battle.timeline.modifiers.remove(b, ROAST)
    expect(t.battle.timeline.modifiers.has(b, e6ResDownId(JQ))).toBe(false)
  })
})

describe('Solitary Healing (24003)', () => {
  it('his Ultimate: DoT +24% (postUltDotDmgBuff) for 2 of his turns, counted at turn end', () => {
    const t = setup()
    expect(t.cone()).toEqual({ postUltDotDmgBuff: false })
    t.ult()
    expect(t.cone()).toEqual({ postUltDotDmgBuff: true })
    expect(t.battle.timeline.modifiers.get(JQ, solitaryHealingBuffId(JQ))?.duration).toMatchObject({ turns: 2, tick: 'turnEnd' })
    t.turnOf(JQ)
    expect(t.cone()).toEqual({ postUltDotDmgBuff: true })
    t.turnOf(JQ)
    expect(t.cone()).toEqual({ postUltDotDmgBuff: false })
  })

  it('an enemy with his DoT defeated by anyone: +4 energy (S5 6), ERR-scaled; none without his DoT or for a forced defeat', () => {
    for (const [superimposition, energy] of [[1, 4], [5, 6]] as const) {
      const t = setup({ ...stage([[1e9, 1e9]]), superimposition })
      const [a, b] = t.battle.enemies.ids as [string, string]
      t.battle.timeline.modifiers.apply({ id: ROAST, target: a, source: JQ, stacks: 1, debuff: true, flags: ['STAT_DOT'] })
      t.battle.enemies.takeDamage(a, 2e9, 0, { unit: 'ally', memosprite: false })
      t.battle.enemies.settle()
      close(t.battle.party.get(JQ).energy, energy)
      // b: a debuff of his that is not a DoT (the halo) gives nothing.
      t.battle.timeline.modifiers.apply({ id: HALO, target: b, source: JQ, debuff: true })
      t.battle.enemies.takeDamage(b, 2e9, 0, { unit: 'ally', memosprite: false })
      t.battle.enemies.settle()
      close(t.battle.party.get(JQ).energy, energy)
    }
    const u = setup({ ...stage([[1e9]]), energyRegen: 0.2 })
    const x = u.battle.enemies.ids[0]!
    u.battle.timeline.modifiers.apply({ id: ROAST, target: x, source: JQ, stacks: 1, debuff: true, flags: ['STAT_DOT'] })
    u.battle.timeline.bus.emit('enemyDefeated', { enemy: x, wave: 1, at: 0, cycle: 1, forced: true })
    expect(u.battle.party.get(JQ).energy).toBe(0)
    u.battle.timeline.bus.emit('enemyDefeated', { enemy: x, wave: 1, at: 0, cycle: 1, killer: { unit: 'ally', memosprite: false } })
    close(u.battle.party.get(JQ).energy, 4.8)
  })

  it('reads the STAT_DOT flag (one DoT representation): Ashen Roast from the kit counts; another unit\'s DoT does not', () => {
    const t = setup(stage([[1e9, 1e9]]))
    const a = t.battle.primary
    const b = t.battle.enemies.ids.find((x) => x !== a)!
    // Someone else's Burn on b (Trend of the Universal Market's flags): not his DoT.
    t.battle.timeline.modifiers.apply({ id: 'other.burn', target: b, source: 'someone', debuff: true, flags: ['STAT_DOT', 'STAT_DOT_Burn'] })
    t.battle.enemies.takeDamage(b, 2e9, 0, { unit: 'ally', memosprite: false })
    t.battle.enemies.settle()
    expect(t.battle.party.get(JQ).energy).toBe(0)
    t.use('basic')
    const before = t.battle.party.get(JQ).energy
    expect(t.battle.timeline.modifiers.get(a, ROAST)?.flags).toEqual(['STAT_DOT', 'STAT_DOT_Burn'])
    t.battle.enemies.takeDamage(a, 2e9, 0, { unit: 'ally', memosprite: false })
    t.battle.enemies.settle()
    close(t.battle.party.get(JQ).energy - before, 4)
  })
})

describe('Battle.dealDot (the engine primitive)', () => {
  it('a DOT damage event with kind DOT, the multiple times the kernel price per 100%; no attack, nothing on a defeated enemy', () => {
    const t = setup(stage([[1e9, 1e9]]))
    const [a, b] = t.battle.enemies.ids as [string, string]
    t.battle.timeline.modifiers.apply({ id: ROAST, target: a, source: JQ, stacks: 2, debuff: true, flags: ['STAT_DOT'] })
    const resolved: unknown[] = []
    t.battle.timeline.bus.on('attackResolved', (x) => resolved.push(x))
    const hp = t.battle.enemies.hp(a)
    expect(t.battle.dealDot({ attacker: JQ, enemy: a, scaling: 1 })).toBe(2000)
    expect(t.dealt.at(-1)).toMatchObject({ attacker: JQ, enemy: a, ability: 'DOT', scaling: 1, damage: 2000, kind: 'DOT' })
    expect(t.battle.enemies.hp(a)).toBe(hp - 2000)
    expect(resolved).toEqual([])
    expect(t.battle.dealDot({ attacker: JQ, enemy: a, scaling: 0 })).toBe(0)
    expect(() => t.battle.dealDot({ attacker: JQ, enemy: a, scaling: Number.NaN })).toThrow(/multiple/)
    expect(() => t.battle.dealDot({ attacker: JQ, enemy: 'nobody', scaling: 1 })).toThrow(/not an enemy/)
    // b has no stack: Fribbels' DOT multiple is 0, so it cannot be priced per 100% (an error, not a silent 0).
    expect(() => t.battle.dealDot({ attacker: JQ, enemy: b, scaling: 1 })).toThrow(/multiple/)
    t.battle.enemies.takeDamage(a, 2e9)
    t.battle.enemies.settle()
    expect(t.battle.dealDot({ attacker: JQ, enemy: a, scaling: 1 })).toBe(0)
  })

  it('divides the kernel\'s landing factor out: a tick of a debuff already counted as landed (framework review JQ #7)', () => {
    // Effect RES 60%: the kernel's DOT is 2,000 x 0.5 per 100%; the tick is the full 2,000.
    const base = stage([[1e9]])
    const resistant = { ...base, stage: { ...base.stage, waves: [[{ ...base.stage.waves[0]![0]!, effectRes: 0.6 }]] } }
    const t = setup(resistant)
    const a = t.battle.enemies.ids[0]!
    t.battle.timeline.modifiers.apply({ id: ROAST, target: a, source: JQ, stacks: 1, debuff: true, flags: ['STAT_DOT'] })
    expect(t.battle.dealDot({ attacker: JQ, enemy: a, scaling: 1 })).toBeCloseTo(2000, 9)
  })
})
