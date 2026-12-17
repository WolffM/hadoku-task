/**
 * `@wolffm/e2e-harness/prefs-api` is hadoku_site's real prefs-api worker,
 * bundled to one .js file; the package ships no declaration for it. This is
 * the only part of it the dev stack touches: the Worker `fetch` entrypoint.
 */
declare module '@wolffm/e2e-harness/prefs-api' {
  const worker: {
    fetch(request: Request, env: never, ctx?: unknown): Promise<Response>
  }
  export default worker
}
