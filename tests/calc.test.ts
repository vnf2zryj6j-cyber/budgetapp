import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrate } from '../src/defaults.ts';
import { computePlan, computeCalendar, upcoming, monthlyEquivalent, parseEuro, occurrences, type State } from '../src/calc.ts';

const base = (): State => ({
  version: 1,
  people: [{ name: 'Coen', netto: 320000 }, { name: 'Partner', netto: 240000 }],
  zakgeld: 15000,
  categories: [{ id: 'wonen', name: 'Wonen', color: '#000' }],
  expenses: [{ id: 'e1', name: 'Hypotheek', amount: 300000, freq: 'month', startDate: '2026-01-01', categoryId: 'wonen', active: true }],
  budgets: [{ id: 'b1', name: 'Boodschappen', amount: 90000, color: '#000' }],
  pots: [
    { id: 'p1', name: 'Vakantie', monthly: 20000 },
  ],
  extras: [],
});

test('Rekenvoorbeeld uit het plan: partner 1 overboeking, Coen vult aan en spaart de rest', () => {
  const p = computePlan(base());
  assert.equal(p.needLopende, 390000);              // €3.900 nodig op lopende
  assert.deepEqual(p.inleg, [305000, 225000]);       // €3.050 en €2.250
  assert.equal(p.transfers.partnerToLopende, 225000);// partner: €2.250 naar lopende
  assert.equal(p.transfers.topperToLopende, 165000); // Coen: €1.650 naar lopende
  assert.equal(p.transfers.topperToSpaar, 140000);   // Coen: €1.400 naar spaar
  assert.equal(p.shortage, 0);
});

test('Spaarpotjes: elk potje zijn bedrag, de rest automatisch naar Vrij sparen', () => {
  const s = base();
  s.pots.push({ id: 'p3', name: 'Badkamer', monthly: 30000 });
  const p = computePlan(s);
  assert.deepEqual(p.potAllocation, [{ potId: 'p1', amount: 20000 }, { potId: 'p3', amount: 30000 }]);
  assert.equal(p.vrijSparen, 140000 - 20000 - 30000);
});

test('Oude gegevens met restpot worden omgezet naar Vrij sparen', () => {
  const s = base() as any;
  s.pots.push({ id: 'r', name: 'Buffer', monthly: 0, isRest: true }, { id: 'g', name: 'Auto', monthly: 5000, goal: 100000 });
  s.extras.push({ id: 'x', name: 'Teruggave', amount: 1, freq: 'once', date: '2027-01-01', potId: 'r' });
  const m = migrate(s);
  assert.deepEqual(m.pots.map(p => p.id), ['p1', 'g']);
  assert.equal((m.pots[1] as any).goal, undefined);
  assert.equal(m.extras[0].potId, '__vrij');
});

test('Frequenties worden juist omgerekend naar een maandbedrag', () => {
  assert.equal(monthlyEquivalent(1200, 'year'), 100);
  assert.equal(monthlyEquivalent(300, 'quarter'), 100);
  assert.equal(monthlyEquivalent(600, 'halfyear'), 100);
  assert.equal(monthlyEquivalent(1200, '4week'), 1300);
  assert.equal(monthlyEquivalent(1200, 'week'), 5200);
  assert.equal(monthlyEquivalent(5000, 'once'), 0); // eenmalig = buiten begroting
});

test('Lopende wordt naar boven afgerond op hele euro\'s', () => {
  const s = base();
  s.expenses.push({ id: 'e2', name: 'Verzekering', amount: 10000, freq: 'quarter', startDate: '2026-01-01', categoryId: 'wonen', active: true });
  // €100 per kwartaal = €33,33 per maand → totaal €3.933,33 → €3.934
  assert.equal(computePlan(s).needLopende, 393400);
});

test('Tekort: als beide inleggen samen niet genoeg zijn, waarschuwt de app', () => {
  const s = base();
  s.budgets[0].amount = 300000;
  const p = computePlan(s);
  assert.equal(p.shortage, 70000);  // €700 tekort
  assert.equal(p.transfers.topperToSpaar, 0);
});

test('Overschot partner: zij blijft bij één overboeking, het overschot blijft op de lopende', () => {
  const s = base();
  s.expenses = []; s.budgets[0].amount = 200000;
  const p = computePlan(s);
  assert.equal(p.transfers.topperToLopende, 0);
  assert.equal(p.surplusOnLopende, 25000);
  assert.equal(p.transfers.topperToSpaar, 305000);
});

test('Vaste potbedragen hoger dan beschikbaar: waarschuwing', () => {
  const s = base();
  s.pots[0].monthly = 200000;
  const p = computePlan(s);
  assert.equal(p.potShortage, 60000);
  assert.equal(p.vrijSparen, 0);
});

test('Uitgeschakelde en eenmalige posten tellen niet mee in de maandbegroting', () => {
  const s = base();
  s.expenses.push({ id: 'x', name: 'Oud', amount: 50000, freq: 'month', startDate: '2026-01-01', categoryId: 'wonen', active: false });
  s.expenses.push({ id: 'y', name: 'Kraamfeest', amount: 80000, freq: 'once', startDate: '2027-03-01', categoryId: 'wonen', active: true });
  assert.equal(computePlan(s).needLopende, 390000);
});

