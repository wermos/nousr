import { DEFAULT_START } from '../scenario/load'
import type { NousrResult, ResultAction, ResultDeathRisk, ResultMonteCarlo, ResultRun, ResultSpread } from '../result/types'

/** What the tables show besides the defaults (the totals and the per-member blocks). */
export interface FormatOptions {
  /** `--cycles`: a per-cycle table per enemy count. */
  cycles?: boolean
  /** `--log team:count`: that run's action log, in the order given. */
  logs?: { team: string, enemyCount: number }[]
}

const GAP = '  '

/** `1234567.8` as `1,234,568`. Written out here rather than with `Intl` so the layout cannot change with the machine's locale. */
export const formatInt = (n: number): string => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
export const formatRatio = (r: number | null): string => (r === null ? 'n/a' : r.toFixed(3))
export const formatShare = (share: number): string => `${(share * 100).toFixed(1)}%`
const enemies = (n: number): string => `${n} ${n === 1 ? 'enemy' : 'enemies'}`

/**
 * The text the command line prints for a result: header, totals with ratios, one per-member block per team and enemy count,
 * then the optional per-cycle tables and action logs. Plain text, no colour (warnings are printed separately).
 */
export function formatReport(result: NousrResult, options: FormatOptions = {}): string {
  const blocks: string[] = [header(result), totals(result)]
  if (result.runs.some((r) => r.stage !== undefined)) blocks.push(stageTable(result))
  for (const count of enemyCounts(result)) {
    for (const run of result.runs.filter((r) => r.enemy_count === count)) blocks.push(memberBlock(run))
  }
  for (const run of result.runs) if (run.death_risk !== undefined) blocks.push(deathRiskBlock(run, run.death_risk))
  for (const run of result.runs) if (run.monte_carlo !== undefined) blocks.push(monteCarloBlock(run, run.monte_carlo))
  if (options.cycles) for (const count of enemyCounts(result)) blocks.push(cycleTable(result, count))
  for (const want of options.logs ?? []) blocks.push(actionLog(result, want.team, want.enemyCount))
  return blocks.join('\n\n') + '\n'
}

/** The enemy counts that ran, ascending. */
export function enemyCounts(result: NousrResult): number[] {
  return [...new Set(result.runs.map((r) => r.enemy_count))].sort((a, b) => a - b)
}

// ---------------------------------------------------------------- Monte Carlo

/** `--random`: the spread of each quantity over the seeds, next to the expected-value battle's value. */
function monteCarloBlock(run: ResultRun, m: ResultMonteCarlo): string {
  const lines = [`Random targets  ${run.team}, ${enemies(run.enemy_count)}: ${formatInt(m.seeds)} seeds from ${m.base_seed}`]
  const rows: string[][] = [['quantity', 'expected-value run', 'mean', 'sd', '5%', '50%', '95%', 'seeds']]
  const row = (label: string, ev: number | undefined, s: ResultSpread, fmt: (n: number) => string) => {
    rows.push([label, ev === undefined ? '-' : fmt(ev), fmt(s.mean), fmt(s.sd), fmt(s.p5), fmt(s.p50), fmt(s.p95), String(s.n)])
  }
  const av = (n: number) => n.toFixed(1)
  const hp = (n: number) => `${(n * 100).toFixed(1)}%`
  row('total damage', m.ev?.total, m.total, formatInt)
  if (m.clear_av !== undefined) row('clear AV', m.ev?.cleared_at, m.clear_av, av)
  if (m.clear_cycle !== undefined) row('clear cycle', m.ev?.clear_cycle, m.clear_cycle, (n) => n.toFixed(2))
  if (m.points !== undefined) row('points', m.ev?.points, m.points, formatInt)
  for (const w of m.waves ?? []) row(`wave ${w.wave} cleared at`, m.ev?.waves.find((x) => x.wave === w.wave)?.cleared_at, w.cleared_at, av)
  for (const b of m.boss_hp ?? []) {
    const ev = m.ev?.boss_hp.filter((p) => p.cycle === b.cycle && p.enemy === b.enemy).reduce<number | undefined>((low, p) => (low === undefined || p.hp < low ? p.hp : low), undefined)
    row(`${b.enemy} HP, end of cycle ${b.cycle} (AV ${b.at.mean.toFixed(0)})`, ev, b.hp, hp)
  }
  const widths = columnWidths(rows)
  lines.push(...rows.map((r) => `  ${renderRow(r, widths, ['l', 'r', 'r', 'r', 'r', 'r', 'r', 'r'])}`))
  if (m.cleared_share !== undefined) lines.push(`  cleared in ${(m.cleared_share * 100).toFixed(1)}% of seeds`)
  if (m.clear_cycle !== undefined) lines.push(`  clear cycle: ${m.clear_cycle.histogram?.map((h) => `${h.cycle}: ${h.seeds}`).join(', ') ?? ''}`)
  lines.push(`  drawn: ${m.drawn.join('; ')}`)
  lines.push(`  still expected value in each seed: ${m.not_drawn.join('; ')}`)
  return lines.join('\n')
}

