'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
    ArrowDown, ArrowUp, Boxes, Package, ClipboardCheck, Eye, EyeOff, FileText, History, Layers, Loader2, PackagePlus, Search, TriangleAlert, Wifi, WifiOff,
} from 'lucide-react';
import type { Product, RawMaterial } from '@/lib/types';
import { onProductsUpdate } from '@/services/product-service';
import { onRawMaterialsUpdate } from '@/services/raw-material-service';
import { getLegacyPlan, onPlanMonthsUpdate } from '@/services/paper-planning-service';
import { addStockEntries, onStockEntriesUpdate, onStockItemsUpdate, updateStockItem } from '@/services/stock-service';
import type { LiveStatus } from '@/services/live-listener';
import {
    balancesByItem, describeItem, openingFromPlan, statusOf, STATUS_TEXT, unitFor,
    type StockEntry, type StockItem, type StockKind,
} from '@/lib/stock';
import { monthLabel, rawMaterialPaperKey, type PaperPlan } from '@/lib/paper-planning';
import { isOtherMaterial } from '@/lib/stock';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { useOwnershipScope } from '@/hooks/use-ownership-scope';
import { cn } from '@/lib/utils';
import { AddItemsPanel, atDay, DatePick, dateText, HistoryPanel, qtyText, type StockRow } from './_components/stock-panels';
import { StockReportDialog } from './_components/stock-report';

type View = 'all' | 'box' | 'paper' | 'material' | 'attention' | 'hidden';
type SortKey = 'name' | 'customer' | 'stock' | 'custom';
const SORT_KEY = 'stock-sort';
const PER_PAGE_KEY = 'stock-per-page';
const ALL_CUSTOMERS = '__all__';
const NO_CUSTOMER = '__none__';
const loadSort = (): { key: SortKey; desc: boolean } => {
    try {
        const s = JSON.parse(localStorage.getItem(SORT_KEY) || '{}');
        return { key: ['name', 'customer', 'stock', 'custom'].includes(s.key) ? s.key : 'name', desc: !!s.desc };
    } catch { return { key: 'name', desc: false }; }
};

const STATUS_STYLE: Record<StockRow['status'], string> = {
    ok: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
    low: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
    out: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
};

const NUM = 'text-right font-mono text-xs [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none';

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
            className={cn('ml-auto h-8 w-24', NUM)} />
    );
}

function LiveBadge({ status }: { status: LiveStatus }) {
    const map: Record<LiveStatus, { text: string; cls: string; Icon: typeof Wifi }> = {
        live: { text: 'Live', cls: 'text-emerald-600', Icon: Wifi },
        connecting: { text: 'Connecting…', cls: 'text-muted-foreground', Icon: Wifi },
        offline: { text: 'Offline: showing saved copy', cls: 'text-amber-600', Icon: WifiOff },
        retrying: { text: 'Reconnecting…', cls: 'text-amber-600', Icon: WifiOff },
    };
    const { text, cls, Icon } = map[status];
    return <span className={cn('inline-flex items-center gap-1 text-xs', cls)} title="Stock figures update on their own; no refresh needed"><Icon className="h-3.5 w-3.5" />{text}</span>;
}

