import { clampLimit, maxLimit } from '../nodes/IndustryLens/GenericFunctions';
import {
	battlecardEvents,
	chunk,
	factEvents,
	moveEvents,
	pricingEvents,
	recommendationEvents,
} from '../nodes/IndustryLensTrigger/Events';

describe('moveEvents', () => {
	const move = { line: '2026-12-12 · Launch: A shipped B', when: 'x', source_url: 'https://a.test' };

	it('reads one company and several companies the same way', () => {
		const single = moveEvents({ competitor: 'A', moves: [move] });
		const batch = moveEvents({ results: [{ competitor: 'A', moves: [move] }, { competitor: 'C', moves: [move] }] });
		expect(single[0]).toMatchObject({ competitor: 'A', summary: move.line, source_url: 'https://a.test' });
		expect(batch).toHaveLength(2);
		expect(batch[0].event_id).toBe(single[0].event_id);
		expect(batch[1].event_id).not.toBe(single[0].event_id);
	});

	it('drops re-stated moves and tolerates not-covered answers', () => {
		const restated = { ...move, line: `${move.line} (re-stated — no new facts since the previous analysis)` };
		expect(moveEvents({ competitor: 'A', moves: [restated, { ...move, reworded: true }] })).toEqual([]);
		expect(moveEvents({ covered: false })).toEqual([]);
		expect(moveEvents(undefined)).toEqual([]);
	});
});

describe('other events', () => {
	it('reads pricing_changes and signals', () => {
		expect(pricingEvents({ pricing_changes: [{ id: '7', summary: 's' }] })[0].event_id).toBe('7');
		expect(factEvents({ signals: [{ insight_id: 9 }] })[0].event_id).toBe('9');
	});

	it('gives rec_1 of two weeks different ids', () => {
		const events = recommendationEvents({
			periods: [
				{ period_start: '2026-12-21', recommendations: [{ id: 'rec_1' }] },
				{ period_start: '2026-12-14', recommendations: [{ id: 'rec_1' }] },
			],
		});
		expect(new Set(events.map((e) => e.event_id)).size).toBe(2);
	});

	it('emits one battlecard event per version', () => {
		const card = { competitor: { name: 'A' }, generated_at: '2026-12-27' };
		expect(battlecardEvents(card)[0].event_id).toBe('A|2026-12-27');
		expect(battlecardEvents({})).toEqual([]);
	});
});

it('keeps limits inside what the API accepts', () => {
	expect(clampLimit('list_signals', 100)).toBe(50);
	expect(clampLimit('get_recommendations', 50)).toBe(8);
	expect(clampLimit('list_signals', 5)).toBe(5);
	expect(maxLimit('get_likely_competitors')).toBe(10);
});

it('chunks companies for batch calls', () => {
	expect(chunk([1, 2, 3], 2)).toEqual([[1, 2], [3]]);
});
