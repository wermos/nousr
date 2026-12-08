import type { Battle } from '../battle/battle'
import { type EnemySpec, phaseMaxHps } from '../battle/enemies'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import type { Stage } from '../stage/stage'
import type { ModeModule, ModeOptions, ModeScore, PreparedMode, StageModeInstance } from './mode'
import { isRecord, scoreTargets, STARWARD, starwardScore } from './mode'
import { type StageBuffChoice, stageBuffNotes } from './stageBuffs'
import { applyEnemyEffects, StageEffects } from './stageEffects'

/**
 * Apocalyptic Shadow (local fork, 2026-12-05). Sources, in order:
 *
 * SCORE (game data: StrongChallenge_Scoring_Ability_0001 / _0002, ScoringGroup 902, fetched into .gamedata-stages; the rule text is
 * TextMapEN 7039255158974959772): HP part = 2,000 x (Boss HP removed / the Boss's total HP) (the general branch:
 * (CurrentBossMaxHP - CurrentBossLeftHP) / AllBossMaxHP x 2000); time part, only when the Boss is defeated = 2,000 x RemainDelaySlice /
 * MaxDelaySlice, RemainDelaySlice = max(0, floor(MaxDelaySlice - GlobalActionDelay x 10)), set to 0 on a loss. The timer reaching 0
 * ends the battle ("TimeLimit"). GlobalActionDelay x 10 is the action value used (the same unit conversion the Pure Fiction timer's
 * progress bar uses: ActionDelay x 10 = 100 at the start of a SPD-100 timer). So a node is worth at most 4,000; the targets are for
 * node 1 + node 2 (ChallengeBossTargetConfig: 4,000 / 5,200 / 6,600; Starward 6,000 / 7,800 / 9,900 over 3 nodes).
 * TIMER SIZE: ExcelOutput/ConstValueChallengeCommon.json (datamine audit 2026-12 A5): Strong_Challenge_Battle_MaxHPScore 2000 and
 * _MaxDelaySliceScore 2000 (the two 2,000-point parts above, confirmed) and Strong_Challenge_Battle_MaxDelaySlice **200** (the hash
 * 118995597 = "MaxDelaySlice"). The HUD and the COMMUNITY (rarittel.com AS calculator, "from an initial value of 2000") give 2,000
 * action value; how the 200 becomes 2,000 is not in the data we hold (read as 200 slices of 10 AV, a x10 in code: inferred). Built: a
 * 2,000 AV timer; the time part counts whole AV (`asScore` floors timer - defeat time, which matches ledger 46: 3,293 = 2,000 + 1,293);
 * if the game counts 10-AV slices, the time points move in steps of 10 (at most 10 points a node). IN-GAME CHECK: the timer at battle
 * start, and whether the time points come in steps.
 * PERIOD "Ruinous Embers" (MazeBuff 3110018 = [0.25, 0.15], game text): enemies take +25% Skill DMG and +15% Elation DMG; breaking a
 * "Steadfast Safeguard" enemy dispels control debuffs on allies (none in NouSR) and activates all their Ultimates.
 * STEADFAST SAFEGUARD (boss trait SkillEX01 = [0.5, 1, 1.5] on all three bosses; game text: "Damage received ... is greatly reduced.
 * However, after being Weakness Broken, its action is additionally delayed and it receives more DMG, as well as recovering all targets'
 * Skill Points and activating all targets' Ultimates"; the config passes MDF_IF_BOSS_Common_Defence, _BreakDelay and
 * _WeaknessDMGUpRatio to a SuperArmorController, which adds a super-armor modifier while unbroken, "ModifyActionDelay" on break and
 * "AllDamageTypeTakenRatio" while broken). PARAMETERS (2026-12-05, ledger row 46; was read in the text's order, which swapped the last
 * two): the Guide's config names them MDF_IF_BOSS_Common_Defence = SkillEX01[0], MDF_IF_BOSS_WeaknessDMGUpRatio = [1],
 * MDF_IF_BOSS_BreakDelay = [2], and the in-game trait text reads "take 50% less DMG ... the DMG it receives increases by 100%".
 * THE 50% IS A DMG REDUCTION, NOT RES (2026-12-08, framework validation/conductor-dmg-gap.md): the 3023 bosses' controller
 * (MMonster_W2_Cocolia_00_IF_SuperArmorController, Config/ConfigAbility/BattleEvent/StrongChallengeEX_Environment_Ability.json; the
 * common MCommon_SuperArmorController is the same) passes MDF_IF_BOSS_Common_Defence into MCommon_SuperArmor_IF's
 * "MDF_AllDamageTypeResistance", and that modifier's OnStack is StackProperty **AllDamageReduce** (the dynamic value's name says
 * resistance; the property it feeds is the DMG reduction). So it is x(1 - 0.5) on every hit, outside RES (an attacker's RES PEN does
 * not touch it) and multiplied with the boss's other AllDamageReduce (Lasting Antibac): FINAL_DMG_MULTIPLY. Measured (recording
 * 2026.12.07 23.48.25, Silver Wolf LV.999's Final Hit on the Conductor and two Daybreak members, Yao Guang's RES PEN 20% up):
 * Conductor / member 0.2400 with 2 Lasting Antibac layers and 1.1200 with 1 = (0.5 x 0.12) / 0.25 and (0.5 x 0.56) / 0.25 exactly;
 * read as RES the sim gave 0.280 (0.7 x 0.12 / (0.25 x 1.2)), i.e. the 0.857 gap. DMG taken +100% while broken, an extra 150% action
 * delay on break (not in the text). On break every character's Energy is filled ("activates their Ultimates") and Skill Points are
 * filled.
 * THE 50% IS GONE FOR THE REST OF THE PHASE ONCE BROKEN (2026-12-08, review-sw4-conductor CD-R2): the controller's OnBeingBreak removes
 * MCommon_SuperArmor_IF and adds MCommon_SuperArmorBreak_IF; OnEndBreak removes only the Break one; MCommon_SuperArmor_IF comes back only
 * at OnCreate and at OnHPChange with ByCompareHPRatio Equal 1 (full HP: the next phase's refill). So after the break ends in the same
 * phase the Boss has neither the 50% reduction nor the +100% until its next phase (`steadfastLost`, reset when its HP is refilled:
 * enemyPhaseChanged / enemyRevived).
 * IN-GAME CHECK: a Boss that recovers from its break before its phase ends takes x2 the pre-break damage from the same hit.
 * PHASES: the Bosses have 2 phases. Their stage files carry the phases decoded from game data (`phases`: each phase's Max HP ratio,
 * turn pattern and entry, tools/gamedata/stages/phases.mjs; the engine runs them, src/battle/enemies.ts): the HP bar refills on the
 * phase change, and the score's "Boss total HP" is every phase's Max HP added up (`phaseMaxHps`). A stage file without `phases` falls
 * back to `phaseRefill`: each phase has the listed Max HP and phase 1's turn pattern. IN-GAME CHECK.
 * FINALITY'S AXIOM (2026-12-05): the scenario's `enemies.stage_buff`, as data (src/modes/stageBuffs.ts, data/stage-buffs/effects.json,
 * the primitives of src/modes/stageEffects.ts): its enemy changes in `prepare`, its buffs and triggers in the battle.
 * STARS (2026-12-05): at Starward pace (the user plays Starward: 6,000 / 7,800 / 9,900 and the Prismatic 10,200 over 3 nodes; the same
 * per-node share as the regular 4,000 / 5,200 / 6,600 over 2), src/modes/mode.ts `STARWARD`.
 */

