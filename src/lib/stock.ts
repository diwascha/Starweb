/**
 * Stock Management: what is on hand, by physical count.
 *
 * Stock is a list of dated entries per item. Nothing is ever overwritten;
 * the history is the entries themselves.
 *
 *   count     the user counted this much on hand (the real balance)
 *   opening   the first figure for an item (works like a count)
 *   received  paper delivered on a PO, at the weight the user confirmed
 *
 *   on hand = last count (or opening) + everything received after it
 *
 * A new count always resets the balance to what was counted, so a PO's
 * paper weight being 10% off, an unrecorded dispatch or a damaged reel all
 * correct themselves at the next count. The difference to the previous
 * balance is kept as "change" for the record; it is not interpreted.
 */

import type { Product, RawMaterial } from './types';
import { formatInch, paperLabel, rawMaterialPaperKey, lineKg, type PaperPlan } from './paper-planning';

/** Finished boxes, paper reels, and every other raw material (gum, ink, wire...). */
export type StockKind = 'box' | 'paper' | 'material';
export type StockEntryType = 'count' | 'opening' | 'received';

export interface StockEntry {
    id: string;
    kind: StockKind;
    /** Product id for a box; paper key (TYPE|BF|GSM|REEL) for paper. */
    itemKey: string;
    /** Name at the time of the entry, so history reads well if renamed. */
    itemName: string;
    type: StockEntryType;
    /** count/opening: the quantity on hand. received: the quantity added. */
    qty: number;
    /** Balance just before this entry (worked out when it was saved). */
    previous?: number;
    /** pcs for boxes, kg for paper, the material's own unit for others. */
    unit: string;
    /** When it happened (ISO); the order entries are applied in. */
    date: string;
    note?: string;
    /** A delivery that added paper. */
    poId?: string;
    poNumber?: string;
    createdBy: string;
    createdAt: string;
}

/** Per-item settings: the items shown in the list and their low-stock level. */
export interface StockItem {
    id: string;
    kind: StockKind;
    itemKey: string;
    name: string;
    minLevel?: number | null;
    /** Hidden from the list (history kept). */
    archived?: boolean;
    /** Position in the user's own order ("Custom" sort). */
    order?: number;
}

export const stockItemId = (kind: StockKind, itemKey: string) => `${kind}:${itemKey}`;
export const unitFor = (kind: StockKind, material?: Pick<RawMaterial, 'units'>): string =>
    kind === 'box' ? 'pcs' : kind === 'paper' ? 'kg' : (material?.units?.[0] || 'unit');

/** Raw materials that are not paper reels: gum, ink/colour, stitching wire, strapping... */
export const isOtherMaterial = (m: RawMaterial) => !rawMaterialPaperKey(m);

const num = (v: unknown) => {
    const n = parseFloat(String(v ?? ''));
    return isNaN(n) ? 0 : n;
};

/** Entries in the order they apply: by date, then by when they were saved. */
export const sortEntries = (entries: StockEntry[]) =>
    [...entries].sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || '').localeCompare(b.createdAt || ''));

export interface StockBalance {
    onHand: number;
    /** The last count/opening, if any. */
    lastCount?: { date: string; qty: number };
    /** Received after the last count: on hand is estimated until the next count. */
    receivedSince: number;
    entries: number;
}

/** Balance of one item from its entries (any order). */
export const balanceOf = (entries: StockEntry[]): StockBalance => {
    let onHand = 0;
    let lastCount: StockBalance['lastCount'];
    let receivedSince = 0;
    sortEntries(entries).forEach(e => {
        if (e.type === 'received') {
            onHand += num(e.qty);
            receivedSince += num(e.qty);
        } else {
            onHand = num(e.qty);
            lastCount = { date: e.date, qty: num(e.qty) };
            receivedSince = 0;
        }
    });
    return { onHand, lastCount, receivedSince, entries: entries.length };
};

/** Balance per item key ("kind:key"). */
export const balancesByItem = (entries: StockEntry[]): Map<string, StockBalance> => {
    const groups = new Map<string, StockEntry[]>();
    entries.forEach(e => {
        const id = stockItemId(e.kind, e.itemKey);
        const list = groups.get(id) || [];
        list.push(e);
        groups.set(id, list);
    });
    return new Map(Array.from(groups, ([id, list]) => [id, balanceOf(list)]));
};

/** History rows, newest first, each with the balance before and after. */
export const historyOf = (entries: StockEntry[]) => {
    let bal = 0;
    const rows = sortEntries(entries).map(e => {
        const before = bal;
        bal = e.type === 'received' ? bal + num(e.qty) : num(e.qty);
        return { entry: e, before, after: bal, change: bal - before };
    });
    return rows.reverse();
};

