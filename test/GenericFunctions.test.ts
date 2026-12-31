import {
	parseToolResponse,
	pruneEmpty,
	splitList,
	toolUrl,
	callTool,
} from '../nodes/IndustryLens/GenericFunctions';

import { IndustryLens } from '../nodes/IndustryLens/IndustryLens.node';

describe('pruneEmpty', () => {
	it('drops empty string, null, undefined and empty-array values', () => {
		expect(
			pruneEmpty({ a: '', b: null, c: undefined, d: [], e: 0, f: false, g: 'x', h: [1] }),
		).toEqual({ e: 0, f: false, g: 'x', h: [1] });
	});

	it('returns an empty object for an all-empty input', () => {
		expect(pruneEmpty({ a: '', b: null })).toEqual({});
	});
});

describe('splitList', () => {
	it('splits on commas and newlines, trimming whitespace', () => {
		expect(splitList('apollo.io, gong.io\nclari.com')).toEqual(['apollo.io', 'gong.io', 'clari.com']);
	});

	it('returns an empty array for empty/undefined input', () => {
		expect(splitList('')).toEqual([]);
		expect(splitList(undefined)).toEqual([]);
		expect(splitList(null)).toEqual([]);
	});
});

describe('toolUrl', () => {
	it('builds the REST URL for an operation', () => {
		expect(toolUrl('list_markets')).toBe('https://api.industry-lens.com/v1/tools/list_markets');
	});
});

describe('parseToolResponse', () => {
	it('returns the data payload', () => {
		expect(parseToolResponse({ tool: 'list_markets', data: { markets: ['sales-intel'] }, text: '{}' })).toEqual({
			markets: ['sales-intel'],
		});
	});

	it('falls back to the text answer when there is no JSON data', () => {
		expect(parseToolResponse({ tool: 'ask', data: null, text: 'plain text answer' })).toEqual({
			text: 'plain text answer',
		});
	});

	it('returns the raw response when it has neither', () => {
		expect(parseToolResponse({ tool: 'x' })).toEqual({ tool: 'x' });
	});
});

interface HttpCall {
	mock: { calls: Array<[unknown, string, { method: string; url: string; body: unknown }]> };
}

describe('callTool (mocked HTTP)', () => {
	function fakeCtx(mockResponse: unknown, mockError?: unknown) {
		return {
			getNode: () => ({ name: 'IndustryLens' }),
			helpers: {
				httpRequestWithAuthentication: {
					call: jest.fn(async () => {
						if (mockError) throw mockError;
						return mockResponse;
					}),
				},
			},
		} as never;
	}

	it('posts the arguments to /v1/tools/:name and returns the data payload', async () => {
		const ctx = fakeCtx({ tool: 'list_markets', data: { ok: true }, text: '' });
		const result = await callTool(ctx, 'list_markets', { limit: 5 }, 0);
		expect(result).toEqual({ ok: true });
		const call = (ctx as { helpers: { httpRequestWithAuthentication: { call: HttpCall } } }).helpers
			.httpRequestWithAuthentication.call.mock.calls[0];
		expect(call[1]).toBe('industryLensApi');
		expect(call[2].method).toBe('POST');
		expect(call[2].url).toBe('https://api.industry-lens.com/v1/tools/list_markets');
		expect(call[2].body).toEqual({ limit: 5 });
	});

	it('sends neither a body nor a JSON content type when there are no arguments', async () => {
		const ctx = fakeCtx({ tool: 'list_competitors', data: { ok: true }, text: '' });
		await callTool(ctx, 'list_competitors', {}, 0);
		const options = (ctx as { helpers: { httpRequestWithAuthentication: { call: HttpCall } } }).helpers
			.httpRequestWithAuthentication.call.mock.calls[0][2] as unknown as Record<string, unknown>;
		expect(options).not.toHaveProperty('body');
		expect(options.headers).toEqual({ Accept: 'application/json' });
	});

	it('uses the API error message and explains a plan/tier block', async () => {
		const ctx = fakeCtx(undefined, {
			httpCode: '422',
			message: 'Request failed with status code 422',
			response: { body: { tool: 'get_recommendations', error: 'error.not_enough_credits' } },
		});
		await expect(callTool(ctx, 'get_recommendations', {}, 0)).rejects.toThrow(/plan\/tier/i);
	});

	it('wraps a 401 with a message about the credential', async () => {
		const ctx = fakeCtx(undefined, { statusCode: 401, message: '401 Unauthorized' });
		await expect(callTool(ctx, 'list_markets', {}, 0)).rejects.toThrow(/API key/i);
	});
});

describe('IndustryLens node fields', () => {
	it('ties every field to a resource, so actions with the same name do not share required fields', () => {
		const fields = new IndustryLens().description.properties.filter((p) => p.name !== 'resource');
		const loose = fields.filter((p) => !p.displayOptions?.show?.resource).map((p) => p.name);
		expect(loose).toEqual([]);
	});
});
