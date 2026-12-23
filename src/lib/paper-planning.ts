/**
 * Paper planning: turn customer order quantities into kilograms of paper to
 * buy, reel by reel.
 *
 * Per product (one row of the planning sheet):
 *
 *     total boxes  = pending order + new order
 *     net boxes    = max(0, total - boxes already in stock)
 *     net kg       = net boxes x gross kg per box
 *
 * Gross kg per box comes from the Box Designer data through the same costing
 * engine the quotations use (sheet size, every layer's GSM, flute take-up)
 * and INCLUDES the product's wastage %.
 *
 * Each box is split into its papers. A 3-ply 150/120/150 box needs two
 * different papers (150 gsm liners, 120 gsm flute), all on the reel width
 * of the box's deckle. Those are summed per paper across every product:
 *
 *     paper key    = material + BF + GSM + reel width
 *     need to buy  = max(0, required - paper in stock - paper already ordered)
 *
 * A product with more boxes in stock than on order contributes 0, never a
 * negative: spare boxes of one product don't reduce the paper another
 * product needs.
 */

import type { Product, ProductPlanningDefaults, PurchaseOrder, RawMaterial } from './types';
import { calculateLayers, deriveLayers, resolveGeometry, MIXED_PAPER } from './box-engine';
import type { RateContext } from './box-engine';
import { normalizeBF } from './utils';
import { NEPALI_MONTHS } from './constants';

/** One row as the user enters it. */
export interface PlanRowInput {
    productId: string;
    pendingQty: number;
    newQty: number;
    boxStock: number;
    /** Reel width in inches typed by the user; null/undefined = automatic. */
    reelInch?: number | null;
    /** Gross kg per box typed by the user; null/undefined = from the Box
     *  Designer data. The papers keep their calculated proportions. */
    weightKg?: number | null;
    /** Deckle in mm typed by the user; null/undefined = from the box size.
     *  Decides the automatic reel width. */
    deckleMm?: number | null;
    /** Paper raw material chosen per paper of the box. Keys are the Box
     *  Designer paper (`slotKey`), or 'p1' / 'p2' for a box without Box
     *  Designer data. The material decides type, GSM, BF and reel width. */
    paperPicks?: Record<string, string>;
    /** Share of paper 1 in %, when a box without Box Designer data uses two
     *  papers. Default 50. */
    split1Pct?: number | null;
    /** Choose paper layer by layer even though all layers share one paper. */
    perLayer?: boolean;
}

/** The saved working sheet. */
export interface PaperPlan {
    rows: PlanRowInput[];
    /** Paper in stock, kg, keyed by paper key. */
    paperStock: Record<string, number>;
    updatedAt?: string;
    updatedBy?: string;
    /** Results frozen at the last save, so a past month reads the same later
     *  even after products, weights or rates change. */
    snapshot?: PlanSnapshot;
}

/** One paper a single box needs. */
export interface PaperNeed {
    key: string;
    paperType: string;
    bf: string;
    gsm: number;
    reelInch: number;
    /** Gross kg of this paper in ONE box (accessories included). */
    kgPerBox: number;
    /** Box or accessory name, for the "used in" trail. */
    part: string;
    /** Layer roles using this paper, e.g. "Outer liner", "Flute". */
    roles: string[];
    /** Box layers only: the layer this need is (`L1` = outer, ...), which
     *  is what a paper choice attaches to. Accessories have none. */
    slot?: string;
    /** Deckle of the sheet this paper is for, mm. */
    deckleMm?: number;
    /** True when the reel width was set by hand (not from the deckle). */
    reelFixed?: boolean;
}

/** An accessory's papers; one paper/reel choice covers the whole accessory. */
export interface AccessoryPaper {
    slot: string;
    name: string;
    deckleMm: number;
    autoReelInch: number;
    papers: PaperSlot[];
}

/** One paper of the box itself that the user can choose a raw material for. */
export interface PaperSlot {
    slot: string;
    paperType: string;
    bf: string;
    gsm: number;
    roles: string[];
}

export interface ProductPaper {
    /** Gross kg per box, wastage included, accessories included. */
    boxKg: number;
    deckleMm: number;
    sheetLengthMm: number;
    autoReelInch: number;
    reelInch: number;
    wastagePercent: number;
    needs: PaperNeed[];
    /** The papers of the box itself (not accessories), for paper choice. */
    slots: PaperSlot[];
    /** Accessories (partitions, pads...), each with its own sheet and reel. */
    accessories: AccessoryPaper[];
    /** True when the Box Designer data gives a weight (size and GSM present). */
    hasDesign: boolean;
    warnings: string[];
}

const MM_PER_INCH = 25.4;

/** sessionStorage key the New PO form reads once to start with these lines. */
export const PO_PREFILL_KEY = 'po-prefill';

/** Paper weights don't depend on rates; the engine just needs a shape. */
const NO_RATES: RateContext = {
    kraftByBf: {}, virgin: 0, other: {}, conversion: 0, transport: 0, transportType: 'Per Consignment',
};

const num = (v: unknown): number => {
    const n = parseFloat(String(v ?? ''));
    return isNaN(n) ? 0 : n;
};

