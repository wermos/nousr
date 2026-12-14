import type { Battle } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { EnemyRank } from '../stage/stage'
import type { PeriodModule } from './period'

/**
 * Memory of Chaos, Echo of Darkness (group 1037, runs 2026-12-14 to 2027-01-25 UTC+8; local fork 2026-12-14, framework job
 * reset-moc-1037).
 *
 * Game text (MazeBuff 3030150 "Memory Turbulence", ParamList [0.5, 1, 15, 0.12, 0.02, 0.012]; the stage files' `period_buff`):
 *
 *   "Basic ATK DMG dealt by all ally targets increases by 50%. After an ally character uses Basic ATK, adds 1 Hit(s) Per Action to
 *    "Memory Turbulence," up to 15 hit(s). / At the start of each Cycle, each hit of "Memory Turbulence" deals 1 instance of True DMG
 *    to one random enemy target."
 *
 * Game data (decoded 2026-12-14): Config/ConfigAbility/BattleEventAbility_2.json `BattleEventAbility_Challenge_Month_50` (the period's
 * BattleEvent 30150). Its OnAdd adds `Modifier_BattleEventAbility_Challenge_Month_50` to the battle event with BattleEvent_P1_ADF ..
 * P6_ADF = #BattleEvent params 0..5; the modifier's DynamicHashes are those names (the game's string hash, interactions.mjs
 * `gameHash`: P1_ADF 546201620, P2_ADF -1698326973, P3_ADF -1617256738, P4_ADF -2020024603, P5_ADF -1938954368, P6_ADF 111484335,
 * MDF_Count -2027709849, _Temp_Hp_TeamDark 232453066, DV_DmgPercentage_get -1268284728).
 * - OnStack / OnListenCharacterCreate (TeamLight): every ally unit, those created later too (memosprites), holds
 *   `Modifier_BattleEventAbility_Challenge_Month_50_2` with DV_DmgPercentage_get = P1 (0.5): OnBeforeHitAll, ByAttackType [Normal]
 *   -> Attacker_AllDamageTypeAddedRatio + 0.5. Here: a team-wide injected DMG_PERCENT 0.5 on hits of damage type BASIC
 *   (`Battle.addFieldBuffs`), so the kernel adds it to the DMG% sum of every Basic ATK DMG hit (Fribbels' Basic ATK DMG type).
 * - OnListenAfterSkillUse: ByTargetTeam TeamLight AND ByCurrentSkillType with no SkillType field (the datamine omits a default
 *   value: Normal = Basic ATK, as the text says; Month_49 writes `Ultra` explicitly): MDF_Count += P2 (1), clamped to [0, P3 (15)].
 *   Here: every ally `actionUsed` of kind 'basic' (a character's or a memosprite's: the predicate is the team, not the unit type).
 * - OnPhase1 (the battle event's turn at the start of each Cycle), if MDF_Count >= 1: `LoopExecuteTaskList` MDF_Count times:
 *   Retarget AllDarkTeam ByRandom, IncludeLimbo, 1 target; DamageByAttackProperty AttackType TrueDamage, FinalFormulaType
 *   ByBaseDamage (no DEF, RES, DMG% or reduction applies), DamageValue = the target's BaseHP x P4 (0.12) when its MonsterRank is 1
 *   or 2 (Minion, MinionLv2), x P5 (0.02) when 3 (Elite), else x P6 (0.012) (LittleBoss, BigBoss); `CanTriggerLastKill`. Then
 *   MDF_Count = 0. Here: the battle event `period.memory-turbulence` (off the action order) gets an extra turn at every `cycleStart`
 *   with a count of 1 or more, taken before anyone else's turn in that cycle (as Survival of the Fittest's Aha turn); it deals the
 *   count's hits, then the enemies are settled (its kills leave at once, a last wave clears the stage).
 *   - Expected value: each of the m enemies on the field at the turn's start takes count / m of the hits (an enemy the loop takes to 0
 *     stays a target: IncludeLimbo, its later hits wasted). The Monte Carlo option draws each hit's target uniformly among those m.
 *   - The rank tiers are NouSR's three ranks (`EnemyRank`: minion = Minion / MinionLv2, elite, boss = LittleBoss / BigBoss).
 *   - BaseHP read as the enemy's Max HP (`Enemies.maxHp`: the stage's own scaling; no enemy here has an HP% buff). IN-GAME CHECK
 *     MT1: a boss's hit = 1.2% of its Max HP (Node 1's Harbinger, 19,832,163 HP: 237,985 per hit).
 *   - Like Let There Be Laughter, the hits lower enemy HP but are not in the result's `totalDamage`; bus event `periodHits`.
 *   - Not an ally attack: no War Armor layer, no kill Energy (no killer), nothing that reacts to an ally's hit.
 *   - IN-GAME CHECK MT2: a MoC wave change restarts the cycle (`Timeline.restartCycle`, no `cycleStart`): read as not firing the
 *     battle event's Phase1 (the count carries to the next real cycle start), as for Survival of the Fittest's Aha turn.
 *   - IN-GAME CHECK MT3: the count gained in cycle 1 (no Phase1 at the battle's start with a count: the count is 0 then) fires at the
 *     start of cycle 2 with the hits counted since the battle start.
 */
