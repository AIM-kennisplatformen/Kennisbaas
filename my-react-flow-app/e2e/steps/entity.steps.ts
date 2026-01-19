import { expect } from '@playwright/test';
import { Given, When, Then } from '../fixtures/test';
import { getYjsEntity, expectEntityExists } from '../support/yjs-helpers';

/**
 * Entity-specific Step Definitions
 *
 * These steps handle entity data operations:
 * - Verifying entity properties in Y.js
 * - Checking entity types
 * - Future: editing entity fields
 */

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
  expect(entity!.type).toBe(entityType);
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
  expect(entity!.title).toBe(title);
});

Then('Y.js entity {string} should have type {string}', async ({ page }, entityId: string, entityType: string) => {
  const entity = await getYjsEntity(page, entityId);
  expect(entity).not.toBeNull();
  expect(entity!.type).toBe(entityType);
});

Then(
  'Y.js entity {string} should have field {string} with value {string}',
  async ({ page }, entityId: string, fieldName: string, expectedValue: string) => {
    const entity = await getYjsEntity(page, entityId);
    expect(entity).not.toBeNull();
    expect(String(entity![fieldName])).toBe(expectedValue);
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