test('Jaarkalender: jaarpost in maart vraagt aanloopbedrag en bouwt daarna weer op', () => {
  const s = base();
  s.expenses.push({ id: 'j', name: 'Gemeentebelasting', amount: 120000, freq: 'year', startDate: '2026-03-15', categoryId: 'wonen', active: true });
  const c = computeCalendar(s, new Date(Date.UTC(2027, 0, 1)));
  // jan +100, feb +200, mrt +300-1200 = -900 → aanloop €900
  assert.equal(c.startBuffer, 90000);
  assert.equal(c.months[2].reservation, 0);           // maart: precies op nul na afschrijving
  assert.equal(c.months[11].reservation, 90000);      // december weer opgebouwd tot €900
  assert.equal(c.months[2].reservedCharges, 120000);
});

test('Kwartaalpost valt in de juiste maanden', () => {
  const k0 = 2027 * 12; // januari 2027
  const occ = occurrences({ startDate: '2025-02-28', freq: 'quarter' }, k0, k0 + 11).map(k => (k % 12) + 1);
  assert.deepEqual(occ, [2, 5, 8, 11]);
});

test('Kinderbijslag op de lopende die meetelt: Coen hoeft minder aan te vullen en spaart meer', () => {
  const s = base();
  s.extras.push({ id: 'kb', name: 'Kinderbijslag', amount: 30000, freq: 'quarter', date: '2027-01-01', potId: 'p2', destination: 'lopende', counts: true });
  const p = computePlan(s);
  assert.equal(p.extraOnLopende, 10000);            // €300 per kwartaal = €100 per maand
  assert.equal(p.needFromSalaries, 380000);         // €3.900 - €100
  assert.equal(p.transfers.partnerToLopende, 225000);// partner blijft bij 1 overboeking
  assert.equal(p.transfers.topperToLopende, 155000); // Coen €100 minder naar lopende
  assert.equal(p.transfers.topperToSpaar, 150000);   // en €100 meer naar spaar
});

test('Extra inkomst op de lopende die niet meetelt, of naar een potje gaat: verdeling verandert niet', () => {
  const s = base();
  s.extras.push({ id: 'a', name: 'Kinderbijslag', amount: 30000, freq: 'quarter', date: '2027-01-01', potId: 'p2', destination: 'lopende', counts: false });
  s.extras.push({ id: 'b', name: 'Teruggave', amount: 90000, freq: 'once', date: '2027-05-01', potId: 'p2', destination: 'lopende', counts: true });
  s.extras.push({ id: 'c', name: 'Vakantiegeld', amount: 200000, freq: 'year', date: '2027-05-25', potId: 'p1' });
  assert.equal(computePlan(s).transfers.topperToLopende, 165000);
});

test('Jaarkalender: kinderbijslag per kwartaal die meetelt, vraagt aanloop tot de eerste uitbetaling', () => {
  const s = base();
  s.extras.push({ id: 'kb', name: 'Kinderbijslag', amount: 30000, freq: 'quarter', date: '2027-03-01', potId: 'p2', destination: 'lopende', counts: true });
  const c = computeCalendar(s, new Date(Date.UTC(2027, 0, 1)));
  // jan -100, feb -200, mrt -300 + 300 = 0 → aanloop €200
  assert.equal(c.startBuffer, 20000);
  assert.equal(c.months[2].incomeOnLopende, 30000);
  assert.equal(c.months[1].reservation, 0);
});

// Saldo-scenario: hypotheek €3.000 op de 1e, boodschappen €900/mnd, gemeentebelasting €1.200 in maart.
// Loon (en dus overboekingen) op de 25e. Normale overboeking Coen → lopende: €1.750, partner €2.250.
const withSaldo = (amount: number, date: string) => {
  const s = base();
  s.expenses.push({ id: 'j', name: 'Gemeentebelasting', amount: 120000, freq: 'year', startDate: '2026-03-15', categoryId: 'wonen', active: true });
  s.saldo = { amount, date };
  return s;
};
const dec15 = new Date(Date.UTC(2026, 11, 15));

test('Loon eind van de maand: een laag saldo halverwege is geen probleem als het loon op tijd komt', () => {
  // €600 op 15 dec: tot de 25e gaat er ~€290 aan budget af, dan komt het loon binnen.
  const p = computePlan(withSaldo(60000, '2026-12-15'), dec15);
  assert.equal(p.runway.applies, true);
  assert.equal(p.runway.nowNeeded, 0);
  assert.equal(p.runway.nextPayDate, '2026-12-25');
  assert.ok(p.runway.lowest >= 0, 'de lopende komt nooit onder nul');
});

