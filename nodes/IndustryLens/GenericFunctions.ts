import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	IPollFunctions,
	ILoadOptionsFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';

export const API_BASE_URL = 'https://api.industry-lens.com/v1';
export const CREDENTIAL_NAME = 'industryLensApi';

/** REST URL for one IndustryLens operation (POST, JSON body = its arguments). */
export function toolUrl(tool: string): string {
	return `${API_BASE_URL}/tools/${encodeURIComponent(tool)}`;
}

/** Drops empty-string / null / undefined values so optional API params are omitted, not sent blank. */
export function pruneEmpty(obj: IDataObject): IDataObject {
	const out: IDataObject = {};
	for (const [key, value] of Object.entries(obj)) {
		if (value === '' || value === undefined || value === null) continue;
		if (Array.isArray(value) && value.length === 0) continue;
		out[key] = value;
	}
	return out;
}

/** The API rejects a higher `limit` than this (it does not clamp). */
const DEFAULT_MAX_LIMIT = 50;
const MAX_LIMITS: Record<string, number> = { get_recommendations: 8, get_likely_competitors: 10 };

export function maxLimit(tool: string): number {
	return MAX_LIMITS[tool] ?? DEFAULT_MAX_LIMIT;
}

export function clampLimit(tool: string, limit: number): number {
	return Math.min(Math.max(1, limit), maxLimit(tool));
}

/** Splits a comma/newline separated string (e.g. a "Competitors" multi-value field) into a trimmed array. */
export function splitList(value: string | undefined | null): string[] {
	if (!value) return [];
	return value
		.split(/[,\n]/)
		.map((v) => v.trim())
		.filter((v) => v.length > 0);
}

/** Maps an API failure to a clear, user-facing reason without n8n's generic wrapper text. */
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
	return text || 'IndustryLens API call failed';
}

/** Response body of POST /v1/tools/:name. */
export interface ToolResponse {
	tool?: string;
	data?: unknown;
	text?: string;
	error?: string;
}

/**
 * Returns the operation's JSON payload from a POST /v1/tools/:name response:
 * `data` when the API returned structured JSON, else the plain-text answer.
 *
 * Pure function — no HTTP, no n8n context — so it is unit-testable directly.
 */
export function parseToolResponse(response: unknown): unknown {
	const body = (response ?? {}) as ToolResponse;
	if (body.data !== undefined && body.data !== null) return body.data;
	if (typeof body.text === 'string' && body.text.length > 0) return { text: body.text };
	return response;
}

/** Pulls the API's `{ error }` message out of an n8n HTTP error, if it has one. */
export function apiErrorMessage(error: unknown): string | undefined {
	const e = error as {
		message?: string;
		description?: string;
		response?: { body?: ToolResponse; data?: ToolResponse };
		cause?: { response?: { body?: ToolResponse; data?: ToolResponse } };
	};
	const body = e.response?.body ?? e.response?.data ?? e.cause?.response?.body ?? e.cause?.response?.data;
	if (body && typeof body === 'object' && typeof body.error === 'string') return body.error;
	return e.description || e.message;
}

type AnyFn = IExecuteFunctions | IPollFunctions | ILoadOptionsFunctions;

/**
 * Calls one IndustryLens API operation and returns its parsed JSON payload.
 * Shared by the action node (execute), the trigger (poll) and loadOptions
 * (dropdown population) so there is exactly one HTTP path to the API.
 */
export async function callTool(
	ctx: AnyFn,
	tool: string,
	args: IDataObject,
	itemIndex = 0,
): Promise<unknown> {
	const options: IHttpRequestOptions = {
		method: 'POST',
		url: toolUrl(tool),
		headers: { Accept: 'application/json' },
		json: true,
	};
	// n8n strips an empty body but keeps the Content-Type header, and the API
	// rejects that pair with a 400. With no arguments, send neither.
	if (Object.keys(args).length > 0) {
		options.headers = { ...options.headers, 'Content-Type': 'application/json' };
		options.body = args;
	}

	try {
		const response = await ctx.helpers.httpRequestWithAuthentication.call(
			ctx as IExecuteFunctions,
			CREDENTIAL_NAME,
			options,
		);
		return parseToolResponse(response);
	} catch (error) {
		const httpError = error as { httpCode?: string | number; statusCode?: number };
		const statusCode = Number(httpError.httpCode ?? httpError.statusCode ?? NaN);
		const node = 'getNode' in ctx ? ctx.getNode() : undefined;
		throw new NodeApiError(node ?? ({ name: 'IndustryLens' } as never), error as JsonObject, {
			itemIndex,
			message: describeFailure(apiErrorMessage(error), Number.isFinite(statusCode) ? statusCode : undefined),
		});
	}
}
