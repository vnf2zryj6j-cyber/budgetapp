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

export interface Person { name: string; netto: number }
export interface Category { id: string; name: string; color: string }
export interface Expense {
  id: string; name: string; amount: number; freq: Freq;
  startDate: string; // YYYY-MM-DD: eerste (of enige) afschrijving
  categoryId: string; note?: string; active: boolean;
}
export interface Budget { id: string; name: string; amount: number; color: string }
export interface Pot { id: string; name: string; monthly: number; isRest: boolean; goal?: number }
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
  spaarTotal: number;
  shortage: number;          // tekort op de lopende (0 = geen)
  saldoCorrection: number;   // eenmalige correctie op Coens overboeking naar lopende o.b.v. saldo (+ = meer)
  runway: Runway;
  surplusOnLopende: number;  // partner legt meer in dan nodig
  potAllocation: { potId: string; amount: number }[];
  potShortage: number;       // vaste potbedragen hoger dan beschikbaar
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
  const potAllocation: { potId: string; amount: number }[] = [];
  for (const p of fixedPots) {
    const amt = Math.min(p.monthly, Math.max(0, available));
    potAllocation.push({ potId: p.id, amount: amt });
    available -= amt;
  }
  const potShortage = Math.max(0, fixedSum - spaarTotal);
  const rest = s.pots.find(p => p.isRest);
  if (rest) potAllocation.push({ potId: rest.id, amount: Math.max(0, available) });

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
    spaarTotal, shortage, saldoCorrection, runway, surplusOnLopende, potAllocation, potShortage, byCategory,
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

// ---------- Aanloop naar volgende maand (op basis van het ingevoerde saldo) ----------

export interface Runway {
  hasSaldo: boolean;       // er is een saldo ingevoerd
  applies: boolean;        // saldo is van deze maand → correctie wordt toegepast
  refDate: string;         // vanaf deze dag wordt gerekend (saldodatum of vandaag)
  saldo: number;
  remainingCharges: number;// vaste lasten die deze maand nog afgaan
  remainingBudget: number; // nog te besteden budget deze maand (naar rato van de dagen)
  incoming: number;        // extra inkomsten die deze maand nog op de lopende binnenkomen
  expectedEnd: number;     // verwacht saldo aan het eind van de maand
  requiredBuffer: number;  // wat er aan het begin van volgende maand minimaal moet staan
  diff: number;            // verwacht − nodig (+ = over, − = tekort), afgerond op hele euro's
  nextMonth: string;       // bijv. 'januari'
  daysLeft: number;
}

const MONTH_FULL = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const utcDay = (d: Date) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));

/**
 * Wat er aan het eind van deze maand op de lopende staat, en wat er nodig is als buffer
 * voor de kwartaal- en jaarposten van de 12 maanden daarna (+ de minimale vrije buffer).
 * Overboekingen voor volgende maand zitten hier niet in: die vullen de maandlasten aan.
 */
export function computeRunway(s: State, now: Date = new Date()): Runway {
  const today = utcDay(now);
  const y = today.getUTCFullYear(), m = today.getUTCMonth();
  const endOfMonth = new Date(Date.UTC(y, m + 1, 0));
  const daysInMonth = endOfMonth.getUTCDate();
  const saldoDate = s.saldo ? parseDate(s.saldo.date) : null;
  const applies = !!saldoDate && saldoDate.getUTCFullYear() === y && saldoDate.getUTCMonth() === m && saldoDate <= today;
  const ref = applies ? saldoDate! : today;
  const after = new Date(ref.getTime() + 86400000); // afschrijvingen op de saldodag zijn al verwerkt

  let remainingCharges = 0;
  for (const e of s.expenses) {
    if (!e.active || e.freq === 'once') continue;
    remainingCharges += occurrenceDates(e, after, endOfMonth).length * e.amount;
  }
  let incoming = 0;
  for (const x of s.extras) {
    if (x.destination !== 'lopende') continue;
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
