import type { Member } from '../battle/battle'
import type { InjectedBuff } from '../kernel/types'
import type { LightConeModule } from './equipment'

/**
 * Fly Into a Pink Tomorrow (22006), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 22006`).
 * Summary: the wearer's CRIT DMG +12% (S1; 15 / 18 / 21 / 24%). When equipped by Trailblazer (Remembrance) (8007 / 8008), all ally
 * targets' DMG +8% (S1; 10 / 12 / 14 / 16%) and the DMG of the Enhanced Basic ATK "Together, We Script Tomorrow!" +60% (S1; 70 / 80 / 90
 * / 100%).
 *
 * Fribbels (`conditionals/lightcone/4star/FlyIntoAPinkTomorrow.ts`): the CRIT DMG is a stat it adds itself. Two switches, both
 * meaningful only for a Trailblazer (Remembrance) wearer: `dmgBoost` (the team's DMG, a mutual FullTeam buff; also a teammate switch)
 * and `enhancedBasicBoost` (a BOOST on every `BASIC` damage of the wearer). Its default for `enhancedBasicBoost` is ON, which would also
 * boost her plain Basic ATK; this module turns it on only while her Enhanced Basic ATK resolves (her kit's quantity
 * `enhanced_basic_active`), so the plain one is priced without it.
 *
 * - `dmgBoost`: on for her own hits and for every teammate while she is not downed. Off for any other wearer (the text's condition).
 * - `enhancedBasicBoost`: on for her own hits during the Enhanced Basic ATK, off otherwise.
 *
 * Config (`.gamedata-full/Config/ConfigAbility/Equip/Equip37.json`, `MEquip_22006_Sub`): before her `Skill11` (the Enhanced Basic ATK)
 * `MEquip_22006_Sub2` (`AllDamageTypeAddedRatio` +100% at S5, removed after the attack) is added to "Caster + CasterServant", so Mem's
 * half of the Joint ATK gets it too. Fribbels' BOOST reaches only her own hit (BASIC hit 0; its hit 1, Mem's, is unchanged: computed
 * with the real kernel, `flyIntoAPinkTomorrow` integration test). The module adds the same DMG% to Mem's hit as an injected buff (K15a:
 * `DMG_PERCENT`, ability BASIC, damage type MEMO, the memosprite entity), during the Enhanced Basic ATK only. The team's +16%
 * (`MEquip_22006_Halo`, every ally including memosprites) is Fribbels' `dmgBoost`.
 *
 * IN-GAME CHECK: the team's DMG +16% ends when she is downed (the light cone's effects are hers; the text does not say).
 */

const TRAILBLAZER_REMEMBRANCE = new Set(['8007', '8008'])
/** The Enhanced Basic ATK's DMG by superimposition (S1 to S5). */
export const ENHANCED_BASIC_DMG = [0.6, 0.7, 0.8, 0.9, 1.0] as const

const isTrailblazerRemembrance = (wearer: Member): boolean => TRAILBLAZER_REMEMBRANCE.has(wearer.kernel.unit.characterId.replace(/b\d+$/, ''))

export const FlyIntoAPinkTomorrow: LightConeModule = {
  kind: 'lightCone',
  id: '22006',
  name: 'Fly Into a Pink Tomorrow',

  create(battle, wearer) {
    const me = wearer.key
    const level = wearer.kernel.unit.superimposition
    if (!(level >= 1 && level <= 5)) throw new Error(`Fly Into a Pink Tomorrow: superimposition must be 1 to 5, got ${level}`)
    const valid = isTrailblazerRemembrance(wearer)
    const up = () => valid && !battle.party.get(me).downed
    const enhancing = () => valid && wearer.instance?.quantities?.enhanced_basic_active?.() === true

    const memPart: InjectedBuff[] = [
      {
        stat: 'DMG_PERCENT',
        value: ENHANCED_BASIC_DMG[level - 1]!,
        target: 'selfAndMemosprite',
        abilityKind: 'BASIC',
        damageType: 'MEMO',
        label: "Fly Into a Pink Tomorrow: the Enhanced Basic ATK's DMG on Mem's part",
      },
    ]

    return {
      attackerState: () => {
        const on = enhancing()
        return { lightConeConditionals: { dmgBoost: up(), enhancedBasicBoost: on }, ...(on && { injectedBuffs: memPart }) }
      },
      teammateState: () => ({ lightConeConditionals: { dmgBoost: up() } }),
    }
  },
}
