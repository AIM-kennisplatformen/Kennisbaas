import musicSchema from './musicSchema.json';

/** The music schema plus one field of every value type the matcher handles, and a team subset field on two types. */
export const sampleSchema = (() => {
  const schema = structuredClone(musicSchema);
  const addTo = (typeName, attributes) => {
    schema.concept_types.find((type) => type.type_name === typeName).attributes.push(...attributes);
  };
  addTo('song', [
    { name: 'rating', label: 'Rating', value_type: 'double', multi_valued: false, required: false },
    { name: 'recorded_at', label: 'Recorded At', value_type: 'datetime', multi_valued: false, required: false },
    { name: 'live', label: 'Live', value_type: 'boolean', multi_valued: false, required: false },
    { name: 'tags', label: 'Tags', value_type: 'string', multi_valued: true, required: false },
  ]);
  const domain = { name: 'team_domain', label: 'Team Domain', value_type: 'string', multi_valued: true, required: false };
  addTo('musician', [domain]);
  addTo('band', [domain]);
  return schema;
})();

export const sampleSubset = { ready: true, fieldName: 'team_domain', values: [], assignedValues: [] };
export const noSubset = { ready: true, fieldName: null, values: [], assignedValues: [] };

const UNTYPED = 'unidentified_flying_concept';

const concept = (id, label, type_name, fields = {}) => ({
  concept_uuid: id,
  label,
  description: '',
  type_name,
  has_wiki: false,
  is_unplaced: false,
  position_x: 0,
  position_y: 0,
  ...fields,
});

/** Flat snapshots as `readGraphRecord` produces them. Finished: miles, bjork, tacvba, beatles, kob, help. */
export const sampleEntities = [
  concept('miles', 'Miles Davis', 'musician', {
    description: 'Jazz trumpeter', has_wiki: true, birth_year: 1926, death_year: 1991,
    birth_place: 'East St. Louis', team_domain: ['jazz'],
  }),
  concept('trane', 'John Coltrane', 'musician', {
    birth_year: 1926, death_year: 1967, birth_place: 'Hamlet', team_domain: ['jazz'],
  }),
  concept('sade', 'Sade', 'musician', { has_wiki: true }),
  concept('bjork', 'Björk', 'musician', {
    has_wiki: true, birth_year: 1965, birth_place: 'Reykjavík', team_domain: ['pop', 'rock'],
  }),
  concept('tacvba', 'Café Tacvba', 'band', {
    has_wiki: true, formed_year: 1989, origin: 'Mexico City', members_count: 4, team_domain: ['Rock en Español'],
  }),
  concept('beatles', 'The Beatles', 'band', {
    has_wiki: true, formed_year: 1960, disbanded_year: 1970, origin: 'Liverpool', team_domain: ['rock', 'pop'],
  }),
  concept('kob', 'Kind of Blue', 'song', {
    has_wiki: true, release_year: 1959, album: 'Kind of Blue', rating: 4.5,
    recorded_at: '1959-03-02T10:00:00Z', live: false, tags: ['jazz', 'modal'],
  }),
  concept('help', 'Help!', 'song', {
    has_wiki: true, release_year: 1965, album: 'Help!', rating: 3,
    recorded_at: '1965-04-13T12:00:00Z', live: true, tags: ['pop'],
  }),
  concept('new', '????', UNTYPED),
];

export const byId = (id) => sampleEntities.find((entity) => entity.concept_uuid === id);