/** Deckle in mm to the reel width bought: up to the next half inch. */
export const reelInchFor = (deckleMm: number): number =>
    deckleMm > 0 ? Math.ceil((deckleMm / MM_PER_INCH) * 2 - 1e-9) / 2 : 0;

export const paperKey = (paperType: string, bf: string, gsm: number, reelInch: number): string =>
    `${(paperType || '').toUpperCase()}|${bf}|${gsm}|${reelInch}`;

const MATERIAL_NAMES: Record<string, string> = { KRAFT: 'Kraft', VIRGIN: 'Virgin' };

/** Paper type of a line whose paper was not chosen (box without Box Designer
 *  data and no raw material picked). Kept visible, never dropped. */
export const UNSPECIFIED = 'UNSPECIFIED';

/** Paper pick value meaning "second paper removed" (beats a saved pick). */
export const REMOVED = '-';

export const slotKey = (paperType: string, bf: string, gsm: number) => `${paperType}|${bf}|${gsm}`;

/** Material and BF only, e.g. "Kraft · 18 BF". */
export const paperName = (paperType: string, bf: string): string =>
    paperType === UNSPECIFIED ? 'Paper not chosen' : [MATERIAL_NAMES[paperType] || paperType || 'Paper', bf].filter(Boolean).join(' · ');

export const paperLabel = (n: { paperType: string; bf: string; gsm: number }): string => {
    if (n.paperType === UNSPECIFIED) return 'Paper not chosen';
    const name = MATERIAL_NAMES[n.paperType] || n.paperType || 'Paper';
    return [name, n.bf, `${n.gsm} gsm`].filter(Boolean).join(' · ');
};

/** BF is a kraft grade; other papers are matched without it. */
const bfFor = (paperType: string, bf: unknown): string =>
    (paperType || '').toUpperCase() === 'KRAFT' ? normalizeBF(bf) : '';

/** The costing item for one product, exactly as the Costing Dashboard builds it. */
export const productToCostItem = (product: Product): Record<string, unknown> => {
    const spec = (product.specification || {}) as Record<string, string | undefined>;
    const [l, b, h] = String(spec.dimension || '').split('x');
    return {
        l: l || '', b: b || '', h: h || '',
        noOfPcs: '1',
        ply: spec.ply || '3',
        fluteType: 'B',
        paperType: spec.paperType || 'KRAFT',
        paperBf: spec.paperBf || '18 BF',
        paperShade: spec.paperShade || 'NS',
        boxType: spec.boxType || 'RSC',
        topGsm: spec.topGsm || '120',
        flute1Gsm: spec.flute1Gsm || '100',
        middleGsm: spec.middleGsm || '',
        flute2Gsm: spec.flute2Gsm || '',
        liner2Gsm: spec.liner2Gsm || '',
        flute3Gsm: spec.flute3Gsm || '',
        liner3Gsm: spec.liner3Gsm || '',
        flute4Gsm: spec.flute4Gsm || '',
        bottomGsm: spec.bottomGsm || '120',
        liner4Gsm: spec.liner4Gsm || '',
        wastagePercent: spec.wastagePercent || '3.5',
        ...(product.layers?.length ? { layers: product.layers } : {}),
    };
};

/** Papers of one costing item (box or accessory), gross kg for `pcs` pieces. */
const itemNeeds = (item: Record<string, unknown>, part: string, reelOverride: number | null, deckleOverride: number | null = null, perLayer = false) => {
    const geometry = resolveGeometry(item);
    const wastage = num(item.wastagePercent);
    const deckle = deckleOverride && deckleOverride > 0 ? deckleOverride : geometry.sheetSizeL;
    const autoReel = reelInchFor(deckle);
    const reel = reelOverride && reelOverride > 0 ? reelOverride : autoReel;
    const needs: PaperNeed[] = [];
    if (geometry.sheetArea > 0) {
        calculateLayers(deriveLayers(item), geometry, wastage, NO_RATES).forEach(l => {
            if (l.gsm <= 0) return;
            const paperType = (l.paperType || '').toUpperCase();
            const bf = bfFor(paperType, l.bf);
            const kg = l.weightGross / 1000;
            const key = paperKey(paperType, bf, l.gsm, reel);
            // The box itself keeps one need per layer, so Outer, Flute and
            // Inner can each be given their own paper; accessories are summed.
            if (perLayer) {
                needs.push({ key, paperType, bf, gsm: l.gsm, reelInch: reel, kgPerBox: kg, part, roles: [l.roleLabel], slot: `L${l.position}`, deckleMm: deckle, reelFixed: !!(reelOverride && reelOverride > 0) });
                return;
            }
            const same = needs.find(n => n.key === key);
            if (same) {
                same.kgPerBox += kg;
                if (!same.roles.includes(l.roleLabel)) same.roles.push(l.roleLabel);
            } else needs.push({ key, paperType, bf, gsm: l.gsm, reelInch: reel, kgPerBox: kg, part, roles: [l.roleLabel], deckleMm: deckle, reelFixed: !!(reelOverride && reelOverride > 0) });
        });
    }
    return { geometry, wastage, deckle, autoReel, reel, needs };
};

