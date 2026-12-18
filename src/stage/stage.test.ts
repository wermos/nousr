import { describe, expect, it } from 'vitest'
import { parseScenario, ScenarioError, stagePeriod } from '../scenario/load'
import { stageBattleSetup } from '../run/run'
import { transformRatio } from '../kits/phainon'
import { loadStage, parseStage, StageError, stageEnemyCount, VORACITY_PARAMS } from './stage'
// @ts-expect-error: a plain .mjs generator module (no types)
import { battleEventSpd, battleEventStat } from '../../tools/gamedata/stages/interactions.mjs'

/** A small stage in the generator's format (framework/endgame/data-report.md). */
function file(over: Record<string, unknown> = {}, enemies: Record<string, unknown> = {}) {
  return {
    format: 'nousr-stage',
    version: 1,
    id: 'test-stage',
    mode: 'moc',
    level: 95,
    cycles: { first: 150, later: 100, limit: 30 },
    period: 'moc-2026-11-survival-of-the-fittest',
    waves: [{ enemies: ['grunt', 'grunt'] }, { enemies: ['boss'] }],
    enemies: {
      grunt: {
        id: 'grunt', name: 'Grunt', rank: 'MinionLv2', level: 95, hp: 1000, atk: 600, def: 1150, spd: 132, toughness: 90,
        weaknesses: ['physical', 'fire'], res: 0.2,
        res_by_element: { physical: 0, fire: 0, ice: 0.2, lightning: 0.4, wind: 0.2, quantum: 0.2, imaginary: 0.2 },
        effect_res: 0.2, control_res: 0, max_phase: 1, pattern: ['hit'], mechanics: [],
        attacks: [{ id: 'hit', target: 'single', multiplier: 2.8, energy: 10, tag: 'Single Target', skill_id: 1, params: [2.8], text: 'x' }],
        ...(enemies.grunt as object),
      },
      boss: {
        id: 'boss', name: 'Boss', rank: 'LittleBoss', hp: 5000, atk: 600, def: 1150, spd: 198, toughness: 360,
        weaknesses: ['ice', 'imaginary'], res_by_element: { ice: 0, imaginary: 0, fire: 0.2 }, max_phase: 2,
        opening: ['lock'], pattern: ['call', 'clamp', 'saw'], extra_actions: { lock: ['saw'] },
        conditional: { call: { else: 'clamp', when: 'its side has fewer than 5 units (AllTeamMember count < 5)' } },
        summons: ['pheasant'],
        mechanics: ['summon:pheasant', 'boss-phases:2', 'dmg-reduction-unbroken', 'voracity-corrosion-3'],
        attacks: [
          { id: 'lock', target: 'none', multiplier: 0, energy: 0, kind: 'lock-on', params: [] },
          { id: 'call', target: 'none', multiplier: 0, energy: 0, kind: 'summon', params: [0.1, 2, 180] },
          { id: 'clamp', target: 'sweep', multiplier: 2.6, energy: 10, nousr_fallback: { target: 'blast', multiplier: 2.6, adjacent_multiplier: 2.6, note: 'sweep' } },
          { id: 'saw', target: 'single', multiplier: 6, energy: 15 },
        ],
        ...(enemies.boss as object),
      },
      pheasant: {
        id: 'pheasant', rank: 'MinionLv2', hp: 600, atk: 600, spd: 132, toughness: 90, weaknesses: ['physical'],
        mechanics: ['voracity-corrosion-3'], voracity_pattern: [1, 0], pattern: ['graze'],
        attacks: [{ id: 'graze', target: 'single', multiplier: 2.8, energy: 10 }],
      },
    },
    voracity: { level: 3, params: { p1: 0.5, p2: 0.8, p3: 1, p4: 3, p5: 1.5 }, ally_buff: { params: [300, 240, 600, 12, 0.3] } },
    ...over,
  }
}

