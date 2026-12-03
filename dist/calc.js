// Rekenkern van de app. Bevat geen schermcode, zodat alles los te testen is.
// Alle bedragen zijn in centen (hele getallen) om afrondingsfouten te voorkomen.
export const FREQ_LABEL = {
    week: 'Per week',
    '4week': 'Per 4 weken',
    month: 'Per maand',
    quarter: 'Per kwartaal',
    halfyear: 'Per halfjaar',
    year: 'Per jaar',
    once: 'Eenmalig',
};
/** Telt deze extra inkomst mee in de maandverdeling? Alleen terugkerend + op de lopende + aangevinkt. */
export const countsOnLopende = (x) => x.destination === 'lopende' && !!x.counts && x.freq !== 'once';
/** Maandbedrag van een terugkerende post. Eenmalig telt niet mee (buiten begroting). */
export function monthlyEquivalent(amount, freq) {
    switch (freq) {
        case 'week': return (amount * 52) / 12;
        case '4week': return (amount * 13) / 12;
        case 'month': return amount;
        case 'quarter': return amount / 3;
        case 'halfyear': return amount / 6;
        case 'year': return amount / 12;
        case 'once': return 0;
    }
}
const ceilEuro = (cents) => Math.ceil(cents / 100 - 1e-9) * 100;
export function computePlan(s, today = new Date()) {
    const active = s.expenses.filter(e => e.active && e.freq !== 'once');
    const fixedMonthly = active.reduce((t, e) => t + monthlyEquivalent(e.amount, e.freq), 0);
    const budgetMonthly = s.budgets.reduce((t, b) => t + b.amount, 0);
    const needLopende = ceilEuro(fixedMonthly + budgetMonthly);
    // Extra inkomsten op de lopende verlagen wat de salarissen moeten aanvullen. Naar beneden
    // afgerond, zodat de lopende nooit tekortkomt door afronding.
    const extraOnLopende = s.extras.filter(countsOnLopende).reduce((t, x) => t + monthlyEquivalent(x.amount, x.freq), 0);
    const needFromSalaries = Math.max(0, needLopende - Math.floor(extraOnLopende / 100) * 100);
    const inleg = [
        Math.max(0, s.people[0].netto - s.zakgeld),
        Math.max(0, s.people[1].netto - s.zakgeld),
    ];
    const partnerToLopende = inleg[1];
    const base = Math.max(0, needFromSalaries - partnerToLopende);
    // Saldo-correctie: staat er (verwacht) meer of minder op de lopende dan de buffer die nodig is,
    // dan past Coen zijn overboeking naar de lopende eenmalig aan. Partner blijft altijd gelijk.
    const runway = computeRunway(s, today);
    let topperToLopende = runway.applies ? Math.max(0, needFromSalaries - partnerToLopende - runway.diff) : base;
    const saldoCorrection = topperToLopende - base;
    let topperToSpaar = inleg[0] - topperToLopende;
    let shortage = 0;
    if (topperToSpaar < 0) {
        shortage = -topperToSpaar;
        topperToLopende = inleg[0];
        topperToSpaar = 0;
    }
    const surplusOnLopende = Math.max(0, partnerToLopende - needFromSalaries);
    const spaarTotal = topperToSpaar;
    // Spaarpotjes: eerst vaste bedragen, rest naar de restpot.
    const fixedPots = s.pots.filter(p => !p.isRest);
    const fixedSum = fixedPots.reduce((t, p) => t + p.monthly, 0);
    let available = spaarTotal;
    const potAllocation = [];
    for (const p of fixedPots) {
        const amt = Math.min(p.monthly, Math.max(0, available));
        potAllocation.push({ potId: p.id, amount: amt });
        available -= amt;
    }
    const potShortage = Math.max(0, fixedSum - spaarTotal);
    const rest = s.pots.find(p => p.isRest);
    if (rest)
        potAllocation.push({ potId: rest.id, amount: Math.max(0, available) });
    const catMap = new Map();
    for (const e of active) {
        catMap.set(e.categoryId, (catMap.get(e.categoryId) ?? 0) + monthlyEquivalent(e.amount, e.freq));
    }
    const byCategory = [...catMap.entries()]
        .map(([categoryId, amount]) => ({ categoryId, amount }))
        .sort((a, b) => b.amount - a.amount);
    return {
        fixedMonthly, budgetMonthly, needLopende, extraOnLopende, needFromSalaries, inleg,
        transfers: { topperToLopende, topperToSpaar, partnerToLopende },
        spaarTotal, shortage, saldoCorrection, runway, surplusOnLopende, potAllocation, potShortage, byCategory,
    };
}
// ---------- Jaarkalender ----------
function parseDate(d) {
    const [y, m, day] = d.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, day));
}
function addMonths(d, n) {
    const r = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
    const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
    r.setUTCDate(Math.min(d.getUTCDate(), last));
    return r;
}
const monthKey = (d) => d.getUTCFullYear() * 12 + d.getUTCMonth();
/** Alle data waarop een post afgaat/binnenkomt, binnen [from, to] (inclusief, UTC-dagen). */
export function occurrenceDates(e, from, to) {
    const start = parseDate(e.startDate);
    const out = [];
    if (e.freq === 'once')
        return start >= from && start <= to ? [start] : [];
    const stepDays = e.freq === 'week' ? 7 : e.freq === '4week' ? 28 : 0;
    const stepMonths = { month: 1, quarter: 3, halfyear: 6, year: 12 }[e.freq] ?? 1;
    let d = start;
    for (let i = 1; d <= to && i < 50000; i++) {
        if (d >= from)
            out.push(d);
        d = stepDays ? new Date(start.getTime() + stepDays * i * 86400000) : addMonths(start, stepMonths * i);
    }
    return out;
}
/** Alle afschrijvingsmomenten (maand-index) van een post binnen [fromKey, toKey]. */
export function occurrences(e, fromKey, toKey) {
    const from = new Date(Date.UTC(Math.floor(fromKey / 12), fromKey % 12, 1));
    const to = new Date(Date.UTC(Math.floor(toKey / 12), (toKey % 12) + 1, 0));
    return occurrenceDates(e, from, to).map(monthKey);
}
const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
/**
 * Twaalf maanden vanaf `from`. Niet-maandelijkse posten bouwen elke maand hun maandbedrag op
 * en worden afgeboekt in de maand dat ze afgaan. `startBuffer` is het eenmalige aanloopbedrag
 * dat nodig is zodat de reservering nooit negatief wordt; `peak` is de hoogste stand.
 */
