'use client';

import { useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export const fmt = (n: number, digits = 0) =>
    (n || 0).toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const kg = (n: number) => fmt(n, 2);

/** Numeric cell: blank shows as empty, never as 0. */
export function NumCell({ value, onChange, disabled, placeholder, step = '1', className }: {
    value: number | null | undefined; onChange: (v: number) => void; disabled?: boolean;
    placeholder?: string; step?: string; className?: string;
}) {
    return (
        <Input
            type="number" inputMode="decimal" min={0} step={step}
            value={value ? value : ''}
            placeholder={placeholder}
            disabled={disabled}
            onChange={e => onChange(Math.max(0, parseFloat(e.target.value) || 0))}
            className={cn('h-8 w-24 text-right font-mono text-xs [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none', className)}
        />
    );
}

/** Scroll box for long tables: the header row stays visible. */
export const TABLE_BOX = 'max-h-[62vh] overflow-auto rounded-md border [&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10 [&_thead_th]:bg-muted';

// --- Searchable dropdown ------------------------------------------------------


export interface SearchOption { value: string; label: string; hint?: string; tone?: 'warn' }
export interface SearchGroup { label?: string; options: SearchOption[] }

/** A dropdown you can type into (e.g. "36" finds every 36" reel). */
export function SearchSelect({ value, onChange, groups, placeholder, search = 'Type to search…', disabled, className }: {
    value: string; onChange: (v: string) => void; groups: SearchGroup[];
    placeholder: string; search?: string; disabled?: boolean; className?: string;
}) {
    const [open, setOpen] = useState(false);
    const selected = groups.flatMap(g => g.options).find(o => o.value === value);
    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button variant="outline" role="combobox" disabled={disabled} title={selected?.label || placeholder}
                    className={cn('h-8 w-64 justify-between px-2 text-xs font-normal', selected?.tone === 'warn' && 'text-amber-600', className)}>
                    <span className="truncate">{selected?.label || placeholder}</span>
                    <ChevronsUpDown className="ml-1 h-3 w-3 shrink-0 opacity-50" />
                </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[22rem] p-0" align="start">
                <Command>
                    <CommandInput placeholder={search} className="h-8 text-xs" />
                    <CommandList>
                        <CommandEmpty className="py-4 text-center text-xs">Nothing matches.</CommandEmpty>
                        {groups.filter(g => g.options.length).map((g, gi) => (
                            <CommandGroup key={g.label || gi} heading={g.label}>
                                {g.options.map(o => (
                                    <CommandItem key={o.value} value={`${o.label} ${o.hint || ''} ${o.value}`}
                                        onSelect={() => { onChange(o.value); setOpen(false); }} className="text-xs">
                                        <Check className={cn('mr-2 h-3 w-3 shrink-0', o.value === value ? 'opacity-100' : 'opacity-0')} />
                                        <span className={cn('flex-1', o.tone === 'warn' && 'text-amber-600')}>{o.label}</span>
                                        {o.hint && <span className="ml-2 text-[0.625rem] text-muted-foreground">{o.hint}</span>}
                                    </CommandItem>
                                ))}
                            </CommandGroup>
                        ))}
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    );
}
