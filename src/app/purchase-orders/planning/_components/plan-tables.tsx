'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Check, Info, Plus, Search, ShoppingCart, Trash2, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import type { RawMaterial } from '@/lib/types';
import {
    customerOf, familyLabel, familyValue, findRawMaterial, formatInch, isPaperCombination, lineIssue, paperFamilies, paperKey, paperLabel, paperName, parseFamily, reelText, rawMaterialPaperKey, REMOVED, slotKey, UNSPECIFIED,
    type PaperFamily,
    type PaperPlan, type PaperSlot, type PlanResult, type PlanRowInput, type PlanRowResult,
} from '@/lib/paper-planning';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { MIXED_PAPER } from '@/lib/box-engine';
import { fmt, kg, NumCell, SearchSelect, TABLE_BOX, type SearchGroup, type SearchOption } from './shared';

type Indexed = { r: PlanRowResult; i: number };
export type SavedField = 'deckleMm' | 'weightKg' | 'reelInch' | 'paperPicks';

const AUTO = '__auto__';
const STICKY = 'sticky left-0 z-[1] bg-background';

const Empty = ({ cols, text }: { cols: number; text: string }) => (
    <TableRow><TableCell colSpan={cols} className="text-center text-muted-foreground py-10">{text}</TableCell></TableRow>
);

/** "saved" marker for a value that came from the product, with a forget button. */
function SavedTag({ onForget, canEdit }: { onForget: () => void; canEdit: boolean }) {
    return (
        <span className="inline-flex items-center gap-0.5 text-[0.625rem] text-blue-600">
            saved
            {canEdit && (
                <button type="button" onClick={onForget} title="Forget the saved value for this product" className="rounded hover:bg-blue-100 dark:hover:bg-blue-950">
                    <X className="h-3 w-3" />
                </button>
            )}
        </span>
    );
}

/** One raw-material dropdown. Papers matching the designed paper are listed first. */
function PaperSelect({ value, onChange, materials, match, autoLabel, disabled }: {
    value: string; onChange: (v: string) => void; materials: RawMaterial[];
    match?: PaperSlot; autoLabel: string; disabled?: boolean;
}) {
    // Same type, BF and GSM as designed; for a Mixed layer, Kraft or Virgin of that GSM.
    const isMatch = (m: RawMaterial) => {
        if (!match) return false;
        const [type, bf, gsm] = (rawMaterialPaperKey(m) || '').split('|');
        if (Number(gsm) !== match.gsm) return false;
        return match.paperType === MIXED_PAPER ? ['KRAFT', 'VIRGIN'].includes(type) : type === match.paperType && bf === match.bf;
    };
    const matching = materials.filter(isMatch);
    const others = materials.filter(m => !isMatch(m));
    const option = (m: RawMaterial): SearchOption => ({ value: m.id, label: m.name || `${m.type} ${m.size}"`, hint: m.size ? `${fmt(Number(m.size) * 25.4)} mm` : undefined });
    const groups: SearchGroup[] = [
        { options: [{ value: AUTO, label: autoLabel }] },
        ...(value && value !== AUTO && !materials.some(m => m.id === value)
            ? [{ options: [{ value, label: 'Removed raw material', tone: 'warn' as const }] }] : []),
        { label: match?.paperType === MIXED_PAPER ? `Kraft or Virgin, ${match.gsm} gsm` : 'Same paper as designed', options: matching.map(option) },
        { label: match ? 'Other papers' : 'Paper raw materials', options: others.map(option) },
    ];
    return <SearchSelect value={value || AUTO} onChange={onChange} groups={groups} placeholder={autoLabel}
        search='Type reel size, GSM or name, e.g. 36' disabled={disabled} />;
}