// ---------------------------------------------------------------- death risk

/** Attacks listed in the text; the JSON has them all. */
const DEATH_RISK_ATTACK_ROWS = 40
const DEATH_RISK_DOWN_ROWS = 10
const pct = (p: number): string => `${(p * 100).toFixed(1)}%`

/** `--death-risk`: the chance of no downed character, per member, where the downs happen, and one hit's damage per attack. */
function deathRiskBlock(run: ResultRun, d: ResultDeathRisk): string {
  const lines = [
    `Death risk  ${run.team}, ${enemies(run.enemy_count)}: ${formatInt(d.trials)} trials, seed ${d.seed}, bounce targets by ${d.bounce}`,
    `  no character downed: ${pct(d.none_downed.p)} (95%: ${pct(d.none_downed.low)} to ${pct(d.none_downed.high)})`,
  ]
  const unitRows = [['member', 'max HP', 'downed', 'mean lowest HP'], ...d.units.map((u) => [
    u.kind === 'memosprite' ? `${u.unit} (memosprite)` : u.unit, formatInt(u.max_hp), pct(u.p_downed), formatInt(u.mean_lowest_hp),
  ])]
  const unitWidths = columnWidths(unitRows)
  lines.push(...unitRows.map((r) => `  ${renderRow(r, unitWidths, ['l', 'r', 'r', 'r'])}`))
  if (d.downs.length > 0) {
    lines.push('  downed by (share of trials):')
    const rows = d.downs.slice(0, DEATH_RISK_DOWN_ROWS).map((x) => [x.unit, `wave ${x.wave}`, `C${x.cycle}`, `AV ${x.at.toFixed(1)}`, `${x.enemy} ${x.attack}`, pct(x.p)])
    const widths = columnWidths(rows)
    lines.push(...rows.map((r) => `    ${renderRow(r, widths, ['l', 'l', 'l', 'r', 'l', 'r'])}`))
    if (d.downs.length > DEATH_RISK_DOWN_ROWS) lines.push(`    ... ${d.downs.length - DEATH_RISK_DOWN_ROWS} more in the JSON`)
  }
  const members = [...new Set(d.attacks.flatMap((a) => a.per_hit.map((h) => h.unit)))]
  lines.push('  enemy attacks, damage of one hit to each ally (blast: main / adjacent):')
  const rows = [['AV', 'wave', 'enemy', 'attack', 'shape', ...members], ...d.attacks.slice(0, DEATH_RISK_ATTACK_ROWS).map((a) => [
    a.at.toFixed(1), String(a.wave), a.enemy, a.attack, a.shape === 'bounce' ? `bounce x${a.hits}` : a.shape,
    ...members.map((m) => {
      const h = a.per_hit.find((x) => x.unit === m)
      if (h === undefined) return '-'
      return a.shape === 'blast' ? `${formatInt(h.main)} / ${formatInt(h.adjacent)}` : formatInt(h.main + h.main_extra)
    }),
  ])]
  const widths = columnWidths(rows)
  lines.push(...rows.map((r) => `    ${renderRow(r, widths, ['r', 'r', 'l', 'l', 'l', ...members.map((): Align => 'r')])}`))
  if (d.attacks.length > DEATH_RISK_ATTACK_ROWS) lines.push(`    ... ${d.attacks.length - DEATH_RISK_ATTACK_ROWS} more in the JSON`)
  lines.push(...d.notes.map((n) => `  note: ${n}`))
  lines.push(`  approximations: ${d.approximations.join('; ')}`)
  return lines.join('\n')
}

// ---------------------------------------------------------------- header

