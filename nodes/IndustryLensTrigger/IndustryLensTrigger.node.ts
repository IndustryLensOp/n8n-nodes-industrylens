import type {
	IDataObject,
	IPollFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { callTool, clampLimit, pruneEmpty } from '../IndustryLens/GenericFunctions';
import { dedupeItems, type DedupeState } from './Dedupe';
import {
	EVENT_ID,
	battlecardEvents,
	chunk,
	factEvents,
	moveEvents,
	pricingEvents,
	recommendationEvents,
	type EventType,
	type Row,
} from './Events';

/** Items can be published some days after they were found, so each poll re-reads this window. */
const WINDOW_DAYS = 30;
const COMPANIES_PER_CALL = 10;
const TEST_ITEMS = 3;

function windowStart(): string {
	return new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
}

async function fetchEvents(
	ctx: IPollFunctions,
	event: EventType,
	competitor: string,
	limit: number,
): Promise<Row[]> {
	const call = (tool: string, args: IDataObject): Promise<unknown> =>
		callTool(ctx, tool, pruneEmpty({ ...args, limit: clampLimit(tool, limit) }));
	const since = windowStart();

	switch (event) {
		case 'newCompetitorMove': {
			if (competitor) {
				return moveEvents(await call('get_competitor_moves_diff', { competitor, since }));
			}
			const tracked = (await callTool(ctx, 'list_competitors', {})) as {
				competitors?: Array<{ competitor_name?: string; is_self?: boolean }>;
			};
			const names = (tracked?.competitors ?? [])
				.filter((c) => c.competitor_name && !c.is_self)
				.map((c) => c.competitor_name as string);
			const events: Row[] = [];
			for (const companies of chunk(names, COMPANIES_PER_CALL)) {
				events.push(...moveEvents(await call('get_competitor_moves_diff', { companies, since })));
			}
			return events;
		}
		case 'newPricingChange':
			return pricingEvents(await call('get_pricing_changes', { competitor, since }));
		case 'newFact':
			return factEvents(await call('list_signals', { competitor, since }));
		case 'newRecommendation':
			return recommendationEvents(await call('get_recommendations', {}));
		case 'newBattlecardUpdate':
			if (!competitor) {
				throw new NodeOperationError(
					ctx.getNode(),
					'Enter a competitor: New Battlecard Update watches one battlecard at a time',
				);
			}
			return battlecardEvents(await callTool(ctx, 'get_battlecard', { competitor }));
	}
}

function passesImportanceFilter(item: Record<string, unknown>, threshold: number): boolean {
	if (threshold <= 0) return true;
	const raw = item.importance ?? item.impact ?? item.impact_score ?? item.materiality_score ?? item.score;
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
		outputs: [NodeConnectionTypes.Main],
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
						description: 'A new version of one competitor\'s battlecard was published (account-tier only)',
					},
					{
						name: 'New Competitor Move',
						value: 'newCompetitorMove',
						description: 'A new tracked strategic move for a competitor',
					},
					{
						name: 'New Fact',
						value: 'newFact',
						description: 'A new tracked signal about a competitor (account-tier only)',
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
				description: 'Only emit events for this competitor (name or domain). Leave empty for all tracked competitors. Required for New Battlecard Update.',
				displayOptions: { show: { event: ['newCompetitorMove', 'newPricingChange', 'newBattlecardUpdate', 'newFact'] } },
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
		const competitor = (this.getNodeParameter('competitor', '') as string).trim();
		const minImportance = this.getNodeParameter('minImportance', 0) as number;
		const limit = this.getNodeParameter('limit', 50) as number;

		// An account-tier-only event against a public-tier key fails with 402/403,
		// surfaced by callTool as a clear NodeApiError, so the workflow's error
		// workflow/UI sees it rather than silently polling forever with no events.
		const items = await fetchEvents(this, event, competitor, limit);
		const passes = (item: Row): boolean => passesImportanceFilter(item, minImportance);

		// "Fetch Test Event" in the editor: show real recent items, remember nothing.
		if (this.getMode() === 'manual') {
			const sample = items.filter(passes).slice(0, TEST_ITEMS);
			return sample.length ? [this.helpers.returnJsonArray(sample as IDataObject[])] : null;
		}

		// Keyed by event + competitor: changing either (or upgrading from a version
		// with other ids) starts fresh instead of emitting the whole backlog.
		const staticData = this.getWorkflowStaticData('node') as {
			seen?: { key: string; state: DedupeState };
		};
		const key = `${event}|${competitor.toLowerCase()}`;
		const previous = staticData.seen?.key === key ? staticData.seen.state : undefined;
		const { newItems, state } = dedupeItems(items, EVENT_ID, previous);
		staticData.seen = { key, state };

		const filtered = newItems.filter(passes);
		if (filtered.length === 0) return null;
		return [this.helpers.returnJsonArray(filtered as IDataObject[])];
	}
}