/** One paper + reel choice: every layer keeps its own GSM. Type to search (e.g. "36"). */
function FamilySelect({ value, onChange, families, match, gsms, autoLabel, disabled, stock }: {
    value: string; onChange: (v: string) => void; families: PaperFamily[];
    match: { paperType: string; bf: string }; gsms: number[]; autoLabel: string; disabled?: boolean;
    stock: Record<string, number>;
}) {
    const same = (f: PaperFamily) => f.paperType === match.paperType && f.bf === match.bf;
    const current = parseFamily(value);
    const option = (f: PaperFamily): SearchOption => {
        const have = gsms.filter(g => f.gsms.includes(g)).length;
        return {
            value: f.value,
            label: familyLabel(f),
            hint: (() => {
                const inStock = gsms.reduce((t, g) => t + (Number(stock[paperKey(f.paperType, f.bf, g, f.reelInch)]) || 0), 0);
                return `${fmt(f.reelInch * 25.4)} mm${have < gsms.length ? ` · ${have}/${gsms.length} GSM` : ''}${inStock > 0 ? ` · ${fmt(inStock)} kg in stock` : ''}`;
            })(),
        };
    };
    const groups: SearchGroup[] = [
        { options: [{ value: AUTO, label: autoLabel }] },
        ...(current && !families.some(f => f.value === value)
            ? [{ options: [{ value, label: `${familyLabel(current)} (not in list)`, tone: 'warn' as const }] }] : []),
        { label: `Same paper as designed (${paperName(match.paperType, match.bf)})`, options: families.filter(same).map(option) },
        { label: 'Other papers (differs from Box Designer)', options: families.filter(f => !same(f)).map(f => ({ ...option(f), tone: 'warn' as const })) },
    ];
    return <SearchSelect value={value || AUTO} onChange={onChange} groups={groups} placeholder={autoLabel}
        search='Type reel size or paper, e.g. 36 or 20 BF' disabled={disabled} />;
}

/** GSMs the chosen reel has no raw material for. */
function MissingGsm({ value, families, gsms }: { value: string; families: PaperFamily[]; gsms: number[] }) {
    const f = families.find(x => x.value === value);
    const missing = f ? gsms.filter(g => !f.gsms.includes(g)) : [];
    return missing.length ? (
        <div className="text-[0.625rem] text-amber-600">No raw material for {missing.join(', ')} gsm at {formatInch(f!.reelInch)} (can be created when ordering)</div>
    ) : null;
}

