import type {
	IExecuteFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

const MCP_URL = 'https://api.industry-lens.com/mcp';

type ToolName =
	| 'get_competitive_profile'
	| 'list_competitor_moves'
	| 'find_competitors'
	| 'list_reports'
	| 'get_report'
	| 'list_comparisons'
	| 'get_comparison'
	| 'list_markets'
	| 'get_market_landscape'
	| 'get_pricing_changes'
	| 'get_competitor_moves_diff'
	| 'subscribe_to_newsletter';

export class IndustryLens implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'IndustryLens',
		name: 'industryLens',
		icon: 'file:industrylens.svg',
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"]}}',
		description:
			'Query live competitive intelligence from IndustryLens (competitor profiles, moves, reports, comparisons, pricing changes, market landscape)',
		defaults: { name: 'IndustryLens' },
		inputs: ['main'],
		outputs: ['main'],
		usableAsTool: true,
		credentials: [
			{
				name: 'industryLensApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'getCompetitiveProfile',
				options: [
					{
						name: 'Find Competitors',
						value: 'findCompetitors',
						description: 'Who competes with a given company',
						action: 'Find competitors',
					},
					{
						name: 'Get Comparison',
						value: 'getComparison',
						description: 'Full body of a comparison by slug',
						action: 'Get comparison',
					},
					{
						name: 'Get Competitive Profile',
						value: 'getCompetitiveProfile',
						description: 'Profile + recent strategic moves + linked reports for a company',
						action: 'Get competitive profile',
					},
					{
						name: 'Get Competitor Moves Diff',
						value: 'getCompetitorMovesDiff',
						description: 'What changed for a competitor between two windows',
						action: 'Get competitor moves diff',
					},
					{
						name: 'Get Market Landscape',
						value: 'getMarketLandscape',
						description: 'Full category map for a market slug',
						action: 'Get market landscape',
					},
					{
						name: 'Get Pricing Changes',
						value: 'getPricingChanges',
						description: 'Tracked pricing changes, optionally filtered by competitor',
						action: 'Get pricing changes',
					},
					{
						name: 'Get Report',
						value: 'getReport',
						description: 'Full body of a published report by slug',
						action: 'Get report',
					},
					{
						name: 'List Comparisons',
						value: 'listComparisons',
						description: 'Browse competitor-vs-competitor breakdowns',
						action: 'List comparisons',
					},
					{
						name: 'List Competitor Moves',
						value: 'listCompetitorMoves',
						description: 'Recent tracked moves for one competitor, newest first',
						action: 'List competitor moves',
					},
					{
						name: 'List Markets',
						value: 'listMarkets',
						description: 'List tracked market slugs',
						action: 'List markets',
					},
					{
						name: 'List Reports',
						value: 'listReports',
						description: 'Browse published reports',
						action: 'List reports',
					},
					{
						name: 'Subscribe to Newsletter',
						value: 'subscribeToNewsletter',
						description: 'Sign an email up for weekly IndustryLens briefings',
						action: 'Subscribe to newsletter',
					},
				],
			},
			{
				displayName: 'Domain',
				name: 'domain',
				type: 'string',
				default: '',
				placeholder: 'apollo.io',
				description: "Company domain or homepage URL. Preferred over Name — most precise.",
				displayOptions: {
					show: {
						operation: ['getCompetitiveProfile', 'findCompetitors'],
					},
				},
			},
			{
				displayName: 'Name',
				name: 'name',
				type: 'string',
				default: '',
				placeholder: 'Apollo',
				description: 'Company name. Used when no domain is given.',
				displayOptions: {
					show: {
						operation: ['getCompetitiveProfile', 'findCompetitors'],
					},
				},
			},
			{
				displayName: 'Competitor',
				name: 'competitor',
				type: 'string',
				default: '',
				placeholder: 'Apollo',
				description: 'Competitor name or domain',
				displayOptions: {
					show: {
						operation: ['listCompetitorMoves', 'getCompetitorMovesDiff'],
					},
				},
			},
			{
				displayName: 'Competitor Filter',
				name: 'competitorFilter',
				type: 'string',
				default: '',
				description: 'Optional competitor name filter (matches either side)',
				displayOptions: {
					show: {
						operation: ['listComparisons', 'getPricingChanges'],
					},
				},
			},
			{
				displayName: 'Slug',
				name: 'slug',
				type: 'string',
				default: '',
				required: true,
				displayOptions: {
					show: {
						operation: ['getReport', 'getComparison', 'getMarketLandscape'],
					},
				},
			},
			{
				displayName: 'Industry',
				name: 'industry',
				type: 'string',
				default: '',
				displayOptions: {
					show: {
						operation: ['listReports'],
					},
				},
			},
			{
				displayName: 'Target Role',
				name: 'targetRole',
				type: 'string',
				default: '',
				displayOptions: {
					show: {
						operation: ['listReports'],
					},
				},
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				default: 50,
				typeOptions: { minValue: 1 },
				description: 'Max number of results to return',
				displayOptions: {
					show: {
						operation: [
							'listCompetitorMoves',
							'findCompetitors',
							'listReports',
							'listComparisons',
							'getPricingChanges',
						],
					},
				},
			},
			{
				displayName: 'Email',
				name: 'email',
				type: 'string',
				placeholder: 'name@example.com',
				default: '',
				required: true,
				description: 'The email address the user explicitly asked to subscribe',
				displayOptions: {
					show: {
						operation: ['subscribeToNewsletter'],
					},
				},
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const operation = this.getNodeParameter('operation', 0) as string;

		for (let i = 0; i < items.length; i++) {
			try {
				const { tool, args } = buildToolCall(this, operation, i);
				const responseJson = await callTool(this, i, tool, args);
				returnData.push({ json: responseJson as JsonObject, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				throw error;
			}
		}

		return [returnData];
	}
}

function buildToolCall(
	ctx: IExecuteFunctions,
	operation: string,
	i: number,
): { tool: ToolName; args: Record<string, unknown> } {
	switch (operation) {
		case 'getCompetitiveProfile':
			return {
				tool: 'get_competitive_profile',
				args: pruneEmpty({
					domain: ctx.getNodeParameter('domain', i) as string,
					name: ctx.getNodeParameter('name', i) as string,
				}),
			};
		case 'findCompetitors':
			return {
				tool: 'find_competitors',
				args: pruneEmpty({
					domain: ctx.getNodeParameter('domain', i) as string,
					name: ctx.getNodeParameter('name', i) as string,
					limit: ctx.getNodeParameter('limit', i) as number,
				}),
			};
		case 'listCompetitorMoves':
			return {
				tool: 'list_competitor_moves',
				args: pruneEmpty({
					competitor: ctx.getNodeParameter('competitor', i) as string,
					limit: ctx.getNodeParameter('limit', i) as number,
				}),
			};
		case 'getCompetitorMovesDiff':
			return {
				tool: 'get_competitor_moves_diff',
				args: pruneEmpty({
					competitor: ctx.getNodeParameter('competitor', i) as string,
				}),
			};
		case 'getPricingChanges':
			return {
				tool: 'get_pricing_changes',
				args: pruneEmpty({
					competitor: ctx.getNodeParameter('competitorFilter', i) as string,
					limit: ctx.getNodeParameter('limit', i) as number,
				}),
			};
		case 'listMarkets':
			return { tool: 'list_markets', args: {} };
		case 'getMarketLandscape':
			return {
				tool: 'get_market_landscape',
				args: { slug: ctx.getNodeParameter('slug', i) as string },
			};
		case 'listReports':
			return {
				tool: 'list_reports',
				args: pruneEmpty({
					industry: ctx.getNodeParameter('industry', i) as string,
					target_role: ctx.getNodeParameter('targetRole', i) as string,
					limit: ctx.getNodeParameter('limit', i) as number,
				}),
			};
		case 'getReport':
			return { tool: 'get_report', args: { slug: ctx.getNodeParameter('slug', i) as string } };
		case 'listComparisons':
			return {
				tool: 'list_comparisons',
				args: pruneEmpty({
					competitor: ctx.getNodeParameter('competitorFilter', i) as string,
					limit: ctx.getNodeParameter('limit', i) as number,
				}),
			};
		case 'getComparison':
			return {
				tool: 'get_comparison',
				args: { slug: ctx.getNodeParameter('slug', i) as string },
			};
		case 'subscribeToNewsletter':
			return {
				tool: 'subscribe_to_newsletter',
				args: { email: ctx.getNodeParameter('email', i) as string, consent: true },
			};
		default:
			throw new NodeOperationError(ctx.getNode(), `Unknown operation: ${operation}`, {
				itemIndex: i,
			});
	}
}

function pruneEmpty(obj: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(obj)) {
		if (value === '' || value === undefined || value === null) continue;
		out[key] = value;
	}
	return out;
}

async function callTool(
	ctx: IExecuteFunctions,
	itemIndex: number,
	tool: ToolName,
	args: Record<string, unknown>,
): Promise<unknown> {
	const options: IHttpRequestOptions = {
		method: 'POST',
		url: MCP_URL,
		headers: {
			'Content-Type': 'application/json',
			Accept: 'application/json, text/event-stream',
		},
		body: {
			jsonrpc: '2.0',
			id: `${tool}-${itemIndex}`,
			method: 'tools/call',
			params: { name: tool, arguments: args },
		},
		json: true,
	};

	let response: JsonObject;
	try {
		response = (await ctx.helpers.httpRequestWithAuthentication.call(
			ctx,
			'industryLensApi',
			options,
		)) as JsonObject;
	} catch (error) {
		throw new NodeApiError(ctx.getNode(), error as JsonObject, { itemIndex });
	}

	if (response && typeof response === 'object' && 'error' in response) {
		const rpcError = (response as { error?: { message?: string } }).error;
		throw new NodeApiError(ctx.getNode(), response, {
			itemIndex,
			message: rpcError?.message ?? 'IndustryLens MCP call failed',
		});
	}

	const result = (response as { result?: { content?: Array<{ type: string; text?: string }> } })
		.result;
	const textBlock = result?.content?.find((c) => c.type === 'text');

	if (!textBlock?.text) {
		return result ?? response;
	}

	try {
		return JSON.parse(textBlock.text);
	} catch {
		return { text: textBlock.text };
	}
}
