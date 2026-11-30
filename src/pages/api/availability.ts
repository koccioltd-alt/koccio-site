import type { APIRoute } from 'astro';
import { availability, getExperience, getTiers, DATE_RE } from '../../lib/booking';
import { json, envOf } from '../../lib/http';
export const prerender = false;

// GET /api/availability?exp=wine-tasting&date=2026-12-04
export const GET: APIRoute = async ({ url, locals }) => {
  const env = envOf(locals);
  const id = url.searchParams.get('exp') ?? '';
  const date = url.searchParams.get('date') ?? '';
  if (!DATE_RE.test(date)) return json({ error: 'bad_date' }, 400);
  const exp = await getExperience(env.DB, id);
  if (!exp) return json({ error: 'unknown_experience' }, 404);
  return json({ exp: exp.id, date, capacity: exp.capacity, tiers: (await getTiers(env.DB, exp.id)).map((t) => ({ id: t.id, price: t.price_cents / 100 })), ...(await availability(env.DB, exp, date)) });
};