test('Saldo te laag om tot het loon te komen: nu bijboeken', () => {
  const p = computePlan(withSaldo(10000, '2026-12-15'), dec15);
  // 16 t/m 24 dec = 9 dagen budget (900/31 × 9 ≈ €261) bij €100 saldo → €162 tekort vóór de 25e
  assert.equal(p.runway.nowNeeded, 16200);
  assert.ok(p.runway.lowest >= 0);
});

test('Hoog saldo: overschot gaat bij het volgende loon eenmalig naar sparen', () => {
  const low = computePlan(withSaldo(100000, '2026-12-15'), dec15);
  const high = computePlan(withSaldo(150000, '2026-12-15'), dec15);
  assert.equal(high.runway.correction - low.runway.correction, -50000); // €500 meer saldo = €500 minder overmaken
  assert.equal(high.transfers.topperToLopende, 175000 + high.runway.correction);
  assert.equal(high.transfers.topperToSpaar, 305000 - high.transfers.topperToLopende);
  assert.equal(high.transfers.partnerToLopende, 225000); // partner verandert nooit
  assert.ok(high.runway.lowest >= 0 && high.runway.lowest < 10000, 'na correctie zakt de stand tot (bijna) de buffer');
});

test('Overschot groter dan de overboeking: Coen maakt dan niets naar de lopende over, niet negatief', () => {
  const p = computePlan(withSaldo(900000, '2026-12-15'), dec15);
  assert.equal(p.transfers.topperToLopende, 0);
  assert.equal(p.transfers.topperToSpaar, 305000);
});

test('Spaarpotjes blijven gelijk bij een saldo-correctie', () => {
  const normaal = computePlan(withSaldo(100000, '2026-10-01'), dec15); // verouderd saldo → geen correctie
  const krap = computePlan(withSaldo(10000, '2026-12-15'), dec15);
  assert.notEqual(krap.saldoCorrection, 0);
  assert.deepEqual(krap.potAllocation, normaal.potAllocation);
  assert.equal(krap.spaarStructural, normaal.spaarStructural);
});

test('Regressie: grote saldo-correctie is geen maandelijks tekort (situatie Coen 3 dec)', () => {
  const s = base();
  s.people = [{ name: 'Coen', netto: 305320 }, { name: 'Partner', netto: 171860 }];
  s.zakgeld = 10000;
  s.expenses = [{ id: 'v', name: 'Vaste lasten', amount: 339127, freq: 'month', startDate: '2026-01-01', categoryId: 'wonen', active: true },
    { id: 'j', name: 'Jaarpost', amount: 600000, freq: 'year', startDate: '2026-01-05', categoryId: 'wonen', active: true }];
  s.budgets = [{ id: 'b', name: 'Budget', amount: 120000, color: '#000' }];
  s.extras = [{ id: 'k', name: 'Kinderbijslag', amount: 67200, freq: 'month', date: '2026-01-01', potId: '__vrij', destination: 'lopende', counts: true }];
  s.saldo = { amount: 0, date: '2026-12-03' };
  const p = computePlan(s, new Date(Date.UTC(2026, 11, 3)));
  assert.equal(p.shortage, 0);                                   // structureel houden jullie over
  assert.ok(p.inleg[0] + p.inleg[1] - p.needFromSalaries > 0);
  assert.ok(p.transfers.topperToLopende <= p.inleg[0]);          // nooit meer dan het salaris
  assert.ok(p.transfers.topperToSpaar >= 0);
  assert.ok(p.correctionRest > 0, 'restant van de correctie gaat vanaf spaar');
});

test('Minimale buffer wordt gerespecteerd', () => {
  const s = withSaldo(300000, '2026-12-15');
  s.minBuffer = 50000;
  const p = computePlan(s, dec15);
  assert.ok(p.runway.lowest >= 50000);
});

test('Saldo ouder dan een maand telt niet: geen correctie', () => {
  const p = computePlan(withSaldo(150000, '2026-10-20'), dec15);
  assert.equal(p.runway.applies, false);
  assert.equal(p.saldoCorrection, 0);
});

test('Loondag 31 valt in korte maanden op de laatste dag', () => {
  const s = withSaldo(500000, '2027-02-10');
  s.people[0].payday = 31;
  const p = computePlan(s, new Date(Date.UTC(2027, 1, 10)));
  assert.equal(p.runway.nextPayDate, '2027-02-28');
});

test('Komende afschrijvingen: gesorteerd op datum, met inkomsten', () => {
  const s = withSaldo(0, '2026-12-01');
  s.extras.push({ id: 'kb', name: 'Kinderbijslag', amount: 30000, freq: 'quarter', date: '2026-12-20', potId: 'p2', destination: 'lopende' });
  const u = upcoming(s, dec15, 30);
  assert.deepEqual(u.map(x => [x.date, x.name]), [['2026-12-20', 'Kinderbijslag'], ['2027-01-01', 'Hypotheek']]);
});

test('Bedragen invoeren met komma of punt', () => {
  assert.equal(parseEuro('1.234,56'), 123456);
  assert.equal(parseEuro('1234.56'), 123456);
  assert.equal(parseEuro('€ 12'), 1200);
  assert.ok(Number.isNaN(parseEuro('abc')));
});
