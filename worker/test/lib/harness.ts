/**
 * The shared half of every worker/test `*-verify.ts` harness: the pass/fail
 * tally, the constants every env binds, the in-memory KV mocks, and the
 * edge-authed request and MCP helpers that drive the REAL worker
 * (createTaskHandler) in-process.
 *
 * The KV mock also backs the dev stack (dev-server.ts, prefs-dev-server.ts).
 *
 * A harness imports what it needs and keeps only what is its own: its env,
 * its users, its sections. The output contract lives here once —
 * run-worker-verify.mjs reads the `  ✓ name` / `  ✗ name  detail` lines into
 * its JUnit report, and a harness exits non-zero on any ✗.
 */
import { join } from 'node:path'
import type { KeyRegistryRecord } from '@wolffm/worker-utils/identity'
import type { FakeD1 } from './d1-sqlite'

/** The X-Edge-Auth value every harness env binds as EDGE_AUTH_SECRET. */
export const EDGE_SECRET = 'test-edge-secret'
/** worker/migrations, for makeSqliteD1. Harnesses run from the repo root. */
export const MIGRATION = join(process.cwd(), 'worker/migrations')

// ---------------------------------------------------------------- tally

let pass = 0
let fail = 0

/** One `  ✓ name` or `  ✗ name  detail` line; a non-string detail is JSON. */
export function check(name: string, cond: boolean, detail: unknown = ''): void {
  if (cond) {
    pass++
    console.log(`  ✓ ${name}`)
  } else {
    fail++
    console.log(`  ✗ ${name}  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
}

export function section(title: string): void {
  console.log(`\n${title}`)
}

/** Print the tally; exit 1 if any check failed. */
export function summary(): void {
  console.log(`\n${pass} passed, ${fail} failed`)
  if (fail > 0) process.exit(1)
}

/** Run a harness's main, then its summary. A throw is a failed run. */
export function run(main: () => void | Promise<void>): void {
  Promise.resolve()
    .then(main)
    .then(summary)
    .catch(e => {
      console.error('HARNESS ERROR:', e)
      process.exit(1)
    })
}

// ---------------------------------------------------------------- KV mocks

/**
 * An in-memory KVNamespace: get (text or json), put, delete, list. `list`
 * honours `prefix`, because the identity registry scan is a prefix list and a
 * fake that ignored it would hand back every unrelated row in the store. Pass
 * a store to read or seed it from the harness.
 */
export function makeKV(store = new Map<string, string>()) {
  return {
    async get(key: string, type?: string) {
      const v = store.get(key)
      if (v === undefined) return null
      return type === 'json' ? JSON.parse(v) : v
    },
    async put(key: string, val: unknown) {
      store.set(key, typeof val === 'string' ? val : JSON.stringify(val))
    },
    async delete(key: string) {
      store.delete(key)
    },
    async list({ prefix }: { prefix?: string } = {}) {
      return {
        keys: [...store.keys()].filter(k => k.startsWith(prefix ?? '')).map(name => ({ name })),
        list_complete: true
      }
    }
  }
}

/**
 * The read-only key registry (SESSIONS_KV): `key:{rawKey}` → its record. It
 * lists as well as gets, because resolving a grantee by NAME (how sharing and
 * the automation runner find a user) scans the `key:` prefix. Rows are the
 * reader's view of worker-utils' one KeyRegistryRecord — Partial, as a row
 * written before a field existed is real — never a local copy of its shape.
 */
export function makeSessionsKV(entries: Record<string, Partial<KeyRegistryRecord>>) {
  const store = new Map<string, string>()
  for (const [rawKey, rec] of Object.entries(entries)) {
    store.set(`key:${rawKey}`, JSON.stringify(rec))
  }
  return {
    async get(key: string) {
      return store.get(key) ?? null
    },
    async list({ prefix }: { prefix: string } = { prefix: '' }) {
      return { keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })) }
    },
    async put() {},
    async delete() {}
  }
}

/**
 * The bindings every harness's worker gets — a fresh TASKS_KV, the D1 it is
 * handed and the edge secret — plus its own. Boards and tasks live in D1 only;
 * the old TASK_STORAGE flags are read by nothing.
 */
export function workerEnv(
  d1: unknown,
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return { TASKS_KV: makeKV(), DB: d1, EDGE_AUTH_SECRET: EDGE_SECRET, ...extra }
}

// ---------------------------------------------------------------- requests

/** The worker as a harness drives it: createTaskHandler()'s `request`. */
export interface TestApp {
  request(input: string, init: RequestInit, env?: unknown): Response | Promise<Response>
}

/** Who a request is from, as edge-router stamps it. Tier defaults to friend. */
export interface Identity {
  /** No key: a caller edge-router resolved no key for (X-User-Key unset). */
  key?: string
  /** No id: no X-User-Id is stamped. */
  id?: string | null
  tier?: string
}

/** The headers edge-router stamps on a resolved caller, plus JSON content. */
export function edgeHeaders(
  who: Identity,
  extra: Record<string, string> = {}
): Record<string, string> {
  return {
    'X-Edge-Auth': EDGE_SECRET,
    'X-Hadoku-Tier': who.tier ?? 'friend',
    ...(who.key ? { 'X-User-Key': who.key } : {}),
    ...(who.id ? { 'X-User-Id': who.id } : {}),
    'Content-Type': 'application/json',
    ...extra
  }
}

export interface ApiResponse<T> {
  status: number
  /** The parsed body, or null when it is not JSON. */
  json: T | null
  /** The raw body. */
  text: string
  etag: string | null
  headers: Headers
}

/** One edge-authed request to the worker. A Uint8Array body is sent raw, anything else as JSON. */
export async function edgeRequest<T = Record<string, unknown>>(
  app: TestApp,
  env: unknown,
  who: Identity,
  method: string,
  path: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {}
): Promise<ApiResponse<T>> {
  const raw = body instanceof Uint8Array
  const res = await app.request(
    'http://localhost' + path,
    {
      method,
      headers: edgeHeaders(who, {
        ...(raw ? { 'Content-Type': 'application/octet-stream' } : {}),
        ...extraHeaders
      }),
      body: raw
        ? (body as unknown as RequestInit['body'])
        : body !== undefined
          ? JSON.stringify(body)
          : undefined
    },
    env
  )
  const text = await res.text()
  let json: T | null = null
  try {
    json = JSON.parse(text) as T
  } catch {
    /* non-json */
  }
  return { status: res.status, json, text, etag: res.headers.get('ETag'), headers: res.headers }
}

/** What an MCP tools/call returns: the tool's content, structured and as text. */
export interface McpResult<S = Record<string, unknown>> {
  structuredContent?: S
  isError?: boolean
  content?: { type: string; text: string }[]
}

/**
 * Call one MCP tool (tools/call on /task/api/mcp) as `who`; its result, or {}
 * for a JSON-RPC error. A reply that is not JSON at all throws.
 */
export async function mcpCall<R = McpResult>(
  app: TestApp,
  env: unknown,
  who: Identity,
  tool: string,
  args: Record<string, unknown> = {}
): Promise<R> {
  const r = await edgeRequest<{ result?: R }>(app, env, who, 'POST', '/task/api/mcp', {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: tool, arguments: args }
  })
  if (r.json === null) throw new Error(`MCP ${tool}: non-JSON reply ${r.status}: ${r.text}`)
  return r.json.result ?? ({} as R)
}

/**
 * A harness that acts as one caller throughout: `req` and `mcp` with the app,
 * env and identity already bound.
 */
export function asCaller<B = Record<string, unknown>>(app: TestApp, env: unknown, who: Identity) {
  return {
    req: (method: string, path: string, body?: unknown) =>
      edgeRequest<B>(app, env, who, method, path, body),
    mcp: (tool: string, args: Record<string, unknown> = {}) => mcpCall<B>(app, env, who, tool, args)
  }
}

// ---------------------------------------------------------------- D1 reads

/** A task's PERSISTED tag, read out of SQLite rather than echoed by a response. */
export function storedTaskTag(d1: FakeD1, userId: string, taskId: string): string {
  const row = d1.__raw
    .prepare('SELECT tag FROM tasks WHERE user_id = ? AND id = ?')
    .get(userId, taskId) as { tag: string | null } | undefined
  return row?.tag ?? ''
}
