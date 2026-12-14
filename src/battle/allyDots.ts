import type { UnitId } from '../engine/events'
import type { AllyDots, EnemyInteraction } from '../stage/interactions'
import type { Battle } from './battle'

/**
 * Enemy DoTs inflicted by attacks with no hits of their own, and their detonation (local fork 2026-12-14, framework job moc1037-gaps:
 * MoC 1037 Node 3's Present Inebriated in Revelry, Monster_W3_Figure_01_Ability.json GlobalModifiers MMonster_W3_Figure_01_Poison
 * "Carousal of Wantonness" (Wind) / MMonster_W3_Figure_01_Electric "Carousal of Revelry" (Lightning); decode-n3.md section 2a). Engine:
 * - at an `attacks` entry's action (before anything else of it), each standing ally its `target` reaches ('single': its aggro share;
 *   'all': 1) gets each of `dots` with that share x 1/n ('one-of', the game's RandomConfig 50 / 50) or x 1 ('each'), times the landing
 *   chance `chance` x (1 + `effectHitRate`) x (1 - Effect RES); a layered DoT adds that expected share of a layer (at most its
 *   `maxLayers`; ReplaceByCaster, LayerAddWhenStack 1) and its duration starts again;
 * - `detonate.attack`: each listed DoT on every ally deals `ratio` x one tick at once (its layers, the caster's snapshot ATK; DEF and
 *   DMG taken apply, as for a tick), then with `dispel` every enemy DoT on every ally is removed (RemoveModifierByBehaviorFlag STAT_DOT).
 * Expected value throughout (no draw of the 50 / 50 or of the landing in the Monte Carlo; the single target is the aggro share, also in
 * the drawn runs). Readings (IN-GAME CHECK P37-1 / P37-2, docs/in-game-checks.md "MoC 1037"): a re-application refreshes the duration;
 * Phase1 = the holder's turn start, a duration of 2 = two ticks.
 */
export class AllyDotRules {
  /** Every application and detonation (for reports and tests). */
  readonly log: { enemy: UnitId, at: number, event: 'applied' | 'detonated', ally: UnitId, amount: number }[] = []

  constructor(
    private readonly battle: Battle,
    private readonly defsOf: (enemy: UnitId) => readonly EnemyInteraction[],
  ) {
    const { timeline, party, enemies } = battle
    timeline.bus.on('enemyAction', ({ enemy, attack }) => {
      for (const def of this.of(enemy)) {
        const use = def.attacks.find((a) => a.attack === attack)
        if (use !== undefined) {
          const shares = use.target === 'single' ? enemies.targetSharesOf(enemy) : undefined
          const per = use.pick === 'one-of' ? 1 / def.dots.length : 1
          for (const ally of party.standing()) {
            const share = shares === undefined ? 1 : (shares.get(ally) ?? 0)
            const chance = share * per * enemies.landChance(ally, def.chance, def.effectHitRate)
            if (!(chance > 0)) continue
            for (const d of def.dots) enemies.applyAllyDot(ally, enemy, { key: d.key, multiplier: d.multiplier, hpScale: 0, layers: d.layers, maxLayers: d.maxLayers, turns: d.turns }, chance)
            this.log.push({ enemy, at: timeline.now, event: 'applied', ally, amount: chance })
          }
        }
        const det = def.detonate
        if (det !== undefined && det.attack === attack) {
          const keys = def.dots.map((d) => d.key)
          for (const ally of party.standing()) {
            const dealt = enemies.detonateAllyDots(ally, det.ratio, keys)
            if (dealt > 0) this.log.push({ enemy, at: timeline.now, event: 'detonated', ally, amount: dealt })
          }
          if (det.dispel) for (const ally of party.standing()) enemies.dispelAllyDots(ally)
        }
      }
    })
  }

  private of(enemy: UnitId): AllyDots[] {
    return this.defsOf(enemy).filter((x): x is AllyDots => x.kind === 'ally-dots')
  }
}
