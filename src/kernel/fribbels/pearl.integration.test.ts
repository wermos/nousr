import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { BattleSetup, MemberSetup } from '../../battle/battle'
import { AHA_ID } from '../../battle/elation'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { ColorsForTomorrow } from '../../equipment/colorsForTomorrow'
import { DREAMLIT_ELATION, DreamlitActor } from '../../equipment/dreamlitActor'
import { createRegistry, type EquipmentRegistry, type LightConeModule, type SetModule } from '../../equipment/equipment'
import { EverGloriousMagicalGirl } from '../../equipment/everGloriousMagicalGirl'
import { EQUIPMENT, resolveEquipment } from '../../equipment/index'
import { MushyShroomysAdventures } from '../../equipment/mushyShroomysAdventures'
import { LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import { Pearl, pearlScalings } from '../../kits/pearl'
import { Sparxie } from '../../kits/sparxie'
import type { DamageKernel, DamageRequest, DamageResult, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Pearl (1503) through the real kernel, with Sparxie (1501) as the Elation teammate (so the team has 2 Elation characters, as
 * Fribbels needs for her Imagenate Elation hit, and Sparxie is a valid Elation Archetype). What these pin:
 * - Every Pearl action's price is Fribbels' own number for the request the battle sends: Basic ATK (BASIC hit 0, DEF 90%), Imagenate
 *   (BASIC hit 0 at 100% DEF on every enemy, hit 1 the 15% Ice Elation DMG priced with her Certified Banger), her own Elation Skill
 *   proc (ELATION_SKILL hit 0 at 15% with 2 Elation characters, priced with the Punchline then), and her heals (SKILL_HEAL, BASIC_HEAL).
 * - A level below the maximum scales her multiples by the table's ratio (Basic ATK Lv5: 81%).
 * - Her equipment reaches the price: Colors for Tomorrow (Vulnerability +22% after her Elation Skill), Dreamlit Actor (CRIT DMG +12%
 *   for her; the Archetype gets the team set); and her teammate switches reach Sparxie (Sensory Latitude's Effect RES +50%).
 * Her build here: Colors for Tomorrow S1, Dreamlit Actor 4 pieces, Broken Keel.
 */

const pearlBuild: KernelBuild = {
  relicSet1: Sets.DreamlitActor,
  relicSet2: Sets.DreamlitActor,
  ornamentSet: Sets.BrokenKeel,
  body: Stats.DEF_P,
  feet: Stats.SPD,
  planarSphere: Stats.DEF_P,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.DEF_P]: 12, [Stats.SPD]: 10, [Stats.DEF]: 4, [Stats.RES]: 4 },
}
const sparxieBuild: KernelBuild = {
  relicSet1: Sets.EverGloriousMagicalGirl,
  relicSet2: Sets.EverGloriousMagicalGirl,
  ornamentSet: Sets.TengokuLivestream,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Fire_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 10, [Stats.CD]: 10, [Stats.ATK]: 4 },
}
const profile = loadEnemyProfile('generic-moc')
const PEARL_ID = '1503'

/** The registry with these modules, whether or not src/equipment/index.ts has registered them yet. */
function registry(): EquipmentRegistry {
  const mine: (LightConeModule | SetModule)[] = []
  if (!EQUIPMENT.lightCones.has(ColorsForTomorrow.id)) mine.push(ColorsForTomorrow)
  if (!EQUIPMENT.setsByName.has(DreamlitActor.name)) mine.push(DreamlitActor)
  if (!EQUIPMENT.lightCones.has(MushyShroomysAdventures.id)) mine.push(MushyShroomysAdventures)
  if (!EQUIPMENT.setsByName.has(EverGloriousMagicalGirl.name)) mine.push(EverGloriousMagicalGirl)
  return createRegistry([...EQUIPMENT.lightCones.values(), ...EQUIPMENT.setsByName.values(), ...mine])
}

let kernel: FribbelsKernel
let modules: EquipmentRegistry
beforeAll(() => {
  kernel = new FribbelsKernel()
  modules = registry()
})