export const AS_HP_POINTS = 2000
export const AS_TIME_POINTS = 2000
/** MaxDelaySlice, in action value (COMMUNITY reading; see the header). */
export const AS_TIMER_AV = 2000
export const AS_TIMER_ID = 'as.timer'

/**
 * Steadfast Safeguard: SkillEX01 = [Common_Defence, WeaknessDMGUpRatio, BreakDelay] (the boss configs pass MDF_IF_BOSS_Common_Defence =
 * SkillEX01[0], MDF_IF_BOSS_WeaknessDMGUpRatio = SkillEX01[1], MDF_IF_BOSS_BreakDelay = SkillEX01[2] to the SuperArmorController,
 * Monster_W4_Pollux_00_Ability_IF SkillP01; ledger row 46), read from the stage file's `as.steadfast_safeguard.params` (3023: [0.5, 1,
 * 1.5]). In-game boss trait text (recording 06.23.45.29, 0:01): "Boss Mirage and its summons take 50% less DMG. After its Weakness is
 * broken, its action is additionally delayed and the DMG it receives increases by 100%." Applied to the Boss only (the controller sits
 * on its own config; recording 2026.12.07 23.48.25: the 0.5 factor on the Conductor, none on a Daybreak member).
 */

/** The node's points (StrongChallenge_Scoring_Ability_0001 / _0002): HP part, plus the time part when the Boss was defeated. */
export function asScore(o: { removed: number, total: number, defeatedAt?: number, timer: number }): { hp: number, time: number } {
  if (!(o.total > 0)) throw new Error(`total must be positive, got ${o.total}`)
  if (o.defeatedAt === undefined) return { hp: AS_HP_POINTS * Math.min(1, Math.max(0, o.removed / o.total)), time: 0 }
  const slices = Math.max(0, Math.floor(o.timer - o.defeatedAt))
  return { hp: AS_HP_POINTS, time: (AS_TIME_POINTS * slices) / o.timer }
}

