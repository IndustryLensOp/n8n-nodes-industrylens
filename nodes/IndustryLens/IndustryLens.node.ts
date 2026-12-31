import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodeProperties,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { API_BASE_URL, callTool, clampLimit, maxLimit, pruneEmpty, splitList } from './GenericFunctions';
import { flattenRecommendations } from '../IndustryLensTrigger/Events';

// ---------------------------------------------------------------------------
// Shared field fragments
// ---------------------------------------------------------------------------

const limitField = (resource: string, ops: string[]): INodeProperties => ({
	displayName: 'Limit',
	name: 'limit',
	type: 'number',
	default: 50,
	typeOptions: { minValue: 1 },
	description: 'Max number of results to return',
	displayOptions: { show: { resource: [resource], operation: ops } },
});

const returnAllField = (resource: string, ops: string[]): INodeProperties => ({
	displayName: 'Return All',
	name: 'returnAll',
	type: 'boolean',
	default: false,
	description: 'Whether to return all results or only up to a given limit',
	displayOptions: { show: { resource: [resource], operation: ops } },
});

const simplifyField = (resource: string, ops: string[]): INodeProperties => ({
	displayName: 'Simplify',
	name: 'simplify',
	type: 'boolean',
	default: true,
	description:
		'Whether to return a flattened, UI-friendly result instead of the raw IndustryLens API payload',
	displayOptions: { show: { resource: [resource], operation: ops } },
});

/** Resource-locator style competitor field: pick a tracked rival from a live list, or type any name/domain. */
const competitorField = (
	resource: string,
	ops: string[],
	required = false,
	description = 'Competitor name or domain. Works for any company IndustryLens tracks, tracked by you or not.',
): INodeProperties => ({
	displayName: 'Competitor',
	name: 'competitor',
	type: 'resourceLocator',
	default: { mode: 'list', value: '' },
	required,
	description,
	modes: [
		{
			displayName: 'From List',
			name: 'list',
			type: 'list',
			typeOptions: { searchListMethod: 'searchCompetitors', searchable: true },
		},
		{
			displayName: 'Name or Domain',
			name: 'name',
			type: 'string',
			placeholder: 'apollo.io',
			validation: [],
		},
	],
	displayOptions: { show: { resource: [resource], operation: ops } },
});

const marketField = (resource: string, ops: string[], required = true): INodeProperties => ({
	displayName: 'Market',
	name: 'market',
	type: 'resourceLocator',
	default: { mode: 'list', value: '' },
	required,
	description: 'A market/category IndustryLens tracks',
	modes: [
		{
			displayName: 'From List',
			name: 'list',
			type: 'list',
			typeOptions: { searchListMethod: 'searchMarkets', searchable: true },
		},
		{
			displayName: 'Slug',
			name: 'slug',
			type: 'string',
			placeholder: 'sales-intelligence',
		},
	],
	displayOptions: { show: { resource: [resource], operation: ops } },
});

function competitorValue(ctx: IExecuteFunctions, i: number, name = 'competitor'): string {
	const rl = ctx.getNodeParameter(name, i) as { mode: string; value: string } | string;
	if (typeof rl === 'string') return rl;
	return rl?.value ?? '';
}

function marketValue(ctx: IExecuteFunctions, i: number): string {
	const rl = ctx.getNodeParameter('market', i) as { mode: string; value: string } | string;
	if (typeof rl === 'string') return rl;
	return rl?.value ?? '';
}

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

const RESOURCE_OPTIONS: INodePropertyOptions[] = [
	{ name: 'Advanced (Raw Tool Call)', value: 'advanced' },
	{ name: 'Ask', value: 'ask' },
	{ name: 'Battlecard', value: 'battlecard' },
	{ name: 'Call Prep', value: 'callPrep' },
	{ name: 'Comparison', value: 'comparison' },
	{ name: 'Competitor', value: 'competitor' },
	{ name: 'Fact / Evidence', value: 'fact' },
	{ name: 'Feedback & Newsletter', value: 'feedback' },
	{ name: 'Market', value: 'market' },
	{ name: 'Move', value: 'move' },
	{ name: 'My Account', value: 'account' },
	{ name: 'Pricing', value: 'pricing' },
	{ name: 'Recommendation', value: 'recommendation' },
	{ name: 'Report', value: 'report' },
];

