'use client';

import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { CalendarIcon, Check, ChevronDown, Plus, Trash2, X } from 'lucide-react';
import type { Product, RawMaterial } from '@/lib/types';
import { historyOf, isOtherMaterial, stockItemId, unitFor, type StockEntry, type StockKind } from '@/lib/stock';
import { rawMaterialPaperKey } from '@/lib/paper-planning';
import { addStockEntries, deleteStockEntry } from '@/services/stock-service';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { DualCalendar } from '@/components/ui/dual-calendar';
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
    unit: string;
    /** Raw material type for other materials (Gum, Ink, Stitching Wire...). */
    category: string;
    status: 'ok' | 'low' | 'out';
    minLevel: number | null;
    lastCount?: { date: string; qty: number };
    receivedSince: number;
    tracked: boolean;
    archived: boolean;
    /** Position in the custom order, if set. */
    order: number | null;
}

export const qtyText = (n: number, unit: string) =>
    `${n.toLocaleString('en-IN', { maximumFractionDigits: unit === 'pcs' ? 0 : 2 })} ${unit}`;

export const dateText = (iso?: string) => (iso ? `${toNepaliDate(iso)} BS (${iso.slice(0, 10)})` : '—');

/** The moment an entry dated `day` is recorded at: that day, at the current time. */
export const atDay = (day: Date) => {
    const now = new Date();
    const d = new Date(day);
    d.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
    return d.toISOString();
};

