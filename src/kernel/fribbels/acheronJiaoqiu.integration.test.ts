import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { SolitaryHealing } from '../../equipment/solitaryHealing'
import { Acheron } from '../../kits/acheron'
import { Jiaoqiu, ashenRoastId } from '../../kits/jiaoqiu'
import type { KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Acheron (1308) + Jiaoqiu (1218) on the real kernel, 3 enemies (local fork, 2026-12-11; DESIGN.md "Debuffs inflicted and ability
 * uses"). Game data (kit header of acheron.ts): Jiaoqiu's Zone puts Ashen Roast on an enemy at its own `OnBeforeSkillUse` /
 * `OnInsertAbilityStart` (`MAvatar_Jiaoqiu_00_Debuff_Ultra`), inside the window Acheron's Talent opens for ANY unit's skill use
 * (`CallBackBefore_OnListenBeforeSkillUse`: `MDF_SkillUseFlag` 1, the once-per-use mark removed). So every enemy action in the Zone that
 * gets a stack (at most once per enemy per turn, 6 per Zone) gives her 1 Slashed Dream and 1 knot on that enemy.
 *
 * Worked numbers: Red Oni 5; Jiaoqiu's Ultimate debuffs every enemy (one ally action): 6; the three enemies act once each in the Zone:
 * 7, 8, 9 (a knot on each acting enemy); the first enemy acts again on its next turn (its once-per-turn flag cleared at its turn end,
 * the Zone's 4th of 6 triggers): 9 with 1 Quadrivalent Ascendance and no knot (review #5). Before this change the enemies' actions gave
 * nothing (6 throughout).
 */

const build: KernelBuild = {
  relicSet1: Sets.EagleOfTwilightLine,
  relicSet2: Sets.EagleOfTwilightLine,
  ornamentSet: Sets.SprightlyVonwacq,
  body: Stats.EHR,
  feet: Stats.SPD,
  planarSphere: Stats.Fire_DMG,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.EHR]: 10, [Stats.SPD]: 10, [Stats.ATK_P]: 4 },
}
const profile = loadEnemyProfile('generic-moc')
const KNOT = 'acheron.crimson_knot'

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

function battleOf() {
  const acheron: MemberSetup = {
    key: 'acheron',
    kit: Acheron,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
    kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }, build },
  }
  const jiaoqiu: MemberSetup = {
    key: 'jq',
    kit: Jiaoqiu,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
    kernel: { unit: { characterId: '1218', lightConeId: '24003', eidolon: 0, superimposition: 1 }, build },
    equipment: { lightCone: SolitaryHealing, sets: [] },
  }
  const battle = new Battle({
    members: [acheron, jiaoqiu],
    policy: [],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
  })
  const read = (name: string) => battle.member('acheron').instance.quantities![name]!() as number
  const knots = (enemy: string) => battle.timeline.modifiers.get(enemy, KNOT)?.stacks ?? 0
  const enemyTurn = (enemy: string) => {
    battle.timeline.advance(enemy, 1)
    battle.timeline.step((turn: TurnInfo) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
  }
  return { battle, read, knots, enemyTurn }
}

describe('Acheron + Jiaoqiu: the Zone\'s stacks on enemy turns feed her Talent', () => {
  it('3 enemies: one Slashed Dream and one knot per enemy action in the Zone, up to 9, then Quadrivalent Ascendance', () => {
    const { battle, read, knots, enemyTurn } = battleOf()
    battle.member('acheron').instance.onBattleStart!({ techniques: false })
    const [a, b, c] = battle.enemies.ids as [string, string, string]
    const primary = battle.primary
    expect(primary).toBe(b)
    expect([read('slashed_dream'), knots(b)]).toEqual([5, 5])

    const inflicted: EngineEvents['debuffInflicted'][] = []
    battle.timeline.bus.on('debuffInflicted', (e) => inflicted.push(e))
    battle.party.setEnergy('jq', 100)
    battle.member('jq').instance.actions.ultimate!.use()
    // One ally action: +1, its knot on the debuffed enemy with the most knots (the primary).
    expect([read('slashed_dream'), knots(b)]).toEqual([6, 6])

    const seen: number[] = []
    for (const enemy of [a, b, c]) {
      enemyTurn(enemy)
      seen.push(read('slashed_dream'))
    }
    expect(seen).toEqual([7, 8, 9])
    expect([knots(a), knots(b), knots(c)]).toEqual([1, 7, 1])
    // The stacks came from the Zone, inside each enemy's own action (one use each).
    const zoneStacks = inflicted.filter((e) => e.use?.kind === 'enemyAction' && e.id === ashenRoastId('jq'))
    expect(zoneStacks.map((e) => [e.enemy, e.use!.actor])).toEqual([[a, a], [b, b], [c, c]])

    enemyTurn(a)
    expect([read('slashed_dream'), read('quadrivalent_ascendance'), knots(a)]).toEqual([9, 1, 1])
    // 9 knots on the field (5 Red Oni + 1 Ultimate + 3 Zone; the 4th Zone stack was clamped away), and 2 Zone triggers left of 6.
    expect(knots(a) + knots(b) + knots(c)).toBe(9)
    expect(battle.member('jq').instance.quantities!.zone_triggers_left!()).toBe(2)
  })

  it('without the Zone the same enemy actions give nothing', () => {
    const { battle, read, enemyTurn } = battleOf()
    battle.member('acheron').instance.onBattleStart!({ techniques: false })
    for (const enemy of battle.enemies.ids) enemyTurn(enemy)
    expect(read('slashed_dream')).toBe(5)
  })
})