export class IndustryLens implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'IndustryLens',
		name: 'industryLens',
		icon: 'file:industrylens.svg',
		group: ['transform'],
		version: 2,
		subtitle: '={{$parameter["resource"] + ": " + $parameter["operation"]}}',
		description:
			'Query live competitive intelligence from IndustryLens — competitor moves, pricing changes, battlecards, recommendations, market signals and more',
		defaults: { name: 'IndustryLens' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: 'industryLensApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				default: 'competitor',
				options: RESOURCE_OPTIONS,
			},

			// --- Competitor -----------------------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'getProfile',
				displayOptions: { show: { resource: ['competitor'] } },
				options: [
					{
						name: 'Find',
						value: 'find',
						description: 'Who competes with a given company',
						action: 'Find competitors',
					},
					{
						name: 'Get Likely Competitors',
						value: 'getLikely',
						description: 'Companies IndustryLens predicts compete in an industry, even if not yet tracked',
						action: 'Get likely competitors',
					},
					{
						name: 'Get Profile',
						value: 'getProfile',
						description: 'Profile + recent strategic moves + linked reports for a company',
						action: 'Get competitive profile',
					},
					{
						name: 'Get Relationships',
						value: 'getRelationships',
						description: 'Partnerships, integrations, acquisitions and other tracked relationships',
						action: 'Get relationships',
					},
					{
						name: 'Get Tracking Coverage',
						value: 'getCoverage',
						description: 'How thoroughly IndustryLens tracks a given competitor',
						action: 'Get tracking coverage',
					},
					{
						name: 'List Analyst Placements',
						value: 'getAnalystPlacements',
						description: 'Analyst-report placements (Gartner, Forrester, etc.) for a competitor',
						action: 'List analyst placements',
					},
					{
						name: 'List Tracked (Account)',
						value: 'listTracked',
						description: "This account's tracked competitor list",
						action: 'List tracked competitors',
					},
				],
			},
			competitorField('competitor', ['find'], false, 'Company to find competitors for'),
			competitorField(
				'competitor',
				['getProfile', 'getRelationships', 'getCoverage', 'getAnalystPlacements'],
				true,
			),
			{
				displayName: 'Industry',
				name: 'industry',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'B2B sales intelligence',
				displayOptions: { show: { resource: ['competitor'], operation: ['getLikely'] } },
			},
			{
				displayName: 'Country',
				name: 'country',
				type: 'string',
				default: '',
				placeholder: 'US',
				displayOptions: { show: { resource: ['competitor'], operation: ['getLikely'] } },
			},
			{
				displayName: 'Relation Type',
				name: 'relationType',
				type: 'options',
				default: '',
				options: [
					{ name: 'Any', value: '' },
					{ name: 'Competes With', value: 'competes_with' },
					{ name: 'Context', value: 'context' },
					{ name: 'Has Customer', value: 'has_customer' },
					{ name: 'Integrates With', value: 'integrates_with' },
					{ name: 'Owned By', value: 'owned_by' },
					{ name: 'Partners With', value: 'partners_with' },
				],
				displayOptions: { show: { resource: ['competitor'], operation: ['getRelationships'] } },
			},
			{
				displayName: 'Confidence',
				name: 'confidence',
				type: 'options',
				default: 'confirmed',
				options: [
					{ name: 'All', value: 'all' },
					{ name: 'Confirmed', value: 'confirmed' },
					{ name: 'Possible', value: 'possible' },
					{ name: 'Unrated', value: 'unrated' },
				],
				description: 'How well-evidenced a relationship must be. Unrated means evidence exists but has not been rated yet.',
				displayOptions: { show: { resource: ['competitor'], operation: ['getRelationships'] } },
			},
			returnAllField('competitor', ['find', 'getLikely', 'getRelationships']),
			limitField('competitor', ['find', 'getLikely', 'getRelationships']),
			simplifyField('competitor', ['find', 'getProfile', 'listTracked']),

			// --- Move -------------------------------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'list',
				displayOptions: { show: { resource: ['move'] } },
				options: [
					{
						name: 'Get Coordinated Moves',
						value: 'getCoordinated',
						description: 'Moves IndustryLens has linked as one coordinated competitive play',
						action: 'Get coordinated moves',
					},
					{
						name: 'Get Diff',
						value: 'getDiff',
						description: "What changed for a competitor since a given date",
						action: 'Get competitor moves diff',
					},
					{
						name: 'List',
						value: 'list',
						description: 'Recent tracked moves for one competitor, newest first',
						action: 'List competitor moves',
					},
					{
						name: 'List AI/Agentic Moves',
						value: 'listAi',
						description: 'AI and agentic-product launches only (not general news)',
						action: 'List AI moves',
					},
				],
			},
			competitorField('move', ['list'], true),
			competitorField('move', ['getDiff', 'listAi'], false),
			{
				displayName: 'Since',
				name: 'since',
				type: 'dateTime',
				default: '',
				description: 'Only moves/changes on or after this date',
				displayOptions: { show: { resource: ['move'], operation: ['getDiff', 'listAi'] } },
			},
			returnAllField('move', ['list', 'getDiff', 'listAi', 'getCoordinated']),
			limitField('move', ['list', 'getDiff', 'listAi', 'getCoordinated']),
			simplifyField('move', ['list', 'getDiff', 'listAi', 'getCoordinated']),

			// --- Pricing ------------------------------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'getChanges',
				displayOptions: { show: { resource: ['pricing'] } },
				options: [
					{
						name: 'Get Changes',
						value: 'getChanges',
						description: 'Tracked pricing changes, optionally filtered by competitor',
						action: 'Get pricing changes',
					},
				],
			},
			competitorField('pricing', ['getChanges'], false, 'Restrict to this competitor only'),
			{
				displayName: 'Since',
				name: 'since',
				type: 'dateTime',
				default: '',
				displayOptions: { show: { resource: ['pricing'], operation: ['getChanges'] } },
			},
			returnAllField('pricing', ['getChanges']),
			limitField('pricing', ['getChanges']),
			simplifyField('pricing', ['getChanges']),

			// --- Market -------------------------------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'list',
				displayOptions: { show: { resource: ['market'] } },
				options: [
					{
						name: 'Get Delta (What Changed)',
						value: 'getDelta',
						description: 'Everything that changed in a market/account scope since a date, composed from multiple tools',
						action: 'Get market delta',
					},
					{
						name: 'Get Landscape',
						value: 'getLandscape',
						description: 'Full category map for a market',
						action: 'Get market landscape',
					},
					{
						name: 'Get My Market (Account)',
						value: 'getMine',
						description: "This account's own market overview",
						action: 'Get my market',
					},
					{
						name: 'Get News (Account)',
						value: 'getNews',
						description: 'Market news feed (board-update style), with source URLs',
						action: 'Get market news',
					},
					{
						name: 'Get Visibility',
						value: 'getVisibility',
						description: 'Search/AI visibility for a company or competitor',
						action: 'Get market visibility',
					},
					{
						name: 'List',
						value: 'list',
						description: 'List tracked market slugs',
						action: 'List markets',
					},
				],
			},
			marketField('market', ['getLandscape'], true),
			competitorField('market', ['getVisibility'], false),
			{
				displayName: 'Since',
				name: 'since',
				type: 'dateTime',
				default: '',
				required: true,
				displayOptions: { show: { resource: ['market'], operation: ['getDelta'] } },
			},
			{
				displayName: 'Weeks',
				name: 'weeks',
				type: 'number',
				default: 4,
				typeOptions: { minValue: 1, maxValue: 26 },
				displayOptions: { show: { resource: ['market'], operation: ['getNews'] } },
			},
			simplifyField('market', ['getLandscape', 'getMine', 'getNews', 'getDelta', 'list']),

			// --- Report ---------------------------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'list',
				displayOptions: { show: { resource: ['report'] } },
				options: [
					{
						name: 'Get',
						value: 'get',
						description: 'Full body of a published report by slug',
						action: 'Get report',
					},
					{
						name: 'List',
						value: 'list',
						description: 'Browse published reports',
						action: 'List reports',
					},
				],
			},
			{
				displayName: 'Slug',
				name: 'slug',
				type: 'string',
				default: '',
				required: true,
				displayOptions: { show: { resource: ['report'], operation: ['get'] } },
			},
			{
				displayName: 'Industry',
				name: 'industry',
				type: 'string',
				default: '',
				displayOptions: { show: { resource: ['report'], operation: ['list'] } },
			},
			{
				displayName: 'Target Role',
				name: 'targetRole',
				type: 'string',
				default: '',
				displayOptions: { show: { resource: ['report'], operation: ['list'] } },
			},
			returnAllField('report', ['list']),
			limitField('report', ['list']),

			// --- Comparison -------------------------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'list',
				displayOptions: { show: { resource: ['comparison'] } },
				options: [
					{
						name: 'Compare Capabilities',
						value: 'compareCapabilities',
						description: 'Feature/capability comparison across competitors',
						action: 'Compare capabilities',
					},
					{
						name: 'Compare Competitors',
						value: 'compareCompetitors',
						description: 'Head-to-head comparison of two or more competitors',
						action: 'Compare competitors',
					},
					{
						name: 'Compare Review Ratings',
						value: 'compareReviewRatings',
						description: 'G2/Capterra-style rating comparison across tracked competitors',
						action: 'Compare review ratings',
					},
					{
						name: 'Get',
						value: 'get',
						description: 'Full body of a comparison by slug',
						action: 'Get comparison',
					},
					{
						name: 'List',
						value: 'list',
						description: 'Browse competitor-vs-competitor breakdowns',
						action: 'List comparisons',
					},
				],
			},
			{
				displayName: 'Slug',
				name: 'slug',
				type: 'string',
				default: '',
				required: true,
				displayOptions: { show: { resource: ['comparison'], operation: ['get'] } },
			},
			competitorField('comparison', ['list', 'compareCapabilities'], false),
			{
				displayName: 'Competitor A',
				name: 'competitorA',
				type: 'string',
				default: '',
				required: true,
				displayOptions: { show: { resource: ['comparison'], operation: ['compareCompetitors'] } },
			},
			{
				displayName: 'Competitor B',
				name: 'competitorB',
				type: 'string',
				default: '',
				required: true,
				displayOptions: { show: { resource: ['comparison'], operation: ['compareCompetitors'] } },
			},
			{
				displayName: 'Competitors (Comma-Separated)',
				name: 'competitors',
				type: 'string',
				default: '',
				description: 'Use instead of A/B for a 3+ way comparison',
				displayOptions: {
					show: { resource: ['comparison'], operation: ['compareCompetitors'] },
				},
			},
			{
				displayName: 'Category',
				name: 'category',
				type: 'string',
				default: '',
				displayOptions: { show: { resource: ['comparison'], operation: ['compareCapabilities'] } },
			},
			returnAllField('comparison', ['list']),
			limitField('comparison', ['list']),

			// --- Battlecard (account tier) -----------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'get',
				displayOptions: { show: { resource: ['battlecard'] } },
				options: [
					{
						name: 'Add Note',
						value: 'annotate',
						description: 'Add a human note/correction to one battlecard section',
						action: 'Annotate battlecard',
					},
					{
						name: 'Get',
						value: 'get',
						description: 'Full battlecard for a tracked competitor (account-tier)',
						action: 'Get battlecard',
					},
				],
			},
			competitorField('battlecard', ['get', 'annotate'], true),
			{
				displayName: 'Section',
				name: 'section',
				type: 'options',
				default: 'quick_summary',
				required: true,
				options: [
					{ name: 'Advertising Activity', value: 'advertising_activity' },
					{ name: 'AI Agentic', value: 'ai_agentic' },
					{ name: 'Competitive Landscape', value: 'competitive_landscape' },
					{ name: 'Content Social Strategy', value: 'content_social_strategy' },
					{ name: 'Customer Sentiment', value: 'customer_sentiment' },
					{ name: 'Customers Proof', value: 'customers_proof' },
					{ name: 'Go to Market', value: 'go_to_market' },
					{ name: 'Hiring Signals', value: 'hiring_signals' },
					{ name: 'Implementation', value: 'implementation' },
					{ name: 'Key Themes', value: 'key_themes' },
					{ name: 'Landmines', value: 'landmines' },
					{ name: 'Messaging Positioning', value: 'messaging_positioning' },
					{ name: 'Monitoring Priorities', value: 'monitoring_priorities' },
					{ name: 'Pricing Packaging', value: 'pricing_packaging' },
					{ name: 'Primary Threat', value: 'primary_threat' },
					{ name: 'Product Strategy', value: 'product_strategy' },
					{ name: 'Quick Summary', value: 'quick_summary' },
					{ name: 'Sales Talk Track', value: 'sales_talk_track' },
					{ name: 'Snapshot', value: 'snapshot' },
					{ name: 'Strengths Weaknesses', value: 'strengths_weaknesses' },
					{ name: 'Trending in Market', value: 'trending_in_market' },
					{ name: 'Win Loss Themes', value: 'win_loss_themes' },
				],
				displayOptions: { show: { resource: ['battlecard'], operation: ['annotate'] } },
			},
			{
				displayName: 'Note',
				name: 'note',
				type: 'string',
				typeOptions: { rows: 3 },
				default: '',
				required: true,
				displayOptions: { show: { resource: ['battlecard'], operation: ['annotate'] } },
			},
			{
				displayName: 'Evidence URL',
				name: 'evidenceUrl',
				type: 'string',
				default: '',
				displayOptions: { show: { resource: ['battlecard'], operation: ['annotate'] } },
			},
			simplifyField('battlecard', ['get']),

			// --- Call Prep (account tier) -------------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'prep',
				displayOptions: { show: { resource: ['callPrep'] } },
				options: [
					{
						name: 'Get Landmines',
						value: 'landmines',
						description: 'Objection-handling "landmines" to plant against a competitor',
						action: 'Get landmines to plant',
					},
					{
						name: 'Prep for Deal Call',
						value: 'prep',
						description: 'Sales call prep brief against a competitor',
						action: 'Prep for call',
					},
				],
			},
			competitorField('callPrep', ['prep', 'landmines'], true),
			{
				displayName: 'Deal Context',
				name: 'dealContext',
				type: 'string',
				typeOptions: { rows: 2 },
				default: '',
				displayOptions: { show: { resource: ['callPrep'], operation: ['prep'] } },
			},
			{
				displayName: 'Region',
				name: 'region',
				type: 'string',
				default: '',
				displayOptions: { show: { resource: ['callPrep'], operation: ['prep'] } },
			},

			// --- Fact / Evidence (account tier) -------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'listSignals',
				displayOptions: { show: { resource: ['fact'] } },
				options: [
					{
						name: 'Get Evidence',
						value: 'getEvidence',
						description: 'Source evidence backing one insight/fact (the confidence field drill-down)',
						action: 'Get evidence',
					},
					{
						name: 'List Signals',
						value: 'listSignals',
						description: 'Raw tracked signals/facts, optionally filtered since a date',
						action: 'List signals',
					},
				],
			},
			{
				displayName: 'Insight ID',
				name: 'insightId',
				type: 'string',
				default: '',
				displayOptions: { show: { resource: ['fact'], operation: ['getEvidence'] } },
			},
			competitorField('fact', ['listSignals'], false),
			{
				displayName: 'Since',
				name: 'since',
				type: 'dateTime',
				default: '',
				displayOptions: { show: { resource: ['fact'], operation: ['listSignals'] } },
			},
			returnAllField('fact', ['listSignals']),
			limitField('fact', ['listSignals']),
			simplifyField('fact', ['listSignals']),

			// --- Recommendation (account tier) --------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'get',
				displayOptions: { show: { resource: ['recommendation'] } },
				options: [
					{
						name: 'Get',
						value: 'get',
						description: 'Account-tier strategic recommendations',
						action: 'Get recommendations',
					},
				],
			},
			limitField('recommendation', ['get']),
			simplifyField('recommendation', ['get']),

			// --- My Account (account tier) ------------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'listAccounts',
				displayOptions: { show: { resource: ['account'] } },
				options: [
					{
						name: 'List Customer Accounts',
						value: 'listAccounts',
						description: "This workspace's tracked customer accounts (sales/CS use)",
						action: 'List my accounts',
					},
					{
						name: 'Prep for Account Call',
						value: 'prepAccount',
						description: 'Account-health call prep for one customer account',
						action: 'Prep for account call',
					},
				],
			},
			{
				displayName: 'Account',
				name: 'account',
				type: 'string',
				default: '',
				displayOptions: { show: { resource: ['account'], operation: ['prepAccount'] } },
			},

			// --- Ask (account tier, natural language) -------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'ask',
				displayOptions: { show: { resource: ['ask'] } },
				options: [
					{
						name: 'Ask IndustryLens',
						value: 'ask',
						description: 'Free-text question answered from this account\'s tracked competitive intelligence',
						action: 'Ask industry lens',
					},
				],
			},
			{
				displayName: 'Question',
				name: 'question',
				type: 'string',
				typeOptions: { rows: 2 },
				default: '',
				required: true,
				placeholder: 'Has Apollo changed pricing in the last month?',
				displayOptions: { show: { resource: ['ask'], operation: ['ask'] } },
			},
			competitorField('ask', ['ask'], false, 'Optional: scope the question to one competitor'),

			// --- Feedback & Newsletter ------------------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'subscribe',
				displayOptions: { show: { resource: ['feedback'] } },
				options: [
					{
						name: 'Send Feedback',
						value: 'send',
						description: 'Report a disputed claim or correction back to IndustryLens',
						action: 'Send feedback',
					},
					{
						name: 'Subscribe to Newsletter',
						value: 'subscribe',
						description: 'Sign an email up for weekly IndustryLens briefings',
						action: 'Subscribe to newsletter',
					},
					{
						name: 'Suggest Intel',
						value: 'suggest',
						description: 'Submit a tip/lead about a competitor for IndustryLens to verify',
						action: 'Suggest intel',
					},
				],
			},
			{
				displayName: 'Email',
				name: 'email',
				type: 'string',
				placeholder: 'name@example.com',
				default: '',
				required: true,
				description: 'The email address the user explicitly asked to subscribe',
				displayOptions: { show: { resource: ['feedback'], operation: ['subscribe'] } },
			},
			{
				displayName: 'Feedback',
				name: 'feedback',
				type: 'string',
				typeOptions: { rows: 3 },
				default: '',
				required: true,
				displayOptions: { show: { resource: ['feedback'], operation: ['send'] } },
			},
			{
				displayName: 'Headline',
				name: 'headline',
				type: 'string',
				default: '',
				required: true,
				displayOptions: { show: { resource: ['feedback'], operation: ['suggest'] } },
			},
			competitorField('feedback', ['suggest'], true),
			{
				displayName: 'Detail',
				name: 'detail',
				type: 'string',
				typeOptions: { rows: 3 },
				default: '',
				displayOptions: { show: { resource: ['feedback'], operation: ['suggest'] } },
			},
			{
				displayName: 'Source URL',
				name: 'sourceUrl',
				type: 'string',
				default: '',
				displayOptions: { show: { resource: ['feedback'], operation: ['suggest'] } },
			},

			// --- Advanced (raw tool call) --------------------------------------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'callTool',
				displayOptions: { show: { resource: ['advanced'] } },
				options: [
					{
						name: 'Call Tool',
						value: 'callTool',
						description:
							'Call any IndustryLens API operation directly by name — covers tools (hiring, tech stack, customer voice, exec brief, social/campaigns, win/loss, and more) that do not yet have a dedicated operation above',
						action: 'Call tool',
					},
				],
			},
			{
				displayName: 'Tool Name or ID',
				name: 'toolName',
				type: 'options',
				default: '',
				required: true,
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
				typeOptions: { loadOptionsMethod: 'listTools' },
				displayOptions: { show: { resource: ['advanced'], operation: ['callTool'] } },
			},
			{
				displayName: 'Arguments (JSON)',
				name: 'argumentsJson',
				type: 'json',
				default: '{}',
				description: 'Arguments object to pass to the tool, matching its input schema',
				displayOptions: { show: { resource: ['advanced'], operation: ['callTool'] } },
			},
		],
	};

	methods = {
		listSearch: {
			async searchCompetitors(
				this: ILoadOptionsFunctions,
				filter?: string,
			): Promise<{ results: INodePropertyOptions[] }> {
				const results = await loadCompetitorOptions(this, filter);
				return { results };
			},
			async searchMarkets(
				this: ILoadOptionsFunctions,
				filter?: string,
			): Promise<{ results: INodePropertyOptions[] }> {
				const results = await loadMarketOptions(this, filter);
				return { results };
			},
		},
		loadOptions: {
			async listTools(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				return loadToolNameOptions(this);
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const resource = this.getNodeParameter('resource', 0) as string;
		const operation = this.getNodeParameter('operation', 0) as string;

		for (let i = 0; i < items.length; i++) {
			try {
				const { tool, args, paginated } = buildToolCall(this, resource, operation, i);
				const simplify = hasSimplifyField(resource, operation)
					? (this.getNodeParameter('simplify', i, true) as boolean)
					: true;
				// The API has no paging: "Return All" asks for the most it gives in one call.
				if (paginated) args.limit = maxLimit(tool);
				else if (resource !== 'advanced' && args.limit !== undefined) args.limit = clampLimit(tool, args.limit as number);
				const responseJson = await callTool(this, tool, args, i);
				const output = simplify ? simplifyOutput(tool, responseJson) : responseJson;
				if (Array.isArray(output)) {
					for (const entry of output) {
						returnData.push({ json: entry as JsonObject, pairedItem: { item: i } });
					}
				} else {
					returnData.push({ json: output as JsonObject, pairedItem: { item: i } });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}

		return [returnData];
	}
}

// ---------------------------------------------------------------------------
// loadOptions / listSearch helpers
// ---------------------------------------------------------------------------

async function loadCompetitorOptions(
	ctx: ILoadOptionsFunctions,
	filter?: string,
): Promise<INodePropertyOptions[]> {
	try {
		const result = (await callTool(ctx, 'list_competitors', {})) as {
			competitors?: Array<{ competitor_name?: string; is_self?: boolean }>;
		};
		const items = result?.competitors ?? [];
		return items
			.filter((c) => !c.is_self)
			.map((c) => ({ name: c.competitor_name ?? '', value: c.competitor_name ?? '' }))
			.filter((o) => o.value && (!filter || o.name.toLowerCase().includes(filter.toLowerCase())));
	} catch {
		// Public-tier keys cannot list tracked competitors; fall back to manual entry only.
		return [];
	}
}

async function loadMarketOptions(
	ctx: ILoadOptionsFunctions,
	filter?: string,
): Promise<INodePropertyOptions[]> {
	try {
		const result = (await callTool(ctx, 'list_markets', {})) as {
			markets?: Array<{ slug?: string; name?: string }>;
		};
		const items = result?.markets ?? [];
		return items
			.map((m) => ({ name: m.name ?? m.slug ?? '', value: m.slug ?? '' }))
			.filter((o) => o.value && (!filter || o.name.toLowerCase().includes(filter.toLowerCase())));
	} catch {
		return [];
	}
}

async function loadToolNameOptions(ctx: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const response = (await ctx.helpers.httpRequestWithAuthentication.call(
		ctx as unknown as IExecuteFunctions,
		'industryLensApi',
		{
			method: 'GET',
			url: `${API_BASE_URL}/tools`,
			headers: { Accept: 'application/json' },
			json: true,
		},
	)) as { tools?: Array<{ name: string; description?: string }> };

	const tools = response?.tools ?? [];
	return tools
		.map((t) => ({ name: t.name, value: t.name, description: t.description }))
		.sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// execute() helpers
// ---------------------------------------------------------------------------

const SIMPLIFY_ENABLED: Record<string, string[]> = {
	competitor: ['find', 'getProfile', 'listTracked'],
	move: ['list', 'getDiff', 'listAi', 'getCoordinated'],
	pricing: ['getChanges'],
	market: ['getLandscape', 'getMine', 'getNews', 'getDelta', 'list'],
	fact: ['listSignals'],
	recommendation: ['get'],
	battlecard: ['get'],
};

function hasSimplifyField(resource: string, operation: string): boolean {
	return (SIMPLIFY_ENABLED[resource] ?? []).includes(operation);
}

/** Tools whose JSON payload is a top-level array, or wraps the list in a single obvious array property. */
const LIST_ARRAY_KEYS: Record<string, string> = {
	find_competitors: 'competitors',
	get_likely_competitors: 'competitors',
	list_competitors: 'competitors',
	get_relationships: 'relationships',
	get_analyst_placements: 'placements',
	list_competitor_moves: 'moves',
	get_competitor_moves_diff: 'moves',
	list_ai_moves: 'moves',
	get_coordinated_moves: 'moves',
	get_pricing_changes: 'pricing_changes',
	get_market_news: 'moves',
	list_markets: 'markets',
	list_reports: 'items',
	list_comparisons: 'items',
	list_signals: 'signals',
};

function simplifyOutput(tool: string, payload: unknown): unknown {
	if (tool === 'get_recommendations') {
		const recommendations = flattenRecommendations(payload);
		return recommendations.length ? recommendations : payload;
	}
	const key = LIST_ARRAY_KEYS[tool];
	const value = key && payload && typeof payload === 'object' ? (payload as IDataObject)[key] : undefined;
	return Array.isArray(value) ? value : payload;
}

/** Companies are looked up by `domain` or by `name`, never by one in the other's field. */
function companyArgs(value: string): IDataObject {
	return value.includes('.') && !/\s/.test(value) ? { domain: value } : { name: value };
}

/** The API takes calendar dates; n8n's date picker returns a full timestamp. */
function isoDate(value: unknown): string {
	return String(value ?? '').slice(0, 10);
}

function buildToolCall(
	ctx: IExecuteFunctions,
	resource: string,
	operation: string,
	i: number,
): { tool: string; args: IDataObject; paginated: boolean } {
	const g = (name: string): unknown => ctx.getNodeParameter(name, i, '');
	const returnAll = (): boolean => {
		try {
			return ctx.getNodeParameter('returnAll', i, false) as boolean;
		} catch {
			return false;
		}
	};
	const limit = (): number => {
		try {
			return ctx.getNodeParameter('limit', i, 50) as number;
		} catch {
			return 50;
		}
	};

	switch (`${resource}:${operation}`) {
		case 'competitor:find':
			return {
				tool: 'find_competitors',
				args: pruneEmpty({ ...companyArgs(competitorValue(ctx, i)), limit: limit() }),
				paginated: returnAll(),
			};
		case 'competitor:getProfile':
			return {
				tool: 'get_competitive_profile',
				args: pruneEmpty(companyArgs(competitorValue(ctx, i))),
				paginated: false,
			};
		case 'competitor:listTracked':
			return { tool: 'list_competitors', args: {}, paginated: false };
		case 'competitor:getLikely':
			return {
				tool: 'get_likely_competitors',
				args: pruneEmpty({
					industry: g('industry') as string,
					country: g('country') as string,
					limit: limit(),
				}),
				paginated: returnAll(),
			};
		case 'competitor:getCoverage':
			return {
				tool: 'get_coverage',
				args: pruneEmpty({ competitor: competitorValue(ctx, i) }),
				paginated: false,
			};
		case 'competitor:getRelationships':
			return {
				tool: 'get_relationships',
				args: pruneEmpty({
					competitor: competitorValue(ctx, i),
					relation_type: g('relationType') as string,
					confidence: g('confidence') as string,
					limit: limit(),
				}),
				paginated: returnAll(),
			};
		case 'competitor:getAnalystPlacements':
			return {
				tool: 'get_analyst_placements',
				args: pruneEmpty({ competitor: competitorValue(ctx, i) }),
				paginated: false,
			};

		case 'move:list':
			return {
				tool: 'list_competitor_moves',
				args: pruneEmpty({ competitor: competitorValue(ctx, i), limit: limit() }),
				paginated: returnAll(),
			};
		case 'move:getDiff':
			return {
				tool: 'get_competitor_moves_diff',
				args: pruneEmpty({
					competitor: competitorValue(ctx, i),
					since: isoDate(g('since')),
					limit: limit(),
				}),
				paginated: returnAll(),
			};
		case 'move:listAi':
			return {
				tool: 'list_ai_moves',
				args: pruneEmpty({
					competitor: competitorValue(ctx, i),
					since: isoDate(g('since')),
					limit: limit(),
				}),
				paginated: returnAll(),
			};
		case 'move:getCoordinated':
			return { tool: 'get_coordinated_moves', args: pruneEmpty({ limit: limit() }), paginated: returnAll() };

		case 'pricing:getChanges':
			return {
				tool: 'get_pricing_changes',
				args: pruneEmpty({
					competitor: competitorValue(ctx, i),
					since: isoDate(g('since')),
					limit: limit(),
				}),
				paginated: returnAll(),
			};

		case 'market:list':
			return { tool: 'list_markets', args: {}, paginated: false };
		case 'market:getLandscape':
			return { tool: 'get_market_landscape', args: { market: marketValue(ctx, i) }, paginated: false };
		case 'market:getVisibility':
			return {
				tool: 'get_market_visibility',
				args: pruneEmpty({ competitor: competitorValue(ctx, i) }),
				paginated: false,
			};
		case 'market:getMine':
			return { tool: 'get_my_market', args: {}, paginated: false };
		case 'market:getNews':
			return { tool: 'get_market_news', args: pruneEmpty({ weeks: g('weeks') as number }), paginated: false };
		case 'market:getDelta':
			return { tool: 'get_market_delta', args: { since: isoDate(g('since')) }, paginated: false };

		case 'report:list':
			return {
				tool: 'list_reports',
				args: pruneEmpty({
					industry: g('industry') as string,
					target_role: g('targetRole') as string,
					limit: limit(),
				}),
				paginated: returnAll(),
			};
		case 'report:get':
			return { tool: 'get_report', args: { slug: g('slug') as string }, paginated: false };

		case 'comparison:list':
			return {
				tool: 'list_comparisons',
				args: pruneEmpty({ competitor: competitorValue(ctx, i), limit: limit() }),
				paginated: returnAll(),
			};
		case 'comparison:get':
			return { tool: 'get_comparison', args: { slug: g('slug') as string }, paginated: false };
		case 'comparison:compareCompetitors':
			return {
				tool: 'compare_competitors',
				args: pruneEmpty({
					competitor_a: g('competitorA') as string,
					competitor_b: g('competitorB') as string,
					competitors: splitList(g('competitors') as string),
				}),
				paginated: false,
			};
		case 'comparison:compareCapabilities':
			return {
				tool: 'compare_capabilities',
				args: pruneEmpty({
					competitor: competitorValue(ctx, i),
					category: g('category') as string,
				}),
				paginated: false,
			};
		case 'comparison:compareReviewRatings':
			return { tool: 'compare_review_ratings', args: {}, paginated: false };

		case 'battlecard:get':
			return { tool: 'get_battlecard', args: { competitor: competitorValue(ctx, i) }, paginated: false };
		case 'battlecard:annotate':
			return {
				tool: 'annotate_battlecard',
				args: pruneEmpty({
					competitor: competitorValue(ctx, i),
					section: g('section') as string,
					note: g('note') as string,
					evidence_url: g('evidenceUrl') as string,
				}),
				paginated: false,
			};

		case 'callPrep:prep':
			return {
				tool: 'prep_for_call',
				args: pruneEmpty({
					competitor: competitorValue(ctx, i),
					deal_context: g('dealContext') as string,
					region: g('region') as string,
				}),
				paginated: false,
			};
		case 'callPrep:landmines':
			return {
				tool: 'get_landmines_to_plant',
				args: { competitor: competitorValue(ctx, i) },
				paginated: false,
			};

		case 'fact:listSignals':
			return {
				tool: 'list_signals',
				args: pruneEmpty({
					competitor: competitorValue(ctx, i),
					since: isoDate(g('since')),
					limit: limit(),
				}),
				paginated: returnAll(),
			};
		case 'fact:getEvidence':
			return { tool: 'get_evidence', args: { insight_id: Number(g('insightId')) }, paginated: false };

		case 'recommendation:get':
			return { tool: 'get_recommendations', args: pruneEmpty({ limit: limit() }), paginated: false };

		case 'account:listAccounts':
			return { tool: 'list_my_accounts', args: {}, paginated: false };
		case 'account:prepAccount':
			return { tool: 'prep_for_account_call', args: pruneEmpty({ account: g('account') as string }), paginated: false };

		case 'ask:ask':
			return {
				tool: 'ask_industrylens',
				args: pruneEmpty({ question: g('question') as string, competitor: competitorValue(ctx, i) }),
				paginated: false,
			};

		case 'feedback:subscribe':
			return {
				tool: 'subscribe_to_newsletter',
				args: { email: g('email') as string, consent: true },
				paginated: false,
			};
		case 'feedback:send':
			return { tool: 'send_feedback', args: { feedback: g('feedback') as string }, paginated: false };
		case 'feedback:suggest':
			return {
				tool: 'suggest_intel',
				args: pruneEmpty({
					competitor: competitorValue(ctx, i),
					headline: g('headline') as string,
					detail: g('detail') as string,
					source_url: g('sourceUrl') as string,
				}),
				paginated: false,
			};

		case 'advanced:callTool': {
			const toolName = g('toolName') as string;
			let args: IDataObject = {};
			const raw = ctx.getNodeParameter('argumentsJson', i, {});
			if (typeof raw === 'string') {
				try {
					args = raw.trim() ? (JSON.parse(raw) as IDataObject) : {};
				} catch (error) {
					throw new NodeOperationError(ctx.getNode(), `Arguments (JSON) is not valid JSON: ${(error as Error).message}`, {
						itemIndex: i,
					});
				}
			} else {
				args = raw as IDataObject;
			}
			return { tool: toolName, args, paginated: false };
		}

		default:
			throw new NodeOperationError(ctx.getNode(), `Unknown operation "${operation}" for resource "${resource}"`, {
				itemIndex: i,
			});
	}
}
