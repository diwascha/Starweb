'use client';

import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { CalendarIcon, Loader2, Search, Trash2 } from 'lucide-react';
import type { Product, RawMaterial } from '@/lib/types';
import {
    historyOf, stockItemId, unitFor, type StockEntry, type StockItem, type StockKind,
} from '@/lib/stock';
import { rawMaterialPaperKey } from '@/lib/paper-planning';
import { addStockEntries, deleteStockEntry } from '@/services/stock-service';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DualCalendar } from '@/components/ui/dual-calendar';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import { cn, toNepaliDate } from '@/lib/utils';

/** One row of the stock list, as the page computes it. */
export interface StockRow {
    id: string;
    kind: StockKind;
    itemKey: string;
    name: string;
    spec: string;
    customer: string;
    onHand: number;
    unit: 'pcs' | 'kg';
    status: 'ok' | 'low' | 'out';
    minLevel: number | null;
    lastCount?: { date: string; qty: number };
    receivedSince: number;
    tracked: boolean;
}

export const qtyText = (n: number, unit: 'pcs' | 'kg') =>
    `${n.toLocaleString('en-IN', { maximumFractionDigits: unit === 'kg' ? 2 : 0 })} ${unit}`;

export const dateText = (iso?: string) => (iso ? `${toNepaliDate(iso)} BS (${iso.slice(0, 10)})` : '—');

/** The moment an entry dated `day` is recorded at: that day, at the current time. */
const atDay = (day: Date) => {
    const now = new Date();
    const d = new Date(day);
    d.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
    return d.toISOString();
};

function DatePick({ value, onChange }: { value: Date; onChange: (d: Date) => void }) {
    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button variant="outline" className="h-9 justify-start font-normal">
                    <CalendarIcon className="mr-2 h-4 w-4" />{toNepaliDate(value.toISOString())} BS ({format(value, 'PP')})
                </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
                <DualCalendar selected={value} onSelect={d => d && onChange(d)} />
            </PopoverContent>
        </Popover>
    );
}

// --- Update stock (count sheet) ---------------------------------------------

