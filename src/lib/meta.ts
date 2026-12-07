// Meta Conversions API: l'acquisto arriva a Meta dal server (webhook Stripe), anche se il browser blocca il pixel.
// Solo per chi ha accettato i cookie di marketing: il pixel crea il cookie _fbp solo dopo il consenso (vedi Base.astro),
// quindi senza _fbp non mandiamo niente. Stesso event_id del pixel del browser ("gift-<id>"), così Meta non conta due volte.

export type MetaEnv = { META_PIXEL_ID?: string; META_CAPI_TOKEN?: string; META_TEST_EVENT_CODE?: string };

function cookie(header: string, name: string) {
  const m = header.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : '';
}

/** Dati di attribuzione da salvare nei metadata di Stripe. null = nessun consenso (niente _fbp). */
export function metaCtx(request: Request): Record<string, string> | null {
  const h = request.headers.get('cookie') ?? '';
  const fbp = cookie(h, '_fbp');
  if (!fbp) return null;
  return {
    fbp: fbp.slice(0, 200),
    fbc: cookie(h, '_fbc').slice(0, 300),
    ip: (request.headers.get('cf-connecting-ip') ?? '').slice(0, 60),
    ua: (request.headers.get('user-agent') ?? '').slice(0, 400),
    url: (request.headers.get('referer') ?? '').split('#')[0].slice(0, 400),
  };
}

/** Le chiavi dei metadata Stripe (prefisso meta_) da aggiungere alla Checkout Session */
export function metaStripeFields(ctx: Record<string, string> | null): Record<string, string> {
  if (!ctx) return {};
  const out: Record<string, string> = { 'metadata[meta_c]': '1' };
  for (const [k, v] of Object.entries(ctx)) if (v) out[`metadata[meta_${k}]`] = v;
  return out;
}

async function sha256(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s.trim().toLowerCase()));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Manda "Purchase" a Meta. Non blocca mai il webhook: in caso di errore registra e basta. */
export async function sendPurchase(env: MetaEnv, session: any, ev: { eventId: string; contentName: string; contentId?: string }) {
  const md = session?.metadata ?? {};
  const pixel = env.META_PIXEL_ID, token = env.META_CAPI_TOKEN;
  if (!pixel || !token || md.meta_c !== '1') return 'skipped';
  const email = session?.customer_details?.email ?? session?.customer_email ?? '';
  const user_data: Record<string, unknown> = { fbp: md.meta_fbp || undefined, fbc: md.meta_fbc || undefined, client_ip_address: md.meta_ip || undefined, client_user_agent: md.meta_ua || undefined };
  if (email) user_data.em = [await sha256(email)];
  const body: Record<string, unknown> = {
    data: [{
      event_name: 'Purchase', event_time: Math.floor(Date.now() / 1000), event_id: ev.eventId, action_source: 'website',
      event_source_url: md.meta_url || undefined, user_data,
      custom_data: { currency: 'EUR', value: (session?.amount_total ?? 0) / 100, content_name: ev.contentName, content_ids: ev.contentId ? [ev.contentId] : undefined, content_type: 'product', num_items: 1 },
    }],
  };
  if (env.META_TEST_EVENT_CODE) body.test_event_code = env.META_TEST_EVENT_CODE;
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${pixel}/events?access_token=${encodeURIComponent(token)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) { console.error('meta capi', r.status, (await r.text()).slice(0, 300)); return 'error'; }
    return 'sent';
  } catch (e) { console.error('meta capi', String(e)); return 'error'; }
}
