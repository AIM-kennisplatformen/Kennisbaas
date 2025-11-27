export const entitySchemas = {
  musician: [
    { name: 'birth_year', label: 'Birth Year', type: 'integer', needed: true },
    { name: 'death_year', label: 'Death Year', type: 'integer', needed: false },
    { name: 'birth_place', label: 'Birth Place', type: 'string', needed: true },
    { name: 'real_name', label: 'Real Name', type: 'string', needed: false },
    { name: 'active_years', label: 'Active Years', type: 'string', needed: false },
    { name: 'image_url', label: 'Image URL', type: 'string', needed: false },
  ],
  band: [
    { name: 'formed_year', label: 'Formed Year', type: 'integer', needed: true },
    { name: 'disbanded_year', label: 'Disbanded Year', type: 'integer', needed: false },
    { name: 'origin', label: 'Origin', type: 'string', needed: true },
    { name: 'members_count', label: 'Members Count', type: 'integer', needed: false },
    { name: 'status', label: 'Status', type: 'select', options: ['active', 'disbanded', 'hiatus'], needed: false },
    { name: 'image_url', label: 'Image URL', type: 'string', needed: false },
  ],
  song: [
    { name: 'release_year', label: 'Release Year', type: 'integer', needed: true },
    { name: 'duration', label: 'Duration (s)', type: 'integer', needed: false },
    { name: 'album', label: 'Album', type: 'string', needed: false },
    { name: 'composers', label: 'Composers', type: 'string', needed: false },
    { name: 'lyrics_excerpt', label: 'Lyrics Excerpt', type: 'string', needed: false },
    { name: 'recording_location', label: 'Recording Location', type: 'string', needed: false },
    { name: 'chart_position', label: 'Chart Position', type: 'integer', needed: false },
  ],
  genre: [
    { name: 'parent_genre', label: 'Parent Genre', type: 'string', needed: false },
    { name: 'emerged_decade', label: 'Emerged Decade', type: 'string', needed: true },
    { name: 'origins', label: 'Origins', type: 'string', needed: true },
    { name: 'characteristics', label: 'Characteristics', type: 'string', needed: false },
    { name: 'popularity_peak', label: 'Popularity Peak', type: 'string', needed: false },
  ],
  instrument: [
    { name: 'category', label: 'Category', type: 'select', options: ['string', 'percussion', 'wind', 'electronic', 'keyboard'], needed: true },
    { name: 'origin_region', label: 'Origin Region', type: 'string', needed: false },
    { name: 'first_appeared', label: 'First Appeared', type: 'string', needed: false },
    { name: 'range', label: 'Range', type: 'string', needed: false },
    { name: 'difficulty', label: 'Difficulty', type: 'select', options: ['beginner', 'intermediate', 'advanced', 'expert'], needed: false },
    { name: 'image_url', label: 'Image URL', type: 'string', needed: false },
  ],
  nugget: [] // Generic nuggets have no specific extra attributes
};

export function getSchemaForType(type) {
  return entitySchemas[type] || [];
}