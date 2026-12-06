/**
 * @fileOverview The figures behind a quoted price, for the costing report.
 *
 * Each quotation row is re-analysed here with the costing's own rates, so the
 * report shows exactly what the engine priced: the sheet it cut, the flute
 * take-up, every layer's paper, BF, GSM and rate, the weights and the costs.
 * The quotation preview lets each of these be shown or hidden.
 */

import { analyzeBox, materialLabel, resolveTakeUp, FLUTE_PROFILES } from './box-engine';
import type { BoxAnalysis, RateContext } from './box-engine';
import { formatAmount2 } from './utils';

/** The rates a costing was priced at, as saved on the report. */
export interface CostingRates {
    kraftPaperCosts: Record<string, number>;
    virginPaperCost: number;
    conversionCost: number;
    accessoryConversionCost: number;
    otherPaperCosts?: Record<string, number>;
    fluteTakeUps?: Record<string, number>;
    transportCost: number;
    transportCostType: 'Per Piece' | 'Per Consignment';
}

export type CostingParamKey =
    | 'sheet' | 'flute' | 'paper' | 'boardGsm' | 'weight' | 'wastage'
    | 'paperRate' | 'conversion' | 'effectiveRate' | 'paperCost' | 'transport'
    | 'layers' | 'ratesUsed';

export const COSTING_PARAMS: { key: CostingParamKey; label: string }[] = [
    { key: 'sheet', label: 'Sheet size & area' },
    { key: 'flute', label: 'Flute profile & take-up' },
    { key: 'paper', label: 'Paper type & BF' },
    { key: 'boardGsm', label: 'Board GSM' },
    { key: 'weight', label: 'Paper weight (net / gross)' },
    { key: 'wastage', label: 'Wastage %' },
    { key: 'paperRate', label: 'Paper rate (NPR/kg)' },
    { key: 'conversion', label: 'Conversion cost (NPR/kg)' },
    { key: 'effectiveRate', label: 'Effective rate (NPR/kg)' },
    { key: 'paperCost', label: 'Paper cost' },
    { key: 'transport', label: 'Transport' },
    { key: 'layers', label: 'Layer-by-layer breakdown' },
    { key: 'ratesUsed', label: 'Rates used (summary)' },
];

/** Keys that add a line under each quotation row (all but the report-level summary). */
export const ROW_PARAM_KEYS = COSTING_PARAMS.map(p => p.key).filter(k => k !== 'layers' && k !== 'ratesUsed');

export const rateContextFor = (r: CostingRates, isAccessory: boolean): RateContext => ({
    kraftByBf: r.kraftPaperCosts || {},
    virgin: Number(r.virginPaperCost) || 0,
    other: r.otherPaperCosts || {},
    fluteTakeUps: r.fluteTakeUps || {},
    conversion: Number(r.conversionCost) || 0,
    accessoryConversion: Number(r.accessoryConversionCost) || 0,
    transport: Number(r.transportCost) || 0,
    transportType: r.transportCostType,
    isAccessory,
});

const rs = (n: number) => `Rs. ${formatAmount2(n)}`;
const g = (n: number) => `${(n || 0).toFixed(1)} g`;
const paperName = (paperType: string, bf: string) =>
    paperType === 'KRAFT' && bf ? `${materialLabel(paperType)} ${bf}` : materialLabel(paperType);

export interface LayerRow {
    layer: string;
    paper: string;
    gsm: string;
    takeUp: string;
    effectiveGsm: string;
    weight: string;
    rate: string;
    cost: string;
}

export interface CostingDetail {
    analysis: BoxAnalysis;
    /** One "Label: value" text per row parameter. */
    values: Record<string, string>;
    layers: LayerRow[];
}