export function CountSheetDialog({ open, onOpenChange, rows, username, initialKind }: {
    open: boolean; onOpenChange: (v: boolean) => void; rows: StockRow[]; username: string; initialKind: 'all' | StockKind;
}) {
    const { toast } = useToast();
    const [kind, setKind] = useState<'all' | StockKind>(initialKind);
    const [q, setQ] = useState('');
    const [day, setDay] = useState(new Date());
    const [note, setNote] = useState('');
    const [counts, setCounts] = useState<Record<string, string>>({});

    const term = q.trim().toLowerCase();
    const visible = rows.filter(r => (kind === 'all' || r.kind === kind) && (!term || `${r.name} ${r.spec} ${r.customer}`.toLowerCase().includes(term)));
    const filled = rows.filter(r => (counts[r.id] ?? '').trim() !== '' && !isNaN(parseFloat(counts[r.id])));

    const save = () => {
        if (!filled.length) return;
        const date = atDay(day);
        const now = new Date().toISOString();
        addStockEntries(
            filled.map(r => ({
                kind: r.kind, itemKey: r.itemKey, itemName: r.name, type: 'count' as const,
                qty: Math.max(0, parseFloat(counts[r.id])), previous: r.onHand, unit: r.unit,
                date, note: note.trim() || undefined, createdBy: username, createdAt: now,
            })),
            filled.filter(r => !r.tracked).map(r => ({ kind: r.kind, itemKey: r.itemKey, name: r.name })),
        );
        toast({ title: `Stock updated for ${filled.length} item(s)` });
        setCounts({});
        setNote('');
        onOpenChange(false);
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Update stock</DialogTitle>
                    <DialogDescription>Type what is on hand now for the items you checked. Leave the rest blank. The count becomes the stock balance; the previous figure stays in the history.</DialogDescription>
                </DialogHeader>
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
                    <div className="space-y-1"><Label className="text-xs">Counted on</Label><div><DatePick value={day} onChange={setDay} /></div></div>
                    <Tabs value={kind} onValueChange={v => setKind(v as 'all' | StockKind)}>
                        <TabsList><TabsTrigger value="all">All</TabsTrigger><TabsTrigger value="box">Finished goods</TabsTrigger><TabsTrigger value="paper">Paper</TabsTrigger></TabsList>
                    </Tabs>
                    <div className="relative sm:ml-auto">
                        <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search" className="h-9 w-56 pl-8" />
                    </div>
                </div>
                <div className="max-h-[50vh] overflow-auto rounded-md border [&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:bg-muted">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Item</TableHead>
                                <TableHead className="text-right">Current</TableHead>
                                <TableHead className="text-right w-40">Counted now</TableHead>
                                <TableHead className="text-right">Change</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {visible.length === 0 && <TableRow><TableCell colSpan={4} className="py-8 text-center text-muted-foreground">No items. Use “Add items” first.</TableCell></TableRow>}
                            {visible.map(r => {
                                const raw = counts[r.id] ?? '';
                                const v = parseFloat(raw);
                                const change = raw.trim() !== '' && !isNaN(v) ? v - r.onHand : null;
                                return (
                                    <TableRow key={r.id}>
                                        <TableCell>
                                            <div className="font-medium text-sm">{r.name}</div>
                                            <div className="text-[0.625rem] text-muted-foreground">{r.spec}</div>
                                        </TableCell>
                                        <TableCell className="text-right font-mono text-xs whitespace-nowrap">{qtyText(r.onHand, r.unit)}</TableCell>
                                        <TableCell className="text-right">
                                            <Input type="number" inputMode="decimal" min={0} value={raw} placeholder={r.unit}
                                                onChange={e => setCounts(c => ({ ...c, [r.id]: e.target.value }))}
                                                className="ml-auto h-8 w-32 text-right font-mono text-xs [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
                                        </TableCell>
                                        <TableCell className={cn('text-right font-mono text-xs whitespace-nowrap', change !== null && change < 0 ? 'text-red-600' : change ? 'text-emerald-600' : 'text-muted-foreground')}>
                                            {change === null ? '' : `${change > 0 ? '+' : ''}${qtyText(change, r.unit)}`}
                                        </TableCell>
                                    </TableRow>
                                );
                            })}
                        </TableBody>
                    </Table>
                </div>
                <div className="space-y-1">
                    <Label className="text-xs">Note (optional, saved with each count)</Label>
                    <Textarea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Month-end count" className="text-sm" />
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
                    <Button onClick={save} disabled={!filled.length}>Save {filled.length ? `${filled.length} count(s)` : ''}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

// --- Add items ---------------------------------------------------------------

export function AddItemsDialog({ open, onOpenChange, products, materials, tracked, username }: {
    open: boolean; onOpenChange: (v: boolean) => void; products: Product[]; materials: RawMaterial[];
    tracked: Set<string>; username: string;
}) {
    const { toast } = useToast();
    const [kind, setKind] = useState<StockKind>('box');
    const [q, setQ] = useState('');
    const [picked, setPicked] = useState<Record<string, string>>({}); // id -> opening qty ('' = none)
    const [day, setDay] = useState(new Date());

    const options = useMemo(() => {
        const list = kind === 'box'
            ? products.map(p => ({ id: stockItemId('box', p.id), itemKey: p.id, name: p.name, spec: [p.specification?.dimension, p.partyName].filter(Boolean).join(' · ') }))
            : materials.flatMap(m => {
                const key = rawMaterialPaperKey(m);
                return key ? [{ id: stockItemId('paper', key), itemKey: key, name: m.name, spec: `${m.size}" · ${m.gsm} gsm${m.bf ? ` · ${m.bf}` : ''}` }] : [];
            });
        const seen = new Set<string>();
        return list.filter(o => !tracked.has(o.id) && !seen.has(o.id) && seen.add(o.id)).sort((a, b) => a.name.localeCompare(b.name));
    }, [kind, products, materials, tracked]);

    const term = q.trim().toLowerCase();
    const visible = options.filter(o => !term || `${o.name} ${o.spec}`.toLowerCase().includes(term));
    const chosen = Object.keys(picked);

    const save = () => {
        const all = [...options];
        const sel = all.filter(o => chosen.includes(o.id));
        if (!sel.length) return;
        const now = new Date().toISOString();
        const date = atDay(day);
        addStockEntries(
            sel.filter(o => (picked[o.id] ?? '').trim() !== '' && !isNaN(parseFloat(picked[o.id]))).map(o => ({
                kind: o.id.startsWith('box:') ? 'box' as const : 'paper' as const, itemKey: o.itemKey, itemName: o.name, type: 'opening' as const,
                qty: Math.max(0, parseFloat(picked[o.id])), previous: 0, unit: unitFor(o.id.startsWith('box:') ? 'box' : 'paper'),
                date, createdBy: username, createdAt: now,
            })),
            sel.map(o => ({ kind: o.id.startsWith('box:') ? 'box' as const : 'paper' as const, itemKey: o.itemKey, name: o.name, archived: false })),
        );
        toast({ title: `${sel.length} item(s) added to Stock Management` });
        setPicked({});
        onOpenChange(false);
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Add items to stock</DialogTitle>
                    <DialogDescription>Tick the boxes or paper reels to track. Type the quantity on hand now, or leave it blank and count later.</DialogDescription>
                </DialogHeader>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <Tabs value={kind} onValueChange={v => { setKind(v as StockKind); setQ(''); }}>
                        <TabsList><TabsTrigger value="box">Finished goods (products)</TabsTrigger><TabsTrigger value="paper">Paper (raw materials)</TabsTrigger></TabsList>
                    </Tabs>
                    <div className="space-y-1 sm:ml-auto"><Label className="text-xs">Stock as of</Label><div><DatePick value={day} onChange={setDay} /></div></div>
                </div>
                <div className="relative">
                    <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input value={q} onChange={e => setQ(e.target.value)} placeholder={kind === 'box' ? 'Search product or customer' : 'Search reel size, GSM or name'} className="h-9 pl-8" />
                </div>
                <div className="max-h-[48vh] overflow-auto rounded-md border">
                    <Table>
                        <TableBody>
                            {visible.length === 0 && <TableRow><TableCell className="py-8 text-center text-muted-foreground">{kind === 'paper' ? 'No paper raw materials left to add. Add reels in Raw Materials.' : 'All products are already tracked.'}</TableCell></TableRow>}
                            {visible.map(o => {
                                const on = o.id in picked;
                                return (
                                    <TableRow key={o.id}>
                                        <TableCell className="w-8">
                                            <Checkbox checked={on} onCheckedChange={v => setPicked(p => {
                                                const next = { ...p };
                                                if (v === true) next[o.id] = next[o.id] ?? ''; else delete next[o.id];
                                                return next;
                                            })} />
                                        </TableCell>
                                        <TableCell>
                                            <div className="text-sm font-medium">{o.name}</div>
                                            <div className="text-[0.625rem] text-muted-foreground">{o.spec}</div>
                                        </TableCell>
                                        <TableCell className="text-right">
                                            {on && (
                                                <Input type="number" min={0} inputMode="decimal" value={picked[o.id]} placeholder={`On hand (${kind === 'box' ? 'pcs' : 'kg'})`}
                                                    onChange={e => setPicked(p => ({ ...p, [o.id]: e.target.value }))}
                                                    className="ml-auto h-8 w-40 text-right text-xs [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
                                            )}
                                        </TableCell>
                                    </TableRow>
                                );
                            })}
                        </TableBody>
                    </Table>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
                    <Button onClick={save} disabled={!chosen.length}>Add {chosen.length || ''} item(s)</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

// --- History -------------------------------------------------------------------

const TYPE_TEXT: Record<StockEntry['type'], string> = { count: 'Stock count', opening: 'Opening stock', received: 'Received' };

export function HistorySheet({ row, entries, canDelete, onOpenChange }: {
    row: StockRow | null; entries: StockEntry[]; canDelete: boolean; onOpenChange: (v: boolean) => void;
}) {
    const [toDelete, setToDelete] = useState<StockEntry | null>(null);
    const [busy, setBusy] = useState(false);
    const rows = useMemo(() => (row ? historyOf(entries.filter(e => e.kind === row.kind && e.itemKey === row.itemKey)) : []), [row, entries]);
    return (
        <Sheet open={!!row} onOpenChange={onOpenChange}>
            <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
                <SheetHeader>
                    <SheetTitle>{row?.name}</SheetTitle>
                    <SheetDescription>{row?.spec}. On hand: <b>{row ? qtyText(row.onHand, row.unit) : ''}</b></SheetDescription>
                </SheetHeader>
                <div className="mt-4 space-y-2">
                    {rows.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No stock entries yet.</p>}
                    {rows.map(({ entry: e, before, after, change }) => (
                        <div key={e.id} className="rounded-md border p-3 text-sm">
                            <div className="flex items-start justify-between gap-2">
                                <div>
                                    <div className="font-semibold">{TYPE_TEXT[e.type]}{e.poNumber ? ` · PO ${e.poNumber}` : ''}</div>
                                    <div className="text-xs text-muted-foreground">{dateText(e.date)} · {e.createdBy}</div>
                                </div>
                                {canDelete && (
                                    <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => setToDelete(e)} aria-label="Delete entry">
                                        <Trash2 className="h-4 w-4" />
                                    </Button>
                                )}
                            </div>
                            <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-xs">
                                <div><div className="text-[0.625rem] text-muted-foreground">Before</div>{qtyText(before, e.unit)}</div>
                                <div><div className="text-[0.625rem] text-muted-foreground">{e.type === 'received' ? 'Received' : 'Counted'}</div>{qtyText(e.qty, e.unit)}</div>
                                <div className={cn(change < 0 ? 'text-red-600' : change > 0 ? 'text-emerald-600' : '')}>
                                    <div className="text-[0.625rem] text-muted-foreground">Change → after</div>{change > 0 ? '+' : ''}{qtyText(change, e.unit)} → {qtyText(after, e.unit)}
                                </div>
                            </div>
                            {e.note && <div className="mt-1 text-xs text-muted-foreground">{e.note}</div>}
                        </div>
                    ))}
                </div>
                <AlertDialog open={!!toDelete} onOpenChange={v => !v && setToDelete(null)}>
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>Delete this entry?</AlertDialogTitle>
                            <AlertDialogDescription>
                                {toDelete ? `${TYPE_TEXT[toDelete.type]} of ${qtyText(toDelete.qty, toDelete.unit)} on ${dateText(toDelete.date)}.` : ''} The balance is recalculated from the remaining entries. Only delete an entry that was a mistake.
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel>Keep</AlertDialogCancel>
                            <AlertDialogAction disabled={busy} className="bg-destructive text-destructive-foreground" onClick={() => {
                                if (!toDelete) return;
                                setBusy(true);
                                deleteStockEntry(toDelete.id);
                                setBusy(false);
                                setToDelete(null);
                            }}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Delete'}</AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            </SheetContent>
        </Sheet>
    );
}

export type { StockItem };
