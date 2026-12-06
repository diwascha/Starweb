/**
 * @fileOverview Units of measurement, one list for the whole app.
 *
 * The units are managed in Settings > General (the `uom` collection). The
 * Raw Materials form used to offer its own hardcoded list instead, so a unit
 * deleted in Settings (e.g. "TON") could still be ticked on a material and
 * kept turning up on purchase orders. Everything now resolves units against
 * the managed list, case-insensitively ("Ton", "TON" and "ton" are one unit).
 */

import type { UnitOfMeasurement } from './types';

/** Used only until Settings has any units at all. */
export const FALLBACK_UNITS = ['Kg', 'Ton', 'Piece', 'Roll', 'Packet', 'Set', 'Ltr'];

const key = (unit: string) => String(unit || '').trim().toLowerCase();

/** The managed unit abbreviations, sorted; the fallback list when none exist. */
export const managedUnits = (uoms: UnitOfMeasurement[]): string[] => {
    const list = uoms.map(u => u.abbreviation).filter(Boolean);
    return list.length ? Array.from(new Set(list)).sort((a, b) => a.localeCompare(b)) : FALLBACK_UNITS;
};

/** The managed spelling of `unit`, or undefined if it is no longer a unit. */
export const canonicalUnit = (unit: string, uoms: UnitOfMeasurement[]): string | undefined =>
    managedUnits(uoms).find(u => key(u) === key(unit));

/**
 * The units a material may still be ordered in: its own list, limited to the
 * units that still exist and written the managed way.
 */
export const activeUnitsFor = (materialUnits: string[] | undefined, uoms: UnitOfMeasurement[]): string[] => {
    const out: string[] = [];
    for (const u of materialUnits || []) {
        const c = canonicalUnit(u, uoms);
        if (c && !out.includes(c)) out.push(c);
    }
    return out;
};

/** Quantity totals per unit, treating different capitalisations as one unit. */
export const sumQuantitiesByUnit = (items: { quantity?: unknown; unit?: string }[]): Record<string, number> => {
    const totals: Record<string, number> = {};
    const label: Record<string, string> = {};
    for (const item of items) {
        const q = parseFloat(String(item.quantity ?? ''));
        if (isNaN(q) || q <= 0 || !item.unit) continue;
        const k = key(item.unit);
        label[k] = label[k] || item.unit.trim();
        totals[label[k]] = (totals[label[k]] || 0) + q;
    }
    return totals;
};
