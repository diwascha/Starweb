import { getFirebase } from '@/lib/firebase';
import { reportWriteFailure } from '@/lib/write-reporting';
import { deepStripUndefined } from '@/lib/service-utils';
import { collection, doc, getDoc, onSnapshot, setDoc } from 'firebase/firestore';
import { COLLECTIONS } from '@/lib/constants';
import type { PaperPlan, PlanMonth, PlanSnapshot } from '@/lib/paper-planning';
import { errorEmitter } from '@/firebase/error-emitter';
import { FirestorePermissionError } from '@/firebase/errors';

/**
 * One document per planning month (Nepali calendar): `month-2083-09`.
 * Everyone edits the same month sheet, like the Excel file it replaces, and
 * past months stay as they were saved for review and comparison.
 *
 * `current` is the single sheet from before months existed. It is only read,
 * to offer it as the starting point of a month.
 */
const LEGACY_ID = 'current';
const MONTH_PREFIX = 'month-';

const col = () => collection(getFirebase().db, COLLECTIONS.PAPER_PLANNING);
const monthRef = (m: PlanMonth) => doc(col(), `${MONTH_PREFIX}${m}`);

type Raw = Record<string, unknown>;

const toPlan = (data: Raw | undefined): PaperPlan => ({
    rows: Array.isArray(data?.rows)
        ? (data.rows as Raw[]).filter(r => r && typeof r.productId === 'string').map(r => ({
            productId: r.productId as string,
            pendingQty: Number(r.pendingQty) || 0,
            newQty: Number(r.newQty) || 0,
            boxStock: Number(r.boxStock) || 0,
            reelInch: typeof r.reelInch === 'number' && r.reelInch > 0 ? r.reelInch : null,
            weightKg: typeof r.weightKg === 'number' && r.weightKg > 0 ? r.weightKg : null,
            deckleMm: typeof r.deckleMm === 'number' && r.deckleMm > 0 ? r.deckleMm : null,
            paperPicks: r.paperPicks && typeof r.paperPicks === 'object'
                ? Object.fromEntries(Object.entries(r.paperPicks as Raw).filter(([, v]) => typeof v === 'string')) as Record<string, string>
                : undefined,
            split1Pct: typeof r.split1Pct === 'number' ? r.split1Pct : null,
            ...(r.perLayer === true ? { perLayer: true } : {}),
        }))
        : [],
    paperStock: data?.paperStock && typeof data.paperStock === 'object' ? data.paperStock as Record<string, number> : {},
    updatedAt: typeof data?.updatedAt === 'string' ? data.updatedAt : undefined,
    updatedBy: typeof data?.updatedBy === 'string' ? data.updatedBy : undefined,
    snapshot: data?.snapshot && typeof data.snapshot === 'object' ? data.snapshot as PlanSnapshot : undefined,
});

const reportDenied = (path: string, operation: 'get' | 'list') => (error: { code: string }) => {
    if (error.code === 'permission-denied') {
        errorEmitter.emit('permission-error', new FirestorePermissionError({ path, operation }));
    }
};

/** One month's sheet; `null` when that month has not been started. */
export const onPlanMonthUpdate = (m: PlanMonth, callback: (plan: PaperPlan | null) => void): () => void =>
    onSnapshot(monthRef(m),
        snap => callback(snap.exists() ? toPlan(snap.data()) : null),
        reportDenied(`${COLLECTIONS.PAPER_PLANNING}/${MONTH_PREFIX}${m}`, 'get'));

/** Every saved month, newest first. */
export const onPlanMonthsUpdate = (callback: (months: { month: PlanMonth; plan: PaperPlan }[]) => void): () => void =>
    onSnapshot(col(),
        snap => callback(
            snap.docs
                .filter(d => d.id.startsWith(MONTH_PREFIX))
                .map(d => ({ month: d.id.slice(MONTH_PREFIX.length), plan: toPlan(d.data()) }))
                .sort((a, b) => b.month.localeCompare(a.month))
        ),
        reportDenied(COLLECTIONS.PAPER_PLANNING, 'list'));

/** The pre-months sheet, if there is one. */
export const getLegacyPlan = async (): Promise<PaperPlan | null> => {
    try {
        const snap = await getDoc(doc(col(), LEGACY_ID));
        return snap.exists() ? toPlan(snap.data()) : null;
    } catch {
        return null;
    }
};

export const savePlanMonth = (m: PlanMonth, plan: PaperPlan, snapshot: PlanSnapshot, updatedBy: string) => {
    const ref = monthRef(m);
    // Zero stock entries are dropped so the map doesn't grow forever.
    const paperStock = Object.fromEntries(
        Object.entries(plan.paperStock || {}).filter(([, kg]) => Number(kg) > 0)
    );
    const payload = deepStripUndefined({
        month: m,
        rows: plan.rows.map(r => ({
            ...r,
            reelInch: r.reelInch && r.reelInch > 0 ? r.reelInch : null,
            weightKg: r.weightKg && r.weightKg > 0 ? r.weightKg : null,
            deckleMm: r.deckleMm && r.deckleMm > 0 ? r.deckleMm : null,
            split1Pct: r.split1Pct ?? null,
        })),
        paperStock,
        snapshot,
        updatedAt: new Date().toISOString(),
        updatedBy,
    });
    reportWriteFailure(setDoc(ref, payload), { path: ref.path, operation: 'write', requestResourceData: payload });
};
