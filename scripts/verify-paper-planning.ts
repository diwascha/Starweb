/**
 * Checks for the paper planning maths against hand calculations.
 *
 * Run with:  npx tsx scripts/verify-paper-planning.ts
 */

import {
    analyzeProductPaper, computePlan, reelInchFor, openOrderKg, lineKg, rawMaterialPaperKey, paperKey, reelOptions, orderStatusRows, monthKey, shiftMonth, monthLabel, startFrom, snapshotOf, compareSnapshots, rawMaterialForLine, defaultsToSave, lineIssue, isPaperCombination, reelOptionsFor, findRawMaterial, familyValue, paperFamilies, suggestOrderQty, poQuantity, stockedReelFor,
} from '../src/lib/paper-planning';
import type { Product, PurchaseOrder, RawMaterial } from '../src/lib/types';

let passed = 0;
let failed = 0;
const check = (label: string, actual: any, expected: any, eps = 1e-6) => {
    const ok = typeof expected === 'number' ? Math.abs(actual - expected) <= eps : JSON.stringify(actual) === JSON.stringify(expected);
    if (ok) passed++; else { failed++; console.error(`FAIL ${label}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`); }
};

const product = (id: string, spec: Record<string, string>, extra: Partial<Product> = {}): Product => ({
    id, name: id, specification: spec as any, createdBy: 't', createdAt: '', ...extra,
} as Product);

// 300 x 200 x 150, 3 ply 150/120/150 kraft 18 BF, B flute, 3.5 % wastage.
// Sheet: deckle = 200 + 150 + 20 = 370 mm, length = 600 + 400 + 62 = 1062 mm.
const A = product('A', {
    dimension: '300x200x150', ply: '3', paperType: 'KRAFT', paperBf: '18 BF',
    topGsm: '150', flute1Gsm: '120', bottomGsm: '150', wastagePercent: '3.5',
});
const area = 0.370 * 1.062;
const linerKg = area * 150 * 2 * 1.035 / 1000;      // two 150 gsm liners
const fluteKg = area * 120 * 1.35 * 1.035 / 1000;   // B flute take-up 1.35

const pa = analyzeProductPaper(A);
check('deckle mm', pa.deckleMm, 370);
check('sheet length mm', pa.sheetLengthMm, 1062);
check('auto reel 370mm -> 15"', pa.reelInch, 15);   // 14.57" up to the next half inch
check('one need per box layer', pa.needs.map(n => n.slot), ['L1', 'L2', 'L3']);
check('liner kg/box', pa.needs.filter(n => n.gsm === 150).reduce((t, n) => t + n.kgPerBox, 0), linerKg);
check('flute kg/box', pa.needs.find(n => n.gsm === 120)!.kgPerBox, fluteKg);
check('box kg', pa.boxKg, linerKg + fluteKg);

check('reel 622.3mm = 24.5"', reelInchFor(622.3), 24.5);
check('reel 622.4mm -> 25"', reelInchFor(622.4), 25);

// Override the reel.
check('reel override', analyzeProductPaper(A, 24.5).needs[0].reelInch, 24.5);

// Product B shares the 150 gsm liner on the same reel when overridden to 15".
const B = product('B', {
    dimension: '250x200x150', ply: '3', paperType: 'KRAFT', paperBf: '18 BF',
    topGsm: '150', flute1Gsm: '100', bottomGsm: '150', wastagePercent: '0',
});
const pb = analyzeProductPaper(B, 15);
const bLiner = pb.needs.find(n => n.gsm === 150)!.kgPerBox;

const result = computePlan({
    rows: [
        { productId: 'A', pendingQty: 1000, newQty: 500, boxStock: 300 },   // net 1200
        { productId: 'B', pendingQty: 0, newQty: 100, boxStock: 400, reelInch: 15 }, // surplus 300, net 0
    ],
    paperStock: { [paperKey('KRAFT', '18 BF', 150, 15)]: 100 },
}, [A, B], { [paperKey('KRAFT', '18 BF', 120, 15)]: 50 });

