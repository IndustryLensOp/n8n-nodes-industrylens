import { dedupeItems, getIdField } from '../nodes/IndustryLensTrigger/Dedupe';

describe('getIdField', () => {
	it('stringifies whatever id value is present', () => {
		expect(getIdField({ id: 42 }, 'id')).toBe('42');
		expect(getIdField({ id: 'abc' }, 'id')).toBe('abc');
	});

	it('returns undefined when the field is missing or null', () => {
		expect(getIdField({}, 'id')).toBeUndefined();
		expect(getIdField({ id: null }, 'id')).toBeUndefined();
	});
});

describe('dedupeItems', () => {
	it('on the very first poll, records every id as seen but emits NO items (flood guard)', () => {
		const items = [{ id: '1' }, { id: '2' }, { id: '3' }];
		const { newItems, state } = dedupeItems(items, 'id', undefined);
		expect(newItems).toEqual([]);
		expect(state.seenIds.sort()).toEqual(['1', '2', '3']);
	});

	it('on a later poll, emits only items not previously seen', () => {
		const previousState = { seenIds: ['1', '2'] };
		const items = [{ id: '1' }, { id: '2' }, { id: '3' }, { id: '4' }];
		const { newItems, state } = dedupeItems(items, 'id', previousState);
		expect(newItems).toEqual([{ id: '3' }, { id: '4' }]);
		expect(state.seenIds).toEqual(expect.arrayContaining(['1', '2', '3', '4']));
	});

	it('never re-emits an id across repeated polls', () => {
		const items = [{ id: '1' }, { id: '2' }];
		const first = dedupeItems(items, 'id', undefined);
		const second = dedupeItems(items, 'id', first.state);
		expect(second.newItems).toEqual([]);
	});

	it('caps the retained seen-id set to maxSeen, keeping the most recent', () => {
		const previousState = { seenIds: ['old-1', 'old-2'] };
		const items = Array.from({ length: 5 }, (_, i) => ({ id: `new-${i}` }));
		const { state } = dedupeItems(items, 'id', previousState, 4);
		expect(state.seenIds).toHaveLength(4);
		expect(state.seenIds).toContain('new-4');
	});

	it('items with no stable id are never emitted on the first run either', () => {
		const items = [{ headline: 'no id here' }];
		const { newItems } = dedupeItems(items, 'id', undefined);
		expect(newItems).toEqual([]);
	});

	it('items with no stable id ARE emitted on later polls (cannot be deduped, but must not be dropped forever)', () => {
		const items = [{ headline: 'no id here' }];
		const { newItems } = dedupeItems(items, 'id', { seenIds: [] });
		expect(newItems).toEqual([{ headline: 'no id here' }]);
	});
});
