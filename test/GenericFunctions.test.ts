import {
	parseMcpResponse,
	pruneEmpty,
	splitList,
	buildToolCallBody,
	callMcpTool,
	McpResultError,
} from '../nodes/IndustryLens/GenericFunctions';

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

describe('buildToolCallBody', () => {
	it('builds a well-formed JSON-RPC tools/call request', () => {
		const body = buildToolCallBody('list_markets', { limit: 10 }, 'req-1');
		expect(body).toEqual({
			jsonrpc: '2.0',
			id: 'req-1',
			method: 'tools/call',
			params: { name: 'list_markets', arguments: { limit: 10 } },
		});
	});
});

describe('parseMcpResponse', () => {
	it('parses a JSON text content block into its object payload', () => {
		const response = {
			result: { content: [{ type: 'text', text: JSON.stringify({ markets: ['sales-intel'] }) }] },
		};
		expect(parseMcpResponse(response)).toEqual({ markets: ['sales-intel'] });
	});

	it('falls back to the raw text when the content block is not JSON', () => {
		const response = { result: { content: [{ type: 'text', text: 'plain text answer' }] } };
		expect(parseMcpResponse(response)).toEqual({ text: 'plain text answer' });
	});

	it('returns the raw result when there is no text content block', () => {
		const response = { result: { content: [] } };
		expect(parseMcpResponse(response)).toEqual({ content: [] });
	});

	it('throws McpResultError for a top-level JSON-RPC error', () => {
		const response = { error: { code: -32000, message: 'bad request' } };
		expect(() => parseMcpResponse(response)).toThrow(McpResultError);
		expect(() => parseMcpResponse(response)).toThrow('bad request');
	});

	it('throws McpResultError for a tool-level isError result, using the text block message', () => {
		const response = {
			result: { isError: true, content: [{ type: 'text', text: 'not_enough_credits: upgrade plan' }] },
		};
		expect(() => parseMcpResponse(response)).toThrow('not_enough_credits: upgrade plan');
	});
});

describe('callMcpTool (mocked HTTP)', () => {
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

	it('posts a tools/call JSON-RPC body and returns the parsed payload', async () => {
		const ctx = fakeCtx({
			result: { content: [{ type: 'text', text: JSON.stringify({ ok: true }) }] },
		});
		const result = await callMcpTool(ctx, 'list_markets', {}, 0);
		expect(result).toEqual({ ok: true });
		const callArgs = (ctx as any).helpers.httpRequestWithAuthentication.call.mock.calls[0];
		expect(callArgs[1]).toBe('industryLensApi');
		expect(callArgs[2].body.params.name).toBe('list_markets');
		expect(callArgs[2].method).toBe('POST');
	});

	it('wraps a tool-level isError payload in a NodeApiError with a clear plan/tier message', async () => {
		const ctx = fakeCtx({
			result: {
				isError: true,
				content: [{ type: 'text', text: 'error.not_enough_credits' }],
			},
		});
		await expect(callMcpTool(ctx, 'get_recommendations', {}, 0)).rejects.toThrow(/plan\/tier/i);
	});

	it('wraps an HTTP transport failure with a 401 message about the credential', async () => {
		const ctx = fakeCtx(undefined, { statusCode: 401, message: '401 Unauthorized' });
		await expect(callMcpTool(ctx, 'list_markets', {}, 0)).rejects.toThrow(/API key/i);
	});
});
