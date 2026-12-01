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
  const key = request.headers.get('x-admin-key');
  if (env.ADMIN_KEY && env.ADMIN_KEY.length >= 16 && key === env.ADMIN_KEY) return 'admin-key';
  return null;
}