class Spy implements DamageKernel {
  calls: DamageRequest[] = []
  constructor(private readonly inner: DamageKernel) {}
  actionDamage(request: DamageRequest): DamageResult {
    this.calls.push(request)
    return this.inner.actionDamage(request)
  }
  last(match: (r: DamageRequest) => boolean = () => true, character = PEARL_ID): DamageRequest {
    const found = [...this.calls].reverse().find((r) => r.attacker.characterId === character && match(r))
    if (!found) throw new Error('no matching request')
    return found
  }
}

const pearl = (eidolon: number, levels?: LevelView): MemberSetup => {
  const unit = { characterId: PEARL_ID, lightConeId: ColorsForTomorrow.id, eidolon, superimposition: 1 }
  return {
    key: 'pearl',
    kit: Pearl,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 3000, baseSpd: 100, effectRes: 0.5 },
    kernel: { unit, build: pearlBuild },
    equipment: resolveEquipment(unit, pearlBuild, modules),
    ...(levels && { levels }),
  }
}
const sparxie = (): MemberSetup => {
  const unit = { characterId: '1501', lightConeId: MushyShroomysAdventures.id, eidolon: 0, superimposition: 1 }
  return {
    key: 'sparxie',
    kit: Sparxie,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 90 },
    kernel: { unit, build: sparxieBuild },
    equipment: resolveEquipment(unit, sparxieBuild, modules),
  }
}

