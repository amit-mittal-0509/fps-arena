import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

/** Google sign-in: authorisation code flow with PKCE, then a signed session cookie. The client secret never leaves this file's process. */
export interface AuthConfig { clientId: string; clientSecret: string; allowedEmails: string[]; baseUrl: string }
export interface User { name: string; email: string; picture: string | null }
interface Flow { state: string; nonce: string; verifier: string }

const SESSION = 'afterhours_session', FLOW = 'afterhours_oauth', FLOW_PATH = '/api/auth/google';
const SESSION_S = 7 * 24 * 3600, FLOW_S = 600;

export function readConfig(env: Record<string, string | undefined>): { config: AuthConfig | null; missing: string[] } {
  const names = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_ALLOWED_EMAILS', 'APP_BASE_URL'], missing = names.filter(n => !env[n]?.trim());
  if (missing.length) return { config: null, missing };
  if (!/^https?:$/.test(URL.parse(env.APP_BASE_URL!.trim())?.protocol ?? '')) return { config: null, missing: ['APP_BASE_URL (must be a full http or https address)'] };
  return { missing, config: {
    clientId: env.GOOGLE_CLIENT_ID!.trim(), clientSecret: env.GOOGLE_CLIENT_SECRET!.trim(), baseUrl: env.APP_BASE_URL!.trim(),
    allowedEmails: env.GOOGLE_ALLOWED_EMAILS!.split(',').map(e => e.trim().toLowerCase()).filter(Boolean),
  } };
}

/** Returns a handler that answers /api/auth/* and resolves to false for every other request. */
export function createAuth(config: AuthConfig | null, fetcher: typeof fetch = fetch, log: (m: string) => void = console.warn) {
  const origin = config ? new URL(config.baseUrl).origin : '', redirectUri = `${origin}${FLOW_PATH}/callback`, allowed = new Set(config?.allowedEmails);
  const token = () => randomBytes(32).toString('base64url');

  // The purpose is part of the signature, so one kind of cookie can never be used as the other.
  const mac = (purpose: string, body: string) => createHmac('sha256', config!.clientSecret).update(`afterhours:${purpose}:${body}`).digest();
  function seal(purpose: string, data: object, seconds: number): string {
    const body = Buffer.from(JSON.stringify({ ...data, exp: Date.now() / 1000 + seconds })).toString('base64url');
    return `${body}.${mac(purpose, body).toString('base64url')}`;
  }
  function unseal<T>(purpose: string, value: string | undefined): T | null {
    const [body, sig] = value?.split('.') ?? []; if (!body || !sig) return null;
    const want = mac(purpose, body), got = Buffer.from(sig, 'base64url');
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    const data = JSON.parse(Buffer.from(body, 'base64url').toString()) as T & { exp: number };
    return data.exp > Date.now() / 1000 ? data : null;
  }
  const cookie = (name: string, value: string, path: string, seconds: number) => `${name}=${value}; Path=${path}; Max-Age=${seconds}; HttpOnly; SameSite=Lax${origin.startsWith('https:') ? '; Secure' : ''}`;
  const readCookie = (req: IncomingMessage, name: string) => req.headers.cookie?.split(';').map(c => c.trim()).find(c => c.startsWith(`${name}=`))?.slice(name.length + 1);

  function json(res: ServerResponse, status: number, body: object): void { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body)); }
  function redirect(res: ServerResponse, to: string, cookies: string[]): void { res.writeHead(302, { location: to, 'cache-control': 'no-store', 'set-cookie': cookies }).end(); }

  function currentUser(req: IncomingMessage): User | null {
    const u = unseal<User>('session', readCookie(req, SESSION));
    // Checked on every request, so taking an address off the list also ends its session.
    return u && allowed.has(u.email) ? { name: u.name, email: u.email, picture: u.picture } : null;
  }

  function begin(res: ServerResponse): void {
    const flow: Flow = { state: token(), nonce: token(), verifier: token() };
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: config!.clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile', prompt: 'select_account',
      state: flow.state, nonce: flow.nonce, code_challenge: createHash('sha256').update(flow.verifier).digest('base64url'), code_challenge_method: 'S256',
    }).toString();
    redirect(res, url.href, [cookie(FLOW, seal('flow', flow, FLOW_S), FLOW_PATH, FLOW_S)]);
  }

  async function identify(code: string, flow: Flow): Promise<User | null> {
    const res = await fetcher('https://oauth2.googleapis.com/token', {
      method: 'POST', signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({ code, client_id: config!.clientId, client_secret: config!.clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: flow.verifier }),
    });
    const body = await res.json() as Record<string, unknown>;
    if (!res.ok || typeof body.id_token !== 'string') throw new Error(`Google refused the code: ${String(body.error)} ${String(body.error_description ?? '')}`);
    // The token came straight from Google over TLS, so OpenID Connect allows trusting it without checking its signature.
    const c = JSON.parse(Buffer.from(body.id_token.split('.')[1] ?? '', 'base64url').toString()) as Record<string, unknown>;
    if (c.iss !== 'https://accounts.google.com' && c.iss !== 'accounts.google.com') throw new Error('ID token has the wrong issuer');
    if (c.aud !== config!.clientId) throw new Error('ID token is for another app');
    if (typeof c.exp !== 'number' || c.exp <= Date.now() / 1000) throw new Error('ID token has expired');
    if (c.nonce !== flow.nonce) throw new Error('ID token has the wrong nonce');
    const email = typeof c.email === 'string' ? c.email.toLowerCase() : '';
    if (c.email_verified !== true || !allowed.has(email)) return null;
    const picture = typeof c.picture === 'string' ? URL.parse(c.picture) : null;
    return { email, name: (typeof c.name === 'string' && c.name.trim() || email).slice(0, 80), picture: picture?.protocol === 'https:' && picture.hostname.endsWith('.googleusercontent.com') ? picture.href : null };
  }

  async function finish(req: IncomingMessage, res: ServerResponse, q: URLSearchParams): Promise<void> {
    const done = (result: string, ...cookies: string[]) => redirect(res, `${origin}/${result && `?auth=${result}`}`, [cookie(FLOW, '', FLOW_PATH, 0), ...cookies]);
    const flow = unseal<Flow>('flow', readCookie(req, FLOW)), code = q.get('code');
    if (!flow || q.get('state') !== flow.state) return done('failed');
    if (q.get('error') === 'access_denied') return done('cancelled');
    if (!code) return done('failed');
    try {
      const user = await identify(code, flow);
      return user ? done('', cookie(SESSION, seal('session', user, SESSION_S), '/', SESSION_S)) : done('denied');
    } catch (e) { log(`[auth] Sign-in failed. ${e instanceof Error ? e.message : String(e)}`); return done('failed'); }
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const url = URL.parse(req.url ?? '/', 'http://localhost'), route = `${req.method} ${url?.pathname}`;
    if (!url?.pathname.startsWith('/api/auth/')) return false;
    if (route === 'GET /api/auth/session') json(res, 200, { enabled: !!config, user: config ? currentUser(req) : null });
    else if (!config) json(res, 503, { error: 'Sign-in is not configured' });
    else if (route === `GET ${FLOW_PATH}`) begin(res);
    else if (route === `GET ${FLOW_PATH}/callback`) await finish(req, res, url.searchParams);
    else if (route === 'POST /api/auth/logout') {
      if (req.headers.origin !== origin) json(res, 403, { error: 'Wrong origin' });
      else { res.setHeader('set-cookie', cookie(SESSION, '', '/', 0)); json(res, 200, { user: null }); }
    } else json(res, 404, { error: 'Not found' });
    return true;
  };
}