check('row A net', result.rows[0].netBoxes, 1200);
check('row B net never negative', result.rows[1].netBoxes, 0);
check('row B surplus', result.rows[1].surplusBoxes, 300);
check('row A net kg', result.rows[0].netKg, 1200 * (linerKg + fluteKg));
const liner = result.papers.find(p => p.gsm === 150)!;
const flute = result.papers.find(p => p.gsm === 120)!;
check('liner required (B adds nothing)', liner.requiredKg, 1200 * linerKg);
check('liner need = required - stock', liner.needKg, 1200 * linerKg - 100);
check('flute need = required - on order', flute.needKg, 1200 * fluteKg - 50);
check('B unused paper 100gsm required 0', result.papers.find(p => p.gsm === 100)!.requiredKg, 0);
check('liner used in', liner.usedIn, ['A']);
check('total net kg', result.totals.netKg, 1200 * (linerKg + fluteKg));
check('unused bLiner sanity', bLiner > 0, true);

// Typed weight: double the calculated weight, papers scale together.
const typed = computePlan({ rows: [{ productId: 'A', pendingQty: 100, newQty: 0, boxStock: 0, weightKg: 2 * (linerKg + fluteKg) }], paperStock: {} }, [A]);
check('typed weight net kg', typed.rows[0].netKg, 200 * (linerKg + fluteKg));
check('typed weight scales liner', typed.papers.find(p => p.gsm === 150)!.requiredKg, 200 * linerKg);
check('typed weight scales flute', typed.papers.find(p => p.gsm === 120)!.requiredKg, 200 * fluteKg);

// Stock bigger than requirement: need stops at 0.
const over = computePlan({ rows: [{ productId: 'A', pendingQty: 10, newQty: 0, boxStock: 0 }], paperStock: { [liner.key]: 1e6 } }, [A]);
check('need never negative', over.papers.find(p => p.gsm === 150)!.needKg, 0);

// Accessory: 2 partitions per box, 200 x 150 pad, 3 ply 120/100/120, no wastage.
const C = product('C', { dimension: '300x200x150', ply: '3', topGsm: '150', flute1Gsm: '120', bottomGsm: '150', wastagePercent: '0' }, {
    accessories: [{
        id: 'p', name: 'Partition', l: '200', b: '150', h: '', noOfPcs: '2', ply: '3', fluteType: 'B', paperType: 'KRAFT',
        paperBf: '18 BF', paperShade: 'NS', boxType: 'RSC', topGsm: '120', flute1Gsm: '100', middleGsm: '', flute2Gsm: '',
        bottomGsm: '120', liner2Gsm: '', flute3Gsm: '', liner3Gsm: '', flute4Gsm: '', liner4Gsm: '', wastagePercent: '0',
    }],
});
const pc = analyzeProductPaper(C);
const padArea = 0.2 * 0.15;
const accKg = 2 * padArea * (120 * 2 + 100 * 1.35) / 1000;
const boxKgC = area * (150 * 2 + 120 * 1.35) / 1000;
check('box + 2 partitions kg', pc.boxKg, boxKgC + accKg);
check('partition reel = 200mm -> 8"', pc.needs.find(n => n.part === 'Partition')!.reelInch, 8);

// Open purchase orders.
const mats: RawMaterial[] = [
    { id: 'm1', type: 'Kraft Paper', name: '', size: '15', gsm: '150', bf: '18', units: ['KG'], createdBy: '', createdAt: '', ownership: '' },
    { id: 'm2', type: 'Gum', name: '', size: '', gsm: '', bf: '', units: ['KG'], createdBy: '', createdAt: '', ownership: '' },
];
check('raw material key', rawMaterialPaperKey(mats[0]), paperKey('KRAFT', '18 BF', 150, 15));
check('gum is not paper', rawMaterialPaperKey(mats[1]), null);
check('reel options', reelOptions([...mats, { ...mats[0], id: 'm3', size: '24.5' }, { ...mats[0], id: 'm4' }]), [15, 24.5]);
check('ton -> kg', lineKg('1.5', 'TON'), 1500);
check('reels not weight', lineKg('3', 'Reel'), null);
const po = (status: any, qty: string, unit: string, isDraft = false) => ({
    id: status, status, isDraft, items: [{ rawMaterialId: 'm1', rawMaterialName: '', rawMaterialType: 'Kraft Paper', size: '15', gsm: '150', bf: '18 BF', quantity: qty, unit }],
} as unknown as PurchaseOrder);
const open = openOrderKg([po('Ordered', '500', 'KG'), po('Shipped', '1', 'Ton'), po('Delivered', '900', 'KG'), po('Ordered', '5', 'Reel'), po('Draft', '700', 'KG', true)], mats);
check('open PO kg (ordered + shipped only)', open.kg[paperKey('KRAFT', '18 BF', 150, 15)], 1500);
check('non-weight lines counted', open.skippedLines, 1);
// A PO whose status moved on but still carries the old draft flag counts by its status.
check('ordered PO with stale draft flag counts', openOrderKg([po('Ordered', '200', 'KG', true)], mats).kg[paperKey('KRAFT', '18 BF', 150, 15)], 200);

