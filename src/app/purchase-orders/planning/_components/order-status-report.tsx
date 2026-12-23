'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileText, Image as ImageIcon, Loader2, Share2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useBusinessProfile } from '@/hooks/use-business-profile';
import { useToast } from '@/hooks/use-toast';
import {
    customerOf, formatInch, orderStatusRows, paperLabel,
    type OrderStatusRow, type PaperLine, type PlanResult,
} from '@/lib/paper-planning';
import { drawPdfLetterhead } from '@/lib/pdf-letterhead';
import { toNepaliDate } from '@/lib/utils';

const ALL = '__all__';
const STORE_KEY = 'paper-planning-report-config';

const n0 = (v: number) => v.toLocaleString('en-IN');
const n2 = (v: number) => v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const STATUS_STYLE: Record<OrderStatusRow['status'], { bg: string; fg: string; rgb: [number, number, number] }> = {
    'Ready to dispatch': { bg: '#dcfce7', fg: '#166534', rgb: [22, 101, 52] },
    'Partly ready': { bg: '#fef3c7', fg: '#92400e', rgb: [146, 64, 14] },
    'In production': { bg: '#dbeafe', fg: '#1e40af', rgb: [30, 64, 175] },
};

type Align = 'left' | 'right' | 'center';
interface Col<T> { key: string; label: string; align: Align; get: (r: T) => string; always?: boolean }

const ORDER_COLS: Col<OrderStatusRow>[] = [
    { key: 'product', label: 'Product', align: 'left', get: r => r.productName, always: true },
    { key: 'size', label: 'Size', align: 'left', get: r => r.size },
    { key: 'ply', label: 'Ply', align: 'center', get: r => r.ply },
    { key: 'order', label: 'Order Qty', align: 'right', get: r => n0(r.orderQty) },
    { key: 'ready', label: 'Ready to Dispatch', align: 'right', get: r => n0(r.readyQty) },
    { key: 'progress', label: 'In Progress', align: 'right', get: r => n0(r.inProgressQty) },
    { key: 'status', label: 'Status', align: 'left', get: r => r.status },
];

const PAPER_COLS: Col<PaperLine>[] = [
    { key: 'paper', label: 'Paper', align: 'left', get: p => paperLabel(p), always: true },
    { key: 'reel', label: 'Reel', align: 'left', get: p => formatInch(p.reelInch) },
    { key: 'required', label: 'Required (kg)', align: 'right', get: p => n2(p.requiredKg) },
    { key: 'stock', label: 'In Stock (kg)', align: 'right', get: p => n2(p.stockKg) },
    { key: 'onOrder', label: 'Already Ordered (kg)', align: 'right', get: p => n2(p.onOrderKg) },
    { key: 'need', label: 'To Order (kg)', align: 'right', get: p => n2(p.needKg) },
];

interface Config {
    title: string;
    letterhead: boolean;
    showMonth: boolean;
    showDate: boolean;
    summary: boolean;
    orders: boolean;
    papers: boolean;
    orderCols: Record<string, boolean>;
    paperCols: Record<string, boolean>;
    onlyShortages: boolean;
    note: string;
}

const allOn = <T,>(cols: Col<T>[]) => Object.fromEntries(cols.map(c => [c.key, true]));

const PRESETS: Record<string, { label: string; config: Config }> = {
    customer: {
        label: 'Customer: order status',
        config: {
            title: 'Order Status Report', letterhead: true, showMonth: true, showDate: true, summary: true,
            orders: true, papers: false, orderCols: allOn(ORDER_COLS), paperCols: allOn(PAPER_COLS), onlyShortages: true, note: '',
        },
    },
    vendor: {
        label: 'Supplier: paper requirement',
        config: {
            title: 'Paper Requirement', letterhead: true, showMonth: true, showDate: true, summary: false,
            orders: false, papers: true, orderCols: allOn(ORDER_COLS),
            paperCols: { paper: true, reel: true, required: false, stock: false, onOrder: false, need: true },
            onlyShortages: true, note: '',
        },
    },
    internal: {
        label: 'Internal: everything',
        config: {
            title: 'Production & Paper Plan', letterhead: true, showMonth: true, showDate: true, summary: true,
            orders: true, papers: true, orderCols: allOn(ORDER_COLS), paperCols: allOn(PAPER_COLS), onlyShortages: false, note: '',
        },
    },
};

const loadConfig = (): Config => {
    try {
        const raw = localStorage.getItem(STORE_KEY);
        if (raw) return { ...PRESETS.customer.config, ...JSON.parse(raw) };
    } catch { /* storage blocked */ }
    return PRESETS.customer.config;
};

