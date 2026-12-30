import { getFirebase } from '@/lib/firebase';
import { reportWriteFailure } from '@/lib/write-reporting';
import { deepStripUndefined } from '@/lib/service-utils';
import { collection, doc, getDocs, query, setDoc, where, writeBatch } from 'firebase/firestore';
import { liveQuery, type LiveStatus } from './live-listener';
import { COLLECTIONS } from '@/lib/constants';
import type { StockEntry, StockItem } from '@/lib/stock';
import { stockItemId } from '@/lib/stock';
import { errorEmitter } from '@/firebase/error-emitter';
import { FirestorePermissionError } from '@/firebase/errors';

/**
 * Stock Management storage.
 *
 *   stockEntries  one document per count / opening / receipt (the history)
 *   stockItems    one per item shown in the list: name and low-stock level
 */

const entriesCol = () => collection(getFirebase().db, COLLECTIONS.STOCK_ENTRIES);
const itemsCol = () => collection(getFirebase().db, COLLECTIONS.STOCK_ITEMS);

/** Report a permission error once per outage, not on every retry. */
const reported = new Set<string>();
const denied = (path: string) => (s: LiveStatus, error?: { code: string }) => {
    if (s === 'live' || s === 'offline') { reported.delete(path); return; }
    if (error?.code === 'permission-denied' && !reported.has(path)) {
        reported.add(path);
        errorEmitter.emit('permission-error', new FirestorePermissionError({ path, operation: 'list' }));
    }
};

/** Live stock entries; reconnects by itself after an error (see liveQuery). */
export const onStockEntriesUpdate = (callback: (entries: StockEntry[]) => void, onStatus?: (s: LiveStatus) => void): () => void =>
    liveQuery(entriesCol, snap => snap.docs.map(d => ({ ...(d.data() as Omit<StockEntry, 'id'>), id: d.id })), callback,
        (st, err) => { onStatus?.(st); denied(COLLECTIONS.STOCK_ENTRIES)(st, err); });

export const onStockItemsUpdate = (callback: (items: StockItem[]) => void, onStatus?: (s: LiveStatus) => void): () => void =>
    liveQuery(itemsCol, snap => snap.docs.map(d => ({ ...(d.data() as Omit<StockItem, 'id'>), id: d.id })), callback,
        (st, err) => { onStatus?.(st); denied(COLLECTIONS.STOCK_ITEMS)(st, err); });

/** Save several entries at once (a count sheet), and make sure each item is listed. */
export const addStockEntries = (entries: Omit<StockEntry, 'id'>[], items: Omit<StockItem, 'id'>[] = []) => {
    if (!entries.length && !items.length) return;
    const { db } = getFirebase();
    const batch = writeBatch(db);
    entries.forEach(e => batch.set(doc(entriesCol()), deepStripUndefined(e)));
    items.forEach(i => batch.set(doc(itemsCol(), stockItemId(i.kind, i.itemKey)), deepStripUndefined(i), { merge: true }));
    reportWriteFailure(batch.commit(), { path: COLLECTIONS.STOCK_ENTRIES, operation: 'write', requestResourceData: { count: entries.length } });
};

export const deleteStockEntry = (id: string) => {
    const batch = writeBatch(getFirebase().db);
    batch.delete(doc(entriesCol(), id));
    reportWriteFailure(batch.commit(), { path: `${COLLECTIONS.STOCK_ENTRIES}/${id}`, operation: 'delete' });
};

export const updateStockItem = (item: Omit<StockItem, 'id'>) => {
    const ref = doc(itemsCol(), stockItemId(item.kind, item.itemKey));
    const payload = deepStripUndefined(item);
    reportWriteFailure(setDoc(ref, payload, { merge: true }), { path: ref.path, operation: 'write', requestResourceData: payload });
};

/**
 * Paper received on a PO. Replaces whatever that PO added before, so marking
 * it Delivered twice (or correcting the weight) never counts the paper twice.
 */
export const replacePoReceipts = async (poId: string, entries: Omit<StockEntry, 'id'>[], items: Omit<StockItem, 'id'>[]) => {
    const { db } = getFirebase();
    const existing = await getDocs(query(entriesCol(), where('poId', '==', poId)));
    const batch = writeBatch(db);
    existing.docs.forEach(d => batch.delete(d.ref));
    entries.forEach(e => batch.set(doc(entriesCol()), deepStripUndefined(e)));
    items.forEach(i => batch.set(doc(itemsCol(), stockItemId(i.kind, i.itemKey)), deepStripUndefined(i), { merge: true }));
    await batch.commit();
};

/** Take back what a PO added (its status moved away from Delivered). */
export const removePoReceipts = async (poId: string) => {
    const existing = await getDocs(query(entriesCol(), where('poId', '==', poId)));
    if (existing.empty) return 0;
    const batch = writeBatch(getFirebase().db);
    existing.docs.forEach(d => batch.delete(d.ref));
    await batch.commit();
    return existing.size;
};
