// Rekenkern van de app. Bevat geen schermcode, zodat alles los te testen is.
// Alle bedragen zijn in centen (hele getallen) om afrondingsfouten te voorkomen.

export type Freq = 'week' | '4week' | 'month' | 'quarter' | 'halfyear' | 'year' | 'once';

export const FREQ_LABEL: Record<Freq, string> = {
  week: 'Per week',
  '4week': 'Per 4 weken',
  month: 'Per maand',
  quarter: 'Per kwartaal',
  halfyear: 'Per halfjaar',
  year: 'Per jaar',
  once: 'Eenmalig',
};

export interface Person { name: string; netto: number; payday?: number /* dag van de maand, standaard 25 */ }
export interface Category { id: string; name: string; color: string }
export interface Expense {
  id: string; name: string; amount: number; freq: Freq;
  startDate: string; // YYYY-MM-DD: eerste (of enige) afschrijving
  categoryId: string; note?: string; active: boolean;
}
export interface Budget { id: string; name: string; amount: number; color: string }
export interface Pot { id: string; name: string; monthly: number; isRest?: boolean /* verouderd */ }

/** Pseudo-potje: wat overblijft na de vaste potjes. */
export const VRIJ = '__vrij';
export interface ExtraIncome {
  id: string; name: string; amount: number; freq: Freq;
  date: string; potId: string; note?: string;
  /** Waar het geld binnenkomt. Ontbreekt = spaarpotje (oude gegevens). */
  destination?: 'pot' | 'lopende';
  /** Alleen bij 'lopende': telt mee in de maandverdeling (verlaagt wat er van de salarissen naar de lopende moet). */
  counts?: boolean;
}

/** Telt deze extra inkomst mee in de maandverdeling? Alleen terugkerend + op de lopende + aangevinkt. */
export const countsOnLopende = (x: ExtraIncome) => x.destination === 'lopende' && !!x.counts && x.freq !== 'once';
export interface State {
  version: 1;
  people: [Person, Person]; // [0] = vult aan (Coen), [1] = doet één overboeking (partner)
  zakgeld: number;
  categories: Category[];
  expenses: Expense[];
  budgets: Budget[];
  pots: Pot[];
  extras: ExtraIncome[];
  lastBackup?: string;
  /** Handmatig ingevoerd saldo van de gezamenlijke lopende rekening. */
  saldo?: { amount: number; date: string };
  /** Bedrag dat minimaal als vrije buffer op de lopende moet blijven staan. */
  minBuffer?: number;
}

