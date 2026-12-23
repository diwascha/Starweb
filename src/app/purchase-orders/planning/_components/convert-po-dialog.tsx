'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, ShoppingCart } from 'lucide-react';
import type { Party, PurchaseOrder, PurchaseOrderItem, RawMaterial } from '@/lib/types';
import {
    findRawMaterial, lineKg, paperLabel, PO_PREFILL_KEY, rawMaterialForLine, reelText, UNSPECIFIED,
    type PaperLine,
} from '@/lib/paper-planning';
import { addRawMaterial } from '@/services/raw-material-service';
import { updatePurchaseOrder } from '@/services/purchase-order-service';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { fmt, kg, NumCell, TABLE_BOX } from './shared';

const NONE = '__none__';
const NEW_PO = '__new__';
const CREATABLE = ['KRAFT', 'VIRGIN'];

/** kg or ton unit of a material, preferring kg. */
const weightUnit = (m: RawMaterial) => {
    const kgUnit = (m.units || []).find(u => lineKg(1, u) === 1);
    if (kgUnit) return { unit: kgUnit, perKg: 1 };
    const ton = (m.units || []).find(u => lineKg(1, u) === 1000);
    return ton ? { unit: ton, perKg: 1 / 1000 } : null;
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
    const [qty, setQty] = useState<Record<string, number>>({});
    const [supplier, setSupplier] = useState<string>(NONE);
    const [createMissing, setCreateMissing] = useState(true);
    const [target, setTarget] = useState<string>(NEW_PO);
    const draft = drafts.find(d => d.id === target);
    const [busy, setBusy] = useState(false);

    const isPicked = (l: PaperLine) => picked[l.key] ?? l.needKg > 0;
    const qtyOf = (l: PaperLine) => qty[l.key] ?? Math.ceil(l.needKg);

    const suppliers = useMemo(() => parties
        .filter(p => ['Supplier', 'Vendor', 'Both'].includes(p.type))
        .sort((a, b) => a.name.localeCompare(b.name)), [parties]);

    const rowInfo = (l: PaperLine) => {
        if (l.paperType === UNSPECIFIED || l.reelInch <= 0) return { kind: 'incomplete' as const };
        const m = findRawMaterial(l, rawMaterials);
        if (m) {
            const u = weightUnit(m);
            return u ? { kind: 'ok' as const, material: m, ...u } : { kind: 'no-unit' as const, material: m };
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
                    items.push({
                        rawMaterialId: m.id, rawMaterialName: m.name, rawMaterialType: m.type, size: m.size, gsm: m.gsm, bf: m.bf,
                        quantity: String(Number((q * info.perKg).toFixed(3))), unit: info.unit,
                    });
                } else if (info.kind === 'create' && createMissing) {
                    const spec = rawMaterialForLine(l);
                    const now = new Date().toISOString();
                    const id = await addRawMaterial({ ...spec, createdBy: username, createdAt: now, ownership: 'Both' });
                    items.push({
                        rawMaterialId: id, rawMaterialName: spec.name, rawMaterialType: spec.type,
                        size: spec.size, gsm: spec.gsm, bf: spec.bf, quantity: String(q), unit: 'KG',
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
                        <Select value={target} onValueChange={setTarget}>
                            <SelectTrigger className="w-72"><SelectValue /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value={NEW_PO}>New purchase order</SelectItem>
                                {drafts.map(d => (
                                    <SelectItem key={d.id} value={d.id}>Draft {d.poNumber || '(no number)'} · {d.companyName || 'no supplier'} · {(d.items || []).length} item(s)</SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                    {!draft && <div className="space-y-1">
                        <Label className="text-xs">Supplier</Label>
                        <Select value={supplier} onValueChange={setSupplier}>
                            <SelectTrigger className="w-72"><SelectValue /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value={NONE}>Choose later in the PO form</SelectItem>
                                {suppliers.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                            </SelectContent>
                        </Select>
                    </div>}
                    <label className="flex items-center gap-2 text-xs">
                        <Checkbox checked={createMissing} onCheckedChange={v => setCreateMissing(v === true)} />
                        Create missing paper raw materials (unit KG)
                    </label>
                </div>

                <div className={TABLE_BOX}>
                    <Table className="min-w-[760px]">
                        <TableHeader>
                            <TableRow>
                                <TableHead className="w-8" />
                                <TableHead>Paper</TableHead>
                                <TableHead className="text-right">Need (kg)</TableHead>
                                <TableHead className="text-right">Order (kg)</TableHead>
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
                                            <NumCell value={qtyOf(l)} onChange={v => setQty(q => ({ ...q, [l.key]: v }))} className="ml-auto" />
                                        </TableCell>
                                        <TableCell className="text-xs">
                                            {info.kind === 'ok' && <span>{info.material.name} <span className="text-muted-foreground">({info.unit}{info.perKg !== 1 ? `, ${fmt(qtyOf(l) * info.perKg, 3)}` : ''})</span></span>}
                                            {info.kind === 'create' && <span className={createMissing ? 'text-blue-600' : 'text-amber-600'}>{createMissing ? `Will be created: ${rawMaterialForLine(l).name}` : 'Missing (tick “Create missing”)'}</span>}
                                            {info.kind === 'no-unit' && <span className="text-amber-600">{info.material.name} has no KG/TON unit</span>}
                                            {info.kind === 'unsupported' && <span className="text-amber-600">{l.paperType} paper: add it in Raw Materials</span>}
                                            {info.kind === 'incomplete' && <span className="text-amber-600">Choose the paper / deckle on the Orders &amp; stock tab first</span>}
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
