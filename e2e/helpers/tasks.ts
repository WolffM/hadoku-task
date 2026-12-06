import { expect } from '@wolffm/e2e-harness/playwright'
import type { Page } from '@playwright/test'

/**
 * Task helpers for specs that drive the board UI and read back what the app
 * persisted. The storage layout (one `{userType}-{sessionId}-{boardId}-tasks`
 * blob per board) lives here once, so a layout change is one edit.
 */

/** Every task the app has persisted, across all `*-tasks` localStorage blobs. */
export async function readStoredTasks<T = Record<string, unknown>>(page: Page): Promise<T[]> {
  return page.evaluate(() => {
    const out: unknown[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key || !key.endsWith('-tasks')) continue
      try {
        const blob = JSON.parse(localStorage.getItem(key) || '{}')
        if (Array.isArray(blob.tasks)) out.push(...blob.tasks)
      } catch {
        /* a corrupt blob holds no tasks to read */
      }
    }
    return out
  }) as Promise<T[]>
}

/**
 * Type a task and wait for its card. `input` may carry #tags, which the parser
 * strips off the title — so the card is matched on the title alone.
 */
export async function addTask(page: Page, input: string): Promise<void> {
  const field = page.locator('.task-app__input')
  await field.fill(input)
  await field.press('Enter')
  const title = input.replace(/#\S+/g, '').trim()
  await expect(page.locator('.task-app__item', { hasText: title })).toBeVisible()
}

/**
 * The first card whose text includes `title`. `:not(.drag-image)`: a drag image
 * is a full clone of a card parked on `document.body`, so a leaked one would be
 * a second match with no layout.
 */
export const card = (page: Page, title: string) =>
  page.locator('.task-app__item:not(.drag-image)', { hasText: title }).first()
