'use client';

import { useEffect, useMemo, useState } from 'react';
import NepaliDate from 'nepali-date-converter';
import { CalendarDays, ChevronsUpDown, FileText, Loader2, Plus, Save, Search, Undo2 } from 'lucide-react';
import type { Party, Product, PurchaseOrder, RawMaterial } from '@/lib/types';
import { onProductsUpdate, updateProduct } from '@/services/product-service';
import { onRawMaterialsUpdate } from '@/services/raw-material-service';
import { onPurchaseOrdersUpdate } from '@/services/purchase-order-service';
import { onPartiesUpdate } from '@/services/party-service';
import { onStockEntriesUpdate } from '@/services/stock-service';
import { liveStockForPlanning, type StockEntry } from '@/lib/stock';
import {
    getLegacyPlan, onPlanMonthsUpdate, onPlanMonthUpdate, savePlanMonth,
} from '@/services/paper-planning-service';
import {
    computePlan, customerOf, defaultsToSave, monthKey, monthLabel, openOrderKg, rawMaterialPaperKey, shiftMonth, snapshotOf, startFrom,
    type PaperPlan, type PlanMonth, type PlanRowInput,
} from '@/lib/paper-planning';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { useOwnershipScope } from '@/hooks/use-ownership-scope';
import { OrderStatusReport } from './_components/order-status-report';
import { OrdersStockTab, PaperStockTab, PaperTab, type SavedField } from './_components/plan-tables';
import { HistoryTab } from './_components/history-tab';
import { ConvertPoDialog } from './_components/convert-po-dialog';
import { fmt, kg } from './_components/shared';

const EMPTY: PaperPlan = { rows: [], paperStock: {} };
const planJson = (p: PaperPlan | null) => JSON.stringify(p ? { rows: p.rows, paperStock: p.paperStock } : EMPTY);
const LEGACY = '__legacy__';

const thisMonth = (): PlanMonth => {
    const d = new NepaliDate(new Date());
    return monthKey(d.getYear(), d.getMonth());
};

