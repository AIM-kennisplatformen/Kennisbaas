import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { transformSeedData } from '../src/seed-data.js';

const footprints = JSON.parse(readFileSync(new URL('./fixtures/seed-card-footprints.json', import.meta.url), 'utf8'));

function measuredSeedRectangles(schema) {
  const seed = JSON.parse(readFileSync(new URL(`../../knowledge-graph/${schema}-seed-data.json`, import.meta.url), 'utf8'));
  const { entities } = transformSeedData(seed);
  const dimensions = new Map(footprints.schemas[schema].map(({ uuid, ...size }) => [uuid, size]));
  assert.equal(dimensions.size, entities.length, 'Every seed card needs a real browser footprint');
  return entities.map((entity) => {
    const size = dimensions.get(entity.concept_uuid);
    assert.ok(size, `Missing footprint for ${entity.label}`);
    assert.ok(Number.isFinite(entity.position_x) && Number.isFinite(entity.position_y));
    return { label: entity.label, x: entity.position_x, y: entity.position_y, ...size };
  });
}

function overlappingCards(cards) {
  const overlaps = [];
  for (let i = 0; i < cards.length; i += 1) {
    for (let j = i + 1; j < cards.length; j += 1) {
      const a = cards[i];
      const b = cards[j];
      const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      // Ignore sub-hundredth-unit DOM/seed rounding, not visible card overlap.
      if (width > 0.01 && height > 0.01) overlaps.push({ labels: [a.label, b.label], width, height });
    }
  }
  return overlaps;
}

test('enriched Demand seed separates current measured card footprints', () => {
  assert.deepEqual(overlappingCards(measuredSeedRectangles('demand')), []);
});
