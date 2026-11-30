import type { APIRoute } from 'astro';
import { json, envOf } from '../../lib/http';
import { maltaNow } from '../../lib/booking';
export const prerender = false;

// GET /api/hours: orari settimanali + prossime chiusure del locale (per aggiornare il sito senza rifare il deploy)
export const GET: APIRoute = async ({ locals }) => {
  const env = envOf(locals);
  const hours = (await env.DB.prepare('SELECT dow, opens, closes, closed FROM hours ORDER BY dow').all()).results;
  const closures = (await env.DB.prepare("SELECT date, reason FROM closures WHERE experience_id = '*' AND date >= ? ORDER BY date LIMIT 30").bind(maltaNow().date).all()).results;
  return new Response(JSON.stringify({ hours, closures }), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=60' } });
};
