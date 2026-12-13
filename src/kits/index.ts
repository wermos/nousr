import { Acheron } from './acheron'
import { Anaxa } from './anaxa'
import { Castorice, makeCastorice } from './castorice'
import { type AfterOrder, Cyrene, makeCyrene } from './cyrene'
import { Hyacine } from './hyacine'
import { DanHengPT, makeDanHengPT } from './danHengPT'
import { FuXuan } from './fuXuan'
import { JingYuan } from './jingYuan'
import { RobinSummeretto } from './robinSummeretto'
import { SilverWolf } from './silverWolf'
import { Sunday } from './sunday'
import { makeTheHerta, TheHerta } from './theHerta'
import { Welt } from './welt'
import type { Kit } from './kit'
import { CHARACTER_ALIASES, kitCharacter } from './characterAliases'
import type { KitOptions } from '../scenario/kitOptions'
import { Tribbie } from './tribbie'
import { Sparkle } from './sparkle'
import { Archer } from './archer'
import { RinTohsaka } from './rinTohsaka'
import { Robin } from './robin'
import { Sparxie } from './sparxie'
import { Phainon } from './phainon'
import { makeSilverWolfLv999, SilverWolfLv999 } from './silverWolfLv999'
import { YaoGuang } from './yaoGuang'
import { makePearl, Pearl } from './pearl'
import { Herta } from './herta'
import { RuanMei } from './ruanMei'
import { Bronya } from './bronya'
import { Lynx } from './lynx'
import { makeTrailblazerRemembrance, TrailblazerRemembrance } from './trailblazerRemembrance'
import { makeTrailblazerElation, type TechniqueRoll, TrailblazerElation } from './trailblazerElation'
import { Gallagher } from './gallagher'
import { Aventurine, makeAventurine, type TechniqueDef } from './aventurine'
import { Cerydra } from './cerydra'
import { Luocha } from './luocha'
import { Jiaoqiu } from './jiaoqiu'
import { Evernight } from './evernight'
import { Pela } from './pela'
import { Saber } from './saber'
import { AeonAha } from './aeonAha'
import { Gilgamesh } from './gilgamesh'

/**
 * Every kit the simulator can run, by game character id ('1308'), with a name for error messages.
 * A scenario member whose character has no entry here cannot be simulated.
 *
 * A kit is registered only once it has been reviewed against the in-game text.
 */
export interface RegisteredKit {
  name: string
  /** The kit with its default options. */
  kit: Kit
  /**
   * For a kit that takes options (schema/kit-options/<character id>.schema.json, K25/K26): the kit for a member's options, as
   * the loader resolved them (validated, defaults filled in, keys as in the scenario file).
   */
  configure?: (options: KitOptions) => Kit
}