/**
 * The period's DMG taken (MazeBuff 3110018 params [Skill, Elation], the stage file's `period_buff`). Missing params are an error naming
 * the stage, not this period's values in silence (framework review-harsh F-22 / F-23): a new period's buff is decoded first
 * (framework/endgame/new-reset.md step 4).
 */
function periodParams(stage: Stage): { skill: number, elation: number } {
  const p = (stage.periodBuff?.params ?? []).filter((x): x is number => typeof x === 'number')
  if (p.length < 2) throw new Error(`Stage "${stage.id}": period_buff ${stage.periodBuff?.id ?? '(none)'} has no [Skill, Elation] DMG-taken params; decode the period's buff (framework/endgame/new-reset.md step 4)`)
  return { skill: p[0]!, elation: p[1]! }
}

/** Steadfast Safeguard's [DMG reduction, broken DMG taken, break delay] (`as.steadfast_safeguard.params`); missing ones are an error. */
function steadfastParams(stage: Stage): { dmgReduction: number, breakDelay: number, brokenDmgTaken: number } {
  const as = isRecord(stage.as) ? stage.as : {}
  const ss = isRecord(as.steadfast_safeguard) ? as.steadfast_safeguard : {}
  const p = Array.isArray(ss.params) ? ss.params.filter((x): x is number => typeof x === 'number') : []
  if (p.length < 3) throw new Error(`Stage "${stage.id}": as.steadfast_safeguard has no [Common_Defence, WeaknessDMGUpRatio, BreakDelay] params (boss trait SkillEX01)`)
  return { dmgReduction: p[0]!, brokenDmgTaken: p[1]!, breakDelay: p[2]! }
}

/** The option's changes to the enemies (`enemy-res`: Literary Brilliance), on copies; summons too. */
function withAxiom(axiom: StageBuffChoice | undefined, specOf: (key: string) => EnemySpec): (key: string) => EnemySpec {
  if (axiom === undefined || !axiom.effects.some((e) => e.type === 'enemy-res')) return specOf
  const cache = new Map<EnemySpec, EnemySpec>()
  const copy = (spec: EnemySpec): EnemySpec => {
    const known = cache.get(spec)
    if (known) return known
    const changed = applyEnemyEffects(axiom.effects, axiom.params, axiom.name, spec)
    const out = changed === spec ? { ...spec } : changed
    cache.set(spec, out)
    if (spec.summons) out.summons = spec.summons.map((s) => ({ spec: copy(s.spec), count: s.count }))
    return out
  }
  return (key) => copy(specOf(key))
}

