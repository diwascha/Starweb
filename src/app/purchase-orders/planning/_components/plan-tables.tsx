'use client';

import Link from 'next/link';
import { AlertTriangle, Check, Info, ShoppingCart, Trash2 } from 'lucide-react';
import type { RawMaterial } from '@/lib/types';
import {
    customerOf, findRawMaterial, formatInch, paperLabel,
    type PaperPlan, type PlanResult, type PlanRowInput, type PlanRowResult,
} from '@/lib/paper-planning';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { fmt, kg, NumCell, TABLE_BOX } from './shared';

type Indexed = { r: PlanRowResult; i: number };

function ProductCell({ r, loading }: { r: PlanRowResult; loading: boolean }) {
    return (
        <TableCell className="max-w-[220px]">
            <div className="font-medium truncate" title={r.product?.name}>{r.product?.name || (loading ? 'Loading…' : 'Deleted product')}</div>
            <div className="text-[0.625rem] text-muted-foreground truncate">
                {r.product
                    ? `${r.product.specification?.dimension || 'no size'} · ${r.product.specification?.ply || '?'} ply · ${customerOf(r.product)}`
                    : loading ? '' : 'This product no longer exists. Remove the row.'}
            </div>
            {r.paper?.warnings.map(w => (
                <div key={w} className="flex items-center gap-1 text-[0.625rem] text-amber-600"><AlertTriangle className="h-3 w-3 shrink-0" />{w}</div>
            ))}
        </TableCell>
    );
}

const Empty = ({ cols, text }: { cols: number; text: string }) => (
    <TableRow><TableCell colSpan={cols} className="text-center text-muted-foreground py-10">{text}</TableCell></TableRow>
);

// --- Orders ------------------------------------------------------------------

