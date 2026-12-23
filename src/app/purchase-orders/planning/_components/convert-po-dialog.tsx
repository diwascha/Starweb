'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, ShoppingCart } from 'lucide-react';
import type { Party, PurchaseOrder, PurchaseOrderItem, RawMaterial } from '@/lib/types';
import {
    findRawMaterial, lineKg, paperLabel, PO_PREFILL_KEY, poQuantity, rawMaterialForLine, reelText, lineIssue, suggestOrderQty,
    type OrderRounding, type OrderUnit,
    type PaperLine,
} from '@/lib/paper-planning';
import { addRawMaterial } from '@/services/raw-material-service';
import { updatePurchaseOrder } from '@/services/purchase-order-service';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { fmt, kg, NumCell, SearchSelect, TABLE_BOX } from './shared';

const NONE = '__none__';
const NEW_PO = '__new__';
const CREATABLE = ['KRAFT', 'VIRGIN'];

const PREF_KEY = 'paper-order-unit';
const loadPref = (): { unit: OrderUnit; rounding: OrderRounding } => {
    try {
        const p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
        return { unit: p.unit === 'kg' ? 'kg' : 'ton', rounding: ['exact', 'half', 'one'].includes(p.rounding) ? p.rounding : 'one' };
    } catch { return { unit: 'ton', rounding: 'one' }; }
};

