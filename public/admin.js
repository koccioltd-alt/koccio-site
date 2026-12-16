/* Koccio backoffice. Parla con /api/admin; se l'API non c'è (anteprima statica) usa dati demo in memoria. */
(function () {
  'use strict';
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var app = $('#app');
  var dateIn = $('#date');
  var DAYS = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];
  var DAYS_SHORT = ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];
  var REASON = { closed_day: 'Giorno chiuso', not_offered: 'Non previsto in questo giorno', bookings_closed: 'Prenotazioni chiuse', past: 'Turni passati' };
  var STATUS = { paid: 'Pagata', hold: 'In pagamento', cancelled: 'Annullata', expired: 'Scaduta' };
  var state = null;

  function priceLabel(e) { var t = (e.tiers || []).filter(function (x) { return x.active; }); return t.length ? t.map(function (x) { return esc(x.name_it) + ' €' + x.price_cents / 100; }).join(' · ') : '€' + e.price_cents / 100; }
  function tierName(b) { var e = (state && state.experiences || []).filter(function (x) { return x.id === b.experience_id; })[0]; var t = e && (e.tiers || []).filter(function (x) { return x.id === b.tier; })[0]; return t ? t.name_it : ''; }
  var MAILK = { confirmation: 'conferma', reminder: 'promemoria', review: 'recensione', cancelled: 'cancellazione' };
  var MAILS = { sent: '✓', skipped: '(non inviata: email non configurata)', failed: '✗ non riuscita', sending: '…' };
  function mailLine(b) {
    if (!b.mails) return b.email ? '<br><span class="m">Email: conferma in arrivo; promemoria il giorno prima, recensione il giorno dopo</span>' : '';
    return '<br><span class="m">Email: ' + b.mails.split(',').filter(function (x) { return MAILK[x.split(':')[0]]; }).map(function (x) { var p = x.split(':'); return MAILK[p[0]] + ' ' + (MAILS[p[1]] || p[1]); }).join(' · ') + '</span>';
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function maltaToday() {
    var p = {}; new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Malta', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).forEach(function (x) { p[x.type] = x.value; });
    return p.year + '-' + p.month + '-' + p.day;
  }
  function addDays(d, n) { var x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
  function dow(d) { return new Date(d + 'T12:00:00Z').getUTCDay(); }
  function nice(d) { var x = new Date(d + 'T12:00:00Z'); return DAYS[x.getUTCDay()] + ' ' + x.getUTCDate() + ' ' + ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'][x.getUTCMonth()]; }
  function toast(t) { var el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(function () { el.classList.remove('on'); }, 2200); }

  /* ---------- API reale ---------- */
  var key = null; try { key = sessionStorage.getItem('koccioAdminKey'); } catch (e) {}
  function headers() { var h = { 'content-type': 'application/json' }; if (key) h['x-admin-key'] = encodeURIComponent(key); return h; }
  var real = {
    get: function (date) {
      return fetch('/api/admin?date=' + date, { headers: headers(), credentials: 'same-origin' }).then(function (r) {
        if (r.status === 401) return r.json().catch(function () { return {}; }).then(function (j) { return { unauthorized: true, hint: j.hint }; });
        var ct = r.headers.get('content-type') || '';
        if (!r.ok || ct.indexOf('json') < 0) throw new Error('no_api');
        return r.json();
      });
    },
    post: function (body) {
      return fetch('/api/admin', { method: 'POST', headers: headers(), credentials: 'same-origin', body: JSON.stringify(body) }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || 'errore'); return j; }); });
    },
  };

  /* ---------- API demo (stessa logica, in memoria) ---------- */
  function makeDemo() {
    var today = maltaToday();
    var db = {
      experiences: [{ id: 'wine-tasting', name_it: 'Degustazione di vini', name_en: 'Wine tasting', price_cents: 4000, tiers: [{ id: 'maltese', name_it: 'Locale maltese', price_cents: 4000, active: 1 }, { id: 'italian', name_it: 'Italiano', price_cents: 5000, active: 1 }, { id: 'premium', name_it: 'Premium', price_cents: 6000, active: 1 }], capacity: 10, days: [1, 2, 3, 4, 5], slots: ['12:00', '18:00'], bookings_open: 1, min_notice_hours: 2 }],
      hours: [0, 1, 2, 3, 4, 5, 6].map(function (d) { return { dow: d, opens: d ? '11:00' : null, closes: d === 5 || d === 6 ? '22:30' : d ? '22:00' : null, closed: d ? 0 : 1 }; }),
      closures: [{ date: '2026-12-25', experience_id: '*', reason: 'Natale' }, { date: '2026-12-26', experience_id: '*', reason: 'Santo Stefano' }],
      overrides: [], bookings: [], gifts: [],
    };
    var names = ['Laura B.', 'Tom W.', 'Marco R.', 'Sophie L.', 'Anna K.', 'James P.', 'Elena C.'];
    for (var i = 0; i < 14; i++) {
      var d = addDays(today, i % 7); if ([0, 6].indexOf(dow(d)) >= 0) continue;
      db.bookings.push({ id: 'demo' + i, experience_id: 'wine-tasting', date: d, time: i % 2 ? '18:00' : '12:00', people: 1 + (i % 4), name: names[i % names.length], email: 'guest' + i + '@example.com', phone: '', lang: i % 3 ? 'en' : 'it', status: 'paid', source: i % 5 ? 'web' : 'manual', amount_cents: [4000, 5000, 6000][i % 3] * (1 + (i % 4)), tier: ['maltese', 'italian', 'premium'][i % 3], arrived: 0, note: '', mails: i % 2 ? 'confirmation:sent,reminder:sent' : 'confirmation:sent' });
    }
    function ov(e, d, t) { return db.overrides.filter(function (o) { return o.experience_id === e && o.date === d && o.time === t; })[0]; }
    function avail(e, d) {
      if (!e.bookings_open) return { open: false, reason: 'bookings_closed', slots: [] };
      if (e.days.indexOf(dow(d)) < 0) return { open: false, reason: 'not_offered', slots: [] };
      if (db.closures.some(function (c) { return c.date === d && (c.experience_id === '*' || c.experience_id === e.id); })) return { open: false, reason: 'closed_day', slots: [] };
      return { open: true, slots: e.slots.map(function (t) {
        var o = ov(e.id, d, t) || {}; var taken = db.bookings.filter(function (b) { return b.experience_id === e.id && b.date === d && b.time === t && (b.status === 'paid' || b.status === 'hold'); }).reduce(function (s, b) { return s + b.people; }, 0) + (o.blocked || 0);
        return { time: t, left: o.closed ? 0 : Math.max(0, e.capacity - taken), closed: !!o.closed };
      }) };
    }
    return {
      get: function (date) {
        return Promise.resolve({ date: date, today: today, experiences: db.experiences, hours: db.hours, gifts: db.gifts, giftMonths: 6, now: new Date().toISOString(),
          closures: db.closures.filter(function (c) { return c.date >= today; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; }),
          days: db.experiences.map(function (e) { var a = avail(e, date); a.exp = e.id; a.overrides = db.overrides.filter(function (o) { return o.experience_id === e.id && o.date === date; }); return a; }),
          bookings: db.bookings.filter(function (b) { return b.date === date && (b.status === 'paid' || b.status === 'hold'); }).sort(function (a, b) { return a.time < b.time ? -1 : 1; }) });
      },
      post: function (a) {
        var e = db.experiences.filter(function (x) { return x.id === a.exp; })[0];
        switch (a.action) {
          case 'set_bookings_open': e.bookings_open = a.open ? 1 : 0; break;
          case 'set_capacity': e.capacity = a.capacity; break;
          case 'set_slots': e.slots = a.slots; e.days = a.days; break;
          case 'add_closure': for (var d = a.date; d <= (a.to || a.date); d = addDays(d, 1)) { db.closures = db.closures.filter(function (c) { return !(c.date === d && c.experience_id === a.exp); }); db.closures.push({ date: d, experience_id: a.exp, reason: a.reason || '' }); } break;
          case 'remove_closure': db.closures = db.closures.filter(function (c) { return !(c.date === a.date && c.experience_id === a.exp); }); break;
          case 'set_hours': db.hours = a.hours; break;
          case 'set_slot': var o = ov(a.exp, a.date, a.time); if (!o) { o = { experience_id: a.exp, date: a.date, time: a.time }; db.overrides.push(o); } o.closed = a.closed ? 1 : 0; o.blocked = a.blocked || 0; o.note = a.note || ''; break;
          case 'add_manual_booking':
            var s = avail(e, a.date).slots.filter(function (x) { return x.time === a.time; })[0];
            if (!s || s.left < a.people) return Promise.reject(new Error('not_enough_seats'));
            var tr = (e.tiers || []).filter(function (t) { return t.id === a.tier; })[0]; db.bookings.push({ id: 'm' + Date.now(), experience_id: a.exp, date: a.date, time: a.time, people: a.people, name: a.name, email: a.email || '', phone: a.phone || '', lang: 'en', status: 'paid', source: 'manual', tier: a.tier, amount_cents: (tr ? tr.price_cents : e.price_cents) * a.people, arrived: 0, note: a.note || '' }); break;
          case 'set_tier': (e.tiers || []).forEach(function (t) { if (t.id === a.tier) { t.price_cents = Math.round(a.price * 100); t.active = a.active === false ? 0 : 1; } }); break;
          case 'set_arrived': db.bookings.forEach(function (b) { if (b.id === a.id) b.arrived = a.arrived ? 1 : a.noShow ? -1 : 0; }); break;
          case 'gift_batch': for (var gi = 0; gi < a.count; gi++) db.gifts.unshift({ id: 'g' + Date.now() + gi, token: 'demo', code: 'KOC-DEMO-' + String(1000 + db.gifts.length), tier: a.tier, people: a.people, value_cents: 0, source: 'batch', status: 'inactive', note: a.note }); break;
          case 'gift_activate': db.gifts.forEach(function (g) { if (g.id === a.id) { g.status = 'active'; g.expires_at = new Date(Date.now() + 182 * 86400000).toISOString(); } }); break;
          case 'gift_extend': db.gifts.forEach(function (g) { if (g.id === a.id) g.expires_at = new Date(Date.parse(g.expires_at) + 91 * 86400000).toISOString(); }); break;
          case 'gift_void': db.gifts.forEach(function (g) { if (g.id === a.id) g.status = 'void'; }); break;
          case 'cancel_booking': db.bookings.forEach(function (b) { if (b.id === a.id) b.status = 'cancelled'; }); break;
        }
        return Promise.resolve({ ok: true });
      },
    };
  }

  var api = real;
  function load() {
    return api.get(dateIn.value).then(function (s) {
      if (s.unauthorized) return askKey(key ? s.hint : null);
      state = s; render();
    }).catch(function () {
      if (api === real) { api = makeDemo(); $('#demo').hidden = false; return load(); }
      app.innerHTML = '<p class="body">Errore nel caricamento.</p>';
    });
  }
  function act(body, msg) {
    return api.post(body).then(function () { toast(msg || 'Salvato'); return load(); }).catch(function (e) {
      toast(e.message === 'not_enough_seats' ? 'Non ci sono abbastanza posti' : 'Errore: ' + e.message);
    });
  }
  var HINTS = { wrong_key: 'Chiave non corretta: controlla maiuscole, spazi e che sia quella salvata su Cloudflare (ADMIN_KEY).', configured_key_too_short: 'La ADMIN_KEY salvata su Cloudflare è troppo corta: servono almeno 16 caratteri.', not_configured: 'Su Cloudflare non c’è ancora una ADMIN_KEY.' };
  function askKey(hint) {
    app.innerHTML = '<div class="panel f"><h2>Accesso</h2><p class="sub">Inserisci la chiave del backoffice.</p>' + (hint && HINTS[hint] ? '<p class="sub" style="color:var(--lilac)">' + HINTS[hint] + '</p>' : '') + '<label for="k">Chiave</label><input id="k" type="password" autocomplete="current-password"><p class="acts"><button class="cta" id="kgo">Entra</button></p></div>';
    $('#kgo').onclick = function () { key = ($('#k').value || '').trim(); try { sessionStorage.setItem('koccioAdminKey', key); } catch (e) {} load(); };
  }

  /* ---------- render ---------- */
  function render() {
    var s = state, d = s.date, h = '';
    var venueClosed = s.closures.filter(function (c) { return c.date === d && c.experience_id === '*'; })[0];
    h += '<div class="row sp" style="margin-top:24px"><div><p class="eb">' + (d === s.today ? 'Oggi' : 'Giorno') + '</p><h2 class="h3" style="font-size:40px">' + nice(d) + '</h2></div>';
    h += venueClosed ? '<button class="ib" data-a="reopen-day">Riapri il giorno</button>' : '<button class="ib warn" data-a="close-day">Chiudi il locale questo giorno</button>';
    h += '</div>';
    if (venueClosed) h += '<div class="closed-day">Locale chiuso' + (venueClosed.reason ? ': ' + esc(venueClosed.reason) : '') + '. Nessuna prenotazione online per questo giorno.</div>';

    h += '<div class="cols"><div>';
    s.experiences.forEach(function (e) {
      var day = s.days.filter(function (x) { return x.exp === e.id; })[0];
      var sold = s.bookings.filter(function (b) { return b.experience_id === e.id; });
      h += '<section class="panel"><div class="row sp"><div><h2>' + esc(e.name_it) + '</h2><p class="sub">' + priceLabel(e) + ' · ' + e.capacity + ' posti per turno · ' + e.days.map(function (x) { return DAYS_SHORT[x]; }).join(' ') + '</p></div>';
      h += '<button class="ib ' + (e.bookings_open ? 'on' : 'warn') + '" data-a="toggle-open" data-exp="' + e.id + '" aria-pressed="' + !!e.bookings_open + '">' + (e.bookings_open ? 'Prenotazioni aperte' : 'Prenotazioni chiuse') + '</button></div>';
      if (!day.open) h += '<div class="closed-day">' + (REASON[day.reason] || 'Chiuso') + '</div>';
      e.slots.forEach(function (t) {
        var sl = (day.slots || []).filter(function (x) { return x.time === t; })[0];
        var o = (day.overrides || []).filter(function (x) { return x.time === t; })[0] || { closed: 0, blocked: 0 };
        var people = sold.filter(function (b) { return b.time === t; }).reduce(function (a, b) { return a + b.people; }, 0);
        var used = Math.min(e.capacity, people + (o.blocked || 0));
        h += '<div class="slot"><div class="row sp"><span class="big">' + t + '</span>';
        h += sl ? (o.closed ? '<span class="pill no">Turno chiuso</span>' : sl.left > 0 ? '<span class="pill ok">' + sl.left + ' liberi</span>' : '<span class="pill no">Pieno</span>') : '<span class="pill">—</span>';
        h += '</div><div class="bar" aria-hidden="true"><i style="width:' + Math.round(used / Math.max(1, e.capacity) * 100) + '%"></i></div>';
        h += '<p class="sub">' + people + ' prenotati online o a mano · ' + (o.blocked || 0) + ' bloccati (GetYourGuide o altro)</p>';
        h += '<div class="row"><button class="ib ' + (o.closed ? 'on' : '') + '" data-a="slot-close" data-exp="' + e.id + '" data-time="' + t + '" data-closed="' + (o.closed ? 1 : 0) + '" data-blocked="' + (o.blocked || 0) + '">' + (o.closed ? 'Riapri turno' : 'Chiudi turno (pieno)') + '</button>';
        h += '<span class="stp" aria-label="Posti bloccati"><button class="ib" data-a="block" data-d="-1" data-exp="' + e.id + '" data-time="' + t + '" data-closed="' + (o.closed ? 1 : 0) + '" data-blocked="' + (o.blocked || 0) + '" aria-label="Sblocca un posto">−</button><b>' + (o.blocked || 0) + '</b><button class="ib" data-a="block" data-d="1" data-exp="' + e.id + '" data-time="' + t + '" data-closed="' + (o.closed ? 1 : 0) + '" data-blocked="' + (o.blocked || 0) + '" aria-label="Blocca un posto">+</button></span><span class="sub">posti GYG</span></div></div>';
      });
      h += '</section>';
    });

    // prenotazioni del giorno
    h += '<section class="panel"><div class="row sp"><h2>Prenotazioni</h2><span class="pill">' + s.bookings.reduce(function (a, b) { return a + b.people; }, 0) + ' persone</span></div>';
    if (!s.bookings.length) h += '<p class="sub" style="margin-top:8px">Nessuna prenotazione per questo giorno.</p>';
    s.bookings.forEach(function (b) {
      h += '<div class="bk"><span class="t">' + esc(b.time) + '</span><div><span class="n">' + esc(b.name) + '</span> · ' + b.people + (b.people > 1 ? ' persone' : ' persona') + (b.tier ? ' · <b>' + esc(tierName(b)) + '</b>' : '') + '<br><span class="m">' + (STATUS[b.status] || b.status) + ' · ' + (b.source === 'manual' ? 'a mano' : b.source === 'gift' ? 'regalo ' + esc(b.gift_code || '') : 'sito') + (b.partner ? ' · via ' + esc(b.partner) : '') + (b.lang === 'it' ? ' · IT' : ' · EN') + (b.phone ? ' · ' + esc(b.phone) : '') + (b.email ? ' · ' + esc(b.email) : '') + '</span>' + mailLine(b) + '</div>';
      h += '<div class="a"><button class="ib ' + (b.arrived === 1 ? 'on' : '') + '" data-a="arrived" data-id="' + esc(b.id) + '" data-v="' + (b.arrived === 1 ? 0 : 1) + '">Arrivato</button><button class="ib ' + (b.arrived === -1 ? 'on' : '') + '" data-a="noshow" data-id="' + esc(b.id) + '" data-v="' + (b.arrived === -1 ? 0 : 1) + '">No-show</button><button class="ib warn" data-a="cancel" data-id="' + esc(b.id) + '" data-src="' + b.source + '">Annulla</button></div></div>';
    });
    h += '<details style="margin-top:12px"><summary class="tl">Aggiungi prenotazione a mano</summary><form class="f" id="manual"><div class="g2"><div><label>Turno</label><select name="slot">' + s.experiences.map(function (e) { return e.slots.map(function (t) { return '<option value="' + e.id + '|' + t + '">' + t + ' · ' + esc(e.name_it) + '</option>'; }).join(''); }).join('') + '</select></div><div><label>Persone</label><input name="people" type="number" min="1" max="10" value="2" required></div></div>' + (s.experiences[0] && (s.experiences[0].tiers || []).length ? '<label>Percorso</label><select name="tier">' + s.experiences[0].tiers.filter(function (t) { return t.active; }).map(function (t) { return '<option value="' + t.id + '">' + esc(t.name_it) + ' · €' + t.price_cents / 100 + '</option>'; }).join('') + '</select>' : '') + '<label>Nome</label><input name="name" required><div class="g2"><div><label>Telefono</label><input name="phone" type="tel"></div><div><label>Email</label><input name="email" type="email"></div></div><label>Nota</label><input name="note" placeholder="es. GetYourGuide, allergie"><p class="acts"><button class="cta" type="submit">Aggiungi</button></p></form></details>';
    h += '</section></div><div>';

    // orari
    h += '<details class="panel"><summary><h2>Email</h2><p class="sub">Prova che il sito riesca a spedire (conferme, promemoria, avvisi allo staff).</p></summary><div class="f"><label for="tmto">Manda una prova a</label><input id="tmto" type="email" placeholder="lascia vuoto per koccioltd@gmail.com"><p class="acts"><button class="cta" data-a="testmail">Invia email di prova</button></p></div></details>';
    h += '<details class="panel" open><summary><h2>Orari di apertura</h2><p class="sub">Quelli mostrati sul sito e a Google.</p></summary><form id="hours">';
    [1, 2, 3, 4, 5, 6, 0].forEach(function (x) {
      var r = s.hours.filter(function (y) { return y.dow === x; })[0] || { dow: x, closed: 1 };
      h += '<div class="hrs"><span>' + DAYS[x] + '</span><input type="time" name="o' + x + '" value="' + (r.opens || '') + '" ' + (r.closed ? 'disabled' : '') + ' aria-label="Apertura ' + DAYS[x] + '"><input type="time" name="c' + x + '" value="' + (r.closes || '') + '" ' + (r.closed ? 'disabled' : '') + ' aria-label="Chiusura ' + DAYS[x] + '"><label class="row" style="gap:6px;font-size:14px"><input type="checkbox" name="x' + x + '" ' + (r.closed ? 'checked' : '') + ' style="width:20px;height:20px;accent-color:var(--lilac)"> chiuso</label></div>';
    });
    h += '<p class="acts"><button class="cta" type="submit">Salva orari</button></p></form></details>';

    // chiusure
    h += '<details class="panel" open><summary><h2>Giorni di chiusura</h2><p class="sub">Ferie, eventi privati, festività.</p></summary>';
    if (!s.closures.length) h += '<p class="sub" style="margin-top:10px">Nessuna chiusura in programma.</p>';
    s.closures.forEach(function (c) {
      h += '<div class="bk" style="grid-template-columns:1fr auto"><div><span class="n">' + nice(c.date) + '</span><br><span class="m">' + (c.experience_id === '*' ? 'Tutto il locale' : 'Solo ' + esc(c.experience_id)) + (c.reason ? ' · ' + esc(c.reason) : '') + '</span></div><button class="ib" data-a="unclose" data-date="' + c.date + '" data-exp="' + esc(c.experience_id) + '">Riapri</button></div>';
    });
    h += '<form class="f" id="closure"><div class="g2"><div><label>Dal</label><input type="date" name="from" required min="' + s.today + '"></div><div><label>Al (facoltativo)</label><input type="date" name="to" min="' + s.today + '"></div></div><div class="g2"><div><label>Cosa</label><select name="exp"><option value="*">Tutto il locale</option>' + s.experiences.map(function (e) { return '<option value="' + e.id + '">Solo ' + esc(e.name_it) + '</option>'; }).join('') + '</select></div><div><label>Motivo</label><input name="reason" placeholder="es. Ferie"></div></div><p class="acts"><button class="cta" type="submit">Aggiungi chiusura</button></p></form></details>';

    // impostazioni esperienza
    s.experiences.forEach(function (e) {
      h += '<details class="panel"><summary><h2>Impostazioni ' + esc(e.name_it.toLowerCase()) + '</h2><p class="sub">Posti, prezzi dei percorsi, turni e giorni.</p></summary><form class="f" data-form="exp" data-exp="' + e.id + '"><div class="g2"><div><label>Posti per turno</label><input name="capacity" type="number" min="0" max="200" value="' + e.capacity + '"></div><div><label>Turni (separati da virgola)</label><input name="slots" value="' + e.slots.join(', ') + '"></div></div>' + (e.tiers || []).map(function (t) { return '<div class="g2"><div><label>Prezzo ' + esc(t.name_it) + ' (€)</label><input name="tp_' + t.id + '" type="number" min="0" step="1" value="' + t.price_cents / 100 + '"></div><div><label>&nbsp;</label><label class="row" style="gap:6px;margin:0;text-transform:none;letter-spacing:0;font-size:15px;color:var(--soft)"><input type="checkbox" name="ta_' + t.id + '" ' + (t.active ? 'checked' : '') + ' style="width:20px;min-height:20px;height:20px;accent-color:var(--lilac)"> in vendita</label></div></div>'; }).join('') + '<label>Giorni</label><div class="row">' + [1, 2, 3, 4, 5, 6, 0].map(function (x) { return '<label class="row" style="gap:6px;margin:0;text-transform:none;letter-spacing:0;font-size:15px;color:var(--soft)"><input type="checkbox" name="d' + x + '" ' + (e.days.indexOf(x) >= 0 ? 'checked' : '') + ' style="width:20px;min-height:20px;height:20px;accent-color:var(--lilac)">' + DAYS_SHORT[x] + '</label>'; }).join('') + '</div><p class="acts"><button class="cta" type="submit">Salva</button></p></form></details>';
    });
    // regali
    var gifts = s.gifts || [], nowIso = s.now || new Date().toISOString();
    var GST = { active: ['Valido', 'ok'], inactive: ['Da attivare', ''], redeemed: ['Usato', ''], void: ['Annullato', 'no'], expired: ['Scaduto', 'no'] };
    var TN = { maltese: 'Locale maltese', italian: 'Italiano', premium: 'Premium' };
    function gstate(g) { return g.status === 'active' && g.expires_at && g.expires_at < nowIso ? 'expired' : g.status; }
    function dshort(iso) { return iso ? new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Malta' }) : ''; }
    var sold = gifts.filter(function (g) { return g.source === 'purchase' && g.status !== 'void'; });
    h += '<details class="panel" open><summary><h2>Regali</h2><p class="sub">' + gifts.filter(function (g) { return gstate(g) === 'active'; }).length + ' validi · ' + gifts.filter(function (g) { return g.status === 'inactive'; }).length + ' card da attivare · ' + gifts.filter(function (g) { return g.status === 'redeemed'; }).length + ' usati · venduti online €' + (sold.reduce(function (a, g) { return a + g.value_cents; }, 0) / 100) + '</p></summary>';
    if (!gifts.length) h += '<p class="sub" style="margin-top:10px">Nessun regalo ancora.</p>';
    var gf = render.gf || 'open';
    h += '<div class="row" style="margin-top:12px">' + [['open', 'Validi e da attivare'], ['all', 'Tutti']].map(function (x) { return '<button class="ib ' + (gf === x[0] ? 'on' : '') + '" data-a="gfilter" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>';
    gifts.filter(function (g) { var st = gstate(g); return gf === 'all' || st === 'active' || st === 'inactive'; }).forEach(function (g) {
      var st = gstate(g), lab = GST[st] || [st, ''];
      h += '<div class="bk" style="grid-template-columns:1fr auto"><div><span class="n" style="letter-spacing:.06em">' + esc(g.code) + '</span> · ' + esc(TN[g.tier] || g.tier) + ' · ' + g.people + (g.people > 1 ? ' persone' : ' persona') + '<br><span class="m">';
      h += g.source === 'batch' ? 'Card fisica' + (g.note ? ' · ' + esc(g.note) : '') : 'Online €' + g.value_cents / 100 + (g.note && /promo/.test(g.note) ? ' (' + esc((g.note.match(/promo \S+ -\d+%/) || [''])[0]) + ')' : '') + ' · ' + esc(g.buyer_name) + ' (' + esc(g.buyer_email) + ') per ' + esc(g.recipient_name) + ' · ' + (g.delivery === 'email' ? 'email a ' + esc(g.recipient_email) + (g.sent_at ? ' ✓ inviata' : g.send_at && g.send_at > nowIso ? ' programmata ' + dshort(g.send_at) : ' in attesa di invio') : 'da stampare');
      h += g.expires_at ? '<br>Scade ' + dshort(g.expires_at) : '';
      h += g.status === 'redeemed' ? ' · usato' + (g.used_for ? ' per il ' + esc(g.used_for) : '') : '';
      h += '</span></div><span class="pill ' + lab[1] + '" style="align-self:start">' + lab[0] + '</span><div class="a">';
      h += '<a class="ib" style="display:inline-flex;align-items:center;text-decoration:none" target="_blank" rel="noopener" href="/it/regalo-card?g=' + esc(g.id) + '&t=' + esc(g.token) + '">Card e PDF</a>';
      if (st === 'inactive') h += '<button class="ib on" data-a="gactivate" data-id="' + esc(g.id) + '">Attiva (consegnata)</button>';
      if (st === 'active' || st === 'expired') h += '<button class="ib" data-a="gextend" data-id="' + esc(g.id) + '">Proroga 3 mesi</button>';
      if (g.source === 'purchase' && (st === 'active' || st === 'redeemed')) h += '<button class="ib" data-a="gresend" data-id="' + esc(g.id) + '" data-email="' + esc(g.recipient_email || '') + '">Rimanda email</button>';
      if (st === 'active' || st === 'inactive' || st === 'expired') h += '<button class="ib warn" data-a="gvoid" data-id="' + esc(g.id) + '" data-src="' + g.source + '">Annulla' + (g.source === 'purchase' ? ' / rimborsa' : '') + '</button>';
      h += '</div></div>';
    });
    h += '<details style="margin-top:12px"><summary class="tl">Crea card fisiche</summary><form class="f" id="gbatch"><p class="sub" style="margin-top:10px">Codici senza acquisto online, per le card da vendere o regalare in sala. Nascono "da attivare": tocca Attiva quando consegni la card e da lì partono i ' + (s.giftMonths || 6) + ' mesi.</p><div class="g2"><div><label>Percorso</label><select name="tier">' + ((s.experiences[0] || {}).tiers || []).map(function (t) { return '<option value="' + t.id + '">' + esc(t.name_it) + '</option>'; }).join('') + '</select></div><div><label>Persone</label><select name="people"><option value="1">1</option><option value="2" selected>2</option></select></div></div><div class="g2"><div><label>Quante card</label><input name="count" type="number" min="1" max="50" value="10"></div><div><label>Lingua della card</label><select name="lang"><option value="en">English</option><option value="it">Italiano</option></select></div></div><label>Nota (facoltativa)</label><input name="note" maxlength="120" placeholder="es. Natale 2026"><p class="acts"><button class="cta" type="submit">Crea le card</button></p></form></details>';
    h += '<p class="acts"><a class="tl" href="/api/admin/gifts.csv" data-a="gcsv">Scarica tutti i regali (CSV) →</a></p></details>';
    if (s.visits) (function (v) {
      var LBL = { meta: 'Dagli annunci Meta', other: 'Altre visite' };
      var tot = { visits: 0, s25: 0, s50: 0, s75: 0, s100: 0, clicked: 0, checkout: 0 };
      v.rows.forEach(function (r) { for (var k in tot) tot[k] += r[k] || 0; });
      function pc(n, d) { return d ? Math.round(n * 100 / d) + '%' : '–'; }
      function line(t, n, d) { return '<div class="row sp" style="margin-top:8px"><span>' + t + '</span><span><b>' + n + '</b> <span class="sub">' + pc(n, d) + '</span></span></div><div class="bar"><i style="width:' + (d ? Math.round(n * 100 / d) : 0) + '%"></i></div>'; }
      function block(r, title) {
        return '<div style="margin-top:16px"><p class="pill">' + title + '</p>' + line('Visite', r.visits, r.visits) + line('Scorrono a metà pagina', r.s50, r.visits) + line('Arrivano in fondo', r.s100, r.visits) + line('Toccano il modulo', r.clicked, r.visits) + line('Cliccano Paga (modulo completo)', r.checkout, r.visits) + (r.avg_sec != null ? '<p class="sub" style="margin-top:8px">Tempo medio sulla pagina: ' + r.avg_sec + ' s</p>' : '') + '</div>';
      }
      var CL = { 'tier:maltese': 'Sceglie Local Maltese', 'tier:italian': 'Sceglie Italian', 'tier:premium': 'Sceglie Premium', 'people:1': '1 persona', 'people:2': '2 persone', 'delivery:email': 'Invio per email', 'delivery:print': 'Card da stampare', 'when:later': 'Invio programmato', 'promo_open': 'Apre il codice sconto', 'promo_apply': 'Applica il codice', 'pay_button': 'Clicca Paga', 'buy_bar': 'Tocca Buy nella barra in basso', 'pay_incomplete': 'Clicca Paga ma manca qualcosa', 'terms:on': 'Accetta le condizioni', 'field:recipientName': 'Scrive il nome di chi riceve', 'field:message': 'Scrive il messaggio', 'field:fromName': 'Scrive da chi', 'field:recipientEmail': 'Scrive l\'email di chi riceve', 'field:buyerName': 'Scrive il suo nome', 'field:buyerEmail': 'Scrive la sua email', 'field:buyerPhone': 'Scrive il telefono', 'field:promo': 'Scrive un codice' };
      h += '<details class="panel" open><summary><h2>Visite pagina regali</h2><p class="sub">Ultimi 7 giorni, senza cookie: ogni apertura della pagina conta come una visita.</p></summary>';
      if (!tot.visits) h += '<p class="sub" style="margin-top:10px">Nessuna visita registrata ancora.</p>';
      else {
        h += '<div class="cols">' + block(tot, 'Tutte') + v.rows.map(function (r) { return block(r, LBL[r.src] || r.src); }).join('') + '</div>';
        if (v.clicks.length) h += '<p class="pill" style="margin-top:16px">Cosa toccano</p>' + v.clicks.map(function (c) { return '<div class="row sp" style="padding:6px 0;border-top:1px solid var(--line)"><span>' + esc(CL[c.val] || c.val) + '</span><b>' + c.n + '</b></div>'; }).join('');
      }
      h += '</details>';
    })(s.visits);

    if (s.ab) (function (ab) {
      h += '<details class="panel" open><summary><h2>Test A/B pagina regali</h2><p class="sub">Solo chi arriva dagli annunci Meta: metà vede la pagina di sempre (A), metà quella guidata con la busta (B).</p></summary>';
      if (!ab.start) { h += '<p class="sub" style="margin-top:10px">Il test parte con la prima visita da Meta sulla pagina B. Nessuna ancora.</p></details>'; return; }
      var A = ab.variants[0] || {}, B = ab.variants[1] || {};
      function pc(n, d) { return d ? (Math.round(n * 1000 / d) / 10) + '%' : '–'; }
      function row(t, k, money) { return '<div class="row sp" style="padding:7px 0;border-top:1px solid var(--line)"><span>' + t + '</span><span><b>' + (money ? '€' + (A[k] || 0) : (A[k] || 0)) + '</b> <span class="sub">' + (money ? '' : pc(A[k] || 0, A.visits)) + '</span> · <b>' + (money ? '€' + (B[k] || 0) : (B[k] || 0)) + '</b> <span class="sub">' + (money ? '' : pc(B[k] || 0, B.visits)) + '</span></span></div>'; }
      h += '<p class="sub" style="margin-top:10px">Dal ' + dshort(ab.start) + '. Per ogni riga: <b>A</b> (pagina di sempre) · <b>B</b> (guidata), con la % sulle visite.</p>';
      h += row('Visite', 'visits') + row('Iniziano (toccano qualcosa)', 'engaged') + row('Cliccano Paga', 'pay_clicks') + row('Vanno al pagamento (dati completi)', 'checkout') + row('Acquisti completati', 'purchases') + row('Incasso', 'revenue', true);
      h += '<div class="row sp" style="padding:7px 0;border-top:1px solid var(--line)"><span>Tempo medio</span><span><b>' + (A.avg_sec != null ? A.avg_sec + ' s' : '–') + '</b> · <b>' + (B.avg_sec != null ? B.avg_sec + ' s' : '–') + '</b></span></div>';
      // verdetto: test sulle due proporzioni (acquisti / visite)
      var n1 = A.visits || 0, n2 = B.visits || 0, x1 = A.purchases || 0, x2 = B.purchases || 0, v;
      if (x1 + x2 < 10 || n1 < 100 || n2 < 100) v = 'Troppo presto per dire chi vince: servono almeno 100 visite per pagina e 10 acquisti in tutto. Intanto guarda chi arriva di più a "Cliccano Paga".';
      else { var p = (x1 + x2) / (n1 + n2), se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2)), z = se ? (x2 / n2 - x1 / n1) / se : 0;
        v = Math.abs(z) >= 1.96 ? 'Vince la pagina ' + (z > 0 ? 'B (guidata)' : 'A (di sempre)') + ': la differenza è statisticamente solida (95%).' : 'Per ora pari: la differenza può essere dovuta al caso.'; }
      h += '<p class="pill" style="margin-top:14px">' + v + '</p>';
      var SL = { 'open_envelope': 'Aprono la busta', 'step:1-tier': '1 · Scelta del percorso', 'step:2-guests': '2 · Persone', 'step:3-recipient': '3 · Nome di chi riceve', 'step:4-message': '4 · Messaggio', 'step:5-delivery': '5 · Consegna', 'step:6-details': '6 · I suoi dati' };
      if (ab.steps.length) {
        var st = {}; ab.steps.forEach(function (x) { st[x.val] = x.n; });
        h += '<p class="pill" style="margin-top:16px">Pagina B: fin dove arrivano</p>';
        Object.keys(SL).forEach(function (k) { var n = st[k] || 0; h += '<div class="row sp" style="margin-top:8px"><span>' + SL[k] + '</span><span><b>' + n + '</b> <span class="sub">' + pc(n, B.visits) + '</span></span></div><div class="bar"><i style="width:' + (B.visits ? Math.round(n * 100 / B.visits) : 0) + '%"></i></div>'; });
      }
      h += '<p class="sub" style="margin-top:12px">Anteprima: <a href="/gift?v=b" target="_blank" rel="noopener">pagina B</a> · <a href="/gift?v=a" target="_blank" rel="noopener">pagina A</a> (le tue visite non contano, non arrivano da Meta).</p></details>';
    })(s.ab);

    // ---------- Strutture partner ----------
    (function (ps) {
      if (!ps) return;
      var eu = function (c) { return '€' + (c / 100).toFixed(c % 100 ? 2 : 0); };
      var TN = { maltese: 'Maltese', italian: 'Italiano', premium: 'Premium' };
      h += '<details class="panel" open><summary><h2>Strutture partner</h2><p class="sub">Hotel e B&amp;B che mandano ospiti. Nessuno sconto all’ospite: la struttura guadagna la sua % su quanto paga l’ospite. Il 1° di ogni mese ricevono in automatico il riepilogo; per il cash out rispondono all’email.</p></summary>';
      if (!ps.length) h += '<p class="sub" style="margin-top:12px">Nessuna struttura ancora.</p>';
      ps.forEach(function (p) {
        var link = location.origin + '/p/' + p.code;
        h += '<div class="slot"><div class="row sp"><div><span class="n" style="font-size:20px">' + esc(p.name) + '</span> <span class="pill ' + (p.active ? 'ok' : 'no') + '">' + (p.active ? 'attiva' : 'sospesa') + '</span><br><span class="m">' + esc(p.code) + ' · ' + p.pct + '% · ' + esc(p.contact || '') + ' ' + esc(p.email) + '</span><br><span class="m">Link: <a href="' + link + '" target="_blank" rel="noopener">' + esc(link.replace(/^https?:\/\//, '')) + '</a> · aperto ' + p.clicks + ' volte</span></div>';
        h += '<div style="text-align:right"><span class="big">' + eu(p.balance) + '</span><br><span class="m">da pagare</span></div></div>';
        h += '<p class="m" style="margin:0">Maturato: questo mese ' + eu(p.month) + ' · mese scorso ' + eu(p.prevMonth) + ' · totale ' + eu(p.earned) + ' · già pagato ' + eu(p.paid) + (p.upcoming.count ? ' · in arrivo ' + p.upcoming.count + ' prenotazioni (circa ' + eu(p.upcoming.cents) + ')' : '') + '</p>';
        if (p.recent.length) h += '<details><summary class="tl">Prenotazioni (' + p.recent.length + ')</summary>' + p.recent.map(function (b) { var c = b.status === 'paid' ? Math.round((b.amount_cents - (b.refunded_cents || 0)) * (b.partner_pct || 0) / 100) : 0; return '<div class="m" style="padding:6px 0;border-top:1px solid var(--line)">' + esc(b.date) + ' ' + esc(b.time) + ' · ' + esc(b.name) + ' · ' + (TN[b.tier] || '') + ' · ' + b.people + 'p · ' + eu(b.amount_cents) + (b.status === 'paid' ? ' → <b>' + eu(c) + '</b>' : ' · annullata') + '</div>'; }).join('') + '</details>';
        if (p.payouts.length) h += '<details><summary class="tl">Pagamenti fatti (' + p.payouts.length + ')</summary>' + p.payouts.map(function (x) { return '<div class="m" style="padding:6px 0;border-top:1px solid var(--line)">' + esc(x.paid_at.slice(0, 10)) + ' · ' + eu(x.amount_cents) + (x.note ? ' · ' + esc(x.note) : '') + ' <button class="ib" data-a="pdelpay" data-id="' + x.id + '">Togli</button></div>'; }).join('') + '</details>';
        h += '<div class="row"><button class="ib" data-a="ppay" data-code="' + p.code + '" data-bal="' + p.balance + '">Segna cash out</button><button class="ib" data-a="ptest" data-code="' + p.code + '">Anteprima riepilogo</button><button class="ib" data-a="pedit" data-code="' + p.code + '">Modifica</button><button class="ib" data-a="ptoggle" data-code="' + p.code + '">' + (p.active ? 'Sospendi' : 'Riattiva') + '</button><button class="ib" data-a="pcopy" data-link="' + link + '">Copia link</button></div></div>';
      });
      h += '<details style="margin-top:12px"><summary class="tl">Aggiungi struttura</summary><form class="f" id="pform"><div class="g2"><div><label>Nome</label><input name="name" required maxlength="80" placeholder="es. 248 Boutique Studios"></div><div><label>Codice (diventa il link)</label><input name="code" required maxlength="24" placeholder="es. BOUTIQUE248" style="text-transform:uppercase"></div></div><div class="g2"><div><label>Email</label><input name="email" type="email" required></div><div><label>Referente</label><input name="contact" maxlength="80"></div></div><div class="g2"><div><label>Commissione %</label><input name="pct" type="number" min="0" max="50" value="10"></div><div><label>Nota</label><input name="note" maxlength="200" placeholder="es. Sliema"></div></div><p class="acts"><button class="cta" type="submit">Salva struttura</button></p></form></details>';
      h += '</details>';
    })(s.partners);

    h += '<p class="acts"><a class="tl" href="/api/admin/export.csv" data-a="export">Scarica tutte le prenotazioni (CSV) →</a></p>';
    h += '</div></div>';
    app.innerHTML = h;
    bind();
  }

  function bind() {
    var s = state, d = s.date;
    app.querySelectorAll('[data-a]').forEach(function (b) {
      b.addEventListener('click', function (ev) {
        var a = b.dataset.a, ds = b.dataset;
        if (a === 'testmail') { ev.preventDefault(); if (api !== real) return toast('Nella demo le email non partono'); var to = ($('#tmto').value || '').trim(); toast('Invio in corso…'); api.post({ action: 'send_test_email', to: to || undefined }).then(function (j) { toast(j.status === 'sent' ? 'Inviata a ' + j.to + ': controlla la posta' : j.status === 'not_configured' ? 'Email non configurate: manca la chiave Resend' : 'Invio non riuscito: ' + (j.error || '').slice(0, 120)); }).catch(function (e) { toast('Errore: ' + e.message); }); return; }
        if (a === 'pcopy') { (navigator.clipboard ? navigator.clipboard.writeText(ds.link) : Promise.reject()).then(function () { toast('Link copiato'); }).catch(function () { prompt('Copia il link', ds.link); }); return; }
        if (a === 'ppay') { var amt = prompt('Quanto hai pagato alla struttura (€)?', (+ds.bal / 100).toFixed(2)); if (!amt) return; var pn = prompt('Come (es. bonifico, contanti)? Facoltativo', '') || ''; act({ action: 'partner_payout', code: ds.code, amount: +String(amt).replace(',', '.'), note: pn }, 'Cash out segnato'); return; }
        if (a === 'pdelpay') { if (!confirm('Togliere questo pagamento?')) return; act({ action: 'partner_payout_delete', id: ds.id }, 'Pagamento tolto'); return; }
        if (a === 'ptest') { if (api !== real) return toast('Nella demo le email non partono'); toast('Invio anteprima…'); api.post({ action: 'partner_statement_test', code: ds.code }).then(function (j) { toast(j.status === 'sent' ? 'Anteprima inviata a ' + j.to : 'Email non configurate (' + j.status + ')'); }).catch(function (e) { toast('Errore: ' + e.message); }); return; }
        if (a === 'pedit') { var pp = (s.partners || []).filter(function (x) { return x.code === ds.code; })[0], pf = $('#pform'); pf.closest('details').open = true; ['name', 'code', 'email', 'contact', 'pct', 'note'].forEach(function (k) { pf[k].value = pp[k] == null ? '' : pp[k]; }); pf.code.readOnly = true; pf.dataset.active = pp.active ? '1' : '0'; pf.scrollIntoView(); return; }
        if (a === 'ptoggle') { var pq = (s.partners || []).filter(function (x) { return x.code === ds.code; })[0]; if (pq.active && !confirm('Sospendere ' + pq.name + '? Il link continua ad aprire il sito ma non traccia più.')) return; act({ action: 'partner_save', code: pq.code, name: pq.name, email: pq.email, contact: pq.contact, pct: pq.pct, note: pq.note, active: !pq.active }, pq.active ? 'Struttura sospesa' : 'Struttura riattivata'); return; }
        if (a === 'gfilter') { render.gf = ds.v; render(); return; }
        if (a === 'gcsv') { ev.preventDefault(); if (api !== real) return toast('Nella demo l’export non è attivo'); fetch('/api/admin/gifts.csv', { headers: headers(), credentials: 'same-origin' }).then(function (r) { if (!r.ok) throw new Error(); return r.blob(); }).then(function (bl) { var l = document.createElement('a'); l.href = URL.createObjectURL(bl); l.download = 'koccio-regali.csv'; document.body.appendChild(l); l.click(); l.remove(); }).catch(function () { toast('Export non riuscito'); }); return; }
        if (a === 'gactivate') { if (!confirm('Attivare questa card? Da oggi partono i mesi di validità.')) return; act({ action: 'gift_activate', id: ds.id }, 'Card attivata'); }
        if (a === 'gextend') act({ action: 'gift_extend', id: ds.id, months: 3 }, 'Scadenza prorogata di 3 mesi');
        if (a === 'gresend') { var em = prompt('Rimando le email del regalo. Email del destinatario (lascia così per non cambiarla):', ds.email); if (em === null) return; act({ action: 'gift_resend', id: ds.id, recipientEmail: em && em !== ds.email ? em : undefined }, 'Email rimesse in invio'); }
        if (a === 'gvoid') { if (!confirm('Annullare questo regalo? Il codice non sarà più utilizzabile.')) return; var grf = ds.src === 'purchase' && confirm('Rimborsare chi l’ha comprato con Stripe?'); act({ action: 'gift_void', id: ds.id, refund: grf }, 'Regalo annullato'); }
        if (a === 'export') { if (api !== real) { ev.preventDefault(); toast('Nella demo l’export non è attivo'); } return; }
        if (a === 'close-day') { var why = prompt('Motivo della chiusura (facoltativo)', ''); if (why === null) return; act({ action: 'add_closure', exp: '*', date: d, reason: why }, 'Giorno chiuso'); }
        if (a === 'reopen-day') act({ action: 'remove_closure', exp: '*', date: d }, 'Giorno riaperto');
        if (a === 'unclose') act({ action: 'remove_closure', exp: ds.exp, date: ds.date }, 'Riaperto');
        if (a === 'toggle-open') { var e = s.experiences.filter(function (x) { return x.id === ds.exp; })[0]; act({ action: 'set_bookings_open', exp: ds.exp, open: !e.bookings_open }, e.bookings_open ? 'Prenotazioni chiuse' : 'Prenotazioni aperte'); }
        if (a === 'slot-close') act({ action: 'set_slot', exp: ds.exp, date: d, time: ds.time, closed: ds.closed !== '1', blocked: +ds.blocked }, ds.closed === '1' ? 'Turno riaperto' : 'Turno chiuso');
        if (a === 'block') act({ action: 'set_slot', exp: ds.exp, date: d, time: ds.time, closed: ds.closed === '1', blocked: Math.max(0, +ds.blocked + +ds.d) }, 'Posti bloccati aggiornati');
        if (a === 'arrived') act({ action: 'set_arrived', id: ds.id, arrived: ds.v === '1' }, 'Segnato');
        if (a === 'noshow') act({ action: 'set_arrived', id: ds.id, noShow: ds.v === '1' }, 'Segnato');
        if (a === 'cancel') { if (!confirm('Annullare questa prenotazione?')) return; var rf = ds.src === 'gift' ? confirm('Era una prenotazione con codice regalo. Vuoi che il codice torni valido?') : ds.src === 'web' && confirm('Rimborsare il pagamento con Stripe?'); act({ action: 'cancel_booking', id: ds.id, refund: rf }, 'Prenotazione annullata'); }
      });
    });
    var hf = $('#hours');
    hf.querySelectorAll('input[type=checkbox]').forEach(function (c) { c.onchange = function () { var x = c.name.slice(1); hf['o' + x].disabled = hf['c' + x].disabled = c.checked; }; });
    hf.onsubmit = function (e) { e.preventDefault(); act({ action: 'set_hours', hours: [0, 1, 2, 3, 4, 5, 6].map(function (x) { return { dow: x, opens: hf['o' + x].value, closes: hf['c' + x].value, closed: hf['x' + x].checked }; }) }, 'Orari salvati'); };
    var cf = $('#closure');
    cf.onsubmit = function (e) { e.preventDefault(); act({ action: 'add_closure', exp: cf.exp.value, date: cf.from.value, to: cf.to.value || cf.from.value, reason: cf.reason.value }, 'Chiusura aggiunta'); };
    var gb = $('#gbatch');
    if (gb) gb.onsubmit = function (e) { e.preventDefault(); act({ action: 'gift_batch', tier: gb.tier.value, people: +gb.people.value, count: +gb.count.value, lang: gb.lang.value, note: gb.note.value }, 'Card create: sono in elenco, da attivare'); };
    var pf = $('#pform');
    if (pf) pf.onsubmit = function (e) { e.preventDefault(); act({ action: 'partner_save', code: pf.code.value, name: pf.name.value, email: pf.email.value, contact: pf.contact.value, pct: +pf.pct.value, note: pf.note.value, active: pf.dataset.active !== '0' }, 'Struttura salvata'); };
    var mf = $('#manual');
    mf.onsubmit = function (e) { e.preventDefault(); var p = mf.slot.value.split('|'); act({ action: 'add_manual_booking', exp: p[0], time: p[1], date: d, people: +mf.people.value, name: mf.name.value, phone: mf.phone.value, email: mf.email.value, note: mf.note.value, tier: mf.tier ? mf.tier.value : undefined }, 'Prenotazione aggiunta'); };
    app.querySelectorAll('[data-form=exp]').forEach(function (f) {
      f.onsubmit = function (e) {
        e.preventDefault();
        var slots = f.slots.value.split(',').map(function (x) { return x.trim(); }).filter(function (x) { return /^\d{2}:\d{2}$/.test(x); });
        var days = [0, 1, 2, 3, 4, 5, 6].filter(function (x) { return f['d' + x].checked; });
        if (!slots.length) return toast('Scrivi almeno un turno, es. 12:00');
        var ex = state.experiences.filter(function (x) { return x.id === f.dataset.exp; })[0];
        var tierCalls = (ex.tiers || []).map(function (t) { return function () { return api.post({ action: 'set_tier', exp: f.dataset.exp, tier: t.id, price: +f['tp_' + t.id].value, active: f['ta_' + t.id].checked }); }; });
        tierCalls.reduce(function (p, c) { return p.then(c); }, api.post({ action: 'set_capacity', exp: f.dataset.exp, capacity: +f.capacity.value })).then(function () { return act({ action: 'set_slots', exp: f.dataset.exp, slots: slots, days: days }, 'Impostazioni salvate'); });
      };
    });
  }

  dateIn.value = maltaToday();
  dateIn.onchange = load;
  $('#prev').onclick = function () { dateIn.value = addDays(dateIn.value, -1); load(); };
  $('#next').onclick = function () { dateIn.value = addDays(dateIn.value, 1); load(); };
  $('#today').onclick = function () { dateIn.value = maltaToday(); load(); };
  load();
})();
