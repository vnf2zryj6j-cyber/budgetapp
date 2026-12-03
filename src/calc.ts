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
  surplusOnLopende: number;  // partner legt meer in dan nodig
  potAllocation: { potId: string; amount: number }[];
  potShortage: number;       // vaste potbedragen hoger dan beschikbaar
  byCategory: { categoryId: string; amount: number }[];
}

export function computePlan(s: State): Plan {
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
  let topperToLopende = Math.max(0, needFromSalaries - partnerToLopende);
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
    spaarTotal, shortage, surplusOnLopende, potAllocation, potShortage, byCategory,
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

/** Alle afschrijvingsmomenten (maand-index) van een post binnen [fromKey, toKey]. */
export function occurrences(e: { startDate: string; freq: Freq }, fromKey: number, toKey: number): number[] {
  const start = parseDate(e.startDate);
  const out: number[] = [];
  if (e.freq === 'once') {
    const k = monthKey(start);
    if (k >= fromKey && k <= toKey) out.push(k);
    return out;
  }
  const stepDays = e.freq === 'week' ? 7 : e.freq === '4week' ? 28 : 0;
  const stepMonths = { month: 1, quarter: 3, halfyear: 6, year: 12 } as Record<string, number>;
  let d = start;
  let i = 0;
  // Spring vooruit tot vlak voor het venster (posten met een startdatum in het verleden).
  while (monthKey(d) < fromKey && i < 10000) {
    d = stepDays ? new Date(d.getTime() + stepDays * 86400000) : addMonths(start, stepMonths[e.freq] * ++i);
    if (stepDays) i++;
  }
  while (monthKey(d) <= toKey && i < 20000) {
    if (monthKey(d) >= fromKey) out.push(monthKey(d));
    if (stepDays) { d = new Date(d.getTime() + stepDays * 86400000); i++; }
    else d = addMonths(start, stepMonths[e.freq] * ++i);
  }
  return out;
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