function PaperCell({ r, i, materials, families, stock, canEdit, setPick, updateRow, forget }: {
    r: PlanRowResult; i: number; materials: RawMaterial[]; families: PaperFamily[]; stock: Record<string, number>; canEdit: boolean;
    setPick: (i: number, slot: string, id: string) => void;
    updateRow: (i: number, patch: Partial<PlanRowInput>) => void;
    forget: (productId: string, field: SavedField, slot?: string) => void;
}) {
    const p = r.paper;
    const eff = r.eff;
    if (!p || !eff || !r.product) return <span className="text-xs text-muted-foreground">—</span>;
    const own = r.input.paperPicks || {};
    const valueOf = (slot: string) => (slot in own ? (own[slot] === REMOVED ? '' : own[slot]) : eff.paperPicks[slot] || '');
    const saved = (slot: string) => eff.fromSaved.picks.includes(slot)
        ? <SavedTag canEdit={canEdit} onForget={() => forget(r.input.productId, 'paperPicks', slot)} /> : null;
    const pick = (slot: string) => (v: string) => setPick(i, slot, v === AUTO ? '' : v);
    /** The family (paper + reel) of a raw material, for old per-layer picks. */
    const familyOfMaterial = (id: string) => {
        const key = rawMaterialPaperKey(materials.find(m => m.id === id) || { type: '', size: '', gsm: '', bf: '' });
        if (!key) return '';
        const [t, bf, , reel] = key.split('|');
        return familyValue(t, bf, Number(reel));
    };

    if (p.hasDesign) {
        const combo = isPaperCombination(p.slots);
        const layerVals = p.slots.map(sl => valueOf(sl.slot) || valueOf(slotKey(sl.paperType, sl.bf, sl.gsm)));
        const picked = layerVals.filter(Boolean);
        const sameLayerPick = picked.length === layerVals.length && picked.every(v => v === picked[0]) ? picked[0] : '';
        const perLayer = combo || !!r.input.perLayer || (picked.length > 0 && !sameLayerPick);
        const first = p.slots[0];
        const gsms = Array.from(new Set(p.slots.map(sl => sl.gsm))).sort((a, b) => a - b);

        const accessoryPickers = p.accessories.map(acc => {
            const a0 = acc.papers[0];
            const accGsms = Array.from(new Set(acc.papers.map(x => x.gsm))).sort((a, b) => a - b);
            return a0 ? (
                <div key={acc.slot} className="border-t pt-1.5">
                    <div className="flex items-center gap-1 text-[0.625rem] text-muted-foreground">
                        <span className="font-semibold truncate max-w-[140px]" title={acc.name}>{acc.name}</span> · {paperName(a0.paperType, a0.bf)} · {acc.papers.map(x => x.gsm).join('/')} gsm {saved(acc.slot)}
                    </div>
                    <FamilySelect stock={stock} value={valueOf(acc.slot)} onChange={pick(acc.slot)} families={families} match={a0} gsms={accGsms}
                        autoLabel={`Auto: stocked reel, else deckle ${fmt(acc.deckleMm)} mm → ${reelText(acc.autoReelInch)}`} disabled={!canEdit} />
                    <MissingGsm value={valueOf(acc.slot)} families={families} gsms={accGsms} />
                </div>
            ) : null;
        });

        if (!perLayer) {
            // All layers are the same paper (GSM may differ): one choice for the box.
            const boxValue = valueOf('ALL') || (sameLayerPick ? familyOfMaterial(sameLayerPick) : '');
            const choose = (v: string) => {
                const cleared: Record<string, string> = {};
                p.slots.forEach(sl => { cleared[sl.slot] = ''; cleared[slotKey(sl.paperType, sl.bf, sl.gsm)] = ''; });
                updateRow(i, { perLayer: false, paperPicks: { ...(r.input.paperPicks || {}), ...cleared, ALL: v === AUTO ? '' : v } });
            };
            return (
                <div className="flex flex-col gap-1.5">
                    <div>
                        <div className="flex items-center gap-1 text-[0.625rem] text-muted-foreground">
                            <span className="font-semibold">All layers</span> · {paperName(first.paperType, first.bf)} · {p.slots.map(sl => sl.gsm).join('/')} gsm {saved('ALL')}
                            {eff.fromSaved.reel && <SavedTag canEdit={canEdit} onForget={() => forget(r.input.productId, 'reelInch')} />}
                        </div>
                        <FamilySelect stock={stock} value={boxValue} onChange={choose} families={families} match={first} gsms={gsms}
                            autoLabel={`Auto: stocked reel, else deckle → ${reelText(p.reelInch)}`} disabled={!canEdit} />
                        <MissingGsm value={boxValue} families={families} gsms={gsms} />
                        {canEdit && (
                            <button type="button" className="text-[0.625rem] text-blue-600 underline" onClick={() => updateRow(i, { perLayer: true })}>
                                A layer uses a different paper? Choose per layer
                            </button>
                        )}
                    </div>
                    {accessoryPickers}
                </div>
            );
        }

        const backToOne = () => {
            const cleared: Record<string, string> = {};
            p.slots.forEach(sl => { cleared[sl.slot] = ''; cleared[slotKey(sl.paperType, sl.bf, sl.gsm)] = ''; });
            updateRow(i, { perLayer: false, paperPicks: { ...(r.input.paperPicks || {}), ...cleared } });
        };
        return (
            <div className="flex flex-col gap-1.5">
                {combo && <div className="text-[0.625rem] font-semibold text-amber-700 dark:text-amber-400">Paper combination: choose each layer</div>}
                {p.slots.map(s => (
                    <div key={s.slot}>
                        <div className={cn('flex items-center gap-1 text-[0.625rem]', s.paperType === MIXED_PAPER && !valueOf(s.slot) ? 'text-amber-600' : 'text-muted-foreground')}>
                            <span className="font-semibold">{s.roles.join(', ')}</span> · {s.paperType === MIXED_PAPER ? `Mixed · ${s.gsm} gsm` : paperLabel(s)} {saved(s.slot)}
                        </div>
                        <PaperSelect value={valueOf(s.slot)} onChange={pick(s.slot)} materials={materials} match={s}
                            autoLabel={s.paperType === MIXED_PAPER ? 'Choose Virgin or Kraft' : `Auto: as designed @ ${reelText(p.reelInch)}`} disabled={!canEdit} />
                    </div>
                ))}
                {!combo && canEdit && (
                    <button type="button" className="self-start text-[0.625rem] text-blue-600 underline" onClick={backToOne}>
                        Same paper on all layers? Use one selector
                    </button>
                )}
                {accessoryPickers}
            </div>
        );
    }

    // No Box Designer paper: choose one paper, or two with a split.
    const showP2 = ('p2' in own ? own.p2 !== REMOVED : !!eff.paperPicks.p2);
    return (
        <div className="flex flex-col gap-1.5">
            <div>
                <div className="flex items-center gap-1 text-[0.625rem] text-muted-foreground">Paper 1 {saved('p1')}</div>
                <PaperSelect value={valueOf('p1')} onChange={pick('p1')} materials={materials} autoLabel="Not chosen" disabled={!canEdit} />
            </div>
            {showP2 ? (
                <div>
                    <div className="flex items-center gap-1 text-[0.625rem] text-muted-foreground">
                        Paper 2 {saved('p2')}
                        {canEdit && <button type="button" className="ml-auto text-destructive" onClick={() => setPick(i, 'p2', REMOVED)} title="Remove paper 2"><X className="h-3 w-3" /></button>}
                    </div>
                    <PaperSelect value={valueOf('p2')} onChange={pick('p2')} materials={materials} autoLabel="Not chosen" disabled={!canEdit} />
                    <div className="mt-1 flex items-center gap-1 text-[0.625rem] text-muted-foreground">
                        Paper 1 share
                        <NumCell value={r.input.split1Pct ?? eff.split1Pct ?? null} placeholder="50" className="h-7 w-14"
                            disabled={!canEdit} onChange={v => updateRow(i, { split1Pct: Math.min(100, v) })} />%
                    </div>
                </div>
            ) : canEdit && (
                <button type="button" className="flex items-center gap-1 text-[0.625rem] text-blue-600" onClick={() => setPick(i, 'p2', '')}>
                    <Plus className="h-3 w-3" />Second paper (combination)
                </button>
            )}
        </div>
    );
}

