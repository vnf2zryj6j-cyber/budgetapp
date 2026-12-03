export const PALETTE = ['#2a7de1', '#e8833a', '#2fa37a', '#c2477d', '#7b61d1', '#d4a72c', '#3fa6b8', '#8a8f98', '#b5543c', '#5b8c3a'];
const cat = (id, name, i) => ({ id, name, color: PALETTE[i % PALETTE.length] });
export function defaultState() {
    return {
        version: 1,
        people: [{ name: 'Coen', netto: 0 }, { name: 'Partner', netto: 0 }],
        zakgeld: 0,
        categories: [
            cat('wonen', 'Wonen', 0),
            cat('energie', 'Energie & water', 1),
            cat('verzekeringen', 'Verzekeringen', 2),
            cat('belastingen', 'Belastingen & heffingen', 3),
            cat('kinderen', 'Kinderen', 4),
            cat('vervoer', 'Vervoer', 5),
            cat('abonnementen', 'Abonnementen & telecom', 6),
            cat('overig', 'Overig', 7),
        ],
        expenses: [],
        budgets: [
            { id: crypto.randomUUID(), name: 'Boodschappen', amount: 0, color: PALETTE[0] },
            { id: crypto.randomUUID(), name: 'Brandstof & laden', amount: 0, color: PALETTE[1] },
            { id: crypto.randomUUID(), name: 'Kinderen', amount: 0, color: PALETTE[2] },
            { id: crypto.randomUUID(), name: 'Huishouden & drogist', amount: 0, color: PALETTE[3] },
            { id: crypto.randomUUID(), name: 'Vrije tijd & uit eten', amount: 0, color: PALETTE[4] },
            { id: crypto.randomUUID(), name: 'Cadeaus', amount: 0, color: PALETTE[5] },
        ],
        pots: [{ id: crypto.randomUUID(), name: 'Buffer', monthly: 0, isRest: true }],
        extras: [],
    };
}
