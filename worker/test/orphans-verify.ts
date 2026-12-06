/**
 * GET /task/api/admin/orphans (#109): rows no route can reach, counted against
 * the REAL worker and a real sqlite D1.
 *
 *   - zero on a healthy database, including after the ordinary board delete,
 *     which removes a board's tasks in the same batch;
 *   - a task whose board row is gone is counted and named in the sample (the
 *     tasks table has no foreign key to boards, which is how prod got three);
 *   - a row owned by the 'public' sentinel is counted (#107);
 *   - admin only;
 *   - checkIntegrity (the host's daily cron) resolves on a clean database and
 *     throws, naming the orphans, on a dirty one — a throw is a failed job, which pages.
 *
 * Run via: pnpm run test:worker  (or `... orphans-verify`).
 */
import { checkIntegrity, createTaskHandler } from '../src/index'
import { makeSqliteD1, type FakeD1 } from './lib/d1-sqlite'
import { EDGE_SECRET, MIGRATION, check, section, makeKV, run } from './lib/harness'

const d1: FakeD1 = makeSqliteD1(MIGRATION)
const env = { TASKS_KV: makeKV(), DB: d1, EDGE_AUTH_SECRET: EDGE_SECRET } as Record<string, unknown>
const app = createTaskHandler()

interface Orphans {
  orphanTasks: number
  sample: Array<{ userId: string; boardId: string; taskId: string; createdAt: string }>
  sentinelRows: number
}

async function req(
  tier: string,
  userId: string,
  method: string,
  path: string,
  body?: unknown
): Promise<{ status: number; json: unknown }> {
  const res = await app.request(
    'http://localhost' + path,
    {
      method,
      headers: {
        'X-Edge-Auth': EDGE_SECRET,
        'X-Hadoku-Tier': tier,
        'X-User-Key': `key-${userId}`,
        'X-User-Id': userId,
        'Content-Type': 'application/json'
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    },
    env
  )
  return { status: res.status, json: await res.json() }
}

const orphans = async () =>
  (await req('admin', 'admin-uid', 'GET', '/task/api/admin/orphans')).json as Orphans

async function main() {
  section('1. A healthy database counts zero')
  const OWNER = 'owner-uid'
  for (const board of ['work', 'gone']) {
    const r = await req('friend', OWNER, 'POST', '/task/api/boards', { id: board, name: board })
    check(`create board ${board}`, r.status === 200, `status=${r.status}`)
  }
  for (const [board, id] of [
    ['work', 'kept'],
    ['gone', 'deleted-with-board']
  ]) {
    const r = await req('friend', OWNER, 'POST', '/task/api', { id, title: id, board })
    check(`create task ${id}`, r.status === 200, `status=${r.status}`)
  }
  let o = await orphans()
  check('no orphans', o.orphanTasks === 0 && o.sample.length === 0, JSON.stringify(o))
  check('no sentinel rows', o.sentinelRows === 0, JSON.stringify(o))

  const clean = await checkIntegrity(env)
  check('checkIntegrity resolves on a clean database', clean.orphanTasks === 0)

  section('2. The ordinary board delete leaves none behind')
  const del = await req('friend', OWNER, 'DELETE', '/task/api/boards/gone')
  check(
    'delete board → 200',
    del.status === 200,
    `status=${del.status} ${JSON.stringify(del.json)}`
  )
  o = await orphans()
  check('still no orphans', o.orphanTasks === 0, JSON.stringify(o))

  section('3. A board row deleted underneath its tasks is reported')
  await d1.prepare('DELETE FROM boards WHERE user_id = ? AND id = ?').bind(OWNER, 'work').run()
  o = await orphans()
  check('one orphan counted', o.orphanTasks === 1, JSON.stringify(o))
  check(
    'and named, so it can be acted on',
    o.sample.length === 1 &&
      o.sample[0].userId === OWNER &&
      o.sample[0].boardId === 'work' &&
      o.sample[0].taskId === 'kept' &&
      typeof o.sample[0].createdAt === 'string',
    JSON.stringify(o.sample)
  )

  const thrown = await checkIntegrity(env).then(
    () => null,
    (e: Error) => e.message
  )
  check(
    'checkIntegrity throws, naming the orphan',
    thrown !== null &&
      thrown.includes('1 task(s) with no board') &&
      thrown.includes('owner-uid/work/kept'),
    String(thrown)
  )

  section("4. A row owned by the 'public' sentinel is reported")
  await d1
    .prepare('INSERT INTO board_meta (user_id, version, updated_at) VALUES (?, 1, ?)')
    .bind('public', new Date().toISOString())
    .run()
  o = await orphans()
  check('one sentinel row counted', o.sentinelRows === 1, JSON.stringify(o))

  await d1.prepare("DELETE FROM tasks WHERE id = 'kept'").bind().run()
  const sentinelOnly = await checkIntegrity(env).then(
    () => null,
    (e: Error) => e.message
  )
  check(
    'checkIntegrity throws on a sentinel row alone',
    sentinelOnly !== null && sentinelOnly.includes("1 row(s) owned by 'public'"),
    String(sentinelOnly)
  )
  check(
    'checkIntegrity throws with no DB binding',
    (
      await checkIntegrity({}).then(
        () => '',
        (e: Error) => e.message
      )
    ).includes('no DB binding')
  )

  section('5. Admin only')
  // Every tier below admin is refused; admin is the one tier admitted (sections 1-4 run as
  // admin). Derived from the full ladder so a new tier is tested without anyone remembering to.
  const LADDER = ['public', 'guest', 'member', 'friend', 'service', 'wife', 'admin'] as const
  for (const tier of LADDER.filter(t => t !== 'admin')) {
    const r = await req(tier, `${tier}-uid`, 'GET', '/task/api/admin/orphans')
    check(`${tier} → 403`, r.status === 403, `status=${r.status}`)
  }
}

run(main)