// --- Orders & box stock ------------------------------------------------------

export function OrdersStockTab({ rows, result, canEdit, loading, materials, stock, liveBoxes = {}, updateRow, setPick, removeRow, forget }: {
    rows: Indexed[]; result: PlanResult; canEdit: boolean; loading: boolean; materials: RawMaterial[]; stock: Record<string, number>;
    /** Box stock from Stock Management, per product (read-only here). */
    liveBoxes?: Record<string, number>;
    updateRow: (i: number, patch: Partial<PlanRowInput>) => void;
    setPick: (i: number, slot: string, id: string) => void;
    removeRow: (i: number) => void;
    forget: (productId: string, field: SavedField, slot?: string) => void;
}) {
    const t = result.totals;
    const ready = (r: PlanRowResult) => Math.min(Math.max(0, r.input.boxStock || 0), r.totalQty);
    const families = useMemo(() => paperFamilies(materials), [materials]);
    return (
        <div className={TABLE_BOX}>
            <Table className="min-w-[1500px]">
                <TableHeader>
                    <TableRow>
                        <TableHead className={cn(STICKY, 'z-20 w-[230px]')}>Product</TableHead>
                        <TableHead className="text-right" title="Gross kg per box from the Box Designer data (layers and accessories, wastage included). Type to override. Saved on the product for next time.">Weight (kg/box)</TableHead>
                        <TableHead className="text-right" title="Deckle = shorter side + height + 20 mm. Type to override (needed when the product has no box size). Saved on the product for next time.">Deckle (mm)</TableHead>
                        <TableHead title="Choose the paper raw material for each paper of the box; it decides the reel width. Saved on the product for next time.">Paper / reel</TableHead>
                        <TableHead className="text-right">Pending order</TableHead>
                        <TableHead className="text-right">New order</TableHead>
                        <TableHead className="text-right">Total order</TableHead>
                        <TableHead className="text-right">Box stock</TableHead>
                        <TableHead className="text-right" title="Boxes in stock, up to the order quantity">Ready</TableHead>
                        <TableHead className="text-right" title="Order − box stock, never below 0">To make</TableHead>
                        <TableHead className="text-right">Paper (kg)</TableHead>
                        <TableHead className="w-10" />
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {rows.length === 0 && <Empty cols={12} text="No products. Use “Add product”." />}
                    {rows.map(({ r, i }) => {
                        const p = r.paper;
                        const eff = r.eff;
                        return (
                            <TableRow key={`${r.input.productId}-${i}`} className="align-top">
                                <TableCell className={cn(STICKY, 'max-w-[230px]')}>
                                    <div className="font-medium truncate" title={r.product?.name}>
                                        <span className="mr-1 text-xs text-muted-foreground">{i + 1}.</span>
                                        {r.product?.name || (loading ? 'Loading…' : 'Deleted product')}
                                    </div>
                                    <div className="text-[0.625rem] text-muted-foreground truncate">
                                        {r.product
                                            ? `${r.product.specification?.dimension || 'no size'} · ${r.product.specification?.ply || '?'} ply · ${customerOf(r.product)}`
                                            : loading ? '' : 'This product no longer exists. Remove the row.'}
                                    </div>
                                    {p?.warnings.map(w => (
                                        <div key={w} className="flex items-start gap-1 text-[0.625rem] text-amber-600 whitespace-normal"><AlertTriangle className="mt-px h-3 w-3 shrink-0" />{w}</div>
                                    ))}
                                    {r.notes?.map(n => (
                                        <div key={n} className="flex items-start gap-1 text-[0.625rem] text-blue-600 whitespace-normal"><Check className="mt-px h-3 w-3 shrink-0" />{n}</div>
                                    ))}
                                </TableCell>
                                <TableCell className="text-right">
                                    <div className="flex items-center justify-end gap-1">
                                        <NumCell value={r.input.weightKg} step="0.001" className="w-20"
                                            placeholder={eff?.fromSaved.weight ? fmt(eff.weightKg || 0, 3) : p?.hasDesign ? fmt(p.boxKg, 3) : 'enter'}
                                            disabled={!canEdit || !r.product}
                                            onChange={v => updateRow(i, { weightKg: v || null })} />
                                        {p && p.needs.length > 0 && (
                                            <Tooltip>
                                                <TooltipTrigger asChild><Info className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /></TooltipTrigger>
                                                <TooltipContent className="text-xs">
                                                    {p.needs.map(n => (
                                                        <div key={n.key + n.part}>{n.part !== r.product?.name ? `${n.part}: ` : ''}{paperLabel(n)} @ {formatInch(n.reelInch)} = {fmt(n.kgPerBox, 4)} kg</div>
                                                    ))}
                                                    <div className="mt-1 text-muted-foreground">Calculated {fmt(p.boxKg, 3)} kg/box, wastage {p.wastagePercent}% included</div>
                                                </TooltipContent>
                                            </Tooltip>
                                        )}
                                    </div>
                                    {eff?.fromSaved.weight && <div><SavedTag canEdit={canEdit} onForget={() => forget(r.input.productId, 'weightKg')} /></div>}
                                    {!eff?.fromSaved.weight && r.weightTyped && p?.hasDesign && <div className="text-[0.625rem] text-amber-600">designed {fmt(p.boxKg, 3)}</div>}
                                    {p?.hasDesign && r.boxKg !== undefined && Math.abs(r.boxKg - (r.weightTyped ? (eff?.weightKg || 0) : p.boxKg)) > 0.0005 && (
                                        <div className="text-[0.625rem] text-blue-600" title="Weight after the chosen papers' GSM; this is what the Paper columns use">with chosen papers {fmt(r.boxKg, 3)}</div>
                                    )}
                                </TableCell>
                                <TableCell className="text-right">
                                    <NumCell value={r.input.deckleMm} className="ml-auto w-20"
                                        placeholder={p && p.deckleMm > 0 ? fmt(p.deckleMm) : 'enter'}
                                        disabled={!canEdit || !r.product}
                                        onChange={v => updateRow(i, { deckleMm: v || null })} />
                                    <div className="text-[0.625rem] text-muted-foreground">
                                        {p && p.deckleMm > 0 ? `${fmt(p.deckleMm / 25.4, 2)}" → ${reelText(p.autoReelInch)}` : ''}
                                    </div>
                                    {eff?.fromSaved.deckle && <SavedTag canEdit={canEdit} onForget={() => forget(r.input.productId, 'deckleMm')} />}
                                </TableCell>
                                <TableCell>
                                    <PaperCell r={r} i={i} materials={materials} families={families} stock={stock} canEdit={canEdit} setPick={setPick} updateRow={updateRow} forget={forget} />
                                </TableCell>
                                <TableCell className="text-right"><NumCell value={r.input.pendingQty} disabled={!canEdit} onChange={v => updateRow(i, { pendingQty: v })} className="ml-auto" /></TableCell>
                                <TableCell className="text-right"><NumCell value={r.input.newQty} disabled={!canEdit} onChange={v => updateRow(i, { newQty: v })} className="ml-auto" /></TableCell>
                                <TableCell className="text-right font-mono text-xs font-semibold">{fmt(r.totalQty)}</TableCell>
                                <TableCell className="text-right">
                                    {r.input.productId in liveBoxes ? (
                                        <Link href="/purchase-orders/stock" title="From Stock Management: update it there" className="block font-mono text-xs font-semibold">
                                            {fmt(liveBoxes[r.input.productId])}
                                            <div className="text-[0.625rem] font-normal text-blue-600">Stock Mgmt</div>
                                        </Link>
                                    ) : (
                                        <NumCell value={r.input.boxStock} disabled={!canEdit} onChange={v => updateRow(i, { boxStock: v })} className="ml-auto" />
                                    )}
                                </TableCell>
                                <TableCell className="text-right font-mono text-xs text-emerald-600">{fmt(ready(r))}</TableCell>
                                <TableCell className="text-right font-mono text-xs font-semibold">
                                    {fmt(r.netBoxes)}
                                    {r.surplusBoxes > 0 && <div className="text-[0.625rem] font-normal text-muted-foreground">+{fmt(r.surplusBoxes)} spare</div>}
                                </TableCell>
                                <TableCell className="text-right font-mono text-xs">{kg(r.netKg)}</TableCell>
                                <TableCell>
                                    {canEdit && (
                                        <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => removeRow(i)} aria-label="Remove row">
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    )}
                                </TableCell>
                            </TableRow>
                        );
                    })}
                </TableBody>
                {result.rows.length > 0 && (
                    <TableFooter>
                        <TableRow className="font-semibold">
                            <TableCell className={STICKY}>Total, all {result.rows.length} products</TableCell>
                            <TableCell colSpan={3} />
                            <TableCell className="text-right font-mono text-xs">{fmt(t.pending)}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(t.newQty)}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(t.total)}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(t.boxStock)}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(result.rows.reduce((s, r) => s + ready(r), 0))}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(t.netBoxes)}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{kg(t.netKg)}</TableCell>
                            <TableCell />
                        </TableRow>
                    </TableFooter>
                )}
            </Table>
        </div>
    );
}