export type StockStatus = 'ok' | 'low' | 'out';

export const statusOf = (onHand: number, minLevel?: number | null): StockStatus => {
    if (onHand <= 0) return 'out';
    if (minLevel && minLevel > 0 && onHand <= minLevel) return 'low';
    return 'ok';
};

export const STATUS_TEXT: Record<StockStatus, string> = { ok: 'In stock', low: 'Low', out: 'Out of stock' };

/** Name and spec line for an item. */
export const describeItem = (kind: StockKind, itemKey: string, products: Product[], materials: RawMaterial[]) => {
    if (kind === 'material') {
        const m = materials.find(x => x.id === itemKey);
        return {
            name: m?.name || 'Deleted raw material',
            spec: m ? [m.type, m.size && `${m.size}`].filter(Boolean).join(' · ') : '',
            customer: '',
            category: m?.type || 'Other',
            unit: unitFor('material', m),
        };
    }
    if (kind === 'box') {
        const p = products.find(x => x.id === itemKey);
        return {
            name: p?.name || 'Deleted product',
            spec: p ? [p.specification?.dimension ? `${p.specification.dimension} mm` : '', p.specification?.ply ? `${p.specification.ply} ply` : ''].filter(Boolean).join(' · ') : '',
            customer: p?.partyName || '',
        };
    }
    const [paperType, bf, gsm, reel] = itemKey.split('|');
    const m = materials.find(x => rawMaterialPaperKey(x) === itemKey);
    return {
        name: m?.name || `${paperLabel({ paperType, bf, gsm: num(gsm) })} @ ${formatInch(num(reel))}`,
        spec: `${paperLabel({ paperType, bf, gsm: num(gsm) })} · ${formatInch(num(reel))} reel (${Math.round(num(reel) * 25.4)} mm)`,
        customer: '',
        gsm: num(gsm),
        reelInch: num(reel),
    };
};

// --- Opening stock from Paper Planning ---------------------------------------

export interface OpeningLine { kind: StockKind; itemKey: string; qty: number }

/** Box stock and paper stock typed in a planning month, as opening lines. */
export const openingFromPlan = (plan: PaperPlan): OpeningLine[] => {
    const lines: OpeningLine[] = [];
    const seen = new Set<string>();
    plan.rows.forEach(r => {
        if (num(r.boxStock) > 0 && !seen.has(r.productId)) {
            seen.add(r.productId);
            lines.push({ kind: 'box', itemKey: r.productId, qty: num(r.boxStock) });
        }
    });
    Object.entries(plan.paperStock || {}).forEach(([key, kg]) => {
        if (num(kg) > 0) lines.push({ kind: 'paper', itemKey: key, qty: num(kg) });
    });
    return lines;
};

// --- Paper received on a PO -------------------------------------------------

export interface ReceiptLine {
    index: number;
    itemKey: string;
    name: string;
    /** Ordered quantity in kg, the default for what was received. */
    orderedKg: number;
}

/** The paper lines of a PO that can be received into stock (paper in kg/ton). */
export const poPaperLines = (
    items: { rawMaterialId: string; rawMaterialName: string; rawMaterialType: string; size: string; gsm: string; bf: string; quantity: string; unit: string }[],
    materials: RawMaterial[],
): ReceiptLine[] => {
    const byId = new Map(materials.map(m => [m.id, m]));
    const out: ReceiptLine[] = [];
    items.forEach((it, index) => {
        const m = byId.get(it.rawMaterialId);
        const key = rawMaterialPaperKey(m || { type: it.rawMaterialType, size: it.size, gsm: it.gsm, bf: it.bf });
        const kgs = lineKg(it.quantity, it.unit);
        if (!key || kgs === null) return;
        out.push({ index, itemKey: key, name: m?.name || it.rawMaterialName, orderedKg: kgs });
    });
    return out;
};

/**
 * Live stock for Paper Planning: box stock per product and paper stock per
 * key, for items that Stock Management tracks. Items it does not track are
 * left out (the planning sheet shows them as 0 / not tracked).
 */
export const liveStockForPlanning = (entries: StockEntry[]) => {
    const boxes: Record<string, number> = {};
    const paper: Record<string, number> = {};
    balancesByItem(entries).forEach((b, id) => {
        const [kind, ...rest] = id.split(':');
        const key = rest.join(':');
        if (kind === 'box') boxes[key] = b.onHand;
        else if (kind === 'paper') paper[key] = b.onHand;
    });
    return { boxes, paper };
};