export const KITS: ReadonlyMap<string, RegisteredKit> = new Map(
  [
    { name: 'Acheron', kit: Acheron },
    // Reviewed 2026-11-13 (two reviews; see DESIGN.md). Readings awaiting an in-game check are marked IN-GAME CHECK.
    { name: 'Tribbie', kit: Tribbie },
    // Reviewed 2026-11-13. Readings awaiting an in-game check are marked IN-GAME CHECK.
    { name: 'Jing Yuan', kit: JingYuan },
    // Reviewed 2026-11-14, then fixed in engine passes A and B. Readings awaiting an in-game check are marked IN-GAME CHECK.
    { name: 'Silver Wolf', kit: SilverWolf },
    { name: 'Welt', kit: Welt },
    {
      name: 'Dan Heng • Permansor Terrae',
      kit: DanHengPT,
      configure: (o: KitOptions) =>
        makeDanHengPT({ ...(o.technique_bondmate !== undefined && { techniqueBondmate: o.technique_bondmate as string }) }),
    },
    // Reviewed 2026-11-14/15, then fixed. Readings awaiting an in-game check are marked IN-GAME CHECK.
    { name: 'Sunday', kit: Sunday },
    { name: 'Fu Xuan', kit: FuXuan },
    { name: 'Robin • Summeretto', kit: RobinSummeretto },
    // Reviewed 2026-11-15, then fixed. Readings awaiting an in-game check are marked IN-GAME CHECK.
    {
      name: 'Castorice',
      kit: Castorice,
      configure: (o: KitOptions) => makeCastorice({ finishOnTurn: (o.netherwing_finish_turn ?? 1) as 1 | 2 | 3 }),
    },
    { name: 'Hyacine', kit: Hyacine },
    // Reviewed 2026-11-15. Readings awaiting an in-game check are marked IN-GAME CHECK; Ode to Ego, Recollection costs, Story and the Ultimate order were settled by Smitty in game, 2026-11-15.
    {
      name: 'Cyrene',
      kit: Cyrene,
      configure: (o: KitOptions) =>
        makeCyrene({
          ...(o.demiurge_order !== undefined && { demiurgeOrder: o.demiurge_order as string[] }),
          afterOrder: (o.after_order ?? 'attack') as AfterOrder,
        }),
    },
    // Reviewed 2026-11-15. Readings awaiting an in-game check are marked IN-GAME CHECK. Anaxa counts weakness types in his
    // kit (K28); The Herta aims her Enhanced Skill at the most Interpretation (K30).
    {
      name: 'The Herta',
      kit: TheHerta,
      configure: (o: KitOptions) => makeTheHerta({ ...(o.aim !== undefined && { aim: o.aim as 'most-stacks' | 'boss' }) }),
    },
    { name: 'Anaxa', kit: Anaxa },
    // Local fork (HSR framework), 2026-12-04. Sparkle (buffed, v1): independent review done, one defect fixed.
    { name: 'Sparkle', kit: Sparkle },
    // Archer + Rin Tohsaka: independent review 2026-12-04, no defects in the kits. IN-GAME CHECKs in the kit headers and
    // framework/validation/assumptions.md (AR1–AR8).
    { name: 'Archer', kit: Archer },
    { name: 'Rin Tohsaka', kit: RinTohsaka },
    // Robin (original, 1309): local fork 2026-12-04; independent review done, Flowing Nightglow wearer DMG fixed in her kit.
    { name: 'Robin', kit: Robin },
    // Sparxie (1501) on the Elation core (src/battle/elation.ts, docs/elation.md): local fork 2026-12-04; independent review 2026-12-04
    // (no defect in the kit, one Elation-core fix; framework/validation/kit-status.md).
    { name: 'Sparxie', kit: Sparxie },
    // Phainon (1408): local fork 2026-12-04; Coreflame-while-transformed verified in game (none gained); independent review done (Scourge cap fixed).
    { name: 'Phainon', kit: Phainon },
    // Silver Wolf LV.999 (1506) on the Elation core: local fork 2026-12-04; reviewed (2026-12-04; framework review-sw-kill-turn.md,
    // review-sw4-conductor.md; re-review review-sw999-1506-2026-12-08.md, its fixes 2026-12-08).
    {
      name: 'Silver Wolf LV.999',
      kit: SilverWolfLv999,
      configure: (o: KitOptions) =>
        makeSilverWolfLv999({ ...(o.enhanced_basic_talent_hit !== undefined && { enhancedBasicTalentHit: o.enhanced_basic_talent_hit as boolean }) }),
    },
    // Yao Guang (1502) and Pearl (1503) on the Elation core: local fork 2026-12-04; Pearl and Yao Guang reviewed (no defects). Pearl's Elation DMG on other
    // members' stats is priced through K23 Elation extra hits (2026-12-04).
    { name: 'Yao Guang', kit: YaoGuang },
    {
      name: 'Pearl',
      kit: Pearl,
      configure: (o: KitOptions) => makePearl({ ...(o.technique_target !== undefined && { techniqueTarget: o.technique_target as string }) }),
    },
    // Herta (1013, 4-star Erudition): local fork 2026-12-06; Talent on the generic enemyHpChanged hook. Reviewed (framework/validation/review-herta-1013.md; fixes ledger 58).
    { name: 'Herta', kit: Herta },
    // Ruan Mei (1303, E0-E1) and Bronya (1101, E0-E3): local fork 2026-12-06; reviewed (framework review-ruanmei-bronya-2026-12.md; Bronya
    // re-reviewed, review-bronya-1101-2026-12-08.md). IN-GAME CHECKs in the kit
    // headers, docs/in-game-checks.md and framework/validation/assumptions.md.
    { name: 'Ruan Mei', kit: RuanMei },
    { name: 'Bronya', kit: Bronya },
    // Lynx (1110): local fork 2026-12-11 (framework job kit-lynx), from the text and her ability config; independent review pending
    // (K5). IN-GAME CHECKs LX-1 ... LX-5 in the kit header and docs/in-game-checks.md.
    { name: 'Lynx', kit: Lynx },
    // Trailblazer (Remembrance) (8008, Stelle), with the ability configs decoded (local fork, 2026-12-07); reviewed (framework
    // review-rmc-8008.md; re-review review-rmc-8008-2026-12-08.md).
    // IN-GAME CHECKs in the kit header and docs/in-game-checks.md (RMC-1 ...).
    {
      name: 'Trailblazer (Remembrance)',
      kit: TrailblazerRemembrance,
      configure: (o: KitOptions) =>
        makeTrailblazerRemembrance({ ...(o.support_target !== undefined && { supportTarget: o.support_target as string }) }),
    },
    // Trailblazer (Elation), 8010 (Stelle), on the Elation core: local fork 2026-12-07, decoded from the ability config; independent
    // review done (framework review-emc-8010.md). The Ultimate's inserted Elation Skill is `Elation.useElationSkillNow`.
    {
      name: 'Trailblazer (Elation)',
      kit: TrailblazerElation,
      configure: (o: KitOptions) =>
        makeTrailblazerElation({ ...(o.technique_roll !== undefined && { techniqueRoll: o.technique_roll as TechniqueRoll }) }),
    },
    // Gallagher (1301, E0-E6): local fork 2026-12-10 (branch kit-gallagher), from the game text and his decoded ability config; tested
    // and mutation-checked, independent review (K5) pending. IN-GAME CHECKs in the kit header and docs/in-game-checks.md.
    { name: 'Gallagher', kit: Gallagher },
    // Aventurine (1304): local fork 2026-12-10 (framework job kit-aventurine), decoded from the ability config. Not yet independently
    // reviewed. IN-GAME CHECKs AV-1 ... AV-9 in the kit header and docs/in-game-checks.md.
    {
      name: 'Aventurine',
      kit: Aventurine,
      configure: (o: KitOptions) =>
        makeAventurine({ ...(o.technique_def !== undefined && { techniqueDef: o.technique_def as TechniqueDef }) }),
    },
    // Cerydra (1412): local fork 2026-12-10, decoded from the ability config (Coup de Main, Charge, the Merit Additional DMG as her own
    // extra hit). Not yet independently reviewed (AGENTS K5). IN-GAME CHECKs CE-IG1 ... in the kit header and docs/in-game-checks.md.
    { name: 'Cerydra', kit: Cerydra },
    // Luocha (1203, E0-E3; E4+ refused): local fork 2026-12-11, from the ability config; independent review pending. IN-GAME CHECKs
    // in the kit header and docs/in-game-checks.md (LU-1 ...).
    { name: 'Luocha', kit: Luocha },
    // Jiaoqiu (1218): local fork 2026-12-11, with the ability configs decoded; not yet independently reviewed (AGENTS.md K5).
    { name: 'Jiaoqiu', kit: Jiaoqiu },
    // Evernight (1413): local fork 2026-12-11, decoded from the ability configs; not yet independently reviewed (K5). Readings awaiting an
    // in-game check are marked IN-GAME CHECK (EV-1 to EV-10).
    { name: 'Evernight', kit: Evernight },
    // Pela (1106, E0-E6): local fork 2026-12-11 (branch kit-pela), from the game text and her decoded ability config; tested and
    // mutation-checked, independent review (K5) pending. IN-GAME CHECKs in the kit header and docs/in-game-checks.md.
    { name: 'Pela', kit: Pela },
    // Saber (1014), from the in-game text and her ability config (local fork, 2026-12-11; overflow energy on the engine's
    // energyOverflow). Tested and mutation-checked; independent review (K5) not done yet. IN-GAME CHECKs SB-1 ... SB-E6 in the kit header.
    { name: 'Saber', kit: Saber },
    // Aeon ★ Aha (1511) on the Elation core: local fork 2026-12-11 (kit-aha), from the game text and the ability config; independent
    // review pending (framework kit-status). IN-GAME CHECKs AA-* in the kit header and docs/in-game-checks.md.
    { name: 'Aeon Aha', kit: AeonAha },
    // Gilgamesh (1509) and his Joint ATK with Saber: local fork 2026-12-13 (kit-gilgamesh), from the game text and his ability config;
    // tested and mutation-checked, independent review (K5) pending. IN-GAME CHECKs GG-* in the kit header and docs/in-game-checks.md.
    { name: 'Gilgamesh', kit: Gilgamesh },
  ].map((entry): [string, RegisteredKit] => [entry.kit.characterId, entry]),
)

