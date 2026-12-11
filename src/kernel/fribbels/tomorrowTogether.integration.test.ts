import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import { loadEnemyProfile } from '../../enemy/profile'
import { EQUIPMENT, resolveEquipment } from '../../equipment/index'
import { Sparxie } from '../../kits/sparxie'
import { TrailblazerElation } from '../../kits/trailblazerElation'
import type { DamageKernel, DamageRequest, DamageResult, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Tomorrow, Together (22007) through the real kernel (K3): on the Elation Trailblazer, her Ultimate on Sparxie inserts Sparxie's
 * Elation Skill (fixed 20 Punchline), which already holds the cone's Elation buff. Its price equals the same request with the switch off
 * plus the text's S5 Elation +12% injected; with it on, more. The wearer's CRIT DMG +24% (S5, AbilityProperty CriticalDamageBase) is
 * Fribbels' light cone data, not the module's.
 */

const build: KernelBuild = {
  relicSet1: Sets.DivinerOfDistantReach,
  relicSet2: Sets.DivinerOfDistantReach,
  ornamentSet: Sets.LushakaTheSunkenSeas,
  body: Stats.CR,
  feet: Stats.SPD,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.SPD]: 10, [Stats.CR]: 8, [Stats.CD]: 8, [Stats.ATK_P]: 4 },
}
const sparxieBuild: KernelBuild = {
  relicSet1: Sets.EverGloriousMagicalGirl,
  relicSet2: Sets.EverGloriousMagicalGirl,
  ornamentSet: Sets.TengokuLivestream,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Fire_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 10, [Stats.CD]: 10 },
}
const profile = loadEnemyProfile('generic-moc')
const EMC_ID = '8010'
const SPARXIE_ID = '1501'

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

class Spy implements DamageKernel {
  calls: DamageRequest[] = []
  constructor(private readonly inner: DamageKernel) {}
  actionDamage(request: DamageRequest): DamageResult {
    this.calls.push(request)
    return this.inner.actionDamage(request)
  }
  last(id: string, match: (r: DamageRequest) => boolean = () => true): DamageRequest {
    const found = [...this.calls].reverse().find((r) => r.attacker.characterId === id && match(r))
    if (!found) throw new Error('no matching request')
    return found
  }
}

const emc = (): MemberSetup => {
  const unit = { characterId: EMC_ID, lightConeId: '22007', eidolon: 0, superimposition: 5 }
  return {
    key: 'emc',
    kit: TrailblazerElation,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 150 },
    kernel: { unit, build },
    equipment: resolveEquipment(unit, build, EQUIPMENT),
  }
}
const sparxie = (): MemberSetup => ({
  key: 'sparxie',
  kit: Sparxie,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: SPARXIE_ID, lightConeId: '21064', eidolon: 0, superimposition: 1 }, build: sparxieBuild },
})

function setup() {
  const spy = new Spy(kernel)
  const members = [emc(), sparxie()]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 2,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: spy,
  })
  return { battle, spy, act: (key: string) => battle.member(key).instance.actions }
}

const closeTo = (actual: number, expected: number) => expect(actual / expected).toBeCloseTo(1, 9)
const withBuffs = (request: DamageRequest, buffs: InjectedBuff[]): DamageRequest => ({ ...request, injectedBuffs: [...(request.injectedBuffs ?? []), ...buffs] })
const withMateCone = (request: DamageRequest, id: string, lc: Record<string, number | boolean>): DamageRequest => ({
  ...request,
  teammates: request.teammates.map((t) => (t.characterId === id ? { ...t, lightConeConditionals: { ...t.lightConeConditionals, ...lc } } : t)),
})

describe('Tomorrow, Together S5 on the Elation Trailblazer', () => {
  it("her Ultimate's inserted Elation Skill on Sparxie is priced with the cone's Elation +12% (all allies, after her Ultimate)", () => {
    const { battle, act, spy } = setup()
    battle.elation.gainPunchline(3)
    battle.party.setEnergy('emc', 160)
    act('emc').ultimate!.use('sparxie')
    const request = spy.last(SPARXIE_ID, (r) => r.attacker.characterConditionals?.punchlineStacks === 20)
    const mate = request.teammates.find((t) => t.characterId === EMC_ID)!
    expect(mate.lightConeConditionals).toMatchObject({ elationBuff: true })
    const live = kernel.actionDamage(request).damage.ELATION_SKILL!
    const off = withMateCone(request, EMC_ID, { elationBuff: false })
    expect(kernel.actionDamage(off).damage.ELATION_SKILL!).toBeLessThan(live)
    closeTo(live, kernel.actionDamage(withBuffs(off, [{ stat: 'ELATION', value: 0.12, target: 'self' }])).damage.ELATION_SKILL!)
  })

  it("the wearer's own hits after her Ultimate carry it too; before it, not", () => {
    const { battle, act, spy } = setup()
    act('emc').basic!.use()
    expect(spy.last(EMC_ID).attacker.lightConeConditionals).toMatchObject({ elationBuff: false })
    battle.party.setEnergy('emc', 160)
    act('emc').ultimate!.use('sparxie')
    act('emc').basic!.use()
    expect(spy.last(EMC_ID).attacker.lightConeConditionals).toMatchObject({ elationBuff: true })
  })
})