// Order status report.
const P1 = product('P1', { dimension: '300x200x150', topGsm: '150', flute1Gsm: '120', bottomGsm: '150' }, { partyName: 'Acme' });
const P2 = product('P2', { dimension: '300x200x150', topGsm: '150', flute1Gsm: '120', bottomGsm: '150' }, { partyName: 'Acme' });
const P3 = product('P3', { dimension: '300x200x150', topGsm: '150', flute1Gsm: '120', bottomGsm: '150' }, { partyName: 'Other' });
const st = computePlan({ rows: [
    { productId: 'P1', pendingQty: 100, newQty: 50, boxStock: 400 },  // all ready
    { productId: 'P2', pendingQty: 100, newQty: 0, boxStock: 30 },    // partly
    { productId: 'P3', pendingQty: 10, newQty: 0, boxStock: 0 },      // in production
] , paperStock: {} }, [P1, P2, P3]);
const acme = orderStatusRows(st, 'Acme');
check('acme rows only', acme.map(r => r.productName), ['P1', 'P2']);
check('ready capped at order', [acme[0].readyQty, acme[0].inProgressQty, acme[0].status], [150, 0, 'Ready to dispatch']);
check('partly ready', [acme[1].readyQty, acme[1].inProgressQty, acme[1].status], [30, 70, 'Partly ready']);
check('all customers', orderStatusRows(st, null).map(r => r.status), ['Ready to dispatch', 'Partly ready', 'In production']);

// Months.
check('month key', monthKey(2083, 8), '2083-09');
check('shift back over year', shiftMonth('2083-01', -1), '2082-12');
check('shift forward over year', shiftMonth('2082-12', 1), '2083-01');
check('month label', monthLabel('2083-01'), 'Baishakh 2083');

// Start from another month.
const src = { rows: [{ productId: 'A', pendingQty: 5, newQty: 6, boxStock: 7, reelInch: 24.5, weightKg: 1.2 }], paperStock: { k: 9 } };
check('products only', startFrom(src, false), { rows: [{ productId: 'A', pendingQty: 0, newQty: 0, boxStock: 0, reelInch: 24.5, weightKg: 1.2, deckleMm: null, split1Pct: null }], paperStock: {} });
check('with quantities', startFrom(src, true).rows[0].boxStock, 7);

// Snapshot + compare.
const snapA = snapshotOf(st);
const snapB = snapshotOf(computePlan({ rows: [{ productId: 'P1', pendingQty: 50, newQty: 0, boxStock: 0 }], paperStock: {} }, [P1, P2, P3]));
const cmp = compareSnapshots(snapA, snapB);
check('compare P1 diff', cmp.products.find(l => l.key === 'P1')!.diff, 100);
check('compare P3 only in A', [cmp.products.find(l => l.key === 'P3')!.a, cmp.products.find(l => l.key === 'P3')!.b], [10, 0]);
check('snapshot ready', snapA.rows.find(r => r.productId === 'P2')!.readyQty, 30);

