'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Check, FileText, Info, ChevronsUpDown, Loader2, Plus, Save, ShoppingCart, Trash2, Undo2 } from 'lucide-react';
import type { Product, PurchaseOrder, PurchaseOrderItem, RawMaterial } from '@/lib/types';
import { onProductsUpdate } from '@/services/product-service';
import { onRawMaterialsUpdate } from '@/services/raw-material-service';
import { onPurchaseOrdersUpdate } from '@/services/purchase-order-service';
import { onPaperPlanUpdate, savePaperPlan } from '@/services/paper-planning-service';
import {
    computePlan, findRawMaterial, PO_PREFILL_KEY, reelOptions, formatInch, lineKg, openOrderKg, paperLabel,
    type PaperLine, type PaperPlan, type PlanRowInput,
} from '@/lib/paper-planning';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { useOwnershipScope } from '@/hooks/use-ownership-scope';
import { cn } from '@/lib/utils';
import { OrderStatusReport } from './_components/order-status-report';

const EMPTY: PaperPlan = { rows: [], paperStock: {} };

const fmt = (n: number, digits = 0) =>
    n.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const kg = (n: number) => fmt(n, 2);

const planJson = (p: PaperPlan) => JSON.stringify({ rows: p.rows, paperStock: p.paperStock });

/** Numeric cell: blank shows as empty, never as 0. */
function NumCell({ value, onChange, disabled, placeholder, step = '1', className }: {
    value: number | null | undefined; onChange: (v: number) => void; disabled?: boolean;
    placeholder?: string; step?: string; className?: string;
}) {
    return (
        <Input
            type="number" inputMode="decimal" min={0} step={step}
            value={value ? value : ''}
            placeholder={placeholder}
            disabled={disabled}
            onChange={e => onChange(Math.max(0, parseFloat(e.target.value) || 0))}
            className={cn('h-8 w-24 text-right font-mono text-xs [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none', className)}
        />
    );
}