/** Everything one product box needs, accessories (pieces per box) included. */
export const analyzeProductPaper = (product: Product, reelOverride?: number | null, deckleOverride?: number | null): ProductPaper => {
    const warnings: string[] = [];
    const main = itemNeeds(productToCostItem(product), product.name, reelOverride ?? null, deckleOverride ?? null, true);
    if (main.geometry.sheetArea <= 0) warnings.push('Box size (L x B x H) missing in Box Designer.');
    else if (main.needs.length === 0) warnings.push('Paper GSM missing in Box Designer.');

    const slots: PaperSlot[] = main.needs.map(n => ({
        slot: n.slot!, paperType: n.paperType, bf: n.bf, gsm: n.gsm, roles: n.roles,
    }));
    const needs = [...main.needs];
    const accessories: AccessoryPaper[] = [];
    (product.accessories || []).forEach((acc, index) => {
        const a = itemNeeds(acc as unknown as Record<string, unknown>, acc.name || 'Accessory', null);
        if (a.geometry.sheetArea <= 0) {
            warnings.push(`Accessory "${acc.name || 'unnamed'}" has no size and is left out.`);
            return;
        }
        const slot = `A:${acc.id || index}`;
        a.needs.forEach(n => needs.push({ ...n, slot }));
        accessories.push({
            slot, name: acc.name || 'Accessory', deckleMm: a.deckle, autoReelInch: a.reel,
            papers: a.needs.map(n => ({ slot, paperType: n.paperType, bf: n.bf, gsm: n.gsm, roles: n.roles })),
        });
    });

    const boxKg = needs.reduce((s, n) => s + n.kgPerBox, 0);
    return {
        boxKg,
        deckleMm: main.deckle,
        sheetLengthMm: main.geometry.sheetSizeB,
        autoReelInch: main.autoReel,
        reelInch: main.reel,
        wastagePercent: main.wastage,
        needs,
        slots,
        accessories,
        hasDesign: boxKg > 0,
        warnings,
    };
};

export interface EffectiveInput {
    deckleMm: number | null;
    reelInch: number | null;
    weightKg: number | null;
    paperPicks: Record<string, string>;
    split1Pct: number | null;
    /** Which values came from the product's saved defaults. */
    fromSaved: { deckle: boolean; reel: boolean; weight: boolean; picks: string[]; split: boolean };
}

/**
 * A row's own value wins; a blank one takes the value saved on the product
 * the last time it was planned. A paper pick of '' means "Auto" chosen on
 * purpose, which also beats a saved pick.
 */
export const effectiveInput = (input: PlanRowInput, product?: Product): EffectiveInput => {
    const d: ProductPlanningDefaults = product?.planning || {};
    const own = input.paperPicks || {};
    const savedPicks = d.paperPicks || {};
    const paperPicks: Record<string, string> = {};
    const fromSavedPicks: string[] = [];
    new Set([...Object.keys(savedPicks), ...Object.keys(own)]).forEach(k => {
        if (k in own) { if (own[k] && own[k] !== REMOVED) paperPicks[k] = own[k]; }
        else if (savedPicks[k]) { paperPicks[k] = savedPicks[k]; fromSavedPicks.push(k); }
    });
    const pos = (v: unknown) => (num(v) > 0 ? num(v) : null);
    const deckle = pos(input.deckleMm) ?? pos(d.deckleMm);
    const reel = pos(input.reelInch) ?? pos(d.reelInch);
    const weight = pos(input.weightKg) ?? pos(d.weightKg);
    const split = input.split1Pct ?? d.split1Pct ?? null;
    return {
        deckleMm: deckle, reelInch: reel, weightKg: weight, paperPicks, split1Pct: split,
        fromSaved: {
            deckle: !pos(input.deckleMm) && !!pos(d.deckleMm),
            reel: !pos(input.reelInch) && !!pos(d.reelInch),
            weight: !pos(input.weightKg) && !!pos(d.weightKg),
            picks: fromSavedPicks,
            split: input.split1Pct == null && d.split1Pct != null,
        },
    };
};

/**
 * What to save on the product after a month is saved: the values typed in
 * this row, merged over what was saved before. Null when nothing changes.
 */
export const defaultsToSave = (input: PlanRowInput, product: Product): ProductPlanningDefaults | null => {
    const before: ProductPlanningDefaults = product.planning || {};
    const next: ProductPlanningDefaults = { ...before };
    if (num(input.deckleMm) > 0) next.deckleMm = num(input.deckleMm);
    if (num(input.reelInch) > 0) next.reelInch = num(input.reelInch);
    if (num(input.weightKg) > 0) next.weightKg = num(input.weightKg);
    if (input.split1Pct != null) next.split1Pct = input.split1Pct;
    if (input.paperPicks && Object.keys(input.paperPicks).length) {
        const picks = { ...(before.paperPicks || {}) };
        Object.entries(input.paperPicks).forEach(([k, v]) => { if (v && v !== REMOVED) picks[k] = v; else delete picks[k]; });
        next.paperPicks = picks;
    }
    const norm = (x: ProductPlanningDefaults) => JSON.stringify({
        deckleMm: x.deckleMm ?? null, reelInch: x.reelInch ?? null, weightKg: x.weightKg ?? null, split1Pct: x.split1Pct ?? null,
        paperPicks: Object.fromEntries(Object.entries(x.paperPicks || {}).sort()),
    });
    return norm(next) === norm(before) ? null : next;
};