// A raw material created for a line matches that line.
const lineK = { key: paperKey('KRAFT', '18 BF', 120, 24.5), paperType: 'KRAFT', bf: '18 BF', gsm: 120, reelInch: 24.5 };
const created = rawMaterialForLine(lineK);
check('created material name', created.name, 'Kraft Paper - 24.5 inch - 120 GSM - 18 BF');
check('created material matches line', rawMaterialPaperKey(created), lineK.key);
const lineV = { key: paperKey('VIRGIN', '', 150, 33), paperType: 'VIRGIN', bf: '', gsm: 150, reelInch: 33 };
check('virgin material matches line', rawMaterialPaperKey(rawMaterialForLine(lineV)), lineV.key);

// Box without Box Designer data: typed weight + deckle still count.
const N = product('N', { dimension: '', ply: '3' }, { partyName: 'Acme' });
const mN: RawMaterial[] = [
    { id: 'k120', type: 'Kraft Paper', name: 'K120', size: '24.5', gsm: '120', bf: '18 BF', units: ['KG'], createdBy: '', createdAt: '', ownership: 'Both' },
    { id: 'k150', type: 'Kraft Paper', name: 'K150', size: '24.5', gsm: '150', bf: '18 BF', units: ['KG'], createdBy: '', createdAt: '', ownership: 'Both' },
    { id: 'k140w', type: 'Kraft Paper', name: 'K140', size: '16', gsm: '140', bf: '18 BF', units: ['KG'], createdBy: '', createdAt: '', ownership: 'Both' },
];
const n1 = computePlan({ rows: [{ productId: 'N', pendingQty: 100, newQty: 0, boxStock: 0, weightKg: 0.5, deckleMm: 622 }], paperStock: {} }, [N], {}, mN);
check('manual: net kg', n1.rows[0].netKg, 50);
check('manual: unchosen paper still listed', [n1.papers.length, n1.papers[0].paperType, n1.papers[0].reelInch, n1.papers[0].requiredKg], [1, 'UNSPECIFIED', 24.5, 50]);
check('manual: total need', n1.totals.needKg, 50);
const n2 = computePlan({ rows: [{ productId: 'N', pendingQty: 100, newQty: 0, boxStock: 0, weightKg: 0.5, paperPicks: { p1: 'k150', p2: 'k120' }, split1Pct: 60 }], paperStock: {} }, [N], {}, mN);
check('manual two papers: 150 share', n2.papers.find(p => p.gsm === 150)!.requiredKg, 30);
check('manual two papers: 120 share', n2.papers.find(p => p.gsm === 120)!.requiredKg, 20);
check('manual two papers: reel from material', n2.papers[0].reelInch, 24.5);
const n3 = computePlan({ rows: [{ productId: 'N', pendingQty: 100, newQty: 0, boxStock: 0 }], paperStock: {} }, [N], {}, mN);
check('no weight: not in paper table, but warned', [n3.papers.length, n3.rows[0].paper!.warnings.some(w => w.includes('Enter the weight'))], [0, true]);

// Box Designer product with a raw material picked for the liner paper.
const pick = computePlan({ rows: [{ productId: 'A', pendingQty: 100, newQty: 0, boxStock: 0, paperPicks: { 'KRAFT|18 BF|150': 'k140w' } }], paperStock: {} }, [A], {}, mN);
const picked = pick.papers.find(p => p.gsm === 140)!;
check('pick: reel from material', picked.reelInch, 16);
check('pick: weight scaled by gsm 140/150', picked.requiredKg, 100 * linerKg * 140 / 150);
check('pick: flute stays auto', pick.papers.find(p => p.gsm === 120)!.reelInch, 15);
check('manual deckle changes auto reel', computePlan({ rows: [{ productId: 'A', pendingQty: 1, newQty: 0, boxStock: 0, deckleMm: 700 }], paperStock: {} }, [A]).papers[0].reelInch, 28);