function setup(options: { eidolon?: number, enemies?: number, levels?: LevelView, weaknesses?: BattleSetup['weaknesses'] } = {}) {
  const spy = new Spy(kernel)
  const battle = new Battle({
    members: [pearl(options.eidolon ?? 0, options.levels), sparxie()],
    policy: [{ unit: 'pearl', use: 'basic', when: [] }, { unit: 'sparxie', use: 'basic', when: [] }],
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: options.weaknesses ?? 'all',
    cycles: 2,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: spy,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const act = battle.member('pearl').instance.actions
  const step = () => battle.timeline.step((turn) => (battle as unknown as { takeTurn: (t: TurnInfo) => void }).takeTurn(turn))
  const aha = () => {
    battle.timeline.advance(AHA_ID, 1)
    step()
  }
  return { battle, spy, dealt, act, step, aha }
}

const sum = (dealt: EngineEvents['damageDealt'][], ability: string, attacker = 'pearl') =>
  dealt.filter((d) => d.ability === ability && d.attacker === attacker).reduce((t, d) => t + d.damage, 0)
const closeTo = (actual: number, expected: number) => expect(actual / expected).toBeCloseTo(1, 9)

describe('her actions, priced as Fribbels prices them', () => {
  it('Basic ATK: BASIC hit 0 at 90% DEF (99% at E3)', () => {
    for (const eidolon of [0, 3]) {
      const { act, spy, dealt } = setup({ eidolon })
      act.basic!.use()
      const request = spy.last()
      expect(request.attacker.characterConditionals?.deepLearning).toBe(false)
      const expected = kernel.actionDamage(request)
      expect(expected.hits.BASIC).toHaveLength(1)
      expect(expected.hits.BASIC![0]!.scaling).toBeCloseTo(pearlScalings(eidolon).basic, 12)
      closeTo(sum(dealt, 'BASIC'), expected.hits.BASIC![0]!.damage)
    }
  })

  it('Imagenate on 3 enemies: hit 0 at 100% DEF and hit 1 (15% Elation, her Certified Banger as Punchline) on each, exactly', () => {
    const { battle, act, spy, dealt } = setup({ enemies: 3 })
    battle.elation.onBattleStart() // 20 Certified Banger each
    battle.party.setEnergy('pearl', 180)
    act.ultimate!.use('sparxie') // +20: 40
    act.basic!.use()
    const request = spy.last((r) => r.attacker.characterConditionals?.deepLearning === true)
    expect(request.attacker.characterConditionals).toMatchObject({ certifiedBanger: true, certifiedBangerStacks: 40 })
    const expected = kernel.actionDamage(request)
    expect(expected.hits.BASIC).toHaveLength(2)
    expect(expected.hits.BASIC![0]!.scaling).toBeCloseTo(1, 12)
    expect(expected.hits.BASIC![1]!.scaling).toBeCloseTo(0.15, 12)
    closeTo(sum(dealt, 'BASIC'), 3 * expected.damage.BASIC!)
    // The Elation hit follows 1 + 5P / (P + 240) with P = her Certified Banger.
    const at = (cb: number) => kernel.actionDamage({ ...request, attacker: { ...request.attacker, characterConditionals: { ...request.attacker.characterConditionals, certifiedBangerStacks: cb } } }).hits.BASIC![1]!.damage
    closeTo(at(40) / at(0), 1 + 200 / 280)
  })

  it('her own Elation Skill proc: ELATION_SKILL hit 0, 15% with 2 Elation characters, priced with her Certified Banger', () => {
    const { battle, act, spy, dealt, aha } = setup()
    battle.elation.onBattleStart()
    battle.elation.gainPunchline(28) // 30
    aha()
    expect(sum(dealt, 'ELATION_SKILL')).toBe(0)
    const cb = battle.elation.certifiedBanger('pearl')
    expect(cb).not.toBe(battle.elation.punchlineTakenIntoAccount())
    act.basic!.use()
    const request = spy.last((r) => r.attacker.characterConditionals?.punchlineStacks === cb)
    const expected = kernel.actionDamage(request)
    expect(expected.hits.ELATION_SKILL![0]!.scaling).toBeCloseTo(0.15, 12)
    closeTo(sum(dealt, 'ELATION_SKILL'), expected.hits.ELATION_SKILL![0]!.damage)
  })

  it('her heals are the kernel heal hits: the Skill heals each ally SKILL_HEAL hit 0', () => {
    const { battle, act, spy } = setup()
    battle.party.consumeHp('sparxie', 900_000)
    const before = battle.party.get('sparxie').hp
    act.skill!.use()
    const heal = kernel.actionDamage(spy.last()).hits.SKILL_HEAL![0]!
    expect(heal.output).toBe('HEAL')
    // Sparxie is the lowest-HP ally: healed twice.
    closeTo(battle.party.get('sparxie').hp - before, 2 * heal.damage)
  })
})

/**
 * Elation DMG on another member's stats (K23 Elation extra hits): each must be Fribbels' own number for an equivalent hit. Fribbels
 * prices Pearl's proc on an Elation ally as a hit it appends to that ally's Elation Skill (teammate switch `elationSkillProc`, the
 * Punchline from Pearl's `punchlineStacks`); the same request with that switch on instead of the extra hit is the reference.
 */
describe('Elation DMG on another member\'s stats, priced as Fribbels prices it', () => {
  /** Sparxie's request `request` with Pearl's Fribbels proc on in place of the extra hit: the proc's price per 100%. */
  const fribbelsProcPerUnit = (request: DamageRequest, punchline: number) => {
    const { extraHits: _x, ...rest } = request
    const teammates = rest.teammates.map((t) => (t.characterId === PEARL_ID
      ? { ...t, characterConditionals: { ...t.characterConditionals, elationSkillProc: true, punchlineStacks: punchline } }
      : t))
    const hits = kernel.actionDamage({ ...rest, teammates }).hits.ELATION_SKILL!
    const proc = hits.at(-1)!
    expect(hits).toHaveLength(kernel.actionDamage({ ...rest }).hits.ELATION_SKILL!.length + 1)
    expect(proc.scaling).toBeCloseTo(0.15, 12) // 2 Elation characters
    return proc.damage / proc.scaling!
  }

  it("Sparxie's proc after her attack in the Instant: Fribbels' proc hit on her Elation Skill, exactly", () => {
    const { battle, spy, dealt, aha } = setup()
    battle.elation.onBattleStart()
    battle.elation.gainPunchline(28) // 30
    let cb = -1
    battle.timeline.bus.on('damageDealt', (d) => {
      if (d.ability === 'EXTRA' && d.attacker === 'sparxie') cb = battle.elation.certifiedBanger('sparxie')
    })
    aha()
    const proc = dealt.filter((d) => d.ability === 'EXTRA' && d.attacker === 'sparxie')
    expect(proc).toHaveLength(1)
    const request = spy.last((r) => r.extraHits !== undefined, '1501')
    // Priced with Sparxie's own Certified Banger (config, ledger 75), not the Instant's 30 Punchline.
    expect(cb).toBeGreaterThan(0)
    expect(cb).not.toBe(30)
    expect(request.extraHits).toEqual([{ id: 'pearl.elation_proc', damageType: 'ELATION', multiple: 1, punchline: cb }])
    // The battle's number is the kernel's EXTRA hit x 15% ...
    closeTo(proc[0]!.damage, 0.15 * kernel.actionDamage(request).hits.EXTRA![0]!.damage)
    // ... and Fribbels' own proc for the same state, at that count.
    closeTo(proc[0]!.damage, 0.15 * fribbelsProcPerUnit(request, cb))
    expect(battle.run().warnings.filter((w) => w.code === 'elation-not-modelled')).toEqual([])
  })

  it("Imagenate's 60% Ice Elation DMG on the Archetype (Sparxie): on each enemy, Fribbels' Elation hit on her stats x 60%", () => {
    const { battle, act, spy, dealt } = setup({ enemies: 3 })
    battle.elation.onBattleStart()
    battle.party.setEnergy('pearl', 180)
    act.ultimate!.use('sparxie')
    act.basic!.use()
    const hits = dealt.filter((d) => d.ability === 'EXTRA' && d.attacker === 'sparxie')
    expect(hits).toHaveLength(3)
    const p = battle.elation.punchline
    const request = spy.last((r) => r.extraHits !== undefined, '1501')
    expect(request.extraHits).toEqual([{ id: 'pearl.archetype_elation', damageType: 'ELATION', element: 'Ice', multiple: 1, punchline: p }])
    const perUnit = kernel.actionDamage(request).hits.EXTRA![0]!.damage
    for (const hit of hits) closeTo(hit.damage, 0.6 * perUnit)
    // Elation DMG takes no DMG Boost (so not her Fire DMG sphere): the Ice hit is her Fire proc hit's price, per 100%.
    closeTo(hits[0]!.damage, 0.6 * fribbelsProcPerUnit(request, p))
  })

  it("the Ice hit on a Fire Archetype is priced against the enemy's weakness to Ice", () => {
    for (const [weaknesses, weak] of [[['Fire'], false], [['Ice'], true]] as const) {
      const { battle, act, spy, dealt } = setup({ weaknesses: [...weaknesses] })
      battle.party.setEnergy('pearl', 180)
      act.ultimate!.use('sparxie')
      act.basic!.use()
      const hit = dealt.find((d) => d.ability === 'EXTRA' && d.attacker === 'sparxie')!
      const request = spy.last((r) => r.extraHits !== undefined && r.enemy?.elementalWeak === weak, '1501')
      closeTo(hit.damage, 0.6 * kernel.actionDamage(request).hits.EXTRA![0]!.damage)
      const other = spy.last((r) => r.extraHits !== undefined && r.enemy?.elementalWeak !== weak, '1501')
      // The other weakness state prices it differently (RES 0 when weak), so the choice matters.
      expect(Math.abs(kernel.actionDamage(other).hits.EXTRA![0]!.damage / kernel.actionDamage(request).hits.EXTRA![0]!.damage - 1)).toBeGreaterThan(0.05)
    }
  })

  it("E6: every Enhanced Basic ATK adds 240% Ice Elation DMG on the Archetype's stats (306% with E3's 66%)", () => {
    const { battle, act, spy, dealt } = setup({ eidolon: 6 })
    battle.party.setEnergy('pearl', 180)
    act.ultimate!.use('sparxie')
    act.basic!.use()
    const hit = dealt.find((d) => d.ability === 'EXTRA' && d.attacker === 'sparxie')!
    closeTo(hit.damage, (0.66 + 2.4) * kernel.actionDamage(spy.last((r) => r.extraHits !== undefined, '1501')).hits.EXTRA![0]!.damage)
  })
})

describe('levels (K15)', () => {
  it('Basic ATK Lv5: 81% of DEF at the kernel price per 100%', () => {
    const table = loadLevelTable('1503', 0)!
    const max = maxLevels(table, 0)
    const { act, spy, dealt } = setup({ levels: new LevelView(table, { ...max, abilities: { ...max.abilities, basic: 5 } }, 0) })
    act.basic!.use()
    const hit = kernel.actionDamage(spy.last()).hits.BASIC![0]!
    closeTo(sum(dealt, 'BASIC'), (hit.damage / hit.scaling!) * 0.81)
  })
})

describe('her equipment and teammate switches reach the price', () => {
  it('Colors for Tomorrow: after her Elation Skill, Vulnerability +22% on her Basic ATK', () => {
    const { battle, act, spy, dealt, aha } = setup()
    battle.elation.gainPunchline(5)
    act.basic!.use()
    const before = sum(dealt, 'BASIC')
    expect(spy.last().attacker.lightConeConditionals).toEqual({ inkSplashVulnerability: false })
    aha()
    act.basic!.use()
    const request = spy.last((r) => r.attacker.lightConeConditionals?.inkSplashVulnerability === true)
    const off = { ...request, attacker: { ...request.attacker, lightConeConditionals: { inkSplashVulnerability: false } } }
    const text = kernel.actionDamage({ ...off, injectedBuffs: [...(off.injectedBuffs ?? []), { stat: 'VULNERABILITY', value: 0.22, target: 'self' }] })
    closeTo(kernel.actionDamage(request).hits.BASIC![0]!.damage, text.hits.BASIC![0]!.damage)
    expect(sum(dealt, 'BASIC') - before).toBeGreaterThan(before)
  })

  it('Dreamlit Actor: her Ultimate gives her CRIT DMG +12%; the Archetype gets the team set (Elation +16%, CRIT DMG +12%)', () => {
    const { battle, act, spy } = setup()
    battle.elation.onBattleStart()
    const cd0 = battle.combatStats('pearl').CD
    const sparxie0 = battle.combatStats('sparxie')
    battle.party.setEnergy('pearl', 180)
    act.ultimate!.use('sparxie')
    expect(battle.combatStats('pearl').CD - cd0).toBeCloseTo(0.12, 9)
    const sparxie1 = battle.combatStats('sparxie')
    expect(sparxie1.CD - sparxie0.CD).toBeCloseTo(0.12, 9)
    expect(sparxie1.elation! - sparxie0.elation!).toBeCloseTo(0.16, 9)
    expect(spy.last(() => true, '1501').teammates.find((t) => t.characterId === PEARL_ID)!.teamRelicSet).toBe('Dreamlit Actor')
  })

  it('Dreamlit Actor: an ally holding only the CRIT DMG buff (not the ability target) gets CRIT DMG +12% and no Elation', () => {
    const { battle, act } = setup()
    battle.elation.onBattleStart()
    const sparxie0 = battle.combatStats('sparxie')
    battle.party.setEnergy('pearl', 180)
    act.ultimate!.use('sparxie')
    // Take the Elation half off Sparxie: she is now as an ally other than the target.
    battle.timeline.modifiers.remove('sparxie', `${DREAMLIT_ELATION}:pearl`)
    const sparxie1 = battle.combatStats('sparxie')
    expect(sparxie1.CD - sparxie0.CD).toBeCloseTo(0.12, 9)
    expect(sparxie1.elation! - sparxie0.elation!).toBeCloseTo(0, 9)
  })

  it("Sensory Latitude: while she holds Certified Banger, Sparxie's Effect RES +50%", () => {
    const { battle } = setup()
    const without = battle.combatStats('sparxie').RES
    battle.elation.onBattleStart()
    expect(battle.combatStats('sparxie').RES - without).toBeCloseTo(0.5, 9)
  })
})
