'use client';
import React, { useState, useEffect, useMemo } from 'react';
import type { Party, PartyType, Product, EstimateInvoiceItem, EstimatedInvoice, AccountOwnership } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { CalendarIcon, ChevronsUpDown, Check, PlusCircle, Trash2, Printer, Save, Loader2, Plus, ChevronDown, X } from 'lucide-react';
import { cn, toWords, toNepaliDate, generateNextEstimateInvoiceNumber, generateId } from '@/lib/utils';
import { reserveNumberFor } from '@/services/number-reservation-service';
import { drawPdfLetterhead } from '@/lib/pdf-letterhead';
import { useBusinessProfile } from '@/hooks/use-business-profile';
import { format } from 'date-fns';
import { useToast } from '@/hooks/use-toast';
import { onPartiesUpdate, addParty, updateParty } from '@/services/party-service';
import { onProductsUpdate, addProduct } from '@/services/product-service';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandList, CommandItem } from '@/components/ui/command';
import { DualCalendar } from '@/components/ui/dual-calendar';
import { useAuth } from '@/hooks/use-auth';
import { useOwnershipScope } from '@/hooks/use-ownership-scope';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { addEstimatedInvoice, onEstimatedInvoicesUpdate, updateEstimatedInvoice } from '@/services/estimate-invoice-service';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Card } from '@/components/ui/card';
import { InvoiceView } from './invoice-view';
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area';

/**
 * A number box that shows what is typed (blank, "0.", "12.") instead of
 * snapping back to 0, which made clearing a quantity and retyping it
 * produce "05". Empty means 0 to the caller.
 */