export function computeCalendar(s, from) {
    const fromKey = from.getUTCFullYear() * 12 + from.getUTCMonth();
    const toKey = fromKey + 11;
    const months = [];
    for (let k = fromKey; k <= toKey; k++) {
        months.push({ key: k, label: `${MONTHS[k % 12]} ${String(Math.floor(k / 12)).slice(2)}`,
            charges: 0, reservedCharges: 0, onceCharges: 0, incomeOnLopende: 0, reservation: 0, items: [] });
    }
    let accrual = 0;
    // Extra inkomsten op de lopende. Telt een niet-maandelijkse inkomst mee in de verdeling,
    // dan wordt er elke maand al op 'gerekend' terwijl het geld pas later binnenkomt. Dat
    // verschil loopt via dezelfde reservering, zodat de app ook hier het aanloopbedrag ziet.
    const receivedReserved = new Array(12).fill(0);
    for (const x of s.extras.filter(e => e.destination === 'lopende')) {
        const timed = countsOnLopende(x) && x.freq !== 'month';
        if (timed)
            accrual -= monthlyEquivalent(x.amount, x.freq);
        for (const k of occurrences({ startDate: x.date, freq: x.freq }, fromKey, toKey)) {
            const m = months[k - fromKey];
            m.incomeOnLopende += x.amount;
            if (timed)
                receivedReserved[k - fromKey] += x.amount;
            m.items.push({ name: x.name, amount: x.amount, once: x.freq === 'once', income: true });
        }
    }
    for (const e of s.expenses.filter(x => x.active)) {
        const reserved = e.freq !== 'month' && e.freq !== 'once';
        if (reserved)
            accrual += monthlyEquivalent(e.amount, e.freq);
        for (const k of occurrences(e, fromKey, toKey)) {
            const m = months[k - fromKey];
            if (e.freq === 'once')
                m.onceCharges += e.amount;
            else {
                m.charges += e.amount;
                if (reserved)
                    m.reservedCharges += e.amount;
            }
            m.items.push({ name: e.name, amount: e.amount, once: e.freq === 'once' });
        }
    }
    let bal = 0, min = 0;
    const raw = [];
    for (const [i, m] of months.entries()) {
        bal += accrual - m.reservedCharges + receivedReserved[i];
        raw.push(bal);
        min = Math.min(min, bal);
    }
    const startBuffer = ceilEuro(-min);
    let peak = 0;
    months.forEach((m, i) => { m.reservation = raw[i] + startBuffer; peak = Math.max(peak, m.reservation); });
    return { months, startBuffer, peak: ceilEuro(peak) };
}
const MONTH_FULL = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const utcDay = (d) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
/**
 * Wat er aan het eind van deze maand op de lopende staat, en wat er nodig is als buffer
 * voor de kwartaal- en jaarposten van de 12 maanden daarna (+ de minimale vrije buffer).
 * Overboekingen voor volgende maand zitten hier niet in: die vullen de maandlasten aan.
 */
