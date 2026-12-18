import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	IPollFunctions,
	ILoadOptionsFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';

export const MCP_URL = 'https://api.industry-lens.com/mcp';
export const CREDENTIAL_NAME = 'industryLensApi';

/** Shape of a JSON-RPC 2.0 request body for an MCP tools/call. */
export interface McpToolCallBody {
	jsonrpc: '2.0';
	id: string;
	method: 'tools/call';
	params: { name: string; arguments: IDataObject };
}

export function buildToolCallBody(tool: string, args: IDataObject, id: string): McpToolCallBody {
	return {
		jsonrpc: '2.0',
		id,
		method: 'tools/call',
		params: { name: tool, arguments: args },
	};
}

/** Drops empty-string / null / undefined values so optional MCP params are omitted, not sent blank. */
export function pruneEmpty(obj: IDataObject): IDataObject {
	const out: IDataObject = {};
	for (const [key, value] of Object.entries(obj)) {
		if (value === '' || value === undefined || value === null) continue;
		if (Array.isArray(value) && value.length === 0) continue;
		out[key] = value;
	}
	return out;
}

/** Splits a comma/newline separated string (e.g. a "Competitors" multi-value field) into a trimmed array. */
export function splitList(value: string | undefined | null): string[] {
	if (!value) return [];
	return value
		.split(/[,\n]/)
		.map((v) => v.trim())
		.filter((v) => v.length > 0);
}

export interface McpRpcErrorShape {
	error?: { code?: number; message?: string };
}

export class McpResultError extends Error {
	constructor(
		message: string,
		public readonly rpcError?: { code?: number; message?: string },
	) {
		super(message);
		this.name = 'McpResultError';
	}
}

/**
 * Parses the raw JSON-RPC HTTP response body returned by the IndustryLens MCP
 * endpoint into the tool's actual JSON payload. MCP wraps every tool result
 * in `result.content[]` text blocks (or sets a top-level `error`); callers of
 * this function never see that envelope.
 *
 * Pure function — no HTTP, no n8n context — so it is unit-testable directly.
 */
export function parseMcpResponse(response: unknown): unknown {
	if (response && typeof response === 'object' && 'error' in (response as object)) {
		const rpcError = (response as McpRpcErrorShape).error;
		throw new McpResultError(rpcError?.message ?? 'IndustryLens MCP call failed', rpcError);
	}

	const result = (response as { result?: { content?: Array<{ type: string; text?: string }>; isError?: boolean } })
		.result;

	const textBlock = result?.content?.find((c) => c.type === 'text');

	if (!textBlock?.text) {
		return result ?? response;
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(textBlock.text);
	} catch {
		parsed = { text: textBlock.text };
	}

	// Tool-level errors (plan/tier gates, bad args) come back as a normal
	// tools/call result with isError: true rather than a JSON-RPC error.
	if (result?.isError) {
		const message =
			parsed && typeof parsed === 'object' && 'text' in (parsed as object)
				? ((parsed as { text?: string }).text as string)
				: textBlock.text;
		throw new McpResultError(message);
	}

	return parsed;
}

/** Maps an McpResultError / HTTP failure to a clear, user-facing reason without n8n's generic wrapper text. */
export function describeFailure(message: string | undefined, httpStatus: number | undefined): string {
	const text = message ?? '';
	if (httpStatus === 401 || /\b401\b/.test(text) || /invalid.*key|unauthorized/i.test(text)) {
		return 'IndustryLens rejected the API key (401). Check the credential in this node — keys are minted at connect.industry-lens.com/keys.';
	}
	if (
		httpStatus === 402 ||
		httpStatus === 403 ||
		/\b40[23]\b/.test(text) ||
		/not_enough_credits|plan|tier|upgrade|entitle/i.test(text)
	) {
		return `IndustryLens blocked this call for your plan/tier (${httpStatus ?? '402/403'}): ${text}. This operation needs an account-tier key with the relevant capability — see docs/API_SURFACE.md.`;
	}
	if (httpStatus === 429 || /rate.?limit/i.test(text)) {
		return `IndustryLens rate-limited this request (429): ${text}. Slow down polling/trigger frequency or batch size.`;
	}
	return text || 'IndustryLens MCP call failed';
}

type AnyFn = IExecuteFunctions | IPollFunctions | ILoadOptionsFunctions;

/**
 * Calls one IndustryLens MCP tool and returns its parsed JSON payload.
 * Shared by the action node (execute), the trigger (poll) and loadOptions
 * (dropdown population) so there is exactly one HTTP path to the MCP server.
 */
export async function callMcpTool(
	ctx: AnyFn,
	tool: string,
	args: IDataObject,
	itemIndex = 0,
): Promise<unknown> {
	const options: IHttpRequestOptions = {
		method: 'POST',
		url: MCP_URL,
		headers: {
			'Content-Type': 'application/json',
			Accept: 'application/json, text/event-stream',
		},
		body: buildToolCallBody(tool, args, `${tool}-${itemIndex}-${Date.now()}`),
		json: true,
	};

	let response: JsonObject;
	try {
		response = (await ctx.helpers.httpRequestWithAuthentication.call(
			ctx as IExecuteFunctions,
			CREDENTIAL_NAME,
			options,
		)) as JsonObject;
	} catch (error) {
		const httpError = error as { httpCode?: string | number; statusCode?: number; message?: string };
		const statusCode = Number(httpError.httpCode ?? httpError.statusCode ?? NaN);
		const node = 'getNode' in ctx ? ctx.getNode() : undefined;
		throw new NodeApiError(
			node ?? ({ name: 'IndustryLens' } as never),
			error as JsonObject,
			{
				itemIndex,
				message: describeFailure(httpError.message, Number.isFinite(statusCode) ? statusCode : undefined),
			},
		);
	}

	try {
		return parseMcpResponse(response);
	} catch (error) {
		if (error instanceof McpResultError) {
			const node = 'getNode' in ctx ? ctx.getNode() : undefined;
			throw new NodeApiError(
				node ?? ({ name: 'IndustryLens' } as never),
				response,
				{ itemIndex, message: describeFailure(error.message, undefined) },
			);
		}
		throw error;
	}
}