describe('reading a stage file', () => {
  it('reads stats, ranks, per-element RES, weaknesses and effect RES', () => {
    const s = parseStage(file())
    expect(stageEnemyCount(s)).toBe(3)
    const g = s.enemies.grunt!
    expect(g.rank).toBe('minion')
    expect(s.enemies.boss!.rank).toBe('boss')
    expect(g.weaknesses).toEqual(['Physical', 'Fire'])
    expect(g.res).toMatchObject({ Physical: 0, Lightning: 0.4, Ice: 0.2 })
    expect(g.profile).toMatchObject({ hp: 1000, atk: 600, spd: 132, toughness: 90, level: 95, res: 0.2 })
    expect(g.effectRes).toBe(0.2)
    expect(g.profile.attacks[0]).toEqual({ id: 'hit', target: 'single', multiplier: 2.8, adjacentMultiplier: 0, hits: 1, energy: 10 })
  })

  it('reads the turn order: opening, pattern, extra actions, the "fewer than N units" conditional, none turns and fallbacks', () => {
    const b = parseStage(file()).enemies.boss!
    expect(b.opening.map((a) => a.id)).toEqual(['lock'])
    expect(b.profile.pattern.map((a) => a.id)).toEqual(['call', 'clamp', 'saw'])
    expect(b.extraActions.lock!.map((a) => a.id)).toEqual(['saw'])
    expect(b.conditional.call).toMatchObject({ fieldBelow: 5, else: { id: 'clamp' } })
    expect(b.profile.attacks.find((a) => a.id === 'call')).toMatchObject({ target: 'none', kind: 'summon', energy: 0 })
    expect(b.profile.attacks.find((a) => a.id === 'clamp')).toMatchObject({ target: 'blast', multiplier: 2.6, adjacentMultiplier: 2.6 })
    expect(b.summons).toEqual(['pheasant'])
    expect(b.summonCount).toBe(2)
  })

  it('reads Voracity from the stage parameters (p1..p5) and the ally buff', () => {
    const s = parseStage(file())
    expect(s.enemies.boss!.corrosion).toEqual({ level: 3, dieAt: 0.5, revive: 0.8, extra: 1, extraElation: 3, reviveMultiPhase: 1.5 })
    expect(s.enemies.pheasant!.voracityPattern).toEqual([1, 0])
    expect(s.enemies.grunt!.corrosion).toBeUndefined()
    expect(s.bigHelp).toEqual({ atk: 300, def: 240, hp: 600, spd: 12, critDmg: 0.3 })
    const noParams = parseStage(file({ voracity: { level: 3 } }))
    expect(noParams.enemies.boss!.corrosion).toEqual({ level: 3, ...VORACITY_PARAMS[3] })
  })

  it('records what it does not model, for the warnings', () => {
    const s = parseStage(file())
    expect(s.unmodelled).toContainEqual(expect.stringMatching(/^boss: mechanics not modelled: boss-phases:2, dmg-reduction-unbroken/))
    expect(s.unmodelled).toContainEqual(expect.stringMatching(/^boss: 2 phases but no decoded phases in the file/))
    expect(s.unmodelled).toContainEqual(expect.stringMatching(/^boss: attack clamp \("sweep"\) runs as its fallback blast/))
    expect(s.assumptions).toContainEqual(expect.stringMatching(/^boss: each summon action brings 2 of each of pheasant/))
    expect(s.unmodelled.filter((l) => l.startsWith('grunt:'))).toEqual([])
    // Pure Fiction / Apocalyptic Shadow rules are the mode modules' (src/modes), which list what they model and what not.
    const pf = parseStage(file({ mode: 'pf' }))
    expect(pf.unmodelled).not.toContainEqual(expect.stringMatching(/Pure Fiction/))
  })

  it('reads decoded phases: Max HP ratio, each phase\'s turns (inherited when left out), no-action phases and the entry', () => {
    const phases = [
      { phase: 1, hp_ratio: 1, opening: [], pattern: [], acts: false },
      {
        phase: 2, hp_ratio: 2, opening: ['lock'],
        enter: { trigger: 'hp-zero', refill: true, action_delay: 0, dispel: true, kill_summons: true, actions: ['saw'], source: 'x.json: Ctl OnLimboWaitHeal' },
      },
      { phase: 3, hp_ratio: 1.5, stance_ratio: 1.75, stance_ratio_source: 'PhaseStanceRatio = PassiveSkill03 param 1', enter: { trigger: 'hp-zero', refill: true } },
    ]
    const s = parseStage(file({}, { boss: { phases } }))
    const boss = s.enemies.boss!
    expect(boss.maxPhase).toBe(3)
    const [p1, p2, p3] = boss.phases!
    expect(p1).toEqual({ hpRatio: 1, opening: [], pattern: [], acts: false })
    expect(p2!.hpRatio).toBe(2)
    expect(p2!.opening.map((a) => a.id)).toEqual(['lock'])
    // Phase 2 lists no pattern: phase 1's (empty) is kept, and with an opening it acts.
    expect(p2!.pattern).toEqual([])
    expect(p2!.acts).toBe(true)
    expect(p2!.enter).toEqual({ trigger: 'hp-zero', actionDelay: 0, dispel: true, killSummons: true, actions: [boss.profile.attacks.find((a) => a.id === 'saw')] })
    expect(p3!.opening.map((a) => a.id)).toEqual(['lock'])
    expect(p3!.enter).toEqual({ trigger: 'hp-zero', dispel: false, killSummons: false, actions: [] })
    // The toughness bar ratio (PhaseStanceRatio): only on the phase that gives it.
    expect(p3!.stanceRatio).toBe(1.75)
    expect(p2!.stanceRatio).toBeUndefined()
    expect(s.assumptions).toContainEqual(expect.stringMatching(/^boss: phase 3 .*Max HP x1\.5; toughness x1\.75; full HP/))
    // Decoded phases: no "not modelled" line for them, an info line per phase change.
    expect(s.unmodelled.some((l) => /phases|boss-phases/.test(l))).toBe(false)
    expect(s.assumptions).toContainEqual(expect.stringMatching(/^boss: phase 1 has no action in its AI/))
    expect(s.assumptions).toContainEqual(expect.stringMatching(/^boss: phase 2 \(decoded from game data: x\.json: Ctl OnLimboWaitHeal\).*Max HP x2;.*it acts at once; the debuffs on it removed; its summons killed; uses saw at once/))
    // Phase 1 with no turns of its own keeps the enemy's pattern when the phase lists none.
    const own = parseStage(file({}, { boss: { phases: [{ phase: 1, hp_ratio: 1 }, { phase: 2, hp_ratio: 1, enter: { trigger: 'hp-zero', refill: true } }] } }))
    expect(own.enemies.boss!.phases![0]!.pattern.map((a) => a.id)).toEqual(['call', 'clamp', 'saw'])
    expect(own.enemies.boss!.phases![0]!.opening.map((a) => a.id)).toEqual(['lock'])
    expect(own.enemies.boss!.phases![0]!.acts).toBe(true)
    // `acts: false` wins over a pattern (an AI with no usable decision, SPD 0).
    const idle = parseStage(file({}, { boss: { phases: [{ phase: 1, hp_ratio: 1, acts: false }, { phase: 2, hp_ratio: 1, enter: { trigger: 'hp-zero', refill: true } }] } }))
    expect(idle.enemies.boss!.phases![0]!.acts).toBe(false)
    expect(idle.enemies.boss!.phases![1]!.acts).toBe(true)
  })

  it('a one-phase enemy with acts: false and no attacks (no active skill in its AI) takes no turns, without the generic-loop warning', () => {
    const still = parseStage(file({}, { grunt: { attacks: [], pattern: [], acts: false } }))
    expect(still.enemies.grunt!.phases).toEqual([{ hpRatio: 1, opening: [], pattern: [], acts: false }])
    expect(still.unmodelled.some((u) => u.includes('generic loop'))).toBe(false)
    const loop = parseStage(file({}, { grunt: { attacks: [], pattern: [] } }))
    expect(loop.enemies.grunt!.phases).toBeUndefined()
    expect(loop.unmodelled.some((u) => u.includes('grunt') && u.includes('generic loop'))).toBe(true)
  })

  it('warns where the engine runs a phase differently from the data', () => {
    const odd = [
      { phase: 1, hp_ratio: 1 },
      { phase: 2, hp_ratio: null, hp_ratio_source: 'PhaseMaxHPRatio not decoded', stance_ratio: null, stance_ratio_source: 'PhaseStanceRatio not decoded', enter: { trigger: 'event:OnHPChange', refill: false } },
    ]
    const s = parseStage(file({}, { boss: { phases: odd } }))
    expect(s.enemies.boss!.phases![1]!.hpRatio).toBe(1)
    expect(s.unmodelled).toContainEqual(expect.stringMatching(/^boss: phase 2's Max HP ratio is not decoded \(PhaseMaxHPRatio not decoded\)/))
    expect(s.enemies.boss!.phases![1]!.stanceRatio).toBeUndefined()
    expect(s.unmodelled).toContainEqual(expect.stringMatching(/^boss: phase 2's toughness ratio is not decoded \(PhaseStanceRatio not decoded\); it uses the listed toughness/))
    expect(s.unmodelled).toContainEqual(expect.stringMatching(/^boss: phase 2 is entered by "event:OnHPChange" in the data/))
    expect(s.unmodelled).toContainEqual(expect.stringMatching(/^boss: phase 2's change does not run Monster_ChangePhase/))
    expect(() => parseStage(file({}, { boss: { phases: [{ phase: 1 }, { phase: 2, pattern: ['nope'] }] } }))).toThrow(/phases\[1\]\.pattern\[0\]: "nope" is not one of its attacks/)
    expect(() => parseStage(file({}, { boss: { phases: [{ phase: 1 }, { phase: 3 }] } }))).toThrow(/phases\[1\]\.phase must be 2/)
  })

  it('reads toughness_layers (MonsterTemplateConfig StanceCount): more than 1 is kept, 1 or absent is none, anything else is a problem', () => {
    const s = parseStage(file({}, { boss: { toughness_layers: 4 } }))
    expect(s.enemies.boss!.toughnessLayers).toBe(4)
    expect(s.assumptions).toContainEqual(expect.stringMatching(/^boss: 4 Toughness layers of 360 each; .*measured, TL1.*own Break DMG/))
    expect(s.enemies.grunt!.toughnessLayers).toBeUndefined()
    expect(parseStage(file({}, { boss: { toughness_layers: 1 } })).enemies.boss!.toughnessLayers).toBeUndefined()
    expect(s.unmodelled).not.toContainEqual(expect.stringMatching(/toughness_layers/))
    for (const bad of [0, 2.5, '4', -1]) {
      expect(() => parseStage(file({}, { boss: { toughness_layers: bad } })), String(bad)).toThrow(/enemies\.boss\.toughness_layers must be a whole number, 1 or more/)
    }
    // The battle's spec carries it.
    const scenarioStage = { stage: s, targeting: 'highest-hp' as const, bigHelp: false }
    expect(stageBattleSetup(scenarioStage).waves[1]![0]!.toughnessLayers).toBe(4)
    expect(stageBattleSetup(scenarioStage).waves[0]![0]!.toughnessLayers).toBeUndefined()
  })

  it('reads own_break (its own layer Break DMG: StanceType, StanceCountDown_<element> factor, AvatarBreakDamage) into the battle spec', () => {
    const s = parseStage(file({}, { boss: { toughness_layers: 4, own_break: { element: 'imaginary', multiplier: 0.5, base_damage: 7494.3716 } } }))
    expect(s.enemies.boss!.ownBreak).toEqual({ element: 'Imaginary', multiplier: 0.5, baseDamage: 7494.3716 })
    expect(s.enemies.grunt!.ownBreak).toBeUndefined()
    const scenarioStage = { stage: s, targeting: 'highest-hp' as const, bigHelp: false }
    expect(stageBattleSetup(scenarioStage).waves[1]![0]!.ownBreak).toEqual({ element: 'Imaginary', multiplier: 0.5, baseDamage: 7494.3716 })
    for (const bad of [{ element: 'nope', multiplier: 0.5, base_damage: 1 }, { element: 'fire', multiplier: 0, base_damage: 1 }, { element: 'fire', multiplier: 2 }, 3]) {
      expect(() => parseStage(file({}, { boss: { own_break: bad } })), JSON.stringify(bad)).toThrow(/enemies\.boss\.own_break must be/)
    }
  })

  it('reports every problem together', () => {
    const bad = file({ waves: [{ enemies: ['nobody'] }] }, { grunt: { hp: -1, rank: 'Overlord' }, boss: { pattern: ['nope'] } })
    expect(() => parseStage(bad)).toThrow(StageError)
    try {
      parseStage(bad)
    } catch (e) {
      const problems = (e as StageError).problems.join('\n')
      expect(problems).toMatch(/enemies.grunt.hp must be a number above 0/)
      expect(problems).toMatch(/rank: "Overlord"/)
      expect(problems).toMatch(/enemies.boss.pattern\[0\]: "nope"/)
      expect(problems).toMatch(/waves\[0\].enemies\[0\]: "nobody"/)
    }
  })
})

describe('a scenario on a stage', () => {
  const scenario = (enemies: Record<string, unknown>, battle: Record<string, unknown> = {}) => ({
    format: 'nousr-scenario', version: 1, game_version: '4.7',
    battle: { mode: 'moc', cycles: 10, ...battle },
    enemies,
    teams: [{ id: 't', members: [{ key: 'a', character: '1308', eidolon: 0, light_cone: { id: '23024', superimposition: 1 } }], policy: [{ unit: 'a', use: 'basic', enemy_target: 'lowest-hp-first' }] }],
  })

  it('loads the stage: one run with the stage\'s enemy count, its period by default, Big Help on when corroded', () => {
    const s = parseScenario(scenario({ stage: 'moc-1036-12-node3' }))
    expect(s.enemies.counts).toEqual([3])
    expect(s.enemies.stage!.targeting).toBe('highest-hp')
    expect(s.enemies.stage!.bigHelp).toBe(true)
    expect(s.battle.period).toBe('moc-2026-11-survival-of-the-fittest')
    expect(s.enemies.weaknesses).toEqual(['Physical'])
    expect(s.teams[0]!.policy[0]!.enemyTarget).toBe('lowest-hp-first')
    const off = parseScenario(scenario({ stage: 'moc-1036-12-node3', targeting: 'lowest-max-hp-first', big_help: false }, { period: null }))
    expect(off.battle.period).toBeNull()
    expect(off.enemies.stage).toMatchObject({ targeting: 'lowest-max-hp-first', bigHelp: false })
  })

  it('rejects a stage with profile or counts, and targeting on a profile', () => {
    expect(() => parseScenario(scenario({ stage: 'moc-1036-12-node3', counts: [1] }))).toThrow(ScenarioError)
    expect(() => parseScenario(scenario({ profile: 'generic-moc', counts: [1], targeting: 'highest-hp' }))).toThrow(/apply to a stage only/)
    expect(() => parseScenario(scenario({ stage: 'no-such-stage' }))).toThrow(/cannot read stage "no-such-stage"/)
  })

  it('a stage period with a module runs it (MoC 1037 Echo of Darkness); an unknown one is a warning line, not a run error', () => {
    const s = parseScenario(scenario({ stage: 'moc-1037-12-node3' }))
    expect(s.battle.period).toBe('moc-2026-12-echo-of-darkness')
    expect(s.enemies.stage!.stage.unmodelled).not.toContainEqual(expect.stringMatching(/has no period module/))
    const unknown = { ...loadStage('moc-1037-12-node3'), period: 'moc-2099-01-nope', unmodelled: [] as string[] }
    expect(stagePeriod(unknown)).toBeNull()
    expect(unknown.unmodelled).toContainEqual(expect.stringMatching(/period "moc-2099-01-nope" has no period module/))
  })
})

describe('the generated MoC 12 Node 3 (data/stages, stream A)', () => {
  const stage = loadStage('moc-1036-12-node3')
  const setup = stageBattleSetup({ stage, targeting: 'highest-hp', bigHelp: true })

  it('has Winged Serpent + Spectral Envoy, then the Judge of Oblivion; Voracity on the Serpent, the Judge and every other Pheasant', () => {
    expect(setup.waves.map((w) => w.map((e) => e.profile.name))).toEqual([
      ['Ichor Memosprite: Winged Serpent', 'Aurumaton Spectral Envoy'],
      ['Ichor Memosprite: Judge of Oblivion'],
    ])
    const [serpent, envoy] = setup.waves[0]!
    const judge = setup.waves[1]![0]!
    expect(serpent!.corrosion?.revive).toBe(0.8)
    expect(envoy!.corrosion).toBeUndefined()
    expect(judge.maxPhase).toBe(2)
    expect(judge.corrosion?.reviveMultiPhase).toBe(1.44)
    expect(judge.summons![0]!.count).toBe(2)
    expect(judge.summons![0]!.spec.voracityPattern).toEqual([1, 0])
    expect(setup.bigHelp).toEqual({ atk: 300, def: 240, hp: 600, spd: 12, critDmg: 0.3 })
    expect(setup.cycleLimit).toBe(45)
  })
})

describe('the generated boss phases (tools/gamedata/stages/phases.mjs, decoded from the datamine)', () => {
  const bossOf = (id: string) => {
    const stage = loadStage(id)
    const setup = stageBattleSetup({ stage, targeting: 'highest-hp', bigHelp: false })
    return setup.waves.flat().find((e) => (e.phases?.length ?? 0) > 1)!
  }
  const ids = (list: readonly { id: string }[] | undefined) => list?.map((a) => a.id)

  it('every multi-phase enemy in every generated stage has decoded phases entered at 0 HP, with a full refill', () => {
    const files = ['moc-1036-12-node1', 'moc-1036-12-node2', 'moc-1036-12-node3', 'moc-1037-12-node2', 'moc-1037-12-node3', 'as-3023-4-node1', 'as-3023-4-node2', 'as-3023-4-node3']
    for (const id of files) {
      const s = loadStage(id)
      const multi = Object.values(s.enemies).filter((e) => e.maxPhase > 1)
      expect(multi.length, id).toBeGreaterThan(0)
      for (const e of multi) {
        expect(e.phases, `${id} ${e.key}`).toHaveLength(2)
        expect(e.phases![1]!.enter?.trigger).toBe('hp-zero')
      }
      expect(s.unmodelled.filter((l) => /phase/.test(l)), id).toEqual([])
    }
  })

  it('Hoolay: phase 2 has the listed HP, restarts the same loop (AIFlag 1), acts at once, debuffs dispelled', () => {
    const hoolay = bossOf('moc-1036-12-node1')
    expect(hoolay.phases!.map((p) => p.hpRatio)).toEqual([1, 1])
    expect(ids(hoolay.phases![1]!.pattern)).toEqual(['skill01', 'skill02', 'skill01', 'skill03'])
    expect(hoolay.phases![1]!.enter).toMatchObject({ actionDelay: 0, dispel: true, killSummons: false, actions: [] })
  })

  it('Yabuli: no turns in phase 1 (the ceremony); phase 2 at 2x Max HP opens with All Are Within Me at once', () => {
    const yabuli = bossOf('moc-1036-12-node2')
    expect(yabuli.phases!.map((p) => [p.hpRatio, p.acts])).toEqual([[1, false], [2, true]])
    expect(ids(yabuli.phases![1]!.enter!.actions)).toEqual(['skill04'])
    expect(yabuli.phases![1]!.enter!.actionDelay).toBe(0)
    expect(ids(yabuli.phases![1]!.pattern)).toEqual(['skill01', 'skill02', 'skill03'])
  })

  it('the Judge of Oblivion: phase 2 at the listed HP kills its Pheasants and opens Clamps, summon; Voracity only after it', () => {
    const judge = bossOf('moc-1036-12-node3')
    expect(judge.phases!.map((p) => p.hpRatio)).toEqual([1, 1])
    expect(judge.phases![1]!.enter).toMatchObject({ actionDelay: 0, dispel: true, killSummons: true })
    expect(ids(judge.phases![1]!.opening)).toEqual(['skill05', 'skill02', 'first?skill06:skill05!'])
    expect(judge.corrosion?.reviveMultiPhase).toBe(1.44)
  })

  it('the Long-Suffering Conductor (AS node 1): phase 2 at 1.2x Max HP from its IF ability file', () => {
    const conductor = bossOf('as-3023-4-node1')
    expect(conductor.phases!.map((p) => p.hpRatio)).toEqual([1, 1.2])
    expect(conductor.phaseRefill).toBe(true)
  })
})

describe('Phainon E1: +1.5% countdown ratio per enemy defeated, up to 84%', () => {
  it('reads the kills so far', () => {
    expect(transformRatio(0, 5)).toBe(0.6)
    expect(transformRatio(1, 0)).toBe(0.66)
    expect(transformRatio(1, 4)).toBeCloseTo(0.72, 12)
    expect(transformRatio(1, 12)).toBeCloseTo(0.84, 12)
    expect(transformRatio(1, 30)).toBe(0.84)
  })
})

describe('enemy interactions (src/stage/interactions.ts): read from the file, decoded by the generator', () => {
  const withInteractions = (list: unknown) => parseStage(file({}, { boss: { interactions: list } }))

  it('reads each kind with its numbers, and an info line per entry', () => {
    const s = withInteractions([
      { kind: 'summon-defeated', summons: ['grunt'], hp_loss: 0.02, source: 'x' },
      { kind: 'super-armor', dmg_reduction: 0.5, break_delay: 2, broken_dmg_taken: 0.5, break_self_damage: 0.2 },
      { kind: 'barrier', phase: 2, threshold: 0.7, hp_floor: 0.3, shield: 0.65, reduction: 0.75, exempt: 'elation', break_hp_loss: 0.35, break_delay: 1, timer: { spd: 40, initial_gauge: 1, base: 0.025, per_charge: 0.05 } },
      { kind: 'summon-timer', spd: 132, count: 2, acts_on_phase_change: true },
    ])
    expect(s.enemies.boss!.interactions).toEqual([
      { kind: 'summon-defeated', summons: ['grunt'], hpLoss: 0.02, source: 'x' },
      { kind: 'super-armor', dmgReduction: 0.5, breakDelay: 2, brokenDmgTaken: 0.5, breakSelfDamage: 0.2 },
      { kind: 'barrier', phase: 2, threshold: 0.7, hpFloor: 0.3, shield: 0.65, reduction: 0.75, exempt: 'elation', breakHpLoss: 0.35, breakDelay: 1, timer: { spd: 40, initialGauge: 1, base: 0.025, perCharge: 0.05 } },
      { kind: 'summon-timer', spd: 132, count: 2, actsOnPhaseChange: true },
    ])
    expect(s.assumptions.filter((l) => l.startsWith('boss:') && l.includes('IN-GAME CHECK') && /barrier|summon timer|DMG taken|loses/i.test(l))).toHaveLength(4)
    expect(stageBattleSetup({ stage: s, targeting: 'highest-hp', bigHelp: false }).waves[1]![0]!.interactions).toHaveLength(4)
  })

  it('summon-timer phases (summon-events.mjs): slots of keys / odds / delay, field_below, acts_at_once; bad slots are errors', () => {
    const s = withInteractions([{
      kind: 'summon-timer', spd: 138.6, count: 1, field_below: 5, acts_at_once: false,
      phases: [{ phase: 1, summons: [{ keys: ['pheasant', 'grunt'], odds: [0.5, 0.5], delay: 0.15 }] }, { phase: 2, summons: [] }],
    }])
    expect(s.enemies.boss!.interactions[0]).toEqual({
      kind: 'summon-timer', spd: 138.6, count: 1, actsOnPhaseChange: false, actsAtOnce: false, fieldBelow: 5,
      phases: [{ phase: 1, summons: [{ keys: ['pheasant', 'grunt'], odds: [0.5, 0.5], delay: 0.15 }] }, { phase: 2, summons: [] }],
    })
    expect(s.assumptions.some((l) => /pheasant 50% or grunt 50%, first turn after 15% of a gauge/.test(l) && /fewer than 5 units/.test(l))).toBe(true)
    expect(() => withInteractions([{ kind: 'summon-timer', spd: 1, count: 1, phases: [{ phase: 1, summons: [{ keys: ['a'], odds: [0.5, 0.5], delay: 0 }] }] }])).toThrow(/odds \(one per key/)
  })

  it('rage-state (Moon Rage): every number read, an info line; a bad counter is an error', () => {
    const raw = {
      kind: 'rage-state', trigger_attacks: 6, spd_pct: [0.4, 0.8], pattern: ['clamp', 'saw'], countdown_spd: 138.6, summon_timer_after_countdown: 0.1, summons_extra_actions: 1,
      counter: { start: 3, max: 8, per_enemy_attack: 1, per_own_attack: 1, per_ally_attack: 1, attack: 'saw', at_zero: { toughness: 180, delay: 0.25, reset: 4 } },
    }
    const s = withInteractions([raw])
    expect(s.enemies.boss!.interactions[0]).toEqual({
      kind: 'rage-state', triggerAttacks: 6, spdPct: [0.4, 0.8], patterns: [['clamp', 'saw']], countdownSpd: 138.6, summonTimerAfterCountdown: 0.1, summonsExtraActions: 1,
      counter: { start: 3, max: 8, perEnemyAttack: 1, perOwnAttack: 1, perAllyAttack: 1, attack: 'saw', atZero: { toughness: 180, delay: 0.25, reset: 4 } },
    })
    expect(s.assumptions.some((l) => /after the 6th enemy attack it enters its rage/.test(l) && /Irate 3 -> 8/.test(l))).toBe(true)
    // A pattern by phase (MR3): one list per phase.
    const byPhase = withInteractions([{ ...raw, pattern: [['clamp'], ['saw', 'clamp']] }])
    expect(byPhase.enemies.boss!.interactions[0]).toMatchObject({ patterns: [['clamp'], ['saw', 'clamp']] })
    expect(byPhase.assumptions.some((l) => /turns clamp \/ saw, clamp \(by phase\)/.test(l))).toBe(true)
    expect(() => withInteractions([{ ...raw, pattern: [['clamp'], []] }])).toThrow(/pattern must list its attacks/)
    expect(() => withInteractions([{ ...raw, pattern: [['clamp'], 'saw'] }])).toThrow(/pattern must list its attacks/)
    expect(() => withInteractions([{ ...raw, counter: { ...raw.counter, start: 9 } }])).toThrow(/start and at_zero.reset must not be above max/)
    expect(() => withInteractions([{ ...raw, countdown_spd: 0 }])).toThrow(/countdown_spd must be above 0/)
  })

  it('stack-counter, dmg-taken-reduction and a tally state\'s exited_by (2026-12-07, ledger 76 / 77); bad values are errors', () => {
    const s = withInteractions([
      { kind: 'stack-counter', entered_by: 'lock', stacks: 5, counter: 'saw', release: 'clamp', restarts_extra_actions: true },
      { kind: 'dmg-taken-reduction', reduction: 0.1, attack_types: ['Normal', 'BPSkill'] },
    ])
    expect(s.enemies.boss!.interactions).toEqual([
      { kind: 'stack-counter', enteredBy: 'lock', stacks: 5, counter: 'saw', release: 'clamp', restartsExtraActions: true },
      { kind: 'dmg-taken-reduction', reduction: 0.1, attackTypes: ['Normal', 'BPSkill'] },
    ])
    expect(s.assumptions.some((l) => /lock gives it 5 stacks/.test(l) && /saw at once/.test(l) && /clamp is skipped/.test(l))).toBe(true)
    expect(s.assumptions.some((l) => /DMG taken -10% from Normal \/ BPSkill attacks/.test(l))).toBe(true)
    expect(() => withInteractions([{ kind: 'stack-counter', entered_by: 'lock', stacks: 0, counter: 'saw', release: 'clamp' }])).toThrow(/stacks must be a number, 1 or more/)
    expect(() => withInteractions([{ kind: 'stack-counter', entered_by: 'lock', stacks: 2, release: 'clamp' }])).toThrow(/counter must be an attack id/)
    expect(() => withInteractions([{ kind: 'dmg-taken-reduction', reduction: 1, attack_types: ['Normal'] }])).toThrow(/reduction must be below 1/)
    expect(() => withInteractions([{ kind: 'dmg-taken-reduction', reduction: 0.1, attack_types: [] }])).toThrow(/attack_types/)
    const t = withInteractions([{
      kind: 'tally-state', immune: ['fire'], toughness_protection: true, dmg_reduction: 0.75, count: 16, per_attack: 1, per_elation_attack: 2,
      entered_by: 'lock', exited_by: 'clamp', enter_scope: 'self', exit_hp_loss: 0.3, exit_action_gauge: 1, debuff_turns: 2, debuff_dmg_taken: 0.3,
      debuff_res_down: 0.6, state_pattern: ['saw'], exit_rotation: ['saw'],
    }])
    expect(t.enemies.boss!.interactions[0]).toMatchObject({ enteredBy: 'lock', exitedBy: 'clamp' })
  })

  it('branch steps in a pattern: "first?a:b" / "field<N?a:b", `!` keeps the step; a bad one is an error', () => {
    const s = parseStage(file({}, { boss: { opening: [], pattern: ['first?saw:clamp!', 'field<5?call:clamp', 'first?clamp!:saw'] } }))
    const [a, b, c] = s.enemies.boss!.profile.pattern
    expect(a!.branch).toMatchObject({ when: 'first-action', repeat: 'else' })
    expect([a!.branch!.then.id, a!.branch!.else.id]).toEqual(['saw', 'clamp'])
    expect(b!.branch).toMatchObject({ when: 'field-below', fieldBelow: 5 })
    expect(b!.branch!.repeat).toBeUndefined()
    expect(c!.branch).toMatchObject({ when: 'first-action', repeat: 'then' })
    expect(() => parseStage(file({}, { boss: { pattern: ['first?saw!:clamp!'] } }))).toThrow(/keeps the step on both branches/)
    expect(() => parseStage(file({}, { boss: { pattern: ['first?saw:nope'] } }))).toThrow(/nope/)
    // Review EA-6: a branch inside a OneMore chain would parse and do nothing.
    expect(() => parseStage(file({}, { boss: { pattern: ['saw+first?saw:clamp'] } }))).toThrow(/inside a OneMore chain/)
  })

  it('a branch step in the else position ("first?a!:field<5?b:c", MoC 1037 Dark Sun Gryphon); a nested `!` is an error', () => {
    const s = parseStage(file({}, { boss: { opening: [], pattern: ['first?saw!:field<5?call:clamp'] } }))
    const step = s.enemies.boss!.profile.pattern[0]!
    expect(step.branch).toMatchObject({ when: 'first-action', repeat: 'then' })
    expect(step.branch!.then.id).toBe('saw')
    expect(step.branch!.else.branch).toMatchObject({ when: 'field-below', fieldBelow: 5 })
    expect([step.branch!.else.branch!.then.id, step.branch!.else.branch!.else.id]).toEqual(['call', 'clamp'])
    expect(() => parseStage(file({}, { boss: { pattern: ['first?saw:field<5?call!:clamp'] } }))).toThrow(/nests a branch step that keeps the step/)
    expect(() => parseStage(file({}, { boss: { pattern: ['first?saw:clamp+saw'] } }))).toThrow(/neither an attack id nor a branch step/)
  })

  it('shared_state and "holds=S?a:b" branch steps (Hemotort Resonance of the Pheasants); bad entries are errors', () => {
    const rest = {
      attacks: [{ id: 'graze', target: 'single', multiplier: 2.8, energy: 10 }, { id: 'res', target: 'none', multiplier: 0, energy: 0, kind: 'enhance' }],
      pattern: ['holds=resonance?graze:res'],
    }
    const state = { name: 'Hemotort Resonance', entered_by: 'res', ends_on_break: true, assist: { attack: 'graze', multiplier: 1.2, max: 4, energy_ratio: 0.4 } }
    const s = parseStage(file({}, { grunt: { ...rest, shared_state: { resonance: state } } }))
    const g = s.enemies.grunt!
    expect(g.profile.pattern[0]!.branch).toMatchObject({ when: 'holds-state', state: 'resonance' })
    expect([g.profile.pattern[0]!.branch!.then.id, g.profile.pattern[0]!.branch!.else.id]).toEqual(['graze', 'res'])
    expect(g.sharedStates).toEqual({ resonance: { name: 'Hemotort Resonance', enteredBy: 'res', endsOnBreak: true, assist: { attack: 'graze', multiplier: 1.2, max: 4, energyRatio: 0.4 } } })
    expect(stageBattleSetup({ stage: s, targeting: 'highest-hp', bigHelp: false }).waves[0]![0]!.sharedStates).toEqual(g.sharedStates)
    expect(() => parseStage(file({}, { grunt: rest }))).toThrow(/"holds=resonance" names no state in its shared_state/)
    expect(() => parseStage(file({}, { grunt: { ...rest, shared_state: { resonance: { ...state, entered_by: 'nope' } } } }))).toThrow(/entered_by/)
    expect(() => parseStage(file({}, { grunt: { ...rest, shared_state: { resonance: { ...state, assist: { attack: 'graze', max: 4 } } } } }))).toThrow(/assist must be/)
  })

  it('ally_delay on an attack', () => {
    const s = parseStage(file({}, { boss: { attacks: [{ id: 'saw', target: 'aoe', multiplier: 0.5, energy: 0, ally_delay: 0.2 }], pattern: ['saw'], opening: [], extra_actions: {}, conditional: {} } }))
    expect(s.enemies.boss!.profile.attacks[0]).toMatchObject({ id: 'saw', target: 'aoe', allyDelay: 0.2 })
  })

  it('ally_debuff on an attack (local fork 2026-12-13); bad values are problems', () => {
    const withDebuff = (d: unknown) => parseStage(file({}, { boss: { attacks: [{ id: 'saw', target: 'aoe', multiplier: 0.5, energy: 0, ally_debuff: d, ally_debuff_source: 'x' }], pattern: ['saw'], opening: [], extra_actions: {}, conditional: {} } }))
    const s = withDebuff({ stat: 'def', value: 0.3, turns: 2, chance: 0.8, effect_hit_rate: 0.28, modifier: 'MCommon_DefenceRatioDown' })
    expect(s.enemies.boss!.profile.attacks[0]!.allyDebuff).toEqual({ stat: 'def', value: 0.3, turns: 2, chance: 0.8, effectHitRate: 0.28, modifier: 'MCommon_DefenceRatioDown' })
    for (const bad of [{ stat: 'atk', value: 0.3, turns: 2, chance: 1, effect_hit_rate: 0, modifier: 'm' }, { stat: 'def', value: 1.5, turns: 2, chance: 1, effect_hit_rate: 0, modifier: 'm' },
      { stat: 'dmg-taken', value: 0.3, turns: 0, chance: 1, effect_hit_rate: 0, modifier: 'm' }, { stat: 'def', value: 0.3, turns: 2, chance: 2, effect_hit_rate: 0, modifier: 'm' }]) {
      expect(() => withDebuff(bad)).toThrow(/ally_debuff/)
    }
  })

  it('one_more_per_turn: extra, from_phase and the attack lists; bad values are errors', () => {
    const s = parseStage(file({}, { boss: { one_more_per_turn: { extra: 1, from_phase: 2, ends_turn: ['saw'], stops: ['lock'], restarts: ['clamp'], source: 'x' } } }))
    expect(s.enemies.boss!.oneMorePerTurn).toEqual({ extra: 1, fromPhase: 2, endsTurn: ['saw'], stops: ['lock'], restarts: ['clamp'] })
    expect(stageBattleSetup({ stage: s, targeting: 'highest-hp', bigHelp: false }).waves[1]![0]!.oneMorePerTurn).toEqual(s.enemies.boss!.oneMorePerTurn)
    expect(() => parseStage(file({}, { boss: { one_more_per_turn: { extra: 0 } } }))).toThrow(/one_more_per_turn\.extra must be a whole number from 1 to 4/)
    expect(() => parseStage(file({}, { boss: { one_more_per_turn: { extra: 1, stops: ['nope'] } } }))).toThrow(/one_more_per_turn\.stops\[0\]/)
  })

  it('reports bad entries; a decoded but unrun entry (modelled: false) or an unknown kind is a warning, not an error', () => {
    expect(() => withInteractions([{ kind: 'summon-defeated', summons: [] }])).toThrow(/needs hp_loss or toughness/)
    expect(() => withInteractions([{ kind: 'super-armor', dmg_reduction: 1, break_delay: 0, broken_dmg_taken: 0, break_self_damage: 0 }])).toThrow(/dmg_reduction must be below 1/)
    expect(() => withInteractions([{ kind: 'barrier', phase: 1, threshold: 0.3, hp_floor: 0.5, shield: 0.1, reduction: 0, break_hp_loss: 0, break_delay: 0 }])).toThrow(/hp_floor must not be above threshold/)
    const s = withInteractions([{ kind: 'note', modelled: false, text: 'arms lend their weakness' }, { kind: 'teleport' }])
    expect(s.enemies.boss!.interactions).toEqual([])
    expect(s.unmodelled.filter((l) => l.startsWith('boss: arms lend') || l.includes('"teleport"'))).toHaveLength(2)
  })

  it('reads the linked-part kinds (linked-summons, part-broken, weakness-from-summons, charge-state, super armor following its summoner)', () => {
    const s = withInteractions([
      { kind: 'linked-summons', summons: [{ key: 'grunt', place: 'before' }], shared_hp: true },
      { kind: 'part-broken', toughness: 210, hp_loss: 0.03 },
      { kind: 'weakness-from-summons', own: ['ice'] },
      { kind: 'charge-state', dmg_reduction: 0.9, toughness_protection: true, fill: 0.2, counter: 0.3, empty_hp_loss: 0.15, action_delay: 2 },
      { kind: 'super-armor', dmg_reduction: 0.5, break_delay: 0, broken_dmg_taken: 1, break_self_damage: 0, follows_summoner: true },
    ])
    expect(s.enemies.boss!.interactions).toEqual([
      { kind: 'linked-summons', summons: [{ key: 'grunt', place: 'before' }], sharedHp: true },
      { kind: 'part-broken', toughness: 210, hpLoss: 0.03 },
      { kind: 'weakness-from-summons', own: ['Ice'] },
      { kind: 'charge-state', dmgReduction: 0.9, toughnessProtection: true, fill: 0.2, counter: 0.3, emptyHpLoss: 0.15, actionDelay: 2 },
      { kind: 'super-armor', dmgReduction: 0.5, breakDelay: 0, brokenDmgTaken: 1, breakSelfDamage: 0, followsSummoner: true },
    ])
    expect(() => withInteractions([{ kind: 'linked-summons', summons: [{ key: 'grunt', place: 'above' }] }])).toThrow(/place/)
    expect(() => withInteractions([{ kind: 'weakness-from-summons', own: ['fire', 'void'] }])).toThrow(/own must be a list of elements/)
    expect(() => withInteractions([{ kind: 'charge-state', dmg_reduction: 1, fill: 0.2, counter: 0.3, empty_hp_loss: 0.15, action_delay: 0 }])).toThrow(/dmg_reduction must be below 1/)
    expect(() => withInteractions([{ kind: 'charge-state', dmg_reduction: 0.5, fill: 0, counter: 0.3, empty_hp_loss: 0.15, action_delay: 0 }])).toThrow(/fill must be above 0/)
  })

  it('reads the heals of a charge state (counter_heal) and of a part broken in it (state_heal / state_heal_overloaded)', () => {
    const s = withInteractions([
      { kind: 'part-broken', toughness: 210, hp_loss: 0.03, state_heal: 0.15, state_heal_overloaded: 0.3 },
      { kind: 'charge-state', dmg_reduction: 0.9, toughness_protection: true, fill: 0.2, counter: 0.3, empty_hp_loss: 0.15, action_delay: 2, counter_heal: 0.3 },
    ])
    expect(s.enemies.boss!.interactions).toEqual([
      { kind: 'part-broken', toughness: 210, hpLoss: 0.03, stateHeal: { other: 0.15, overloaded: 0.3 } },
      { kind: 'charge-state', dmgReduction: 0.9, toughnessProtection: true, fill: 0.2, counter: 0.3, emptyHpLoss: 0.15, actionDelay: 2, counterHeal: 0.3 },
    ])
    // One of the pair alone is a file error (both are read from the same insert).
    expect(() => withInteractions([{ kind: 'part-broken', toughness: 210, hp_loss: 0.03, state_heal: 0.15 }])).toThrow(/state_heal_overloaded must be a number/)
    expect(() => withInteractions([{ kind: 'charge-state', dmg_reduction: 0.9, fill: 0.2, counter: 0.3, empty_hp_loss: 0.15, action_delay: 0, counter_heal: -1 }])).toThrow(/counter_heal must be a number/)
  })

  const of = (id: string, key: string) => loadStage(id).enemies[key]!.interactions

  it('the Guide of Withering and Decay (generated, AS 3023 node 2): both Arms linked (L before, R after, shared HP), no own Weakness, the Fragrance of Death charge state; the Arms\' break costs and super armor', () => {
    const guide = 'guide-of-withering-and-decay-401403604'
    const g = of('as-3023-4-node2', guide)
    expect(g.find((x) => x.kind === 'linked-summons')).toMatchObject({
      summons: [{ key: 'the-long-arms-of-sorrow-401207604', place: 'before' }, { key: 'the-long-arms-of-sorrow-401207704', place: 'after' }], sharedHp: true,
    })
    expect(g.find((x) => x.kind === 'weakness-from-summons')).toMatchObject({ own: [] })
    expect(g.find((x) => x.kind === 'charge-state')).toMatchObject({ dmgReduction: 0.9, toughnessProtection: true, fill: 0.2, counter: 0.3, emptyHpLoss: 0.15, actionDelay: 2, counterHeal: 0.3 })
    for (const armKey of ['the-long-arms-of-sorrow-401207604', 'the-long-arms-of-sorrow-401207704']) {
      const a = of('as-3023-4-node2', armKey)
      expect(a.find((x) => x.kind === 'part-broken'), armKey).toMatchObject({ toughness: 210, hpLoss: 0.03, stateHeal: { other: 0.15, overloaded: 0.3 } })
      expect(a.find((x) => x.kind === 'super-armor'), armKey).toMatchObject({ dmgReduction: 0.5, brokenDmgTaken: 1, breakDelay: 0, breakSelfDamage: 0, followsSummoner: true })
    }
    const stage = loadStage('as-3023-4-node2')
    expect(stage.enemies[guide]!.mechanics).not.toContain('state:fragrance-of-death')
    expect(stage.enemies[guide]!.mechanics).not.toContain('weakness-from-summons')
    expect(stage.unmodelled.some((l) => l.startsWith(`${guide}:`) && l.includes('no summon attack'))).toBe(false)
  })

  it('Yabuli (generated): Seed Germs from a SPD-132 timer, -2% Max HP each; a 65% barrier at 70% per phase (Elation exempt)', () => {
    const y = of('moc-1036-12-node2', 'blood-of-the-fallen-god-yabuli-5034010')
    expect(y.find((x) => x.kind === 'summon-timer')).toMatchObject({ spd: 132, count: 2, actsOnPhaseChange: true })
    expect(y.find((x) => x.kind === 'summon-defeated')).toMatchObject({ summons: ['frenzied-beasts-seed-germ-503201002'], hpLoss: 0.02 })
    const barriers = y.filter((x) => x.kind === 'barrier')
    expect(barriers).toMatchObject([
      { phase: 1, threshold: 0.7, hpFloor: 0.3, shield: 0.65, reduction: 0.75, exempt: 'elation', breakHpLoss: 0.35, breakDelay: 0, timer: { spd: 66, initialGauge: 1, base: 0.05, perCharge: 0.1 } },
      { phase: 2, threshold: 0.7, hpFloor: 0.3, shield: 0.65, reduction: 0.75, exempt: 'elation', breakHpLoss: 0.35, breakDelay: 1, timer: { spd: 40, initialGauge: 1, base: 0.025, perCharge: 0.05 } },
    ])
    const stage = loadStage('moc-1036-12-node2')
    expect(stage.enemies['blood-of-the-fallen-god-yabuli-5034010']!.mechanics).not.toContain('barrier:blood-brain')
    expect(stage.unmodelled.some((l) => l.startsWith('blood-of-the-fallen-god-yabuli-5034010:') && l.includes('no summon attack'))).toBe(false)
  })

  // E1 (framework policy-study-moc1036-n1.md): a battle event's `Speed` field is not HardLevel scaled; its BaseSpeed override is.
  it("battle event SPD (interactions.mjs battleEventSpd): BaseSpeed override x HardLevel SPD; the Speed field unscaled", () => {
    const ratios = { hardLevel: { spd: 1.32 } }
    expect(battleEventSpd({ Speed: { Value: 105 }, HardLevel: true }, ratios).spd).toBe(105)
    expect(battleEventSpd({ OverrideProperty: [{ PropertyType: 'BaseSpeed', Value: { Value: 100 } }], HardLevel: true }, ratios).spd).toBeCloseTo(132, 9)
    expect(battleEventSpd({ OverrideProperty: [{ PropertyType: 'BaseSpeed', Value: { Value: 100 } }] }, ratios).spd).toBe(100)
    // The override wins over the field: 61015 has Speed 100 and BaseSpeed 75.757576 = 100 / 1.32 (dead data if the field won); 60014 has
    // Speed 100 and BaseSpeed 60 -> 79.2.
    expect(battleEventSpd({ Speed: { Value: 100 }, OverrideProperty: [{ PropertyType: 'BaseSpeed', Value: { Value: 75.757576 } }], HardLevel: true }, ratios).spd).toBeCloseTo(100, 4)
    expect(battleEventSpd({ Speed: { Value: 100 }, OverrideProperty: [{ PropertyType: 'BaseSpeed', Value: { Value: 60 } }], HardLevel: true }, ratios).spd).toBeCloseTo(79.2, 9)
    expect(battleEventSpd({ HardLevel: true }, ratios)).toBeUndefined()
  })

  // Review N1F-R7: one reader for every battle-event OverrideProperty (the Alloy Pommy's BaseSpeed / BaseHP read through it too).
  it("battle event stats (interactions.mjs battleEventStat): each override x its own HardLevel ratio, only when HardLevel is set", () => {
    const ratios = { hardLevel: { spd: 1.32, hp: 2.5, atk: 3 } }
    const ev = { HardLevel: true, OverrideProperty: [{ PropertyType: 'BaseSpeed', Value: { Value: 110 } }, { PropertyType: 'BaseHP', Value: { Value: 90 } }] }
    expect(battleEventStat(ev, 'BaseSpeed', ratios)).toEqual({ value: 110 * 1.32, from: 'BaseSpeed 110 x HardLevel SPD' })
    expect(battleEventStat(ev, 'BaseHP', ratios).value).toBe(225)
    expect(battleEventStat({ ...ev, HardLevel: false }, 'BaseHP', ratios).value).toBe(90)
    expect(battleEventStat(ev, 'BaseAttack', ratios)).toBeUndefined()
    expect(() => battleEventStat(ev, 'BaseDefence', ratios)).toThrow(/no HardLevel ratio/)
  })

  it("Hoolay (generated): Summon the Pack (20008, Speed 105) and the Moon Rage countdown (20009, Speed 105) act at SPD 105 (ST3)", () => {
    const h = of('moc-1036-12-node1', 'borisin-warhead-hoolay-2034010')
    const timer = h.find((x) => x.kind === 'summon-timer')!
    expect(timer).toMatchObject({ spd: 105, count: 1, fieldBelow: 5 })
    expect(h.find((x) => x.kind === 'rage-state')).toMatchObject({ countdownSpd: 105 })
    // Three creator clears: its second turn at 96 / ~97 / ~99 AV of wave 2 (it acts at once at 0); a full gauge is 10,000 / SPD.
    expect(10_000 / (timer as { spd: number }).spd).toBeCloseTo(95.24, 2)
  })

  it('Hoolay (generated): a phase-1 Moon Rage restarts his own loop, a phase-2 one starts at Barrenness (MR3)', () => {
    // Data: RageStatus OnStack sets AIFlag 5 only with the tag MonsterType_W2_LycanKing_RLBoss (MoC Hoolay has only
    // MonsterType_W2_Lycan), else 1: AIFlag 1-4 = Skill01, Skill02, Skill01, Skill03. RageStatusPhase2 sets 5: Skill04, 02, 01, 02, 01, 03.
    // Recording 2026.12.10 01.38.28.12 (two HP bars left = phase 1): Broken Blades as Fang (skill01), then Severed Iron as Claws (skill02).
    const rage = of('moc-1036-12-node1', 'borisin-warhead-hoolay-2034010').find((x) => x.kind === 'rage-state') as { patterns: readonly (readonly string[])[], spdPct: readonly number[] }
    expect(rage.patterns).toEqual([['skill01', 'skill02', 'skill01', 'skill03'], ['skill04', 'skill02', 'skill01', 'skill02', 'skill01', 'skill03']])
    expect(rage.spdPct).toEqual([0.4, 0.8])
  })

  it('reads the squad kinds (phase-summons, tally-state, immunity-from-summons) and the boss traits', () => {
    const tally = {
      kind: 'tally-state', immune: ['fire'], toughness_protection: true, dmg_reduction: 0.75, count: 16, per_attack: 1, per_elation_attack: 2,
      entered_by: 'strike', enter_scope: 'all', exit_hp_loss: 0.3, exit_action_gauge: 1, debuff_turns: 2, debuff_dmg_taken: 0.3, debuff_res_down: 0.6,
      state_pattern: ['strike'], exit_rotation: ['strike'],
    }
    const s = parseStage(file({}, { boss: {
      interactions: [
        { kind: 'phase-summons', phases: [{ phase: 1, summons: [{ key: 'grunt', delay: 1.2 }] }], replace: true, enter_state: true },
        { kind: 'immunity-from-summons', toughness_protection: true },
        tally,
      ],
      traits: [
        { marker: 'M_EX03', name: 'Mountainous Poise', gate: 'HardLevel GreaterEqual 3 (this monster: 4)', active: true, applies: ['tally-state.count'] },
        { marker: 'M_EX01', name: 'Steadfast Safeguard', gate: 'g', active: true, applies: ['not modelled: frenzy'] },
        { marker: 'M_EX09', name: 'Off', gate: 'g', active: false, applies: ['not modelled: x'] },
      ],
    } }))
    expect(s.enemies.boss!.interactions).toEqual([
      { kind: 'phase-summons', phases: [{ phase: 1, summons: [{ key: 'grunt', delay: 1.2 }] }], replace: true, enterState: true },
      { kind: 'immunity-from-summons', toughnessProtection: true },
      {
        kind: 'tally-state', immune: ['Fire'], dmgReduction: 0.75, toughnessProtection: true, count: 16, perAttack: 1, perElationAttack: 2, enteredBy: 'strike',
        enterScope: 'all', exitHpLoss: 0.3, exitActionGauge: 1, debuffTurns: 2, debuffDmgTaken: 0.3, debuffResDown: 0.6, statePattern: ['strike'], exitRotation: ['strike'],
      },
    ])
    expect(s.assumptions.some((l) => l.includes('boss trait "Mountainous Poise"') && l.includes('tally-state.count'))).toBe(true)
    expect(s.unmodelled.some((l) => l.includes('boss trait "Steadfast Safeguard"') && l.includes('frenzy'))).toBe(true)
    expect(s.unmodelled.some((l) => l.includes('"Off"'))).toBe(false)
    expect(s.unmodelled.some((l) => l.includes('field "traits"'))).toBe(false)
    expect(() => withInteractions([{ kind: 'phase-summons', phases: [{ phase: 1, summons: [{ key: 'grunt', delay: -1 }] }] }])).toThrow(/delay/)
    expect(() => withInteractions([{ ...tally, immune: ['void'] }])).toThrow(/immune must be a list of elements/)
    expect(() => withInteractions([{ ...tally, count: 0 }])).toThrow(/count must be above 0/)
    expect(() => withInteractions([{ ...tally, enter_scope: 'some' }])).toThrow(/enter_scope/)
  })

  it('The Long-Suffering Conductor (generated, AS 3023 node 1): the Daybreak Squadron per phase, Forcefield (Mountainous Poise 16, Indestructible 75%), the boss\'s immunity', () => {
    const conductor = 'the-long-suffering-conductor-501402404'
    const c = of('as-3023-4-node1', conductor)
    expect(c.find((x) => x.kind === 'phase-summons')).toMatchObject({
      replace: true, enterState: true,
      phases: [
        { phase: 1, summons: [{ key: 'daybreak-squadron-blazeweaver-5013052', delay: 1.2 }, { key: 'daybreak-squadron-cinderborne-5013072', delay: 0.6 }] },
        { phase: 2, summons: [{ key: 'daybreak-squadron-blazeweaver-5013052', delay: 1.2 }, { key: 'daybreak-squadron-cinderborne-5013072', delay: 0.3 },
          { key: 'daybreak-squadron-azurewing-5013042', delay: 0.6 }, { key: 'daybreak-squadron-dawnlance-5013062', delay: 0.9 }] },
      ],
    })
    expect(c.find((x) => x.kind === 'immunity-from-summons')).toMatchObject({ toughnessProtection: true })
    // Its AI walk (auto) with branch steps: AIFlag 2 "holds OneMore: Soulmend Shears and stay, else ..." (K3: s01+s03, then s01+s02).
    const boss = loadStage('as-3023-4-node1').enemies[conductor]!
    expect(boss.phases![0]!.opening.map((a) => a.id)).toEqual(['skill01', 'first?skill01!:skill03'])
    expect(boss.phases![0]!.pattern.map((a) => a.id)).toEqual(['skill01', 'first?skill01!:skill02'])
    const types: Record<string, string> = { 'daybreak-squadron-blazeweaver-5013052': 'Fire', 'daybreak-squadron-cinderborne-5013072': 'Physical', 'daybreak-squadron-azurewing-5013042': 'Quantum', 'daybreak-squadron-dawnlance-5013062': 'Imaginary' }
    for (const [key, type] of Object.entries(types)) {
      expect(of('as-3023-4-node1', key).find((x) => x.kind === 'tally-state'), key).toMatchObject({
        immune: [type], dmgReduction: 0.75, toughnessProtection: true, count: 16, perAttack: 1, perElationAttack: 2, enteredBy: 'skill03',
        enterScope: key.includes('blazeweaver') ? 'all' : 'self', exitHpLoss: 0.3, exitActionGauge: 1, debuffTurns: 2, debuffDmgTaken: 0.3, debuffResDown: 0.6,
        statePattern: ['skill04'], exitRotation: ['skill01', 'skill02', 'skill02', 'skill03'],
      })
    }
    const stage = loadStage('as-3023-4-node1')
    expect(stage.enemies[conductor]!.mechanics).not.toContain('immunity:daybreak-forcefield')
    expect(stage.unmodelled.some((l) => l.startsWith(`${conductor}:`) && l.includes('no summon attack'))).toBe(false)
    // The Alloy Pommy and Steam Wash are modelled since ledger row 56 (ally-helper, layered-reduction): no warning any more.
    expect(stage.unmodelled.some((l) => l.includes('Alloy Pommy'))).toBe(false)
    expect(stage.assumptions.some((l) => l.includes('brings the ally "Alloy Pommy"'))).toBe(true)
    expect(stage.assumptions.some((l) => l.includes('boss trait "Indestructible"'))).toBe(true)
  })

  it('the Winged Serpent (generated): Whirl 5 stacks (Skill03[0]), Torque Counter skill05, Vortex skill04 skipped, OneMorePerTurn back (ledger 76)', () => {
    const key = 'ichor-memosprite-winged-serpent-4063010'
    expect(of('moc-1036-12-node3', key).find((x) => x.kind === 'stack-counter')).toEqual(expect.objectContaining({
      kind: 'stack-counter', enteredBy: 'skill03', stacks: 5, counter: 'skill05', release: 'skill04', restartsExtraActions: true,
    }))
    const serpent = loadStage('moc-1036-12-node3').enemies[key]!
    expect(serpent.mechanics).not.toContain('counter:skill05-while-whirl')
    // The AI's Charging steps: as the first action of a turn (holds OneMore) Whip / Spew and stay, else Menacing Warning.
    expect(serpent.profile.pattern.map((a) => a.id)).toEqual(['skill02', 'first?skill01!:skill03', 'skill04', 'skill01', 'first?skill02!:skill03', 'skill04'])
  })

  it('the Daybreak Squadron (generated): the full tally inserts Skill05 (exitedBy), which re-adds OneMorePerTurn; Skill03 removes it (ledger 77)', () => {
    for (const key of ['daybreak-squadron-blazeweaver-5013052', 'daybreak-squadron-cinderborne-5013072', 'daybreak-squadron-azurewing-5013042', 'daybreak-squadron-dawnlance-5013062']) {
      expect(of('as-3023-4-node1', key).find((x) => x.kind === 'tally-state'), key).toMatchObject({ enteredBy: 'skill03', exitedBy: 'skill05' })
      expect(loadStage('as-3023-4-node1').enemies[key]!.oneMorePerTurn, key).toMatchObject({ extra: 1, stops: ['skill03'], restarts: ['skill05'] })
    }
  })

  it('the Decaying Shadow (generated): Fleeting Veil -10% DMG taken from Basic / Skill / Ultimate / Follow-up / Additional / Technique (PassiveSkill01[0])', () => {
    const shadow = Object.values(loadStage('moc-1036-12-node1').enemies).find((e) => e.name === 'Decaying Shadow')!
    expect(shadow.interactions.find((x) => x.kind === 'dmg-taken-reduction')).toEqual(expect.objectContaining({
      reduction: 0.1, attackTypes: ['BPSkill', 'Insert', 'Maze', 'Normal', 'Pursued', 'Ultra'],
    }))
    expect(shadow.mechanics).not.toContain('dmg-reduction:basic-skill-ult-fua')
  })

  it('toughness layers (generated): the Judge of Oblivion has 4 (StanceCount 4) of 360 each; no other enemy of any stage file has layers', () => {
    const judge = loadStage('moc-1036-12-node3').enemies['ichor-memosprite-judge-of-oblivion-4064010']!
    expect(judge.toughnessLayers).toBe(4)
    expect(judge.profile.toughness).toBe(360)
    expect(judge.notes).toMatch(/toughness_layers = MonsterTemplateConfig 4064010 StanceCount 4/)
    // Its own Break DMG (MonsterTemplateConfig StanceType Imaginary; StanceCountDown_Imaginary 0.5; AvatarBreakDamage level 95).
    expect(judge.ownBreak).toEqual({ element: 'Imaginary', multiplier: 0.5, baseDamage: 7494.3716 })
    const withLayers: string[] = []
    for (const id of ['moc-1036-12-node1', 'moc-1036-12-node2', 'moc-1036-12-node3', 'moc-1037-12-node1', 'moc-1037-12-node2', 'moc-1037-12-node3',
      'pf-2028-4-node1', 'pf-2028-4-node2', 'pf-2028-4-node3', 'as-3023-4-node1', 'as-3023-4-node2', 'as-3023-4-node3']) {
      for (const [key, e] of Object.entries(loadStage(id).enemies)) if (e.toughnessLayers !== undefined) withLayers.push(`${id} ${key} ${e.toughnessLayers}`)
    }
    expect(withLayers).toEqual(['moc-1036-12-node3 ichor-memosprite-judge-of-oblivion-4064010 4'])
  })

  it('the Judge of Oblivion (generated): super armor 50% / +200% delay / +50% / -20% Max HP; 180 Toughness per Pheasant', () => {
    const j = of('moc-1036-12-node3', 'ichor-memosprite-judge-of-oblivion-4064010')
    expect(j.find((x) => x.kind === 'super-armor')).toMatchObject({ dmgReduction: 0.5, breakDelay: 2, brokenDmgTaken: 0.5, breakSelfDamage: 0.2 })
    expect(j.find((x) => x.kind === 'summon-defeated')).toMatchObject({ summons: ['ichor-memosprite-pheasant-4062010'], toughness: 180, unlessBroken: true })
    expect(loadStage('moc-1036-12-node3').enemies['ichor-memosprite-judge-of-oblivion-4064010']!.mechanics).not.toContain('dmg-reduction-unbroken')
  })
})

describe('enemy pressure fields (ledger row 48): read from the file, decoded by the generator', () => {
  const boss = (over: Record<string, unknown>) => parseStage(file({}, { boss: over })).enemies.boss!

  it('reads extra_turns, lock_on, shield_toughness, per_turn and the attack fields', () => {
    const b = boss({
      extra_turns: { lock: 2 }, lock_on: { lock: { attacks: ['saw', 'saw'], spd_pct: 0.5 } }, shield_toughness: { saw: 180 }, per_turn: 'saw',
      attacks: [
        { id: 'lock', target: 'none', multiplier: 0, energy: 0, kind: 'lock-on' },
        { id: 'call', target: 'none', multiplier: 0, energy: 0, kind: 'summon', params: [0.1, 2, 180] },
        { id: 'clamp', target: 'aoe', multiplier: 0, energy: 10, random_targets: 3, max_hp_ratio: 0.3, main_target_multiplier: 2, dot: { key: 'd', multiplier: 0.8, hp_scale: 1 } },
        { id: 'saw', target: 'single', multiplier: 6, energy: 15, max_hp_ratio_in_state: 0.15, adjacent_max_hp_ratio: 0.08 },
      ],
    })
    expect(b.extraTurns).toEqual({ lock: 2 })
    expect(b.lockOn.lock!.attacks.map((a) => a.id)).toEqual(['saw', 'saw'])
    expect(b.lockOn.lock!.spdPct).toBe(0.5)
    expect(b.shieldToughness).toEqual({ saw: 180 })
    expect(b.perTurn?.id).toBe('saw')
    const clamp = b.profile.attacks.find((a) => a.id === 'clamp')!
    expect(clamp).toMatchObject({ randomTargets: 3, maxHpRatio: 0.3, mainMultiplier: 2, dot: { key: 'd', multiplier: 0.8, hpScale: 1 } })
    expect(b.profile.attacks.find((a) => a.id === 'saw')).toMatchObject({ maxHpRatioInState: 0.15, adjacentMaxHpRatio: 0.08 })
    const spec = stageBattleSetup({ stage: parseStage(file({}, { boss: { extra_turns: { lock: 2 }, per_turn: 'saw' } })), targeting: 'highest-hp', bigHelp: false }).waves[1]![0]!
    expect(spec.extraTurns).toEqual({ lock: 2 })
    expect(spec.perTurn?.id).toBe('saw')
    // By branch (review EA-2): { first, other, holds_after } -> { first, other, holdsAfter }.
    const byBranch = stageBattleSetup({ stage: parseStage(file({}, { boss: { extra_turns: { lock: { first: 2, other: 1, holds_after: { first: 1, other: 0 } }, saw: { first: 1, other: 0 } } } })), targeting: 'highest-hp', bigHelp: false }).waves[1]![0]!
    expect(byBranch.extraTurns).toEqual({ lock: { first: 2, other: 1, holdsAfter: { first: 1, other: 0 } }, saw: { first: 1, other: 0 } })
  })

  it('reads ally_imprison (chance, effect hit rate, delay, rolls default 1) and reports bad ones', () => {
    const withImprison = (imp: unknown) => boss({ attacks: [{ id: 'saw', target: 'single', multiplier: 6, energy: 15, ally_imprison: imp }], pattern: ['saw'], opening: [], extra_actions: {}, conditional: {} })
    const saw = (imp: unknown) => withImprison(imp).profile.attacks.find((a) => a.id === 'saw')!
    expect(saw({ chance: 0.2, effect_hit_rate: 0.36, delay: 0.5 }).allyImprison).toEqual({ chance: 0.2, effectHitRate: 0.36, delay: 0.5, rolls: 1 })
    expect(saw({ chance: 0.2, effect_hit_rate: 0.36, delay: 0.5, rolls: 2 }).allyImprison).toEqual({ chance: 0.2, effectHitRate: 0.36, delay: 0.5, rolls: 2 })
    expect(saw(undefined)).not.toHaveProperty('allyImprison')
    // A base chance above 100% (the Giver's Skill03: 150%) is valid; the roll caps it after Effect Hit Rate and RES.
    expect(saw({ chance: 1.5, effect_hit_rate: 0, delay: 0.3 }).allyImprison).toEqual({ chance: 1.5, effectHitRate: 0, delay: 0.3, rolls: 1 })
    for (const bad of [{ chance: -0.1, effect_hit_rate: 0, delay: 0.5 }, { chance: 0.2, effect_hit_rate: -1, delay: 0.5 }, { chance: 0.2, effect_hit_rate: 0, delay: -0.1 },
      { chance: 0.2, effect_hit_rate: 0, delay: 0.5, rolls: 0 }, { chance: 0.2, effect_hit_rate: 0, delay: 0.5, rolls: 1.5 }, { chance: 0.2, delay: 0.5 }, 'x']) {
      expect(() => withImprison(bad)).toThrow(/ally_imprison must be/)
    }
  })

  it('reads ally_reverberation, dispels_strong_reverberation and strong_reverberation_lock (job pf-cc) and reports bad ones', () => {
    const attacks = (rv: unknown, extra: Record<string, unknown> = {}) => [
      { id: 'saw', target: 'single', multiplier: 6, energy: 15, ally_reverberation: rv }, { id: 'fall', target: 'single', multiplier: 6, energy: 20, dispels_strong_reverberation: true },
      { id: 'six', target: 'single', multiplier: 4, energy: 10 }, ...(extra.more as unknown[] ?? []),
    ]
    const withRv = (rv: unknown, over: Record<string, unknown> = {}) => boss({ attacks: attacks(rv), pattern: ['saw'], opening: [], extra_actions: {}, conditional: {}, ...over })
    const saw = (rv: unknown) => withRv(rv).profile.attacks.find((a) => a.id === 'saw')!
    expect(saw({ chance: 0.7, effect_hit_rate: 0.36, delay: 0.7, turns: 2 }).allyReverberation).toEqual({ chance: 0.7, effectHitRate: 0.36, delay: 0.7, turns: 2 })
    expect(saw({ chance: 0.35, effect_hit_rate: 0.36, delay: 0.7, turns: 2, pick: { random: 2, min_eligible: 3, fallback: 1 } }).allyReverberation)
      .toEqual({ chance: 0.35, effectHitRate: 0.36, delay: 0.7, turns: 2, pick: { random: 2, minEligible: 3, fallback: 1 } })
    expect(saw({ chance: 0.4, effect_hit_rate: 0.28, delay: 0.4, turns: 1, while_war_armor: true }).allyReverberation).toMatchObject({ whileWarArmor: true })
    expect(withRv(undefined).profile.attacks.find((a) => a.id === 'fall')!.dispelsStrongReverberation).toBe(true)
    expect(saw(undefined)).not.toHaveProperty('allyReverberation')
    for (const bad of [{ chance: 1.2, effect_hit_rate: 0, delay: 0.7, turns: 2 }, { chance: 0.7, effect_hit_rate: 0, delay: 0.7, turns: 0 },
      { chance: 0.7, effect_hit_rate: 0, delay: -1, turns: 2 }, { chance: 0.7, effect_hit_rate: 0, delay: 0.7, turns: 1.5 },
      { chance: 0.7, effect_hit_rate: 0, delay: 0.7, turns: 2, pick: { random: 0, min_eligible: 3, fallback: 1 } },
      { chance: 0.7, effect_hit_rate: 0, delay: 0.7, turns: 2, while_war_armor: 'yes' }, 'x']) {
      expect(() => withRv(bad)).toThrow(/ally_reverberation must be/)
    }
    const spec = withRv(undefined, { strong_reverberation_lock: { held: 'fall', else: 'six' } })
    expect(spec.strongReverberationLock?.held?.id).toBe('fall')
    expect(spec.strongReverberationLock?.else?.id).toBe('six')
    expect(withRv(undefined, { strong_reverberation_lock: {} }).strongReverberationLock).toEqual({})
    expect(withRv(undefined)).not.toHaveProperty('strongReverberationLock')
    expect(() => withRv(undefined, { strong_reverberation_lock: { else: 'six' } })).toThrow(/strong_reverberation_lock must be/)
    expect(() => withRv(undefined, { strong_reverberation_lock: { held: 'nope' } })).toThrow(/"nope" is not one of its attacks/)
    expect(() => withRv(undefined, { attacks: [{ id: 'saw', target: 'single', multiplier: 6, energy: 15, dispels_strong_reverberation: 1 }] })).toThrow(/dispels_strong_reverberation must be/)
    // ally_happiness / ally_puppet / siphon / boss_stack / characters_only (the Archlotus, job pf-cc)
    const P = { outrage: 0.5, crit: 0.1, punchline: 2, crit_punchline: 10, charm: 3, charm_crit: 1.5, atk_ratio: [0.5, 2] }
    const H = { stacks: 2, max: 8, puppet_at: 6, turn_gain: 2, turns: 3, puppet_turns: 2, severance_crit_dmg: 0.8, severance_turns: 2, puppet: P }
    const one = (x: Record<string, unknown>) => withRv(undefined, { attacks: [{ id: 'saw', target: 'aoe', multiplier: 2, energy: 10, ...x }] }).profile.attacks[0]!
    expect(one({ ally_happiness: H, characters_only: true })).toMatchObject({ charactersOnly: true, allyHappiness: { stacks: 2, max: 8, puppetAt: 6, puppet: { critPunchline: 10, atkRatio: [0.5, 2] } } })
    expect(one({ ally_puppet: { turns: 1, needs_stack: 'g', puppet: P }, boss_stack: 'g', siphon: { max_hp_ratio: 0.2, heal: 0.005 } }))
      .toMatchObject({ allyPuppet: { turns: 1, needsStack: 'g' }, bossStack: 'g', siphon: { maxHpRatio: 0.2, heal: 0.005 } })
    expect(() => one({ ally_happiness: { ...H, turns: 0 } })).toThrow(/ally_happiness must be/)
    expect(() => one({ ally_happiness: { ...H, puppet: { ...P, outrage: 2 } } })).toThrow(/puppet must be/)
    expect(() => one({ ally_happiness: { ...H, puppet: { ...P, atk_ratio: [2, 0.5] } } })).toThrow(/puppet must be/)
    expect(() => one({ ally_puppet: { turns: 1.5, puppet: P } })).toThrow(/ally_puppet must be/)
    expect(() => one({ siphon: { max_hp_ratio: -1, heal: 0 } })).toThrow(/siphon must be/)
    expect(() => one({ boss_stack: 3 })).toThrow(/boss_stack must be/)
    expect(() => one({ characters_only: 'yes' })).toThrow(/characters_only must be/)
    // ally_freeze (Cocolia's Freeze, job pf-cc)
    const fzOf = (f: unknown) => withRv(undefined, { attacks: [{ id: 'saw', target: 'single', multiplier: 1.5, energy: 10, ally_freeze: f }] }).profile.attacks[0]!
    expect(fzOf({ chance: 1, effect_hit_rate: 0.28, turns: 2, multiplier: 1.5, delay_cost: 0.5 }).allyFreeze).toEqual({ chance: 1, effectHitRate: 0.28, turns: 2, multiplier: 1.5, delayCost: 0.5 })
    for (const bad of [{ chance: 1, effect_hit_rate: 0.28, turns: 0, multiplier: 1.5, delay_cost: 0.5 }, { chance: 1, effect_hit_rate: 0.28, turns: 2, multiplier: -1, delay_cost: 0.5 },
      { chance: 1, effect_hit_rate: 0.28, turns: 2, multiplier: 1.5, delay_cost: 1.5 }, { chance: 2, effect_hit_rate: 0.28, turns: 2, multiplier: 1.5, delay_cost: 0.5 },
      { chance: 1, effect_hit_rate: 0.28, turns: 2, multiplier: 1.5 }, { chance: 1, effect_hit_rate: 0.28, turns: 1.5, multiplier: 1.5, delay_cost: 0.5 }, 'x']) {
      expect(() => fzOf(bad)).toThrow(/ally_freeze must be/)
    }
  })

  it('Strong Reverberation (generated, job pf-cc): the MoC n3 Envoy, the PF n1 Envoy\'s lock and the Furiae Warrior', () => {
    const envoy = loadStage('moc-1036-12-node3').enemies['aurumaton-spectral-envoy-2013020']!
    const by = (id: string) => envoy.profile.attacks.find((a) => a.id === id)!
    expect(by('skill02').allyReverberation).toEqual({ chance: 0.7, effectHitRate: 0.36, delay: 0.7, turns: 2 })
    expect(by('skill03').allyReverberation).toEqual({ chance: 0.35, effectHitRate: 0.36, delay: 0.7, turns: 2, pick: { random: 2, minEligible: 3, fallback: 1 } })
    expect(by('skill04')).toMatchObject({ multiplier: 6, dispelsStrongReverberation: true })
    expect(envoy.strongReverberationLock?.held?.id).toBe('skill04')
    expect(envoy.strongReverberationLock?.else?.id).toBe('skill06')
    expect(envoy.mechanics).not.toContain('crowd-control:reverberation')
    const pf = loadStage('pf-2028-4-node1')
    expect(pf.enemies['aurumaton-spectral-envoy-201302012']!.strongReverberationLock).toEqual({})
    const warrior = pf.enemies['furiae-warrior-4012010']!
    expect(warrior.profile.attacks.find((a) => a.id === 'skill01')!.allyReverberation).toEqual({ chance: 0.4, effectHitRate: 0.28, delay: 0.4, turns: 1, whileWarArmor: true })
    // Its Reverberation on itself at 0 War Armor is built (job moc1037-gaps: `self-reverberation`), so no longer a mechanics tag.
    expect(warrior.mechanics).not.toContain('self-reverberation:at-0-war-armor')
    expect(warrior.interactions?.find((i) => i.kind === 'self-reverberation')).toMatchObject({ attack: 'skill01', turns: 1, delay: 0.4 })
    // Cocolia's Hoarfrost (PF n2): a single-target 150% hit that Freezes (was a target-none no-op).
    const cocolia = loadStage('pf-2028-4-node2').enemies['cocolia-100401012']!.profile.attacks.find((a) => a.id === 'skill04')!
    expect(cocolia).toMatchObject({ target: 'single', multiplier: 1.5, energy: 10, allyFreeze: { chance: 1, effectHitRate: 0.28, turns: 2, multiplier: 1.5, delayCost: 0.5 } })
    expect(cocolia.kind).toBeUndefined()
    // The Archlotus (PF n3): Spray on every character with Happiness, Embrace's Puppet with Wicked Grin, Siphon Woe, the afflicted branch.
    const n3 = loadStage('pf-2028-4-node3')
    const arch = n3.enemies['paramount-bliss-inverted-illwish-archlotus-5024014']!
    const of = (id: string) => arch.profile.attacks.find((a) => a.id === id)!
    const rules = { outrage: 0.5, crit: 0.1, punchline: 2, critPunchline: 10, charm: 3, charmCrit: 1.5, atkRatio: [0.5, 2] }
    expect(of('skill04')).toMatchObject({ target: 'aoe', multiplier: 2, charactersOnly: true,
      allyHappiness: { stacks: 2, max: 8, puppetAt: 6, turnGain: 2, turns: 3, puppetTurns: 2, severanceCritDmg: 0.8, severanceTurns: 2, puppet: rules } })
    expect(of('skill06').allyPuppet).toEqual({ turns: 1, needsStack: 'wicked-grin', puppet: rules })
    expect(of('skill03')).toMatchObject({ target: 'none', siphon: { maxHpRatio: 0.2, heal: 0.005 } })
    expect(arch.profile.pattern[0]!.branch).toMatchObject({ when: 'allies-afflicted', then: { id: 'skill03' }, else: { id: 'skill01' } })
    expect(n3.enemies['illwish-lotus-5022010']!.profile.attacks[0]!.bossStack).toBe('wicked-grin')
    // The battle's enemy spec carries the lock (run.ts stageBattleSetup).
    const moc = loadStage('moc-1036-12-node3')
    const specs = stageBattleSetup({ stage: moc, targeting: 'highest-hp', bigHelp: false }).waves.flat()
    expect(specs.find((x) => x.name === 'aurumaton-spectral-envoy-2013020')!.strongReverberationLock?.held?.id).toBe('skill04')
  })

  it('reports bad values', () => {
    expect(() => boss({ extra_turns: { lock: 0 } })).toThrow(/extra_turns.lock must be a whole number/)
    expect(() => boss({ extra_turns: { lock: { first: 2 } } })).toThrow(/extra_turns.lock must be a whole number from 1 to 4, or \{ first, other/)
    expect(() => boss({ extra_turns: { lock: { first: 2, other: 1, holds_after: { first: 1 } } } })).toThrow(/extra_turns.lock must be/)
    expect(() => boss({ lock_on: { lock: { attacks: [] } } })).toThrow(/lock_on.lock must be/)
    expect(() => boss({ per_turn: 'nope' })).toThrow(/"nope" is not one of its attacks/)
    expect(() => boss({ attacks: [{ id: 'saw', target: 'single', multiplier: 6, energy: 15, random_targets: 3 }], pattern: ['saw'], opening: [], extra_actions: {}, conditional: {} })).toThrow(/need an AoE/)
    expect(() => parseStage(file({}, { boss: { interactions: [{ kind: 'retaliation', damage: 600, on: 'everyone' }] } }))).toThrow(/on must be/)
  })

  it('reads retaliation and negative-hp, and a charge state\'s enter_attack', () => {
    const s = parseStage(file({}, { boss: { interactions: [
      { kind: 'retaliation', damage: 600, on: 'linked-summons', while: 'charging' },
      { kind: 'negative-hp', turns: 2, dmg_down: 0.9, break_down: 0.5 },
      { kind: 'charge-state', dmg_reduction: 0.9, toughness_protection: true, fill: 0.2, counter: 0.3, empty_hp_loss: 0.15, action_delay: 2, enter_attack: 'saw' },
    ] } }))
    expect(s.enemies.boss!.interactions).toEqual([
      { kind: 'retaliation', damage: 600, on: 'linked-summons', while: 'charging' },
      { kind: 'negative-hp', turns: 2, dmgDown: 0.9, breakDown: 0.5 },
      { kind: 'charge-state', dmgReduction: 0.9, toughnessProtection: true, fill: 0.2, counter: 0.3, emptyHpLoss: 0.15, actionDelay: 2, enterAttack: 'saw' },
    ])
  })

  it('the generated Judge of Oblivion: Glower gives 2 extra actions as the first action of a turn, 1 otherwise (decoded), a 3-attack lock-on at SPD +50%, 180 Toughness per shielded hit', () => {
    const judge = loadStage('moc-1036-12-node3').enemies['ichor-memosprite-judge-of-oblivion-4064010']!
    // Monster_W4_Serpent_01_Skill03_Phase02: holds OneMore -> OneMore LifeTime 2 + OneMoreCount 2; else OneMoreCount 1 (review EA-2).
    expect(judge.extraTurns).toEqual({ skill03: { first: 2, other: 1, holdsAfter: { first: 1, other: 0 } }, skill06: 1 })
    expect(judge.lockOn.skill03!.attacks.map((a) => a.id)).toEqual(['skill01', 'skill01', 'skill04'])
    expect(judge.lockOn.skill03!.spdPct).toBe(0.5)
    expect(judge.shieldToughness).toEqual({ skill01: 180, skill04: 180 })
    expect(judge.phases![1]!.pattern.map((a) => a.id)).toEqual(['skill07', 'skill03', 'field<5?skill02:skill05', 'field<5?skill02:skill05', 'first?skill06:skill05!'])
    expect(judge.profile.attacks.find((a) => a.id === 'skill07')).toMatchObject({ target: 'aoe', multiplier: 4.5, mainMultiplier: 14 })
  })

  it('the generated Guide of Withering and Decay: Skill01 every turn, Atrophy DMG by Max HP, ThirstBlood, retaliation, negative HP', () => {
    const guide = loadStage('as-3023-4-node2').enemies['guide-of-withering-and-decay-401403604']!
    expect(guide.perTurn?.id).toBe('skill01')
    const a = (id: string) => guide.profile.attacks.find((x) => x.id === id)!
    expect(a('skill03')).toMatchObject({ target: 'aoe', multiplier: 0, randomTargets: 3, maxHpRatio: 0.3, dot: { key: 'thirstblood', multiplier: 0.8, hpScale: 1 } })
    expect(a('skill05')).toMatchObject({ target: 'aoe', multiplier: 0, maxHpRatio: 1.2 })
    expect(a('skill01')).toMatchObject({ multiplier: 4, maxHpRatioInState: 0.15 })
    expect(guide.interactions.find((x) => x.kind === 'retaliation')).toMatchObject({ damage: 600, on: 'linked-summons', while: 'charging' })
    expect(guide.interactions.find((x) => x.kind === 'negative-hp')).toMatchObject({ turns: 2, dmgDown: 0.9, breakDown: 0.5 })
    expect(guide.interactions.find((x) => x.kind === 'charge-state')).toMatchObject({ enterAttack: 'skill05' })
    // Atrophy DMG is fixed DMG (job as-n2-calib): the Guide's Max-HP attacks and its retaliation, the Arms' Fragrance of Death attack.
    for (const id of ['skill01', 'skill02', 'skill03', 'skill05', 'skill06']) expect(a(id).fixedMaxHp, id).toBe(true)
    expect(guide.interactions.find((x) => x.kind === 'retaliation')).toMatchObject({ fixed: true })
    const arms = Object.entries(loadStage('as-3023-4-node2').enemies).filter(([k]) => k.startsWith('the-long-arms-of-sorrow'))
    expect(arms.length).toBe(2)
    for (const [, arm] of arms) {
      expect(arm.profile.attacks.find((x) => x.id === 'skill02')!.fixedMaxHp).toBe(true)
      expect(arm.profile.attacks.find((x) => x.id === 'skill01')!.fixedMaxHp).toBeUndefined()
    }
  })

  it('reads fixed_max_hp and retaliation fixed; bad types are problems', () => {
    const b = boss({ attacks: [{ id: 'saw', target: 'single', multiplier: 0, energy: 0, max_hp_ratio: 0.3, fixed_max_hp: true }], pattern: ['saw'], opening: [], extra_actions: {}, conditional: {} })
    expect(b.profile.attacks[0]).toMatchObject({ maxHpRatio: 0.3, fixedMaxHp: true })
    const plain = boss({ attacks: [{ id: 'saw', target: 'single', multiplier: 0, energy: 0, max_hp_ratio: 0.3 }], pattern: ['saw'], opening: [], extra_actions: {}, conditional: {} })
    expect(plain.profile.attacks[0]).not.toHaveProperty('fixedMaxHp')
    expect(() => boss({ attacks: [{ id: 'saw', target: 'single', multiplier: 0, energy: 0, fixed_max_hp: 'yes' }], pattern: ['saw'], opening: [], extra_actions: {}, conditional: {} })).toThrow(/fixed_max_hp/)
    const s = parseStage(file({}, { boss: { interactions: [{ kind: 'retaliation', damage: 600, on: 'linked-summons', while: 'charging', fixed: true }] } }))
    expect(s.enemies.boss!.interactions).toEqual([{ kind: 'retaliation', damage: 600, on: 'linked-summons', while: 'charging', fixed: true }])
    expect(() => parseStage(file({}, { boss: { interactions: [{ kind: 'retaliation', damage: 600, on: 'linked-summons', fixed: 1 }] } }))).toThrow(/fixed/)
  })
})

describe('the generated skill summons (tools/gamedata/stages/summons.mjs, decoded from the datamine; audit 2026-12 B1)', () => {
  it("the Judge's Execution in Place (a summon turn): 2 Pheasants, first turns after Skill02[0] / Skill02[3] gauges (ledger 76)", () => {
    const j = loadStage('moc-1036-12-node3').enemies['ichor-memosprite-judge-of-oblivion-4064010']!
    expect(j.interactions.find((x) => x.kind === 'skill-summons')).toEqual(expect.objectContaining({
      skill: 'skill02', summons: [{ key: 'ichor-memosprite-pheasant-4062010', delay: 0.1 }, { key: 'ichor-memosprite-pheasant-4062010', delay: 0.5 }], replace: false,
    }))
    // Its phase patterns are the AI walk with branch steps: summon-or-Clamps by the field, Name the Culprit only as a turn's first action.
    expect(j.phases![1]!.opening.map((a) => a.id)).toEqual(['skill05', 'skill02', 'first?skill06:skill05!'])
    expect(j.phases![1]!.pattern.map((a) => a.id)).toEqual(['skill07', 'skill03', 'field<5?skill02:skill05', 'field<5?skill02:skill05', 'first?skill06:skill05!'])
  })

  it('the Noontide Gryphon (MoC 1036 node 2, PF node 3) summons its 4 Meteoric Eagles with Heralding the Dawn, delays Skill02[1..4]', () => {
    for (const [id, gryphon, eagle] of [['moc-1036-12-node2', 'noontide-gryphon-402301001', 'meteoric-eagle-402201001'], ['pf-2028-4-node3', 'noontide-gryphon-402301002', 'meteoric-eagle-4022010']] as const) {
      const s = loadStage(id)
      expect(s.enemies[gryphon]!.interactions, id).toEqual([expect.objectContaining({
        kind: 'skill-summons', skill: 'skill02', replace: true,
        summons: [0.5, 0.8, 1.1, 1.5].map((delay) => ({ key: eagle, delay })),
      })])
      expect(s.unmodelled.filter((l) => l.startsWith(`${gryphon}:`) && /never appear/.test(l)), id).toEqual([])
    }
  })
})

describe('the generated enemy timing (audit 2026-12 B7 / B8)', () => {
  it('InitialDelayRatio and skill DelayRatio reach the enemy specs of the battle', () => {
    const setup = stageBattleSetup({ stage: loadStage('moc-1036-12-node1'), targeting: 'highest-hp', bigHelp: false })
    const all = setup.waves.flat()
    expect(all.find((e) => e.name === 'rocking-rebel-5013010')!.initialDelay).toBe(0.25)
    expect(all.find((e) => e.name === 'decaying-shadow-800304016')!.profile.attacks.find((a) => a.id === 'skill05')!.delayRatio).toBe(2)
  })
})
