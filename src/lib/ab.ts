// Test A/B della pagina regalo: chi arriva su /gift da un annuncio Meta vede, a metà, la pagina attuale (A)
// o quella guidata con la busta (B, servita da /gift-guided ma con l'indirizzo /gift).
// Niente cookie: la variante si calcola da IP + browser (con un'impronta che non si salva da nessuna parte),
// così la stessa persona rivede la stessa pagina. Il resto del traffico vede sempre A.
export const AB_PATH = '/gift';
export const AB_B_PATH = '/gift-guided';
const SALT = 'koccio-gift-ab-2026-12';

/** Stessa regola della pagina (statistiche): visita da annuncio Meta. */
export function fromMeta(q: URLSearchParams) {
  return q.has('fbclid') || /facebook|^fb|^ig|instagram|meta/i.test(q.get('utm_source') ?? '');
}

// 7/12/2026: test A/B chiuso su richiesta di Giovanni, /gift mostra a tutti la pagina con la busta (B).
// ?v=a resta per rivedere la pagina vecchia.
export async function giftVariant(_request: Request, url: URL): Promise<'a' | 'b' | null> {
  return url.searchParams.get('v') === 'a' ? 'a' : 'b';
}

/** Risposta per GET /gift: la pagina statica della variante, mai in cache (cambia da visitatore a visitatore). */
export async function serveGift(request: Request, env: { ASSETS: { fetch: (r: Request) => Promise<Response> } }) {
  const url = new URL(request.url);
  const v = await giftVariant(request, url).catch(() => null);
  const target = new URL(v === 'b' ? AB_B_PATH : AB_PATH, url.origin);
  const res = await env.ASSETS.fetch(new Request(target, { method: request.method, headers: request.headers }));
  const out = new Response(res.body, res);
  out.headers.set('cache-control', 'private, no-store');
  out.headers.delete('etag');
  if (v) out.headers.set('x-koccio-ab', v);
  return out;
}
