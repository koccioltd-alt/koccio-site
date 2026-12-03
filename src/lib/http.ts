import type { Env } from './booking';
export const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
export const envOf = (locals: any): Env => locals.runtime.env as Env;

/**
 * Accesso al backoffice. In produzione /admin e /api/admin sono dietro Cloudflare Access,
 * che aggiunge l'header con l'email verificata. L'header si accetta SOLO con TRUST_ACCESS=1,
 * da impostare dopo aver messo Access davanti a /admin e /api/admin: senza Access chiunque potrebbe falsificarlo.
 * ADMIN_KEY serve in locale o finché Access non è attivo.
 */
export function adminEmail(request: Request, env: Env): string | null {
  const allowed = (env.ADMIN_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const accessEmail = request.headers.get('cf-access-authenticated-user-email')?.toLowerCase();
  if (env.TRUST_ACCESS === '1' && accessEmail && allowed.includes(accessEmail)) return accessEmail;
  let key = (request.headers.get('x-admin-key') ?? '').trim();
  try { key = decodeURIComponent(key).trim(); } catch { /* chiave non codificata: si usa così com'è */ }
  const real = (env.ADMIN_KEY ?? '').trim();
  if (real.length >= 16 && key === real) return 'admin-key';
  return null;
}

/** Perché la chiave non basta, senza rivelarla: aiuta a capire un accesso negato. */
export function adminKeyHint(request: Request, env: Env) {
  const real = (env.ADMIN_KEY ?? '').trim();
  if (!real) return 'not_configured';
  if (real.length < 16) return 'configured_key_too_short';
  if (!(request.headers.get('x-admin-key') ?? '').trim()) return 'no_key_sent';
  return 'wrong_key';
}
