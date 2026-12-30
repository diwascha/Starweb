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
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useBusinessProfile } from '@/hooks/use-business-profile';
import { useToast } from '@/hooks/use-toast';
import { drawPdfLetterhead } from '@/lib/pdf-letterhead';
import { toNepaliDate } from '@/lib/utils';
import { STATUS_TEXT } from '@/lib/stock';
import type { StockRow } from './stock-panels';

type ReportKind = 'box' | 'paper' | 'both';
const ALL = '__all__';
const STORE_KEY = 'stock-report-config';

const STATUS_RGB: Record<StockRow['status'], [number, number, number]> = { ok: [22, 101, 52], low: [146, 64, 14], out: [185, 28, 28] };
const STATUS_CSS: Record<StockRow['status'], { bg: string; fg: string }> = {
    ok: { bg: '#dcfce7', fg: '#166534' }, low: { bg: '#fef3c7', fg: '#92400e' }, out: { bg: '#fee2e2', fg: '#b91c1c' },
};

const n = (v: number, unit: string) => v.toLocaleString('en-IN', { maximumFractionDigits: unit === 'pcs' ? 0 : 2 });

interface Col { key: string; label: string; align: 'left' | 'right' | 'center'; get: (r: StockRow) => string; always?: boolean }
const COLS: Record<'box' | 'paper' | 'material', Col[]> = {
    box: [
        { key: 'name', label: 'Product', align: 'left', get: r => r.name, always: true },
        { key: 'spec', label: 'Size / Ply', align: 'left', get: r => r.spec },
        { key: 'customer', label: 'Customer', align: 'left', get: r => r.customer },
        { key: 'onHand', label: 'Stock (pcs)', align: 'right', get: r => n(r.onHand, 'pcs') },
        { key: 'status', label: 'Status', align: 'left', get: r => STATUS_TEXT[r.status] },
        { key: 'counted', label: 'Last counted', align: 'left', get: r => (r.lastCount ? toNepaliDate(r.lastCount.date) : '') },
    ],
    paper: [
        { key: 'name', label: 'Paper', align: 'left', get: r => r.name, always: true },
        { key: 'spec', label: 'Type · GSM · Reel', align: 'left', get: r => r.spec },
        { key: 'onHand', label: 'Stock (kg)', align: 'right', get: r => n(r.onHand, 'kg') },
        { key: 'status', label: 'Status', align: 'left', get: r => STATUS_TEXT[r.status] },
        { key: 'counted', label: 'Last counted', align: 'left', get: r => (r.lastCount ? toNepaliDate(r.lastCount.date) : '') },
    ],
    material: [
        { key: 'name', label: 'Material', align: 'left', get: r => r.name, always: true },
        { key: 'spec', label: 'Category', align: 'left', get: r => r.category || r.spec },
        { key: 'onHand', label: 'Stock', align: 'right', get: r => `${n(r.onHand, r.unit)} ${r.unit}` },
        { key: 'status', label: 'Status', align: 'left', get: r => STATUS_TEXT[r.status] },
        { key: 'counted', label: 'Last counted', align: 'left', get: r => (r.lastCount ? toNepaliDate(r.lastCount.date) : '') },
    ],
};

interface Config {
    kind: ReportKind;
    title: string;
    letterhead: boolean;
    logo: boolean;
    showDate: boolean;
    summary: boolean;
    hideZero: boolean;
    cols: Record<string, boolean>;
    note: string;
}

const TITLES: Record<ReportKind, string> = { box: 'Finished Goods Stock Report', paper: 'Raw Material Stock Report', both: 'Stock Summary' };
/** The raw material report covers paper and every other raw material. */
const inReport = (kind: ReportKind, k: StockRow['kind']) => kind === 'both' || (kind === 'box' ? k === 'box' : k !== 'box');
const DEFAULT: Config = {
    kind: 'box', title: TITLES.box, letterhead: true, logo: true, showDate: true, summary: true, hideZero: false,
    cols: { spec: true, customer: true, onHand: true, status: true, counted: false }, note: '',
};

const load = (): Config => {
    try { return { ...DEFAULT, ...JSON.parse(localStorage.getItem(STORE_KEY) || '{}'), note: '' }; } catch { return DEFAULT; }
};

