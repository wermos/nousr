// Every registered Elation-path kit has a Participant ID (elation.ts PARTICIPANT_ID): an unlisted one would silently act last in Aha
// Instants (framework review-harsh F-41). Add the new character's `PriorityValue` from ExcelOutput/ElationSkill.json.
import { describe, expect, it } from 'vitest'
import { PARTICIPANT_ID } from '../battle/elation'
import { KITS } from './index'

describe('Participant IDs', () => {
  const elation = [...KITS.values()].filter((k) => k.kit.path === 'Elation')
  it('there are Elation kits to check', () => expect(elation.length).toBeGreaterThan(0))
  for (const k of elation) it(`${k.name} (${k.kit.characterId})`, () => expect(PARTICIPANT_ID[k.kit.characterId]).toBeTypeOf('number'))
})