export default function PaperPlanningPage() {
    const { user, hasPermission } = useAuth();
    const { toast } = useToast();
    const { inScope } = useOwnershipScope('purchaseOrders');

    const [products, setProducts] = useState<Product[]>([]);
    const [rawMaterials, setRawMaterials] = useState<RawMaterial[]>([]);
    const [orders, setOrders] = useState<PurchaseOrder[]>([]);
    const [parties, setParties] = useState<Party[]>([]);
    const [months, setMonths] = useState<{ month: PlanMonth; plan: PaperPlan }[]>([]);
    const [legacy, setLegacy] = useState<PaperPlan | null>(null);
    const [stockEntries, setStockEntries] = useState<StockEntry[]>([]);

    const [month, setMonth] = useState<PlanMonth>(thisMonth);
    /** undefined = loading, null = month not started yet */
    const [saved, setSaved] = useState<PaperPlan | null | undefined>(undefined);
    const [draft, setDraft] = useState<PaperPlan>(EMPTY);
    const [syncedJson, setSyncedJson] = useState<string | null>(null);

    const [tab, setTab] = useState('orders');
    const [search, setSearch] = useState('');
    const [pickerOpen, setPickerOpen] = useState(false);
    const [reportOpen, setReportOpen] = useState(false);
    const [convertOpen, setConvertOpen] = useState(false);
    const [startSource, setStartSource] = useState<string>('');
    const [startWithQty, setStartWithQty] = useState(true);

    const canEdit = hasPermission('purchaseOrders', 'edit');
    const canCreatePo = hasPermission('purchaseOrders', 'create');

    useEffect(() => {
        const unsubs = [
            onProductsUpdate(setProducts),
            onRawMaterialsUpdate(list => setRawMaterials(list.filter(m => inScope(m.ownership)))),
            onPurchaseOrdersUpdate(list => setOrders(list.filter(po => inScope(po.ownership)))),
            onPartiesUpdate(list => setParties(list.filter(p => inScope(p.ownership)))),
            onPlanMonthsUpdate(setMonths),
            onStockEntriesUpdate(setStockEntries),
        ];
        getLegacyPlan().then(setLegacy);
        return () => unsubs.forEach(u => u());
    }, [inScope]);

    useEffect(() => onPlanMonthUpdate(month, setSaved), [month]);

    // Take the saved sheet whenever there is nothing unsaved here, so a
    // colleague's save shows up instead of being overwritten later. Done
    // during render (React's "adjust state when a prop changes" pattern).
    if (saved !== undefined) {
        const json = planJson(saved);
        if (json !== syncedJson) {
            setSyncedJson(json);
            if (syncedJson === null || planJson(draft) === syncedJson) setDraft(saved || EMPTY);
        }
    }

    const dirty = saved !== undefined && planJson(draft) !== planJson(saved);

    const switchMonth = (m: PlanMonth) => {
        if (m === month) return;
        if (dirty && !window.confirm('This month has unsaved changes. Discard them?')) return;
        setMonth(m);
        setSaved(undefined);
        setSyncedJson(null);
        setDraft(EMPTY);
        setStartSource('');
    };

    const open = useMemo(() => openOrderKg(orders, rawMaterials), [orders, rawMaterials]);
    const paperMaterials = useMemo(
        () => rawMaterials.filter(m => rawMaterialPaperKey(m)).sort((a, b) => (a.name || '').localeCompare(b.name || '')),
        [rawMaterials]
    );
    // Stock comes from Stock Management for this month and later: items it
    // tracks are read from there (not typed again here). Past months keep the
    // stock they were saved with.
    const live = useMemo(() => liveStockForPlanning(stockEntries), [stockEntries]);
    const usesLive = month >= thisMonth();
    const liveBoxes = usesLive ? live.boxes : {};
    const liveKeys = useMemo(() => new Set(usesLive ? Object.keys(live.paper) : []), [usesLive, live.paper]);
    const effective: PaperPlan = useMemo(() => (usesLive ? {
        ...draft,
        rows: draft.rows.map(r => (r.productId in live.boxes ? { ...r, boxStock: live.boxes[r.productId] } : r)),
        paperStock: { ...draft.paperStock, ...live.paper },
    } : draft), [draft, usesLive, live]);
    const result = useMemo(() => computePlan(effective, products, open.kg, paperMaterials), [effective, products, open.kg, paperMaterials]);

    const updateRow = (index: number, patch: Partial<PlanRowInput>) =>
        setDraft(p => ({ ...p, rows: p.rows.map((r, i) => (i === index ? { ...r, ...patch } : r)) }));
    const setPick = (index: number, slot: string, id: string) =>
        setDraft(p => ({
            ...p,
            rows: p.rows.map((r, i) => (i === index ? { ...r, paperPicks: { ...(r.paperPicks || {}), [slot]: id } } : r)),
        }));
    /** Drop a value saved on the product (the row's own value is untouched). */
    const forget = (productId: string, field: SavedField, slot?: string) => {
        const product = products.find(p => p.id === productId);
        if (!product?.planning) return;
        const planning = { ...product.planning };
        if (field === 'paperPicks') {
            const picks = { ...(planning.paperPicks || {}) };
            if (slot) delete picks[slot];
            planning.paperPicks = picks;
        } else {
            planning[field] = null;
        }
        updateProduct(productId, { planning, lastModifiedBy: user?.username })
            .catch(e => toast({ title: 'Could not update the product', description: String(e?.message || e), variant: 'destructive' }));
    };
    const removeRow = (index: number) => setDraft(p => ({ ...p, rows: p.rows.filter((_, i) => i !== index) }));
    const addProduct = (productId: string) => {
        setDraft(p => ({ ...p, rows: [...p.rows, { productId, pendingQty: 0, newQty: 0, boxStock: 0, reelInch: null, weightKg: null, deckleMm: null, split1Pct: null }] }));
        setPickerOpen(false);
    };
    const setStock = (key: string, value: number) =>
        setDraft(p => ({ ...p, paperStock: { ...p.paperStock, [key]: value } }));

    const inPlan = useMemo(() => new Set(draft.rows.map(r => r.productId)), [draft.rows]);
    const pickable = useMemo(
        () => products.filter(p => !inPlan.has(p.id)).sort((a, b) => (a.name || '').localeCompare(b.name || '')),
        [products, inPlan]
    );

    // Search filters the product tabs; the original index is kept for editing.
    const visibleRows = useMemo(() => {
        const q = search.trim().toLowerCase();
        return result.rows
            .map((r, i) => ({ r, i }))
            .filter(({ r }) => !q || [r.product?.name, r.product?.specification?.dimension, customerOf(r.product)]
                .some(v => (v || '').toLowerCase().includes(q)));
    }, [result.rows, search]);

    const handleSave = () => {
        if (!user) return;
        // Saved with the stock as it is now, so the month reads the same later.
        savePlanMonth(month, effective, snapshotOf(result), user.username);
        setDraft(effective);
        // Deckle, weight and papers typed here are kept on the product, so
        // the next month (or a new sheet) starts with them.
        let remembered = 0;
        draft.rows.forEach(row => {
            const product = products.find(p => p.id === row.productId);
            const next = product && defaultsToSave(row, product);
            if (product && next) {
                remembered += 1;
                updateProduct(product.id, { planning: next, lastModifiedBy: user.username })
                    .catch(e => toast({ title: `Could not save defaults for ${product.name}`, description: String(e?.message || e), variant: 'destructive' }));
            }
        });
        toast({
            title: `${monthLabel(month)} saved`,
            description: remembered ? `Deckle / weight / paper remembered for ${remembered} product(s).` : undefined,
        });
    };

    // Month choices: saved months, this month and the next one.
    const monthChoices = useMemo(() => {
        const set = new Set<PlanMonth>([thisMonth(), shiftMonth(thisMonth(), 1), month, ...months.map(m => m.month)]);
        return Array.from(set).sort((a, b) => b.localeCompare(a));
    }, [months, month]);
    const savedMonthSet = new Set(months.map(m => m.month));

    // Starting a month that has no sheet yet.
    const sources = useMemo(() => [
        ...months.filter(m => m.month !== month).map(m => ({ id: m.month, label: monthLabel(m.month), plan: m.plan })),
        ...(legacy && legacy.rows.length ? [{ id: LEGACY, label: 'Earlier sheet (before months)', plan: legacy }] : []),
    ], [months, month, legacy]);
    const source = sources.find(s => s.id === startSource) || sources.find(s => s.id < month) || sources[0];
    const startMonth = () => {
        if (source) setDraft(startFrom(source.plan, startWithQty));
    };

    if (saved === undefined) {
        return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
    }

    const t = result.totals;
    const ready = result.rows.reduce((s, r) => s + Math.min(r.input.boxStock || 0, r.totalQty), 0);
    const notStarted = saved === null && draft.rows.length === 0;
    const isPast = month < thisMonth();

    return (
        <TooltipProvider>
        <div className="flex flex-col gap-5">
            <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight">Paper Planning</h1>
                    <p className="text-muted-foreground text-sm">Customer orders (pieces) → boxes to make → paper to buy per reel. One sheet per month.</p>
                    {saved?.updatedAt && (
                        <p className="text-xs text-muted-foreground mt-1">Last saved {new Date(saved.updatedAt).toLocaleString()} {saved.updatedBy ? `by ${saved.updatedBy}` : ''}</p>
                    )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Select value={month} onValueChange={switchMonth}>
                        <SelectTrigger className="w-48"><CalendarDays className="mr-2 h-4 w-4 opacity-60" /><SelectValue /></SelectTrigger>
                        <SelectContent>
                            {monthChoices.map(m => (
                                <SelectItem key={m} value={m}>{monthLabel(m)}{savedMonthSet.has(m) ? '' : ' (new)'}</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    <Button variant="outline" onClick={() => setReportOpen(true)} disabled={dirty || result.rows.length === 0}
                        title={dirty ? 'Save the sheet first' : 'Build a report to share'}>
                        <FileText className="mr-2 h-4 w-4" />Share report
                    </Button>
                    {dirty && <Button variant="outline" onClick={() => setDraft(saved || EMPTY)}><Undo2 className="mr-2 h-4 w-4" />Discard</Button>}
                    {canEdit && <Button onClick={handleSave} disabled={!dirty}><Save className="mr-2 h-4 w-4" />{dirty ? 'Save month' : 'Saved'}</Button>}
                </div>
            </header>

            {isPast && saved && (
                <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                    Past month. Weights and open POs on these tabs are recalculated with today&apos;s data; the History tab shows the figures as they were saved.
                </p>
            )}

            {notStarted && (
                <Card>
                    <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
                        <div className="flex-1">
                            <div className="font-semibold">{monthLabel(month)} has not been started.</div>
                            <p className="text-xs text-muted-foreground">Copy the products from another month, or add products below to start empty.</p>
                        </div>
                        {sources.length > 0 && canEdit && (
                            <>
                                <div className="space-y-1">
                                    <Label className="text-xs">Copy from</Label>
                                    <Select value={source?.id} onValueChange={setStartSource}>
                                        <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
                                        <SelectContent>{sources.map(s => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}</SelectContent>
                                    </Select>
                                </div>
                                <label className="flex items-center gap-2 pb-2 text-xs">
                                    <Checkbox checked={startWithQty} onCheckedChange={v => setStartWithQty(v === true)} />
                                    Also copy quantities and stock
                                </label>
                                <Button onClick={startMonth}>Start month</Button>
                            </>
                        )}
                    </CardContent>
                </Card>
            )}

            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                {[
                    ['Products', fmt(result.rows.length)],
                    ['Total order', `${fmt(t.total)} pcs`],
                    ['Ready to dispatch', `${fmt(ready)} pcs`],
                    ['To make', `${fmt(t.netBoxes)} pcs · ${kg(t.netKg)} kg`],
                    ['Paper to order', `${kg(t.needKg)} kg`],
                ].map(([label, value]) => (
                    <Card key={label}><CardContent className="p-3">
                        <div className="text-[0.625rem] uppercase tracking-wide text-muted-foreground">{label}</div>
                        <div className="text-base font-bold font-mono">{value}</div>
                    </CardContent></Card>
                ))}
            </div>

            <Tabs value={tab} onValueChange={setTab}>
                <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                    <TabsList className="w-full justify-start overflow-x-auto md:w-auto">
                        <TabsTrigger value="orders">Orders &amp; stock</TabsTrigger>
                        <TabsTrigger value="paperstock">Paper stock</TabsTrigger>
                        <TabsTrigger value="paper">Paper to order{result.papers.some(p => p.needKg > 0) ? ` (${result.papers.filter(p => p.needKg > 0).length})` : ''}</TabsTrigger>
                        <TabsTrigger value="history">History</TabsTrigger>
                    </TabsList>
                    {tab === 'orders' && (
                        <div className="flex gap-2">
                            <div className="relative">
                                <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                                <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search product, size, customer" className="h-9 w-64 pl-8" />
                            </div>
                            {canEdit && (
                                <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                                    <PopoverTrigger asChild>
                                        <Button variant="outline" className="h-9 shrink-0"><Plus className="mr-2 h-4 w-4" />Add product<ChevronsUpDown className="ml-2 h-3 w-3 opacity-50" /></Button>
                                    </PopoverTrigger>
                                    <PopoverContent className="w-80 p-0" align="end">
                                        <Command>
                                            <CommandInput placeholder="Search product..." />
                                            <CommandList>
                                                <CommandEmpty>No product found.</CommandEmpty>
                                                <CommandGroup>
                                                    {pickable.map(p => (
                                                        <CommandItem key={p.id} value={`${p.name} ${p.partyName || ''} ${p.id}`} onSelect={() => addProduct(p.id)}>
                                                            <div className="flex flex-col">
                                                                <span className="text-sm">{p.name}</span>
                                                                <span className="text-[0.625rem] text-muted-foreground">
                                                                    {p.specification?.dimension || 'no size'} · {p.specification?.ply || '?'} ply · {customerOf(p)}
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
                        </div>
                    )}
                </div>
                <TabsContent value="orders" className="mt-3">
                    <OrdersStockTab rows={visibleRows} result={result} canEdit={canEdit} loading={products.length === 0} materials={paperMaterials} stock={effective.paperStock} liveBoxes={liveBoxes}
                        updateRow={updateRow} setPick={setPick} removeRow={removeRow} forget={forget} />
                </TabsContent>
                <TabsContent value="paperstock" className="mt-3">
                    <PaperStockTab materials={paperMaterials} result={result} draft={effective} canEdit={canEdit} onStock={setStock} liveKeys={liveKeys} />
                </TabsContent>
                <TabsContent value="paper" className="mt-3">
                    <PaperTab result={result} draft={effective} liveKeys={liveKeys} canEdit={canEdit} canCreatePo={canCreatePo} dirty={dirty}
                        rawMaterials={rawMaterials} skippedLines={open.skippedLines} onStock={setStock} onConvert={() => setConvertOpen(true)} />
                </TabsContent>
                <TabsContent value="history" className="mt-3">
                    <HistoryTab months={months} onOpen={m => { switchMonth(m); setTab('orders'); }} />
                </TabsContent>
            </Tabs>

            <OrderStatusReport open={reportOpen} onOpenChange={setReportOpen} result={result} monthText={monthLabel(month)} />
            {convertOpen && (
                <ConvertPoDialog open={convertOpen} onOpenChange={setConvertOpen} papers={result.papers} rawMaterials={rawMaterials}
                    parties={parties} drafts={orders.filter(po => po.status === 'Draft').sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''))} username={user?.username || ''} monthText={monthLabel(month)} />
            )}
        </div>
        </TooltipProvider>
    );
}
