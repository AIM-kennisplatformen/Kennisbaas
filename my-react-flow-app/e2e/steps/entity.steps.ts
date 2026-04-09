import { expect } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import {
  expectEntityExists,
  getEntityLabel,
  getEntityPosition,
  getYjsEntity,
  getYjsEntityByLabel,
  type YjsEntity,
} from '../support/yjs-helpers';

/**
 * Entity-specific Step Definitions
 *
 * These steps handle entity data operations:
 * - Verifying entity properties in Y.js
 * - Checking entity types
 * - Future: editing entity fields
 */

function getComparableEntityFieldValue(entity: YjsEntity, fieldName: string): unknown {
  switch (fieldName) {
    case 'title':
    case 'label':
      return getEntityLabel(entity);
    case 'type':
    case 'type_name':
      return entity.type_name;
    case 'id':
    case 'concept_uuid':
      return entity.concept_uuid;
    case 'position.x':
    case 'position_x':
      return getEntityPosition(entity)?.x ?? null;
    case 'position.y':
    case 'position_y':
      return getEntityPosition(entity)?.y ?? null;
    default:
      return entity[fieldName];
  }
}

// ─────────────────────────────────────────────────
// Given steps (preconditions)
// ─────────────────────────────────────────────────

Given('entity {string} exists in Y.js', async ({ page }, entityId: string) => {
  const entity = await getYjsEntity(page, entityId);
  expect(entity).not.toBeNull();
});

Given('entity {string} has type {string}', async ({ page }, entityId: string, entityType: string) => {
  const entity = await getYjsEntity(page, entityId);
  expect(entity).not.toBeNull();
  expect(entity!.type_name).toBe(entityType);
});

// ─────────────────────────────────────────────────
// Then steps (assertions)
// ─────────────────────────────────────────────────

Then('Y.js should have entity {string}', async ({ page }, entityId: string) => {
  await expectEntityExists(page, entityId);
});

Then('Y.js entity {string} should have title {string}', async ({ page }, entityId: string, title: string) => {
  const entity = await getYjsEntity(page, entityId);
  expect(entity).not.toBeNull();
  expect(getEntityLabel(entity!)).toBe(title);
});

Then('Y.js entity {string} should have type {string}', async ({ page }, entityId: string, entityType: string) => {
  const entity = await getYjsEntity(page, entityId);
  expect(entity).not.toBeNull();
  expect(entity!.type_name).toBe(entityType);
});

Then(
  'Y.js entity {string} should have field {string} with value {string}',
  async ({ page }, entityId: string, fieldName: string, expectedValue: string) => {
    const entity = await getYjsEntity(page, entityId);
    expect(entity).not.toBeNull();
    expect(String(getComparableEntityFieldValue(entity!, fieldName))).toBe(expectedValue);
  }
);

Then('Y.js entities map should not be empty', async ({ page }) => {
  const count = await page.evaluate(() => {
    // @ts-expect-error - window.ydoc is exposed by the app
    if (!window.ydoc) return 0;
    // @ts-expect-error - accessing Y.js API
    return window.ydoc.getMap('entities').size;
  });
  expect(count).toBeGreaterThan(0);
});

// ─────────────────────────────────────────────────
// Title-based steps (lookup by name instead of ID)
// ─────────────────────────────────────────────────

Then('Y.js should have node titled {string}', async ({ page }, title: string) => {
  const entity = await getYjsEntityByLabel(page, title);
  expect(entity).not.toBeNull();
});

Then('Y.js node titled {string} should have type {string}', async ({ page }, title: string, entityType: string) => {
  const entity = await getYjsEntityByLabel(page, title);
  expect(entity).not.toBeNull();
  expect(entity!.type_name).toBe(entityType);
});

Then(
  'Y.js node titled {string} should have field {string} with value {string}',
  async ({ page }, title: string, fieldName: string, expectedValue: string) => {
    const entity = await getYjsEntityByLabel(page, title);
    expect(entity).not.toBeNull();
    expect(String(getComparableEntityFieldValue(entity!, fieldName))).toBe(expectedValue);
  }
);
