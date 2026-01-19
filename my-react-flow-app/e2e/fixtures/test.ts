import { test as base, createBdd } from 'playwright-bdd';
import { GraphPage } from './graph-page';

/**
 * Extended Playwright test fixtures for BDD testing.
 *
 * IMPORTANT: In playwright-bdd v8+, we must import `test` from 'playwright-bdd'
 * (not '@playwright/test') to ensure the BDD fixtures are included.
 *
 * Fixtures in Playwright are reusable test dependencies that are
 * lazily instantiated and automatically cleaned up. Think of them
 * as dependency injection for tests.
 *
 * We extend the base test with:
 * - `graphPage`: A page object for interacting with the React Flow graph
 */
export const test = base.extend<{
  graphPage: GraphPage;
}>({
  graphPage: async ({ page }, use) => {
    const graphPage = new GraphPage(page);
    await use(graphPage);
  },
});

/**
 * Create BDD bindings using our extended test.
 *
 * The `Given`, `When`, `Then` functions returned here are bound to
 * our custom fixtures, so step definitions can access `graphPage`.
 */
export const { Given, When, Then } = createBdd(test);