// Saved defaults on the product.
const S = product('S', { dimension: '' }, { planning: { deckleMm: 622, weightKg: 0.4, paperPicks: { p1: 'k150' } } });
const sv = computePlan({ rows: [{ productId: 'S', pendingQty: 10, newQty: 0, boxStock: 0 }], paperStock: {} }, [S], {}, mN);
check('saved weight used', sv.rows[0].netKg, 4);
check('saved pick used', [sv.papers[0].gsm, sv.papers[0].reelInch], [150, 24.5]);
check('fromSaved flags', sv.rows[0].eff!.fromSaved, { deckle: true, reel: false, weight: true, picks: ['p1'], split: false });
const own = computePlan({ rows: [{ productId: 'S', pendingQty: 10, newQty: 0, boxStock: 0, weightKg: 0.5, paperPicks: { p1: '' } }], paperStock: {} }, [S], {}, mN);
check('row weight beats saved', own.rows[0].netKg, 5);
check('explicit auto beats saved pick', own.papers[0].paperType, 'UNSPECIFIED');
check('defaults to save: new weight', defaultsToSave({ productId: 'S', pendingQty: 0, newQty: 0, boxStock: 0, weightKg: 0.5 }, S), { deckleMm: 622, weightKg: 0.5, paperPicks: { p1: 'k150' } });
check('defaults unchanged -> null', defaultsToSave({ productId: 'S', pendingQty: 0, newQty: 0, boxStock: 0, weightKg: 0.4 }, S), null);
check('auto pick removes saved pick', defaultsToSave({ productId: 'S', pendingQty: 0, newQty: 0, boxStock: 0, paperPicks: { p1: '' } }, S)!.paperPicks, {});

// Per-layer picks: outer and inner (both 150) can get different papers.
const mL: RawMaterial[] = [...mN,
    { id: 'v150', type: 'Virgin Paper', name: 'V150', size: '15', gsm: '150', bf: '', units: ['KG'], createdBy: '', createdAt: '', ownership: 'Both' },
    { id: 'k150n', type: 'Kraft Paper', name: 'K150', size: '15', gsm: '150', bf: '18 BF', units: ['KG'], createdBy: '', createdAt: '', ownership: 'Both' },
];
const per = computePlan({ rows: [{ productId: 'A', pendingQty: 100, newQty: 0, boxStock: 0, paperPicks: { L1: 'v150', L3: 'k150n' } }], paperStock: {} }, [A], {}, mL);
check('outer to virgin', per.papers.find(p => p.paperType === 'VIRGIN')!.requiredKg, 100 * linerKg / 2);
check('inner to kraft', per.papers.find(p => p.paperType === 'KRAFT' && p.gsm === 150)!.requiredKg, 100 * linerKg / 2);
const sumPapers = (r: ReturnType<typeof computePlan>) => r.papers.reduce((t, p) => t + p.requiredKg, 0);
check('row kg == paper total (per-layer picks)', per.totals.netKg, sumPapers(per));

// Picking a lighter paper: row kg follows the paper table, not the design weight.
check('row kg == paper total (gsm change)', pick.totals.netKg, sumPapers(pick));
check('row kg below design weight after 140 gsm pick', pick.rows[0].netKg < 100 * (linerKg + fluteKg), true);
check('breakdown adds up', pick.papers.every(p => Math.abs(p.breakdown.reduce((t, b) => t + b.kg, 0) - p.requiredKg) < 1e-9), true);

// Old Mixed (VIRGIN & KRAFT) product: one selector per layer, flagged until chosen.
const MX = product('MX', { dimension: '300x200x150', ply: '3', paperType: 'VIRGIN & KRAFT', topGsm: '150', flute1Gsm: '120', bottomGsm: '150', wastagePercent: '3.5' });
const mx = computePlan({ rows: [{ productId: 'MX', pendingQty: 100, newQty: 0, boxStock: 0 }], paperStock: {} }, [MX], {}, mL);
check('mixed: 3 layer selectors', mx.rows[0].paper!.slots.map(x => x.slot), ['L1', 'L2', 'L3']);
check('mixed: flagged', mx.rows[0].paper!.warnings.some(w => w.startsWith('Mixed paper')), true);
check('mixed: lines not orderable', mx.papers.every(p => lineIssue(p) !== null), true);
const mx2 = computePlan({ rows: [{ productId: 'MX', pendingQty: 100, newQty: 0, boxStock: 0, paperPicks: { L1: 'v150', L2: 'k120', L3: 'k150n' } }], paperStock: {} }, [MX], {}, mL);
check('mixed chosen: no issue left', mx2.papers.every(p => lineIssue(p) === null), true);
check('mixed chosen: totals reconcile', mx2.totals.netKg, sumPapers(mx2));

