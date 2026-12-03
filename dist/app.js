// Schermen van de app. Bewust zonder framework: één bestand, makkelijk te onderhouden.
import { computePlan, computeCalendar, monthlyEquivalent, countsOnLopende, upcoming, occurrenceDates, payday, VRIJ, parseEuro, euro, euro0, FREQ_LABEL, } from './calc.js';
import { Session, loadVault, restoreVault, wipe } from './store.js';
import { defaultState, migrate, PALETTE } from './defaults.js';
const LOPENDE = '__lopende';
let state = null;
let session = null;
let view = 'overzicht';
let lastenTab = 'vast';
let hiddenAt = 0;
let failed = 0;
let lockUntil = 0;
let lockMode = 'unlock';
let firstPin = '';
let lockMsg = '';
const root = document.getElementById('app');
const sheetEl = document.getElementById('sheet');
// ---------- hulpjes ----------
const esc = (s) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const centsToInput = (c) => (c / 100).toFixed(2).replace('.', ',');
const today = () => new Date().toISOString().slice(0, 10);
const fmtDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' });
const catOf = (id) => state.categories.find(c => c.id === id) ?? { id, name: 'Zonder categorie', color: '#999' };
async function commit() {
    if (session && state)
        await session.save(state);
    render();
}
// ---------- vergrendeling ----------
function renderLock() {
    const titles = { unlock: 'Voer je pincode in', create: 'Kies een pincode', confirm: 'Herhaal je pincode' };
    const sub = {
        unlock: '',
        create: '4 tot 6 cijfers. Bewaar hem in je wachtwoordmanager: zonder pincode zijn je gegevens niet terug te halen.',
        confirm: '',
    };
    root.innerHTML = `
  <div class="lock">
    <div class="lock-icon">€</div>
    <h1>${titles[lockMode]}</h1>
    ${sub[lockMode] ? `<p class="muted">${sub[lockMode]}</p>` : ''}
    <form data-form="pin">
      <input id="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]*" autocomplete="off"
        minlength="4" maxlength="6" required autofocus aria-label="Pincode">
      <button class="btn primary" type="submit">${lockMode === 'unlock' ? 'Ontgrendelen' : 'Verder'}</button>
    </form>
    ${lockMsg ? `<p class="error">${esc(lockMsg)}</p>` : ''}
    ${lockMode !== 'unlock' ? `<button class="btn link" data-action="import">Back-up terugzetten</button>` : ''}
  </div>`;
    document.getElementById('pin')?.focus();
}
async function handlePin(pin) {
    if (!/^\d{4,6}$/.test(pin)) {
        lockMsg = 'Gebruik 4 tot 6 cijfers.';
        return renderLock();
    }
    if (lockMode === 'create') {
        firstPin = pin;
        lockMode = 'confirm';
        lockMsg = '';
        return renderLock();
    }
    if (lockMode === 'confirm') {
        if (pin !== firstPin) {
            lockMode = 'create';
            lockMsg = 'De pincodes kwamen niet overeen. Probeer opnieuw.';
            return renderLock();
        }
        session = await Session.create(pin);
        state = defaultState();
        await session.save(state);
        lockMsg = '';
        view = 'instellingen';
        return render();
    }
    if (Date.now() < lockUntil) {
        lockMsg = `Te vaak fout. Wacht ${Math.ceil((lockUntil - Date.now()) / 1000)} seconden.`;
        return renderLock();
    }
    const v = await loadVault();
    if (!v) {
        lockMode = 'create';
        return renderLock();
    }
    try {
        const r = await Session.unlock(pin, v);
        session = r.session;
        state = migrate(r.state);
        failed = 0;
        lockMsg = '';
        render();
    }
    catch {
        failed++;
        if (failed >= 5) {
            lockUntil = Date.now() + 30_000 * (failed - 4);
        }
        lockMsg = 'Onjuiste pincode.';
        renderLock();
    }
}
function lock() {
    session = null;
    state = null;
    lockMode = 'unlock';
    lockMsg = '';
    closeSheet();
    renderLock();
}
document.addEventListener('visibilitychange', () => {
    if (document.hidden)
        hiddenAt = Date.now();
    else if (session && Date.now() - hiddenAt > 60_000)
        lock();
});
// ---------- grafieken ----------
function donut(parts, center) {
    const total = parts.reduce((t, p) => t + p.value, 0);
    const r = 52, C = 2 * Math.PI * r;
    let off = 0;
    const segs = total > 0 ? parts.map(p => {
        const len = (p.value / total) * C;
        const s = `<circle r="${r}" cx="70" cy="70" fill="none" stroke="${p.color}" stroke-width="22"
      stroke-dasharray="${Math.max(0, len - 1.5)} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 70 70)"/>`;
        off += len;
        return s;
    }).join('') : `<circle r="${r}" cx="70" cy="70" fill="none" stroke="var(--line)" stroke-width="22"/>`;
    return `<svg viewBox="0 0 140 140" class="donut" role="img" aria-label="Verdeling vaste lasten">${segs}
    <text x="70" y="66" text-anchor="middle" class="donut-big">${center}</text>
    <text x="70" y="84" text-anchor="middle" class="donut-small">per maand</text></svg>`;
}
function calendarChart() {
    const cal = computeCalendar(state, new Date());
    const W = 340, H = 170, pad = 22, bw = (W - pad) / 12;
    const max = Math.max(1, ...cal.months.map(m => m.charges + m.onceCharges), ...cal.months.map(m => m.reservation));
    const y = (v) => H - 18 - (v / max) * (H - 30);
    const bars = cal.months.map((m, i) => {
        const x = pad + i * bw + 3, w = bw - 6;
        const monthly = m.charges - m.reservedCharges;
        let base = H - 18, out = '';
        for (const [v, cls] of [[monthly, 'b-month'], [m.reservedCharges, 'b-res'], [m.onceCharges, 'b-once']]) {
            if (v <= 0)
                continue;
            const h = (v / max) * (H - 30);
            out += `<rect x="${x}" y="${base - h}" width="${w}" height="${h}" class="${cls}" rx="2"/>`;
            base -= h;
        }
        return out + `<text x="${x + w / 2}" y="${H - 4}" text-anchor="middle" class="axis">${m.label.split(' ')[0]}</text>`;
    }).join('');
    const pts = cal.months.map((m, i) => `${pad + i * bw + bw / 2},${y(m.reservation)}`).join(' ');
    const dots = cal.months.map((m, i) => `<circle cx="${pad + i * bw + bw / 2}" cy="${y(m.reservation)}" r="2.5" class="l-res-dot"/>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="calchart" role="img" aria-label="Afschrijvingen en reservering per maand">
    <line x1="${pad}" x2="${W}" y1="${H - 18}" y2="${H - 18}" class="axisline"/>
    <text x="0" y="${y(max) + 4}" class="axis">${euro0(max).replace('€', '€')}</text>
    ${bars}<polyline points="${pts}" class="l-res"/>${dots}</svg>
    <div class="legend">
      <span><i class="sw b-month"></i>Maandelijks</span><span><i class="sw b-res"></i>Kwartaal/jaar</span>
      <span><i class="sw b-once"></i>Eenmalig</span><span><i class="sw l-res"></i>Reservering op lopende</span>
    </div>`;
}
// ---------- schermen ----------
function header(title, extra = '') {
    return `<header class="top"><h1>${title}</h1>${extra}</header>`;
}
// ---------- iconen & info ----------
const ICON = {
    cal: '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
    wallet: '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M16 12.5h2M3 9h15a3 3 0 0 0 0-0"/><path d="M6 6l9-3 1.5 3"/></svg>',
    warn: '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/></svg>',
};
const INFO = {
    aanloop: ['Aanloop', 'De app rekent de lopende dag voor dag door, een jaar vooruit, vanaf het saldo dat je invoert:<br>+ overboekingen op jullie loondagen<br>+ extra inkomsten op de lopende<br>− vaste lasten op hun datum<br>− budgetten, verspreid over de dagen<br><br>De stand mag nooit onder je minimale vrije buffer komen.<br><br><b>Gaat het al mis vóór je volgende loon?</b> Dan zegt de app hoeveel je nu moet bijboeken. <b>Later een tekort?</b> Dan maak jij bij je volgende loon eenmalig meer over. <b>Te veel?</b> Dan gaat dat eenmalig extra naar sparen. Je partner blijft altijd hetzelfde overmaken.<br><br>Afschrijvingen op de dag van je saldo gelden als verwerkt. Eenmalige lasten tellen niet mee: die boek je vanaf spaar bij. Loondagen stel je in bij Inkomsten.'],
    donut: ['Vaste lasten per maand', 'Alle actieve terugkerende lasten omgerekend naar een maandbedrag. Een jaarpost van €1.200 telt als €100. Eenmalige lasten tellen niet mee.'],
    lopende: ['Lopende rekening per maand', 'Wat er elke maand op de lopende nodig is: vaste lasten (gemiddeld) + budgetten. Extra inkomsten die op de lopende binnenkomen en meetellen, gaan daar vanaf. De rest komt uit jullie salarissen.'],
    komend: ['Komende 30 dagen', 'Alles wat er de komende 30 dagen afgaat en binnenkomt: vaste lasten, jullie lonen (met wat ervan naar de lopende gaat) en alle extra inkomsten, ook die naar een spaarpotje gaan. Budgetten (boodschappen e.d.) staan hier niet in, omdat die geen vaste datum hebben.'],
    overboekingen: ['Betaalopdrachten', 'Dit zijn de vaste maandelijkse overboekingen die je in je bank-app instelt, op de loondag. Je partner maakt alles na het zakgeld over naar de lopende. Jij vult de lopende aan tot het bedrag dat nodig is, maakt per spaarpotje het ingestelde bedrag over, en de rest naar Vrij sparen.<br><br>Pas je lasten, budgetten, salarissen of potjes aan, dan veranderen deze bedragen mee. Een saldo-correctie staat er apart onder: die doe je één keer met de hand.'],
    kalender: ['Jaarkalender', 'De komende 12 maanden. Staven: afschrijvingen per maand (grijs maandelijks, blauw kwartaal/jaar, oranje eenmalig). De groene lijn is wat er voor kwartaal- en jaarposten op de lopende moet blijven staan. Tik op een maand voor de details.'],
    extras: ['Extra inkomsten', 'Kinderbijslag, toeslag, teruggave, vakantiegeld. Kies per post of het op een spaarpotje of op de lopende binnenkomt. Alleen terugkerende inkomsten op de lopende die je laat meetellen, veranderen de maandverdeling.'],
    sparen: ['Spaarpotjes', 'Elk potje krijgt elke maand het bedrag dat je instelt. Wat er daarna overblijft van wat naar spaar kan, gaat automatisch naar Vrij sparen. Past het niet (potjes samen te hoog), dan krijgen de onderste potjes minder en zie je een waarschuwing. De app houdt geen saldo van de potjes bij.'],
};
const info = (k) => `<button class="i" data-action="info" data-k="${k}" aria-label="Meer info">i</button>`;
const shortDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' });
function heroCard(p) {
    const r = p.runway, s = state, coen = esc(s.people[0].name);
    const pay = shortDate(r.nextPayDate);
    let cls = 'blue', icon = ICON.wallet, big = 'Vul het saldo van je lopende in', sub = 'Dan rekent de app door tot en met je volgende loon.';
    let bar = '';
    if (r.hasSaldo && !r.applies) {
        cls = 'orange';
        icon = ICON.warn;
        big = 'Je saldo is verouderd';
        sub = `Ingevoerd op ${fmtDate(s.saldo.date)}. Werk het bij voor een actuele aanloop.`;
    }
    else if (r.applies) {
        bar = `<div class="hrow solo"><span>Laagste stand komend jaar <b>${euro0(r.lowest)}</b> op ${shortDate(r.lowestDate)}</span></div>`;
        if (r.nowNeeded > 0) {
            cls = 'orange';
            icon = ICON.warn;
            big = `Boek nu ${euro0(r.nowNeeded)} bij`;
            sub = `Vóór ${shortDate(r.nowBy)}, nog vóór het loon van ${pay}. Bijvoorbeeld vanaf de spaarrekening.`;
        }
        else if (r.correction > 0) {
            cls = 'orange';
            icon = ICON.warn;
            big = `${euro0(r.correction)} extra bij het loon van ${pay}`;
            sub = p.correctionRest > 0
                ? `${coen} maakt ${euro0(p.saldoCorrection)} extra over; de overige ${euro0(p.correctionRest)} boek je bij vanaf spaar.`
                : `${coen} maakt dan eenmalig meer naar de lopende over.`;
        }
        else {
            cls = 'green';
            icon = ICON.cal;
            big = r.correction < 0 ? `${euro0(-r.correction)} over` : 'De lopende is op orde';
            sub = r.correction < 0 ? `Gaat bij het loon van ${pay} eenmalig extra naar sparen.` : `Genoeg tot en met het loon van ${pay}.`;
        }
    }
    return `<section class="hero ${cls}">
    ${info('aanloop')}
    <div class="hicon">${icon}</div>
    <div class="hlabel">Aanloop tot het loon van ${pay}</div>
    <div class="hbig">${big}</div>
    <div class="hsub">${sub}</div>
    ${bar}
    <button class="hbtn" data-action="edit-saldo">${r.hasSaldo ? 'Saldo bijwerken' : 'Saldo invoeren'}</button>
  </section>`;
}
function viewOverzicht() {
    const s = state, p = computePlan(s), [a, b] = s.people;
    const chips = [];
    if (!a.netto && !b.netto)
        chips.push(`<button class="chip info" data-action="go" data-view="inkomsten">Vul jullie salarissen in ›</button>`);
    if (p.shortage)
        chips.push(`<button class="chip danger" data-action="explain" data-k="shortage">Tekort ${euro0(p.shortage)} per maand ›</button>`);
    if (p.potShortage)
        chips.push(`<button class="chip warn" data-action="explain" data-k="pots">Potjes ${euro0(p.potShortage)} te hoog ›</button>`);
    const days = s.lastBackup ? (Date.now() - Date.parse(s.lastBackup)) / 86400000 : Infinity;
    if (days > 30)
        chips.push(`<button class="chip warn" data-action="export">${s.lastBackup ? 'Back-up verouderd' : 'Nog geen back-up'} · nu maken</button>`);
    if (new Date().getMonth() === 11)
        chips.push(`<button class="chip info" data-action="explain" data-k="december">December: prijzen volgend jaar checken ›</button>`);
    const legend = p.byCategory.map(c => `<li><i class="sw" style="background:${catOf(c.categoryId).color}"></i><span class="grow">${esc(catOf(c.categoryId).name)}</span><b>${euro0(c.amount)}</b></li>`).join('');
    // Lopende: gestapelde balk
    const extra = p.needLopende - p.needFromSalaries;
    const tot = Math.max(1, p.fixedMonthly + p.budgetMonthly);
    const seg = (v, c) => v > 0 ? `<i style="width:${(v / tot) * 100}%;background:${c}"></i>` : '';
    const up = [...upcoming(s, new Date(), 30), ...salaryItems(p), ...potIncomeItems()].sort((x, y) => x.date.localeCompare(y.date) || Number(y.income) - Number(x.income));
    const potName = (id) => s.pots.find(x => x.id === id)?.name ?? '';
    const corr = p.saldoCorrection;
    const base = p.transfers.topperToLopende - corr;
    return `<header class="dash">
    <div class="brand">€</div>
    <button class="stat" data-action="edit-saldo"><small>Lopende ›</small><b>${s.saldo ? euro0(s.saldo.amount) : '—'}</b></button>
    <div class="stat"><small>Naar spaar p/m</small><b>${euro0(p.spaarStructural)}</b></div>
    <button class="icon" data-action="go" data-view="instellingen" aria-label="Instellingen">⚙︎</button>
  </header>
  ${heroCard(p)}
  ${chips.length ? `<div class="chips">${chips.join('')}</div>` : ''}

  <section class="card">
    <h2>Vaste lasten per maand ${info('donut')}</h2>
    ${p.byCategory.length ? `<div class="donutwrap">${donut(p.byCategory.map(c => ({ value: c.amount, color: catOf(c.categoryId).color })), euro0(p.fixedMonthly))}</div>
    <ul class="legendlist">${legend}</ul>` : `<button class="empty" data-action="go" data-view="lasten">+ Voeg je eerste vaste last toe</button>`}
  </section>

  <section class="card">
    <h2>Lopende per maand ${info('lopende')}<span class="right"><b>${euro0(p.needLopende)}</b></span></h2>
    <div class="stack">${seg(p.fixedMonthly, 'var(--c1)')}${seg(p.budgetMonthly, 'var(--c2)')}</div>
    <div class="legend"><span><i class="sw" style="background:var(--c1)"></i>Vaste lasten ${euro0(p.fixedMonthly)}</span><span><i class="sw" style="background:var(--c2)"></i>Budgetten ${euro0(p.budgetMonthly)}</span>
    ${extra ? `<span><i class="sw" style="background:var(--ok)"></i>Extra inkomsten −${euro0(extra)}</span>` : ''}</div>
  </section>

  <section class="card">
    <h2>Komende 30 dagen ${info('komend')}</h2>
    ${up.length ? up.map(u => `<div class="bill ${u.income ? 'in' : ''}">
      <div class="dbadge"><b>${new Date(u.date + 'T12:00:00').getDate()}</b><small>${shortDate(u.date).split(' ')[1]}</small></div>
      <span class="grow">${esc(u.name)}${u.once ? ' <small class="tag">eenmalig</small>' : ''}${u.sub ? `<small class="muted sub">${u.sub}</small>` : ''}</span>
      <b>${u.income ? '+ ' : ''}${euro(u.amount)}</b></div>`).join('') : '<p class="muted small">Niets in de komende 30 dagen.</p>'}
  </section>

  <section class="card">
    <h2>Betaalopdrachten ${info('overboekingen')}</h2>
    <div class="tf">
      <div class="who"><span class="av">${esc(a.name.slice(0, 1))}</span>${esc(a.name)}<small class="muted">· de ${payday(a)}e</small></div>
      <div class="flow"><span>→ Lopende</span><b>${euro(base)}</b></div>
      ${s.pots.map(x => `<div class="flow"><span>→ ${esc(x.name)}</span><b>${euro(p.potAllocation.find(y => y.potId === x.id)?.amount ?? 0)}</b></div>`).join('')}
      <div class="flow"><span>→ Vrij sparen</span><b>${euro(p.vrijSparen)}</b></div>
    </div>
    <div class="tf">
      <div class="who"><span class="av b">${esc(b.name.slice(0, 1))}</span>${esc(b.name)}<small class="muted">· de ${payday(b)}e</small></div>
      <div class="flow"><span>→ Lopende</span><b>${euro(p.transfers.partnerToLopende)}</b></div>
    </div>
    ${corr ? `<div class="oneoff ${corr > 0 ? 'warn' : 'ok'}"><b>Eenmalig bij het loon van ${shortDate(p.runway.nextPayDate)}</b><br>
      ${corr > 0 ? `${euro(corr)} extra naar de lopende, ${euro(corr)} minder naar Vrij sparen.` : `${euro(-corr)} minder naar de lopende, ${euro(-corr)} extra naar Vrij sparen.`}
      ${p.correctionRest > 0 ? `<br>Plus ${euro(p.correctionRest)} vanaf de spaarrekening naar de lopende (past niet in één salaris).` : ''}</div>` : ''}
    <p class="muted small">Zakgeld ${euro0(s.zakgeld)} p.p. blijft op eigen rekening${p.surplusOnLopende ? ` · ${esc(b.name)} legt ${euro0(p.surplusOnLopende)} extra in` : ''}.</p>
  </section>`;
}
/** Loondagen in de komende 30 dagen: netto loon, met wat ervan naar de lopende gaat. */
function salaryItems(p) {
    const s = state, out = [];
    const now = new Date(), today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
    const to = new Date(today.getTime() + 30 * 86400000);
    const add = (i, toLopende) => {
        const person = s.people[i];
        if (!person.netto)
            return;
        let first = true;
        for (let m = 0; m <= 1; m++) {
            const f = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + m, 1));
            const dim = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + 1, 0)).getUTCDate();
            const d = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), Math.min(payday(person), dim)));
            if (d >= today && d <= to) {
                out.push({ date: d.toISOString().slice(0, 10), name: `Loon ${person.name}`, amount: person.netto, income: true, once: false,
                    sub: `${euro(toLopende(first))} naar lopende` });
                first = false;
            }
        }
    };
    const base = p.transfers.topperToLopende - p.saldoCorrection;
    add(0, first => (first ? p.transfers.topperToLopende : base)); // saldo-correctie alleen bij het eerstvolgende loon
    add(1, () => p.transfers.partnerToLopende);
    return out;
}
/** Extra inkomsten die naar een spaarpotje of Vrij sparen gaan (die op de lopende staan al in upcoming()). */
function potIncomeItems() {
    const s = state, out = [];
    const now = new Date(), from = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
    const to = new Date(from.getTime() + 30 * 86400000);
    for (const x of s.extras.filter(e => e.destination !== 'lopende')) {
        const pot = x.potId === VRIJ ? 'Vrij sparen' : s.pots.find(p => p.id === x.potId)?.name ?? 'Vrij sparen';
        for (const d of occurrenceDates({ startDate: x.date, freq: x.freq }, from, to)) {
            out.push({ date: d.toISOString().slice(0, 10), name: x.name, amount: x.amount, income: true, once: x.freq === 'once', sub: `naar ${esc(pot)}` });
        }
    }
    return out;
}
const r_label = () => `<small class="muted">volgende maand</small>`;
function viewLasten() {
    const s = state;
    const seg = `<div class="seg"><button class="${lastenTab === 'vast' ? 'on' : ''}" data-action="lastentab" data-tab="vast">Vaste lasten</button>
    <button class="${lastenTab === 'budget' ? 'on' : ''}" data-action="lastentab" data-tab="budget">Budgetten</button></div>`;
    if (lastenTab === 'budget') {
        const total = s.budgets.reduce((t, b) => t + b.amount, 0);
        return header('Lasten') + seg + `
    <section class="card list">
      ${s.budgets.map(b => `<button class="item" data-action="edit-budget" data-id="${b.id}">
        <i class="dot" style="background:${b.color}"></i><span class="grow">${esc(b.name)}</span><b>${euro(b.amount)}</b></button>`).join('')}
      <div class="row total"><span>Totaal per maand</span><b>${euro(total)}</b></div>
    </section>
    <button class="fab" data-action="edit-budget" aria-label="Budget toevoegen">+</button>`;
    }
    const recurring = s.expenses.filter(e => e.freq !== 'once');
    const once = s.expenses.filter(e => e.freq === 'once');
    const groups = s.categories.map(c => {
        const items = recurring.filter(e => e.categoryId === c.id);
        if (!items.length)
            return '';
        const sum = items.filter(e => e.active).reduce((t, e) => t + monthlyEquivalent(e.amount, e.freq), 0);
        return `<section class="card list"><h2><i class="dot" style="background:${c.color}"></i>${esc(c.name)}<span class="muted right">${euro(sum)} p/m</span></h2>
      ${items.map(itemRow).join('')}</section>`;
    }).join('');
    const orphans = recurring.filter(e => !s.categories.some(c => c.id === e.categoryId));
    return header('Lasten') + seg + `
    ${groups || '<button class="empty" data-action="edit-expense">+ Voeg je eerste vaste last toe</button>'}
    ${orphans.length ? `<section class="card list"><h2>Zonder categorie</h2>${orphans.map(itemRow).join('')}</section>` : ''}
    ${once.length ? `<section class="card list"><h2>Eenmalig <span class="muted right">buiten begroting</span></h2>${once.map(itemRow).join('')}</section>` : ''}
    <button class="fab" data-action="edit-expense" aria-label="Vaste last toevoegen">+</button>`;
}
function itemRow(e) {
    const m = monthlyEquivalent(e.amount, e.freq);
    const sub = e.freq === 'once' ? fmtDate(e.startDate) : e.freq === 'month' ? FREQ_LABEL[e.freq] : `${FREQ_LABEL[e.freq]} · ${euro(m)} p/m`;
    return `<button class="item ${e.active ? '' : 'off'}" data-action="edit-expense" data-id="${e.id}">
    <span class="grow">${esc(e.name)}<small>${sub}${e.active ? '' : ' · uit'}</small></span><b>${euro(e.amount)}</b></button>`;
}
function viewInkomsten() {
    const s = state;
    const potName = (id) => id === VRIJ ? 'Vrij sparen' : s.pots.find(x => x.id === id)?.name ?? 'Vrij sparen';
    const extras = [...s.extras].sort((a, b) => a.date.localeCompare(b.date));
    return header('Inkomsten') + `
  <section class="card list">
    <h2>Netto salaris per maand</h2>
    ${s.people.map((p, i) => `<button class="item" data-action="edit-person" data-id="${i}"><span class="grow">${esc(p.name)}<small>Loon op de ${payday(p)}e · ${i === 0 ? 'vult lopende aan, rest naar spaar' : 'alles na zakgeld naar lopende'}</small></span><b>${euro(p.netto)}</b></button>`).join('')}
    <button class="item" data-action="edit-zakgeld"><span class="grow">Zakgeld per persoon<small>Blijft op ieders eigen rekening</small></span><b>${euro(s.zakgeld)}</b></button>
  </section>
  <section class="card list">
    <h2>Extra inkomsten ${info('extras')}</h2>
    ${extras.map(x => `<button class="item" data-action="edit-extra" data-id="${x.id}"><span class="grow">${esc(x.name)}<small>${FREQ_LABEL[x.freq]} · ${fmtDate(x.date)} · ${destLabel(x, potName)}</small></span><b>${euro(x.amount)}</b></button>`).join('') || '<p class="muted">Nog niets toegevoegd.</p>'}
  </section>
  <button class="fab" data-action="edit-extra" aria-label="Extra inkomst toevoegen">+</button>`;
}
function destLabel(x, potName) {
    if (x.destination !== 'lopende')
        return `naar ${esc(potName(x.potId))}`;
    return countsOnLopende(x) ? `op lopende · telt mee (${euro(monthlyEquivalent(x.amount, x.freq))} p/m)` : 'op lopende · extra buffer';
}
function viewSparen() {
    const s = state, p = computePlan(s);
    const alloc = (id) => p.potAllocation.find(x => x.potId === id)?.amount ?? 0;
    return header('Sparen', info('sparen')) + `
  <section class="card list">
    ${s.pots.map(x => `<button class="item" data-action="edit-pot" data-id="${x.id}"><span class="grow">${esc(x.name)}${alloc(x.id) < x.monthly ? `<small class="danger-text">Past niet: ${euro0(x.monthly)} ingesteld</small>` : ''}</span><b>${euro(alloc(x.id))}</b></button>`).join('')}
    <div class="item static"><span class="grow"><b>Vrij sparen</b><small>Automatisch: wat overblijft</small></span><b>${euro(p.vrijSparen)}</b></div>
    <div class="row total"><span>Totaal naar spaar per maand</span><b>${euro(p.spaarStructural)}</b></div>
    ${p.saldoCorrection ? `<div class="row muted"><span>Eenmalige saldo-correctie volgende overboeking</span><span>${p.saldoCorrection > 0 ? '−' : '+'} ${euro(Math.abs(p.saldoCorrection))}</span></div>` : ''}
  </section>
  <button class="fab" data-action="edit-pot" aria-label="Spaarpotje toevoegen">+</button>`;
}
function viewKalender() {
    const cal = computeCalendar(state, new Date());
    return header('Jaarkalender', info('kalender')) + `
  <section class="card">${calendarChart()}
    ${(() => {
        const r = computePlan(state).runway;
        return r.applies
            ? `<div class="row"><span>Correctie o.b.v. saldo</span><b>${r.nowNeeded ? 'nu ' + euro0(r.nowNeeded) : r.correction > 0 ? '+' + euro0(r.correction) : r.correction < 0 ? 'geen (over)' : 'geen'}</b></div>`
            : `<div class="row"><span>Eenmalige aanloop (zonder saldo)</span><b>${euro0(cal.startBuffer)}</b></div>`;
    })()}
    <div class="row"><span>Hoogste reservering</span><b>${euro0(cal.peak)}</b></div>
  </section>
  ${cal.months.map(m => `<details class="card month"><summary><span class="grow">${m.label}</span>
      <span class="muted">res. ${euro0(m.reservation)}</span><b>${euro0(m.charges + m.onceCharges)}</b></summary>
      ${m.items.length ? m.items.sort((a, b) => Number(!!b.income) - Number(!!a.income) || b.amount - a.amount).map(i => `<div class="row"><span>${esc(i.name)}${i.income ? ' <small class="tag in">binnen</small>' : ''}${i.once && !i.income ? ' <small class="tag">eenmalig</small>' : ''}</span><span>${i.income ? '+ ' : ''}${euro(i.amount)}</span></div>`).join('') : '<p class="muted">Geen afschrijvingen.</p>'}
    </details>`).join('')}`;
}
function viewInstellingen() {
    const s = state;
    return header('Instellingen', `<button class="icon" data-action="go" data-view="overzicht" aria-label="Terug">✕</button>`) + `
  ${!s.people[0].netto && !s.people[1].netto ? `<div class="card info">Welkom! Pas de namen aan, vul jullie salarissen in bij <b>Inkomsten</b> en voeg je vaste lasten toe.</div>` : ''}
  <section class="card list">
    <h2>Personen</h2>
    ${s.people.map((p, i) => `<button class="item" data-action="edit-person" data-id="${i}"><span class="grow">${esc(p.name)}<small>${i === 0 ? 'Vult de lopende aan (2 overboekingen)' : 'Eén overboeking naar de lopende'}</small></span><span class="chev">›</span></button>`).join('')}
  </section>
  <section class="card list">
    <h2>Lopende rekening</h2>
    <button class="item" data-action="edit-saldo"><span class="grow">Saldo<small>${s.saldo ? `${euro(s.saldo.amount)} op ${fmtDate(s.saldo.date)}` : 'Nog niet ingevoerd'}</small></span><span class="chev">›</span></button>
    <button class="item" data-action="edit-minbuffer"><span class="grow">Minimale vrije buffer<small>Blijft altijd extra op de lopende staan</small></span><b>${euro0(s.minBuffer ?? 0)}</b></button>
  </section>
  <section class="card list">
    <h2>Categorieën vaste lasten</h2>
    ${s.categories.map(c => `<button class="item" data-action="edit-cat" data-id="${c.id}"><i class="dot" style="background:${c.color}"></i><span class="grow">${esc(c.name)}</span><span class="chev">›</span></button>`).join('')}
    <button class="item add" data-action="edit-cat">+ Categorie toevoegen</button>
  </section>
  <section class="card list">
    <h2>Back-up</h2>
    <p class="muted small">${s.lastBackup ? `Laatste: ${fmtDate(s.lastBackup.slice(0, 10))}` : 'Nog geen back-up.'} Het bestand is versleuteld met je pincode. Bewaar het in iCloud Drive.</p>
    <button class="item" data-action="export"><span class="grow">Back-up maken</span><span class="chev">›</span></button>
    <button class="item" data-action="import"><span class="grow">Back-up terugzetten</span><span class="chev">›</span></button>
  </section>
  <section class="card list">
    <h2>Beveiliging</h2>
    <button class="item" data-action="change-pin"><span class="grow">Pincode wijzigen</span><span class="chev">›</span></button>
    <button class="item" data-action="lock"><span class="grow">Nu vergrendelen</span><span class="chev">›</span></button>
    <button class="item danger-text" data-action="wipe"><span class="grow">Alle gegevens wissen</span></button>
  </section>
  <p class="muted small center">Gegevens staan alleen op deze telefoon. Na 1 minuut op de achtergrond vergrendelt de app.</p>`;
}
const TABS = [
    ['overzicht', 'Overzicht', '◎'], ['lasten', 'Lasten', '≡'], ['inkomsten', 'Inkomsten', '↓'],
    ['sparen', 'Sparen', '◫'], ['kalender', 'Kalender', '▦'],
];
function render() {
    if (!state || !session)
        return renderLock();
    const body = { overzicht: viewOverzicht, lasten: viewLasten, inkomsten: viewInkomsten, sparen: viewSparen, kalender: viewKalender, instellingen: viewInstellingen }[view]();
    root.innerHTML = `<main class="view">${body}</main>
  <nav class="tabbar">${TABS.map(([v, l, i]) => `<button class="${view === v ? 'on' : ''}" data-action="go" data-view="${v}"><span class="ti">${i}</span>${l}</button>`).join('')}</nav>`;
}
let onSubmit = null;
let onDelete = null;
function openSheet(title, fields, submit, del, delLabel = 'Verwijderen') {
    onSubmit = submit;
    onDelete = del ?? null;
    const f = (x) => {
        const help = 'help' in x && x.help ? `<small class="muted">${x.help}</small>` : '';
        if (x.type === 'select')
            return `<label>${x.label}<select name="${x.k}">${x.options.map(([v, l]) => `<option value="${esc(v)}" ${v === x.value ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>${help}</label>`;
        if (x.type === 'check')
            return `<label class="check"><input type="checkbox" name="${x.k}" ${x.value ? 'checked' : ''}> ${x.label}</label>${help}`;
        if (x.type === 'color')
            return `<fieldset class="colors"><legend>${x.label}</legend>${PALETTE.map(c => `<label><input type="radio" name="${x.k}" value="${c}" ${c === x.value ? 'checked' : ''}><i style="background:${c}"></i></label>`).join('')}</fieldset>`;
        const attrs = x.type === 'euro' ? 'inputmode="decimal" placeholder="0,00"' : x.type === 'date' ? 'type="date"' : 'type="text"';
        return `<label>${x.label}<input name="${x.k}" ${attrs} value="${esc(x.value)}" ${'required' in x && x.required ? 'required' : ''} autocomplete="off">${help}</label>`;
    };
    sheetEl.innerHTML = `<div class="backdrop" data-action="close"></div>
  <form class="sheet-body" data-form="sheet">
    <div class="sheet-head"><button type="button" class="btn link" data-action="close">Annuleren</button><h2>${title}</h2><button class="btn link strong" type="submit">Bewaar</button></div>
    ${fields.map(f).join('')}
    <p class="error" id="sheet-error"></p>
    ${del ? `<button type="button" class="btn danger wide" data-action="sheet-delete">${delLabel}</button>` : ''}
  </form>`;
    sheetEl.classList.add('open');
}
function closeSheet() { sheetEl.classList.remove('open'); sheetEl.innerHTML = ''; onSubmit = onDelete = null; }
const money = (v, label, allowZero = true) => {
    const c = parseEuro(v || '0');
    if (Number.isNaN(c) || c < 0 || (!allowZero && c === 0))
        throw new Error(`Vul een geldig bedrag in bij "${label}".`);
    return c;
};
const freqOptions = Object.keys(FREQ_LABEL).map(k => [k, FREQ_LABEL[k]]);
function editExpense(id) {
    const s = state, e = s.expenses.find(x => x.id === id);
    openSheet(e ? 'Vaste last' : 'Nieuwe vaste last', [
        { k: 'name', label: 'Naam', type: 'text', value: e?.name ?? '', required: true },
        { k: 'amount', label: 'Bedrag per afschrijving (€)', type: 'euro', value: e ? centsToInput(e.amount) : '' },
        { k: 'freq', label: 'Hoe vaak', type: 'select', value: e?.freq ?? 'month', options: freqOptions, help: 'Eenmalig telt niet mee in de maandverdeling, maar staat wel in de kalender.' },
        { k: 'startDate', label: 'Eerste (of volgende) afschrijving', type: 'date', value: e?.startDate ?? today() },
        { k: 'categoryId', label: 'Categorie', type: 'select', value: e?.categoryId ?? s.categories[0]?.id ?? '', options: s.categories.map(c => [c.id, c.name]) },
        { k: 'note', label: 'Notitie', type: 'text', value: e?.note ?? '' },
        { k: 'active', label: 'Actief (telt mee)', type: 'check', value: e?.active ?? true },
    ], v => {
        const item = {
            id: e?.id ?? crypto.randomUUID(), name: v.name.trim(), amount: money(v.amount, 'Bedrag', false),
            freq: v.freq, startDate: v.startDate || today(), categoryId: v.categoryId, note: v.note.trim() || undefined, active: v.active === 'on',
        };
        if (!item.name)
            return 'Geef de post een naam.';
        s.expenses = e ? s.expenses.map(x => (x.id === e.id ? item : x)) : [...s.expenses, item];
    }, e ? () => { s.expenses = s.expenses.filter(x => x.id !== e.id); } : undefined);
}
function editBudget(id) {
    const s = state, b = s.budgets.find(x => x.id === id);
    openSheet(b ? 'Budget' : 'Nieuw budget', [
        { k: 'name', label: 'Naam', type: 'text', value: b?.name ?? '', required: true },
        { k: 'amount', label: 'Bedrag per maand (€)', type: 'euro', value: b ? centsToInput(b.amount) : '' },
        { k: 'color', label: 'Kleur', type: 'color', value: b?.color ?? PALETTE[s.budgets.length % PALETTE.length] },
    ], v => {
        const item = { id: b?.id ?? crypto.randomUUID(), name: v.name.trim(), amount: money(v.amount, 'Bedrag'), color: v.color || PALETTE[0] };
        if (!item.name)
            return 'Geef het budget een naam.';
        s.budgets = b ? s.budgets.map(x => (x.id === b.id ? item : x)) : [...s.budgets, item];
    }, b ? () => { s.budgets = s.budgets.filter(x => x.id !== b.id); } : undefined);
}
function editPot(id) {
    const s = state, p = s.pots.find(x => x.id === id);
    openSheet(p ? 'Spaarpotje' : 'Nieuw spaarpotje', [
        { k: 'name', label: 'Naam', type: 'text', value: p?.name ?? '', required: true },
        { k: 'monthly', label: 'Bedrag per maand (€)', type: 'euro', value: p ? centsToInput(p.monthly) : '', help: 'Wat er overblijft na alle potjes gaat automatisch naar Vrij sparen.' },
    ], v => {
        const item = { id: p?.id ?? crypto.randomUUID(), name: v.name.trim(), monthly: money(v.monthly, 'Bedrag') };
        if (!item.name)
            return 'Geef het potje een naam.';
        s.pots = p ? s.pots.map(x => (x.id === p.id ? item : x)) : [...s.pots, item];
    }, p ? () => {
        if (s.extras.some(x => x.potId === p.id))
            throw new Error('Er zijn extra inkomsten aan dit potje gekoppeld. Wijzig die eerst.');
        s.pots = s.pots.filter(x => x.id !== p.id);
    } : undefined);
}
function editExtra(id) {
    const s = state, x = s.extras.find(y => y.id === id);
    openSheet(x ? 'Extra inkomst' : 'Nieuwe extra inkomst', [
        { k: 'name', label: 'Naam', type: 'text', value: x?.name ?? '', required: true, help: 'Bijv. belastingteruggave, kinderbijslag, vakantiegeld' },
        { k: 'amount', label: 'Bedrag (€)', type: 'euro', value: x ? centsToInput(x.amount) : '' },
        { k: 'freq', label: 'Hoe vaak', type: 'select', value: x?.freq ?? 'once', options: freqOptions },
        { k: 'date', label: 'Komt binnen op (eerste datum)', type: 'date', value: x?.date ?? today() },
        { k: 'potId', label: 'Komt binnen op', type: 'select',
            value: x?.destination === 'lopende' ? LOPENDE : x?.potId ?? VRIJ,
            options: [[LOPENDE, 'Gezamenlijke lopende rekening'], [VRIJ, 'Vrij sparen'], ...s.pots.map(p => [p.id, `Spaarpotje: ${p.name}`])] },
        { k: 'counts', label: 'Meetellen in de maandverdeling', type: 'check', value: x?.counts ?? false,
            help: 'Alleen bij de lopende rekening en terugkerende inkomsten. Aan = jullie hoeven samen minder naar de lopende over te maken (Coen vult minder aan, spaart meer). Uit = het blijft als extra buffer op de lopende staan.' },
        { k: 'note', label: 'Notitie', type: 'text', value: x?.note ?? '' },
    ], v => {
        const onLopende = v.potId === LOPENDE;
        const fallbackPot = VRIJ;
        const item = {
            id: x?.id ?? crypto.randomUUID(), name: v.name.trim(), amount: money(v.amount, 'Bedrag', false), freq: v.freq,
            date: v.date || today(), potId: onLopende ? fallbackPot : v.potId, note: v.note.trim() || undefined,
            destination: onLopende ? 'lopende' : 'pot', counts: onLopende && v.counts === 'on',
        };
        if (!item.name)
            return 'Geef de inkomst een naam.';
        s.extras = x ? s.extras.map(y => (y.id === x.id ? item : y)) : [...s.extras, item];
    }, x ? () => { s.extras = s.extras.filter(y => y.id !== x.id); } : undefined);
}
function editPerson(i) {
    const s = state, p = s.people[i];
    openSheet(p.name, [
        { k: 'name', label: 'Naam', type: 'text', value: p.name, required: true },
        { k: 'netto', label: 'Netto salaris per maand (€)', type: 'euro', value: centsToInput(p.netto) },
        { k: 'payday', label: 'Loon komt binnen op dag', type: 'select', value: String(payday(p)),
            options: Array.from({ length: 31 }, (_, d) => [String(d + 1), d + 1 === 31 ? '31 (laatste dag van de maand)' : String(d + 1)]),
            help: 'Op deze dag gaat de overboeking naar de lopende (en spaar). Valt het in het weekend vervroegd? Kies de vroegste dag die voorkomt.' },
    ], v => {
        if (!v.name.trim())
            return 'Vul een naam in.';
        s.people[i] = { name: v.name.trim(), netto: money(v.netto, 'Netto salaris'), payday: Number(v.payday) || 25 };
    });
}
function editZakgeld() {
    const s = state;
    openSheet('Zakgeld', [{ k: 'z', label: 'Zakgeld per persoon per maand (€)', type: 'euro', value: centsToInput(s.zakgeld), help: 'Voor jullie allebei hetzelfde bedrag.' }], v => { s.zakgeld = money(v.z, 'Zakgeld'); });
}
function editSaldo() {
    const s = state;
    openSheet('Saldo lopende rekening', [
        { k: 'amount', label: 'Huidig saldo (€)', type: 'euro', value: s.saldo ? centsToInput(s.saldo.amount) : '', help: 'Zoals in je bank-app. Negatief? Zet er een min voor.' },
        { k: 'date', label: 'Datum van dit saldo', type: 'date', value: today() },
    ], v => {
        const amount = parseEuro(v.amount || '');
        if (Number.isNaN(amount))
            return 'Vul een geldig bedrag in.';
        s.saldo = { amount, date: v.date || today() };
    }, s.saldo ? () => { delete s.saldo; } : undefined, 'Saldo wissen');
}
function editMinBuffer() {
    const s = state;
    openSheet('Minimale vrije buffer', [{ k: 'b', label: 'Bedrag (€)', type: 'euro', value: centsToInput(s.minBuffer ?? 0), help: 'Komt bovenop de reservering voor kwartaal- en jaarposten in de aanloopberekening.' }], v => { s.minBuffer = money(v.b, 'Buffer'); });
}
function openInfo(k) {
    const [title, body] = INFO[k] ?? ['Info', ''];
    showSheetHtml(title, `<p>${body}</p>`);
}
function showSheetHtml(title, html) {
    sheetEl.innerHTML = `<div class="backdrop" data-action="close"></div>
  <div class="sheet-body info-sheet"><div class="sheet-head"><span></span><h2>${title}</h2><button type="button" class="btn link strong" data-action="close">Sluit</button></div>${html}</div>`;
    sheetEl.classList.add('open');
}
/** Uitleg bij een melding: wat is er aan de hand, hoe is het berekend en waar zit het in. */
function explain(k) {
    const s = state, p = computePlan(s), [a, b] = s.people;
    const line = (l, v, cls = '') => `<div class="row ${cls}"><span>${l}</span><span>${v}</span></div>`;
    if (k === 'shortage') {
        const extra = p.needLopende - p.needFromSalaries;
        const top = s.expenses.filter(e => e.active && e.freq !== 'once')
            .map(e => ({ e, m: monthlyEquivalent(e.amount, e.freq) })).sort((x, y) => y.m - x.m).slice(0, 6);
        // Mogelijke invoerfouten: een maandelijkse post die erg hoog is t.o.v. het inkomen, of netto niet ingevuld.
        const income = a.netto + b.netto;
        const suspects = s.expenses.filter(e => e.active && e.freq === 'month' && income > 0 && e.amount > income * 0.25 && !/hypotheek|huur/i.test(e.name));
        const tips = [];
        if (!a.netto || !b.netto)
            tips.push(`Het netto salaris van ${esc(!a.netto ? a.name : b.name)} staat op €0. Vul het in bij Inkomsten.`);
        for (const e of suspects)
            tips.push(`<b>${esc(e.name)}</b> staat op ${euro(e.amount)} <i>per maand</i>. Is dat misschien een kwartaal- of jaarbedrag?`);
        const weekly = s.expenses.filter(e => e.active && (e.freq === 'week' || e.freq === '4week'));
        for (const e of weekly)
            tips.push(`<b>${esc(e.name)}</b> staat op ${FREQ_LABEL[e.freq].toLowerCase()} (${euro(monthlyEquivalent(e.amount, e.freq))} p/m). Klopt die frequentie?`);
        showSheetHtml('Tekort per maand', `
      <p>Wat de lopende elke maand nodig heeft is meer dan wat jullie samen na het zakgeld inleggen.</p>
      <div class="card calc">
        ${line('Vaste lasten (gemiddeld p/m)', euro(p.fixedMonthly))}
        ${line('Budgetten', euro(p.budgetMonthly))}
        ${extra ? line('Extra inkomsten op lopende', '− ' + euro(extra)) : ''}
        ${line('<b>Nodig uit salarissen</b>', '<b>' + euro(p.needFromSalaries) + '</b>', 'total')}
        ${line(`${esc(a.name)}: ${euro0(a.netto)} − zakgeld ${euro0(s.zakgeld)}`, euro(p.inleg[0]))}
        ${line(`${esc(b.name)}: ${euro0(b.netto)} − zakgeld ${euro0(s.zakgeld)}`, euro(p.inleg[1]))}
        ${line('<b>Samen beschikbaar</b>', '<b>' + euro(p.inleg[0] + p.inleg[1]) + '</b>', 'total')}
        ${line('<b>Tekort</b>', '<b>' + euro(p.shortage) + '</b>', 'total danger-text')}
      </div>
      ${tips.length ? `<h3>Controleer dit eerst</h3><ul class="tips">${tips.map(t => `<li>${t}</li>`).join('')}</ul>` : ''}
      <h3>Grootste vaste lasten (per maand)</h3>
      <div class="card calc">${top.map(({ e, m }) => `<button class="row link" data-action="edit-expense" data-id="${e.id}"><span>${esc(e.name)}<small class="muted"> · ${FREQ_LABEL[e.freq].toLowerCase()} ${e.freq !== 'month' ? euro0(e.amount) : ''}</small></span><span>${euro(m)} ›</span></button>`).join('')}</div>
      <h3>Budgetten</h3>
      <div class="card calc">${s.budgets.filter(x => x.amount).map(x => `<button class="row link" data-action="edit-budget" data-id="${x.id}"><span>${esc(x.name)}</span><span>${euro(x.amount)} ›</span></button>`).join('') || '<p class="muted small">Geen budgetten.</p>'}</div>
      <p class="muted small">Tik op een regel om hem aan te passen. Oplossen kan door lasten of budgetten te verlagen, het zakgeld te verlagen, of een fout in bedrag of frequentie te herstellen.</p>`);
    }
    else if (k === 'pots') {
        showSheetHtml('Potjes te hoog', `
      <p>Jullie spaarpotjes vragen samen meer dan er per maand naar spaar kan. De potjes onderaan de lijst krijgen daardoor minder dan ingesteld.</p>
      <div class="card calc">
        ${line('Naar spaar per maand', euro(p.spaarStructural))}
        ${s.pots.map(x => line(esc(x.name), '− ' + euro(x.monthly))).join('')}
        ${line('<b>Te kort</b>', '<b>' + euro(p.potShortage) + '</b>', 'total danger-text')}
      </div>
      <p class="muted small">Verlaag één of meer potjes bij Sparen, of zorg dat er meer naar spaar gaat (lagere lasten, budgetten of zakgeld).</p>`);
    }
    else if (k === 'december') {
        showSheetHtml('Prijzen volgend jaar', `<p>Veel vaste lasten veranderen per 1 januari: zorgverzekering, energie, gemeentelijke belastingen, abonnementen. Loop je vaste lasten even na en pas de bedragen aan zodra je de nieuwe prijzen weet. De overboekingen rekenen dan vanzelf mee.</p>`);
    }
}
function editCat(id) {
    const s = state, c = s.categories.find(x => x.id === id);
    openSheet(c ? 'Categorie' : 'Nieuwe categorie', [
        { k: 'name', label: 'Naam', type: 'text', value: c?.name ?? '', required: true },
        { k: 'color', label: 'Kleur', type: 'color', value: c?.color ?? PALETTE[s.categories.length % PALETTE.length] },
    ], v => {
        if (!v.name.trim())
            return 'Vul een naam in.';
        const item = { id: c?.id ?? crypto.randomUUID(), name: v.name.trim(), color: v.color || PALETTE[0] };
        s.categories = c ? s.categories.map(x => (x.id === c.id ? item : x)) : [...s.categories, item];
    }, c ? () => {
        if (s.expenses.some(e => e.categoryId === c.id))
            throw new Error('Deze categorie heeft nog vaste lasten. Verplaats die eerst.');
        s.categories = s.categories.filter(x => x.id !== c.id);
    } : undefined);
}
function changePin() {
    openSheet('Pincode wijzigen', [
        { k: 'a', label: 'Nieuwe pincode (4–6 cijfers)', type: 'text', value: '' },
        { k: 'b', label: 'Herhaal nieuwe pincode', type: 'text', value: '' },
    ], async (v) => {
        if (!/^\d{4,6}$/.test(v.a))
            return 'Gebruik 4 tot 6 cijfers.';
        if (v.a !== v.b)
            return 'De pincodes komen niet overeen.';
        session = await Session.create(v.a);
        alert('Pincode gewijzigd. Maak een nieuwe back-up: oude back-ups openen nog met de oude pincode.');
    });
    sheetEl.querySelectorAll('input[name=a],input[name=b]').forEach(i => { i.type = 'password'; i.inputMode = 'numeric'; });
}
// ---------- back-up ----------
async function exportBackup() {
    const s = state;
    s.lastBackup = new Date().toISOString();
    await session.save(s);
    const vault = await session.seal(s);
    const name = `huishoudbudget-backup-${today()}.json`;
    const file = new File([JSON.stringify(vault)], name, { type: 'application/json' });
    const nav = navigator;
    try {
        if (nav.canShare?.({ files: [file] })) {
            await navigator.share({ files: [file], title: 'Back-up huishoudbudget' });
            render();
            return;
        }
    }
    catch (e) {
        if (e.name === 'AbortError') {
            render();
            return;
        }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    render();
}
function importBackup() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
        const f = input.files?.[0];
        if (!f)
            return;
        if (session && !confirm('Je huidige gegevens worden vervangen door de back-up. Doorgaan?'))
            return;
        try {
            await restoreVault(await f.text());
            alert('Back-up teruggezet. Ontgrendel met de pincode die bij deze back-up hoort.');
            lock();
        }
        catch (e) {
            alert(e.message);
        }
    };
    input.click();
}
// ---------- events ----------
document.addEventListener('click', async (ev) => {
    const t = ev.target.closest('[data-action]');
    if (!t)
        return;
    const id = t.dataset.id;
    switch (t.dataset.action) {
        case 'go':
            view = t.dataset.view;
            render();
            window.scrollTo(0, 0);
            break;
        case 'lastentab':
            lastenTab = t.dataset.tab;
            render();
            break;
        case 'edit-expense':
            editExpense(id);
            break;
        case 'edit-budget':
            editBudget(id);
            break;
        case 'edit-pot':
            editPot(id);
            break;
        case 'edit-extra':
            editExtra(id);
            break;
        case 'edit-person':
            editPerson(Number(id));
            break;
        case 'edit-zakgeld':
            editZakgeld();
            break;
        case 'edit-saldo':
            editSaldo();
            break;
        case 'edit-minbuffer':
            editMinBuffer();
            break;
        case 'info':
            openInfo(t.dataset.k);
            break;
        case 'explain':
            explain(t.dataset.k);
            break;
        case 'edit-cat':
            editCat(id);
            break;
        case 'change-pin':
            changePin();
            break;
        case 'close':
            closeSheet();
            break;
        case 'sheet-delete':
            if (onDelete && confirm('Weet je het zeker?')) {
                try {
                    await onDelete();
                    closeSheet();
                    await commit();
                }
                catch (e) {
                    document.getElementById('sheet-error').textContent = e.message;
                }
            }
            break;
        case 'export':
            await exportBackup();
            break;
        case 'import':
            importBackup();
            break;
        case 'lock':
            lock();
            break;
        case 'wipe':
            if (confirm('Alle gegevens op deze telefoon wissen? Dit kan niet ongedaan worden gemaakt.') && confirm('Echt zeker? Zonder back-up ben je alles kwijt.')) {
                await wipe();
                session = null;
                state = null;
                lockMode = 'create';
                renderLock();
            }
            break;
    }
});
document.addEventListener('submit', async (ev) => {
    const form = ev.target;
    ev.preventDefault();
    if (form.dataset.form === 'pin')
        return handlePin(form.elements.namedItem('pin').value);
    if (form.dataset.form === 'sheet' && onSubmit) {
        const fd = new FormData(form);
        const v = {};
        fd.forEach((val, k) => (v[k] = String(val)));
        try {
            const err = await onSubmit(v);
            if (err) {
                document.getElementById('sheet-error').textContent = err;
                return;
            }
            closeSheet();
            await commit();
        }
        catch (e) {
            document.getElementById('sheet-error').textContent = e.message;
        }
    }
});
// ---------- start ----------
(async () => {
    lockMode = (await loadVault()) ? 'unlock' : 'create';
    renderLock();
    if ('serviceWorker' in navigator && location.protocol === 'https:')
        navigator.serviceWorker.register('./sw.js');
})();