function prepare(stage: Stage, plainSpecOf: (key: string) => EnemySpec, options: ModeOptions = {}): PreparedMode {
  const as = isRecord(stage.as) ? stage.as : undefined
  const bossKey = as && typeof as.boss === 'string' ? as.boss : undefined
  if (bossKey === undefined || !(bossKey in stage.enemies)) throw new Error(`Stage "${stage.id}": an Apocalyptic Shadow stage needs as.boss (an enemy key)`)
  const specOf = withAxiom(options.buff, plainSpecOf)
  const boss: EnemySpec = { ...specOf(bossKey), phaseRefill: true }
  const waves = stage.waves.map((w) => w.enemies.map((k) => (k === bossKey ? boss : specOf(k))))
  if (!waves.some((w) => w.includes(boss))) throw new Error(`Stage "${stage.id}": the Boss ${bossKey} is in no wave`)
  return { waves, setup: { id: 'as', create: (battle) => new ApocalypticShadowRun(battle, stage, boss, AS_TIMER_AV, options.buff) } }
}

/** One battle's Apocalyptic Shadow state. */
export class ApocalypticShadowRun implements StageModeInstance {
  private timeUp = false
  private bossId: UnitId | undefined
  private defeatedAt: number | undefined
  private breaks = 0
  /** The Boss lost MCommon_SuperArmor_IF to a break in this phase (back at the next phase's full-HP refill; see the header). */
  private steadfastLost = false
  private readonly period: { skill: number, elation: number }
  private readonly steadfast: { dmgReduction: number, breakDelay: number, brokenDmgTaken: number }
  private readonly axiom: StageEffects | undefined

  constructor(
    private readonly battle: Battle,
    stage: Stage,
    private readonly boss: EnemySpec,
    private readonly timer: number = AS_TIMER_AV,
    private readonly buff?: StageBuffChoice,
  ) {
    this.period = periodParams(stage)
    this.steadfast = steadfastParams(stage)
    scoreTargets(stage.as, stage.id) // the stage file must have its targets (the score is paced at Starward's)
    this.axiom = buff !== undefined && buff.effects.length > 0 ? new StageEffects(battle, buff.effects, buff.params, buff.name, {}, buff.id) : undefined
    const { timeline, enemies } = battle
    this.bossId = enemies.ids.find((id) => enemies.specOf(id) === boss)
    // The timer: a battle event whose one turn comes when the timer runs out (allies win action-value ties).
    battle.addBattleEvent({ id: AS_TIMER_ID, baseSpd: 10_000 / timer, takeTurn: () => { this.timeUp = true } })
    timeline.bus.on('waveStarted', ({ enemies: added }) => {
      this.bossId ??= added.find((id) => battle.enemies.specOf(id) === boss)
    })
    timeline.bus.on('enemyDefeated', ({ enemy, at }) => {
      if (enemy === this.bossId && this.defeatedAt === undefined) this.defeatedAt = at
    })
    // Back at full HP (the controller's OnHPChange, HP ratio 1): the next phase, or a refill to full HP (`phaseRefill`, a Voracity revive).
    const restored = ({ enemy }: { enemy: UnitId }) => { if (enemy === this.bossId) this.steadfastLost = false }
    timeline.bus.on('enemyPhaseChanged', restored)
    timeline.bus.on('enemyRevived', restored)
    timeline.bus.on('weaknessBroken', ({ enemy }) => {
      if (enemy !== this.bossId) return
      this.breaks += 1
      this.steadfastLost = true
      timeline.delay(enemy, this.steadfast.breakDelay)
      // "activating all targets' Ultimates" and "recovering all targets' Skill Points".
      for (const m of battle.members) {
        const c = battle.party.get(m.key)
        if (!c.downed) battle.party.setEnergy(m.key, c.maxEnergy)
      }
      const missing = battle.skillPointCap - battle.skillPoints
      if (missing > 0) battle.gainSkillPoints(missing)
    })
  }

  injectedBuffs(_attacker: string, enemy: UnitId): InjectedBuff[] {
    const out: InjectedBuff[] = [
      { stat: 'VULNERABILITY', value: this.period.skill, target: 'team', damageType: 'SKILL', label: 'Ruinous Embers (Skill DMG taken)' },
      { stat: 'VULNERABILITY', value: this.period.elation, target: 'team', damageType: 'ELATION', label: 'Ruinous Embers (Elation DMG taken)' },
    ]
    if (enemy === this.bossId) {
      // Unbroken: AllDamageReduce (a separate multiplier, not RES), until the first break of the phase. Broken: AllDamageTypeTakenRatio.
      // Recovered from a break in the same phase: neither (see the header).
      if (this.battle.enemies.isBroken(enemy)) out.push({ stat: 'VULNERABILITY', value: this.steadfast.brokenDmgTaken, target: 'team', label: 'Steadfast Safeguard (broken)' })
      else if (!this.steadfastLost && this.steadfast.dmgReduction > 0) out.push({ stat: 'FINAL_DMG_MULTIPLY', value: -this.steadfast.dmgReduction, target: 'team', label: 'Steadfast Safeguard' })
    }
    if (this.axiom) out.push(...this.axiom.injectedBuffs(_attacker))
    return out
  }