/** Maandbedrag van een terugkerende post. Eenmalig telt niet mee (buiten begroting). */
export function monthlyEquivalent(amount: number, freq: Freq): number {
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

const ceilEuro = (cents: number) => Math.ceil(cents / 100 - 1e-9) * 100;

export interface Plan {
  fixedMonthly: number;      // vaste lasten per maand (onafgerond)
  budgetMonthly: number;     // variabele budgetten per maand
  needLopende: number;       // nodig op lopende, naar boven afgerond op hele euro's
  extraOnLopende: number;    // extra inkomsten die op de lopende binnenkomen en meetellen (per maand)
  needFromSalaries: number;  // nodig op lopende min die extra inkomsten, afgerond op hele euro's
  inleg: [number, number];
  transfers: {
    topperToLopende: number; // jij: aanvulling lopende
    topperToSpaar: number;   // jij: rest naar spaar
    partnerToLopende: number;// partner: alles na zakgeld
  };
  spaarTotal: number;        // wat er deze keer echt naar spaar gaat (incl. saldo-correctie)
  spaarStructural: number;   // normaal maandbedrag naar spaar (zonder eenmalige correctie)
  shortage: number;          // tekort op de lopende (0 = geen)
  correctionRest: number;    // deel van de correctie dat niet uit één salaris past (vanaf spaar bijboeken)
  saldoCorrection: number;   // eenmalige correctie op Coens overboeking naar lopende o.b.v. saldo (+ = meer)
  runway: Runway;
  surplusOnLopende: number;  // partner legt meer in dan nodig
  potAllocation: { potId: string; amount: number }[];
  potShortage: number;       // vaste potbedragen hoger dan beschikbaar
  vrijSparen: number;        // wat overblijft na de vaste potjes (normaal maandbedrag)
  byCategory: { categoryId: string; amount: number }[];
}

export function computePlan(s: State, today: Date = new Date()): Plan {
  const active = s.expenses.filter(e => e.active && e.freq !== 'once');
  const fixedMonthly = active.reduce((t, e) => t + monthlyEquivalent(e.amount, e.freq), 0);
  const budgetMonthly = s.budgets.reduce((t, b) => t + b.amount, 0);
  const needLopende = ceilEuro(fixedMonthly + budgetMonthly);
  // Extra inkomsten op de lopende verlagen wat de salarissen moeten aanvullen. Naar beneden
  // afgerond, zodat de lopende nooit tekortkomt door afronding.
  const extraOnLopende = s.extras.filter(countsOnLopende).reduce((t, x) => t + monthlyEquivalent(x.amount, x.freq), 0);
  const needFromSalaries = Math.max(0, needLopende - Math.floor(extraOnLopende / 100) * 100);

  const inleg: [number, number] = [
    Math.max(0, s.people[0].netto - s.zakgeld),
    Math.max(0, s.people[1].netto - s.zakgeld),
  ];

  const partnerToLopende = inleg[1];
  // Structureel tekort: wat de lopende elke maand nodig heeft vs. wat jullie samen inleggen.
  // (Staat los van een eenmalige saldo-correctie.)
  const shortage = Math.max(0, needFromSalaries - inleg[0] - inleg[1]);
  const base = Math.min(inleg[0], Math.max(0, needFromSalaries - partnerToLopende));
  // Saldo-correctie: staat er (verwacht) meer of minder op de lopende dan nodig, dan past Coen
  // zijn overboeking naar de lopende eenmalig aan. Partner blijft altijd gelijk.
  const runway = computeRunway(s, today, { coen: base, partner: partnerToLopende });
  const wanted = runway.applies ? base + runway.correction : base;
  const topperToLopende = Math.min(inleg[0], Math.max(0, wanted));
  const saldoCorrection = topperToLopende - base;
  // Past de correctie niet in één overboeking? Dan het restant vanaf spaar bijboeken.
  const correctionRest = Math.max(0, wanted - inleg[0]);
  const topperToSpaar = inleg[0] - topperToLopende;
  const surplusOnLopende = Math.max(0, partnerToLopende - needFromSalaries);
  const spaarTotal = topperToSpaar;
  // Potjes verdelen we over het normale maandbedrag: een eenmalige saldo-correctie
  // verandert de afspraken per potje niet (die wordt apart getoond).
  const spaarStructural = Math.max(0, inleg[0] - Math.min(base, inleg[0]));

  // Spaarpotjes: elk potje zijn vaste bedrag, wat overblijft is 'vrij sparen'.
  const fixedPots = s.pots;
  const fixedSum = fixedPots.reduce((t, p) => t + p.monthly, 0);
  let available = spaarStructural;
  const potAllocation: { potId: string; amount: number }[] = [];
  for (const p of fixedPots) {
    const amt = Math.min(p.monthly, Math.max(0, available));
    potAllocation.push({ potId: p.id, amount: amt });
    available -= amt;
  }
  const potShortage = Math.max(0, fixedSum - spaarStructural);
  const vrijSparen = Math.max(0, available);

  const catMap = new Map<string, number>();
  for (const e of active) {
    catMap.set(e.categoryId, (catMap.get(e.categoryId) ?? 0) + monthlyEquivalent(e.amount, e.freq));
  }
  const byCategory = [...catMap.entries()]
    .map(([categoryId, amount]) => ({ categoryId, amount }))
    .sort((a, b) => b.amount - a.amount);

  return {
    fixedMonthly, budgetMonthly, needLopende, extraOnLopende, needFromSalaries, inleg,
    transfers: { topperToLopende, topperToSpaar, partnerToLopende },
    spaarTotal, spaarStructural, shortage, saldoCorrection, correctionRest, runway, surplusOnLopende, potAllocation, potShortage, vrijSparen, byCategory,
  };
}

// ---------- Jaarkalender ----------

function parseDate(d: string): Date {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}
function addMonths(d: Date, n: number): Date {
  const r = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(d.getUTCDate(), last));
  return r;
}
const monthKey = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();

/** Alle data waarop een post afgaat/binnenkomt, binnen [from, to] (inclusief, UTC-dagen). */
export function occurrenceDates(e: { startDate: string; freq: Freq }, from: Date, to: Date): Date[] {
  const start = parseDate(e.startDate);
  const out: Date[] = [];
  if (e.freq === 'once') return start >= from && start <= to ? [start] : [];
  const stepDays = e.freq === 'week' ? 7 : e.freq === '4week' ? 28 : 0;
  const stepMonths = ({ month: 1, quarter: 3, halfyear: 6, year: 12 } as Record<string, number>)[e.freq] ?? 1;
  let d = start;
  for (let i = 1; d <= to && i < 50000; i++) {
    if (d >= from) out.push(d);
    d = stepDays ? new Date(start.getTime() + stepDays * i * 86400000) : addMonths(start, stepMonths * i);
  }
  return out;
}

