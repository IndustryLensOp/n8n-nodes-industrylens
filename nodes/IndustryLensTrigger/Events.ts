/**
 * Pure helpers that turn IndustryLens API answers into trigger events. No n8n
 * runtime types, so each event's id and shape is directly unit-testable.
 */

export type EventType =
	| 'newCompetitorMove'
	| 'newPricingChange'
	| 'newBattlecardUpdate'
	| 'newRecommendation'
	| 'newFact';

export type Row = Record<string, unknown>;

/** Every event carries this field; it is what the trigger dedupes on. */
export const EVENT_ID = 'event_id';

const RESTATED = /\s*\(re-stated\b[^)]*\)\s*$/i;

function rows(value: unknown): Row[] {
	return Array.isArray(value) ? (value.filter((v) => v && typeof v === 'object') as Row[]) : [];
}

function text(value: unknown): string {
	return typeof value === 'string' ? value : '';
}

/** Small stable text hash (FNV-1a); move rows carry no id of their own. */
function hash(value: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < value.length; i++) {
		h = Math.imul(h ^ value.charCodeAt(i), 0x01000193) >>> 0;
	}
	return h.toString(16).padStart(8, '0');
}

/** Moves from get_competitor_moves_diff: one company, or several under `results`. */
export function moveEvents(payload: unknown): Row[] {
	const body = (payload ?? {}) as Row;
	const answers = Array.isArray(body.results) ? rows(body.results) : [body];
	return answers.flatMap((answer) => {
		const competitor = text(answer.competitor);
		return rows(answer.moves)
			.map((move) => ({ move, line: text(move.line) || text(move.summary) }))
			// A re-stated move carries no new facts, so it is not an event.
			.filter(({ move, line }) => line && move.reworded !== true && !RESTATED.test(line))
			.map(({ move, line }) => ({
				...move,
				competitor,
				summary: text(move.summary) || line,
				[EVENT_ID]: `${competitor}|${hash(line)}`,
			}));
	});
}

export function pricingEvents(payload: unknown): Row[] {
	return rows((payload as Row | undefined)?.pricing_changes).map((row) => ({
		...row,
		[EVENT_ID]: String(row.id ?? hash(`${text(row.competitor)}|${text(row.summary)}`)),
	}));
}

export function factEvents(payload: unknown): Row[] {
	return rows((payload as Row | undefined)?.signals).map((row) => ({
		...row,
		[EVENT_ID]: String(row.insight_id ?? hash(`${text(row.competitor)}|${text(row.headline)}`)),
	}));
}

/** Recommendations sit inside weekly periods, and their ids restart every week. */
export function flattenRecommendations(payload: unknown): Row[] {
	return rows((payload as Row | undefined)?.periods).flatMap((period) =>
		rows(period.recommendations).map((rec) => ({
			...rec,
			period_start: period.period_start,
			period_end: period.period_end,
		})),
	);
}

export function recommendationEvents(payload: unknown): Row[] {
	return flattenRecommendations(payload).map((rec) => ({
		...rec,
		[EVENT_ID]: `${String(rec.period_start)}|${String(rec.id ?? hash(JSON.stringify(rec)))}`,
	}));
}

/** One event per battlecard version of one competitor. */
export function battlecardEvents(payload: unknown): Row[] {
	const card = (payload ?? {}) as Row;
	const competitor = text((card.competitor as Row | undefined)?.name);
	if (!competitor || !card.generated_at) return [];
	return [
		{
			competitor,
			generated_at: card.generated_at,
			version_number: card.version_number,
			period: card.period,
			whats_new: card.whats_new,
			[EVENT_ID]: `${competitor}|${String(card.generated_at)}`,
		},
	];
}

/** Splits a list into groups of at most `size` (the API takes 10 companies per call). */
export function chunk<T>(items: T[], size: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
	return out;
}