/**
 * The kit for a game character id, or an error that lists the kits that exist. With `options` (a member's resolved kit options),
 * the kit configured for them; a kit that takes no options must not be given any. A character with an alias (Caelus, 8007 / 8009:
 * `characterAliases.ts`, local fork 2026-12-10) gets the kit of the id it is an alias of.
 */
export function kitFor(
  characterId: string,
  kits: ReadonlyMap<string, RegisteredKit> = KITS,
  options?: KitOptions,
  aliases: ReadonlyMap<string, string> = CHARACTER_ALIASES,
): Kit {
  const id = kitCharacter(characterId, aliases)
  const entry = kits.get(id)
  if (!entry) throw new Error(`No kit for character ${characterId}${id !== characterId ? ` (an alias of ${id})` : ''}. Kits that exist: ${describeKits(kits)}`)
  if (options === undefined) return entry.kit
  if (!entry.configure) throw new Error(`The kit for ${id} (${entry.name}) takes no kit options, but the scenario has a schema for them`)
  return entry.configure(options)
}

/** "1308 (Acheron), ..." */
export function describeKits(kits: ReadonlyMap<string, RegisteredKit> = KITS): string {
  if (kits.size === 0) return '(none)'
  return [...kits.entries()].map(([id, { name }]) => `${id} (${name})`).join(', ')
}
