import { getEntityIds } from './graphRecords';

/**
 * Seed initial wikis as soon as the `entities` map holds an entity: immediately when it is
 * already populated, otherwise when its first key arrives. `seededRef.current` makes it one-shot.
 * Returns the observer cleanup, or undefined when seeding already ran.
 */
export function seedInitialWikisWhenPopulated(entitiesMap, seededRef, seedWikisIfEmpty) {
  const seedInitialWikis = () => {
    if (seededRef.current) return;
    const entityIds = getEntityIds(entitiesMap);
    if (entityIds.length === 0) return;
    seededRef.current = true;
    void seedWikisIfEmpty(entityIds, entitiesMap);
  };

  seedInitialWikis();
  if (seededRef.current) return undefined;

  entitiesMap.observe(seedInitialWikis);
  return () => entitiesMap.unobserve(seedInitialWikis);
}
