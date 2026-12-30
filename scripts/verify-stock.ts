/**
 * Checks for Stock Management balances.
 *
 * Run with:  npx tsx scripts/verify-stock.ts
 */

import {
    balanceOf, historyOf, statusOf, openingFromPlan, poPaperLines, liveStockForPlanning, unitFor, describeItem, isOtherMaterial, type StockEntry,
} from '../src/lib/stock';
import type { RawMaterial } from '../src/lib/types';

let passed = 0;
let failed = 0;
const check = (label: string, actual: unknown, expected: unknown) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (ok) passed++; else { failed++; console.error(`FAIL ${label}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`); }
};

let n = 0;
const e = (type: StockEntry['type'], qty: number, date: string, extra: Partial<StockEntry> = {}): StockEntry => ({
    id: String(++n), kind: 'box', itemKey: 'parle35', itemName: 'Parle 35 GM', type, qty, unit: 'pcs',
    date, createdBy: 't', createdAt: `2026-01-01T00:00:${String(n).padStart(2, '0')}Z`, ...extra,
});

// The user's example: Day 1 count 10,000, Day 3 count 6,000.
const parle = [e('count', 10000, '2026-12-01'), e('count', 6000, '2026-12-03')];
check('on hand = last count', balanceOf(parle).onHand, 6000);
check('history newest first with change', historyOf(parle).map(h => [h.before, h.after, h.change]), [[10000, 6000, -4000], [0, 10000, 10000]]);

// Paper: count 500 kg, PO delivers 1,060 kg, then a count says 1,400.
const paper = [
    e('opening', 500, '2026-12-01', { kind: 'paper', itemKey: 'KRAFT|20 BF|120|36', unit: 'kg' }),
    e('received', 1060, '2026-12-05', { kind: 'paper', itemKey: 'KRAFT|20 BF|120|36', unit: 'kg', poId: 'po1' }),
];
const mid = balanceOf(paper);
check('received adds to last count', [mid.onHand, mid.receivedSince, mid.lastCount], [1560, 1060, { date: '2026-12-01', qty: 500 }]);
const after = balanceOf([...paper, e('count', 1400, '2026-12-09', { kind: 'paper', itemKey: 'KRAFT|20 BF|120|36', unit: 'kg' })]);
check('a count resets the balance', [after.onHand, after.receivedSince], [1400, 0]);

// Entries typed out of order still apply by date.
check('applied by date', balanceOf([e('count', 6000, '2026-12-03'), e('count', 10000, '2026-12-01')]).onHand, 6000);
// A delivery dated before the last count is already inside that count.
check('older receipt is inside the later count', balanceOf([e('count', 800, '2026-12-10'), e('received', 300, '2026-12-08')]).onHand, 800);

check('status out', statusOf(0, 100), 'out');
check('status low', statusOf(80, 100), 'low');
check('status ok without level', statusOf(5), 'ok');

check('opening from plan', openingFromPlan({
    rows: [
        { productId: 'a', pendingQty: 0, newQty: 0, boxStock: 50 },
        { productId: 'b', pendingQty: 0, newQty: 0, boxStock: 0 },
    ],
    paperStock: { 'KRAFT|20 BF|120|36': 300, 'KRAFT|20 BF|150|36': 0 },
}), [
    { kind: 'box', itemKey: 'a', qty: 50 },
    { kind: 'paper', itemKey: 'KRAFT|20 BF|120|36', qty: 300 },
]);

const mats: RawMaterial[] = [
    { id: 'k', type: 'Kraft Paper', name: 'Kraft Paper - 36 inch - 120 GSM - 20 BF', size: '36', gsm: '120', bf: '20 BF', units: ['KG', 'Ton.'], createdBy: '', createdAt: '', ownership: 'Both' },
    { id: 'g', type: 'Gum', name: 'Gum', size: '', gsm: '', bf: '', units: ['KG'], createdBy: '', createdAt: '', ownership: 'Both' },
];
const item = (rawMaterialId: string, quantity: string, unit: string) => ({ rawMaterialId, rawMaterialName: '', rawMaterialType: '', size: '', gsm: '', bf: '', quantity, unit });
check('PO paper lines (ton -> kg, gum skipped)', poPaperLines([item('k', '1', 'Ton.'), item('g', '20', 'KG')], mats),
    [{ index: 0, itemKey: 'KRAFT|20 BF|120|36', name: 'Kraft Paper - 36 inch - 120 GSM - 20 BF', orderedKg: 1000 }]);

check('live stock for planning', liveStockForPlanning([...parle, ...paper]), { boxes: { parle35: 6000 }, paper: { 'KRAFT|20 BF|120|36': 1560 } });

// Other raw materials: own unit and category; not part of Paper Planning stock.
const gum: RawMaterial = { id: 'g1', type: 'Gum', name: 'Starch gum', size: '', gsm: '', bf: '', units: ['Bag', 'KG'], createdBy: '', createdAt: '', ownership: 'Both' };
check('material unit = its first unit', unitFor('material', gum), 'Bag');
check('material described by type', [describeItem('material', 'g1', [], [gum]).name, describeItem('material', 'g1', [], [gum]).category], ['Starch gum', 'Gum']);
check('gum is an other material', isOtherMaterial(gum), true);
check('planning ignores other materials', liveStockForPlanning([e('count', 12, '2026-12-01', { kind: 'material', itemKey: 'g1', unit: 'Bag' })]), { boxes: {}, paper: {} });

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
