'use client';

import { useMemo, useRef, useState } from 'react';
import { Download, FileText, Image as ImageIcon, Loader2, Share2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useBusinessProfile } from '@/hooks/use-business-profile';
import { useToast } from '@/hooks/use-toast';
import { customerOf, orderStatusRows, type OrderStatusRow, type PlanResult } from '@/lib/paper-planning';
import { drawPdfLetterhead } from '@/lib/pdf-letterhead';
import { toNepaliDate } from '@/lib/utils';

const ALL = '__all__';

const n = (v: number) => v.toLocaleString('en-IN');

const STATUS_STYLE: Record<OrderStatusRow['status'], { bg: string; fg: string; rgb: [number, number, number] }> = {
    'Ready to dispatch': { bg: '#dcfce7', fg: '#166534', rgb: [22, 101, 52] },
    'Partly ready': { bg: '#fef3c7', fg: '#92400e', rgb: [146, 64, 14] },
    'In production': { bg: '#dbeafe', fg: '#1e40af', rgb: [30, 64, 175] },
};

const fileSafe = (s: string) => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'All';

export function OrderStatusReport({ open, onOpenChange, result }: {
    open: boolean; onOpenChange: (v: boolean) => void; result: PlanResult;
}) {
    const profile = useBusinessProfile();
    const { toast } = useToast();
    const ref = useRef<HTMLDivElement>(null);
    const [customer, setCustomer] = useState<string>(ALL);
    const [busy, setBusy] = useState<string | null>(null);

    const customers = useMemo(() => Array.from(new Set(
        result.rows.filter(r => r.product && r.totalQty > 0).map(r => customerOf(r.product))
    )).sort(), [result.rows]);

    const selected = customer === ALL || !customers.includes(customer) ? null : customer;
    const rows = useMemo(() => orderStatusRows(result, selected), [result, selected]);
    const totals = rows.reduce((t, r) => ({
        order: t.order + r.orderQty, ready: t.ready + r.readyQty, progress: t.progress + r.inProgressQty,
    }), { order: 0, ready: 0, progress: 0 });

    const now = new Date();
    const dateAd = now.toLocaleDateString('en-CA');
    const dateBs = toNepaliDate(now.toISOString());
    const fileBase = `Order-Status-${fileSafe(selected || 'All-customers')}-${dateAd}`;

    const buildPdf = async () => {
        const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
        const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
        const W = doc.internal.pageSize.getWidth();
        const M = 14;
        let y = drawPdfLetterhead(doc, profile, { x: W / 2, y: 16, align: 'center' }) + 4;

        doc.setDrawColor(30); doc.setLineWidth(0.4); doc.line(M, y, W - M, y);
        y += 8;
        doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(20);
        doc.text('ORDER STATUS REPORT', W / 2, y, { align: 'center' });
        y += 8;
        doc.setFontSize(9); doc.setFont('helvetica', 'normal');
        doc.text(`Customer: ${selected || 'All customers'}`, M, y);
        doc.text(`Date: ${dateBs} BS (${dateAd})`, W - M, y, { align: 'right' });
        y += 4;

        autoTable(doc, {
            startY: y,
            margin: { left: M, right: M },
            head: [['S.N.', 'Product', 'Size', 'Ply', 'Order Qty', 'Ready to Dispatch', 'In Progress', 'Status']],
            body: rows.map((r, i) => [String(i + 1), r.productName, r.size, r.ply, n(r.orderQty), n(r.readyQty), n(r.inProgressQty), r.status]),
            foot: [['', 'Total', '', '', n(totals.order), n(totals.ready), n(totals.progress), '']],
            theme: 'grid',
            styles: { fontSize: 8.5, cellPadding: 2, lineColor: [200, 200, 200], textColor: 20 },
            headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold' },
            footStyles: { fillColor: [241, 245, 249], textColor: 20, fontStyle: 'bold' },
            columnStyles: {
                0: { halign: 'center', cellWidth: 10 }, 3: { halign: 'center', cellWidth: 10 },
                4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { fontStyle: 'bold' },
            },
            didParseCell: data => {
                if (data.section === 'body' && data.column.index === 7) {
                    const style = STATUS_STYLE[data.cell.raw as OrderStatusRow['status']];
                    if (style) data.cell.styles.textColor = style.rgb;
                }
            },
        });

        const end = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
        doc.setFontSize(8); doc.setFont('helvetica', 'normal'); doc.setTextColor(90);
        doc.text('Ready to Dispatch = finished boxes in stock for the order. In Progress = still being manufactured.', M, end);
        doc.text(`Generated on ${now.toLocaleString()}`, M, end + 5);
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
            await navigator.share({ files: [file], title: 'Order Status Report' });
        } else {
            download(file, file.name);
            toast({ title: 'Sharing not supported here', description: 'The PDF was downloaded instead. Attach it in WhatsApp or email.' });
        }
    });

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Order status report</DialogTitle>
                    <DialogDescription>
                        For customers: ready-to-dispatch and in-progress quantities only. No weights, paper or prices are included.
                        The customer is the one set on each product.
                    </DialogDescription>
                </DialogHeader>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                    <div className="space-y-1">
                        <Label className="text-xs">Customer</Label>
                        <Select value={selected ?? ALL} onValueChange={setCustomer}>
                            <SelectTrigger className="w-64"><SelectValue /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value={ALL}>All customers</SelectItem>
                                {customers.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                            </SelectContent>
                        </Select>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Button variant="outline" disabled={!rows.length || !!busy}
                            onClick={() => run('pdf', async () => { (await buildPdf()).save(`${fileBase}.pdf`); })}>
                            {busy === 'pdf' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}PDF
                        </Button>
                        <Button variant="outline" disabled={!rows.length || !!busy}
                            onClick={() => run('img', async () => download(await buildImage(), `${fileBase}.png`))}>
                            {busy === 'img' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ImageIcon className="mr-2 h-4 w-4" />}Image
                        </Button>
                        <Button disabled={!rows.length || !!busy} onClick={share}>
                            {busy === 'share' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : canShareFiles ? <Share2 className="mr-2 h-4 w-4" /> : <Download className="mr-2 h-4 w-4" />}
                            Share PDF
                        </Button>
                    </div>
                </div>

                {/* The image export captures exactly this block. Fixed colours,
                    not theme tokens, so it looks the same in dark mode. */}
                <div className="overflow-x-auto rounded border">
                    <div ref={ref} style={{ background: '#fff', color: '#111', width: 794, padding: 36, fontFamily: 'Helvetica, Arial, sans-serif' }}>
                        <div style={{ textAlign: 'center', borderBottom: '2px solid #1e293b', paddingBottom: 10 }}>
                            <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: 0.5 }}>{(profile.nameEn || '').toUpperCase()}</div>
                            {profile.nameNp && <div style={{ fontSize: 14 }}>{profile.nameNp}</div>}
                            {profile.address && <div style={{ fontSize: 11, color: '#444' }}>{profile.address}</div>}
                            {profile.pan && <div style={{ fontSize: 11, color: '#444' }}>PAN: {profile.pan}</div>}
                        </div>
                        <div style={{ textAlign: 'center', fontSize: 17, fontWeight: 700, margin: '16px 0 10px', letterSpacing: 1 }}>ORDER STATUS REPORT</div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 10 }}>
                            <span><b>Customer:</b> {selected || 'All customers'}</span>
                            <span><b>Date:</b> {dateBs} BS ({dateAd})</span>
                        </div>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                            <thead>
                                <tr style={{ background: '#1e293b', color: '#fff' }}>
                                    {['S.N.', 'Product', 'Size', 'Ply', 'Order Qty', 'Ready to Dispatch', 'In Progress', 'Status'].map((h, i) => (
                                        <th key={h} style={{ padding: '7px 6px', textAlign: i >= 4 && i <= 6 ? 'right' : i === 0 || i === 3 ? 'center' : 'left', fontWeight: 600 }}>{h}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {rows.length === 0 && (
                                    <tr><td colSpan={8} style={{ padding: 20, textAlign: 'center', color: '#666' }}>No orders for this customer.</td></tr>
                                )}
                                {rows.map((r, i) => {
                                    const st = STATUS_STYLE[r.status];
                                    const td = { padding: '6px', borderBottom: '1px solid #e5e7eb' } as const;
                                    return (
                                        <tr key={i} style={{ background: i % 2 ? '#f8fafc' : '#fff' }}>
                                            <td style={{ ...td, textAlign: 'center' }}>{i + 1}</td>
                                            <td style={{ ...td, fontWeight: 600 }}>{r.productName}</td>
                                            <td style={td}>{r.size}</td>
                                            <td style={{ ...td, textAlign: 'center' }}>{r.ply}</td>
                                            <td style={{ ...td, textAlign: 'right' }}>{n(r.orderQty)}</td>
                                            <td style={{ ...td, textAlign: 'right', color: '#166534', fontWeight: 600 }}>{n(r.readyQty)}</td>
                                            <td style={{ ...td, textAlign: 'right', color: '#1e40af', fontWeight: 600 }}>{n(r.inProgressQty)}</td>
                                            <td style={td}>
                                                <span style={{ background: st.bg, color: st.fg, padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap' }}>{r.status}</span>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                            {rows.length > 0 && (
                                <tfoot>
                                    <tr style={{ background: '#f1f5f9', fontWeight: 700 }}>
                                        <td colSpan={4} style={{ padding: '7px 6px' }}>Total</td>
                                        <td style={{ padding: '7px 6px', textAlign: 'right' }}>{n(totals.order)}</td>
                                        <td style={{ padding: '7px 6px', textAlign: 'right', color: '#166534' }}>{n(totals.ready)}</td>
                                        <td style={{ padding: '7px 6px', textAlign: 'right', color: '#1e40af' }}>{n(totals.progress)}</td>
                                        <td />
                                    </tr>
                                </tfoot>
                            )}
                        </table>
                        <div style={{ fontSize: 10, color: '#555', marginTop: 14 }}>
                            Ready to Dispatch = finished boxes in stock for the order. In Progress = still being manufactured.
                        </div>
                        <div style={{ fontSize: 10, color: '#777', marginTop: 4 }}>Generated on {now.toLocaleString()}</div>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}
