/**
 * Who the throttle bounds (throttle.ts throttleTierOf): anonymous callers and
 * guests at the public ceiling, `service` at its own, and humans the operator
 * knows (member and up — a member is verified) not at all.
 *
 * Run via: pnpm run test:worker  (or `... throttle-tier-verify`).
 */
import { throttleTierOf } from '../src/throttle'
import { check, summary } from './lib/harness'

function tierOf(label: string, userType: string, want: string | null) {
  const got = throttleTierOf({ userType })
  check(label, got === want, `got ${String(got)} (want ${String(want)})`)
}

tierOf('public', 'public', 'public')
tierOf('a guest', 'guest', 'public')
tierOf('a member', 'member', null)
tierOf('friend', 'friend', null)
tierOf('service', 'service', 'service')
tierOf('wife', 'wife', null)
tierOf('admin', 'admin', null)
tierOf('an unknown tier ranks as public', 'stranger', 'public')

summary()
