// Prints the per-stage enemy tables of framework/endgame/data-report.md from data/stages/*.json.
// Usage: node tools/gamedata/stages/report-tables.mjs [stage id prefix]
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const DIR = resolve(import.meta.dirname, '../../../data/stages')
const prefix = process.argv[2] ?? ''
const n = (x) => (x === null || x === undefined || Number.isNaN(x) ? '-' : Math.round(x).toLocaleString('en-US'))
const pct = (x) => `${Math.round(x * 100)}`
const short = { physical: 'Phys', fire: 'Fire', ice: 'Ice', lightning: 'Ltng', wind: 'Wind', quantum: 'Qnt', imaginary: 'Imag' }

for (const f of readdirSync(DIR).filter((x) => x.startsWith(prefix) && x.endsWith('.json')).sort()) {
  const s = JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8'))
  console.log(`\n#### ${s.id} - ${s.name}`)
  console.log(`Lv${s.level}; cycles limit ${s.cycles.limit ?? '-'} (${s.cycles.limit_scope}); waves: ${s.waves.map((w, i) => `W${i + 1} ${w.enemies.map((id) => s.enemies[id].name).join(' + ')}`).join('; ')}`)
  console.log('\n| Enemy (MonsterID) | Rank | HP | ATK | DEF | SPD | Tough (bar) | Weak | RES non-weak | Eff RES | Ctrl RES | Rotation (conf.) |')
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|')
  for (const e of Object.values(s.enemies)) {
    const res = Object.entries(e.res_by_element).filter(([el]) => !e.weaknesses.includes(el)).map(([el, r]) => `${short[el]} ${pct(r)}`).join(', ')
    const rot = `${e.opening ? e.opening.join(' ') + ' / ' : ''}${e.pattern.join(' ')}${e.extra_actions ? ` (+extra ${JSON.stringify(e.extra_actions)})` : ''}`
    const vor = e.mechanics.find((m) => m.startsWith('voracity')) ? ' **VC' + (e.voracity_pattern ? ` ${JSON.stringify(e.voracity_pattern)}` : '') + '**' : ''
    console.log(`| ${e.name} (${e.monster_id})${vor} | ${e.rank}${e.max_phase > 1 ? `, ${e.max_phase} ph` : ''} | ${n(e.hp)} | ${e.atk} | ${n(e.def)} | ${e.spd} | ${n(e.toughness)} (${e.toughness ? Math.round(e.toughness / 3) : '-'}) | ${e.weaknesses.map((w) => short[w]).join('/') || '-'} | ${res} | ${pct(e.effect_res)}% | ${pct(e.control_res)}% | ${rot} (${e.rotation.confidence}) |`)
  }
  console.log('\nAttacks (multiplier x ATK, energy to the target):')
  for (const e of Object.values(s.enemies)) {
    const atks = e.attacks.map((a) => `${a.id} ${a.name ?? ''} [${a.target}${a.targets ? ` ${a.targets}` : ''}${a.hits ? ` x${a.hits}` : ''}] ${a.target === 'none' ? a.kind : `${Math.round(a.multiplier * 100)}%${a.adjacent_multiplier !== undefined ? `/${Math.round(a.adjacent_multiplier * 100)}%` : ''} E${a.energy}`}`).join('; ')
    console.log(`- ${e.name}: ${atks}`)
  }
}