export function DatePick({ value, onChange }: { value: Date; onChange: (d: Date) => void }) {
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

// --- Add items (inline, like the Estimate Invoice item rows) ----------------

interface Option { id: string; kind: StockKind; itemKey: string; name: string; spec: string; unit: string }
interface AddRow { id: string; itemId: string; qty: string }
const newRow = (): AddRow => ({ id: Math.random().toString(36).slice(2), itemId: '', qty: '' });

export function AddItemsPanel({ products, materials, tracked, username, onClose }: {
    products: Product[]; materials: RawMaterial[]; tracked: Set<string>; username: string; onClose: () => void;
}) {
    const { toast } = useToast();
    const [rows, setRows] = useState<AddRow[]>([newRow()]);
    const [day, setDay] = useState(new Date());

    const options = useMemo(() => {
        const boxes: Option[] = products.map(p => ({
            id: stockItemId('box', p.id), kind: 'box', itemKey: p.id, name: p.name, unit: 'pcs',
            spec: [p.specification?.dimension, p.partyName].filter(Boolean).join(' · '),
        }));
        const papers: Option[] = materials.flatMap(m => {
            const key = rawMaterialPaperKey(m);
            return key ? [{ id: stockItemId('paper', key), kind: 'paper' as const, itemKey: key, name: m.name, unit: 'kg', spec: `${m.size}" · ${m.gsm} gsm${m.bf ? ` · ${m.bf}` : ''}` }] : [];
        });
        const others: Option[] = materials.filter(isOtherMaterial).map(m => ({
            id: stockItemId('material', m.id), kind: 'material' as const, itemKey: m.id, name: m.name, unit: unitFor('material', m), spec: m.type,
        }));
        const seen = new Set<string>();
        return [...boxes, ...papers, ...others].filter(o => !tracked.has(o.id) && !seen.has(o.id) && seen.add(o.id));
    }, [products, materials, tracked]);
    const byId = useMemo(() => new Map(options.map(o => [o.id, o])), [options]);

    const update = (id: string, patch: Partial<AddRow>) => setRows(rs => rs.map(r => (r.id === id ? { ...r, ...patch } : r)));
    const ready = rows.filter(r => r.itemId && byId.has(r.itemId));

    const save = () => {
        if (!ready.length) return;
        const now = new Date().toISOString();
        const date = atDay(day);
        const withQty = ready.filter(r => r.qty.trim() !== '' && !isNaN(parseFloat(r.qty)));
        addStockEntries(
            withQty.map(r => {
                const o = byId.get(r.itemId)!;
                return {
                    kind: o.kind, itemKey: o.itemKey, itemName: o.name, type: 'opening' as const,
                    qty: Math.max(0, parseFloat(r.qty)), previous: 0, unit: o.unit, date, createdBy: username, createdAt: now,
                };
            }),
            ready.map(r => {
                const o = byId.get(r.itemId)!;
                return { kind: o.kind, itemKey: o.itemKey, name: o.name, archived: false };
            }),
        );
        toast({ title: `${ready.length} item(s) added to stock` });
        setRows([newRow()]);
        onClose();
    };

    return (
        <Card className="border-primary/40">
            <CardHeader className="flex flex-col gap-2 pb-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                    <CardTitle className="text-base">Add items to stock</CardTitle>
                    <CardDescription>Pick a product or paper reel per row. Type what is on hand now, or leave it blank and count later.</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                    <Label className="text-xs whitespace-nowrap">Stock as of</Label>
                    <DatePick value={day} onChange={setDay} />
                </div>
            </CardHeader>
            <CardContent className="space-y-2">
                {rows.map(r => {
                    const o = byId.get(r.itemId);
                    const taken = new Set(rows.filter(x => x.id !== r.id).map(x => x.itemId));
                    const choices = options.filter(x => !taken.has(x.id));
                    return (
                        <div key={r.id} className="flex flex-col gap-2 rounded-md border p-2 sm:flex-row sm:items-center sm:border-0 sm:p-0">
                            <Popover>
                                <PopoverTrigger asChild>
                                    <Button variant="outline" className="h-10 w-full justify-between text-xs font-normal sm:flex-1">
                                        <span className="flex min-w-0 items-center gap-2">
                                            {o && <Badge variant="outline" className="text-[0.625rem]">{o.kind === 'box' ? 'Box' : o.kind === 'paper' ? 'Paper' : 'Material'}</Badge>}
                                            <span className="truncate">{o ? `${o.name}${o.spec ? ` · ${o.spec}` : ''}` : 'Select product or paper reel...'}</span>
                                        </span>
                                        <ChevronDown className="h-3 w-3 shrink-0 opacity-50" />
                                    </Button>
                                </PopoverTrigger>
                                <PopoverContent className="w-[min(calc(100vw-2rem),460px)] p-0" align="start">
                                    <Command>
                                        <CommandInput placeholder="Search product, customer, reel size, GSM or material..." />
                                        <CommandList>
                                            <CommandEmpty className="py-4 text-center text-xs">Nothing found (already tracked items are not listed).</CommandEmpty>
                                            {(['box', 'paper', 'material'] as const).map(k => (
                                                <CommandGroup key={k} heading={k === 'box' ? 'Finished goods' : k === 'paper' ? 'Paper reels' : 'Other raw materials'}>
                                                    {choices.filter(x => x.kind === k).map(x => (
                                                        <CommandItem key={x.id} value={`${x.name} ${x.spec} ${x.id}`} onSelect={() => update(r.id, { itemId: x.id })} className="text-xs">
                                                            <Check className={cn('mr-2 h-3 w-3', r.itemId === x.id ? 'opacity-100' : 'opacity-0')} />
                                                            <span className="flex-1">{x.name}</span>
                                                            <span className="ml-2 text-[0.625rem] text-muted-foreground">{x.spec}</span>
                                                        </CommandItem>
                                                    ))}
                                                </CommandGroup>
                                            ))}
                                        </CommandList>
                                    </Command>
                                </PopoverContent>
                            </Popover>
                            <div className="flex items-center gap-2">
                                <Input type="number" min={0} inputMode="decimal" value={r.qty} onChange={e => update(r.id, { qty: e.target.value })}
                                    placeholder={o ? `On hand (${o.unit})` : 'On hand'}
                                    className="h-10 w-full text-right sm:w-40 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none" />
                                <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0 text-destructive" disabled={rows.length === 1}
                                    onClick={() => setRows(rs => rs.filter(x => x.id !== r.id))} aria-label="Remove row">
                                    <Trash2 className="h-4 w-4" />
                                </Button>
                            </div>
                        </div>
                    );
                })}
                <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:items-center sm:justify-between">
                    <Button variant="outline" size="sm" onClick={() => setRows(rs => [...rs, newRow()])}><Plus className="mr-2 h-4 w-4" />Add row</Button>
                    <div className="flex gap-2">
                        <Button variant="ghost" onClick={onClose}>Cancel</Button>
                        <Button onClick={save} disabled={!ready.length}>Save {ready.length || ''} item(s)</Button>
                    </div>
                </div>
            </CardContent>
        </Card>
    );
}

// --- History (inline under the item's row) ----------------------------------

const TYPE_TEXT: Record<StockEntry['type'], string> = { count: 'Stock count', opening: 'Opening stock', received: 'Received' };

export function HistoryPanel({ row, entries, canDelete, onClose }: {
    row: StockRow; entries: StockEntry[]; canDelete: boolean; onClose: () => void;
}) {
    const rows = useMemo(() => historyOf(entries.filter(e => e.kind === row.kind && e.itemKey === row.itemKey)), [row, entries]);
    const remove = (e: StockEntry) => {
        if (window.confirm(`Delete this ${TYPE_TEXT[e.type].toLowerCase()} of ${qtyText(e.qty, e.unit)} (${dateText(e.date)})? The balance is recalculated from the other entries.`)) {
            deleteStockEntry(e.id);
        }
    };
    return (
        <div className="space-y-2 rounded-md bg-muted/40 p-3">
            <div className="flex items-center justify-between">
                <div className="text-sm font-semibold">History · {row.name}</div>
                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onClose} aria-label="Close history"><X className="h-4 w-4" /></Button>
            </div>
            {rows.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">No stock entries yet.</p>}
            <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-xs">
                    {rows.length > 0 && (
                        <thead className="text-left text-[0.625rem] uppercase text-muted-foreground">
                            <tr><th className="py-1">Date</th><th>Entry</th><th className="text-right">Before</th><th className="text-right">Qty</th><th className="text-right">Change</th><th className="text-right">After</th><th>By / note</th><th /></tr>
                        </thead>
                    )}
                    <tbody>
                        {rows.map(({ entry: e, before, after, change }) => (
                            <tr key={e.id} className="border-t">
                                <td className="py-1.5 whitespace-nowrap">{dateText(e.date)}</td>
                                <td className="whitespace-nowrap">{TYPE_TEXT[e.type]}{e.poNumber ? ` · PO ${e.poNumber}` : ''}</td>
                                <td className="text-right font-mono">{qtyText(before, e.unit)}</td>
                                <td className="text-right font-mono">{e.type === 'received' ? '+' : ''}{qtyText(e.qty, e.unit)}</td>
                                <td className={cn('text-right font-mono', change < 0 ? 'text-red-600' : change > 0 ? 'text-emerald-600' : '')}>{change > 0 ? '+' : ''}{qtyText(change, e.unit)}</td>
                                <td className="text-right font-mono font-semibold">{qtyText(after, e.unit)}</td>
                                <td className="max-w-[200px] truncate text-muted-foreground" title={e.note}>{e.createdBy}{e.note ? ` · ${e.note}` : ''}</td>
                                <td className="text-right">
                                    {canDelete && <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive" onClick={() => remove(e)} aria-label="Delete entry"><Trash2 className="h-3.5 w-3.5" /></Button>}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