export default function PaperPlanningPage() {
    const { user, hasPermission } = useAuth();
    const { toast } = useToast();
    const router = useRouter();
    const { inScope } = useOwnershipScope('purchaseOrders');

    const [products, setProducts] = useState<Product[]>([]);
    const [rawMaterials, setRawMaterials] = useState<RawMaterial[]>([]);
    const [orders, setOrders] = useState<PurchaseOrder[]>([]);
    const [saved, setSaved] = useState<PaperPlan | null>(null);
    const [draft, setDraft] = useState<PaperPlan>(EMPTY);
    const [pickerOpen, setPickerOpen] = useState(false);
    const [reportOpen, setReportOpen] = useState(false);

    const canEdit = hasPermission('purchaseOrders', 'edit');
    const canCreatePo = hasPermission('purchaseOrders', 'create');

    useEffect(() => {
        const unsubs = [
            onProductsUpdate(setProducts),
            onRawMaterialsUpdate(list => setRawMaterials(list.filter(m => inScope(m.ownership)))),
            onPurchaseOrdersUpdate(list => setOrders(list.filter(po => inScope(po.ownership)))),
            onPaperPlanUpdate(setSaved),
        ];
        return () => unsubs.forEach(u => u());
    }, [inScope]);

    const dirty = saved !== null && planJson(saved) !== planJson(draft);

    // Take the shared sheet whenever there is nothing unsaved here, so a
    // colleague's save shows up instead of being overwritten later. Done
    // during render (React's "adjust state when a prop changes" pattern).
    const [syncedJson, setSyncedJson] = useState('');
    if (saved) {
        const json = planJson(saved);
        if (json !== syncedJson) {
            setSyncedJson(json);
            if (syncedJson === '' || planJson(draft) === syncedJson) setDraft(saved);
        }
    }

    const open = useMemo(() => openOrderKg(orders, rawMaterials), [orders, rawMaterials]);
    const result = useMemo(() => computePlan(draft, products, open.kg), [draft, products, open.kg]);

    const updateRow = (index: number, patch: Partial<PlanRowInput>) =>
        setDraft(p => ({ ...p, rows: p.rows.map((r, i) => (i === index ? { ...r, ...patch } : r)) }));
    const removeRow = (index: number) => setDraft(p => ({ ...p, rows: p.rows.filter((_, i) => i !== index) }));
    const addProduct = (productId: string) => {
        setDraft(p => ({ ...p, rows: [...p.rows, { productId, pendingQty: 0, newQty: 0, boxStock: 0, reelInch: null }] }));
        setPickerOpen(false);
    };
    const setStock = (key: string, value: number) =>
        setDraft(p => ({ ...p, paperStock: { ...p.paperStock, [key]: value } }));

    // Reel widths stocked as paper raw materials, plus a saved choice that
    // has since been removed from Raw Materials so it still shows.
    const reels = useMemo(() => reelOptions(rawMaterials), [rawMaterials]);
    const reelChoices = (current?: number | null) =>
        current && !reels.includes(current) ? [...reels, current].sort((a, b) => a - b) : reels;

    const inPlan = useMemo(() => new Set(draft.rows.map(r => r.productId)), [draft.rows]);
    const pickable = useMemo(
        () => products.filter(p => !inPlan.has(p.id)).sort((a, b) => (a.name || '').localeCompare(b.name || '')),
        [products, inPlan]
    );

    const handleSave = () => {
        if (!user) return;
        savePaperPlan(draft, user.username);
        toast({ title: 'Planning sheet saved' });
    };

    const shortages = result.papers.filter(p => p.needKg > 0);

    const poItemFor = (line: PaperLine): PurchaseOrderItem | null => {
        const m = findRawMaterial(line, rawMaterials);
        if (!m) return null;
        const units = m.units || [];
        const kgUnit = units.find(u => lineKg(1, u) === 1);
        const tonUnit = units.find(u => lineKg(1, u) === 1000);
        if (!kgUnit && !tonUnit) return null;
        const qty = kgUnit ? String(Math.ceil(line.needKg)) : String(Math.ceil(line.needKg) / 1000);
        return {
            rawMaterialId: m.id, rawMaterialName: m.name, rawMaterialType: m.type,
            size: m.size, gsm: m.gsm, bf: m.bf, quantity: qty, unit: (kgUnit || tonUnit)!,
        };
    };

    const handleCreatePo = () => {
        const items = shortages.map(poItemFor).filter((i): i is PurchaseOrderItem => !!i);
        const missing = shortages.length - items.length;
        if (!items.length) {
            toast({
                title: 'No purchase order lines',
                description: 'None of the papers to order has a raw material with a KG or TON unit. Add them in Raw Materials first.',
                variant: 'destructive',
            });
            return;
        }
        try { sessionStorage.setItem(PO_PREFILL_KEY, JSON.stringify({ items })); } catch { /* storage blocked */ }
        if (missing) {
            toast({ title: `${missing} paper(s) left out`, description: 'They have no matching raw material (type, reel size, GSM, BF) with a KG or TON unit.' });
        }
        router.push('/purchase-orders/new');
    };

    if (saved === null) {
        return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
    }

    const t = result.totals;

    return (
        <TooltipProvider>
        <div className="flex flex-col gap-6">
            <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight">Paper Planning</h1>
                    <p className="text-muted-foreground text-sm">
                        Customer orders in pieces → paper to buy in kg, per reel. Box weight comes from the Box Designer data, wastage included.
                    </p>
                    {saved.updatedAt && (
                        <p className="text-xs text-muted-foreground mt-1">
                            Last saved {new Date(saved.updatedAt).toLocaleString()} {saved.updatedBy ? `by ${saved.updatedBy}` : ''}
                        </p>
                    )}
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" onClick={() => setReportOpen(true)} disabled={dirty || result.totals.total === 0}
                        title={dirty ? 'Save the sheet first' : 'Ready-to-dispatch / in-progress report to share with customers'}>
                        <FileText className="mr-2 h-4 w-4" />Order status report
                    </Button>
                    {dirty && (
                        <Button variant="outline" onClick={() => setDraft(saved)}><Undo2 className="mr-2 h-4 w-4" />Discard</Button>
                    )}
                    {canEdit && (
                        <Button onClick={handleSave} disabled={!dirty}><Save className="mr-2 h-4 w-4" />{dirty ? 'Save' : 'Saved'}</Button>
                    )}
                </div>
            </header>

            <Card>
                <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                        <CardTitle>1. Orders and box stock</CardTitle>
                        <CardDescription>Quantities are pieces. Net boxes never go below 0, so spare stock of one box doesn&apos;t reduce paper for another.</CardDescription>
                    </div>
                    {canEdit && (
                        <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                            <PopoverTrigger asChild>
                                <Button variant="outline" className="shrink-0"><Plus className="mr-2 h-4 w-4" />Add product<ChevronsUpDown className="ml-2 h-3 w-3 opacity-50" /></Button>
                            </PopoverTrigger>
                            <PopoverContent className="w-80 p-0" align="end">
                                <Command>
                                    <CommandInput placeholder="Search product..." />
                                    <CommandList>
                                        <CommandEmpty>No product found.</CommandEmpty>
                                        <CommandGroup>
                                            {pickable.map(p => (
                                                <CommandItem key={p.id} value={`${p.name} ${p.id}`} onSelect={() => addProduct(p.id)}>
                                                    <div className="flex flex-col">
                                                        <span className="text-sm">{p.name}</span>
                                                        <span className="text-[0.625rem] text-muted-foreground">
                                                            {p.specification?.dimension || 'no size'} · {p.specification?.ply || '?'} ply
                                                        </span>
                                                    </div>
                                                </CommandItem>
                                            ))}
                                        </CommandGroup>
                                    </CommandList>
                                </Command>
                            </PopoverContent>
                        </Popover>
                    )}
                </CardHeader>
                <CardContent className="overflow-x-auto">
                    <Table className="min-w-[1050px]">
                        <TableHeader>
                            <TableRow>
                                <TableHead>Product</TableHead>
                                <TableHead className="text-right" title="Gross kg per box from the Box Designer data (every layer and accessory, wastage included). Type to override; clear to go back.">Weight (kg/box)</TableHead>
                                <TableHead title="Deckle = shorter side + height + 20 mm. Auto rounds it up to the next half inch; or pick a reel width from your paper raw materials.">Deckle / Reel (in)</TableHead>
                                <TableHead className="text-right">Pending order</TableHead>
                                <TableHead className="text-right">New order</TableHead>
                                <TableHead className="text-right">Total order</TableHead>
                                <TableHead className="text-right">Box stock</TableHead>
                                <TableHead className="text-right">Net boxes</TableHead>
                                <TableHead className="text-right">Net weight (kg)</TableHead>
                                <TableHead className="w-10" />
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {result.rows.length === 0 && (
                                <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground py-10">No products yet. Use “Add product”.</TableCell></TableRow>
                            )}
                            {result.rows.map((r, i) => {
                                const p = r.paper;
                                return (
                                    <TableRow key={`${r.input.productId}-${i}`}>
                                        <TableCell className="max-w-[240px]">
                                            <div className="font-medium truncate">{r.product?.name || (products.length ? 'Deleted product' : 'Loading…')}</div>
                                            <div className="text-[0.625rem] text-muted-foreground">
                                                {r.product ? `${r.product.specification?.dimension || 'no size'} · ${r.product.specification?.ply || '?'} ply` : products.length ? 'This product no longer exists. Remove the row.' : ''}
                                            </div>
                                            {p?.warnings.map(w => (
                                                <div key={w} className="flex items-center gap-1 text-[0.625rem] text-amber-600"><AlertTriangle className="h-3 w-3" />{w}</div>
                                            ))}
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <div className="flex items-center justify-end gap-1">
                                                <NumCell
                                                    value={r.input.weightKg} step="0.001" className="w-20"
                                                    placeholder={p ? fmt(p.boxKg, 3) : ''}
                                                    disabled={!canEdit || !r.product}
                                                    onChange={v => updateRow(i, { weightKg: v || null })}
                                                />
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
                                                <Select
                                                    value={r.input.reelInch ? String(r.input.reelInch) : 'auto'}
                                                    onValueChange={v => updateRow(i, { reelInch: v === 'auto' ? null : parseFloat(v) })}
                                                    disabled={!canEdit || !p}
                                                >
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
                                        <TableCell className="text-right font-mono text-xs">{fmt(r.totalQty)}</TableCell>
                                        <TableCell className="text-right"><NumCell value={r.input.boxStock} disabled={!canEdit} onChange={v => updateRow(i, { boxStock: v })} className="ml-auto" /></TableCell>
                                        <TableCell className="text-right font-mono text-xs">
                                            {fmt(r.netBoxes)}
                                            {r.surplusBoxes > 0 && <div className="text-[0.625rem] text-emerald-600">+{fmt(r.surplusBoxes)} spare</div>}
                                        </TableCell>
                                        <TableCell className="text-right font-mono text-xs font-semibold">{kg(r.netKg)}</TableCell>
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
                                    <TableCell colSpan={3}>Total ({result.rows.length} products)</TableCell>
                                    <TableCell className="text-right font-mono text-xs">{fmt(t.pending)}</TableCell>
                                    <TableCell className="text-right font-mono text-xs">{fmt(t.newQty)}</TableCell>
                                    <TableCell className="text-right font-mono text-xs">{fmt(t.total)}</TableCell>
                                    <TableCell className="text-right font-mono text-xs">{fmt(t.boxStock)}</TableCell>
                                    <TableCell className="text-right font-mono text-xs">{fmt(t.netBoxes)}</TableCell>
                                    <TableCell className="text-right font-mono text-xs">{kg(t.netKg)}</TableCell>
                                    <TableCell />
                                </TableRow>
                            </TableFooter>
                        )}
                    </Table>
                </CardContent>
            </Card>

            <Card>
                <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                        <CardTitle>2. Paper to order</CardTitle>
                        <CardDescription>
                            One line per paper and reel width. Need to order = required − paper in stock − already ordered (open POs: Ordered, Amended, Shipped).
                        </CardDescription>
                        {open.skippedLines > 0 && (
                            <p className="mt-1 text-[0.625rem] text-amber-600">
                                {open.skippedLines} open PO line(s) are not in KG/TON and are not counted as “already ordered”.
                            </p>
                        )}
                    </div>
                    {canCreatePo && (
                        <Button onClick={handleCreatePo} disabled={shortages.length === 0 || dirty} title={dirty ? 'Save the sheet first' : undefined} className="shrink-0">
                            <ShoppingCart className="mr-2 h-4 w-4" />Create PO for shortages
                        </Button>
                    )}
                </CardHeader>
                <CardContent className="overflow-x-auto">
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
                            {result.papers.length === 0 && (
                                <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground py-10">Add products with orders above.</TableCell></TableRow>
                            )}
                            {result.papers.map(line => {
                                const material = findRawMaterial(line, rawMaterials);
                                return (
                                    <TableRow key={line.key} className={cn(line.requiredKg === 0 && 'opacity-50')}>
                                        <TableCell>
                                            <div className="font-medium">{paperLabel(line)}</div>
                                            {!material && line.needKg > 0 && (
                                                <Link href="/raw-materials" className="text-[0.625rem] text-amber-600 underline">No raw material for this paper and reel. Add it to order by PO.</Link>
                                            )}
                                        </TableCell>
                                        <TableCell className="font-mono text-xs whitespace-nowrap">{formatInch(line.reelInch)} <span className="text-muted-foreground">({fmt(line.reelInch * 25.4)} mm)</span></TableCell>
                                        <TableCell className="max-w-[260px] text-xs text-muted-foreground">{line.usedIn.join(', ') || '—'}</TableCell>
                                        <TableCell className="text-right font-mono text-xs">{kg(line.requiredKg)}</TableCell>
                                        <TableCell className="text-right">
                                            <NumCell value={draft.paperStock[line.key]} step="0.01" disabled={!canEdit} onChange={v => setStock(line.key, v)} className="ml-auto" />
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
                </CardContent>
            </Card>
            <OrderStatusReport open={reportOpen} onOpenChange={setReportOpen} result={result} />
        </div>
        </TooltipProvider>
    );
}
