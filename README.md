# n8n-nodes-industrylens

This is an n8n community node package for [IndustryLens](https://industry-lens.com),
live B2B competitive intelligence (competitor moves, pricing changes, battlecards,
recommendations, market signals, published reports and head-to-head comparisons).

It calls the IndustryLens REST API (`https://api.industry-lens.com/v1`) and ships two nodes:

- **IndustryLens** (action node) — a resource-based node covering every tool the
  account's API key is entitled to: public-tier facts (competitors, moves, pricing,
  markets, reports, comparisons) plus, for account-tier keys, battlecards,
  recommendations, facts/evidence, call prep, customer accounts, and a natural-language
  "Ask IndustryLens" operation. An **Advanced / Call Tool** operation exposes the full
  operation catalog (fetched live from `GET /v1/tools`) for anything without a dedicated
  operation yet.
- **IndustryLens Trigger** (polling trigger) — starts a workflow on new competitor
  moves, pricing changes, recommendations, battlecard updates or facts.

Both nodes are `usableAsTool`, so an AI Agent node can call the IndustryLens action
node directly as a tool.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/reference/license/)
workflow automation platform.

## Installation

Follow the n8n [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/)
for community nodes. In short, from your n8n instance:

1. Go to **Settings > Community Nodes**.
2. Select **Install**.
3. Enter `n8n-nodes-industrylens` in **Enter npm package name**.
4. Agree to the risks of using community nodes and select **Install**.

If n8n answers "not vetted for installation", your version only allows verified
packages by default. Set `N8N_UNVERIFIED_PACKAGES_ENABLED=true` on the instance
and restart it.

n8n installs the package and makes the **IndustryLens** node available to use
in workflows.

### Self-hosted / Docker

```bash
npm install n8n-nodes-industrylens
```

See the [Docker install guide](https://docs.n8n.io/integrations/community-nodes/installation/manual-install/)
if you run n8n via Docker.

## Credentials

Create an **IndustryLens API** credential with your API key, minted at
[connect.industry-lens.com/keys](https://connect.industry-lens.com/keys). The
node sends it as `Authorization: Bearer <key>` on every call. Public-tier keys
work for the public resources below; account-tier keys unlock the rest
(Battlecard, Recommendation, Fact/Evidence, Call Prep, My Account, Ask).
The credential's built-in test calls `list_markets` so **Test Connection**
is a real, free live check.

## Operations

### IndustryLens (action node)

| Resource | Operations |
| --- | --- |
| Competitor | Find, Get Likely Competitors, Get Profile, Get Relationships, Get Tracking Coverage, List Analyst Placements, List Tracked (account) |
| Move | List, Get Diff, List AI/Agentic Moves, Get Coordinated Moves |
| Pricing | Get Changes |
| Market | List, Get Landscape, Get Visibility, Get My Market (account), Get News (account), Get Delta |
| Report | List, Get |
| Comparison | List, Get, Compare Competitors, Compare Capabilities, Compare Review Ratings |
| Battlecard (account) | Get, Add Note (annotate) |
| Call Prep (account) | Prep for Deal Call, Get Landmines |
| Fact / Evidence (account) | List Signals, Get Evidence |
| Recommendation (account) | Get |
| My Account (account) | List Customer Accounts, Prep for Account Call |
| Ask (account) | Ask IndustryLens (free-text question) |
| Feedback & Newsletter | Subscribe to Newsletter, Send Feedback, Suggest Intel |
| Advanced | Call Tool (any API operation by name — hiring, tech stack, customer voice, exec brief, social posts, campaigns, win/loss, messaging shifts, product stage trail, switching flows, self-position, adoption benchmarks, weekly catchup, and more) |

Competitor and Market fields are **resource locators**: pick live from a dropdown
(fetched from `list_competitors` / `list_markets`) or type any name/domain/slug —
list operations also support **Return All** (the most the API returns in one call: 50
items, 8 for recommendations, 10 for likely competitors) and a **Simplify**
toggle that returns the flattened array instead of the raw API response.

### IndustryLens Trigger (polling)

| Event | Underlying tool | Notes |
| --- | --- | --- |
| New Competitor Move | `get_competitor_moves_diff` | all tracked competitors, or one |
| New Pricing Change | `get_pricing_changes` | |
| New Recommendation | `get_recommendations` | account-tier only |
| New Battlecard Update | `get_battlecard` | account-tier only; needs a competitor |
| New Fact | `list_signals` | account-tier only |

Every event has a stable `event_id`, plus `competitor` and `summary` where they apply.

Filters: Competitor, Minimum Importance/Impact, Limit per Poll.

**Fetch Test Event** in the editor returns up to 3 recent items, so you can build the rest
of the workflow on real data. Once the workflow is active, the **first poll records every
current item as seen and emits nothing**, so activating the trigger never floods a workflow
with the backlog. Items that appear on a later poll fire once.

## Compatibility

Built against n8n's community node API version 1. Tested with n8n 3.7.9.

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/community-nodes/)
- [IndustryLens developer docs](https://industry-lens.com/developers)
- [IndustryLens API keys](https://connect.industry-lens.com/keys)

## Example workflows

See `examples/` for a ready-to-import workflow:

- `trigger-score-and-slack.json` — **IndustryLens Trigger** (New Competitor Move) →
  an **AI Agent** node that scores the move's sales urgency → a **Slack** node that
  posts only the moves the agent scores as urgent. Import via n8n's
  **Workflows > Import from File**; it expects `industryLensApi` and Slack/OpenAI
  credentials to be mapped on open.

## For n8n.io integrations page

IndustryLens turns live competitor moves, pricing changes, battlecards and market
signals into workflow-ready facts and events — trigger on a new competitor move or
pricing change, pull a competitive profile or battlecard, diff a rival's recent
moves, prep for a sales call, or ask a free-text competitive question, all backed
by IndustryLens's continuously-updated competitive intelligence.

## License

[MIT](LICENSE)