export interface PlanRowResult {
    input: PlanRowInput;
    product?: Product;
    paper?: ProductPaper;
    /** Row values after the product's saved defaults are applied. */
    eff?: EffectiveInput;
    /** kg per box as it goes to the paper table: Box Designer (or typed)
     *  weight after the chosen papers' GSM. netKg = netBoxes x boxKg. */
    boxKg?: number;
    /** kg per box straight from the Box Designer data, before any choice. */
    designKg?: number;
    /** Information (not problems), e.g. which stocked reel Auto picked. */
    notes?: string[];
    weightTyped?: boolean;
    totalQty: number;
    netBoxes: number;
    /** Boxes in stock beyond what's on order (shown, never subtracted elsewhere). */
    surplusBoxes: number;
    netKg: number;
}

export interface PaperLine {
    key: string;
    paperType: string;
    bf: string;
    gsm: number;
    reelInch: number;
    requiredKg: number;
    stockKg: number;
    onOrderKg: number;
    needKg: number;
    usedIn: string[];
    /** kg of this line per product (and accessory), adding up to requiredKg. */
    breakdown: { name: string; kg: number }[];
}

export interface PlanResult {
    rows: PlanRowResult[];
    papers: PaperLine[];
    totals: {
        pending: number; newQty: number; total: number; boxStock: number;
        netBoxes: number; netKg: number;
        requiredKg: number; stockKg: number; onOrderKg: number; needKg: number;
    };
}

