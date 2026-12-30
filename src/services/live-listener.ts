import type { FirestoreError, Query, DocumentData, QuerySnapshot } from 'firebase/firestore';
import { onSnapshot } from 'firebase/firestore';

export type LiveStatus = 'connecting' | 'live' | 'offline' | 'retrying';

/**
 * A live Firestore list that does not die on an error.
 *
 * A plain onSnapshot stops for good the first time it errors (permission
 * denied while the rules were not yet published, a dropped token, ...), and
 * the screen then shows stale figures until the page is reloaded. This one
 * reports the error and subscribes again with a growing delay, so the data
 * catches up on its own. `status` says whether the figures are from the
 * server or the local cache.
 */
export const liveQuery = <T>(
    q: () => Query<DocumentData>,
    map: (snap: QuerySnapshot<DocumentData>) => T,
    onData: (data: T) => void,
    onStatus?: (s: LiveStatus, error?: FirestoreError) => void,
): () => void => {
    let stopped = false;
    let unsub: (() => void) | null = null;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const start = () => {
        if (stopped) return;
        onStatus?.(attempt ? 'retrying' : 'connecting');
        unsub = onSnapshot(q(), { includeMetadataChanges: true }, snap => {
            attempt = 0;
            onStatus?.(snap.metadata.fromCache ? 'offline' : 'live');
            onData(map(snap));
        }, error => {
            onStatus?.('retrying', error);
            unsub = null;
            attempt += 1;
            timer = setTimeout(start, Math.min(30000, 1000 * 2 ** Math.min(attempt, 5)));
        });
    };
    start();
    return () => {
        stopped = true;
        if (timer) clearTimeout(timer);
        unsub?.();
    };
};