/** Alle afschrijvingsmomenten (maand-index) van een post binnen [fromKey, toKey]. */
export function occurrences(e: { startDate: string; freq: Freq }, fromKey: number, toKey: number): number[] {
  const from = new Date(Date.UTC(Math.floor(fromKey / 12), fromKey % 12, 1));
  const to = new Date(Date.UTC(Math.floor(toKey / 12), (toKey % 12) + 1, 0));
  return occurrenceDates(e, from, to).map(monthKey);
}

export interface CalendarMonth {
  key: number; label: string;
  charges: number;        // alle terugkerende afschrijvingen die maand
  reservedCharges: number;// waarvan niet-maandelijks (uit reservering)
  onceCharges: number;    // eenmalige posten (buiten begroting)
  incomeOnLopende: number;// extra inkomsten die die maand op de lopende binnenkomen
  reservation: number;    // stand reservering op lopende aan het eind van de maand (incl. aanloop)
  items: { name: string; amount: number; once: boolean; income?: boolean }[];
}
export interface Calendar { months: CalendarMonth[]; startBuffer: number; peak: number }

const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

/**
 * Twaalf maanden vanaf `from`. Niet-maandelijkse posten bouwen elke maand hun maandbedrag op
 * en worden afgeboekt in de maand dat ze afgaan. `startBuffer` is het eenmalige aanloopbedrag
 * dat nodig is zodat de reservering nooit negatief wordt; `peak` is de hoogste stand.
 */
export function computeCalendar(s: State, from: Date): Calendar {
  const fromKey = from.getUTCFullYear() * 12 + from.getUTCMonth();
  const toKey = fromKey + 11;
  const months: CalendarMonth[] = [];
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
    if (timed) accrual -= monthlyEquivalent(x.amount, x.freq);
    for (const k of occurrences({ startDate: x.date, freq: x.freq }, fromKey, toKey)) {
      const m = months[k - fromKey];
      m.incomeOnLopende += x.amount;
      if (timed) receivedReserved[k - fromKey] += x.amount;
      m.items.push({ name: x.name, amount: x.amount, once: x.freq === 'once', income: true });
    }
  }
  for (const e of s.expenses.filter(x => x.active)) {
    const reserved = e.freq !== 'month' && e.freq !== 'once';
    if (reserved) accrual += monthlyEquivalent(e.amount, e.freq);
    for (const k of occurrences(e, fromKey, toKey)) {
      const m = months[k - fromKey];
      if (e.freq === 'once') m.onceCharges += e.amount;
      else {
        m.charges += e.amount;
        if (reserved) m.reservedCharges += e.amount;
      }
      m.items.push({ name: e.name, amount: e.amount, once: e.freq === 'once' });
    }
  }
  let bal = 0, min = 0;
  const raw: number[] = [];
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

// ---------- Aanloop: dag-voor-dag doorrekenen vanaf het ingevoerde saldo ----------

export interface Runway {
  hasSaldo: boolean;       // er is een saldo ingevoerd
  applies: boolean;        // saldo is van deze maand → correctie wordt toegepast
  refDate: string;         // vanaf deze dag wordt gerekend (saldodatum of vandaag)
  saldo: number;
  nextPayDate: string;     // eerstvolgende loondag van Coen (daar valt de correctie op)
  nowNeeded: number;       // nu bijboeken (bijv. vanaf spaar), want het gaat al vóór die loondag mis
  nowBy: string;           // ... uiterlijk vóór deze datum
  correction: number;      // eenmalige aanpassing op Coens overboeking naar lopende (+ = meer, − = minder)
  lowest: number;          // laagste stand komende 12 maanden, na correcties
  lowestDate: string;
  buffer: number;          // minimale vrije buffer
}

const DAY = 86400000;
const utcDay = (d: Date) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
const iso = (d: Date) => d.toISOString().slice(0, 10);
const daysIn = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
/** Loondag in de maand van `d` (dag 31 wordt de laatste dag van korte maanden). */
const payDateIn = (d: Date, day: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), Math.min(day, daysIn(d))));
export const payday = (p: Person) => p.payday ?? 25;

/**
 * Rekent de lopende rekening dag voor dag door, 12 maanden vooruit, vanaf het saldo:
 * + overboekingen op de loondagen, + extra inkomsten op de lopende,
 * − vaste lasten op hun datum, − budgetten verspreid over de dagen.
 * Eenmalige lasten tellen niet mee (die worden vanaf spaar bijgeboekt).
 */