export const computePlan = (
    plan: PaperPlan,
    products: Product[],
    onOrderKg: Record<string, number> = {},
    materials: RawMaterial[] = [],
): PlanResult => {
    const byId = new Map(products.map(p => [p.id, p]));
    const materialById = new Map(materials.map(m => [m.id, m]));
    const lines = new Map<string, PaperLine>();

    /** Add one product's paper to its line and return the kg added, so the
     *  row's own total is built from exactly the same figures. */
    const addNeed = (n: Pick<PaperNeed, 'paperType' | 'bf' | 'gsm' | 'reelInch'>, kgTotal: number, usedName: string, counts: boolean) => {
        const key = paperKey(n.paperType, n.bf, n.gsm, n.reelInch);
        let line = lines.get(key);
        if (!line) {
            line = {
                key, paperType: n.paperType, bf: n.bf, gsm: n.gsm, reelInch: n.reelInch,
                requiredKg: 0, stockKg: 0, onOrderKg: 0, needKg: 0, usedIn: [], breakdown: [],
            };
            lines.set(key, line);
        }
        line.requiredKg += kgTotal;
        if (counts) {
            if (!line.usedIn.includes(usedName)) line.usedIn.push(usedName);
            const b = line.breakdown.find(x => x.name === usedName);
            if (b) b.kg += kgTotal; else line.breakdown.push({ name: usedName, kg: kgTotal });
        }
        return kgTotal;
    };

    /** The paper spec of a chosen raw material, or null if it isn't a usable paper. */
    const pickSpec = (id?: string) => {
        const m = id ? materialById.get(id) : undefined;
        if (!m || !rawMaterialPaperKey(m)) return null;
        const paperType = RAW_TYPE_TO_PAPER[(m.type || '').trim().toLowerCase()];
        return { paperType, bf: bfFor(paperType, m.bf), gsm: num(m.gsm), reelInch: num(m.size) };
    };

    const rows: PlanRowResult[] = plan.rows.map(input => {
        const product = byId.get(input.productId);
        const pending = Math.max(0, num(input.pendingQty));
        const fresh = Math.max(0, num(input.newQty));
        const stock = Math.max(0, num(input.boxStock));
        const totalQty = pending + fresh;
        const netBoxes = Math.max(0, totalQty - stock);
        const surplusBoxes = Math.max(0, stock - totalQty);
        if (!product) return { input, totalQty, netBoxes, surplusBoxes, netKg: 0 };

        const eff = effectiveInput(input, product);
        const paper = analyzeProductPaper(product, eff.reelInch, eff.deckleMm);
        const picks = eff.paperPicks;
        const typed = num(eff.weightKg);
        const boxKg = typed > 0 ? typed : paper.boxKg;
        const counts = netBoxes > 0;

        // Kg per box as it actually goes to the paper table (after paper
        // choices), and the row total built from the same additions.
        let usedKgPerBox = 0;
        let rowKg = 0;
        const warn = (w: string) => { if (!paper.warnings.includes(w)) paper.warnings.push(w); };
        const notes: string[] = [];
        const note = (t: string) => { if (!notes.includes(t)) notes.push(t); };

        if (paper.hasDesign) {
            // A typed weight scales every paper by the same factor, so the
            // split between liners and flute stays as the Box Designer has it.
            const scale = typed > 0 ? typed / paper.boxKg : 1;
            const mismatches = new Set<string>();
            paper.needs.forEach(n => {
                const isBox = n.part === product.name;
                const usedName = isBox ? product.name : `${product.name} (${n.part})`;
                // 1. A layer's own raw material (per-layer choice). Picks made
                //    before per-layer choice were keyed by paper and still apply.
                const exactId = isBox && n.slot ? (picks[n.slot] ?? picks[slotKey(n.paperType, n.bf, n.gsm)]) : undefined;
                // 2. One paper + reel for the whole box (or the whole accessory):
                //    every layer keeps its designed GSM.
                const family = parseFamily(isBox ? picks.ALL : (n.slot ? picks[n.slot] : undefined));
                const exact = pickSpec(exactId);
                let spec: Pick<PaperNeed, 'paperType' | 'bf' | 'gsm' | 'reelInch'> | null = null;
                let kgPerBox = n.kgPerBox * scale;
                if (exact) {
                    spec = exact;
                    // A different GSM than designed changes the weight in proportion.
                    kgPerBox = n.kgPerBox * scale * (n.gsm > 0 ? exact.gsm / n.gsm : 1);
                } else if (family) {
                    spec = { paperType: family.paperType, bf: family.bf, gsm: n.gsm, reelInch: family.reelInch };
                }
                if (spec) {
                    if (n.paperType !== MIXED_PAPER && (spec.paperType !== n.paperType || spec.bf !== n.bf)) {
                        mismatches.add(`${paperName(n.paperType, n.bf)} designed, ${paperName(spec.paperType, spec.bf)} chosen${isBox ? '' : ` (${n.part})`}`);
                    }
                    rowKg += addNeed(spec, netBoxes * kgPerBox, usedName, counts);
                } else {
                    if (n.paperType === MIXED_PAPER) {
                        warn(isBox
                            ? 'Mixed paper (VIRGIN & KRAFT): choose Virgin or Kraft for each layer.'
                            : `Accessory "${n.part}" is Mixed paper: choose its paper.`);
                    }
                    // Auto: use a reel of this paper that is in stock, if one
                    // is wide enough for the deckle (the narrowest such reel).
                    const stocked = !n.reelFixed && n.paperType !== MIXED_PAPER
                        ? stockedReelFor(plan.paperStock, n.paperType, n.bf, n.gsm, n.deckleMm || 0) : null;
                    if (stocked && stocked !== n.reelInch) {
                        note(`Auto from stock: ${n.gsm} gsm on ${formatInch(stocked)} reel${isBox ? '' : ` (${n.part})`}`);
                        rowKg += addNeed({ ...n, reelInch: stocked }, netBoxes * kgPerBox, usedName, counts);
                    } else {
                        rowKg += addNeed(n, netBoxes * kgPerBox, usedName, counts);
                    }
                }
                usedKgPerBox += kgPerBox;
            });
            mismatches.forEach(m => warn(`Paper differs from Box Designer: ${m}.`));
        } else if (typed > 0) {
            // No usable Box Designer data: the typed weight is split over the
            // chosen paper(s). An unchosen paper still shows, as "Paper not
            // chosen", rather than vanishing from the totals.
            const two = !!picks.p2;
            const share1 = two ? Math.min(100, Math.max(0, eff.split1Pct ?? 50)) / 100 : 1;
            const fallbackReel = num(eff.reelInch) || paper.autoReelInch;
            (two ? [['p1', share1], ['p2', 1 - share1]] as const : [['p1', 1]] as const).forEach(([slot, share]) => {
                const spec = pickSpec(picks[slot]) || { paperType: UNSPECIFIED, bf: '', gsm: 0, reelInch: fallbackReel };
                if (spec.paperType === UNSPECIFIED) warn('Paper not chosen: pick it from the paper list so it can be ordered.');
                if (spec.reelInch <= 0) warn('Deckle not set: enter it, or pick a paper, to know the reel width.');
                rowKg += addNeed(spec, netBoxes * typed * share, product.name, counts);
                usedKgPerBox += typed * share;
            });
            warn('Using the typed weight per box.');
        } else {
            warn('Enter the weight per box to include it in Paper to order.');
        }

        return {
            input, product, paper, eff, notes, boxKg: usedKgPerBox || boxKg, designKg: paper.boxKg,
            weightTyped: typed > 0, totalQty, netBoxes, surplusBoxes, netKg: rowKg,
        };
    });

    const papers = Array.from(lines.values())
        .map(line => {
            const stockKg = Math.max(0, num(plan.paperStock?.[line.key]));
            const ordered = Math.max(0, num(onOrderKg[line.key]));
            return {
                ...line,
                stockKg,
                onOrderKg: ordered,
                needKg: Math.max(0, line.requiredKg - stockKg - ordered),
            };
        })
        .sort((a, b) => a.reelInch - b.reelInch || a.gsm - b.gsm || a.key.localeCompare(b.key));

    const sum = <T,>(list: T[], f: (x: T) => number) => list.reduce((s, x) => s + f(x), 0);
    return {
        rows,
        papers,
        totals: {
            pending: sum(rows, r => Math.max(0, num(r.input.pendingQty))),
            newQty: sum(rows, r => Math.max(0, num(r.input.newQty))),
            total: sum(rows, r => r.totalQty),
            boxStock: sum(rows, r => Math.max(0, num(r.input.boxStock))),
            netBoxes: sum(rows, r => r.netBoxes),
            netKg: sum(rows, r => r.netKg),
            requiredKg: sum(papers, p => p.requiredKg),
            stockKg: sum(papers, p => p.stockKg),
            onOrderKg: sum(papers, p => p.onOrderKg),
            needKg: sum(papers, p => p.needKg),
        },
    };
};