// --- Paper to order ----------------------------------------------------------

export function PaperTab({ result, draft, liveKeys = new Set<string>(), canEdit, canCreatePo, dirty, rawMaterials, skippedLines, onStock, onConvert }: {
    result: PlanResult; draft: PaperPlan; liveKeys?: Set<string>; canEdit: boolean; canCreatePo: boolean; dirty: boolean;
    rawMaterials: RawMaterial[]; skippedLines: number;
    onStock: (key: string, kg: number) => void; onConvert: () => void;
}) {
    const t = result.totals;
    const shortages = result.papers.filter(p => p.needKg > 0).length;
    const incomplete = result.papers.filter(p => p.requiredKg > 0 && lineIssue(p));
    return (
        <div className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-muted-foreground">
                    Need to order = required − paper in stock − already ordered (open POs: Ordered, Amended, Shipped).
                    {skippedLines > 0 && <span className="text-amber-600"> {skippedLines} open PO line(s) are not in KG/TON and are not counted.</span>}
                </p>
                {canCreatePo && (
                    <Button onClick={onConvert} disabled={result.papers.length === 0 || dirty} title={dirty ? 'Save the sheet first' : undefined} className="shrink-0">
                        <ShoppingCart className="mr-2 h-4 w-4" />Order paper{shortages ? ` (${shortages})` : ''}
                    </Button>
                )}
            </div>
            {incomplete.length > 0 && (
                <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                    {incomplete.length} line(s) are counted in the totals but can&apos;t be ordered yet (paper not chosen, Mixed paper or reel unknown). Choose the paper per layer on the Orders &amp; stock tab.
                </p>
            )}
            <div className={TABLE_BOX}>
                <Table className="min-w-[900px]">
                    <TableHeader>
                        <TableRow>
                            <TableHead>Paper</TableHead>
                            <TableHead>Reel</TableHead>
                            <TableHead>Used in</TableHead>
                            <TableHead className="text-right">Required (kg)</TableHead>
                            <TableHead className="text-right">Paper in stock (kg)</TableHead>
                            <TableHead className="text-right">Already ordered (kg)</TableHead>
                            <TableHead className="text-right">Need to order (kg)</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {result.papers.length === 0 && <Empty cols={7} text="Add products with orders first." />}
                        {result.papers.map(line => {
                            const issue = lineIssue(line);
                            const unknown = !!issue;
                            const material = unknown ? undefined : findRawMaterial(line, rawMaterials);
                            return (
                                <TableRow key={line.key} className={cn(line.requiredKg === 0 && 'opacity-50', unknown && 'bg-amber-50/60 dark:bg-amber-950/20')}>
                                    <TableCell>
                                        <div className={cn('font-medium', unknown && 'text-amber-700 dark:text-amber-400')}>{unknown && <AlertTriangle className="mr-1 inline h-3 w-3" />}{paperLabel(line)}</div>
                                        {issue && <div className="text-[0.625rem] text-amber-600">{issue}</div>}
                                        {!unknown && !material && line.needKg > 0 && (
                                            <div className="text-[0.625rem] text-amber-600">No raw material yet (can be created when ordering)</div>
                                        )}
                                    </TableCell>
                                    <TableCell className="font-mono text-xs whitespace-nowrap">
                                        {reelText(line.reelInch)} {line.reelInch > 0 && <span className="text-muted-foreground">({fmt(line.reelInch * 25.4)} mm)</span>}
                                    </TableCell>
                                    <TableCell className="min-w-[220px] text-xs">
                                        {line.breakdown.length === 0 ? <span className="text-muted-foreground">—</span> : line.breakdown.map(b => (
                                            <div key={b.name} className="text-muted-foreground">
                                                {b.name}
                                                {line.breakdown.length > 1 && <span className="ml-2 font-mono text-foreground">{kg(b.kg)} kg</span>}
                                            </div>
                                        ))}
                                    </TableCell>
                                    <TableCell className="text-right font-mono text-xs">{kg(line.requiredKg)}</TableCell>
                                    <TableCell className="text-right">
                                        {liveKeys.has(line.key)
                                            ? <Link href="/purchase-orders/stock" title="From Stock Management: update it there" className="font-mono text-xs">{kg(line.stockKg)}<div className="text-[0.625rem] text-blue-600">Stock Mgmt</div></Link>
                                            : <NumCell value={draft.paperStock[line.key]} step="0.01" disabled={!canEdit || unknown} onChange={v => onStock(line.key, v)} className="ml-auto" />}
                                    </TableCell>
                                    <TableCell className="text-right font-mono text-xs">{line.onOrderKg ? kg(line.onOrderKg) : '—'}</TableCell>
                                    <TableCell className={cn('text-right font-mono text-xs font-bold', line.needKg > 0 ? 'text-red-600' : 'text-emerald-600')}>
                                        {line.needKg > 0 ? kg(line.needKg) : <span className="inline-flex items-center gap-1"><Check className="h-3 w-3" />0</span>}
                                    </TableCell>
                                </TableRow>
                            );
                        })}
                    </TableBody>
                    {result.papers.length > 0 && (
                        <TableFooter>
                            <TableRow className="font-semibold">
                                <TableCell colSpan={3}>Total ({result.papers.length} papers)</TableCell>
                                <TableCell className="text-right font-mono text-xs">{kg(t.requiredKg)}</TableCell>
                                <TableCell className="text-right font-mono text-xs">{kg(t.stockKg)}</TableCell>
                                <TableCell className="text-right font-mono text-xs">{kg(t.onOrderKg)}</TableCell>
                                <TableCell className="text-right font-mono text-xs">{kg(t.needKg)}</TableCell>
                            </TableRow>
                        </TableFooter>
                    )}
                </Table>
            </div>
        </div>
    );
}

