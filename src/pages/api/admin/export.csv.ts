import type { APIRoute } from 'astro';
import { envOf, adminEmail } from '../../../lib/http';
export const prerender = false;
// GET /api/admin/export.csv?from=&to= → export delle prenotazioni
export const GET: APIRoute = async ({ request, url, locals }) => {
  const env = envOf(locals);
  if (!adminEmail(request, env)) return new Response('unauthorized', { status: 401 });
  const from = url.searchParams.get('from') ?? '2000-01-01', to = url.searchParams.get('to') ?? '2999-12-31';
  const rows = (await env.DB.prepare('SELECT date, time, experience_id, people, name, email, phone, status, source, amount_cents, created_at FROM bookings WHERE date BETWEEN ? AND ? ORDER BY date, time').bind(from, to).all()).results as any[];
  const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n;]/.test(s) || /^[=+\-@]/.test(s) ? '"' + s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""') + '"' : s; };
  const head = ['date', 'time', 'experience', 'people', 'name', 'email', 'phone', 'status', 'source', 'amount_eur', 'created_at'];
  const body = rows.map((r) => [r.date, r.time, r.experience_id, r.people, r.name, r.email, r.phone, r.status, r.source, (r.amount_cents / 100).toFixed(2), r.created_at].map(esc).join(','));
  return new Response([head.join(','), ...body].join('\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="koccio-prenotazioni.csv"' } });
};
