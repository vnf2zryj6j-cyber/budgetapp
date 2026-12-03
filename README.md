# Huishoudbudget (privé web-app)

Laat per maand zien wat Coen en zijn partner van hun nettoloon overmaken naar de gezamenlijke lopende rekening en de spaarrekening, nadat ieder zijn zakgeld heeft gehouden.

## Zo werkt de verdeling
- Je partner maakt in één overboeking alles wat na het zakgeld overblijft over naar de lopende.
- Coen vult de lopende aan tot het bedrag dat nodig is, en maakt de rest over naar de spaarrekening.
- Spaarpotjes: eerst de vaste bedragen, de rest gaat naar de restpot.
- Kwartaal- en jaarlasten worden omgerekend naar een maandbedrag. Het maandelijkse deel blijft als reservering op de lopende staan; de jaarkalender laat de stand per maand zien.
- Eenmalige lasten en extra inkomsten (teruggave, toeslag, vakantiegeld) tellen niet mee in de maandverdeling.

## Bestanden
| Bestand | Wat |
|---|---|
| `src/calc.ts` | Rekenkern (alle berekeningen) |
| `src/store.ts` | Versleutelde opslag op de telefoon (pincode → AES-GCM) |
| `src/app.ts` | De schermen |
| `src/defaults.ts` | De standaard categorieën, budgetten en potjes |
| `tests/calc.test.ts` | Automatische tests in gewone taal |
| `dist/` | Gecompileerde versie die de browser draait |
| `sw.js` | Zorgt dat de app offline werkt |

## Aanpassen (met Claude Code)
1. Wijzig de bestanden in `src/`.
2. Compileer: `tsc -p .`
3. Test: `node --experimental-strip-types --test tests/calc.test.ts`
4. Verhoog `VERSION` in `sw.js` (bijv. `v2`), anders blijft de telefoon de oude versie gebruiken.

## Op de iPhone zetten
1. Open de website in **Safari**.
2. Tik op Deel → **Zet op beginscherm**.
3. Open de app vanaf het beginscherm en kies een pincode.

Belangrijk: maak regelmatig een back-up (Instellingen → Back-up maken → Bewaar in Bestanden/iCloud Drive). Vergeet je de pincode, dan zijn de gegevens niet terug te halen.