function header(result: NousrResult): string {
  const g = result.generator
  const content = result.scenario.content as {
    name?: string
    battle?: { cycles?: number, period?: string | null, start?: { energy?: number, skill_points?: number, techniques?: boolean } }
    enemies?: { profile?: string, weaknesses?: 'all' | string[], stage?: string, targeting?: string }
  }
  const first = result.runs[0]!
  const start = content.battle?.start
  const weaknesses = content.enemies?.weaknesses ?? 'all'
  const lines = [
    `NouSR ${g.nousr} · kernel ${g.kernel} · game ${result.game_version}`,
    `Scenario: ${content.name ?? '(unnamed)'}${result.scenario.path !== undefined ? ` (${result.scenario.path})` : ''}`,
    [
      `MoC, ${first.window.cycles} cycles (${first.window.action_value} AV)`,
      `period: ${content.battle?.period ?? 'none'}`,
      ...(content.enemies?.stage !== undefined
        ? [`stage ${content.enemies.stage}`, `targeting ${content.enemies.targeting ?? 'highest-hp'}`]
        : [content.enemies?.profile ?? 'unknown profile', `weakness: ${Array.isArray(weaknesses) ? weaknesses.join(', ') : weaknesses}`]),
      `start ${Math.round((start?.energy ?? DEFAULT_START.energy) * 100)}% energy`,
      `${start?.skill_points ?? DEFAULT_START.skillPoints} SP`,
      `techniques ${(start?.techniques ?? DEFAULT_START.techniques) ? 'on' : 'off'}`,
    ].join(', '),
  ]
  return lines.join('\n')
}

// ---------------------------------------------------------------- totals

function totals(result: NousrResult): string {
  const counts = enemyCounts(result)
  const baseline = result.comparison.baseline
  const teamIds = result.teams.map((t) => t.id)
  const ratioOf = (team: string, count: number): number | null | undefined =>
    team === baseline ? 1 : result.comparison.ratios.find((r) => r.team === team && r.enemy_count === count)?.ratio

  const head = ['', ...counts.flatMap(() => ['total', 'ratio'])]
  const body = teamIds.map((team) => [
    team === baseline ? `${team} (baseline)` : team,
    ...counts.flatMap((count) => {
      const run = result.runs.find((r) => r.team === team && r.enemy_count === count)
      if (!run) return ['', '']
      const ratio = ratioOf(team, count)
      return [formatInt(run.total), ratio === undefined ? '' : formatRatio(ratio)]
    }),
  ])
  const align = ['l', ...counts.flatMap(() => ['r', 'r'])] as Align[]
  const widths = columnWidths([head, ...body])
  // The group titles ("1 enemy") sit right-aligned over their total and ratio columns.
  const groups = ['Total damage'.padEnd(widths[0]!)]
  counts.forEach((count, k) => {
    const span = widths[1 + 2 * k]! + GAP.length + widths[2 + 2 * k]!
    groups.push(enemies(count).padStart(span))
  })
  return [groups.join(GAP), ...[head, ...body].map((row) => renderRow(row, widths, align))].join('\n')
}

// ---------------------------------------------------------------- stages

/** One row per team: cleared or not, the cycle and action value it was cleared at, each wave's clear, downed allies, overkill. */
function stageTable(result: NousrResult): string {
  const runs = result.runs.filter((r) => r.stage !== undefined)
  const waves = Math.max(...runs.map((r) => r.stage!.waves.length))
  const head = ['Stage clear', 'cleared', 'cycles', 'AV', 'limit', ...Array.from({ length: waves }, (_, i) => `wave ${i + 1}`), 'downed', 'overkill']
  const body = runs.map((r) => {
    const s = r.stage!
    return [
      `  ${r.team}`,
      s.cleared ? (s.within_limit ? 'yes' : 'over limit') : 'no',
      s.clear_cycle === undefined ? '-' : String(s.clear_cycle),
      s.cleared_at === undefined ? '-' : s.cleared_at.toFixed(1),
      s.cycle_limit === undefined ? '-' : String(s.cycle_limit),
      ...Array.from({ length: waves }, (_, i) => {
        const w = s.waves[i]
        return w?.cleared_at === undefined ? '-' : `C${w.cycle} / ${w.cleared_at.toFixed(0)} AV`
      }),
      String(r.downed.length),
      formatInt(s.overkill),
    ]
  })
  const widths = columnWidths([head, ...body])
  const align: Align[] = ['l', 'l', 'r', 'r', 'r', ...Array.from({ length: waves }, () => 'r' as const), 'r', 'r']
  const left = runs.flatMap((r) => r.stage!.cleared
    ? []
    : [`  ${r.team} left: ${r.stage!.enemies.filter((e) => e.hp > 0).map((e) => `${e.name} ${formatInt(e.hp)} / ${formatInt(e.max_hp)} HP`).join(', ')}`])
  return [...[head, ...body].map((row) => renderRow(row, widths, align)), ...left, ...scoreLines(runs)].join('\n')
}

