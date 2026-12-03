// Schermen van de app. Bewust zonder framework: één bestand, makkelijk te onderhouden.
import { computePlan, computeCalendar, monthlyEquivalent, countsOnLopende, parseEuro, euro, euro0, FREQ_LABEL, } from './calc.js';
import { Session, loadVault, restoreVault, wipe } from './store.js';
import { defaultState, PALETTE } from './defaults.js';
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
        state = r.state;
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
function viewOverzicht() {
    const s = state, p = computePlan(s), cal = computeCalendar(s, new Date());
    const [a, b] = s.people;
    const warn = [];
    if (!a.netto && !b.netto)
        warn.push(`<div class="card info">Vul eerst jullie netto salarissen in bij <b>Inkomsten</b>.</div>`);
    if (p.shortage)
        warn.push(`<div class="card danger"><b>Tekort van ${euro(p.shortage)} per maand.</b> De inleg is lager dan wat de lopende nodig heeft. Verlaag budgetten of lasten.</div>`);
    if (p.surplusOnLopende)
        warn.push(`<div class="card info">${esc(b.name)} legt ${euro(p.surplusOnLopende)} meer in dan de lopende nodig heeft. Dat blijft als extra buffer op de lopende staan.</div>`);
    if (p.potShortage)
        warn.push(`<div class="card warn">De vaste potbedragen zijn ${euro(p.potShortage)} hoger dan er te sparen valt. Niet alle potjes krijgen hun volle bedrag.</div>`);
    if (cal.startBuffer)
        warn.push(`<div class="card warn"><b>Aanloop: ${euro0(cal.startBuffer)} eenmalig extra op de lopende.</b> De reservering is nog niet opgebouwd: kwartaal- of jaarposten gaan eerder af, of meegetelde extra inkomsten komen later binnen.</div>`);
    const days = s.lastBackup ? (Date.now() - Date.parse(s.lastBackup)) / 86400000 : Infinity;
    if (days > 30)
        warn.push(`<div class="card warn">${s.lastBackup ? `Laatste back-up ${Math.floor(days)} dagen geleden.` : 'Je hebt nog geen back-up gemaakt.'} <button class="btn small" data-action="export">Nu maken</button></div>`);
    if (new Date().getMonth() === 11)
        warn.push(`<div class="card info">December: check of je vaste lasten voor volgend jaar in prijs veranderen.</div>`);
    const potName = (id) => s.pots.find(x => x.id === id)?.name ?? '';
    const legend = p.byCategory.map(c => `<li><i class="sw" style="background:${catOf(c.categoryId).color}"></i>${esc(catOf(c.categoryId).name)}<span>${euro(c.amount)}</span></li>`).join('');
    return header('Overzicht', `<button class="icon" data-action="go" data-view="instellingen" aria-label="Instellingen">⚙︎</button>`) + `
  <p class="muted lead">Wat er elke maand van jullie loon naar welke rekening gaat.</p>
  ${warn.join('')}
  <section class="card person">
    <h2>${esc(a.name)} <span class="muted">· 2 overboekingen</span></h2>
    <div class="row"><span>→ Lopende rekening</span><b>${euro(p.transfers.topperToLopende)}</b></div>
    <div class="row"><span>→ Spaarrekening</span><b>${euro(p.transfers.topperToSpaar)}</b></div>
    <div class="row muted"><span>Zakgeld blijft op eigen rekening</span><span>${euro(Math.min(s.zakgeld, a.netto))}</span></div>
  </section>
  <section class="card person">
    <h2>${esc(b.name)} <span class="muted">· 1 overboeking</span></h2>
    <div class="row"><span>→ Lopende rekening</span><b>${euro(p.transfers.partnerToLopende)}</b></div>
    <div class="row muted"><span>Zakgeld blijft op eigen rekening</span><span>${euro(Math.min(s.zakgeld, b.netto))}</span></div>
  </section>
  <section class="card">
    <h2>Lopende rekening</h2>
    <div class="row"><span>Vaste lasten (gemiddeld)</span><span>${euro(p.fixedMonthly)}</span></div>
    <div class="row"><span>Budgetten</span><span>${euro(p.budgetMonthly)}</span></div>
    <div class="row total"><span>Nodig per maand</span><b>${euro(p.needLopende)}</b></div>
    ${p.extraOnLopende ? `<div class="row"><span>Extra inkomsten op lopende</span><span>− ${euro(p.needLopende - p.needFromSalaries)}</span></div>
    <div class="row total"><span>Uit salarissen</span><b>${euro(p.needFromSalaries)}</b></div>` : ''}
    <div class="row muted"><span>Hoogste reservering jaarposten</span><span>${euro0(cal.peak)}</span></div>
  </section>
  <section class="card">
    <h2>Vaste lasten per categorie</h2>
    ${p.byCategory.length ? `<div class="donutwrap">${donut(p.byCategory.map(c => ({ value: c.amount, color: catOf(c.categoryId).color })), euro0(p.fixedMonthly))}</div>
    <ul class="legendlist">${legend}</ul>` : `<p class="muted">Nog geen vaste lasten. Voeg ze toe bij <b>Lasten</b>.</p>`}
  </section>
  <section class="card">
    <h2>Spaarpotjes deze maand</h2>
    ${p.potAllocation.map(x => `<div class="row"><span>${esc(potName(x.potId))}</span><span>${euro(x.amount)}</span></div>`).join('')}
    <div class="row total"><span>Totaal sparen</span><b>${euro(p.spaarTotal)}</b></div>
  </section>`;
}
function viewLasten() {
    const s = state;
    const seg = `<div class="seg"><button class="${lastenTab === 'vast' ? 'on' : ''}" data-action="lastentab" data-tab="vast">Vaste lasten</button>
    <button class="${lastenTab === 'budget' ? 'on' : ''}" data-action="lastentab" data-tab="budget">Budgetten</button></div>`;
    if (lastenTab === 'budget') {
        const total = s.budgets.reduce((t, b) => t + b.amount, 0);
        return header('Lasten') + seg + `
    <p class="muted lead">Maandbudget voor variabele uitgaven op de lopende rekening.</p>
    <section class="card list">
      ${s.budgets.map(b => `<button class="item" data-action="edit-budget" data-id="${b.id}">
        <i class="dot" style="background:${b.color}"></i><span class="grow">${esc(b.name)}</span><b>${euro(b.amount)}</b></button>`).join('')}
      <div class="row total"><span>Totaal per maand</span><b>${euro(total)}</b></div>
    </section>
    <button class="btn primary wide" data-action="edit-budget">+ Budget toevoegen</button>`;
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
    ${groups || '<p class="muted lead">Nog geen vaste lasten.</p>'}
    ${orphans.length ? `<section class="card list"><h2>Zonder categorie</h2>${orphans.map(itemRow).join('')}</section>` : ''}
    ${once.length ? `<section class="card list"><h2>Eenmalig <span class="muted right">buiten begroting</span></h2>${once.map(itemRow).join('')}</section>` : ''}
    <button class="btn primary wide" data-action="edit-expense">+ Vaste last toevoegen</button>`;
}
function itemRow(e) {
    const m = monthlyEquivalent(e.amount, e.freq);
    const sub = e.freq === 'once' ? fmtDate(e.startDate) : e.freq === 'month' ? FREQ_LABEL[e.freq] : `${FREQ_LABEL[e.freq]} · ${euro(m)} p/m`;
    return `<button class="item ${e.active ? '' : 'off'}" data-action="edit-expense" data-id="${e.id}">
    <span class="grow">${esc(e.name)}<small>${sub}${e.active ? '' : ' · uit'}</small></span><b>${euro(e.amount)}</b></button>`;
}
function viewInkomsten() {
    const s = state;
    const potName = (id) => s.pots.find(x => x.id === id)?.name ?? '—';
    const extras = [...s.extras].sort((a, b) => a.date.localeCompare(b.date));
    return header('Inkomsten') + `
  <section class="card list">
    <h2>Netto salaris per maand</h2>
    ${s.people.map((p, i) => `<button class="item" data-action="edit-person" data-id="${i}"><span class="grow">${esc(p.name)}<small>${i === 0 ? 'Vult de lopende aan, rest naar spaar' : 'Alles na zakgeld naar de lopende'}</small></span><b>${euro(p.netto)}</b></button>`).join('')}
    <button class="item" data-action="edit-zakgeld"><span class="grow">Zakgeld per persoon<small>Blijft op ieders eigen rekening</small></span><b>${euro(s.zakgeld)}</b></button>
  </section>
  <section class="card list">
    <h2>Extra inkomsten</h2>
    <p class="muted small">Kinderbijslag, toeslag, teruggave, vakantiegeld. Kies per post of het op een spaarpotje of op de lopende binnenkomt. Alleen terugkerende inkomsten op de lopende die je laat meetellen, veranderen de maandverdeling.</p>
    ${extras.map(x => `<button class="item" data-action="edit-extra" data-id="${x.id}"><span class="grow">${esc(x.name)}<small>${FREQ_LABEL[x.freq]} · ${fmtDate(x.date)} · ${destLabel(x, potName)}</small></span><b>${euro(x.amount)}</b></button>`).join('') || '<p class="muted">Nog niets toegevoegd.</p>'}
  </section>
  <button class="btn primary wide" data-action="edit-extra">+ Extra inkomst toevoegen</button>`;
}
function destLabel(x, potName) {
    if (x.destination !== 'lopende')
        return `naar ${esc(potName(x.potId))}`;
    return countsOnLopende(x) ? `op lopende · telt mee (${euro(monthlyEquivalent(x.amount, x.freq))} p/m)` : 'op lopende · extra buffer';
}
function viewSparen() {
    const s = state, p = computePlan(s);
    const alloc = (id) => p.potAllocation.find(x => x.potId === id)?.amount ?? 0;
    return header('Sparen') + `
  <p class="muted lead">Wat er overblijft gaat naar de spaarrekening. Vaste potjes krijgen eerst hun bedrag; de rest gaat naar de restpot.</p>
  <section class="card list">
    ${s.pots.map(x => `<button class="item" data-action="edit-pot" data-id="${x.id}"><span class="grow">${esc(x.name)}<small>${x.isRest ? 'Restpot' : `Vast ${euro(x.monthly)} p/m`}${x.goal ? ` · doel ${euro0(x.goal)}` : ''}</small></span><b>${euro(alloc(x.id))}</b></button>`).join('')}
    <div class="row total"><span>Totaal deze maand</span><b>${euro(p.spaarTotal)}</b></div>
  </section>
  <button class="btn primary wide" data-action="edit-pot">+ Spaarpotje toevoegen</button>`;
}
function viewKalender() {
    const cal = computeCalendar(state, new Date());
    return header('Jaarkalender') + `
  <p class="muted lead">Komende 12 maanden. De lijn is wat er voor kwartaal- en jaarposten op de lopende moet blijven staan.</p>
  <section class="card">${calendarChart()}
    <div class="row"><span>Eenmalige aanloop</span><b>${euro0(cal.startBuffer)}</b></div>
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
        { k: 'isRest', label: 'Dit is de restpot (krijgt wat overblijft)', type: 'check', value: p?.isRest ?? false },
        { k: 'monthly', label: 'Vast bedrag per maand (€)', type: 'euro', value: p ? centsToInput(p.monthly) : '', help: 'Niet van toepassing op de restpot.' },
        { k: 'goal', label: 'Doelbedrag (optioneel, alleen ter info)', type: 'euro', value: p?.goal ? centsToInput(p.goal) : '' },
    ], v => {
        const isRest = v.isRest === 'on';
        const item = { id: p?.id ?? crypto.randomUUID(), name: v.name.trim(), isRest, monthly: isRest ? 0 : money(v.monthly, 'Vast bedrag'), goal: v.goal ? money(v.goal, 'Doelbedrag') || undefined : undefined };
        if (!item.name)
            return 'Geef het potje een naam.';
        let pots = p ? s.pots.map(x => (x.id === p.id ? item : x)) : [...s.pots, item];
        if (isRest)
            pots = pots.map(x => (x.id === item.id ? x : { ...x, isRest: false }));
        s.pots = pots;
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
        { k: 'date', label: 'Verwachte (eerste) datum', type: 'date', value: x?.date ?? today() },
        { k: 'potId', label: 'Komt binnen op', type: 'select',
            value: x?.destination === 'lopende' ? LOPENDE : x?.potId ?? s.pots.find(p => p.isRest)?.id ?? s.pots[0]?.id ?? '',
            options: [[LOPENDE, 'Gezamenlijke lopende rekening'], ...s.pots.map(p => [p.id, `Spaarpotje: ${p.name}`])] },
        { k: 'counts', label: 'Meetellen in de maandverdeling', type: 'check', value: x?.counts ?? false,
            help: 'Alleen bij de lopende rekening en terugkerende inkomsten. Aan = jullie hoeven samen minder naar de lopende over te maken (Coen vult minder aan, spaart meer). Uit = het blijft als extra buffer op de lopende staan.' },
        { k: 'note', label: 'Notitie', type: 'text', value: x?.note ?? '' },
    ], v => {
        const onLopende = v.potId === LOPENDE;
        const fallbackPot = s.pots.find(p => p.isRest)?.id ?? s.pots[0]?.id ?? '';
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
    ], v => {
        if (!v.name.trim())
            return 'Vul een naam in.';
        s.people[i] = { name: v.name.trim(), netto: money(v.netto, 'Netto salaris') };
    });
}
function editZakgeld() {
    const s = state;
    openSheet('Zakgeld', [{ k: 'z', label: 'Zakgeld per persoon per maand (€)', type: 'euro', value: centsToInput(s.zakgeld), help: 'Voor jullie allebei hetzelfde bedrag.' }], v => { s.zakgeld = money(v.z, 'Zakgeld'); });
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