export function computeRunway(s, now = new Date()) {
    const today = utcDay(now);
    const y = today.getUTCFullYear(), m = today.getUTCMonth();
    const endOfMonth = new Date(Date.UTC(y, m + 1, 0));
    const daysInMonth = endOfMonth.getUTCDate();
    const saldoDate = s.saldo ? parseDate(s.saldo.date) : null;
    const applies = !!saldoDate && saldoDate.getUTCFullYear() === y && saldoDate.getUTCMonth() === m && saldoDate <= today;
    const ref = applies ? saldoDate : today;
    const after = new Date(ref.getTime() + 86400000); // afschrijvingen op de saldodag zijn al verwerkt
    let remainingCharges = 0;
    for (const e of s.expenses) {
        if (!e.active || e.freq === 'once')
            continue;
        remainingCharges += occurrenceDates(e, after, endOfMonth).length * e.amount;
    }
    let incoming = 0;
    for (const x of s.extras) {
        if (x.destination !== 'lopende')
            continue;
        incoming += occurrenceDates({ startDate: x.date, freq: x.freq }, after, endOfMonth).length * x.amount;
    }
    const daysLeft = daysInMonth - ref.getUTCDate();
    const budgetMonthly = s.budgets.reduce((t, b) => t + b.amount, 0);
    const remainingBudget = Math.round((budgetMonthly * daysLeft) / daysInMonth);
    const saldo = s.saldo?.amount ?? 0;
    const expectedEnd = saldo - remainingCharges - remainingBudget + incoming;
    const next = new Date(Date.UTC(y, m + 1, 1));
    const requiredBuffer = computeCalendar(s, next).startBuffer + (s.minBuffer ?? 0);
    const rawDiff = expectedEnd - requiredBuffer;
    const diff = rawDiff >= 0 ? Math.floor(rawDiff / 100) * 100 : -ceilEuro(-rawDiff);
    return {
        hasSaldo: !!s.saldo, applies, refDate: ref.toISOString().slice(0, 10), saldo,
        remainingCharges, remainingBudget, incoming, expectedEnd, requiredBuffer, diff,
        nextMonth: MONTH_FULL[next.getUTCMonth()], daysLeft,
    };
}
/** Komende afschrijvingen en inkomsten op de lopende in de komende `days` dagen. */
export function upcoming(s, now = new Date(), days = 30) {
    const from = utcDay(now), to = new Date(from.getTime() + days * 86400000);
    const out = [];
    for (const e of s.expenses.filter(x => x.active)) {
        for (const d of occurrenceDates(e, from, to))
            out.push({ date: d.toISOString().slice(0, 10), name: e.name, amount: e.amount, income: false, once: e.freq === 'once', categoryId: e.categoryId });
    }
    for (const x of s.extras.filter(x => x.destination === 'lopende')) {
        for (const d of occurrenceDates({ startDate: x.date, freq: x.freq }, from, to))
            out.push({ date: d.toISOString().slice(0, 10), name: x.name, amount: x.amount, income: true, once: x.freq === 'once' });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
}
// ---------- Hulpfuncties ----------
/** "1.234,56" / "1234.56" / "€ 12" → centen. Ongeldig → NaN. */
export function parseEuro(input) {
    let t = input.replace(/[€\s]/g, '');
    if (t.includes(','))
        t = t.replace(/\./g, '').replace(',', '.');
    if (!/^-?\d*\.?\d*$/.test(t) || t === '' || t === '.')
        return NaN;
    return Math.round(parseFloat(t) * 100);
}
const fmt = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const fmt0 = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
export const euro = (cents) => fmt.format(cents / 100);
export const euro0 = (cents) => fmt0.format(Math.round(cents / 100));
