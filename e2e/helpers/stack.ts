import { expect } from '@wolffm/e2e-harness/playwright'
import type { APIRequestContext, Page } from '@playwright/test'
import { stackPort } from './ports'

/**
 * Shared plumbing for every spec that talks to the local dev stack
 * (scripts/dev-api.mjs, which playwright.config.ts starts).
 *
 * Each piece here was copy-pasted into many specs. They are not incidental
 * repetition: they encode one contract each — where the worker listens, how the
 * app is told who you are, what "the stack is up" means, how a board is opened
 * and how one is activated — and every copy is one more place to miss when any
 * of those change.
 */

/** The REAL worker on this run's DEV_API_PORT, behind the edge-router shim (see
 * scripts/dev-api.mjs). */
export const API = `http://127.0.0.1:${stackPort('DEV_API_PORT')}/task/api`

/**
 * Sign in as the dev stack's user, the way the host's mf-loader does: the app
 * reads these on boot. `tier` is the hadoku_user_type the host would stamp.
 *
 * `addInitScript`, not an `evaluate` after `goto` — the read happens during the
 * app's own boot, so seeding it afterwards is already too late. It runs again on
 * every navigation, reload included, and clears localStorage each time.
 */
export async function signIn(page: Page, tier = 'friend'): Promise<void> {
  await page.addInitScript(t => {
    localStorage.clear()
    localStorage.setItem('hadoku_session_id', 'dev-uid')
    localStorage.setItem('hadoku_user_type', t)
  }, tier)
}

/**
 * signIn, and send every task-api request as dev-stack user `userId` at
 * `tier` (dev-server.ts reads x-dev-as / x-dev-tier), so a spec gets a user
 * of its own instead of the one the whole run shares.
 */
export async function signInAs(page: Page, tier: string, userId: string): Promise<void> {
  await signIn(page, tier)
  // `**/task/api**`, not `**/task/api/**`: a task create posts to `/task/api`
  // itself, which the slash form misses — it then goes out unstamped, as the
  // shim's default user, and the task is never seen again on this user's board.
  await page.route('**/task/api**', route =>
    route.continue({
      headers: { ...route.request().headers(), 'x-dev-tier': tier, 'x-dev-as': userId }
    })
  )
}

/**
 * Go to the app, pick `boardId` from the board bar and, given `readyTaskId`,
 * wait for THAT task's card.
 *
 * Not `.task-app__item` first-visible: board selection persists, so `goto('/')`
 * lands on whatever board was last active, and the previous board's cards are
 * still on screen while the switch settles. A wait on any card can return
 * before this board has rendered at all. The task id is this board's own.
 */
export async function openBoard(page: Page, boardId: string, readyTaskId?: string): Promise<void> {
  await page.goto('/')
  await page.getByRole('button', { name: boardId, exact: true }).click()
  if (readyTaskId) {
    await page
      .locator(`.task-app__item[data-task-id="${readyTaskId}"]`)
      .waitFor({ state: 'visible', timeout: 15000 })
  }
}

/** signIn, then openBoard: the preamble of every spec that drives one board. */
export async function openBoardAsDevUser(
  page: Page,
  boardId: string,
  readyTaskId?: string
): Promise<void> {
  await signIn(page)
  await openBoard(page, boardId, readyTaskId)
}

export interface Lane {
  tag: string
  label: string
  order: number
  editableBy: 'user' | 'agent'
}

export interface AutomationBoardOptions {
  /** Which of the stack's /automation/presets to activate. Default `tenhands`. */
  preset?: string
  /** Activate exactly this schema instead of a fetched preset. */
  schema?: { schemaId: string; schemaVersion: number; lanes: unknown[] }
  /** Link the board to this repo before activating it. */
  repo?: string
  /** Request headers, for a spec that acts as a specific user key. */
  headers?: Record<string, string>
}

/**
 * Create board `id` and activate automation on it through the API — the
 * dryRun → echo-the-`digest` → commit handshake a human goes through, never a
 * D1 write behind the route's back. Returns the lanes it activated.
 *
 * A spec makes a board of its own because activation is permanent and the dev
 * stack's DB outlives a run. A board that is already automated (a re-run, or
 * parallel tests sharing one board) is left as it is. When parallel tests race
 * to activate the same board, the one that commits second gets 409
 * DIGEST_MISMATCH; re-applying the same lanes is allowed, so a fresh digest
 * settles it.
 */
export async function createAutomationBoard(
  request: APIRequestContext,
  id: string,
  opts: AutomationBoardOptions = {}
): Promise<Lane[]> {
  const headers = opts.headers
  const created = await request.post(`${API}/boards`, { headers, data: { id, name: id } })
  if (!created.ok()) {
    const listed = await (await request.get(`${API}/boards`, { headers })).json()
    const existing = (listed.boards as Array<{ id: string; mode?: string; lanes?: Lane[] }>).find(
      b => b.id === id
    )
    expect(
      existing,
      `board ${id} was neither created nor found: ${await created.text()}`
    ).toBeTruthy()
    if (existing?.mode === 'automation' && existing.lanes) return existing.lanes
  }

  if (opts.repo) {
    const linked = await request.post(`${API}/boards/${id}/repo`, {
      headers,
      data: { repo: opts.repo }
    })
    expect(linked.ok(), `repo link on ${id}: ${await linked.text()}`).toBe(true)
  }

  let input = opts.schema
  if (!input) {
    const presets = await (await request.get(`${API}/automation/presets`, { headers })).json()
    const name = opts.preset ?? 'tenhands'
    const preset = (presets.presets as NonNullable<AutomationBoardOptions['schema']>[]).find(
      p => p.schemaId === name
    )
    expect(preset, `preset ${name} on the dev stack`).toBeTruthy()
    input = preset && {
      schemaId: preset.schemaId,
      schemaVersion: preset.schemaVersion,
      lanes: preset.lanes
    }
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const dry = await request.post(`${API}/boards/${id}/activate-automation`, {
      headers,
      data: { ...input, dryRun: true }
    })
    expect(dry.ok(), `activation preview on ${id}: ${await dry.text()}`).toBe(true)
    const { preview } = (await dry.json()) as { preview: { digest: string } }
    const applied = await request.post(`${API}/boards/${id}/activate-automation`, {
      headers,
      data: { ...input, digest: preview.digest }
    })
    if (applied.ok()) return input?.lanes as Lane[]
    expect(applied.status(), await applied.text()).toBe(409)
  }
  throw new Error(`activate-automation on ${id} kept losing the digest race`)
}

/**
 * Is the local API stack up? playwright.config.ts starts it, so it normally
 * is; server-path specs still skip themselves when it isn't, and CI fails a
 * skip e2e.json's e2eSkipAllow does not name.
 *
 * `headers` is for the specs that must probe as a specific user key.
 */
export async function apiUp(
  request: APIRequestContext,
  headers?: Record<string, string>
): Promise<boolean> {
  try {
    return (await request.get(`${API}/automation/presets`, headers ? { headers } : {})).ok()
  } catch {
    return false
  }
}
