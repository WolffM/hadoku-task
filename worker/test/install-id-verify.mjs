/**
 * scripts/install-id.mjs: a keyed script on this machine sends its
 * installation id (`$XDG_CONFIG_HOME/hadoku/install-id`) as X-Hadoku-Install
 * beside X-User-Key, and sends nothing extra when there is no valid id.
 *
 *   - the id is read, trimmed, and cached for the process
 *   - no file / empty / not 32 lowercase hex sends nothing, and creates nothing
 *   - scripts/reactivate-from-preset.mjs, run for real against a loopback
 *     stand-in for the edge, sends both headers on every request
 *
 * Plain node: it spawns the script as its own process.
 * Run: node scripts/run-worker-verify.mjs install-id-verify
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installHeaders, keyHeaders, resetInstallHeaders } from '../../scripts/install-id.mjs'

const ID = '0123456789abcdef0123456789abcdef'
const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../scripts/reactivate-from-preset.mjs'
)

let pass = 0
let fail = 0
function check(name, cond, detail = '') {
  if (cond) {
    pass++
    console.log(`  ✓ ${name}`)
  } else {
    fail++
    console.log(`  ✗ ${name}  ${detail}`)
  }
}

const dirs = []
/** A config home holding `content` as the install id (none when null). */
function machine(content) {
  const config = mkdtempSync(join(tmpdir(), 'install-id-'))
  dirs.push(config)
  process.env.XDG_CONFIG_HOME = config
  resetInstallHeaders()
  if (content !== null) {
    mkdirSync(join(config, 'hadoku'))
    writeFileSync(join(config, 'hadoku', 'install-id'), content)
  }
  return config
}

try {
  const config = machine(`${ID}\n`)
  check(
    'reads the id, trimmed',
    installHeaders()['X-Hadoku-Install'] === ID,
    JSON.stringify(installHeaders())
  )
  writeFileSync(join(config, 'hadoku', 'install-id'), 'f'.repeat(32))
  const both = keyHeaders('k')
  check(
    'reads it once per process, beside the key',
    both['X-User-Key'] === 'k' && both['X-Hadoku-Install'] === ID,
    JSON.stringify(both)
  )

  for (const [label, content] of [
    ['no file', null],
    ['an empty file', ''],
    ['not an id', 'not-an-id'],
    ['uppercase hex', ID.toUpperCase()],
    ['31 characters', ID.slice(0, 31)]
  ]) {
    const home = machine(content)
    const sent = keyHeaders('k')
    check(
      `sends nothing extra with ${label}`,
      JSON.stringify(sent) === JSON.stringify({ 'X-User-Key': 'k' }),
      JSON.stringify(sent)
    )
    if (content === null) {
      check('never creates the id file', !existsSync(join(home, 'hadoku')))
    }
  }

  // The script, as its own process, against a loopback edge that has no presets.
  const seen = []
  const server = createServer((req, res) => {
    seen.push({
      url: req.url,
      key: req.headers['x-user-key'],
      install: req.headers['x-hadoku-install']
    })
    res.setHeader('Content-Type', 'application/json')
    res.end(req.url === '/session/whoami' ? '{"tier":"admin"}' : '{"presets":[]}')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const scriptConfig = machine(ID)
  const code = await new Promise(resolve => {
    const child = spawn(process.execPath, [SCRIPT, 'board-1'], {
      env: {
        ...process.env,
        XDG_CONFIG_HOME: scriptConfig,
        HADOKU_USER_KEY: 'owner-key',
        HADOKU_BASE: `http://127.0.0.1:${port}/task/api`
      },
      stdio: 'ignore'
    })
    child.on('exit', resolve)
  })
  server.close()
  check(
    'reactivate-from-preset ran to its "no presets" stop',
    code === 1 && seen.length === 2,
    `exit ${code}, ${seen.length} requests`
  )
  check(
    'reactivate-from-preset sends the key and the id on every request',
    seen.length > 0 && seen.every(r => r.key === 'owner-key' && r.install === ID),
    JSON.stringify(seen)
  )
} finally {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