/** Logo as a data URL for jsPDF; null when it can't be loaded (e.g. CORS). */
const loadLogo = async (url?: string): Promise<string | null> => {
    if (!url) return null;
    try {
        const blob = await (await fetch(url)).blob();
        return await new Promise(resolve => {
            const r = new FileReader();
            r.onload = () => resolve(typeof r.result === 'string' ? r.result : null);
            r.onerror = () => resolve(null);
            r.readAsDataURL(blob);
        });
    } catch { return null; }
};

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
    return <label className="flex items-center gap-2 text-xs"><Checkbox checked={checked} onCheckedChange={v => onChange(v === true)} />{label}</label>;
}

export function StockReportDialog({ open, onOpenChange, rows }: { open: boolean; onOpenChange: (v: boolean) => void; rows: StockRow[] }) {
    const profile = useBusinessProfile();
    const { toast } = useToast();
    const ref = useRef<HTMLDivElement>(null);
    const [cfg, setCfg] = useState<Config>(load);
    const [customer, setCustomer] = useState(ALL);
    const [excluded, setExcluded] = useState<Set<string>>(new Set());
    const [busy, setBusy] = useState<string | null>(null);

    useEffect(() => { try { localStorage.setItem(STORE_KEY, JSON.stringify({ ...cfg, note: '' })); } catch { /* storage blocked */ } }, [cfg]);
    const set = <K extends keyof Config>(k: K, v: Config[K]) => setCfg(c => ({ ...c, [k]: v }));
    const setKind = (kind: ReportKind) => setCfg(c => ({ ...c, kind, title: Object.values(TITLES).includes(c.title) ? TITLES[kind] : c.title }));

    const customers = useMemo(() => Array.from(new Set(rows.filter(r => r.kind === 'box' && r.customer).map(r => r.customer))).sort(), [rows]);
    const candidates = rows.filter(r => inReport(cfg.kind, r.kind)
        && (r.kind !== 'box' || customer === ALL || r.customer === customer)
        && (!cfg.hideZero || r.onHand > 0));
    const chosen = candidates.filter(r => !excluded.has(r.id));
    const boxes = chosen.filter(r => r.kind === 'box');
    const papers = chosen.filter(r => r.kind === 'paper');
    const others = chosen.filter(r => r.kind === 'material');
    const colsFor = (k: 'box' | 'paper' | 'material') => COLS[k].filter(c => c.always || cfg.cols[c.key]);

    const totals = {
        pcs: boxes.reduce((t, r) => t + r.onHand, 0),
        kg: papers.reduce((t, r) => t + r.onHand, 0),
        attention: chosen.filter(r => r.status !== 'ok').length,
    };
    const summary: [string, string][] = [];
    if (boxes.length) summary.push(['Finished goods', `${n(totals.pcs, 'pcs')} pcs · ${boxes.length} items`]);
    if (papers.length) summary.push(['Paper', `${n(totals.kg, 'kg')} kg · ${papers.length} reels`]);
    if (others.length) summary.push(['Other materials', `${others.length} items`]);
    if (totals.attention) summary.push(['Low / out of stock', `${totals.attention} item(s)`]);

    const now = new Date();
    const dateAd = now.toLocaleDateString('en-CA');
    const dateBs = toNepaliDate(now.toISOString());
    const fileBase = `${cfg.title.replace(/[^a-z0-9]+/gi, '-')}-${dateAd}`;

    const buildPdf = async () => {
        const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
        const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
        const W = doc.internal.pageSize.getWidth();
        const M = 14;
        let y = 14;
        if (cfg.letterhead) {
            const logo = cfg.logo ? await loadLogo(profile.logoURL) : null;
            if (logo) { try { doc.addImage(logo, M, 10, 18, 18, undefined, 'FAST'); } catch { /* unsupported image */ } }
            y = drawPdfLetterhead(doc, profile, { x: W / 2, y: 16, align: 'center' }) + 4;
            doc.setDrawColor(30); doc.setLineWidth(0.4); doc.line(M, y, W - M, y);
            y += 8;
        }
        doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(20);
        doc.text(cfg.title.toUpperCase(), W / 2, y, { align: 'center' });
        y += 7;
        doc.setFontSize(9); doc.setFont('helvetica', 'normal');
        if (customer !== ALL && cfg.kind !== 'paper') doc.text(`Customer: ${customer}`, M, y);
        if (cfg.showDate) doc.text(`Date: ${dateBs} BS (${dateAd})`, W - M, y, { align: 'right' });
        y += 5;
        if (cfg.summary && summary.length) {
            const boxW = (W - 2 * M - (summary.length - 1) * 3) / summary.length;
            summary.forEach(([label, value], i) => {
                const x = M + i * (boxW + 3);
                doc.setFillColor(241, 245, 249); doc.roundedRect(x, y, boxW, 14, 1.5, 1.5, 'F');
                doc.setFontSize(7.5); doc.setTextColor(90); doc.text(label.toUpperCase(), x + 3, y + 5);
                doc.setFontSize(10.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(20); doc.text(value, x + 3, y + 11);
                doc.setFont('helvetica', 'normal');
            });
            y += 19;
        }
        const table = (heading: string, list: StockRow[], kind: 'box' | 'paper' | 'material') => {
            if (!list.length) return;
            const cols = colsFor(kind);
            doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(20);
            doc.text(heading, M, y + 3);
            const total = list.reduce((t, r) => t + r.onHand, 0);
            autoTable(doc, {
                startY: y + 5,
                margin: { left: M, right: M },
                head: [['S.N.', ...cols.map(c => c.label)]],
                body: list.map((r, i) => [String(i + 1), ...cols.map(c => c.get(r))]),
                foot: [['', ...cols.map((c, i) => (i === 0 ? 'Total' : c.key === 'onHand' && kind !== 'material' ? n(total, kind === 'box' ? 'pcs' : 'kg') : ''))]],
                theme: 'grid',
                styles: { fontSize: 8.5, cellPadding: 2, lineColor: [200, 200, 200], textColor: 20 },
                headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold' },
                footStyles: { fillColor: [241, 245, 249], textColor: 20, fontStyle: 'bold' },
                columnStyles: Object.fromEntries([[0, { halign: 'center', cellWidth: 10 }], ...cols.map((c, i) => [i + 1, { halign: c.align }])]),
                didParseCell: data => {
                    if (data.section !== 'body' || data.column.index === 0) return;
                    const col = cols[data.column.index - 1];
                    if (col.key === 'status') {
                        data.cell.styles.textColor = STATUS_RGB[list[data.row.index].status];
                        data.cell.styles.fontStyle = 'bold';
                    }
                },
            });
            y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
        };
        table('Finished Goods', boxes, 'box');
        table('Raw Material (Paper)', papers, 'paper');
        table('Other Raw Materials', others, 'material');
        doc.setFontSize(8); doc.setTextColor(80);
        if (cfg.note.trim()) {
            const lines = doc.splitTextToSize(cfg.note.trim(), W - 2 * M);
            doc.text(lines, M, y); y += lines.length * 4 + 2;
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
        a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
        URL.revokeObjectURL(url);
    };
    const run = async (key: string, fn: () => Promise<void>) => {
        setBusy(key);
        try { await fn(); } catch (e) {
            if ((e as Error)?.name !== 'AbortError') toast({ title: 'Export failed', description: String((e as Error)?.message || e), variant: 'destructive' });
        } finally { setBusy(null); }
    };
    const canShare = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';
    const share = () => run('share', async () => {
        const file = new File([(await buildPdf()).output('blob')], `${fileBase}.pdf`, { type: 'application/pdf' });
        if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: cfg.title });
        else { download(file, file.name); toast({ title: 'Sharing not supported here', description: 'The PDF was downloaded instead.' }); }
    });

    const th = (align: string) => ({ padding: '7px 6px', textAlign: align, fontWeight: 600 } as React.CSSProperties);
    const td = (align: string) => ({ padding: '6px', borderBottom: '1px solid #e5e7eb', textAlign: align } as React.CSSProperties);
    const htmlTable = (heading: string, list: StockRow[], kind: 'box' | 'paper' | 'material') => {
        if (!list.length) return null;
        const cols = colsFor(kind);
        const total = list.reduce((t, r) => t + r.onHand, 0);
        return (
            <div style={{ marginTop: 14 }}>
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>{heading}</div>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead><tr style={{ background: '#1e293b', color: '#fff' }}>
                        <th style={th('center')}>S.N.</th>{cols.map(c => <th key={c.key} style={th(c.align)}>{c.label}</th>)}
                    </tr></thead>
                    <tbody>{list.map((r, i) => (
                        <tr key={r.id} style={{ background: i % 2 ? '#f8fafc' : '#fff' }}>
                            <td style={td('center')}>{i + 1}</td>
                            {cols.map(c => (
                                <td key={c.key} style={{ ...td(c.align), fontWeight: c.always || c.key === 'onHand' ? 600 : 400 }}>
                                    {c.key === 'status'
                                        ? <span style={{ background: STATUS_CSS[r.status].bg, color: STATUS_CSS[r.status].fg, padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 600 }}>{STATUS_TEXT[r.status]}</span>
                                        : c.get(r)}
                                </td>
                            ))}
                        </tr>
                    ))}</tbody>
                    <tfoot><tr style={{ background: '#f1f5f9', fontWeight: 700 }}>
                        <td style={{ padding: '7px 6px' }} />
                        {cols.map((c, i) => <td key={c.key} style={{ padding: '7px 6px', textAlign: c.align }}>{i === 0 ? 'Total' : c.key === 'onHand' && kind !== 'material' ? n(total, kind === 'box' ? 'pcs' : 'kg') : ''}</td>)}
                    </tr></tfoot>
                </table>
            </div>
        );
    };

    const colChoices = cfg.kind === 'paper' ? COLS.paper : COLS.box;
    const nothing = chosen.length === 0;

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-6xl max-h-[94vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Stock report</DialogTitle>
                    <DialogDescription>Pick the report, the items and the columns. PDF, image or share straight to WhatsApp or email.</DialogDescription>
                </DialogHeader>
                <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
                    <div className="space-y-4 text-sm">
                        <Tabs value={cfg.kind} onValueChange={v => setKind(v as ReportKind)}>
                            <TabsList className="w-full"><TabsTrigger value="box" className="flex-1">Finished</TabsTrigger><TabsTrigger value="paper" className="flex-1">Raw material</TabsTrigger><TabsTrigger value="both" className="flex-1">Combined</TabsTrigger></TabsList>
                        </Tabs>
                        <div className="space-y-1"><Label className="text-xs">Title</Label><Input value={cfg.title} onChange={e => set('title', e.target.value)} className="h-8" /></div>
                        {cfg.kind !== 'paper' && customers.length > 0 && (
                            <div className="space-y-1">
                                <Label className="text-xs">Customer (finished goods)</Label>
                                <Select value={customer} onValueChange={setCustomer}>
                                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                                    <SelectContent><SelectItem value={ALL}>All customers</SelectItem>{customers.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                                </Select>
                            </div>
                        )}
                        <div className="space-y-1.5">
                            <Label className="text-xs">Show</Label>
                            <Toggle checked={cfg.letterhead} onChange={v => set('letterhead', v)} label="Company letterhead" />
                            {cfg.letterhead && profile.logoURL && <Toggle checked={cfg.logo} onChange={v => set('logo', v)} label="Logo" />}
                            <Toggle checked={cfg.showDate} onChange={v => set('showDate', v)} label="Report date (BS / AD)" />
                            <Toggle checked={cfg.summary} onChange={v => set('summary', v)} label="Summary boxes" />
                            <Toggle checked={cfg.hideZero} onChange={v => set('hideZero', v)} label="Hide items with no stock" />
                        </div>
                        <div className="space-y-1.5">
                            <Label className="text-xs">Columns</Label>
                            {colChoices.filter(c => !c.always).map(c => (
                                <Toggle key={c.key} checked={!!cfg.cols[c.key]} label={c.label} onChange={v => set('cols', { ...cfg.cols, [c.key]: v })} />
                            ))}
                        </div>
                        <div className="space-y-1">
                            <div className="flex items-center justify-between">
                                <Label className="text-xs">Items ({chosen.length}/{candidates.length})</Label>
                                <div className="flex gap-2 text-[0.625rem]">
                                    <button type="button" className="underline" onClick={() => setExcluded(new Set())}>All</button>
                                    <button type="button" className="underline" onClick={() => setExcluded(new Set(candidates.map(r => r.id)))}>None</button>
                                </div>
                            </div>
                            <div className="max-h-44 space-y-1 overflow-auto rounded border p-2">
                                {candidates.map(r => (
                                    <Toggle key={r.id} checked={!excluded.has(r.id)} label={r.name}
                                        onChange={v => setExcluded(s => { const x = new Set(s); if (v) x.delete(r.id); else x.add(r.id); return x; })} />
                                ))}
                            </div>
                        </div>
                        <div className="space-y-1"><Label className="text-xs">Note (optional)</Label><Textarea rows={2} value={cfg.note} onChange={e => set('note', e.target.value)} className="text-xs" /></div>
                        <div className="flex flex-wrap gap-2">
                            <Button variant="outline" size="sm" disabled={nothing || !!busy} onClick={() => run('pdf', async () => { (await buildPdf()).save(`${fileBase}.pdf`); })}>
                                {busy === 'pdf' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}PDF
                            </Button>
                            <Button variant="outline" size="sm" disabled={nothing || !!busy} onClick={() => run('img', async () => download(await buildImage(), `${fileBase}.png`))}>
                                {busy === 'img' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ImageIcon className="mr-2 h-4 w-4" />}Image
                            </Button>
                            <Button size="sm" disabled={nothing || !!busy} onClick={share}>
                                {busy === 'share' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : canShare ? <Share2 className="mr-2 h-4 w-4" /> : <Download className="mr-2 h-4 w-4" />}Share PDF
                            </Button>
                        </div>
                    </div>
                    {/* The image export captures this block; fixed colours so dark mode doesn't leak in. */}
                    <div className="overflow-x-auto rounded border bg-muted/30 p-2">
                        <div ref={ref} style={{ background: '#fff', color: '#111', width: 794, padding: 36, fontFamily: 'Helvetica, Arial, sans-serif' }}>
                            {cfg.letterhead && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: 14, borderBottom: '2px solid #1e293b', paddingBottom: 10, marginBottom: 14 }}>
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    {cfg.logo && profile.logoURL && <img src={profile.logoURL} alt="" crossOrigin="anonymous" style={{ height: 56, width: 56, objectFit: 'contain' }} />}
                                    <div style={{ flex: 1, textAlign: 'center' }}>
                                        <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: 0.5 }}>{(profile.nameEn || '').toUpperCase()}</div>
                                        {profile.nameNp && <div style={{ fontSize: 14 }}>{profile.nameNp}</div>}
                                        {profile.address && <div style={{ fontSize: 11, color: '#444' }}>{profile.address}</div>}
                                        {(profile.phone || profile.pan) && <div style={{ fontSize: 11, color: '#444' }}>{[profile.phone && `Tel: ${profile.phone}`, profile.pan && `PAN: ${profile.pan}`].filter(Boolean).join(' · ')}</div>}
                                    </div>
                                    {cfg.logo && profile.logoURL && <div style={{ width: 56 }} />}
                                </div>
                            )}
                            <div style={{ textAlign: 'center', fontSize: 17, fontWeight: 700, marginBottom: 8, letterSpacing: 1 }}>{cfg.title.toUpperCase()}</div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                                <span>{customer !== ALL && cfg.kind !== 'paper' ? <><b>Customer:</b> {customer}</> : ''}</span>
                                {cfg.showDate && <span><b>Date:</b> {dateBs} BS ({dateAd})</span>}
                            </div>
                            {cfg.summary && summary.length > 0 && (
                                <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
                                    {summary.map(([label, value]) => (
                                        <div key={label} style={{ flex: 1, background: '#f1f5f9', borderRadius: 6, padding: '8px 10px' }}>
                                            <div style={{ fontSize: 10, color: '#555', textTransform: 'uppercase' }}>{label}</div>
                                            <div style={{ fontSize: 15, fontWeight: 700 }}>{value}</div>
                                        </div>
                                    ))}
                                </div>
                            )}
                            {nothing && <div style={{ padding: 30, textAlign: 'center', color: '#666', fontSize: 12 }}>No items selected.</div>}
                            {htmlTable('Finished Goods', boxes, 'box')}
                            {htmlTable('Raw Material (Paper)', papers, 'paper')}
                            {htmlTable('Other Raw Materials', others, 'material')}
                            {cfg.note.trim() && <div style={{ fontSize: 11, marginTop: 12, whiteSpace: 'pre-wrap' }}>{cfg.note.trim()}</div>}
                            <div style={{ fontSize: 10, color: '#777', marginTop: 8 }}>Generated on {now.toLocaleString()}</div>
                        </div>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}