  stop(): boolean {
    return this.timeUp
  }

  score(): ModeScore {
    const { enemies } = this.battle
    const unit = this.bossId === undefined ? undefined : enemies.report().find((e) => e.id === this.bossId)
    const perPhase = phaseMaxHps(this.boss)
    const phases = perPhase.length
    const total = perPhase.reduce((a, b) => a + b, 0) || 1
    const phase = unit?.phase ?? 1
    const before = perPhase.slice(0, phase - 1).reduce((a, b) => a + b, 0)
    const removed = unit === undefined ? 0 : before + ((unit.maxHp || perPhase[phase - 1]!) - unit.hp)
    const s = asScore({ removed, total, ...(this.defeatedAt !== undefined && { defeatedAt: this.defeatedAt }), timer: this.timer })
    const points = Math.floor(s.hp + s.time + 1e-9)
    return {
      mode: 'as',
      points,
      max: AS_HP_POINTS + AS_TIME_POINTS,
      parts: [
        { label: 'Boss HP', points: s.hp, max: AS_HP_POINTS, detail: this.defeatedAt !== undefined ? 'defeated' : `${Math.round((removed / total) * 1000) / 10}% of ${phases} phase(s) removed` },
        {
          label: 'action value left',
          points: s.time,
          max: AS_TIME_POINTS,
          detail: this.defeatedAt !== undefined ? `defeated at ${this.defeatedAt.toFixed(1)} of ${this.timer} AV` : 'Boss not defeated',
        },
      ],
      ...starwardScore('as', points),
      ...(this.buff !== undefined && { buff: { id: this.buff.id, name: this.buff.name } }),
      stats: { boss_breaks: this.breaks, timer_av: this.timer, phase, ...(this.defeatedAt !== undefined && { defeated_at: this.defeatedAt }) },
    }
  }
}

export const ApocalypticShadow: ModeModule = {
  mode: 'as',
  periods: ['as-2026-11-navigators-netherveil'],
  prepare,
  notes(stage: Stage, options: ModeOptions = {}) {
    const p = periodParams(stage)
    const s = steadfastParams(stage)
    const axiom = stageBuffNotes(stage, options.buff)
    return {
      modelled: [
        `Apocalyptic Shadow rules (src/modes/apocalypticShadow.ts): score = 2,000 x Boss HP share removed, + 2,000 x action value left / ${AS_TIMER_AV} ` +
          `when the Boss is defeated (game data); the battle ends when the timer runs out; enemies take +${p.skill * 100}% Skill DMG and ` +
          `+${p.elation * 100}% Elation DMG; Steadfast Safeguard on the Boss: DMG taken -${s.dmgReduction * 100}% (a DMG reduction, not RES) until its first break of the phase, then +${s.breakDelay * 100}% ` +
          `action delay, DMG taken +${s.brokenDmgTaken * 100}% while broken, and all Energy and Skill Points filled`,
        `IN-GAME CHECK: the ${AS_TIMER_AV} AV timer (community value); Steadfast Safeguard's numbers in the text's order; each Boss phase refills ` +
          "the HP bar to that phase's Max HP (the decoded phases)",
        `Score stars are shown at Starward pace: this node's share of ${STARWARD.as.targets.join(' / ')} (Prismatic ${STARWARD.as.prismatic}) over 3 nodes`,
        ...axiom.modelled,
      ],
      notModelled: [
        ...(Object.values(stage.enemies).some((e) => e.maxPhase > 1 && e.phases === undefined)
          ? ['Apocalyptic Shadow: the Boss fights its phase-1 turn pattern in phase 2 (no decoded phases in the stage file)']
          : []),
        ...axiom.notModelled,
      ],
    }
  },
}
