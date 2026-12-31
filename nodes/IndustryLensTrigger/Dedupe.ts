/**
 * Pure dedupe logic for IndustryLensTrigger (polling). Kept free of any n8n
 * runtime types so it is directly unit-testable: given a list of candidate
 * items and the previously-seen id set, it returns which items are new and
 * the updated seen-id set to persist back into workflow static data.
 *
 * First-run rule (per task spec "correct first-run behaviour — don't flood"):
 * on the very first poll (seenIds is empty / undefined) every id is recorded
 * as seen but NO items are emitted — otherwise every workflow activation
 * would blast out the entire backlog as "new" events.
 */

export interface DedupeState {
	/** ids already emitted, most recent first; capped to maxSeen entries. */
	seenIds: string[];
}

export interface DedupeResult {
	newItems: Array<Record<string, unknown>>;
	state: DedupeState;
}

const DEFAULT_MAX_SEEN = 2000;

export function getIdField(item: Record<string, unknown>, idField: string): string | undefined {
	const value = item[idField];
	if (value === undefined || value === null) return undefined;
	return String(value);
}

/**
 * @param items          candidate items, newest-first or any order (all are considered)
 * @param idField        property on each item that uniquely identifies it (e.g. "id", "move_id")
 * @param previousState  dedupe state persisted from the last poll (undefined on first run)
 * @param maxSeen         cap on how many ids are retained to bound static-data growth
 */
export function dedupeItems(
	items: Array<Record<string, unknown>>,
	idField: string,
	previousState: DedupeState | undefined,
	maxSeen = DEFAULT_MAX_SEEN,
): DedupeResult {
	const isFirstRun = previousState === undefined;
	const seenSet = new Set(previousState?.seenIds ?? []);

	const newItems: Array<Record<string, unknown>> = [];
	const newlySeenOrder: string[] = [];

	for (const item of items) {
		const id = getIdField(item, idField);
		if (id === undefined) {
			// No stable id on this item: never dedupe-able, so only ever emit it
			// after the first run (same flood guard), keyed by nothing persisted.
			if (!isFirstRun) newItems.push(item);
			continue;
		}
		if (seenSet.has(id)) continue;
		seenSet.add(id);
		newlySeenOrder.push(id);
		if (!isFirstRun) newItems.push(item);
	}

	// Most-recently-seen ids first, capped.
	const mergedIds = [...newlySeenOrder.reverse(), ...(previousState?.seenIds ?? [])].slice(
		0,
		maxSeen,
	);

	return {
		newItems,
		state: { seenIds: mergedIds },
	};
}
