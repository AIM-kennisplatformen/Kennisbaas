/**
 * Seven concepts of the music schema for the search and filter scenarios: three musicians (two born in 1926),
 * a band, two songs and a concept without a type, joined by five relations.
 */
const at = (index) => ({ position_x: 60 + (index % 4) * 220, position_y: 60 + Math.floor(index / 4) * 200 });

export const SEARCH_CONCEPTS = [
  { concept_uuid: 'miles', type_name: 'musician', label: 'Miles Davis', has_wiki: true, birth_year: 1926, birth_place: 'East St. Louis', ...at(0) },
  { concept_uuid: 'trane', type_name: 'musician', label: 'John Coltrane', has_wiki: false, birth_year: 1926, birth_place: 'Hamlet', ...at(1) },
  { concept_uuid: 'bjork', type_name: 'musician', label: 'Björk', has_wiki: false, birth_year: 1965, birth_place: 'Reykjavik', ...at(2) },
  { concept_uuid: 'beatles', type_name: 'band', label: 'The Beatles', has_wiki: false, formed_year: 1960, origin: 'Liverpool', ...at(3) },
  { concept_uuid: 'kob', type_name: 'song', label: 'Kind of Blue', has_wiki: false, release_year: 1959, ...at(4) },
  { concept_uuid: 'help', type_name: 'song', label: 'Help!', has_wiki: false, release_year: 1965, ...at(5) },
  { concept_uuid: 'new', type_name: 'unidentified_flying_concept', label: '????', has_wiki: false, ...at(6) },
];

const arrow = (id, source, target, forward, backward) => ({
  arrow_uuid: id,
  type_name: 'generic_arrow',
  source_concept_uuid: source,
  target_concept_uuid: target,
  label_forward: forward,
  label_backward: backward,
  flipped_direction: false,
});

export const SEARCH_RELATIONS = [
  arrow('miles-trane', 'miles', 'trane', 'played with', 'played with'),
  arrow('miles-kob', 'miles', 'kob', 'recorded', 'recorded by'),
  arrow('beatles-help', 'beatles', 'help', 'released', 'released by'),
  arrow('bjork-miles', 'bjork', 'miles', 'admires', 'admired by'),
  arrow('miles-beatles', 'miles', 'beatles', 'listened to', 'listened to by'),
];