export const MOC_2026_12_ECHO_OF_DARKNESS = 'moc-2026-12-echo-of-darkness'

/** P1 "Basic ATK DMG dealt by all ally targets increases by 50%". */
export const ECHO_BASIC_DMG = 0.5
/** P2 "adds 1 Hit(s) Per Action". */
export const ECHO_HITS_PER_BASIC = 1
/** P3 "up to 15 hit(s)". */
export const ECHO_MAX_HITS = 15
/** P4 / P5 / P6: each hit's True DMG as a share of the target's BaseHP, by rank (minions, elites, bosses). */
export const ECHO_TRUE_DMG_BY_RANK: Readonly<Record<EnemyRank, number>> = { minion: 0.12, elite: 0.02, boss: 0.012 }
/** The battle event that deals the hits (off the action order; one extra turn at a cycle start). */
export const ECHO_EVENT_ID = 'period.memory-turbulence'

export const EchoOfDarkness: PeriodModule = {
  id: MOC_2026_12_ECHO_OF_DARKNESS,
  name: 'Echo of Darkness',
  create(battle: Battle): void {
    const { timeline, enemies } = battle
    battle.addFieldBuffs([{ stat: 'DMG_PERCENT', value: ECHO_BASIC_DMG, target: 'team', damageType: 'BASIC', label: 'Memory Turbulence (Basic ATK DMG)' }])
    let count = 0
    timeline.bus.on('actionUsed', (a) => {
      if (a.kind !== 'basic' || !battle.isAlly(a.actor)) return
      count = Math.min(ECHO_MAX_HITS, count + ECHO_HITS_PER_BASIC)
    })
    const trueDmg = (id: UnitId): number => {
      const rank = enemies.specOf(id).rank
      if (rank === undefined) throw new Error(`Memory Turbulence: enemy ${id} has no rank (the True DMG share is by rank); run it on a stage`)
      return ECHO_TRUE_DMG_BY_RANK[rank] * enemies.maxHp(id)
    }
    battle.addBattleEvent({
      id: ECHO_EVENT_ID,
      baseSpd: 0,
      onTimeline: false,
      takeTurn: () => {
        const hits = count
        count = 0
        const targets = [...enemies.ids]
        if (hits < 1 || targets.length === 0) return
        // Each hit's amount is fixed by its target at the loop's start (a share of BaseHP), so a target defeated mid-loop just wastes it.
        const amount = new Map(targets.map((id) => [id, trueDmg(id)]))
        const enemyDamage: Record<string, number> = {}
        const deal = (id: UnitId, share: number): void => {
          const dmg = share * amount.get(id)!
          enemyDamage[id] = (enemyDamage[id] ?? 0) + dmg
          enemies.takeDamage(id, dmg)
        }
        const draws = battle.random
        if (draws !== undefined) for (let i = 0; i < hits; i++) deal(targets[draws.index(targets.length)]!, 1)
        else for (const id of targets) deal(id, hits / targets.length)
        timeline.bus.emit('periodHits', { period: MOC_2026_12_ECHO_OF_DARKNESS, hits, enemyDamage, at: timeline.now })
        enemies.settle()
      },
    })
    timeline.bus.on('cycleStart', () => {
      if (count >= 1) battle.grantExtraTurn(ECHO_EVENT_ID)
    })
  },
}
