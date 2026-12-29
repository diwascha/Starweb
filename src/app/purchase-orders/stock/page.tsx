'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Boxes, ClipboardCheck, EyeOff, FileText, History, Layers, Loader2, PackagePlus, Search, TriangleAlert } from 'lucide-react';
import type { Product, RawMaterial } from '@/lib/types';
import { onProductsUpdate } from '@/services/product-service';
import { onRawMaterialsUpdate } from '@/services/raw-material-service';
import { getLegacyPlan, onPlanMonthsUpdate } from '@/services/paper-planning-service';
import { addStockEntries, onStockEntriesUpdate, onStockItemsUpdate, updateStockItem } from '@/services/stock-service';
import {
    balancesByItem, describeItem, openingFromPlan, statusOf, STATUS_TEXT, unitFor,
    type StockEntry, type StockItem, type StockKind,
} from '@/lib/stock';
import { monthLabel, rawMaterialPaperKey, type PaperPlan } from '@/lib/paper-planning';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { useOwnershipScope } from '@/hooks/use-ownership-scope';
import { cn } from '@/lib/utils';
import { AddItemsDialog, CountSheetDialog, dateText, HistorySheet, qtyText, type StockRow } from './_components/stock-dialogs';
import { StockReportDialog } from './_components/stock-report';

const STATUS_STYLE: Record<StockRow['status'], string> = {
    ok: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
    low: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
    out: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
};

/** Low-stock level, saved when the field loses focus (not on every key). */
function MinLevelInput({ row, disabled }: { row: StockRow; disabled: boolean }) {
    const [v, setV] = useState(row.minLevel ? String(row.minLevel) : '');
    const save = () => {
        const next = parseFloat(v);
        const value = isNaN(next) || next <= 0 ? null : next;
        if (value === (row.minLevel || null)) return;
        updateStockItem({ kind: row.kind, itemKey: row.itemKey, name: row.name, minLevel: value });
    };
    return (
        <Input type="number" min={0} inputMode="decimal" value={v} disabled={disabled} placeholder="—"
            onChange={e => setV(e.target.value)} onBlur={save} onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            className="ml-auto h-8 w-24 text-right font-mono text-xs [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
    );
}