/** Pure Fiction / Apocalyptic Shadow: one row per team with the points, the stars at this node's pace, and each part. */
function scoreLines(runs: ResultRun[]): string[] {
  const scored = runs.filter((r) => r.stage!.score !== undefined)
  if (scored.length === 0) return []
  const first = scored[0]!.stage!.score!
  const labels = first.parts.map((p) => p.label)
  const head = ['Score', 'points', 'max', 'stars', ...labels]
  const body = scored.map((r) => {
    const s = r.stage!.score!
    return [
      `  ${r.team}`,
      formatInt(s.points),
      formatInt(s.max),
      `${'*'.repeat(s.stars)}${'.'.repeat(3 - s.stars)}`,
      ...labels.map((_, i) => {
        const p = s.parts[i]
        return p === undefined ? '-' : `${formatInt(p.points)}${p.detail !== undefined ? ` (${p.detail})` : ''}`
      }),
    ]
  })
  const widths = columnWidths([head, ...body])
  const align: Align[] = ['l', 'r', 'r', 'l', ...labels.map(() => 'r' as const)]
  const note = `  stars at this node's share of the targets: ${first.pace_thresholds.map(formatInt).join(' / ')} ` +
    `(${first.targets.map(formatInt).join(' / ')} over ${first.nodes} nodes)`
  return ['', ...[head, ...body].map((row) => renderRow(row, widths, align)), note]
}

// ---------------------------------------------------------------- per member

function memberBlock(run: ResultRun): string {
  const title = `${run.team}, ${enemies(run.enemy_count)}`
  const head = [title, 'damage', 'share', 'basic', 'skill', 'ult', 'fup']
  const body = run.by_member.map((m) => [
    `  ${m.member}`,
    formatInt(m.damage),
    formatShare(m.share),
    String(m.actions.basic),
    String(m.actions.skill),
    String(m.actions.ultimate),
    String(m.actions.follow_up),
  ])
  const widths = columnWidths([head, ...body])
  const align: Align[] = ['l', 'r', 'r', 'r', 'r', 'r', 'r']
  const downed = run.downed.length === 0
    ? 'none'
    : run.downed.map((d) => `${d.member} (cycle ${d.cycle}, AV ${d.at.toFixed(1)})`).join(', ')
  return [...[head, ...body].map((row) => renderRow(row, widths, align)), `  downed: ${downed}`].join('\n')
}

// ---------------------------------------------------------------- per cycle

function cycleTable(result: NousrResult, count: number): string {
  const runs = result.runs.filter((r) => r.enemy_count === count)
  const cycles = Math.max(...runs.map((r) => r.per_cycle.length))
  const head = [`Damage per cycle, ${enemies(count)}`, ...Array.from({ length: cycles }, (_, i) => `C${i + 1}`)]
  const body = runs.map((r) => [`  ${r.team}`, ...Array.from({ length: cycles }, (_, i) => formatInt(r.per_cycle[i] ?? 0))])
  const widths = columnWidths([head, ...body])
  const align: Align[] = ['l', ...Array.from({ length: cycles }, () => 'r' as const)]
  return [head, ...body].map((row) => renderRow(row, widths, align)).join('\n')
}

// ---------------------------------------------------------------- action log

function actionLog(result: NousrResult, team: string, count: number): string {
  const run = result.runs.find((r) => r.team === team && r.enemy_count === count)
  const title = `Action log: ${team}, ${enemies(count)}`
  if (!run) return `${title}\n  (no such run)`
  if (!run.actions) return `${title}\n  (this result has no action log)`
  const targets = run.actions.some((a) => a.target !== undefined)
  const names = new Map((run.stage?.enemies ?? []).map((e) => [e.id, e.name]))
  const head = ['#', 'AV', 'cycle', 'actor', 'action', 'kind', 'damage', 'SP', ...(targets ? ['target'] : [])]
  const body = run.actions.map((a) => [
    String(a.serial),
    a.at.toFixed(1),
    String(a.cycle),
    actorName(a),
    a.action,
    a.kind,
    formatInt(a.damage),
    `${a.sp_before} -> ${a.sp_after}`,
    ...(targets ? [a.target === undefined ? '' : `${a.target}${names.has(a.target) ? ` (${names.get(a.target)})` : ''}`] : []),
  ])
  const widths = columnWidths([head, ...body])
  const align: Align[] = ['r', 'r', 'r', 'l', 'l', 'l', 'r', 'l', 'l']
  return [title, ...[head, ...body].map((row) => renderRow(row, widths, align))].join('\n')
}

const actorName = (a: ResultAction): string => (a.owner !== undefined ? `${a.actor} (${a.owner})` : a.actor)

// ---------------------------------------------------------------- layout

type Align = 'l' | 'r'

function columnWidths(rows: string[][]): number[] {
  const widths: number[] = []
  for (const row of rows) row.forEach((cell, i) => (widths[i] = Math.max(widths[i] ?? 0, [...cell].length)))
  return widths
}

function renderRow(row: string[], widths: number[], align: Align[]): string {
  return row
    .map((cell, i) => (align[i] === 'r' ? cell.padStart(widths[i]!) : cell.padEnd(widths[i]!)))
    .join(GAP)
    .trimEnd()
}