function NumberBox({ value, onValue, className }: { value: number; onValue: (n: number) => void; className?: string }) {
    const [text, setText] = useState(value ? String(value) : '');
    useEffect(() => {
        // Follow outside changes (e.g. a rate filled from the last price).
        if ((parseFloat(text) || 0) !== (value || 0)) setText(value ? String(value) : '');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [value]);
    return (
        <Input type="text" inputMode="decimal" placeholder="0" value={text} className={className}
            onChange={e => {
                const t = e.target.value.replace(/[^0-9.]/g, '');
                setText(t);
                onValue(parseFloat(t) || 0);
            }} />
    );
}

interface InvoiceCalculatorProps {
  invoiceToEdit?: EstimatedInvoice;
  onSaveSuccess: () => void;
}

export function InvoiceCalculator({ invoiceToEdit, onSaveSuccess }: InvoiceCalculatorProps) {
    const [date, setDate] = useState<Date>(new Date());
    const [party, setParty] = useState<Party | null>(null);
    const [invoiceNumber, setInvoiceNumber] = useState('');
    const [items, setItems] = useState<EstimateInvoiceItem[]>([]);
    
    const [allInvoices, setAllInvoices] = useState<EstimatedInvoice[]>([]);
    const [products, setProducts] = useState<Product[]>([]);
    const [parties, setParties] = useState<Party[]>([]);

    const { toast } = useToast();
    const companyProfile = useBusinessProfile();
    const { user } = useAuth();
    const { allowedOwnerships, inScope } = useOwnershipScope('finance');

    const [isPartyDialogOpen, setIsPartyDialogOpen] = useState(false);
    const [partyForm, setPartyForm] = useState({ name: '', type: 'Customer' as PartyType, ownership: '' as AccountOwnership, address: '', panNumber: '' });
    const [editingParty, setEditingParty] = useState<Party | null>(null);
    const [partySearch, setPartySearch] = useState('');
    
    const [isProductDialogOpen, setIsProductDialogOpen] = useState(false);
    const [productForm, setProductForm] = useState({ name: '', rate: '' });
    const [productSearch, setProductSearch] = useState('');
    const [activeRowIndex, setActiveRowIndex] = useState<number | null>(null);

    const [isSaving, setIsSaving] = useState(false);
    const [isPartyPopoverOpen, setIsPartyPopoverOpen] = useState(false);
    
    const [isPreviewOpen, setIsPreviewOpen] = useState(false);
    const printRef = React.useRef<HTMLDivElement>(null);
    const [isExporting, setIsExporting] = useState(false);
    
    useEffect(() => {
        const unsubs = [
            onEstimatedInvoicesUpdate(setAllInvoices),
            onPartiesUpdate(setParties),
            onProductsUpdate(setProducts)
        ];
        if (!invoiceToEdit) {
            setItems([{ id: generateId(), productName: '', quantity: 0, rate: 0, gross: 0 }]);
        }
        return () => unsubs.forEach(u => u());
    }, [invoiceToEdit]);
    
    // 1. Initialize core data for EDIT mode
    useEffect(() => {
        if (invoiceToEdit) {
          setDate(new Date(invoiceToEdit.date));
          setInvoiceNumber(invoiceToEdit.invoiceNumber);
          setItems(invoiceToEdit.items);
        }
    }, [invoiceToEdit]);

    // 2. Resolve party for EDIT mode
    useEffect(() => {
        if (invoiceToEdit && parties.length > 0 && !party) {
            const matched = parties.find(p => p.name.toLowerCase().trim() === invoiceToEdit.partyName.toLowerCase().trim());
            if (matched) setParty(matched);
        }
    }, [invoiceToEdit, parties, party]);

    // 3. Number preview for NEW invoices, suggested once per date. It used to
    //    depend on the live invoice list, so every invoice anyone else saved
    //    re-ran it and overwrote the number in the open form.
    const suggestedForDate = React.useRef<string | null>(null);
    useEffect(() => {
        if (invoiceToEdit) return;
        const key = `${date.toISOString().slice(0, 10)}|${allInvoices.length > 0}`;
        if (suggestedForDate.current === key) return;
        suggestedForDate.current = key;
        generateNextEstimateInvoiceNumber(allInvoices, date.toISOString()).then(setInvoiceNumber);
    }, [invoiceToEdit, date, allInvoices]);
    
    const filteredParties = useMemo(() => {
        return parties
            .filter(p => inScope(p.ownership))
            .sort((a, b) => a.name.localeCompare(b.name));
    }, [parties, allowedOwnerships]);

    const filteredProducts = useMemo(() => {
        return products
            .filter(p => !p.partyId || filteredParties.some(party => party.id === p.partyId))
            .sort((a, b) => a.name.localeCompare(b.name));
    }, [products, filteredParties]);
    
    const handlePartySelect = (selectedPartyId: string) => {
        const selected = filteredParties.find(c => c.id === selectedPartyId);
        setParty(selected || null);
        setIsPartyPopoverOpen(false);
    };

    const handleOpenPartyDialog = (partyToEdit: Party | null = null, searchName: string = '') => {
        if (partyToEdit) {
            setEditingParty(partyToEdit);
            setPartyForm({ name: partyToEdit.name, type: partyToEdit.type, ownership: partyToEdit.ownership, address: partyToEdit.address || '', panNumber: partyToEdit.panNumber || '' });
        } else {
            setEditingParty(null);
            setPartyForm({ 
                name: searchName, 
                type: 'Customer', 
                ownership: allowedOwnerships.includes('Shivam') ? 'Shivam' : (allowedOwnerships[0] || 'Both'), 
                address: '', 
                panNumber: '' 
            });
        }
        setIsPartyPopoverOpen(false);
        setIsPartyDialogOpen(true);
    };

    const handleSubmitParty = async () => {
        if (!user || !partyForm.name) return;
        try {
            if (editingParty) {
                await updateParty(editingParty.id, { ...partyForm, lastModifiedBy: user.username });
                toast({ title: 'Party Updated' });
            } else {
                await addParty({ ...partyForm, createdBy: user.username });
                toast({ title: 'New party added.' });
            }
            setIsPartyDialogOpen(false);
        } catch {
            toast({ title: 'Error', variant: 'destructive' });
        }
    };

    const handleSubmitProduct = async () => {
        if (!user || !productForm.name || !party) {
            toast({ title: 'Error', description: 'Product name and a selected customer are required.', variant: 'destructive' });
            return;
        }
        try {
            const newId = await addProduct({
                name: productForm.name,
                rate: parseFloat(productForm.rate) || 0,
                partyId: party.id,
                partyName: party.name,
                partyAddress: party.address || '',
                specification: {},
                createdBy: user.username,
                createdAt: new Date().toISOString(),
                ownership: party.ownership
            });
            
            if (activeRowIndex !== null) {
                handleItemChange(activeRowIndex, 'productName', productForm.name);
            }
            
            toast({ title: 'Product Added', description: `${productForm.name} saved to catalog.` });
            setIsProductDialogOpen(false);
            setProductForm({ name: '', rate: '' });
        } catch {
            toast({ title: 'Error', variant: 'destructive' });
        }
    };
    
    // The rate this customer was last charged for a product (their most recent
    // estimate containing it), so a repeat order starts from the last price
    // rather than the catalog rate.
    const lastPriceFor = (productName: string): { rate: number; date: string; invoiceNumber: string } | null => {
        if (!party || !productName) return null;
        const name = productName.toLowerCase().trim();
        const customer = party.name.toLowerCase().trim();
        const past = allInvoices
            .filter(inv => inv.id !== invoiceToEdit?.id && (inv.partyName || '').toLowerCase().trim() === customer)
            .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        for (const inv of past) {
            const line = (inv.items || []).find(i => (i.productName || '').toLowerCase().trim() === name && Number(i.rate) > 0);
            if (line) return { rate: Number(line.rate), date: inv.date, invoiceNumber: inv.invoiceNumber };
        }
        return null;
    };

    const handleItemChange = (index: number, field: keyof EstimateInvoiceItem, value: any) => {
        const newItems = [...items];
        const item = { ...newItems[index], [field]: value };
        if (field === 'productName') {
            // Last price charged to this customer, else the catalog rate, else
            // blank - never the previous product's rate left in the row.
            const last = lastPriceFor(value);
            const product = products.find(p => p.name === value);
            item.rate = last?.rate ?? (Number(product?.rate) || 0);
        }
        item.gross = (item.quantity || 0) * (item.rate || 0);
        newItems[index] = item;
        setItems(newItems);
    };

    const invoiceData = useMemo(() => {
        const totalQuantity = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
        const grossTotal = items.reduce((sum, item) => sum + item.gross, 0);
        const vatTotal = grossTotal * 0.13;
        const netTotal = grossTotal + vatTotal;
        return {
            invoiceNumber, 
            date: date.toISOString(), 
            party, 
            items, 
            totalQuantity, 
            grossTotal, 
            vatTotal, 
            netTotal,
            amountInWords: toWords(netTotal), 
            createdBy: user?.username,
            ownership: party?.ownership || 'Both'
        }
    }, [items, party, date, invoiceNumber, user]);
    
    const handleSaveInvoice = async () => {
        if (!user || !party || items.length === 0) return;
        const incomplete = items.filter(i => i.productName && (!(Number(i.quantity) > 0) || !(Number(i.rate) > 0)));
        if (incomplete.length) {
            toast({ title: 'Check quantity and rate', description: `Enter a quantity and rate for: ${incomplete.map(i => i.productName).join(', ')}.`, variant: 'destructive' });
            return;
        }
        setIsSaving(true);
        try {
            const dataToSave = {
                invoiceNumber,
                date: invoiceData.date,
                partyName: party.name,
                panNumber: party.panNumber,
                items: invoiceData.items,
                grossTotal: invoiceData.grossTotal,
                vatTotal: invoiceData.vatTotal,
                netTotal: invoiceData.netTotal,
                amountInWords: invoiceData.amountInWords,
                createdBy: user.username,
                createdAt: invoiceToEdit?.createdAt || new Date().toISOString(),
                ownership: party.ownership
            };

            if (invoiceToEdit) {
                 await updateEstimatedInvoice(invoiceToEdit.id, dataToSave);
                 toast({ title: 'Estimate invoice updated.' });
                 onSaveSuccess();
            } else {
                // Reserved atomically at save - the number on screen while
                // filling the form is only a preview from this client's list.
                const reserved = await reserveNumberFor(
                    'estimateInvoice', 'EST-', allInvoices.map(i => i.invoiceNumber), date.toISOString(),
                );
                await addEstimatedInvoice({ ...dataToSave, invoiceNumber: reserved });
                toast({ title: `Estimate invoice ${reserved} saved.` });
                setDate(new Date());
                setParty(null);
                setItems([{ id: generateId(), productName: '', quantity: 0, rate: 0, gross: 0 }]);
            }
        } catch {
            toast({ title: 'Error', variant: 'destructive' });
        } finally {
            setIsSaving(false);
        }
    };
    
    const handleExportPdf = async () => {
        if (!invoiceData.party) return;
        setIsExporting(true);
        try {
            const { jsPDF } = await import('jspdf');
            const { default: autoTable } = await import('jspdf-autotable');
            // Was `new jsPDF()` straight into autoTable at startY 65: no
            // letterhead, no invoice number, no party, no date, no total -
            // just an item table below 65mm of blank paper.
            const doc = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
            const pageWidth = doc.internal.pageSize.getWidth();
            const M = 14;

            const headEnd = drawPdfLetterhead(doc, companyProfile, {
                x: pageWidth / 2, y: 15, align: 'center',
                nameSize: 14, detailSize: 9, showPan: false,
            });

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(13);
            doc.text('ESTIMATE INVOICE', pageWidth / 2, headEnd + 8, { align: 'center' });

            let y = headEnd + 17;
            doc.setFontSize(9);
            doc.setFont('helvetica', 'normal');
            doc.text(`Invoice No: ${invoiceData.invoiceNumber}`, M, y);
            doc.text(
                `Date: ${toNepaliDate(invoiceData.date)} BS (${new Date(invoiceData.date).toLocaleDateString('en-CA')})`,
                pageWidth - M, y, { align: 'right' }
            );
            y += 5;
            doc.text(`Party: ${invoiceData.party.name}`, M, y);
            if (invoiceData.party.address) { y += 5; doc.text(`Address: ${invoiceData.party.address}`, M, y); }
            if (invoiceData.party.panNumber) { y += 5; doc.text(`PAN/VAT: ${invoiceData.party.panNumber}`, M, y); }

            autoTable(doc, {
                startY: y + 5,
                head: [['S.N.', 'Particulars', 'Quantity', 'Rate', 'Amount']],
                body: invoiceData.items.map((item, index) => [
                    index + 1,
                    item.productName,
                    item.quantity,
                    Number(item.rate).toLocaleString('en-IN', { minimumFractionDigits: 2 }),
                    Number(item.gross).toLocaleString('en-IN', { minimumFractionDigits: 2 }),
                ]),
                foot: [
                    [{ content: 'Gross Total', colSpan: 4, styles: { halign: 'right' as const } },
                     Number(invoiceData.grossTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })],
                    ...(Number(invoiceData.vatTotal) > 0
                        ? [[{ content: 'VAT', colSpan: 4, styles: { halign: 'right' as const } },
                            Number(invoiceData.vatTotal).toLocaleString('en-IN', { minimumFractionDigits: 2 })]]
                        : []),
                    [{ content: 'Net Total', colSpan: 4, styles: { halign: 'right' as const } },
                     Number(invoiceData.netTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })],
                ],
                theme: 'grid',
                styles: { fontSize: 9 },
                headStyles: { fillColor: [235, 235, 235], textColor: 20, fontStyle: 'bold' },
                footStyles: { fillColor: [248, 248, 248], textColor: 20, fontStyle: 'bold' },
                columnStyles: { 0: { cellWidth: 12, halign: 'center' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
                margin: { left: M, right: M },
            });

            doc.save(`Estimate-${invoiceData.invoiceNumber}.pdf`);
        } catch (error) {
            // Previously try/finally with no catch, so a failure was silent.
            console.error('Estimate invoice export failed', error);
            toast({ title: 'Export Failed', description: 'The invoice PDF could not be created.', variant: 'destructive' });
        } finally {
            setIsExporting(false);
        }
    };

    return (
        <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 items-end">
                <div className="space-y-2"><Label>Document No.</Label><Input value={invoiceNumber} readOnly className="bg-muted/50 h-10 font-mono text-sm" /></div>
                <div className="space-y-2"><Label>Date</Label>
                    <Popover>
                        <PopoverTrigger asChild><Button variant="outline" className="w-full justify-start text-left font-normal h-10"><CalendarIcon className="mr-2 h-4 w-4" />{date ? toNepaliDate(date.toISOString()) : 'Select Date'}</Button></PopoverTrigger>
                        <PopoverContent className="w-auto p-0"><DualCalendar selected={date} onSelect={(d: any) => d && setDate(d)} /></PopoverContent>
                    </Popover>
                </div>
                <div className="space-y-2"><Label>Party Name</Label>
                    <Popover open={isPartyPopoverOpen} onOpenChange={setIsPartyPopoverOpen}>
                        <PopoverTrigger asChild><Button variant="outline" role="combobox" className="w-full justify-between h-10">{party ? party.name : "Select party..."}<ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" /></Button></PopoverTrigger>
                        <PopoverContent className="p-0">
                            <Command>
                                <CommandInput placeholder="Search party..." value={partySearch} onValueChange={setPartySearch} />
                                <CommandList>
                                    <CommandEmpty><Button variant="ghost" className="w-full justify-start" onClick={() => handleOpenPartyDialog(null, partySearch)}><PlusCircle className="mr-2 h-4 w-4" /> Add "{partySearch}"</Button></CommandEmpty>
                                    <CommandGroup>{filteredParties.map(p => (<CommandItem key={p.id} value={p.name} onSelect={() => handlePartySelect(p.id)}><Check className={cn("mr-2 h-4 w-4", party?.id === p.id ? "opacity-100" : "opacity-0")}/>{p.name}</CommandItem>))}</CommandGroup>
                                </CommandList>
                            </Command>
                        </PopoverContent>
                    </Popover>
                </div>
            </div>

            <Card className="p-0 overflow-hidden shadow-sm border-border">
                <ScrollArea className="w-full">
                    <Table className="min-w-[900px]">
                        <TableHeader className="bg-muted/50">
                            <TableRow>
                                <TableHead className="w-12"></TableHead>
                                <TableHead>Product / Particulars</TableHead>
                                <TableHead className="w-32">Qty</TableHead>
                                <TableHead className="w-36">Rate</TableHead>
                                <TableHead className="w-40 text-right pr-6">Amount</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {items.map((item, index) => (
                                <TableRow key={item.id} className="h-14">
                                    <TableCell className="pl-4">
                                        <Button 
                                            variant="ghost" 
                                            size="icon" 
                                            onClick={() => setItems(items.filter((_, i) => i !== index))} 
                                            className="text-destructive h-8 w-8 hover:bg-red-50"
                                            disabled={items.length === 1}
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    </TableCell>
                                    <TableCell>
                                        <Popover>
                                            <PopoverTrigger asChild>
                                                <Button variant="outline" className="w-full justify-between h-10 text-xs font-normal bg-card">
                                                    <span className="truncate">{item.productName || "Select product..."}</span>
                                                    <ChevronDown className="h-3 w-3 opacity-50 shrink-0"/>
                                                </Button>
                                            </PopoverTrigger>
                                            <PopoverContent className="p-0 w-[min(calc(100vw-2rem),400px)]">
                                                <Command>
                                                    <CommandInput 
                                                        placeholder="Search catalog..." 
                                                        value={productSearch} 
                                                        onValueChange={setProductSearch}
                                                    />
                                                    <CommandList>
                                                        <CommandEmpty>
                                                            <Button 
                                                                variant="ghost" 
                                                                className="w-full justify-start text-xs text-primary font-bold" 
                                                                onClick={() => {
                                                                    if (!party) {
                                                                        toast({ title: 'Selection Required', description: 'Select a customer first.', variant: 'destructive' });
                                                                        return;
                                                                    }
                                                                    setProductForm({ name: productSearch, rate: '' });
                                                                    setActiveRowIndex(index);
                                                                    setIsProductDialogOpen(true);
                                                                }}
                                                            >
                                                                <PlusCircle className="mr-2 h-4 w-4" /> Add "{productSearch}" to catalog
                                                            </Button>
                                                        </CommandEmpty>
                                                        <CommandGroup>
                                                            {filteredProducts.map(p => (
                                                                <CommandItem 
                                                                    key={p.id} 
                                                                    value={p.name} 
                                                                    onSelect={() => handleItemChange(index, 'productName', p.name)} 
                                                                    className="text-xs flex items-center justify-between"
                                                                >
                                                                    <div className="flex items-center">
                                                                        <Check className={cn("mr-2 h-3 w-3", item.productName === p.name ? "opacity-100" : "opacity-0")} />
                                                                        <span>{p.name}</span>
                                                                    </div>
                                                                    <span className="text-[0.625rem] text-muted-foreground font-mono">Rs. {p.rate}</span>
                                                                </CommandItem>
                                                            ))}
                                                        </CommandGroup>
                                                    </CommandList>
                                                </Command>
                                            </PopoverContent>
                                        </Popover>
                                    </TableCell>
                                                                        <TableCell><NumberBox value={item.quantity} onValue={n => handleItemChange(index, 'quantity', n)} className="h-10 font-bold" /></TableCell>
                                    <TableCell>
                                        <NumberBox value={item.rate} onValue={n => handleItemChange(index, 'rate', n)} className="h-10" />
                                        {(() => {
                                            if (!item.productName) return null;
                                            const last = lastPriceFor(item.productName);
                                            return last
                                                ? <p className="text-[0.5625rem] text-muted-foreground mt-0.5 whitespace-nowrap" title={`Estimate ${last.invoiceNumber}`}>Last: Rs. {last.rate.toLocaleString('en-IN')} ({toNepaliDate(last.date)})</p>
                                                : <p className="text-[0.5625rem] text-muted-foreground mt-0.5 whitespace-nowrap">No previous price for this customer</p>;
                                        })()}
                                    </TableCell>
                                    <TableCell className="text-right pr-6 font-bold tabular-nums whitespace-nowrap">Rs. {item.gross.toLocaleString('en-IN')}</TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                    <ScrollBar orientation="horizontal" />
                </ScrollArea>
                <div className="p-4 border-t bg-muted/10 flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
                    <Button variant="outline" size="sm" onClick={() => setItems([...items, { id: generateId(), productName: '', quantity: 0, rate: 0, gross: 0 }])} className="h-9"><Plus className="mr-2 h-4 w-4" /> Add Row</Button>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-8 text-right w-full md:w-auto">
                        <div className="space-y-0.5">
                            <p className="text-[0.5625rem] text-muted-foreground uppercase font-black tracking-widest">Total Qty</p>
                            <p className="text-sm font-bold tabular-nums">{invoiceData.totalQuantity.toLocaleString('en-IN')}</p>
                        </div>
                        <div className="space-y-0.5">
                            <p className="text-[0.5625rem] text-muted-foreground uppercase font-black tracking-widest">Gross Amt</p>
                            <p className="text-sm font-bold tabular-nums whitespace-nowrap">Rs. {invoiceData.grossTotal.toLocaleString('en-IN', {minimumFractionDigits: 2})}</p>
                        </div>
                        <div className="space-y-0.5">
                            <p className="text-[0.5625rem] text-muted-foreground uppercase font-black tracking-widest">VAT (13%)</p>
                            <p className="text-sm font-bold tabular-nums text-blue-600 whitespace-nowrap">Rs. {invoiceData.vatTotal.toLocaleString('en-IN', {minimumFractionDigits: 2})}</p>
                        </div>
                        <div className="space-y-0.5">
                            <p className="text-[0.5625rem] text-muted-foreground uppercase font-black tracking-widest">Net Total</p>
                            <p className="text-base font-black text-blue-900 tabular-nums whitespace-nowrap">Rs. {invoiceData.netTotal.toLocaleString('en-IN', {minimumFractionDigits: 2})}</p>
                        </div>
                    </div>
                </div>
            </Card>

            <div className="flex flex-wrap justify-end gap-3 pt-4">
                 {invoiceToEdit && (
                    <Button variant="ghost" size="lg" className="h-12 px-8 font-bold flex-1 sm:flex-none" onClick={onSaveSuccess}>
                        <X className="mr-2 h-4 w-4" /> Cancel Edit
                    </Button>
                 )}
                 <Button variant="outline" size="lg" className="h-12 px-8 flex-1 sm:flex-none" onClick={() => setIsPreviewOpen(true)} disabled={!party || items.length === 0}><Printer className="mr-2 h-4 w-4" /> Preview & Print</Button>
                 <Button size="lg" className="h-12 px-8 font-bold shadow-lg flex-1 sm:flex-none" onClick={handleSaveInvoice} disabled={isSaving}>{isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Save Document</Button>
            </div>

            <Dialog open={isPreviewOpen} onOpenChange={setIsPreviewOpen}>
                <DialogContent className="max-w-4xl h-[95vh] flex flex-col p-0 overflow-hidden border-none shadow-2xl">
                    <DialogHeader className="p-4 sm:p-6 pb-2 border-b bg-muted/5 shrink-0"><DialogTitle className="text-lg sm:text-xl font-black uppercase">Document Preview</DialogTitle></DialogHeader>
                    <ScrollArea className="flex-1 bg-muted/20 p-2 sm:p-8"><div ref={printRef} className="mx-auto w-full max-w-[210mm] shadow-2xl bg-card"><InvoiceView {...invoiceData} responsive /></div></ScrollArea>
                    <DialogFooter className="p-4 sm:p-6 border-t bg-card shrink-0 gap-2"><Button variant="outline" onClick={handleExportPdf} className="h-10 px-6">Save as PDF</Button><Button onClick={() => window.print()} className="h-10 px-10 font-bold">Print Invoice</Button></DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog open={isPartyDialogOpen} onOpenChange={setIsPartyDialogOpen}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader><DialogTitle className="text-xl font-black uppercase">{editingParty ? 'Edit Party' : 'Add New Party'}</DialogTitle></DialogHeader>
                    <div className="grid gap-5 py-4">
                        <div className="space-y-2"><Label className="text-xs uppercase font-bold text-muted-foreground">Full Name / Trading Name</Label><Input value={partyForm.name} onChange={e => setPartyForm({...partyForm, name: e.target.value})} className="h-11 font-bold" /></div>
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2"><Label className="text-xs uppercase font-bold text-muted-foreground">Type</Label><Select value={partyForm.type} onValueChange={(v: any) => setPartyForm({...partyForm, type: v})}><SelectTrigger className="h-10"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="Vendor">Vendor / Supplier</SelectItem><SelectItem value="Customer">Customer / Client</SelectItem></SelectContent></Select></div>
                            <div className="space-y-2"><Label className="text-xs uppercase font-bold text-muted-foreground">Ownership</Label><Select value={partyForm.ownership} onValueChange={(v: any) => setPartyForm({...partyForm, ownership: v})}><SelectTrigger className="h-10"><SelectValue/></SelectTrigger><SelectContent>
                                {allowedOwnerships.map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                            </SelectContent></Select></div>
                        </div>
                         <div className="space-y-2"><Label className="text-xs uppercase font-bold text-muted-foreground">PAN/VAT Number</Label><Input value={partyForm.panNumber} onChange={e => setPartyForm({...partyForm, panNumber: e.target.value})} className="h-10 font-mono" /></div>
                        <div className="space-y-2"><Label className="text-xs uppercase font-bold text-muted-foreground">Address</Label><Textarea value={partyForm.address} onChange={e => setPartyForm({...partyForm, address: e.target.value})} className="min-h-[80px]" /></div>
                    </div>
                    <DialogFooter><Button onClick={handleSubmitParty} className="h-11 px-8 font-bold">Save Partner Record</Button></DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog open={isProductDialogOpen} onOpenChange={setIsProductDialogOpen}>
                <DialogContent className="sm:max-w-sm">
                    <DialogHeader>
                        <DialogTitle className="text-xl font-black uppercase">Quick Add Product</DialogTitle>
                        <DialogDescription className="text-xs uppercase font-bold text-muted-foreground tracking-widest">Entry for: {party?.name}</DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-5 py-4">
                        <div className="space-y-2">
                            <Label className="text-[0.625rem] font-black uppercase text-muted-foreground tracking-widest">Product Name</Label>
                            <Input value={productForm.name} onChange={e => setProductForm({...productForm, name: e.target.value})} className="h-10 font-bold" />
                        </div>
                        <div className="space-y-2">
                            <Label className="text-[0.625rem] font-black uppercase text-muted-foreground tracking-widest">Standard Rate (NPR)</Label>
                            <div className="relative">
                                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground font-black text-[0.625rem]">रु</span>
                                <Input type="number" value={productForm.rate} onChange={e => setProductForm({...productForm, rate: e.target.value})} className="pl-8 h-10 font-black" />
                            </div>
                        </div>
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setIsProductDialogOpen(false)} className="h-10 font-bold">Cancel</Button>
                        <Button onClick={handleSubmitProduct} className="h-10 px-8 font-black text-xs uppercase tracking-widest shadow-lg shadow-primary/20">Add to Catalog</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
