import type { Locator, Page } from '@playwright/test';

/** The wiki article editor of the open concept: the detail panel's one contenteditable. */
export function getWikiEditor(page: Page): Locator {
  return page.getByTestId('detail-panel').locator('[contenteditable="true"]').first();
}

/** Text with runs of whitespace collapsed, as the editor's text is compared. */
export function normalizeText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}
