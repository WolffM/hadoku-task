import { test, expect } from '@wolffm/e2e-harness/playwright'
import type { Page, Route } from '@playwright/test'

/**
 * The settings popout's Log out: the last row of the Account tab, for anyone
 * signed in. It posts hadoku_site's `POST /session/logout` (which ends the
 * session and clears the cookie), forgets the page's stored session and goes
 * to the front page. A guest or member with no passkey cannot sign back in, so
 * for them it asks once more.
 */

const APP_HEADER = 'h1.app-header__title'

async function mockWhoami(
  page: Page,
  identity: { userType: string; name: string | null; passkeys?: number }
) {
  await page.route('**/session/whoami', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ valid: identity.userType !== 'public', ...identity })
    })
  )
}

/** Answer the logout with `status`, counting the calls and the session id each sent. */
async function mockLogout(page: Page, status = 200) {
  const posts: (string | null)[] = []
  await page.route('**/session/logout', (route: Route) => {
    posts.push(route.request().headers()['x-session-id'] ?? null)
    return route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(status === 200 ? { ok: true, ended: 1 } : { error: 'no' })
    })
  })
  return posts
}

async function openAccount(page: Page) {
  await page.goto('/board')
  await page.waitForSelector(APP_HEADER, { timeout: 10000 })
  await page.evaluate(() => {
    localStorage.setItem('hadoku_session_id', 'sess-1')
    localStorage.setItem('hadoku_user_type', 'friend')
  })
  await page.getByRole('button', { name: 'User settings' }).click()
  const panel = page.locator('.settings-popout__panel')
  await expect(panel).toBeVisible()
  await panel.getByRole('tab', { name: 'Account' }).click()
  return panel
}

const stored = (page: Page) =>
  page.evaluate(() => ({
    session: localStorage.getItem('hadoku_session_id'),
    userType: localStorage.getItem('hadoku_user_type')
  }))

test.describe('settings popout: log out', () => {
  test('is the last row, and there is no Switch key', async ({ page }) => {
    await mockWhoami(page, { userType: 'friend', name: 'alice', passkeys: 1 })
    const panel = await openAccount(page)
    const logOut = panel.getByRole('button', { name: 'Log out' })
    await expect(logOut).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Switch key' })).toHaveCount(0)
    await expect(panel.getByRole('button', { name: 'Sign in' })).toHaveCount(0)
    const last = panel.locator('section').last()
    await expect(last.getByRole('button', { name: 'Log out' })).toBeVisible()
  })

  test('ends the session, forgets it, and goes to the front page', async ({ page }) => {
    await mockWhoami(page, { userType: 'friend', name: 'alice', passkeys: 1 })
    const posts = await mockLogout(page)
    const panel = await openAccount(page)
    await panel.getByRole('button', { name: 'Log out' }).click()
    await page.waitForURL(url => new URL(url).pathname === '/')
    expect(posts).toEqual(['sess-1'])
    expect(await stored(page)).toEqual({ session: null, userType: null })
  })

  test('a refusal says so and leaves the person signed in', async ({ page }) => {
    await mockWhoami(page, { userType: 'friend', name: 'alice', passkeys: 1 })
    await mockLogout(page, 500)
    const panel = await openAccount(page)
    await panel.getByRole('button', { name: 'Log out' }).click()
    await expect(panel.getByRole('alert')).toHaveText('Not logged out')
    await expect(panel.getByRole('button', { name: 'Log out' })).toBeEnabled()
    expect(new URL(page.url()).pathname).toBe('/board')
    expect(await stored(page)).toEqual({ session: 'sess-1', userType: 'friend' })
  })

  test('a guest with no passkey is asked once more, and Stay keeps them', async ({ page }) => {
    await mockWhoami(page, { userType: 'guest', name: 'guest-123', passkeys: 0 })
    const posts = await mockLogout(page)
    const panel = await openAccount(page)
    await panel.getByRole('button', { name: 'Log out' }).click()
    await expect(
      panel.getByText('No passkey saved: this account cannot sign back in.')
    ).toBeVisible()
    expect(posts).toEqual([])

    await panel.getByRole('button', { name: 'Stay' }).click()
    await expect(panel.getByRole('button', { name: 'Log out anyway' })).toHaveCount(0)
    expect(posts).toEqual([])

    await panel.getByRole('button', { name: 'Log out' }).click()
    await panel.getByRole('button', { name: 'Log out anyway' }).click()
    await page.waitForURL(url => new URL(url).pathname === '/')
    expect(posts).toHaveLength(1)
  })

  test('a member with a passkey logs out in one click', async ({ page }) => {
    await mockWhoami(page, { userType: 'member', name: 'bob', passkeys: 1 })
    const posts = await mockLogout(page)
    const panel = await openAccount(page)
    await panel.getByRole('button', { name: 'Log out' }).click()
    await page.waitForURL(url => new URL(url).pathname === '/')
    expect(posts).toHaveLength(1)
  })

  test('someone signed out gets Sign in, not Log out', async ({ page }) => {
    await mockWhoami(page, { userType: 'public', name: null })
    const panel = await openAccount(page)
    await expect(panel.getByRole('button', { name: 'Sign in' })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Log out' })).toHaveCount(0)
  })
})
