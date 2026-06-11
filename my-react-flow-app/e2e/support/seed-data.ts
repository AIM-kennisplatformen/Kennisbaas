/**
 * Centralized seed-data facts for the music schema.
 *
 * Several E2E steps depend on the contents of `knowledge-graph/music-seed-data.json`.
 * Previously these titles and counts were hard-coded inline in individual step
 * files (e.g. `['Luna Rivers', 'Midnight Dreams', 'Rock']`, `>= 10`, `>= 30`),
 * which made the seed dependency invisible and easy to drift out of sync.
 *
 * Keep this module in lockstep with `knowledge-graph/music-seed-data.json`. If
 * the seed file changes, update the constants here once and every step picks it
 * up.
 */

/**
 * The default schema name seeded into fresh teams across the suite. The backend
 * schema endpoint is multi-schema aware (`schema_name` is required), and the
 * auth screen seeds this schema when creating a new team.
 */
export const SEED_SCHEMA_NAME = 'music';

/**
 * A small set of representative seed titles spanning different concept types
 * (artist / album / genre). Steps assert these are present to prove the seed
 * data loaded, without depending on the full set of 34 entities.
 *
 * Source: `knowledge-graph/music-seed-data.json`.
 */
export const SEED_REPRESENTATIVE_TITLES = ['Luna Rivers', 'Midnight Dreams', 'Rock'] as const;

/**
 * A single representative seed title used where one canonical entity is enough
 * (e.g. label-edit isolation checks). Must exist in `SEED_REPRESENTATIVE_TITLES`.
 */
export const SEED_PRIMARY_TITLE = SEED_REPRESENTATIVE_TITLES[0];

/**
 * The total number of seeded entities (`music-seed-data.json` has 34). Used as
 * the source of truth for "enough nodes loaded" assertions.
 */
export const SEED_TOTAL_ENTITY_COUNT = 34;

/**
 * A conservative lower bound on visible nodes used to assert the graph rendered
 * the seed data without being brittle about the exact total. Kept comfortably
 * below `SEED_TOTAL_ENTITY_COUNT`.
 */
export const SEED_MIN_ENTITY_COUNT = 10;

/**
 * A lower bound on persisted/synced entities used when waiting for the full seed
 * to load into Y.js / backend before asserting (slightly below the total to
 * tolerate transient load ordering).
 */
export const SEED_MIN_SYNCED_ENTITY_COUNT = 30;