// Several products: grand totals reconcile and every line lists who uses it.
const many = computePlan({ rows: [
    { productId: 'A', pendingQty: 120, newQty: 0, boxStock: 20, paperPicks: { L1: 'v150' } },
    { productId: 'MX', pendingQty: 50, newQty: 0, boxStock: 0, paperPicks: { L1: 'v150', L2: 'k120', L3: 'k150n' } },
    { productId: 'N', pendingQty: 10, newQty: 0, boxStock: 0, weightKg: 0.5, deckleMm: 622 },
], paperStock: {} }, [A, MX, N], {}, mL);
check('multi: row total == paper total', many.rows.reduce((t, r) => t + r.netKg, 0), sumPapers(many));
check('multi: virgin used in both', many.papers.find(p => p.paperType === 'VIRGIN')!.breakdown.map(b => b.name), ['A', 'MX']);

// One paper for all layers vs a combination.
check('same paper, different GSM = one selector', isPaperCombination(analyzeProductPaper(A).slots), false);
check('mixed label = per layer', isPaperCombination(analyzeProductPaper(MX).slots), true);
const VK = product('VK', { dimension: '300x200x150' }, { layers: [
    { id: 'a', kind: 'liner', paperType: 'VIRGIN', bf: '', gsm: '150' },
    { id: 'b', kind: 'flute', paperType: 'KRAFT', bf: '18 BF', gsm: '120', fluteProfile: 'B' },
    { id: 'c', kind: 'liner', paperType: 'KRAFT', bf: '18 BF', gsm: '150' },
] as any });
check('virgin + kraft layers = per layer', isPaperCombination(analyzeProductPaper(VK).slots), true);
// One reel for the whole box: every layer goes to that reel.
const one = computePlan({ rows: [{ productId: 'A', pendingQty: 100, newQty: 0, boxStock: 0, reelInch: 24.5 }], paperStock: {} }, [A], {}, mN);
check('one reel for all layers', one.papers.map(p => p.reelInch), [24.5, 24.5]);
check('one reel matches raw materials per gsm', one.papers.map(p => findRawMaterial(p, mN)?.id), ['k120', 'k150']);
check('saved reel used', computePlan({ rows: [{ productId: 'R', pendingQty: 1, newQty: 0, boxStock: 0 }], paperStock: {} }, [{ ...A, id: 'R', planning: { reelInch: 24.5 } }], {}, mN).papers[0].reelInch, 24.5);
check('reel options for kraft 18 BF', reelOptionsFor(mL, 'KRAFT', '18 BF'), [15, 16, 24.5]);
check('reel options for virgin', reelOptionsFor(mL, 'VIRGIN', ''), [15]);

// One paper + reel for all layers (family), GSM per layer as designed.
const fam = computePlan({ rows: [{ productId: 'A', pendingQty: 100, newQty: 0, boxStock: 0, paperPicks: { ALL: familyValue('KRAFT', '18 BF', 24.5) } }], paperStock: {} }, [A], {}, mN);
check('family: both GSMs at 24.5', fam.papers.map(p => `${p.gsm}@${p.reelInch}`), ['120@24.5', '150@24.5']);
check('family: weights unchanged', fam.totals.netKg, 100 * (linerKg + fluteKg));
check('family: no mismatch warning', fam.rows[0].paper!.warnings.some(w => w.startsWith('Paper differs')), false);
const famBf = computePlan({ rows: [{ productId: 'A', pendingQty: 100, newQty: 0, boxStock: 0, paperPicks: { ALL: familyValue('KRAFT', '16 BF', 36) } }], paperStock: {} }, [A], {}, mN);
check('family BF differs: warned', famBf.rows[0].paper!.warnings.find(w => w.startsWith('Paper differs')), 'Paper differs from Box Designer: Kraft · 18 BF designed, Kraft · 16 BF chosen.');
// Layer pick still beats the box choice.
const both = computePlan({ rows: [{ productId: 'A', pendingQty: 100, newQty: 0, boxStock: 0, paperPicks: { ALL: familyValue('KRAFT', '18 BF', 24.5), L2: 'k140w' } }], paperStock: {} }, [A], {}, mN);
check('layer pick beats box choice', both.papers.map(p => `${p.gsm}@${p.reelInch}`).sort(), ['140@16', '150@24.5']);
// Accessory gets its own paper + reel.
const accPick = computePlan({ rows: [{ productId: 'C', pendingQty: 10, newQty: 0, boxStock: 0, paperPicks: { 'A:p': familyValue('KRAFT', '18 BF', 24.5) } }], paperStock: {} }, [C], {}, mN);
check('accessory slot listed', analyzeProductPaper(C).accessories.map(a => a.slot), ['A:p']);
check('accessory uses chosen reel', accPick.papers.filter(p => p.reelInch === 24.5).map(p => p.gsm), [100, 120]);
check('accessory kg unchanged', accPick.totals.netKg, 10 * (boxKgC + accKg));
check('families from raw materials', paperFamilies(mL).map(f => f.value), ['fam:KRAFT|18 BF|15', 'fam:KRAFT|18 BF|16', 'fam:KRAFT|18 BF|24.5', 'fam:VIRGIN||15']);

