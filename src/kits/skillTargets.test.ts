import { describe, expect, it } from 'vitest'
import { KITS } from './index'
import { selectsAllies, skillSelection } from './skillTargets'

// Phainon's Talent reads every teammate's Basic ATK / Skill / Ultimate selection (PH-SD), so a registered kit without a row in
// data/skill-targets.json stops any Phainon team it joins. The collab characters (Saber 1014, Archer 1015) were missing until the
// generator also read AvatarConfigLD (local fork 2026-12-13, found by the acct-integration rebase).
describe('data/skill-targets.json covers every registered kit', () => {
  for (const [id, { name }] of KITS) {
    it(`${name} (${id}): Basic ATK, Skill and Ultimate selections are present and decoded`, () => {
      for (const kind of ['basic', 'skill', 'ultimate'] as const) {
        expect(() => selectsAllies(skillSelection([id], kind)), `${name} ${kind}`).not.toThrow()
      }
    })
  }

  it('the collab characters come from AvatarConfigLD: Saber and Archer target enemies only', () => {
    for (const id of ['1014', '1015']) {
      for (const kind of ['basic', 'skill', 'ultimate'] as const) expect(selectsAllies(skillSelection([id], kind))).toBe('none')
    }
  })
})