/** Analyse one row (or accessory) with the costing's rates. Null when it has no size. */
export const costingDetail = (item: any, rates: CostingRates, isAccessory = false): CostingDetail | null => {
    const ctx = rateContextFor(rates, isAccessory);
    const a = analyzeBox(item, ctx);
    if (a.geometry.sheetArea <= 0) return null;

    const priced = a.layers.filter(l => l.gsm > 0);
    const conversion = (isAccessory ? ctx.accessoryConversion : ctx.conversion) || 0;
    const pcs = a.geometry.pcs;
    const perPcs = pcs > 1 ? ` (for ${pcs} pcs)` : '';

    const flutes = priced.filter(l => l.kind === 'flute');
    const papers: string[] = [];
    const paperRates: string[] = [];
    priced.forEach(l => {
        const name = paperName(l.paperType, l.bf);
        if (!papers.includes(name)) {
            papers.push(name);
            paperRates.push(`${name} ${l.rateMissing ? 'NOT SET' : rs(l.paperRate)}`);
        }
    });
    const rawGsm = priced.reduce((s, l) => s + l.gsm, 0);
    const kg = a.totalWeightGross / 1000;

    const values: Record<string, string> = {
        sheet: `Sheet (deckle × length) ${a.geometry.sheetSizeL.toFixed(0)} × ${a.geometry.sheetSizeB.toFixed(0)} mm`
            + ` / ${(a.geometry.sheetSizeL / 25.4).toFixed(2)}" × ${(a.geometry.sheetSizeB / 25.4).toFixed(2)}" (${a.geometry.sheetArea.toFixed(4)} m²)`
            + (a.geometry.isBox ? ' · RSC: (W+H+20) × (2L+2W+62)' : ' · flat sheet L × W'),
        flute: flutes.length
            ? `Flute ${flutes.map(l => `${a.construction.layers.find(x => x.id === l.layerId)?.fluteProfile || '-'} ×${l.takeUp}`).join(' + ')}`
            : 'Flute none',
        paper: `Paper ${papers.join(' + ')}`,
        boardGsm: `Board GSM ${a.totalGsm.toFixed(1)} (${rawGsm.toFixed(0)} before flute take-up)`,
        weight: `Weight ${g(a.totalWeightNet)} net · ${g(a.totalWeightGross)} gross${perPcs}`,
        wastage: `Wastage ${a.wastagePercent}%`,
        paperRate: `Paper rate ${paperRates.join(' · ')}/kg`,
        conversion: `Conversion ${rs(conversion)}/kg${isAccessory ? ' (accessory)' : ''}`,
        effectiveRate: `Effective ${kg > 0 ? rs(a.paperCost / kg) : '-'}/kg`,
        paperCost: `Paper cost ${rs(a.paperCost)}${perPcs}`,
        transport: isAccessory
            ? 'Transport n/a (rides with the box)'
            : ctx.transportType === 'Per Piece'
                ? `Transport ${rs(a.transportCost)} (${rs(ctx.transport)} × ${pcs} pcs)`
                : 'Transport per consignment (charged once on the quotation)',
    };

    const layers: LayerRow[] = a.layers.map(l => ({
        layer: l.roleLabel,
        paper: paperName(l.paperType, l.bf),
        gsm: String(l.gsm),
        takeUp: l.kind === 'flute' ? `×${l.takeUp}` : '-',
        effectiveGsm: l.effectiveGsm.toFixed(1),
        weight: g(l.weightGross),
        rate: l.rateMissing ? 'NOT SET' : `${rs(l.paperRate)} + ${formatAmount2(conversion)}`,
        cost: rs(l.cost),
    }));

    return { analysis: a, values, layers };
};

/** Report-level list of the rates the costing used. */
export const ratesUsedLines = (r: CostingRates): string[] => {
    const lines: string[] = [];
    const kraft = Object.entries(r.kraftPaperCosts || {}).filter(([, v]) => Number(v) > 0);
    if (kraft.length) lines.push(`Kraft: ${kraft.map(([bf, v]) => `${bf} ${rs(Number(v))}`).join(' · ')} per kg`);
    if (Number(r.virginPaperCost) > 0) lines.push(`Virgin: ${rs(Number(r.virginPaperCost))} per kg`);
    const other = Object.entries(r.otherPaperCosts || {}).filter(([, v]) => Number(v) > 0);
    if (other.length) lines.push(`Other papers: ${other.map(([k, v]) => `${materialLabel(k)} ${rs(Number(v))}`).join(' · ')} per kg`);
    lines.push(`Conversion: ${rs(Number(r.conversionCost) || 0)} per kg · Accessory conversion: ${rs(Number(r.accessoryConversionCost) || 0)} per kg`);
    lines.push(`Transport: ${rs(Number(r.transportCost) || 0)} ${r.transportCostType === 'Per Piece' ? 'per piece' : 'per consignment'}`);
    lines.push(`Flute take-up: ${Object.keys(FLUTE_PROFILES).map(k => `${k} ×${resolveTakeUp(k, r.fluteTakeUps)}`).join(' · ')}`);
    return lines;
};