export default function StockManagementPage() {
    const { user, hasPermission } = useAuth();
    const { toast } = useToast();
    const { inScope } = useOwnershipScope('purchaseOrders');

    const [entries, setEntries] = useState<StockEntry[] | null>(null);
    const [items, setItems] = useState<StockItem[]>([]);
    const [products, setProducts] = useState<Product[]>([]);
    const [materials, setMaterials] = useState<RawMaterial[]>([]);
    const [planSources, setPlanSources] = useState<{ label: string; plan: PaperPlan }[]>([]);

    const [kind, setKind] = useState<'all' | StockKind>('all');
    const [statusFilter, setStatusFilter] = useState<'all' | 'attention'>('all');
    const [q, setQ] = useState('');
    const [countOpen, setCountOpen] = useState(false);
    const [addOpen, setAddOpen] = useState(false);
    const [reportOpen, setReportOpen] = useState(false);
    const [historyRow, setHistoryRow] = useState<StockRow | null>(null);

    const canEdit = hasPermission('purchaseOrders', 'edit');
    const canDelete = hasPermission('purchaseOrders', 'delete');

    useEffect(() => {
        const unsubs = [
            onStockEntriesUpdate(setEntries),
            onStockItemsUpdate(setItems),
            onProductsUpdate(setProducts),
            onRawMaterialsUpdate(list => setMaterials(list.filter(m => inScope(m.ownership) && rawMaterialPaperKey(m)))),
            onPlanMonthsUpdate(months => setPlanSources(prev => [
                ...months.map(m => ({ label: `Paper Planning, ${monthLabel(m.month)}`, plan: m.plan })),
                ...prev.filter(p => p.label === 'Paper Planning, earlier sheet'),
            ])),
        ];
        getLegacyPlan().then(plan => plan && setPlanSources(prev => [...prev, { label: 'Paper Planning, earlier sheet', plan }]));
        return () => unsubs.forEach(u => u());
    }, [inScope]);

    const rows: StockRow[] = useMemo(() => {
        if (!entries) return [];
        const balances = balancesByItem(entries);
        const itemById = new Map(items.map(i => [i.id, i]));
        const ids = new Set([...items.filter(i => !i.archived).map(i => i.id), ...balances.keys()]);
        return Array.from(ids)
            .filter(id => !itemById.get(id)?.archived)
            .map(id => {
                const [k, ...rest] = id.split(':');
                const kindOf = k as StockKind;
                const itemKey = rest.join(':');
                const b = balances.get(id);
                const it = itemById.get(id);
                const d = describeItem(kindOf, itemKey, products, materials);
                const onHand = b?.onHand ?? 0;
                return {
                    id, kind: kindOf, itemKey, name: d.name, spec: d.spec, customer: d.customer, onHand, unit: unitFor(kindOf),
                    status: statusOf(onHand, it?.minLevel), minLevel: it?.minLevel ?? null,
                    lastCount: b?.lastCount, receivedSince: b?.receivedSince ?? 0, tracked: !!it,
                };
            })
            .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
    }, [entries, items, products, materials]);

    const term = q.trim().toLowerCase();
    const visible = rows.filter(r => (kind === 'all' || r.kind === kind)
        && (statusFilter === 'all' || r.status !== 'ok')
        && (!term || `${r.name} ${r.spec} ${r.customer}`.toLowerCase().includes(term)));

    const boxes = rows.filter(r => r.kind === 'box');
    const papers = rows.filter(r => r.kind === 'paper');
    const attention = rows.filter(r => r.status !== 'ok');
    const lastCountAt = rows.map(r => r.lastCount?.date || '').sort().pop();

    // Opening stock: offered once, while Stock Management is empty.
    const opening = planSources.map(s => ({ ...s, lines: openingFromPlan(s.plan) })).find(s => s.lines.length > 0);
    const importOpening = () => {
        if (!opening || !user) return;
        const now = new Date().toISOString();
        addStockEntries(
            opening.lines.map(l => ({
                kind: l.kind, itemKey: l.itemKey, itemName: describeItem(l.kind, l.itemKey, products, materials).name,
                type: 'opening' as const, qty: l.qty, previous: 0, unit: unitFor(l.kind), date: now,
                note: `Opening stock from ${opening.label}`, createdBy: user.username, createdAt: now,
            })),
            opening.lines.map(l => ({ kind: l.kind, itemKey: l.itemKey, name: describeItem(l.kind, l.itemKey, products, materials).name })),
        );
        toast({ title: `Opening stock imported: ${opening.lines.length} item(s)` });
    };

    if (entries === null) {
        return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
    }

    const kpis = [
        { label: 'Finished goods', value: qtyText(boxes.reduce((t, r) => t + r.onHand, 0), 'pcs'), sub: `${boxes.length} products`, icon: Boxes, tone: '' },
        { label: 'Paper', value: qtyText(papers.reduce((t, r) => t + r.onHand, 0), 'kg'), sub: `${papers.length} reels`, icon: Layers, tone: '' },
        { label: 'Low stock', value: String(rows.filter(r => r.status === 'low').length), sub: 'at or below min. level', icon: TriangleAlert, tone: 'text-amber-600' },
        { label: 'Out of stock', value: String(rows.filter(r => r.status === 'out').length), sub: 'nothing on hand', icon: TriangleAlert, tone: 'text-red-600' },
        { label: 'Last count', value: lastCountAt ? dateText(lastCountAt).split(' (')[0] : '—', sub: 'most recent update', icon: ClipboardCheck, tone: '' },
    ];

    return (
        <div className="flex flex-col gap-5">
            <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight">Stock Management</h1>
                    <p className="text-sm text-muted-foreground">Finished goods and paper on hand. Your latest count is the balance; paper from delivered POs is added until the next count.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" asChild><Link href="/purchase-orders/planning">Paper Planning</Link></Button>
                    <Button variant="outline" onClick={() => setReportOpen(true)} disabled={rows.length === 0}><FileText className="mr-2 h-4 w-4" />Report</Button>
                    {canEdit && <Button variant="outline" onClick={() => setAddOpen(true)}><PackagePlus className="mr-2 h-4 w-4" />Add items</Button>}
                    {canEdit && <Button onClick={() => setCountOpen(true)} disabled={rows.length === 0}><ClipboardCheck className="mr-2 h-4 w-4" />Update stock</Button>}
                </div>
            </header>

            {entries.length === 0 && canEdit && opening && (
                <Card className="border-blue-300 bg-blue-50/60 dark:bg-blue-950/20">
                    <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                        <div className="flex-1 text-sm">
                            <div className="font-semibold">Start with the stock you already typed</div>
                            <div className="text-xs text-muted-foreground">
                                {opening.label} has {opening.lines.filter(l => l.kind === 'box').length} box and {opening.lines.filter(l => l.kind === 'paper').length} paper stock figures. Import them as opening stock (dated today).
                            </div>
                        </div>
                        <Button onClick={importOpening}>Import opening stock</Button>
                    </CardContent>
                </Card>
            )}

            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                {kpis.map(k => (
                    <Card key={k.label}><CardContent className="p-3">
                        <div className="flex items-center justify-between text-[0.625rem] uppercase tracking-wide text-muted-foreground">{k.label}<k.icon className={cn('h-4 w-4', k.tone)} /></div>
                        <div className={cn('text-lg font-bold font-mono', k.tone)}>{k.value}</div>
                        <div className="text-[0.625rem] text-muted-foreground">{k.sub}</div>
                    </CardContent></Card>
                ))}
            </div>

            {attention.length > 0 && (
                <Card className="border-amber-300">
                    <CardContent className="p-3">
                        <div className="mb-2 flex items-center gap-2 text-sm font-semibold"><TriangleAlert className="h-4 w-4 text-amber-600" />Needs attention ({attention.length})</div>
                        <div className="flex flex-wrap gap-2">
                            {attention.slice(0, 12).map(r => (
                                <button key={r.id} type="button" onClick={() => setHistoryRow(r)}
                                    className={cn('rounded-full px-2.5 py-1 text-xs font-medium', STATUS_STYLE[r.status])}>
                                    {r.name}: {qtyText(r.onHand, r.unit)}
                                </button>
                            ))}
                            {attention.length > 12 && <button type="button" className="text-xs underline" onClick={() => setStatusFilter('attention')}>+{attention.length - 12} more</button>}
                        </div>
                    </CardContent>
                </Card>
            )}

            <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                <div className="flex flex-wrap gap-2">
                    <Tabs value={kind} onValueChange={v => setKind(v as 'all' | StockKind)}>
                        <TabsList>
                            <TabsTrigger value="all">All ({rows.length})</TabsTrigger>
                            <TabsTrigger value="box">Finished goods ({boxes.length})</TabsTrigger>
                            <TabsTrigger value="paper">Paper ({papers.length})</TabsTrigger>
                        </TabsList>
                    </Tabs>
                    <Tabs value={statusFilter} onValueChange={v => setStatusFilter(v as 'all' | 'attention')}>
                        <TabsList><TabsTrigger value="all">Any status</TabsTrigger><TabsTrigger value="attention">Low / out</TabsTrigger></TabsList>
                    </Tabs>
                </div>
                <div className="relative">
                    <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search item, size, GSM, customer" className="h-9 w-72 pl-8" />
                </div>
            </div>

            <div className="max-h-[65vh] overflow-auto rounded-md border [&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10 [&_thead_th]:bg-muted">
                <Table className="min-w-[900px]">
                    <TableHeader>
                        <TableRow>
                            <TableHead>Item</TableHead>
                            <TableHead className="text-right">On hand</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Last counted</TableHead>
                            <TableHead className="text-right" title="At or below this quantity the item shows as Low">Min. level</TableHead>
                            <TableHead className="w-24" />
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {visible.length === 0 && (
                            <TableRow><TableCell colSpan={6} className="py-12 text-center text-muted-foreground">
                                {rows.length === 0 ? 'No stock items yet. Use “Add items” (or import your opening stock above).' : 'Nothing matches these filters.'}
                            </TableCell></TableRow>
                        )}
                        {visible.map(r => (
                            <TableRow key={r.id}>
                                <TableCell className="max-w-[340px]">
                                    <div className="flex items-center gap-2">
                                        <Badge variant="outline" className="shrink-0 text-[0.625rem]">{r.kind === 'box' ? 'Box' : 'Paper'}</Badge>
                                        <span className="truncate font-medium" title={r.name}>{r.name}</span>
                                    </div>
                                    <div className="truncate text-[0.625rem] text-muted-foreground">{[r.spec, r.customer].filter(Boolean).join(' · ')}</div>
                                </TableCell>
                                <TableCell className="text-right">
                                    <div className="font-mono text-sm font-bold whitespace-nowrap">{qtyText(r.onHand, r.unit)}</div>
                                    {r.receivedSince > 0 && <div className="text-[0.625rem] text-blue-600 whitespace-nowrap" title="Added from delivered POs since the last count; your next count confirms it">incl. +{qtyText(r.receivedSince, r.unit)} received</div>}
                                </TableCell>
                                <TableCell><span className={cn('rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', STATUS_STYLE[r.status])}>{STATUS_TEXT[r.status]}</span></TableCell>
                                <TableCell className="text-xs whitespace-nowrap">
                                    {r.lastCount ? <>{dateText(r.lastCount.date).split(' (')[0]}<div className="text-[0.625rem] text-muted-foreground">{qtyText(r.lastCount.qty, r.unit)}</div></> : <span className="text-muted-foreground">Not counted yet</span>}
                                </TableCell>
                                <TableCell className="text-right"><MinLevelInput key={`${r.id}-${r.minLevel}`} row={r} disabled={!canEdit} /></TableCell>
                                <TableCell className="text-right whitespace-nowrap">
                                    <Button variant="ghost" size="icon" className="h-8 w-8" title="History" onClick={() => setHistoryRow(r)}><History className="h-4 w-4" /></Button>
                                    {canEdit && (
                                        <Button variant="ghost" size="icon" className="h-8 w-8" title="Hide from the list (history kept)"
                                            onClick={() => updateStockItem({ kind: r.kind, itemKey: r.itemKey, name: r.name, archived: true })}>
                                            <EyeOff className="h-4 w-4" />
                                        </Button>
                                    )}
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </div>

            {countOpen && <CountSheetDialog open={countOpen} onOpenChange={setCountOpen} rows={rows} username={user?.username || ''} initialKind={kind} />}
            {addOpen && (
                <AddItemsDialog open={addOpen} onOpenChange={setAddOpen} products={products} materials={materials} username={user?.username || ''}
                    tracked={new Set([...rows.map(r => r.id), ...items.filter(i => !i.archived).map(i => i.id)])} />
            )}
            {reportOpen && <StockReportDialog open={reportOpen} onOpenChange={setReportOpen} rows={rows} />}
            <HistorySheet row={historyRow ? rows.find(r => r.id === historyRow.id) || historyRow : null} entries={entries} canDelete={canDelete} onOpenChange={v => !v && setHistoryRow(null)} />
        </div>
    );
}
