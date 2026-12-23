'use client';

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