// --- Raw materials and purchase orders --------------------------------------

const RAW_TYPE_TO_PAPER: Record<string, string> = { 'kraft paper': 'KRAFT', 'virgin paper': 'VIRGIN' };

/** Paper key of a raw material record, or null when it isn't a paper reel. */
export const rawMaterialPaperKey = (m: Pick<RawMaterial, 'type' | 'size' | 'gsm' | 'bf'>): string | null => {
    const paperType = RAW_TYPE_TO_PAPER[(m.type || '').trim().toLowerCase()];
    const reel = num(m.size);
    const gsm = num(m.gsm);
    if (!paperType || reel <= 0 || gsm <= 0) return null;
    return paperKey(paperType, bfFor(paperType, m.bf), gsm, reel);
};

/** kg in one PO line, or null for a unit that isn't a weight. */
export const lineKg = (quantity: unknown, unit: string): number | null => {
    const u = (unit || '').trim().toLowerCase().replace(/\.$/, '');
    const q = num(quantity);
    if (['kg', 'kgs', 'kilogram', 'kilograms'].includes(u)) return q;
    if (['ton', 'tons', 'tonne', 'tonnes', 'mt'].includes(u)) return q * 1000;
    return null;
};

/** Statuses where the paper is ordered but not yet received. */
export const OPEN_PO_STATUSES = ['Ordered', 'Amended', 'Shipped'];

/** Paper already ordered and not yet delivered, kg per paper key. */
export const openOrderKg = (orders: PurchaseOrder[], materials: RawMaterial[]) => {
    const byId = new Map(materials.map(m => [m.id, m]));
    const kg: Record<string, number> = {};
    let skippedLines = 0;
    orders
        .filter(po => OPEN_PO_STATUSES.includes(po.status))
        .forEach(po => (po.items || []).forEach(item => {
            const material = byId.get(item.rawMaterialId);
            const key = rawMaterialPaperKey(material || { type: item.rawMaterialType, size: item.size, gsm: item.gsm, bf: item.bf });
            if (!key) return;
            const k = lineKg(item.quantity, item.unit);
            if (k === null) { skippedLines += 1; return; }
            kg[key] = (kg[key] || 0) + k;
        }));
    return { kg, skippedLines };
};

/** Reel widths (inches) of the paper raw materials, for the reel dropdown. */
export const reelOptions = (materials: RawMaterial[]): number[] =>
    Array.from(new Set(
        materials.filter(m => rawMaterialPaperKey(m)).map(m => num(m.size))
    )).sort((a, b) => a - b);

/** The raw material record that buys this paper, if one exists. */
export const findRawMaterial = (line: Pick<PaperLine, 'key'>, materials: RawMaterial[]) =>
    materials.find(m => rawMaterialPaperKey(m) === line.key);

export const formatInch = (inch: number) => `${Number(inch.toFixed(2))}"`;

// --- Order status report (shared with customers) ----------------------------

export interface OrderStatusRow {
    productName: string;
    size: string;
    ply: string;
    orderQty: number;
    readyQty: number;
    inProgressQty: number;
    status: 'Ready to dispatch' | 'Partly ready' | 'In production';
}

export const NO_CUSTOMER = 'No customer set';

/** Customer of a product, as set on the product (its party). */
export const customerOf = (p?: Product) => (p?.partyName || '').trim() || NO_CUSTOMER;

/**
 * What a customer may see: their orders, how many boxes are ready, how many
 * are still being made. Ready = boxes in stock up to the order quantity;
 * nothing about weights, paper or costs.
 */
export const orderStatusRows = (result: PlanResult, customer: string | null): OrderStatusRow[] =>
    result.rows
        .filter(r => r.product && r.totalQty > 0 && (customer === null || customerOf(r.product) === customer))
        .map(r => {
            const ready = Math.min(Math.max(0, num(r.input.boxStock)), r.totalQty);
            const inProgress = r.totalQty - ready;
            return {
                productName: r.product!.name,
                size: r.product!.specification?.dimension ? `${r.product!.specification.dimension} mm` : '',
                ply: r.product!.specification?.ply || '',
                orderQty: r.totalQty,
                readyQty: ready,
                inProgressQty: inProgress,
                status: inProgress === 0 ? 'Ready to dispatch' : ready > 0 ? 'Partly ready' : 'In production',
            };
        });

// --- Monthly plans -----------------------------------------------------------

/** A planning month in the Nepali calendar, "2083-09" (year-month, 01-12). */
export type PlanMonth = string;

export const monthKey = (bsYear: number, bsMonthIndex: number): PlanMonth =>
    `${bsYear}-${String(bsMonthIndex + 1).padStart(2, '0')}`;

