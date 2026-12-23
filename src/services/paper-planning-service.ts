import { getFirebase } from '@/lib/firebase';
import { reportWriteFailure } from '@/lib/write-reporting';
import { deepStripUndefined } from '@/lib/service-utils';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { COLLECTIONS } from '@/lib/constants';
import type { PaperPlan } from '@/lib/paper-planning';
import { errorEmitter } from '@/firebase/error-emitter';
import { FirestorePermissionError } from '@/firebase/errors';

/**
 * The paper planning sheet is one shared working document: everyone edits the
 * same list of orders and stock, like the Excel sheet it replaces.
 */
const CURRENT_ID = 'current';

const currentRef = () => doc(getFirebase().db, COLLECTIONS.PAPER_PLANNING, CURRENT_ID);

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
        }))
        : [],
    paperStock: data?.paperStock && typeof data.paperStock === 'object' ? data.paperStock as Record<string, number> : {},
    updatedAt: typeof data?.updatedAt === 'string' ? data.updatedAt : undefined,
    updatedBy: typeof data?.updatedBy === 'string' ? data.updatedBy : undefined,
});

export const onPaperPlanUpdate = (callback: (plan: PaperPlan) => void): () => void =>
    onSnapshot(currentRef(),
        snap => callback(toPlan(snap.exists() ? snap.data() : {})),
        error => {
            if (error.code === 'permission-denied') {
                errorEmitter.emit('permission-error', new FirestorePermissionError({
                    path: `${COLLECTIONS.PAPER_PLANNING}/${CURRENT_ID}`,
                    operation: 'get',
                }));
            }
        }
    );

export const savePaperPlan = (plan: PaperPlan, updatedBy: string) => {
    const ref = currentRef();
    // Zero stock entries are dropped so the map doesn't grow forever.
    const paperStock = Object.fromEntries(
        Object.entries(plan.paperStock || {}).filter(([, kg]) => Number(kg) > 0)
    );
    const payload = deepStripUndefined({
        rows: plan.rows.map(r => ({
            ...r,
            reelInch: r.reelInch && r.reelInch > 0 ? r.reelInch : null,
            weightKg: r.weightKg && r.weightKg > 0 ? r.weightKg : null,
        })),
        paperStock,
        updatedAt: new Date().toISOString(),
        updatedBy,
    });
    reportWriteFailure(setDoc(ref, payload), { path: ref.path, operation: 'write', requestResourceData: payload });
};