export function OrdersTab({ rows, result, canEdit, loading, reels, updateRow, removeRow }: {
    rows: Indexed[]; result: PlanResult; canEdit: boolean; loading: boolean; reels: number[];
    updateRow: (i: number, patch: Partial<PlanRowInput>) => void; removeRow: (i: number) => void;
}) {
    const reelChoices = (current?: number | null) =>
        current && !reels.includes(current) ? [...reels, current].sort((a, b) => a - b) : reels;
    const t = result.totals;
    return (
        <div className={TABLE_BOX}>
            <Table className="min-w-[960px]">
                <TableHeader>
                    <TableRow>
                        <TableHead className="w-8">#</TableHead>
                        <TableHead>Product</TableHead>
                        <TableHead className="text-right" title="Gross kg per box from the Box Designer data (every layer and accessory, wastage included). Type to override; clear to go back.">Weight (kg/box)</TableHead>
                        <TableHead title="Deckle = shorter side + height + 20 mm. Auto rounds it up to the next half inch; or pick a reel width from your paper raw materials.">Deckle / Reel</TableHead>
                        <TableHead className="text-right">Pending order</TableHead>
                        <TableHead className="text-right">New order</TableHead>
                        <TableHead className="text-right">Total order</TableHead>
                        <TableHead className="w-10" />
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {rows.length === 0 && <Empty cols={8} text="No products. Use “Add product”." />}
                    {rows.map(({ r, i }) => {
                        const p = r.paper;
                        return (
                            <TableRow key={`${r.input.productId}-${i}`}>
                                <TableCell className="text-xs text-muted-foreground">{i + 1}</TableCell>
                                <ProductCell r={r} loading={loading} />
                                <TableCell className="text-right">
                                    <div className="flex items-center justify-end gap-1">
                                        <NumCell value={r.input.weightKg} step="0.001" className="w-20"
                                            placeholder={p ? fmt(p.boxKg, 3) : ''} disabled={!canEdit || !r.product}
                                            onChange={v => updateRow(i, { weightKg: v || null })} />
                                        {p && p.needs.length > 0 && (
                                            <Tooltip>
                                                <TooltipTrigger asChild><Info className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /></TooltipTrigger>
                                                <TooltipContent className="text-xs">
                                                    {p.needs.map(n => (
                                                        <div key={n.key + n.part}>{n.part !== r.product?.name ? `${n.part}: ` : ''}{paperLabel(n)} @ {formatInch(n.reelInch)} = {fmt(n.kgPerBox, 4)} kg</div>
                                                    ))}
                                                    <div className="mt-1 text-muted-foreground">Calculated {fmt(p.boxKg, 3)} kg/box, wastage {p.wastagePercent}% included</div>
                                                    {r.weightTyped && <div className="text-amber-500">Typed weight in use: every paper is scaled by the same factor.</div>}
                                                </TooltipContent>
                                            </Tooltip>
                                        )}
                                    </div>
                                    {r.weightTyped && p && <div className="text-[0.625rem] text-amber-600">calc. {fmt(p.boxKg, 3)}</div>}
                                </TableCell>
                                <TableCell>
                                    <div className="flex items-center gap-2">
                                        <span className="text-[0.625rem] text-muted-foreground whitespace-nowrap">{p ? `${fmt(p.deckleMm)} mm` : '—'}</span>
                                        <Select value={r.input.reelInch ? String(r.input.reelInch) : 'auto'}
                                            onValueChange={v => updateRow(i, { reelInch: v === 'auto' ? null : parseFloat(v) })}
                                            disabled={!canEdit || !p}>
                                            <SelectTrigger className="h-8 w-28 text-xs font-mono"><SelectValue /></SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="auto" className="text-xs">Auto {p ? formatInch(p.autoReelInch) : ''}</SelectItem>
                                                {reelChoices(r.input.reelInch).map(inch => (
                                                    <SelectItem key={inch} value={String(inch)} className="text-xs font-mono">
                                                        {formatInch(inch)}{p && inch * 25.4 < p.deckleMm ? ' (narrower than deckle)' : ''}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    </div>
                                </TableCell>
                                <TableCell className="text-right"><NumCell value={r.input.pendingQty} disabled={!canEdit} onChange={v => updateRow(i, { pendingQty: v })} className="ml-auto" /></TableCell>
                                <TableCell className="text-right"><NumCell value={r.input.newQty} disabled={!canEdit} onChange={v => updateRow(i, { newQty: v })} className="ml-auto" /></TableCell>
                                <TableCell className="text-right font-mono text-xs font-semibold">{fmt(r.totalQty)}</TableCell>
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
                            <TableCell colSpan={4}>Total, all {result.rows.length} products</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(t.pending)}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(t.newQty)}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(t.total)}</TableCell>
                            <TableCell />
                        </TableRow>
                    </TableFooter>
                )}
            </Table>
        </div>
    );
}

// --- Box stock ---------------------------------------------------------------

export function StockTab({ rows, result, canEdit, loading, updateRow }: {
    rows: Indexed[]; result: PlanResult; canEdit: boolean; loading: boolean;
    updateRow: (i: number, patch: Partial<PlanRowInput>) => void;
}) {
    const t = result.totals;
    const ready = (r: PlanRowResult) => Math.min(Math.max(0, r.input.boxStock || 0), r.totalQty);
    return (
        <div className={TABLE_BOX}>
            <Table className="min-w-[860px]">
                <TableHeader>
                    <TableRow>
                        <TableHead className="w-8">#</TableHead>
                        <TableHead>Product</TableHead>
                        <TableHead className="text-right">Total order</TableHead>
                        <TableHead className="text-right">Box stock</TableHead>
                        <TableHead className="text-right" title="Boxes in stock, up to the order quantity">Ready to dispatch</TableHead>
                        <TableHead className="text-right" title="Order − ready: boxes still to make. Never below 0.">To make (net boxes)</TableHead>
                        <TableHead className="text-right">Spare stock</TableHead>
                        <TableHead className="text-right">Paper for net boxes (kg)</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {rows.length === 0 && <Empty cols={8} text="No products. Add them on the Orders tab." />}
                    {rows.map(({ r, i }) => (
                        <TableRow key={`${r.input.productId}-${i}`}>
                            <TableCell className="text-xs text-muted-foreground">{i + 1}</TableCell>
                            <ProductCell r={r} loading={loading} />
                            <TableCell className="text-right font-mono text-xs">{fmt(r.totalQty)}</TableCell>
                            <TableCell className="text-right"><NumCell value={r.input.boxStock} disabled={!canEdit} onChange={v => updateRow(i, { boxStock: v })} className="ml-auto" /></TableCell>
                            <TableCell className="text-right font-mono text-xs text-emerald-600">{fmt(ready(r))}</TableCell>
                            <TableCell className="text-right font-mono text-xs font-semibold">{fmt(r.netBoxes)}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{r.surplusBoxes ? fmt(r.surplusBoxes) : '—'}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{kg(r.netKg)}</TableCell>
                        </TableRow>
                    ))}
                </TableBody>
                {result.rows.length > 0 && (
                    <TableFooter>
                        <TableRow className="font-semibold">
                            <TableCell colSpan={2}>Total, all {result.rows.length} products</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(t.total)}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(t.boxStock)}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(result.rows.reduce((s, r) => s + ready(r), 0))}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(t.netBoxes)}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{fmt(result.rows.reduce((s, r) => s + r.surplusBoxes, 0))}</TableCell>
                            <TableCell className="text-right font-mono text-xs">{kg(t.netKg)}</TableCell>
                        </TableRow>
                    </TableFooter>
                )}
            </Table>
        </div>
    );
}