export function computeRunway(s: State, now: Date, transfers: { coen: number; partner: number }): Runway {
  const today = utcDay(now);
  const saldoDate = s.saldo ? parseDate(s.saldo.date) : null;
  const applies = !!saldoDate && saldoDate <= today && today.getTime() - saldoDate.getTime() <= 31 * DAY;
  const ref = applies ? saldoDate! : today;
  const start = new Date(ref.getTime() + DAY); // de saldodag zelf is al verwerkt
  const N = 366;
  const end = new Date(start.getTime() + (N - 1) * DAY);
  const delta = new Array(N).fill(0);
  const idx = (d: Date) => Math.round((d.getTime() - start.getTime()) / DAY);

  for (const e of s.expenses) {
    if (!e.active || e.freq === 'once') continue;
    for (const d of occurrenceDates(e, start, end)) delta[idx(d)] -= e.amount;
  }
  for (const x of s.extras) {
    if (x.destination !== 'lopende') continue;
    for (const d of occurrenceDates({ startDate: x.date, freq: x.freq }, start, end)) delta[idx(d)] += x.amount;
  }
  const budget = s.budgets.reduce((t, b) => t + b.amount, 0);
  for (let i = 0; i < N; i++) delta[i] -= budget / daysIn(new Date(start.getTime() + i * DAY));

  // Loondagen
  const coenPays: number[] = [];
  for (let m = 0; m <= 13; m++) {
    const monthDate = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + m, 1));
    const pc = payDateIn(monthDate, payday(s.people[0])), pp = payDateIn(monthDate, payday(s.people[1]));
    if (pc >= start && pc <= end) { delta[idx(pc)] += transfers.coen; coenPays.push(idx(pc)); }
    if (pp >= start && pp <= end) delta[idx(pp)] += transfers.partner;
  }
  const payIdx = coenPays[0] ?? N;

  const saldo = s.saldo?.amount ?? 0;
  const bal: number[] = [];
  let b = saldo;
  for (let i = 0; i < N; i++) { b += delta[i]; bal.push(b); }

  const buffer = s.minBuffer ?? 0;
  let minBefore = Infinity, minBeforeI = 0;
  for (let i = 0; i < payIdx; i++) if (bal[i] < minBefore) { minBefore = bal[i]; minBeforeI = i; }
  const nowNeeded = minBefore < buffer ? ceilEuro(buffer - minBefore) : 0;

  let minAfter = Infinity, minAfterI = payIdx;
  for (let i = payIdx; i < N; i++) if (bal[i] < minAfter) { minAfter = bal[i]; minAfterI = i; }
  let correction = 0;
  if (minAfter !== Infinity) {
    const raw = buffer - (minAfter + nowNeeded);
    correction = raw > 0 ? ceilEuro(raw) : -Math.floor(-raw / 100) * 100;
    correction = Math.max(correction, -transfers.coen);
  }

  let lowest = Infinity, lowestI = 0;
  for (let i = 0; i < N; i++) {
    const v = bal[i] + nowNeeded + (i >= payIdx ? correction : 0);
    if (v < lowest) { lowest = v; lowestI = i; }
  }
  const at = (i: number) => iso(new Date(start.getTime() + i * DAY));
  return {
    hasSaldo: !!s.saldo, applies, refDate: iso(ref), saldo,
    nextPayDate: at(Math.min(payIdx, N - 1)), nowNeeded, nowBy: at(minBeforeI),
    correction: applies ? correction : 0, lowest: Math.round(lowest), lowestDate: at(lowestI), buffer,
  };
}

/** Komende afschrijvingen en inkomsten op de lopende in de komende `days` dagen. */
export function upcoming(s: State, now: Date = new Date(), days = 30) {
  const from = utcDay(now), to = new Date(from.getTime() + days * 86400000);
  const out: { date: string; name: string; amount: number; income: boolean; once: boolean; categoryId?: string }[] = [];
  for (const e of s.expenses.filter(x => x.active)) {
    for (const d of occurrenceDates(e, from, to)) out.push({ date: d.toISOString().slice(0, 10), name: e.name, amount: e.amount, income: false, once: e.freq === 'once', categoryId: e.categoryId });
  }
  for (const x of s.extras.filter(x => x.destination === 'lopende')) {
    for (const d of occurrenceDates({ startDate: x.date, freq: x.freq }, from, to)) out.push({ date: d.toISOString().slice(0, 10), name: x.name, amount: x.amount, income: true, once: x.freq === 'once' });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
}

// ---------- Hulpfuncties ----------

/** "1.234,56" / "1234.56" / "€ 12" → centen. Ongeldig → NaN. */
export function parseEuro(input: string): number {
  let t = input.replace(/[€\s]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  if (!/^-?\d*\.?\d*$/.test(t) || t === '' || t === '.') return NaN;
  return Math.round(parseFloat(t) * 100);
}

const fmt = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const fmt0 = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
export const euro = (cents: number) => fmt.format(cents / 100);
export const euro0 = (cents: number) => fmt0.format(Math.round(cents / 100));