// Ordering in tons.
check('427 kg -> 1 t (full ton)', suggestOrderQty(427, 'ton', 'one'), 1);
check('427 kg -> 0.5 t (half ton)', suggestOrderQty(427, 'ton', 'half'), 0.5);
check('527 kg -> 1 t (half ton)', suggestOrderQty(527, 'ton', 'half'), 1);
check('427 kg exact t', suggestOrderQty(427, 'ton', 'exact'), 0.427);
check('1000 kg -> 1 t, not 2', suggestOrderQty(1000, 'ton', 'one'), 1);
check('kg rounds up', suggestOrderQty(426.2, 'kg', 'one'), 427);
check('ton order with ton unit', poQuantity(['KG', 'Ton.'], 2, 'ton'), { quantity: '2', unit: 'Ton.' });
check('ton order, material only in kg', poQuantity(['KG'], 1.5, 'ton'), { quantity: '1500', unit: 'KG' });
check('kg order, material only in ton', poQuantity(['TON'], 427, 'kg'), { quantity: '0.427', unit: 'TON' });
check('no weight unit', poQuantity(['Reel'], 1, 'ton'), null);

// Auto picks a reel that is in stock (narrowest one wide enough for the deckle).
const stockMap = {
    [paperKey('KRAFT', '18 BF', 150, 14)]: 500,   // narrower than deckle 370 mm (14.57"): never used
    [paperKey('KRAFT', '18 BF', 150, 36)]: 800,
    [paperKey('KRAFT', '18 BF', 150, 24.5)]: 300,
};
const auto = computePlan({ rows: [{ productId: 'A', pendingQty: 100, newQty: 0, boxStock: 0 }], paperStock: stockMap }, [A], {}, mN);
check('auto: liner from stocked 24.5 (narrowest wide enough)', auto.papers.find(p => p.gsm === 150)!.reelInch, 24.5);
check('auto: flute without stock stays on deckle reel', auto.papers.find(p => p.gsm === 120)!.reelInch, 15);
check('auto: stock subtracted', auto.papers.find(p => p.gsm === 150)!.needKg, Math.max(0, 100 * linerKg - 300));
check('auto: note shown', auto.rows[0].notes, ['Auto from stock: 150 gsm on 24.5" reel']);
check('auto: explicit choice beats stock', computePlan({ rows: [{ productId: 'A', pendingQty: 100, newQty: 0, boxStock: 0, paperPicks: { ALL: familyValue('KRAFT', '18 BF', 15) } }], paperStock: stockMap }, [A], {}, mN).papers.find(p => p.gsm === 150)!.reelInch, 15);
check('auto: zero stock ignored', stockedReelFor({ [paperKey('KRAFT', '18 BF', 150, 20)]: 0 }, 'KRAFT', '18 BF', 150, 370), null);
check('auto: totals still reconcile', auto.totals.netKg, sumPapers(auto));

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
