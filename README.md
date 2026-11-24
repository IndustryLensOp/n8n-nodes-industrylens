# n8n-nodes-industrylens

This is an n8n community node for [IndustryLens](https://industry-lens.com),
live B2B competitive intelligence (competitor moves, pricing changes, market
landscape, published reports and head-to-head comparisons).

It implements the 12 public-tier operations exposed by the IndustryLens MCP
server as plain n8n node operations, so a workflow can call them like any
other API node — no MCP client plumbing required. See
`docs/API_SURFACE.md` for exactly which endpoints and tools this is built on,
with file:line references into the `industrylens-mcp` server source.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/reference/license/)
workflow automation platform.

## Installation

Follow the n8n [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/)
for community nodes. In short, from your n8n instance:

1. Go to **Settings > Community Nodes**.
2. Select **Install**.
3. Enter `n8n-nodes-industrylens` in **Enter npm package name**.
4. Agree to the risks of using community nodes and select **Install**.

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
node sends it as `Authorization: Bearer <key>` on every call. Free-tier and
paid-tier keys both work for every operation this node implements.

## Operations

- **Get Competitive Profile** — profile + recent strategic moves + linked reports for a domain or name.
- **Find Competitors** — who competes with a given company.
- **List Competitor Moves** — recent tracked moves for one competitor.
- **Get Competitor Moves Diff** — what changed for a competitor between windows.
- **Get Pricing Changes** — tracked pricing changes, optionally filtered by competitor.
- **List Markets** / **Get Market Landscape** — tracked market slugs and their category map.
- **List Reports** / **Get Report** — browse and read published reports.
- **List Comparisons** / **Get Comparison** — browse and read competitor-vs-competitor comparisons.
- **Subscribe to Newsletter** — sign an email up for weekly IndustryLens briefings.

## Compatibility

Built against n8n's community node API version 1. Tested with n8n 1.x.

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/community-nodes/)
- [IndustryLens developer docs](https://industry-lens.com/developers)
- [IndustryLens MCP connect / keys](https://connect.industry-lens.com/keys)

## For n8n.io integrations page

IndustryLens turns live competitor moves, pricing changes, and market
landscape data into workflow-ready facts — pull a competitive profile, diff a
rival's recent moves, check a pricing change, or fetch a published report or
head-to-head comparison, all from one node backed by IndustryLens's
continuously-updated competitive intelligence.

## License

[MIT](LICENSE)