export default function StockManagementPage() {
    const { user, hasPermission } = useAuth();
    const { toast } = useToast();
    const { inScope } = useOwnershipScope('purchaseOrders');

    const [entries, setEntries] = useState<StockEntry[] | null>(null);
    const [items, setItems] = useState<StockItem[]>([]);
    const [products, setProducts] = useState<Product[]>([]);
    const [materials, setMaterials] = useState<RawMaterial[]>([]);
    const [months, setMonths] = useState<{ label: string; plan: PaperPlan }[]>([]);
    const [legacy, setLegacy] = useState<PaperPlan | null>(null);
    const [live, setLive] = useState<LiveStatus>('connecting');

    const [view, setView] = useState<View>('all');
    const [q, setQ] = useState('');
    const [adding, setAdding] = useState(false);
    /** Stock taking for one kind at a time: boxes or paper. */
    const [counting, setCounting] = useState<StockKind | null>(null);
    /** Paper: in / out of stock. Other materials: a category (raw material type). */
    const [sub, setSub] = useState<string>('all');
    const [sort, setSort] = useState(loadSort);
    const [customer, setCustomer] = useState<string>(ALL_CUSTOMERS);
    const [perPage, setPerPage] = useState<number>(() => {
        try { const v = Number(localStorage.getItem(PER_PAGE_KEY)); return [10, 25, 50, 100, 0].includes(v) && localStorage.getItem(PER_PAGE_KEY) !== null ? v : 25; } catch { return 25; }
    });
    const [pageState, setPageState] = useState({ key: '', page: 1 });
    const changePerPage = (v: number) => {
        setPerPage(v);
        try { localStorage.setItem(PER_PAGE_KEY, String(v)); } catch { /* storage blocked */ }
    };
    const changeSort = (next: Partial<typeof sort>) => {
        const s2 = { ...sort, ...next };
        setSort(s2);
        try { localStorage.setItem(SORT_KEY, JSON.stringify(s2)); } catch { /* storage blocked */ }
    };
    const [counts, setCounts] = useState<Record<string, string>>({});
    const [countDay, setCountDay] = useState(new Date());
    const [countNote, setCountNote] = useState('');
    const [reportOpen, setReportOpen] = useState(false);
    const [historyId, setHistoryId] = useState<string | null>(null);

    const canEdit = hasPermission('purchaseOrders', 'edit');
    const canDelete = hasPermission('purchaseOrders', 'delete');

    useEffect(() => {
        const unsubs = [
            onStockEntriesUpdate(setEntries, setLive),
            onStockItemsUpdate(setItems),
            onProductsUpdate(setProducts),
            onRawMaterialsUpdate(list => setMaterials(list.filter(m => inScope(m.ownership)))),
            onPlanMonthsUpdate(ms => setMonths(ms.map(m => ({ label: `Paper Planning, ${monthLabel(m.month)}`, plan: m.plan })))),
        ];
        getLegacyPlan().then(setLegacy);
        return () => unsubs.forEach(u => u());
    }, [inScope]);

    const rows: StockRow[] = useMemo(() => {
        if (!entries) return [];
        const balances = balancesByItem(entries);
        const itemById = new Map(items.map(i => [i.id, i]));
        const ids = new Set([...items.map(i => i.id), ...balances.keys()]);
        return Array.from(ids)
            .map(id => {
                const [k, ...rest] = id.split(':');
                const kind = k as StockKind;
                const itemKey = rest.join(':');
                const b = balances.get(id);
                const it = itemById.get(id);
                const d = describeItem(kind, itemKey, products, materials);
                const onHand = b?.onHand ?? 0;
                return {
                    id, kind, itemKey, name: d.name, spec: d.spec, customer: d.customer, onHand,
                    unit: kind === 'material' ? (d.unit || 'unit') : unitFor(kind), category: d.category || '',
                    status: statusOf(onHand, it?.minLevel), minLevel: it?.minLevel ?? null,
                    lastCount: b?.lastCount, receivedSince: b?.receivedSince ?? 0, tracked: !!it, archived: !!it?.archived,
                    order: typeof it?.order === 'number' ? it.order : null,
                };
            });
    }, [entries, items, products, materials]);

    const active = rows.filter(r => !r.archived);
    const hidden = rows.filter(r => r.archived);
    const boxes = active.filter(r => r.kind === 'box');
    const papers = active.filter(r => r.kind === 'paper');
    const others = active.filter(r => r.kind === 'material');
    const attention = active.filter(r => r.status !== 'ok');
    const lastCountAt = active.map(r => r.lastCount?.date || '').sort().pop();

    // Paper stock taking lists every paper reel in Raw Materials, so a reel can
    // be counted without adding it first (counting it adds it to the list).
    const paperCandidates: StockRow[] = useMemo(() => {
        const have = new Set(rows.map(r => r.id));
        const seen = new Set<string>();
        return materials.flatMap(m => {
            const key = rawMaterialPaperKey(m);
            const id = key ? `paper:${key}` : '';
            if (!key || have.has(id) || seen.has(id)) return [];
            seen.add(id);
            const d = describeItem('paper', key, products, materials);
            return [{
                id, kind: 'paper' as const, itemKey: key, name: d.name, spec: d.spec, customer: '', onHand: 0, unit: 'kg', category: '',
                status: 'out' as const, minLevel: null, receivedSince: 0, tracked: false, archived: false, order: null,
            }];
        });
    }, [rows, materials, products]);
    // Same for gum, ink/colour, stitching wire, strapping... (other raw materials).
    const materialCandidates: StockRow[] = useMemo(() => {
        const have = new Set(rows.map(r => r.id));
        return materials.filter(isOtherMaterial).flatMap(m => {
            const id = `material:${m.id}`;
            if (have.has(id)) return [];
            return [{
                id, kind: 'material' as const, itemKey: m.id, name: m.name, spec: m.type, customer: '', onHand: 0,
                unit: unitFor('material', m), category: m.type || 'Other',
                status: 'out' as const, minLevel: null, receivedSince: 0, tracked: false, archived: false, order: null,
            }];
        });
    }, [rows, materials]);

    const customers = Array.from(new Set(boxes.map(r => r.customer).filter(Boolean))).sort();
    const term = q.trim().toLowerCase();
    const shownView: View = counting || view;
    const countable = counting === 'paper' ? [...papers, ...paperCandidates]
        : counting === 'material' ? [...others, ...materialCandidates]
        : counting === 'box' ? boxes : [];
    const kindList = counting ? countable
        : shownView === 'hidden' ? hidden : shownView === 'box' ? boxes : shownView === 'paper' ? papers
        : shownView === 'material' ? others : shownView === 'attention' ? attention : active;
    // Sub-tabs: paper by in / out of stock, other materials by category.
    const categories = Array.from(new Set(kindList.filter(r => r.kind === 'material').map(r => r.category || 'Other'))).sort();
    const subOk = (r: StockRow) => {
        if (shownView === 'paper') return sub === 'in' ? r.onHand > 0 : sub === 'out' ? r.onHand <= 0 : true;
        if (shownView === 'material') return sub === 'all' || (r.category || 'Other') === sub;
        return true;
    };
    const base = kindList.filter(subOk);
    /** Company (customer) filter: only that customer's boxes. Paper has no customer, so it is left out. */
    const byCustomer = (r: StockRow) => customer === ALL_CUSTOMERS || shownView === 'paper' || shownView === 'material'
        || (r.kind === 'box' && (customer === NO_CUSTOMER ? !r.customer : r.customer === customer));
    const compare = (a: StockRow, b: StockRow) => {
        const byName = a.name.localeCompare(b.name, undefined, { numeric: true });
        let c = 0;
        if (sort.key === 'customer') c = (a.customer || '\uffff').localeCompare(b.customer || '\uffff') || byName;
        else if (sort.key === 'stock') c = a.onHand - b.onHand || byName;
        else if (sort.key === 'custom') c = (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || byName;
        else c = byName;
        return sort.desc && sort.key !== 'custom' ? -c : c;
    };
    // Boxes before paper in the mixed views, each sorted as chosen.
    const visible = base
        .filter(r => byCustomer(r) && (!term || `${r.name} ${r.spec} ${r.customer}`.toLowerCase().includes(term)))
        .sort((a, b) => a.kind.localeCompare(b.kind) || compare(a, b));

    // Pages: back to page 1 whenever what is listed changes.
    const listKey = `${shownView}|${sub}|${customer}|${term}|${sort.key}|${sort.desc}|${perPage}`;
    const pageCount = perPage > 0 ? Math.max(1, Math.ceil(visible.length / perPage)) : 1;
    const page = Math.min(pageState.key === listKey ? pageState.page : 1, pageCount);
    const goPage = (p: number) => setPageState({ key: listKey, page: Math.min(Math.max(1, p), pageCount) });
    const pageRows = perPage > 0 ? visible.slice((page - 1) * perPage, page * perPage) : visible;

    /** Custom order: move an item one place up/down among the items shown. */
    const move = (r: StockRow, dir: -1 | 1) => {
        const list = visible.filter(x => x.kind === r.kind);
        const i = list.findIndex(x => x.id === r.id);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= list.length) return;
        const next = [...list];
        [next[i], next[j]] = [next[j], next[i]];
        addStockEntries([], next.map((x, idx) => ({ kind: x.kind, itemKey: x.itemKey, name: x.name, order: (idx + 1) * 10 }))
            .filter((x, idx) => next[idx].order !== x.order));
    };

    // Stock taking: type the new figures straight into the table.
    const filled = countable.filter(r => (counts[r.id] ?? '').trim() !== '' && !isNaN(parseFloat(counts[r.id])));
    const saveCounts = () => {
        if (!filled.length || !user) return;
        const date = atDay(countDay);
        const now = new Date().toISOString();
        addStockEntries(filled.map(r => ({
            kind: r.kind, itemKey: r.itemKey, itemName: r.name, type: 'count' as const,
            qty: Math.max(0, parseFloat(counts[r.id])), previous: r.onHand, unit: r.unit,
            date, note: countNote.trim() || undefined, createdBy: user.username, createdAt: now,
        })), filled.filter(r => !r.tracked).map(r => ({ kind: r.kind, itemKey: r.itemKey, name: r.name })));
        toast({ title: `Stock updated for ${filled.length} item(s)` });
        setCounts({}); setCountNote(''); setCounting(null);
    };
    const cancelCounts = () => {
        if (filled.length && !window.confirm(`Discard ${filled.length} typed count(s)?`)) return;
        setCounts({}); setCounting(null);
    };
    const startCount = (k: StockKind) => {
        if (counting && counting !== k && filled.length && !window.confirm(`Discard ${filled.length} typed count(s)?`)) return;
        setCounts({}); setCounting(k); setAdding(false); setSub(k === 'paper' ? 'in' : 'all');
    };

    // Opening stock: offered once, while Stock Management is empty.
    const sources = [...months, ...(legacy ? [{ label: 'Paper Planning, earlier sheet', plan: legacy }] : [])];
    const opening = sources.map(s => ({ ...s, lines: openingFromPlan(s.plan) })).find(s => s.lines.length > 0);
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

    const setArchived = (r: StockRow, archived: boolean) => {
        updateStockItem({ kind: r.kind, itemKey: r.itemKey, name: r.name, archived });
        toast({ title: archived ? `${r.name} hidden` : `${r.name} is back in the list`, description: archived ? 'Find it under the Hidden tab; its history is kept.' : undefined });
    };

    if (entries === null) {
        return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
    }

    const kpis = [
        { label: 'Finished goods', value: qtyText(boxes.reduce((t, r) => t + r.onHand, 0), 'pcs'), sub: `${boxes.length} products`, icon: Boxes, tone: '', go: 'box' as View },
        { label: 'Paper', value: qtyText(papers.reduce((t, r) => t + r.onHand, 0), 'kg'), sub: `${papers.length} reels`, icon: Layers, tone: '', go: 'paper' as View },
        { label: 'Other materials', value: String(others.length), sub: 'gum, ink, wire, strapping…', icon: Package, tone: '', go: 'material' as View },
        { label: 'Low stock', value: String(active.filter(r => r.status === 'low').length), sub: 'at or below min. level', icon: TriangleAlert, tone: 'text-amber-600', go: 'attention' as View },
        { label: 'Out of stock', value: String(active.filter(r => r.status === 'out').length), sub: 'nothing on hand', icon: TriangleAlert, tone: 'text-red-600', go: 'attention' as View },
        { label: 'Last count', value: lastCountAt ? dateText(lastCountAt).split(' (')[0] : '—', sub: 'most recent update', icon: ClipboardCheck, tone: '', go: 'all' as View },
    ];
    const cols = counting ? 7 : 6;

    return (
        <div className="flex flex-col gap-5 pb-24">
            <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight">Stock Management</h1>
                    <p className="text-sm text-muted-foreground">Finished goods and paper on hand. Your latest count is the balance; paper from delivered POs is added until the next count.</p>
                    <div className="mt-1"><LiveBadge status={live} /></div>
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

            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                {kpis.map(k => (
                    <button key={k.label} type="button" onClick={() => { setView(k.go); setSub('all'); }} className="text-left">
                        <Card className="h-full transition hover:shadow-md"><CardContent className="p-3">
                            <div className="flex items-center justify-between text-[0.625rem] uppercase tracking-wide text-muted-foreground">{k.label}<k.icon className={cn('h-4 w-4', k.tone)} /></div>
                            <div className={cn('text-lg font-bold font-mono', k.tone)}>{k.value}</div>
                            <div className="text-[0.625rem] text-muted-foreground">{k.sub}</div>
                        </CardContent></Card>
                    </button>
                ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
                {canEdit && (
                    <>
                        <Button variant={counting === 'box' ? 'default' : 'outline'} onClick={() => startCount('box')}>
                            <Boxes className="mr-2 h-4 w-4" />Box stock taking
                        </Button>
                        <Button variant={counting === 'paper' ? 'default' : 'outline'} onClick={() => startCount('paper')}>
                            <Layers className="mr-2 h-4 w-4" />Paper stock taking
                        </Button>
                        <Button variant={counting === 'material' ? 'default' : 'outline'} onClick={() => startCount('material')}>
                            <Package className="mr-2 h-4 w-4" />Other materials stock taking
                        </Button>
                        <Button variant={adding ? 'secondary' : 'outline'} onClick={() => { setAdding(x => !x); }} disabled={!!counting}>
                            <PackagePlus className="mr-2 h-4 w-4" />Add items
                        </Button>
                    </>
                )}
                <Button variant="outline" onClick={() => setReportOpen(true)} disabled={active.length === 0}><FileText className="mr-2 h-4 w-4" />Report</Button>
                <Button variant="outline" asChild><Link href="/purchase-orders/planning">Paper Planning</Link></Button>
            </div>

            {adding && (
                <AddItemsPanel products={products} materials={materials} username={user?.username || ''} onClose={() => setAdding(false)}
                    tracked={new Set(rows.filter(r => !r.archived).map(r => r.id))} />
            )}

            {counting && (
                <Card className="border-primary/40">
                    <CardContent className="flex flex-col gap-3 p-3 sm:flex-row sm:items-end">
                        <div className="flex-1 text-sm">
                            <div className="font-semibold">{counting === 'box' ? 'Box stock taking' : counting === 'paper' ? 'Paper stock taking' : 'Other materials stock taking'}</div>
                            <div className="text-xs text-muted-foreground">Type what is on hand in the <b>Counted now</b> column ({counting === 'box' ? 'pcs' : counting === 'paper' ? 'kg' : 'in each material’s own unit'}) for the items you checked; leave the rest blank. Each count becomes the balance and keeps the previous figure in the history.</div>
                        </div>
                        <div className="space-y-1"><Label className="text-xs">Counted on</Label><div><DatePick value={countDay} onChange={setCountDay} /></div></div>
                        <div className="space-y-1 sm:w-56"><Label className="text-xs">Note (optional)</Label><Input value={countNote} onChange={e => setCountNote(e.target.value)} placeholder="e.g. Month-end count" className="h-9" /></div>
                    </CardContent>
                </Card>
            )}

            <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                {counting ? <div className="text-sm font-medium">{counting === 'box' ? `Finished goods (${boxes.length})` : counting === 'paper' ? 'Paper reels' : 'Other raw materials'}</div> : <Tabs value={view} onValueChange={v => { setView(v as View); setSub('all'); }}>
                    <TabsList className="flex-wrap h-auto">
                        <TabsTrigger value="all">All ({active.length})</TabsTrigger>
                        <TabsTrigger value="box">Finished goods ({boxes.length})</TabsTrigger>
                        <TabsTrigger value="paper">Paper ({papers.length})</TabsTrigger>
                        <TabsTrigger value="material">Other materials ({others.length})</TabsTrigger>
                        <TabsTrigger value="attention">Low / out ({attention.length})</TabsTrigger>
                        <TabsTrigger value="hidden">Hidden ({hidden.length})</TabsTrigger>
                    </TabsList>
                </Tabs>}
                <div className="flex flex-wrap items-center gap-2">
                    {customers.length > 0 && shownView !== 'paper' && shownView !== 'material' && (
                        <Select value={customer} onValueChange={setCustomer}>
                            <SelectTrigger className={cn('h-9 w-52 text-xs', customer !== ALL_CUSTOMERS && 'border-primary')}><SelectValue /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value={ALL_CUSTOMERS} className="text-xs">All companies</SelectItem>
                                {customers.map(c => <SelectItem key={c} value={c} className="text-xs">{c}</SelectItem>)}
                                <SelectItem value={NO_CUSTOMER} className="text-xs">No company set</SelectItem>
                            </SelectContent>
                        </Select>
                    )}
                    <Select value={sort.key} onValueChange={v => changeSort({ key: v as SortKey })}>
                        <SelectTrigger className="h-9 w-48 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="name" className="text-xs">Sort: Product name</SelectItem>
                            <SelectItem value="customer" className="text-xs">Sort: Customer, then product</SelectItem>
                            <SelectItem value="stock" className="text-xs">Sort: Stock on hand</SelectItem>
                            <SelectItem value="custom" className="text-xs">Sort: My order (move ↑↓)</SelectItem>
                        </SelectContent>
                    </Select>
                    {sort.key !== 'custom' && (
                        <Button variant="outline" size="icon" className="h-9 w-9" onClick={() => changeSort({ desc: !sort.desc })}
                            title={sort.desc ? 'Descending (Z→A / high→low): click for ascending' : 'Ascending (A→Z / low→high): click for descending'}>
                            {sort.desc ? <ArrowDown className="h-4 w-4" /> : <ArrowUp className="h-4 w-4" />}
                        </Button>
                    )}
                    <div className="relative">
                        <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search item, size, GSM, customer" className="h-9 w-full pl-8 md:w-64" />
                    </div>
                </div>
            </div>

            {(shownView === 'paper' || shownView === 'material') && (
                <Tabs value={sub} onValueChange={setSub}>
                    <TabsList className="flex-wrap h-auto">
                        {shownView === 'paper' ? (
                            <>
                                <TabsTrigger value="in">In stock ({kindList.filter(r => r.onHand > 0).length})</TabsTrigger>
                                <TabsTrigger value="out">Out of stock ({kindList.filter(r => r.onHand <= 0).length})</TabsTrigger>
                                <TabsTrigger value="all">All ({kindList.length})</TabsTrigger>
                            </>
                        ) : (
                            <>
                                <TabsTrigger value="all">All ({kindList.length})</TabsTrigger>
                                {categories.map(c => (
                                    <TabsTrigger key={c} value={c}>{c} ({kindList.filter(r => (r.category || 'Other') === c).length})</TabsTrigger>
                                ))}
                            </>
                        )}
                    </TabsList>
                </Tabs>
            )}

            {view === 'hidden' && (
                <p className="text-xs text-muted-foreground">Hidden items are left out of the list, counts and reports. Their stock and history are kept; <b>Unhide</b> brings one back.</p>
            )}

            <div className="max-h-[65vh] overflow-auto rounded-md border [&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10 [&_thead_th]:bg-muted">
                <Table className="min-w-[860px]">
                    <TableHeader>
                        <TableRow>
                            <TableHead>Item</TableHead>
                            <TableHead className="text-right">On hand</TableHead>
                            {counting && <TableHead className="text-right w-44">Counted now</TableHead>}
                            <TableHead>Status</TableHead>
                            <TableHead>Last counted</TableHead>
                            <TableHead className="text-right" title="At or below this quantity the item shows as Low">Min. level</TableHead>
                            <TableHead className="w-32" />
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {visible.length === 0 && (
                            <TableRow><TableCell colSpan={cols} className="py-12 text-center text-muted-foreground">
                                {counting === 'paper' ? 'No paper reels yet. Add paper reels in Raw Materials (type Kraft or Virgin Paper, with size and GSM).'
                                    : counting === 'box' ? 'No finished goods yet. Use “Add items” to add products first.'
                                    : view === 'hidden' ? 'No hidden items.' : active.length === 0 ? 'No stock items yet. Use “Add items” (or import your opening stock above).' : 'Nothing matches.'}
                            </TableCell></TableRow>
                        )}
                        {pageRows.map(r => {
                            const raw = counts[r.id] ?? '';
                            const v = parseFloat(raw);
                            const change = raw.trim() !== '' && !isNaN(v) ? v - r.onHand : null;
                            return (
                                <Fragment key={r.id}>
                                    <TableRow className={cn(r.archived && 'opacity-70', historyId === r.id && 'border-b-0')}>
                                        <TableCell className="max-w-[340px]">
                                            <div className="flex items-center gap-2">
                                                <Badge variant="outline" className="shrink-0 text-[0.625rem]">{r.kind === 'box' ? 'Box' : r.kind === 'paper' ? 'Paper' : r.category || 'Material'}</Badge>
                                                <span className="truncate font-medium" title={r.name}>{r.name}</span>
                                            </div>
                                            <div className="truncate text-[0.625rem] text-muted-foreground">{[r.spec, r.customer].filter(Boolean).join(' · ')}</div>
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <div className="font-mono text-sm font-bold whitespace-nowrap">{qtyText(r.onHand, r.unit)}</div>
                                            {r.receivedSince > 0 && <div className="text-[0.625rem] text-blue-600 whitespace-nowrap" title="Added from delivered POs since the last count; your next count confirms it">incl. +{qtyText(r.receivedSince, r.unit)} received</div>}
                                        </TableCell>
                                        {counting && (
                                            <TableCell className="text-right">
                                                {r.kind === counting && <Input type="number" inputMode="decimal" min={0} value={raw} placeholder={r.unit}
                                                    onChange={e => setCounts(c => ({ ...c, [r.id]: e.target.value }))}
                                                    className={cn('ml-auto h-8 w-32', NUM, raw && 'border-primary')} />}
                                                {change !== null && (
                                                    <div className={cn('text-[0.625rem] font-mono', change < 0 ? 'text-red-600' : change > 0 ? 'text-emerald-600' : 'text-muted-foreground')}>
                                                        {change > 0 ? '+' : ''}{qtyText(change, r.unit)}
                                                    </div>
                                                )}
                                            </TableCell>
                                        )}
                                        <TableCell><span className={cn('rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', STATUS_STYLE[r.status])}>{STATUS_TEXT[r.status]}</span></TableCell>
                                        <TableCell className="text-xs whitespace-nowrap">
                                            {r.lastCount ? <>{dateText(r.lastCount.date).split(' (')[0]}<div className="text-[0.625rem] text-muted-foreground">{qtyText(r.lastCount.qty, r.unit)}</div></> : <span className="text-muted-foreground">Not counted yet</span>}
                                        </TableCell>
                                        <TableCell className="text-right"><MinLevelInput key={`${r.id}-${r.minLevel}`} row={r} disabled={!canEdit} /></TableCell>
                                        <TableCell className="text-right whitespace-nowrap">
                                            {sort.key === 'custom' && canEdit && !counting && !r.archived && (
                                                <>
                                                    <Button variant="ghost" size="icon" className="h-8 w-8" title="Move up" onClick={() => move(r, -1)}><ArrowUp className="h-4 w-4" /></Button>
                                                    <Button variant="ghost" size="icon" className="h-8 w-8" title="Move down" onClick={() => move(r, 1)}><ArrowDown className="h-4 w-4" /></Button>
                                                </>
                                            )}
                                            <Button variant={historyId === r.id ? 'secondary' : 'ghost'} size="icon" className="h-8 w-8" title="History"
                                                onClick={() => setHistoryId(h => (h === r.id ? null : r.id))}><History className="h-4 w-4" /></Button>
                                            {canEdit && !counting && (r.archived
                                                ? <Button variant="ghost" size="sm" className="h-8" onClick={() => setArchived(r, false)}><Eye className="mr-1 h-4 w-4" />Unhide</Button>
                                                : <Button variant="ghost" size="icon" className="h-8 w-8" title="Hide from the list (find it under Hidden)" onClick={() => setArchived(r, true)}><EyeOff className="h-4 w-4" /></Button>)}
                                        </TableCell>
                                    </TableRow>
                                    {historyId === r.id && (
                                        <TableRow>
                                            <TableCell colSpan={cols} className="pt-0">
                                                <HistoryPanel row={r} entries={entries} canDelete={canDelete} onClose={() => setHistoryId(null)} />
                                            </TableCell>
                                        </TableRow>
                                    )}
                                </Fragment>
                            );
                        })}
                    </TableBody>
                </Table>
            </div>

            <div className="flex flex-col gap-2 text-xs sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">Show</span>
                    <Select value={String(perPage)} onValueChange={v => changePerPage(Number(v))}>
                        <SelectTrigger className="h-8 w-24 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                            {[10, 25, 50, 100].map(n => <SelectItem key={n} value={String(n)} className="text-xs">{n}</SelectItem>)}
                            <SelectItem value="0" className="text-xs">All</SelectItem>
                        </SelectContent>
                    </Select>
                    <span className="text-muted-foreground">
                        {visible.length === 0 ? 'No items' : perPage > 0
                            ? `${(page - 1) * perPage + 1}–${Math.min(page * perPage, visible.length)} of ${visible.length}`
                            : `All ${visible.length}`}
                        {customer !== ALL_CUSTOMERS && shownView !== 'paper' && shownView !== 'material' ? ` · ${customer === NO_CUSTOMER ? 'no company set' : customer}` : ''}
                    </span>
                </div>
                {perPage > 0 && pageCount > 1 && (
                    <div className="flex items-center gap-1">
                        <Button variant="outline" size="sm" className="h-8" onClick={() => goPage(1)} disabled={page === 1}>First</Button>
                        <Button variant="outline" size="sm" className="h-8" onClick={() => goPage(page - 1)} disabled={page === 1}>Prev</Button>
                        <span className="px-2">Page {page} of {pageCount}</span>
                        <Button variant="outline" size="sm" className="h-8" onClick={() => goPage(page + 1)} disabled={page === pageCount}>Next</Button>
                        <Button variant="outline" size="sm" className="h-8" onClick={() => goPage(pageCount)} disabled={page === pageCount}>Last</Button>
                    </div>
                )}
            </div>

            {counting && (
                <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 p-3 backdrop-blur">
                    <div className="mx-auto flex max-w-6xl items-center justify-between gap-2">
                        <span className="text-sm">{filled.length ? `${filled.length} item(s) counted` : 'Type counts in the table'}</span>
                        <div className="flex gap-2">
                            <Button variant="ghost" onClick={cancelCounts}>Cancel</Button>
                            <Button onClick={saveCounts} disabled={!filled.length}>Save {filled.length || ''} count(s)</Button>
                        </div>
                    </div>
                </div>
            )}

            {reportOpen && <StockReportDialog open={reportOpen} onOpenChange={setReportOpen} rows={active} />}
        </div>
    );
}
