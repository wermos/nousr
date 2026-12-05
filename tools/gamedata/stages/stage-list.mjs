// The endgame stages the generator builds (build-stages.mjs) and whose files fetch.mjs --stages fetches (needs.mjs): one row per
// node. A new reset adds its period here (framework/endgame/new-reset.md step 3.1; ids from periods.mjs).
const MOC_1036 = { group: 1036, period: 'moc-2026-11-survival-of-the-fittest', periodName: 'Survival of the Fittest', mazeBuff: 3030149, dates: '2026-11-02 to 2026-12-14 (UTC+8, README)' }
const MOC_1037 = { group: 1037, period: 'moc-2026-12-echo-of-darkness', periodName: 'Echo of Darkness', mazeBuff: 3030150, dates: '2026-12-14 to 2027-01-25 (UTC+8, README; next period)' }

export const MOC_STAGES = [
  { id: 'moc-1036-12-node1', ...MOC_1036, stage: 30126121, node: 1, maze: 5512 },
  { id: 'moc-1036-12-node2', ...MOC_1036, stage: 30126122, node: 2, maze: 5512 },
  { id: 'moc-1036-12-node3', ...MOC_1036, stage: 30126123, node: 3, tierce: 5513 },
  { id: 'moc-1037-12-node1', ...MOC_1037, stage: 30127121, node: 1, maze: 5612 },
  { id: 'moc-1037-12-node2', ...MOC_1037, stage: 30127122, node: 2, maze: 5612 },
  { id: 'moc-1037-12-node3', ...MOC_1037, stage: 30127123, node: 3, tierce: 5613 },
]
const PF = { group: 2028, period: 'pf-2026-11-fiction-made-truth', periodName: 'Fiction Made Truth', dates: '2026-11-30 to 2027-01-11 (UTC+8, README)' }
export const PF_STAGES = [
  { id: 'pf-2028-4-node1', ...PF, stage: 30326041, node: 1, maze: 20284 },
  { id: 'pf-2028-4-node2', ...PF, stage: 30326042, node: 2, maze: 20284 },
  { id: 'pf-2028-4-node3', ...PF, stage: 30326043, node: 3, tierce: 20285 },
]
const AS = { group: 3023, period: 'as-2026-11-navigators-netherveil', periodName: "Navigator's Netherveil", dates: '2026-11-16 to 2026-12-28 (UTC+8, README)' }
export const AS_STAGES = [
  { id: 'as-3023-4-node1', ...AS, stage: 420564, node: 1, maze: 30234 },
  { id: 'as-3023-4-node2', ...AS, stage: 420574, node: 2, maze: 30234 },
  { id: 'as-3023-4-node3', ...AS, stage: 420584, node: 3, tierce: 30235 },
]

/** Every stage row, in build order. */
export const STAGE_LIST = [...MOC_STAGES, ...PF_STAGES, ...AS_STAGES]