const fileSafe = (s: string) => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'Report';

function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
    return (
        <label className={`flex items-center gap-2 text-xs ${disabled ? 'opacity-50' : ''}`}>
            <Checkbox checked={checked} disabled={disabled} onCheckedChange={v => onChange(v === true)} />{label}
        </label>
    );
}

export function OrderStatusReport({ open, onOpenChange, result, monthText }: {
    open: boolean; onOpenChange: (v: boolean) => void; result: PlanResult; monthText: string;
}) {
    const profile = useBusinessProfile();
    const { toast } = useToast();
    const ref = useRef<HTMLDivElement>(null);
    const [customer, setCustomer] = useState<string>(ALL);
    const [busy, setBusy] = useState<string | null>(null);
    const [cfg, setCfg] = useState<Config>(loadConfig);

    useEffect(() => {
        try { localStorage.setItem(STORE_KEY, JSON.stringify({ ...cfg, note: '' })); } catch { /* storage blocked */ }
    }, [cfg]);

    const set = <K extends keyof Config>(k: K, v: Config[K]) => setCfg(c => ({ ...c, [k]: v }));

    const customers = useMemo(() => Array.from(new Set(
        result.rows.filter(r => r.product && r.totalQty > 0).map(r => customerOf(r.product))
    )).sort(), [result.rows]);
    const selected = customer === ALL || !customers.includes(customer) ? null : customer;

    const orderRows = useMemo(() => orderStatusRows(result, selected), [result, selected]);
    const paperRows = useMemo(
        () => result.papers.filter(p => p.requiredKg > 0 && (!cfg.onlyShortages || p.needKg > 0)),
        [result.papers, cfg.onlyShortages]
    );
    const orderCols = ORDER_COLS.filter(c => c.always || cfg.orderCols[c.key]);
    const paperCols = PAPER_COLS.filter(c => c.always || cfg.paperCols[c.key]);

    const ot = orderRows.reduce((t, r) => ({ order: t.order + r.orderQty, ready: t.ready + r.readyQty, progress: t.progress + r.inProgressQty }), { order: 0, ready: 0, progress: 0 });
    const pt = paperRows.reduce((t, p) => ({ required: t.required + p.requiredKg, stock: t.stock + p.stockKg, onOrder: t.onOrder + p.onOrderKg, need: t.need + p.needKg }), { required: 0, stock: 0, onOrder: 0, need: 0 });
    const orderTotal: Record<string, string> = { order: n0(ot.order), ready: n0(ot.ready), progress: n0(ot.progress) };
    const paperTotal: Record<string, string> = { required: n2(pt.required), stock: n2(pt.stock), onOrder: n2(pt.onOrder), need: n2(pt.need) };

    const summary: [string, string][] = [];
    if (cfg.orders) {
        if (cfg.orderCols.order) summary.push(['Total ordered', `${n0(ot.order)} pcs`]);
        if (cfg.orderCols.ready) summary.push(['Ready to dispatch', `${n0(ot.ready)} pcs`]);
        if (cfg.orderCols.progress) summary.push(['In progress', `${n0(ot.progress)} pcs`]);
    }
    if (cfg.papers && cfg.paperCols.need) summary.push(['Paper to order', `${n2(pt.need)} kg`]);

    const nothing = (!cfg.orders || orderRows.length === 0) && (!cfg.papers || paperRows.length === 0);

    const now = new Date();
    const dateAd = now.toLocaleDateString('en-CA');
    const dateBs = toNepaliDate(now.toISOString());
    const fileBase = `${fileSafe(cfg.title)}-${fileSafe(selected && cfg.orders ? selected : monthText)}-${dateAd}`;
    const metaLeft = [cfg.orders ? `Customer: ${selected || 'All customers'}` : '', cfg.showMonth ? `Planning month: ${monthText}` : ''].filter(Boolean);

    const buildPdf = async () => {
        const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
        const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
        const W = doc.internal.pageSize.getWidth();
        const M = 14;
        let y = 14;
        if (cfg.letterhead) {
            y = drawPdfLetterhead(doc, profile, { x: W / 2, y: 16, align: 'center' }) + 4;
            doc.setDrawColor(30); doc.setLineWidth(0.4); doc.line(M, y, W - M, y);
            y += 8;
        }
        doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(20);
        doc.text(cfg.title.toUpperCase(), W / 2, y, { align: 'center' });
        y += 7;
        doc.setFontSize(9); doc.setFont('helvetica', 'normal');
        metaLeft.forEach((t, i) => doc.text(t, M, y + i * 4.5));
        if (cfg.showDate) doc.text(`Date: ${dateBs} BS (${dateAd})`, W - M, y, { align: 'right' });
        y += Math.max(1, metaLeft.length) * 4.5 + 1;

        if (cfg.summary && summary.length) {
            const boxW = (W - 2 * M - (summary.length - 1) * 3) / summary.length;
            summary.forEach(([label, value], i) => {
                const x = M + i * (boxW + 3);
                doc.setFillColor(241, 245, 249); doc.roundedRect(x, y, boxW, 14, 1.5, 1.5, 'F');
                doc.setFontSize(7.5); doc.setTextColor(90); doc.text(label.toUpperCase(), x + 3, y + 5);
                doc.setFontSize(11); doc.setFont('helvetica', 'bold'); doc.setTextColor(20); doc.text(value, x + 3, y + 11);
                doc.setFont('helvetica', 'normal');
            });
            y += 19;
        }

        const table = <T,>(heading: string, cols: Col<T>[], rows: T[], totals: Record<string, string>, colour?: (col: Col<T>, raw: string) => [number, number, number] | null) => {
            doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(20);
            doc.text(heading, M, y + 3);
            autoTable(doc, {
                startY: y + 5,
                margin: { left: M, right: M },
                head: [['S.N.', ...cols.map(c => c.label)]],
                body: rows.map((r, i) => [String(i + 1), ...cols.map(c => c.get(r))]),
                foot: [['', ...cols.map((c, i) => (i === 0 ? 'Total' : totals[c.key] || ''))]],
                theme: 'grid',
                styles: { fontSize: 8.5, cellPadding: 2, lineColor: [200, 200, 200], textColor: 20 },
                headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold' },
                footStyles: { fillColor: [241, 245, 249], textColor: 20, fontStyle: 'bold' },
                columnStyles: Object.fromEntries([[0, { halign: 'center', cellWidth: 10 }], ...cols.map((c, i) => [i + 1, { halign: c.align }])]),
                didParseCell: data => {
                    if (data.section !== 'body' || data.column.index === 0 || !colour) return;
                    const rgb = colour(cols[data.column.index - 1], String(data.cell.raw));
                    if (rgb) { data.cell.styles.textColor = rgb; data.cell.styles.fontStyle = 'bold'; }
                },
            });
            y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
        };

        if (cfg.orders && orderRows.length) {
            table('Orders', orderCols, orderRows, orderTotal, (c, raw) => (c.key === 'status' ? STATUS_STYLE[raw as OrderStatusRow['status']]?.rgb ?? null : null));
        }
        if (cfg.papers && paperRows.length) table('Paper', paperCols, paperRows, paperTotal);

        doc.setFontSize(8); doc.setFont('helvetica', 'normal'); doc.setTextColor(80);
        if (cfg.note.trim()) {
            const lines = doc.splitTextToSize(cfg.note.trim(), W - 2 * M);
            doc.text(lines, M, y); y += lines.length * 4 + 2;
        }
        if (cfg.orders && (cfg.orderCols.ready || cfg.orderCols.progress)) {
            doc.text('Ready to Dispatch = finished boxes in stock for the order. In Progress = still being manufactured.', M, y); y += 4.5;
        }
        doc.setTextColor(130);
        doc.text(`Generated on ${now.toLocaleString()}`, M, y);
        return doc;
    };

    const buildImage = async (): Promise<Blob> => {
        if (!ref.current) throw new Error('Report not rendered');
        const html2canvas = (await import('html2canvas')).default;
        const canvas = await html2canvas(ref.current, { scale: 2, useCORS: true, backgroundColor: '#ffffff' });
        return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Image failed'))), 'image/png'));
    };

    const download = (blob: Blob, name: string) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        URL.revokeObjectURL(url);
    };

    const run = async (key: string, fn: () => Promise<void>) => {
        setBusy(key);
        try { await fn(); }
        catch (e) {
            if ((e as Error)?.name !== 'AbortError') toast({ title: 'Export failed', description: String((e as Error)?.message || e), variant: 'destructive' });
        } finally { setBusy(null); }
    };

    const canShareFiles = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';
    const share = () => run('share', async () => {
        const doc = await buildPdf();
        const file = new File([doc.output('blob')], `${fileBase}.pdf`, { type: 'application/pdf' });
        if (navigator.canShare?.({ files: [file] })) {
            await navigator.share({ files: [file], title: cfg.title });
        } else {
            download(file, file.name);
            toast({ title: 'Sharing not supported here', description: 'The PDF was downloaded instead. Attach it in WhatsApp or email.' });
        }
    });

    const th = (align: Align) => ({ padding: '7px 6px', textAlign: align, fontWeight: 600 } as const);
    const td = (align: Align) => ({ padding: '6px', borderBottom: '1px solid #e5e7eb', textAlign: align } as const);

    const htmlTable = <T,>(heading: string, cols: Col<T>[], rows: T[], totals: Record<string, string>, cell?: (c: Col<T>, r: T) => React.ReactNode) => (
        <div style={{ marginTop: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>{heading}</div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead><tr style={{ background: '#1e293b', color: '#fff' }}>
                    <th style={th('center')}>S.N.</th>
                    {cols.map(c => <th key={c.key} style={th(c.align)}>{c.label}</th>)}
                </tr></thead>
                <tbody>
                    {rows.map((r, i) => (
                        <tr key={i} style={{ background: i % 2 ? '#f8fafc' : '#fff' }}>
                            <td style={td('center')}>{i + 1}</td>
                            {cols.map(c => <td key={c.key} style={{ ...td(c.align), fontWeight: c.always ? 600 : 400 }}>{cell ? cell(c, r) : c.get(r)}</td>)}
                        </tr>
                    ))}
                </tbody>
                <tfoot><tr style={{ background: '#f1f5f9', fontWeight: 700 }}>
                    <td style={{ padding: '7px 6px' }} />
                    {cols.map((c, i) => <td key={c.key} style={{ padding: '7px 6px', textAlign: c.align }}>{i === 0 ? 'Total' : totals[c.key] || ''}</td>)}
                </tr></tfoot>
            </table>
        </div>
    );

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-6xl max-h-[94vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Share report</DialogTitle>
                    <DialogDescription>Choose what goes on the report. Your choices are remembered on this device.</DialogDescription>
                </DialogHeader>

                <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
                    <div className="space-y-4 text-sm">
                        <div className="space-y-1">
                            <Label className="text-xs">Start from</Label>
                            <div className="flex flex-wrap gap-1">
                                {Object.entries(PRESETS).map(([k, p]) => (
                                    <Button key={k} size="sm" variant="outline" className="h-7 text-xs" onClick={() => setCfg({ ...p.config, note: cfg.note })}>{p.label}</Button>
                                ))}
                            </div>
                        </div>
                        <div className="space-y-1">
                            <Label className="text-xs">Title</Label>
                            <Input value={cfg.title} onChange={e => set('title', e.target.value)} className="h-8" />
                        </div>
                        <div className="space-y-1.5">
                            <Label className="text-xs">Header</Label>
                            <Toggle checked={cfg.letterhead} onChange={v => set('letterhead', v)} label="Company letterhead" />
                            <Toggle checked={cfg.showMonth} onChange={v => set('showMonth', v)} label="Planning month" />
                            <Toggle checked={cfg.showDate} onChange={v => set('showDate', v)} label="Report date (BS / AD)" />
                            <Toggle checked={cfg.summary} onChange={v => set('summary', v)} label="Summary boxes" />
                        </div>
                        <div className="space-y-1.5 rounded border p-2">
                            <Toggle checked={cfg.orders} onChange={v => set('orders', v)} label="Orders section" />
                            {cfg.orders && (
                                <div className="space-y-1.5 pl-5">
                                    <Select value={selected ?? ALL} onValueChange={setCustomer}>
                                        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value={ALL}>All customers</SelectItem>
                                            {customers.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                                        </SelectContent>
                                    </Select>
                                    {ORDER_COLS.filter(c => !c.always).map(c => (
                                        <Toggle key={c.key} checked={!!cfg.orderCols[c.key]} label={c.label}
                                            onChange={v => set('orderCols', { ...cfg.orderCols, [c.key]: v })} />
                                    ))}
                                </div>
                            )}
                        </div>
                        <div className="space-y-1.5 rounded border p-2">
                            <Toggle checked={cfg.papers} onChange={v => set('papers', v)} label="Paper section (all products)" />
                            {cfg.papers && (
                                <div className="space-y-1.5 pl-5">
                                    <Toggle checked={cfg.onlyShortages} onChange={v => set('onlyShortages', v)} label="Only papers to order" />
                                    {PAPER_COLS.filter(c => !c.always).map(c => (
                                        <Toggle key={c.key} checked={!!cfg.paperCols[c.key]} label={c.label}
                                            onChange={v => set('paperCols', { ...cfg.paperCols, [c.key]: v })} />
                                    ))}
                                </div>
                            )}
                        </div>
                        <div className="space-y-1">
                            <Label className="text-xs">Note on the report (optional)</Label>
                            <Textarea value={cfg.note} onChange={e => set('note', e.target.value)} rows={2} className="text-xs" placeholder="e.g. Please confirm dispatch dates." />
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <Button variant="outline" size="sm" disabled={nothing || !!busy}
                                onClick={() => run('pdf', async () => { (await buildPdf()).save(`${fileBase}.pdf`); })}>
                                {busy === 'pdf' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}PDF
                            </Button>
                            <Button variant="outline" size="sm" disabled={nothing || !!busy}
                                onClick={() => run('img', async () => download(await buildImage(), `${fileBase}.png`))}>
                                {busy === 'img' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ImageIcon className="mr-2 h-4 w-4" />}Image
                            </Button>
                            <Button size="sm" disabled={nothing || !!busy} onClick={share}>
                                {busy === 'share' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : canShareFiles ? <Share2 className="mr-2 h-4 w-4" /> : <Download className="mr-2 h-4 w-4" />}
                                Share PDF
                            </Button>
                        </div>
                    </div>

                    {/* The image export captures exactly this block. Fixed colours,
                        not theme tokens, so it looks the same in dark mode. */}
                    <div className="overflow-x-auto rounded border bg-muted/30 p-2">
                        <div ref={ref} style={{ background: '#fff', color: '#111', width: 794, padding: 36, fontFamily: 'Helvetica, Arial, sans-serif' }}>
                            {cfg.letterhead && (
                                <div style={{ textAlign: 'center', borderBottom: '2px solid #1e293b', paddingBottom: 10, marginBottom: 14 }}>
                                    <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: 0.5 }}>{(profile.nameEn || '').toUpperCase()}</div>
                                    {profile.nameNp && <div style={{ fontSize: 14 }}>{profile.nameNp}</div>}
                                    {profile.address && <div style={{ fontSize: 11, color: '#444' }}>{profile.address}</div>}
                                    {profile.pan && <div style={{ fontSize: 11, color: '#444' }}>PAN: {profile.pan}</div>}
                                </div>
                            )}
                            <div style={{ textAlign: 'center', fontSize: 17, fontWeight: 700, marginBottom: 10, letterSpacing: 1 }}>{cfg.title.toUpperCase()}</div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                                <div>{metaLeft.map(t => <div key={t}>{t}</div>)}</div>
                                {cfg.showDate && <div><b>Date:</b> {dateBs} BS ({dateAd})</div>}
                            </div>
                            {cfg.summary && summary.length > 0 && (
                                <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
                                    {summary.map(([label, value]) => (
                                        <div key={label} style={{ flex: 1, background: '#f1f5f9', borderRadius: 6, padding: '8px 10px' }}>
                                            <div style={{ fontSize: 10, color: '#555', textTransform: 'uppercase' }}>{label}</div>
                                            <div style={{ fontSize: 16, fontWeight: 700 }}>{value}</div>
                                        </div>
                                    ))}
                                </div>
                            )}
                            {nothing && <div style={{ padding: 30, textAlign: 'center', color: '#666', fontSize: 12 }}>Nothing to show with these choices.</div>}
                            {cfg.orders && orderRows.length > 0 && htmlTable('Orders', orderCols, orderRows, orderTotal, (c, r) => {
                                if (c.key === 'status') {
                                    const st = STATUS_STYLE[r.status];
                                    return <span style={{ background: st.bg, color: st.fg, padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap' }}>{r.status}</span>;
                                }
                                if (c.key === 'ready') return <span style={{ color: '#166534', fontWeight: 600 }}>{c.get(r)}</span>;
                                if (c.key === 'progress') return <span style={{ color: '#1e40af', fontWeight: 600 }}>{c.get(r)}</span>;
                                return c.get(r);
                            })}
                            {cfg.papers && paperRows.length > 0 && htmlTable('Paper', paperCols, paperRows, paperTotal)}
                            {cfg.note.trim() && <div style={{ fontSize: 11, marginTop: 14, whiteSpace: 'pre-wrap' }}>{cfg.note.trim()}</div>}
                            {cfg.orders && (cfg.orderCols.ready || cfg.orderCols.progress) && (
                                <div style={{ fontSize: 10, color: '#555', marginTop: 12 }}>Ready to Dispatch = finished boxes in stock for the order. In Progress = still being manufactured.</div>
                            )}
                            <div style={{ fontSize: 10, color: '#777', marginTop: 4 }}>Generated on {now.toLocaleString()}</div>
                        </div>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}