// --- Paper to order ----------------------------------------------------------

export function PaperTab({ result, draft, canEdit, canCreatePo, dirty, rawMaterials, skippedLines, onStock, onConvert }: {
    result: PlanResult; draft: PaperPlan; canEdit: boolean; canCreatePo: boolean; dirty: boolean;
    rawMaterials: RawMaterial[]; skippedLines: number;
    onStock: (key: string, kg: number) => void; onConvert: () => void;
}) {
    const t = result.totals;
    const shortages = result.papers.filter(p => p.needKg > 0).length;
    return (
        <div className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-muted-foreground">
                    Need to order = required − paper in stock − already ordered (open POs: Ordered, Amended, Shipped).
                    {skippedLines > 0 && <span className="text-amber-600"> {skippedLines} open PO line(s) are not in KG/TON and are not counted.</span>}
                </p>
                {canCreatePo && (
                    <Button onClick={onConvert} disabled={result.papers.length === 0 || dirty} title={dirty ? 'Save the sheet first' : undefined} className="shrink-0">
                        <ShoppingCart className="mr-2 h-4 w-4" />Convert to purchase order{shortages ? ` (${shortages})` : ''}
                    </Button>
                )}
            </div>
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
                            const material = findRawMaterial(line, rawMaterials);
                            return (
                                <TableRow key={line.key} className={cn(line.requiredKg === 0 && 'opacity-50')}>
                                    <TableCell>
                                        <div className="font-medium">{paperLabel(line)}</div>
                                        {!material && line.needKg > 0 && (
                                            <Link href="/raw-materials" className="text-[0.625rem] text-amber-600 underline">No raw material yet (can be created when converting to PO)</Link>
                                        )}
                                    </TableCell>
                                    <TableCell className="font-mono text-xs whitespace-nowrap">{formatInch(line.reelInch)} <span className="text-muted-foreground">({fmt(line.reelInch * 25.4)} mm)</span></TableCell>
                                    <TableCell className="max-w-[260px] text-xs text-muted-foreground"><div className="line-clamp-2" title={line.usedIn.join(', ')}>{line.usedIn.join(', ') || '—'}</div></TableCell>
                                    <TableCell className="text-right font-mono text-xs">{kg(line.requiredKg)}</TableCell>
                                    <TableCell className="text-right">
                                        <NumCell value={draft.paperStock[line.key]} step="0.01" disabled={!canEdit} onChange={v => onStock(line.key, v)} className="ml-auto" />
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