export const parseMonth = (m: PlanMonth) => {
    const [y, mm] = m.split('-').map(Number);
    return { year: y, monthIndex: (mm || 1) - 1 };
};

export const monthLabel = (m: PlanMonth) => {
    const { year, monthIndex } = parseMonth(m);
    return `${NEPALI_MONTHS.find(x => x.value === monthIndex)?.name || monthIndex + 1} ${year}`;
};

export const shiftMonth = (m: PlanMonth, by: number): PlanMonth => {
    const { year, monthIndex } = parseMonth(m);
    const t = year * 12 + monthIndex + by;
    return monthKey(Math.floor(t / 12), ((t % 12) + 12) % 12);
};

export interface PlanSnapshot {
    rows: {
        productId: string; productName: string; customer: string;
        boxKg: number; totalQty: number; boxStock: number; readyQty: number;
        netBoxes: number; netKg: number;
    }[];
    papers: {
        key: string; label: string; reelInch: number;
        requiredKg: number; stockKg: number; onOrderKg: number; needKg: number;
    }[];
    totals: PlanResult['totals'];
}

export const snapshotOf = (result: PlanResult): PlanSnapshot => ({
    rows: result.rows.filter(r => r.product).map(r => ({
        productId: r.input.productId,
        productName: r.product!.name,
        customer: customerOf(r.product),
        boxKg: r.boxKg || 0,
        totalQty: r.totalQty,
        boxStock: Math.max(0, num(r.input.boxStock)),
        readyQty: Math.min(Math.max(0, num(r.input.boxStock)), r.totalQty),
        netBoxes: r.netBoxes,
        netKg: r.netKg,
    })),
    papers: result.papers.map(p => ({
        key: p.key, label: paperLabel(p), reelInch: p.reelInch,
        requiredKg: p.requiredKg, stockKg: p.stockKg, onOrderKg: p.onOrderKg, needKg: p.needKg,
    })),
    totals: result.totals,
});

/** Start a month from another plan: the same products, optionally with their
 *  quantities and stock. Reel and weight choices always carry over. */
export const startFrom = (source: PaperPlan, withQuantities: boolean): PaperPlan => ({
    rows: source.rows.map(r => ({
        productId: r.productId,
        pendingQty: withQuantities ? r.pendingQty : 0,
        newQty: withQuantities ? r.newQty : 0,
        boxStock: withQuantities ? r.boxStock : 0,
        reelInch: r.reelInch ?? null,
        weightKg: r.weightKg ?? null,
        deckleMm: r.deckleMm ?? null,
        ...(r.paperPicks ? { paperPicks: { ...r.paperPicks } } : {}),
        split1Pct: r.split1Pct ?? null,
    })),
    paperStock: withQuantities ? { ...source.paperStock } : {},
});

export interface CompareLine { key: string; label: string; a: number; b: number; diff: number }

/** Month A against month B, per product (order pcs) and per paper (required kg). */
export const compareSnapshots = (a: PlanSnapshot | undefined, b: PlanSnapshot | undefined) => {
    const merge = <T,>(la: T[], lb: T[], key: (x: T) => string, label: (x: T) => string, val: (x: T) => number): CompareLine[] => {
        const map = new Map<string, CompareLine>();
        la.forEach(x => map.set(key(x), { key: key(x), label: label(x), a: val(x), b: 0, diff: 0 }));
        lb.forEach(x => {
            const line = map.get(key(x)) || { key: key(x), label: label(x), a: 0, b: 0, diff: 0 };
            line.b += val(x);
            map.set(key(x), line);
        });
        return Array.from(map.values()).map(l => ({ ...l, diff: l.a - l.b })).sort((x, y) => x.label.localeCompare(y.label));
    };
    return {
        products: merge(a?.rows || [], b?.rows || [], r => r.productId, r => r.productName, r => r.totalQty),
        papers: merge(a?.papers || [], b?.papers || [], p => p.key, p => `${p.label} @ ${formatInch(p.reelInch)}`, p => p.requiredKg),
    };
};

/** Name a new paper raw material the way the PO form does. */
export const rawMaterialForLine = (line: Pick<PaperLine, 'paperType' | 'bf' | 'gsm' | 'reelInch'>) => {
    const type = line.paperType === 'VIRGIN' ? 'Virgin Paper' : 'Kraft Paper';
    const size = String(Number(line.reelInch.toFixed(2)));
    const parts = [type, `${size} inch`, `${line.gsm} GSM`];
    if (line.bf) parts.push(line.bf);
    return { type, name: parts.join(' - '), size, gsm: String(line.gsm), bf: line.bf, units: ['KG'] };
};

/**
 * True when the box's layers use different papers (type, or BF for kraft),
 * or the old Mixed label: then each layer needs its own paper choice.
 * Different GSMs alone are normal and still count as one paper.
 */
export const isPaperCombination = (slots: PaperSlot[]): boolean =>
    slots.some(s => s.paperType === MIXED_PAPER) || new Set(slots.map(s => `${s.paperType}|${s.bf}`)).size > 1;

