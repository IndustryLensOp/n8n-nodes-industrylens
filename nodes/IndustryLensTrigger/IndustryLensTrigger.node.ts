import type {
	IDataObject,
	IPollFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { callMcpTool, pruneEmpty } from '../IndustryLens/GenericFunctions';
import { dedupeItems, type DedupeState } from './Dedupe';

type EventType =
	| 'newCompetitorMove'
	| 'newPricingChange'
	| 'newBattlecardUpdate'
	| 'newRecommendation'
	| 'newFact';

interface EventSpec {
	tool: string;
	/** property path (dot-separated) to the array of items inside the tool's JSON payload */
	arrayPath: string;
	/** candidate id field names, tried in order, first present wins */
	idFields: string[];
	/** whether the tool accepts a `since` ISO date param for incremental polling */
	supportsSince: boolean;
	/** extra fixed args merged in (e.g. a signal_type filter standing in for a dedicated tool) */
	extraArgs?: IDataObject;
	accountTierOnly: boolean;
	note?: string;
}

const EVENT_SPECS: Record<EventType, EventSpec> = {
	newCompetitorMove: {
		tool: 'list_competitor_moves',
		arrayPath: 'moves',
		idFields: ['id', 'move_id'],
		supportsSince: false, // list_competitor_moves has no `since`; rely on dedupe by id only.
		accountTierOnly: false,
	},
	newPricingChange: {
		tool: 'get_pricing_changes',
		arrayPath: 'changes',
		idFields: ['id', 'change_id'],
		supportsSince: true,
		accountTierOnly: false,
	},
	newBattlecardUpdate: {
		// No dedicated "battlecard updated" feed tool exists; list_signals filtered
		// to this signal_type is the closest account-tier proxy. Only fires if the
		// account's MCP tier actually tags signals this way.
		tool: 'list_signals',
		arrayPath: 'signals',
		idFields: ['id', 'signal_id'],
		supportsSince: true,
		extraArgs: { signal_type: 'battlecard_update' },
		accountTierOnly: true,
		note: 'Proxy via list_signals(signal_type=battlecard_update) — depends on the account tier tagging signals this way.',
	},
	newRecommendation: {
		tool: 'get_recommendations',
		arrayPath: 'recommendations',
		idFields: ['id', 'recommendation_id'],
		supportsSince: false,
		accountTierOnly: true,
	},
	newFact: {
		tool: 'list_signals',
		arrayPath: 'signals',
		idFields: ['id', 'signal_id'],
		supportsSince: true,
		extraArgs: { signal_type: 'fact' },
		accountTierOnly: true,
		note: 'Proxy via list_signals(signal_type=fact).',
	},
};

function resolveArrayPath(payload: unknown, path: string): Array<Record<string, unknown>> {
	let current: unknown = payload;
	for (const segment of path.split('.')) {
		if (current && typeof current === 'object') {
			current = (current as IDataObject)[segment];
		} else {
			current = undefined;
			break;
		}
	}
	if (Array.isArray(current)) return current as Array<Record<string, unknown>>;
	if (Array.isArray(payload)) return payload as Array<Record<string, unknown>>;
	return [];
}

function pickIdField(items: Array<Record<string, unknown>>, candidates: string[]): string {
	for (const field of candidates) {
		if (items.some((item) => item[field] !== undefined)) return field;
	}
	return candidates[0];
}

function passesImportanceFilter(item: Record<string, unknown>, threshold: number): boolean {
	if (threshold <= 0) return true;
	const raw = item.importance ?? item.impact ?? item.impact_score ?? item.score;
	if (raw === undefined || raw === null) return true; // never silently drop un-scored items
	const value = typeof raw === 'number' ? raw : Number(raw);
	if (Number.isNaN(value)) return true;
	return value >= threshold;
}

export class IndustryLensTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'IndustryLens Trigger',
		name: 'industryLensTrigger',
		icon: 'file:industrylens.svg',
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["event"]}}',
		description:
			'Polls IndustryLens for new competitive-intelligence events (competitor moves, pricing changes, recommendations and more) and starts the workflow once per new item',
		defaults: { name: 'IndustryLens Trigger' },
		polling: true,
		inputs: [],
		outputs: ['main'],
		credentials: [{ name: 'industryLensApi', required: true }],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				noDataExpression: true,
				default: 'newCompetitorMove',
				options: [
					{
						name: 'New Battlecard Update',
						value: 'newBattlecardUpdate',
						description: 'A tracked competitor\'s battlecard changed (account-tier only; best-effort proxy)',
					},
					{
						name: 'New Competitor Move',
						value: 'newCompetitorMove',
						description: 'A new tracked strategic move for a competitor',
					},
					{
						name: 'New Fact',
						value: 'newFact',
						description: 'A new raw tracked signal/fact (account-tier only; best-effort proxy)',
					},
					{
						name: 'New Pricing Change',
						value: 'newPricingChange',
						description: 'A new tracked pricing change',
					},
					{
						name: 'New Recommendation',
						value: 'newRecommendation',
						description: 'A new account-tier strategic recommendation (account-tier only)',
					},
				],
			},
			{
				displayName: 'Competitor Filter',
				name: 'competitor',
				type: 'string',
				default: '',
				description: 'Only emit events for this competitor (name or domain). Leave empty for all tracked competitors.',
				displayOptions: { show: { event: ['newCompetitorMove', 'newPricingChange', 'newBattlecardUpdate', 'newFact'] } },
			},
			{
				displayName: 'Market Filter',
				name: 'market',
				type: 'string',
				default: '',
				description: 'Only emit events about this market/category (where the underlying tool supports it)',
				displayOptions: { show: { event: ['newFact'] } },
			},
			{
				displayName: 'Minimum Importance/Impact',
				name: 'minImportance',
				type: 'number',
				default: 0,
				typeOptions: { minValue: 0 },
				description:
					'Only emit items whose importance/impact score is at or above this value (0 = no filter). Items with no score field are never dropped.',
				displayOptions: { show: { event: ['newCompetitorMove', 'newPricingChange', 'newFact'] } },
			},
			{
				displayName: 'Limit per Poll',
				name: 'limit',
				type: 'number',
				default: 50,
				typeOptions: { minValue: 1 },
				description: 'Max number of results to return',
			},
		],
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const event = this.getNodeParameter('event') as EventType;
		const spec = EVENT_SPECS[event];
		const competitor = (this.getNodeParameter('competitor', '') as string).trim();
		const minImportance = this.getNodeParameter('minImportance', 0) as number;
		const limit = this.getNodeParameter('limit', 50) as number;

		const staticData = this.getWorkflowStaticData('node') as { dedupe?: DedupeState };

		const args: IDataObject = pruneEmpty({
			...(spec.extraArgs ?? {}),
			competitor: competitor || undefined,
			limit,
		});
		// Incremental polling: ask the server for only what's new since the last
		// successful poll, when the underlying tool supports `since`. Falls back
		// to id-based dedupe alone (fetch-latest-N, drop what we've already seen)
		// for tools without a since param.
		if (spec.supportsSince) {
			const lastPollMs = this.getWorkflowStaticData('node').lastPollTime as number | undefined;
			if (lastPollMs) args.since = new Date(lastPollMs).toISOString();
		}

		let payload: unknown;
		try {
			payload = await callMcpTool(this, spec.tool, args);
		} catch (error) {
			// An account-tier-only event against a public-tier key fails with
			// 402/403 (surfaced by GenericFunctions as a clear NodeApiError
			// message) — re-throw so the workflow's error workflow/UI sees it,
			// rather than silently polling forever with no events.
			throw error;
		}

		const items = resolveArrayPath(payload, spec.arrayPath);
		const idField = pickIdField(items, spec.idFields);

		const { newItems, state } = dedupeItems(items, idField, staticData.dedupe);
		staticData.dedupe = state;
		this.getWorkflowStaticData('node').lastPollTime = Date.now();

		const filtered = newItems.filter((item) => passesImportanceFilter(item, minImportance));

		if (filtered.length === 0) return null;

		return [this.helpers.returnJsonArray(filtered as IDataObject[])];
	}
}
