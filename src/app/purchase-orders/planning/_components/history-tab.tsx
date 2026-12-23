'use client';

import { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { compareSnapshots, monthLabel, type PaperPlan, type PlanMonth } from '@/lib/paper-planning';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { fmt, kg, TABLE_BOX } from './shared';

const Diff = ({ v, digits = 0 }: { v: number; digits?: number }) => (
    <span className={cn('font-mono text-xs', v > 0 ? 'text-red-600' : v < 0 ? 'text-emerald-600' : 'text-muted-foreground')}>
        {v > 0 ? '+' : ''}{fmt(v, digits)}
    </span>
);

export function HistoryTab({ months, onOpen }: {
    months: { month: PlanMonth; plan: PaperPlan }[];
    onOpen: (m: PlanMonth) => void;
}) {
    const [a, setA] = useState<string>('');
    const [b, setB] = useState<string>('');
    const monthA = a || months[0]?.month || '';
    const monthB = b || months[1]?.month || '';
    const snapA = months.find(m => m.month === monthA)?.plan.snapshot;
    const snapB = months.find(m => m.month === monthB)?.plan.snapshot;
    const cmp = useMemo(() => compareSnapshots(snapA, snapB), [snapA, snapB]);

    if (months.length === 0) {
        return <p className="py-10 text-center text-sm text-muted-foreground">No saved months yet. Each month is kept here once it is saved.</p>;
    }

    return (
        <div className="space-y-6">
            <div className={TABLE_BOX}>
                <Table className="min-w-[860px]">
                    <TableHeader>
                        <TableRow>
                            <TableHead>Month</TableHead>
                            <TableHead className="text-right">Products</TableHead>
                            <TableHead className="text-right">Total order (pcs)</TableHead>
                            <TableHead className="text-right">To make (pcs)</TableHead>
                            <TableHead className="text-right">Paper required (kg)</TableHead>
                            <TableHead className="text-right">Need to order (kg)</TableHead>
                            <TableHead>Saved</TableHead>
                            <TableHead />
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {months.map(({ month, plan }) => {
                            const t = plan.snapshot?.totals;
                            return (
                                <TableRow key={month}>
                                    <TableCell className="font-medium">{monthLabel(month)}</TableCell>
                                    <TableCell className="text-right font-mono text-xs">{plan.rows.length}</TableCell>
                                    <TableCell className="text-right font-mono text-xs">{t ? fmt(t.total) : '—'}</TableCell>
                                    <TableCell className="text-right font-mono text-xs">{t ? fmt(t.netBoxes) : '—'}</TableCell>
                                    <TableCell className="text-right font-mono text-xs">{t ? kg(t.requiredKg) : '—'}</TableCell>
                                    <TableCell className="text-right font-mono text-xs">{t ? kg(t.needKg) : '—'}</TableCell>
                                    <TableCell className="text-xs text-muted-foreground">
                                        {plan.updatedAt ? new Date(plan.updatedAt).toLocaleDateString('en-CA') : ''} {plan.updatedBy || ''}
                                    </TableCell>
                                    <TableCell><Button size="sm" variant="ghost" onClick={() => onOpen(month)}>Open<ArrowRight className="ml-1 h-3 w-3" /></Button></TableCell>
                                </TableRow>
                            );
                        })}
                    </TableBody>
                </Table>
            </div>

            {months.length > 1 && (
                <div className="space-y-3">
                    <div className="flex flex-wrap items-end gap-3">
                        <h3 className="text-sm font-semibold w-full">Compare months <span className="font-normal text-muted-foreground">(figures as saved)</span></h3>
                        <div className="space-y-1">
                            <Label className="text-xs">Month</Label>
                            <Select value={monthA} onValueChange={setA}>
                                <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                                <SelectContent>{months.map(m => <SelectItem key={m.month} value={m.month}>{monthLabel(m.month)}</SelectItem>)}</SelectContent>
                            </Select>
                        </div>
                        <span className="pb-2 text-xs text-muted-foreground">against</span>
                        <div className="space-y-1">
                            <Label className="text-xs">Compared with</Label>
                            <Select value={monthB} onValueChange={setB}>
                                <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                                <SelectContent>{months.map(m => <SelectItem key={m.month} value={m.month}>{monthLabel(m.month)}</SelectItem>)}</SelectContent>
                            </Select>
                        </div>
                    </div>
                    <div className="grid gap-4 lg:grid-cols-2">
                        {([
                            ['Orders per product (pcs)', cmp.products, 0],
                            ['Paper required (kg)', cmp.papers, 2],
                        ] as const).map(([title, lines, digits]) => (
                            <div key={title} className={TABLE_BOX}>
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead>{title}</TableHead>
                                            <TableHead className="text-right">{monthA ? monthLabel(monthA) : ''}</TableHead>
                                            <TableHead className="text-right">{monthB ? monthLabel(monthB) : ''}</TableHead>
                                            <TableHead className="text-right">Change</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {lines.length === 0 && <TableRow><TableCell colSpan={4} className="py-6 text-center text-xs text-muted-foreground">Nothing to compare.</TableCell></TableRow>}
                                        {lines.map(l => (
                                            <TableRow key={l.key}>
                                                <TableCell className="text-xs">{l.label}</TableCell>
                                                <TableCell className="text-right font-mono text-xs">{fmt(l.a, digits)}</TableCell>
                                                <TableCell className="text-right font-mono text-xs">{fmt(l.b, digits)}</TableCell>
                                                <TableCell className="text-right"><Diff v={l.diff} digits={digits} /></TableCell>
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}