/** Reel widths stocked for one paper (type and BF); all paper reels if none. */
export const reelOptionsFor = (materials: RawMaterial[], paperType: string, bf: string): number[] => {
    const own = materials.filter(m => {
        const [t, b] = (rawMaterialPaperKey(m) || '').split('|');
        return t === paperType && b === bf;
    });
    return reelOptions(own.length ? own : materials);
};

// --- Paper + reel families (one choice for all layers) ----------------------

/** A paper family: material and BF at one reel width; GSM comes from each layer. */
export const familyValue = (paperType: string, bf: string, reelInch: number) => `fam:${paperType}|${bf}|${reelInch}`;

export const parseFamily = (v?: string) => {
    if (!v || !v.startsWith('fam:')) return null;
    const [paperType, bf, reel] = v.slice(4).split('|');
    const reelInch = num(reel);
    return paperType && reelInch > 0 ? { paperType, bf: bf || '', reelInch } : null;
};

export interface PaperFamily { value: string; paperType: string; bf: string; reelInch: number; gsms: number[] }

/** Every paper + reel width in the raw material list, with the GSMs stocked. */
export const paperFamilies = (materials: RawMaterial[]): PaperFamily[] => {
    const map = new Map<string, PaperFamily>();
    materials.forEach(m => {
        const key = rawMaterialPaperKey(m);
        if (!key) return;
        const [paperType, bf, gsm, reel] = key.split('|');
        const value = familyValue(paperType, bf, num(reel));
        const f = map.get(value) || { value, paperType, bf, reelInch: num(reel), gsms: [] };
        if (!f.gsms.includes(num(gsm))) f.gsms.push(num(gsm));
        map.set(value, f);
    });
    return Array.from(map.values())
        .map(f => ({ ...f, gsms: f.gsms.sort((a, b) => a - b) }))
        .sort((a, b) => a.paperType.localeCompare(b.paperType) || a.bf.localeCompare(b.bf) || a.reelInch - b.reelInch);
};

export const familyLabel = (f: { paperType: string; bf: string; reelInch: number }) =>
    `${paperName(f.paperType, f.bf)} · ${formatInch(f.reelInch)} reel`;

/**
 * The narrowest reel of this paper that is in stock and at least as wide
 * as the deckle; null when none is. Used by Auto, so paper already in the
 * store is used before new paper is bought.
 */
export const stockedReelFor = (
    paperStock: Record<string, number> | undefined, paperType: string, bf: string, gsm: number, deckleMm: number,
): number | null => {
    const prefix = `${paperType}|${bf}|${gsm}|`;
    const reels = Object.entries(paperStock || {})
        .filter(([k, kgs]) => k.startsWith(prefix) && num(kgs) > 0)
        .map(([k]) => num(k.slice(prefix.length)))
        .filter(r => r > 0 && (deckleMm <= 0 || r * MM_PER_INCH >= deckleMm - 1e-6))
        .sort((a, b) => a - b);
    return reels[0] ?? null;
};

/** Why a paper line can't be ordered yet, or null when it can. */
export const lineIssue = (line: Pick<PaperLine, 'paperType' | 'reelInch'>): string | null => {
    if (line.paperType === UNSPECIFIED) return 'Paper not chosen';
    if (line.paperType === MIXED_PAPER) return 'Mixed paper: choose Virgin or Kraft per layer';
    if (line.reelInch <= 0) return 'Reel width unknown';
    return null;
};

export const reelText = (inch: number) => (inch > 0 ? formatInch(inch) : 'Reel not set');

// --- Ordering in tons or kg ---------------------------------------------------

export type OrderUnit = 'ton' | 'kg';
/** Ton orders: exact, up to the next half ton, or up to the next full ton. */
export type OrderRounding = 'exact' | 'half' | 'one';

const round3 = (n: number) => Number(n.toFixed(3));

/** Suggested order quantity, in the order unit, for a paper need in kg. */
export const suggestOrderQty = (needKg: number, unit: OrderUnit, rounding: OrderRounding): number => {
    if (needKg <= 0) return 0;
    if (unit === 'kg') return Math.ceil(needKg - 1e-9);
    const t = needKg / 1000;
    if (rounding === 'one') return Math.ceil(t - 1e-9);
    if (rounding === 'half') return Math.ceil(t * 2 - 1e-9) / 2;
    return Math.ceil(t * 1000 - 1e-9) / 1000;
};

/**
 * PO quantity and unit for one line. Uses the material's ton unit for a ton
 * order and its kg unit for a kg order; if it only has the other one, the
 * quantity is converted. Null when the material has no weight unit at all.
 */
export const poQuantity = (units: string[], qty: number, unit: OrderUnit): { quantity: string; unit: string } | null => {
    const kgUnit = units.find(u => lineKg(1, u) === 1);
    const tonUnit = units.find(u => lineKg(1, u) === 1000);
    const kgs = unit === 'ton' ? qty * 1000 : qty;
    if (unit === 'ton' && tonUnit) return { quantity: String(round3(qty)), unit: tonUnit };
    if (kgUnit) return { quantity: String(round3(kgs)), unit: kgUnit };
    if (tonUnit) return { quantity: String(round3(kgs / 1000)), unit: tonUnit };
    return null;
};
