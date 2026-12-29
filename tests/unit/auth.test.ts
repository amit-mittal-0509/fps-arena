import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createAuth, readConfig, type AuthConfig } from '../../server/auth.ts';

const config: AuthConfig = { clientId: 'cid', clientSecret: 'shh', allowedEmails: ['ann@example.com'], baseUrl: 'http://localhost:5173/' };
let server: Server, base: string, handler: ReturnType<typeof createAuth>, sent: URLSearchParams | null, claims: Record<string, unknown>, logs: string[], refuse: boolean;
const google = (async (_u: unknown, init: RequestInit) => { sent = init.body as URLSearchParams; return refuse ? Response.json({ error: 'invalid_client' }, { status: 401 }) : Response.json({ id_token: `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s` }); }) as typeof fetch;

beforeAll(async () => { server = createServer(async (q, s) => { if (!await handler(q, s)) s.writeHead(418).end(); }); await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => { server.close(); });
beforeEach(() => { sent = null; logs = []; refuse = false; claims = { iss: 'https://accounts.google.com', aud: 'cid', exp: Date.now() / 1000 + 60, email: 'Ann@Example.com', email_verified: true, name: 'Ann', picture: 'https://lh3.googleusercontent.com/a/x' }; handler = createAuth(config, google, m => logs.push(m)); });

const get = (path: string, cookie = '') => fetch(base + path, { redirect: 'manual', headers: { cookie } });
const cookieOf = (r: Response, name: string) => r.headers.getSetCookie().find(c => c.startsWith(name))?.split(';')[0] ?? '';
async function begin() { const r = await get('/api/auth/google'), to = new URL(r.headers.get('location')!); claims.nonce ??= to.searchParams.get('nonce'); return { r, to, flow: cookieOf(r, 'afterhours_oauth'), state: to.searchParams.get('state')! }; }
async function signIn() { const { flow, state } = await begin(), r = await get(`/api/auth/google/callback?code=abc&state=${state}`, flow); return { r, to: r.headers.get('location'), session: cookieOf(r, 'afterhours_session') }; }
const user = async (cookie: string) => (await (await get('/api/auth/session', cookie)).json()).user;

test('sends the browser to Google with the registered redirect address and never the secret', async () => {
  const { r, to } = await begin(); expect(r.status).toBe(302); expect(to.origin).toBe('https://accounts.google.com');
  expect(to.searchParams.get('redirect_uri')).toBe('http://localhost:5173/api/auth/google/callback'); expect(to.href).not.toContain('shh');
  expect(r.headers.getSetCookie()[0]).toMatch(/HttpOnly; SameSite=Lax$/);
});
test('an allowed account gets a session; the code exchange proves PKCE', async () => {
  const { to: auth, flow, state } = await begin(), r = await get(`/api/auth/google/callback?code=abc&state=${state}`, flow);
  expect(r.headers.get('location')).toBe('http://localhost:5173/');
  expect(createHash('sha256').update(sent!.get('code_verifier')!).digest('base64url')).toBe(auth.searchParams.get('code_challenge'));
  expect(await user(cookieOf(r, 'afterhours_session'))).toEqual({ name: 'Ann', email: 'ann@example.com', picture: 'https://lh3.googleusercontent.com/a/x' });
});
test.each<[string, Record<string, unknown>, string]>([
  ['an account off the list', { email: 'eve@example.com' }, 'denied'], ['an unverified address', { email_verified: false }, 'denied'], ['another app\'s token', { aud: 'other' }, 'failed'],
  ['a wrong issuer', { iss: 'https://evil.example' }, 'failed'], ['an expired token', { exp: 1 }, 'failed'], ['a replayed token', { nonce: 'old' }, 'failed'],
])('refuses %s', async (_n, change, result) => { Object.assign(claims, change); const s = await signIn(); expect(s.to).toBe(`http://localhost:5173/?auth=${result}`); expect(s.session).toBe(''); });
test('refuses a forged state or a missing flow cookie without contacting Google', async () => {
  const { flow, state } = await begin();
  for (const [q, c] of [['code=a&state=wrong', flow], [`code=a&state=${state}`, ''], ['code=a', flow]] as const) expect((await get(`/api/auth/google/callback?${q}`, c)).headers.get('location')).toContain('auth=failed');
  expect(sent).toBeNull();
});
test('reports cancelling, and logs Google errors without the secret', async () => {
  const { flow, state } = await begin(); expect((await get(`/api/auth/google/callback?error=access_denied&state=${state}`, flow)).headers.get('location')).toContain('auth=cancelled');
  refuse = true; expect((await signIn()).to).toContain('auth=failed'); expect(logs.join()).toContain('invalid_client'); expect(logs.join()).not.toContain('shh');
});
test('tampered, borrowed or malformed cookies are not sessions', async () => {
  const { session } = await signIn(), { flow } = await begin(), sig = session.split('.')[1];
  const forged = Buffer.from(JSON.stringify({ email: 'ann@example.com', name: 'x', exp: 9e9 })).toString('base64url');
  for (const c of [`afterhours_session=${forged}.${sig}`, flow.replace('afterhours_oauth', 'afterhours_session'), 'afterhours_session=x', 'afterhours_session=.', '']) expect(await user(c)).toBeNull();
});
test('removing an address from the list ends its session', async () => {
  const { session } = await signIn(); expect(await user(session)).not.toBeNull(); handler = createAuth({ ...config, allowedEmails: [] }, google); expect(await user(session)).toBeNull();
});
test('a photo from any other host is dropped', async () => { claims.picture = 'https://evil.example/a.png'; expect((await user((await signIn()).session)).picture).toBeNull(); });
test('sign-out needs a same-origin POST', async () => {
  const post = (origin: string) => fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { origin } });
  expect((await post('https://evil.example')).status).toBe(403); const r = await post('http://localhost:5173'); expect(r.status).toBe(200); expect(r.headers.getSetCookie()[0]).toContain('afterhours_session=; Path=/; Max-Age=0');
});
test('missing settings turn sign-in off; https adds Secure; other paths pass through', async () => {
  expect(readConfig({ GOOGLE_CLIENT_ID: 'a', APP_BASE_URL: 'x' }).missing).toEqual(['GOOGLE_CLIENT_SECRET', 'GOOGLE_ALLOWED_EMAILS']);
  expect(readConfig({ GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b', GOOGLE_ALLOWED_EMAILS: ' A@x.com , b@x.com,', APP_BASE_URL: 'http://localhost:5173' }).config?.allowedEmails).toEqual(['a@x.com', 'b@x.com']);
  expect((await get('/')).status).toBe(418); handler = createAuth({ ...config, baseUrl: 'https://game.example' }); expect((await get('/api/auth/google')).headers.getSetCookie()[0]).toContain('; Secure');
  handler = createAuth(null); expect(await (await get('/api/auth/session')).json()).toEqual({ enabled: false, user: null }); expect((await get('/api/auth/google')).status).toBe(503);
});