export function ConvertPoDialog({ open, onOpenChange, papers, rawMaterials, parties, drafts, username, monthText }: {
    open: boolean; onOpenChange: (v: boolean) => void; papers: PaperLine[]; rawMaterials: RawMaterial[];
    parties: Party[]; drafts: PurchaseOrder[]; username: string; monthText: string;
}) {
    const router = useRouter();
    const { toast } = useToast();
    const lines = useMemo(() => papers.filter(p => p.requiredKg > 0), [papers]);
    // Selection and quantities are kept per paper key; defaults come from the plan.
    const [picked, setPicked] = useState<Record<string, boolean>>({});
    // Quantities are typed in the order unit (tons by default).
    const [qty, setQty] = useState<Record<string, number>>({});
    const [pref, setPref] = useState(loadPref);
    const changePref = (next: Partial<typeof pref>) => {
        const p = { ...pref, ...next };
        setPref(p);
        setQty({}); // suggestions follow the new unit/rounding
        try { localStorage.setItem(PREF_KEY, JSON.stringify(p)); } catch { /* storage blocked */ }
    };
    const unitText = pref.unit === 'ton' ? 't' : 'kg';
    const [supplier, setSupplier] = useState<string>(NONE);
    const [createMissing, setCreateMissing] = useState(true);
    const [target, setTarget] = useState<string>(NEW_PO);
    const draft = drafts.find(d => d.id === target);
    const [busy, setBusy] = useState(false);

    const isPicked = (l: PaperLine) => picked[l.key] ?? l.needKg > 0;
    const qtyOf = (l: PaperLine) => qty[l.key] ?? suggestOrderQty(l.needKg, pref.unit, pref.rounding);
    const kgOf = (l: PaperLine) => (pref.unit === 'ton' ? qtyOf(l) * 1000 : qtyOf(l));
    // A ton unit spelled the way the raw material list already spells it,
    // for raw materials created here.
    const tonSpelling = useMemo(
        () => rawMaterials.flatMap(m => m.units || []).find(u => lineKg(1, u) === 1000),
        [rawMaterials]
    );

    const suppliers = useMemo(() => parties
        .filter(p => ['Supplier', 'Vendor', 'Both'].includes(p.type))
        .sort((a, b) => a.name.localeCompare(b.name)), [parties]);

    const rowInfo = (l: PaperLine) => {
        if (lineIssue(l)) return { kind: 'incomplete' as const };
        const m = findRawMaterial(l, rawMaterials);
        if (m) {
            const line = poQuantity(m.units || [], 1, pref.unit);
            return line ? { kind: 'ok' as const, material: m } : { kind: 'no-unit' as const, material: m };
        }
        return CREATABLE.includes(l.paperType) ? { kind: 'create' as const } : { kind: 'unsupported' as const };
    };

    const chosen = lines.filter(l => isPicked(l) && qtyOf(l) > 0);
    const blocked = chosen.filter(l => {
        const k = rowInfo(l).kind;
        return k === 'no-unit' || k === 'unsupported' || k === 'incomplete' || (k === 'create' && !createMissing);
    });

    const handleConvert = async () => {
        setBusy(true);
        try {
            const items: PurchaseOrderItem[] = [];
            for (const l of chosen) {
                const info = rowInfo(l);
                const q = qtyOf(l);
                if (info.kind === 'ok') {
                    const m = info.material;
                    const pq = poQuantity(m.units || [], q, pref.unit)!;
                    items.push({
                        rawMaterialId: m.id, rawMaterialName: m.name, rawMaterialType: m.type, size: m.size, gsm: m.gsm, bf: m.bf,
                        ...pq,
                    });
                } else if (info.kind === 'create' && createMissing) {
                    const spec = rawMaterialForLine(l);
                    const units = tonSpelling ? ['KG', tonSpelling] : ['KG'];
                    const now = new Date().toISOString();
                    const id = await addRawMaterial({ ...spec, units, createdBy: username, createdAt: now, ownership: 'Both' });
                    items.push({
                        rawMaterialId: id, rawMaterialName: spec.name, rawMaterialType: spec.type,
                        size: spec.size, gsm: spec.gsm, bf: spec.bf, ...poQuantity(units, q, pref.unit)!,
                    });
                }
            }
            if (!items.length) {
                toast({ title: 'Nothing to order', description: 'Select at least one paper that can be ordered.', variant: 'destructive' });
                return;
            }
            if (draft) {
                // Same material and unit already on the draft: add to that line.
                const merged = (draft.items || []).map(i => ({ ...i }));
                items.forEach(item => {
                    const same = merged.find(m => m.rawMaterialId === item.rawMaterialId && m.unit.toLowerCase() === item.unit.toLowerCase());
                    if (same) same.quantity = String(Number(((parseFloat(same.quantity) || 0) + (parseFloat(item.quantity) || 0)).toFixed(3)));
                    else merged.push(item);
                });
                await updatePurchaseOrder(draft.id, { items: merged, lastModifiedBy: username });
                toast({ title: `Added to draft ${draft.poNumber}`, description: `${items.length} paper line(s). Check and finalise the PO.` });
                onOpenChange(false);
                router.push(`/purchase-orders/edit?id=${draft.id}`);
                return;
            }
            const party = suppliers.find(p => p.id === supplier);
            const prefill = {
                items,
                party: party ? { partyId: party.id, companyName: party.name, companyAddress: party.address || '', panNumber: party.panNumber || '' } : null,
            };
            try { sessionStorage.setItem(PO_PREFILL_KEY, JSON.stringify(prefill)); } catch { /* storage blocked */ }
            onOpenChange(false);
            router.push('/purchase-orders/new');
        } catch (e) {
            toast({ title: 'Could not prepare the PO', description: String((e as Error)?.message || e), variant: 'destructive' });
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Order paper</DialogTitle>
                    <DialogDescription>
                        {monthText}: tick the papers and adjust kg. Start a new PO (pick the supplier), or add the lines to a draft PO. The PO opens for you to check and save.
                    </DialogDescription>
                </DialogHeader>

                <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
                    <div className="space-y-1">
                        <Label className="text-xs">Order into</Label>
                        <SearchSelect value={target} onChange={setTarget} className="w-80 h-9 text-sm" placeholder="New purchase order"
                            search="Type PO number or supplier"
                            groups={[
                                { options: [{ value: NEW_PO, label: 'New purchase order' }] },
                                { label: `Draft POs (${drafts.length})`, options: drafts.map(d => ({ value: d.id, label: `${d.poNumber || '(no number)'} · ${d.companyName || 'no supplier'}`, hint: `${(d.items || []).length} item(s)` })) },
                            ]} />
                    </div>
                    {!draft && <div className="space-y-1">
                        <Label className="text-xs">Supplier</Label>
                        <SearchSelect value={supplier} onChange={setSupplier} className="w-72 h-9 text-sm" placeholder="Choose later in the PO form"
                            search="Type supplier name"
                            groups={[
                                { options: [{ value: NONE, label: 'Choose later in the PO form' }] },
                                { label: 'Suppliers', options: suppliers.map(p => ({ value: p.id, label: p.name })) },
                            ]} />
                    </div>}
                    <label className="flex items-center gap-2 text-xs">
                        <Checkbox checked={createMissing} onCheckedChange={v => setCreateMissing(v === true)} />
                        Create missing paper raw materials
                    </label>
                </div>
                <div className="flex flex-wrap items-end gap-3 rounded-md border bg-muted/30 p-2">
                    <div className="space-y-1">
                        <Label className="text-xs">Order in</Label>
                        <div className="flex gap-1">
                            {(['ton', 'kg'] as const).map(u => (
                                <Button key={u} size="sm" variant={pref.unit === u ? 'default' : 'outline'} className="h-8" onClick={() => changePref({ unit: u })}>
                                    {u === 'ton' ? 'Tons' : 'Kg'}
                                </Button>
                            ))}
                        </div>
                    </div>
                    {pref.unit === 'ton' && (
                        <div className="space-y-1">
                            <Label className="text-xs">Suggest</Label>
                            <div className="flex gap-1">
                                {([['one', 'Next full ton'], ['half', 'Next ½ ton'], ['exact', 'Exact']] as const).map(([v, label]) => (
                                    <Button key={v} size="sm" variant={pref.rounding === v ? 'default' : 'outline'} className="h-8" onClick={() => changePref({ rounding: v })}>
                                        {label}
                                    </Button>
                                ))}
                            </div>
                        </div>
                    )}
                    <p className="text-[0.625rem] text-muted-foreground sm:ml-auto sm:max-w-[16rem]">
                        Type any quantity per line (e.g. 2 t if the customer needs extra). Your choice is remembered on this device.
                    </p>
                </div>

                <div className={TABLE_BOX}>
                    <Table className="min-w-[760px]">
                        <TableHeader>
                            <TableRow>
                                <TableHead className="w-8" />
                                <TableHead>Paper</TableHead>
                                <TableHead className="text-right">Need (kg)</TableHead>
                                <TableHead className="text-right">Order ({unitText})</TableHead>
                                <TableHead>Raw material</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {lines.length === 0 && (
                                <TableRow><TableCell colSpan={5} className="text-center py-8 text-muted-foreground">No paper requirement in this plan.</TableCell></TableRow>
                            )}
                            {lines.map(l => {
                                const info = rowInfo(l);
                                return (
                                    <TableRow key={l.key}>
                                        <TableCell><Checkbox checked={isPicked(l)} onCheckedChange={v => setPicked(p => ({ ...p, [l.key]: v === true }))} /></TableCell>
                                        <TableCell>
                                            <div className="font-medium text-sm">{paperLabel(l)} @ {reelText(l.reelInch)}</div>
                                            <div className="text-[0.625rem] text-muted-foreground">Required {kg(l.requiredKg)} · stock {kg(l.stockKg)} · ordered {kg(l.onOrderKg)}</div>
                                        </TableCell>
                                        <TableCell className="text-right font-mono text-xs">{kg(l.needKg)}</TableCell>
                                        <TableCell className="text-right">
                                            <NumCell value={qtyOf(l)} step={pref.unit === 'ton' ? '0.5' : '1'} onChange={v => setQty(q => ({ ...q, [l.key]: v }))} className="ml-auto" />
                                            {pref.unit === 'ton' && qtyOf(l) > 0 && (
                                                <div className={kgOf(l) < l.needKg ? 'text-[0.625rem] text-red-600' : 'text-[0.625rem] text-muted-foreground'}>
                                                    = {fmt(kgOf(l))} kg{kgOf(l) < l.needKg ? ' (less than need)' : kgOf(l) > l.needKg ? ` (+${fmt(kgOf(l) - l.needKg)} extra)` : ''}
                                                </div>
                                            )}
                                        </TableCell>
                                        <TableCell className="text-xs">
                                            {info.kind === 'ok' && (() => {
                                                const pq = poQuantity(info.material.units || [], qtyOf(l), pref.unit)!;
                                                return <span>{info.material.name} <span className="text-muted-foreground">(PO: {pq.quantity} {pq.unit})</span></span>;
                                            })()}
                                            {info.kind === 'create' && <span className={createMissing ? 'text-blue-600' : 'text-amber-600'}>{createMissing ? `Will be created: ${rawMaterialForLine(l).name}` : 'Missing (tick “Create missing”)'}</span>}
                                            {info.kind === 'no-unit' && <span className="text-amber-600">{info.material.name} has no KG/TON unit</span>}
                                            {info.kind === 'unsupported' && <span className="text-amber-600">{l.paperType} paper: add it in Raw Materials</span>}
                                            {info.kind === 'incomplete' && <span className="text-amber-600">{lineIssue(l)}: fix it on the Orders &amp; stock tab</span>}
                                        </TableCell>
                                    </TableRow>
                                );
                            })}
                        </TableBody>
                    </Table>
                </div>

                <DialogFooter className="gap-2 sm:items-center">
                    {blocked.length > 0 && <p className="text-xs text-amber-600 sm:mr-auto">{blocked.length} ticked line(s) can&apos;t be ordered and will be left out.</p>}
                    <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
                    <Button onClick={handleConvert} disabled={busy || chosen.length === blocked.length}>
                        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ShoppingCart className="mr-2 h-4 w-4" />}
                        {draft ? 'Add to draft' : 'Create PO'} ({chosen.length - blocked.length} line{chosen.length - blocked.length === 1 ? '' : 's'})
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