// --- Paper stock ---------------------------------------------------------------

/**
 * Every paper reel in the store, like box stock: type what is on hand. It is
 * used before new paper is bought, and Auto picks a stocked reel when one is
 * wide enough.
 */
export function PaperStockTab({ materials, result, draft, canEdit, onStock, liveKeys = new Set<string>() }: {
    materials: RawMaterial[]; result: PlanResult; draft: PaperPlan; canEdit: boolean; liveKeys?: Set<string>;
    onStock: (key: string, kg: number) => void;
}) {
    const [q, setQ] = useState('');
    const rows = useMemo(() => {
        const map = new Map<string, { key: string; paperType: string; bf: string; gsm: number; reelInch: number; name?: string }>();
        const add = (key: string, name?: string) => {
            const [paperType, bf, gsm, reel] = key.split('|');
            if (!paperType || paperType === UNSPECIFIED || paperType === MIXED_PAPER || !(Number(reel) > 0)) return;
            const prev = map.get(key);
            map.set(key, { key, paperType, bf, gsm: Number(gsm), reelInch: Number(reel), name: prev?.name || name });
        };
        materials.forEach(m => { const k = rawMaterialPaperKey(m); if (k) add(k, m.name); });
        Object.entries(draft.paperStock || {}).forEach(([k, v]) => { if (Number(v) > 0) add(k); });
        result.papers.forEach(p => add(p.key));
        return Array.from(map.values()).sort((a, b) =>
            a.paperType.localeCompare(b.paperType) || a.bf.localeCompare(b.bf) || a.gsm - b.gsm || a.reelInch - b.reelInch);
    }, [materials, draft.paperStock, result.papers]);
    const required = useMemo(() => new Map(result.papers.map(p => [p.key, p.requiredKg])), [result.papers]);
    const term = q.trim().toLowerCase();
    const visible = rows.filter(r => !term || `${paperLabel(r)} ${formatInch(r.reelInch)} ${r.reelInch} ${r.name || ''}`.toLowerCase().includes(term));
    const totalStock = rows.reduce((t, r) => t + (Number(draft.paperStock[r.key]) || 0), 0);
    const totalReq = rows.reduce((t, r) => t + (required.get(r.key) || 0), 0);
    return (
        <div className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-muted-foreground">
                    Paper tracked in <Link href="/purchase-orders/stock" className="underline">Stock Management</Link> is read from there (update it there). Stock is used before new paper is bought, and <b>Auto</b> picks a stocked reel wide enough for the deckle.
                </p>
                <div className="relative">
                    <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input value={q} onChange={e => setQ(e.target.value)} placeholder='Search e.g. 36 or 120 gsm' className="h-9 w-64 pl-8" />
                </div>
            </div>
            <div className={TABLE_BOX}>
                <Table className="min-w-[820px]">
                    <TableHeader>
                        <TableRow>
                            <TableHead>Paper</TableHead>
                            <TableHead>Reel</TableHead>
                            <TableHead>Raw material</TableHead>
                            <TableHead className="text-right">In stock (kg)</TableHead>
                            <TableHead className="text-right">Required this month (kg)</TableHead>
                            <TableHead className="text-right">Left after plan (kg)</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {visible.length === 0 && <Empty cols={6} text="No paper reels. Add paper raw materials first." />}
                        {visible.map(r => {
                            const stock = Number(draft.paperStock[r.key]) || 0;
                            const req = required.get(r.key) || 0;
                            const left = stock - req;
                            return (
                                <TableRow key={r.key} className={cn(stock === 0 && req === 0 && 'text-muted-foreground')}>
                                    <TableCell className="font-medium">{paperLabel(r)}</TableCell>
                                    <TableCell className="font-mono text-xs whitespace-nowrap">{formatInch(r.reelInch)} <span className="text-muted-foreground">({fmt(r.reelInch * 25.4)} mm)</span></TableCell>
                                    <TableCell className="text-xs text-muted-foreground">{r.name || <span className="text-amber-600">not in Raw Materials</span>}</TableCell>
                                    <TableCell className="text-right">
                                        {liveKeys.has(r.key)
                                            ? <Link href="/purchase-orders/stock" title="From Stock Management: update it there" className="font-mono text-xs">{kg(stock)}<div className="text-[0.625rem] text-blue-600">Stock Mgmt</div></Link>
                                            : <NumCell value={stock} step="0.01" disabled={!canEdit} onChange={v => onStock(r.key, v)} className="ml-auto" />}
                                    </TableCell>
                                    <TableCell className="text-right font-mono text-xs">{req ? kg(req) : '—'}</TableCell>
                                    <TableCell className={cn('text-right font-mono text-xs', left < 0 ? 'text-red-600' : left > 0 ? 'text-emerald-600' : '')}>
                                        {stock || req ? kg(left) : '—'}
                                    </TableCell>
                                </TableRow>
                            );
                        })}
                    </TableBody>
                    <TableFooter>
                        <TableRow className="font-semibold">
                            <TableCell colSpan={3}>Total ({rows.length} reels)</TableCell>
                            <TableCell className="text-right font-mono text-xs">{kg(totalStock)}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{kg(totalReq)}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{kg(totalStock - totalReq)}</TableCell>
                        </TableRow>
                    </TableFooter>
                </Table>
            </div>
        </div>
    );
}
