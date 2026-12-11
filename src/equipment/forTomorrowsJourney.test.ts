import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { CONCERTO_ABILITY, Robin, robinScalings } from '../kits/robin'
import { ForTomorrowsJourney, JOURNEY_DMG } from './forTomorrowsJourney'
import { battleOf, idle, memberOf, noBuild, recordingKernel, scriptedKit, type Step } from './setTestKit'

/**
 * For Tomorrow's Journey (22002). Game text: "After the wearer uses their Ultimate, increases their DMG dealt by 18%, lasting for 1
 * turn(s)"; config `OnAfterSkillUse` (Ultra), `LifeTime` 1 on the wearer. Fribbels' switch `ultDmgBuff` (default on).
 */

describe("For Tomorrow's Journey", () => {
  function scripted(script: Step[]) {
    const { kernel, requests } = recordingKernel()
    const w: MemberSetup = { ...memberOf('w', scriptedKit('w', script)), equipment: { lightCone: ForTomorrowsJourney, sets: [] } }
    const battle = battleOf([w, memberOf('o', scriptedKit('o', [{ use: 'ultimate' }]))], [idle('w'), idle('o')], kernel)
    const on = () => battle.member('w').equipmentInstances[0]!.attackerState!(battle.primary).lightConeConditionals
    return { battle, requests, on }
  }

  it('off before the Ultimate, on after it; the Ultimate itself is priced without it (applied after the skill)', () => {
    const t = scripted([{ use: 'ultimate' }])
    expect(t.on()).toEqual({ ultDmgBuff: false })
    t.battle.member('w').instance.actions.ultimate!.use()
    expect(t.requests.filter((r) => r.attacker.characterId === 'w').every((r) => r.attacker.lightConeConditionals?.ultDmgBuff === false)).toBe(true)
    expect(t.on()).toEqual({ ultDmgBuff: true })
    expect(t.battle.timeline.modifiers.get('w', JOURNEY_DMG)?.duration).toMatchObject({ turns: 1, tick: 'turnEnd', clock: 'w' })
  })

  it("a teammate's Ultimate or the wearer's Basic ATK does not turn it on", () => {
    const t = scripted([])
    t.battle.member('o').instance.actions.ultimate!.use()
    t.battle.member('w').instance.actions.basic!.use()
    expect(t.on()).toEqual({ ultDmgBuff: false })
  })

  it('on Robin: every Concerto Additional DMG has it, and it ends with her first turn after Concerto', () => {
    const kernel: DamageKernel = {
      actionDamage: (request) => {
        if (request.attacker.characterId !== '1309') return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] })
        const s = robinScalings(request.attacker.eidolon)
        const concerto = request.attacker.characterConditionals?.concertoActive === true
        return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], UNIQUE: concerto ? [{ damage: 500, scaling: s.concertoAdditional }] : [] })
      },
    }
    const ally = (key: string): MemberSetup => ({
      key,
      kit: scriptedKit(key) satisfies Kit,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1e6, def: 1000, baseSpd: 100 },
      kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
    })
    const robin: MemberSetup = {
      key: 'robin',
      kit: Robin,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1e6, def: 1000, baseSpd: 100 },
      kernel: { unit: { characterId: '1309', lightConeId: '22002', eidolon: 0, superimposition: 1 }, build: noBuild },
      equipment: { lightCone: ForTomorrowsJourney, sets: [] },
    }
    const battle = new Battle({
      members: [robin, ally('a'), ally('b')],
      policy: [idle('robin'), idle('a'), idle('b')],
      profile: loadEnemyProfile('generic-moc'),
      enemyCount: 1,
      weaknesses: 'all',
      cycles: 2,
      start: { energy: 0, skillPoints: 3, techniques: false },
      kernel,
    })
    const additional: boolean[] = []
    battle.timeline.bus.on('damageDealt', (d) => {
      if (d.attacker === 'robin' && d.ability === CONCERTO_ABILITY) additional.push(battle.timeline.modifiers.has('robin', JOURNEY_DMG))
    })
    const robinTurns: { at: number, holds: boolean }[] = []
    battle.timeline.bus.on('turnStart', (t) => {
      if (t.unit === 'robin') robinTurns.push({ at: t.at, holds: battle.timeline.modifiers.has('robin', JOURNEY_DMG) })
    })
    const expired: number[] = []
    battle.timeline.bus.on('modifierRemoved', ({ modifier, reason }) => {
      if (modifier.id === JOURNEY_DMG && reason === 'expired') expired.push(battle.timeline.now)
    })
    battle.party.setEnergy('robin', 160)
    battle.member('robin').instance.actions.ultimate!.use()
    battle.run()
    // The allies act during Concerto (countdown 10,000 / 90 = 111 AV; they act every 100 AV): Additional DMG, all with the 18%.
    expect(additional.length).toBeGreaterThan(0)
    expect(additional.every(Boolean)).toBe(true)
    // Her first turn after Concerto starts with it and it expires in that turn (at its end); her next turn has none.
    expect(robinTurns.length).toBeGreaterThanOrEqual(2)
    expect(robinTurns[0]!.holds).toBe(true)
    expect(expired).toEqual([robinTurns[0]!.at])
    expect(robinTurns.slice(1).every((t) => !t.holds)).toBe(true)
  })
})
