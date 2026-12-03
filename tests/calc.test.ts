import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computePlan, computeCalendar, computeRunway, upcoming, monthlyEquivalent, parseEuro, occurrences, type State } from '../src/calc.ts';

const base = (): State => ({
  version: 1,
  people: [{ name: 'Coen', netto: 320000 }, { name: 'Partner', netto: 240000 }],
  zakgeld: 15000,
  categories: [{ id: 'wonen', name: 'Wonen', color: '#000' }],
  expenses: [{ id: 'e1', name: 'Hypotheek', amount: 300000, freq: 'month', startDate: '2026-01-01', categoryId: 'wonen', active: true }],
  budgets: [{ id: 'b1', name: 'Boodschappen', amount: 90000, color: '#000' }],
  pots: [
    { id: 'p1', name: 'Vakantie', monthly: 20000, isRest: false },
    { id: 'p2', name: 'Buffer', monthly: 0, isRest: true },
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

test('Spaarpotjes: eerst vaste bedragen, de rest naar de restpot', () => {
  const p = computePlan(base());
  assert.deepEqual(p.potAllocation, [{ potId: 'p1', amount: 20000 }, { potId: 'p2', amount: 120000 }]);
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

// Saldo: hypotheek €3.000 op de 1e, boodschappen €900/mnd, gemeentebelasting €1.200 per jaar in maart.
const withSaldo = (amount: number, date: string) => {
  const s = base();
  s.expenses.push({ id: 'j', name: 'Gemeentebelasting', amount: 120000, freq: 'year', startDate: '2026-03-15', categoryId: 'wonen', active: true });
  s.saldo = { amount, date };
  return s;
};
const dec15 = new Date(Date.UTC(2026, 11, 15));

test('Saldo: verwacht saldo eind maand = saldo − resterende lasten − resterend budget', () => {
  const r = computeRunway(withSaldo(150000, '2026-12-15'), dec15);
  assert.equal(r.applies, true);
  assert.equal(r.remainingCharges, 0);              // hypotheek is al op de 1e afgegaan
  assert.equal(r.remainingBudget, 46452);           // €900 × 16/31 dagen
  assert.equal(r.expectedEnd, 150000 - 46452);
  // Buffer nodig per 1 januari: jan +100, feb +200, mrt +300 −1.200 → €900
  assert.equal(r.requiredBuffer, 90000);
  assert.equal(r.diff, 13500);                      // ruim €135 over (naar beneden afgerond)
  assert.equal(r.nextMonth, 'januari');
});

test('Saldo met overschot: Coen maakt minder naar de lopende en meer naar spaar', () => {
  const p = computePlan(withSaldo(150000, '2026-12-15'), dec15);
  // normaal €1.650 + €100 (gemeentebelasting p/m) = €1.750 naar lopende; nu €135 minder
  assert.equal(p.transfers.topperToLopende, 175000 - 13500);
  assert.equal(p.saldoCorrection, -13500);
  assert.equal(p.transfers.partnerToLopende, 225000); // partner verandert nooit
});

test('Saldo met tekort: Coen vult eenmalig extra aan', () => {
  const p = computePlan(withSaldo(50000, '2026-12-15'), dec15);
  // verwacht eind: 500 − 464,52 = 35,48; nodig 900 → tekort 864,52 → €865
  assert.equal(p.runway.diff, -86500);
  assert.equal(p.saldoCorrection, 86500);
  assert.equal(p.transfers.topperToLopende, 175000 + 86500);
});

test('Saldo van vorige maand telt niet: geen correctie, wel melding', () => {
  const p = computePlan(withSaldo(150000, '2026-11-20'), dec15);
  assert.equal(p.runway.applies, false);
  assert.equal(p.saldoCorrection, 0);
});

test('Saldo: lasten en inkomsten die nog komen deze maand tellen mee', () => {
  const s = withSaldo(400000, '2026-12-10');
  s.expenses.push({ id: 'z', name: 'Zorg', amount: 30000, freq: 'month', startDate: '2026-01-25', categoryId: 'wonen', active: true });
  s.extras.push({ id: 'kb', name: 'Kinderbijslag', amount: 30000, freq: 'quarter', date: '2026-12-20', potId: 'p2', destination: 'lopende', counts: false });
  const r = computeRunway(s, dec15);
  assert.equal(r.refDate, '2026-12-10');
  assert.equal(r.remainingCharges, 30000);
  assert.equal(r.incoming, 30000);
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
