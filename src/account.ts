import { $ } from './ui/hud.ts';

interface User { name: string; email: string; picture: string | null }
const MESSAGES: Record<string, string> = {
  denied: 'That Google account is not on the allowed list. Try another one.', cancelled: 'Sign-in cancelled. Sign in to play.', failed: 'Sign-in did not work. Please try again.',
};
/** The GitHub Pages build (`npm run build:pages`) is open to everyone, because Pages has no server to sign in with. */
const OPEN = import.meta.env.MODE === 'pages';
let user: User | null = null;
/** Matches cannot start until this is true. */
export const canPlay = () => OPEN || user !== null;

/** Works out who is playing, then offers either the start button or the sign-in button. */
export async function initAccount(): Promise<void> {
  if (OPEN) { $('start').hidden = false; $('start').focus({ preventScroll: true }); return; }
  if (!location.protocol.startsWith('http')) { note('Sign-in is required and needs the game server. Run "npm run dev" and open the address it prints.'); return; }
  const url = new URL(location.href), result = url.searchParams.get('auth');
  if (result !== null) { url.searchParams.delete('auth'); history.replaceState(null, '', url); }
  $('sign-out').addEventListener('click', () => void signOut());
  try {
    const res = await fetch('/api/auth/session'); if (!res.ok) throw new Error(String(res.status));
    const session = await res.json() as { enabled: boolean; user: User | null };
    if (!session.enabled) { note('Sign-in is not set up on this server, so the game cannot start. See the server log.'); return; }
    render(session.user); if (result && !session.user) note(MESSAGES[result] ?? MESSAGES.failed!);
  } catch { note('Could not reach the sign-in server. Reload the page to try again.'); }
}
async function signOut(): Promise<void> {
  try { const res = await fetch('/api/auth/logout', { method: 'POST' }); if (!res.ok) throw new Error(String(res.status)); render(null); $('sign-in').focus(); }
  catch { note('Could not sign out. Please try again.'); }
}
function note(text: string): void { $('account-note').textContent = text; $('account-note').hidden = !text; }
function render(next: User | null): void {
  user = next; $('start').hidden = !user; $('sign-in').hidden = !!user; $('profile').hidden = !user; note(user ? '' : 'Sign in to play.');
  if (document.activeElement === document.body) $(user ? 'start' : 'sign-in').focus({ preventScroll: true });
  if (!user) return;
  $('user-name').textContent = user.name; $('profile').title = user.email;
  const initial = $('avatar-initial'), img = $<HTMLImageElement>('avatar');
  initial.textContent = [...user.name][0]?.toUpperCase() ?? '?';
  // The initial shows until the photo has loaded, and stays if it never does.
  img.hidden = true; initial.hidden = false;
  img.onload = () => { img.hidden = false; initial.hidden = true; };
  if (user.picture) img.src = user.picture; else img.removeAttribute('src');
}
