# IndustryLens API surface used by this node

Source of truth: `/root/IL-Root/industrylens-mcp` (repo `industrylens-mcp`), read 2026-11-24.
IndustryLens does **not** expose a plain customer-facing REST API. The only
customer-callable surface is an **MCP server over Streamable HTTP, JSON-RPC**.
This node is therefore an MCP client that calls `tools/call`.

## Endpoints

`docs/MCP.md:38-45` ("## 2. Endpoints & access" table):

| Endpoint | URL | Auth | Serves |
|---|---|---|---|
| Public | `https://api.industry-lens.com/mcp/public` | none | 12 public tools |
| Account | `https://api.industry-lens.com/mcp` | OAuth 2.0 or Bearer API key | public tools + the account's own tools |
| Server card | `/.well-known/mcp/server-card.json` (alias `/.well-known/mcp.json`) | none | name/version/endpoints/auth/tool list |
| Health | `/health` | none | `{ ok, cloud, deepseekKey, schema, gitSha }` |

`docs/MCP.md:48-49`: "Transport is Streamable HTTP, stateless: a fresh server +
transport per HTTP request (`src/routes/mcp.ts`, `src/routes/mcp-public.ts`).
The account endpoint returns `401` with `WWW-Authenticate: Bearer
realm="industrylens-mcp"` until signed in."

## Auth

`docs/MCP.md:59-61`: "API keys: minted/revoked at `connect.industry-lens.com/keys`,
sent as `Authorization: Bearer <key>`. Legacy prefix `il_mcp_at_` (access
token) ... Keys/tokens are stored hashed (sha256)." Key prefix confirmed live
in `src/routes/mcp-keys.ts:29` (`const RAW_KEY_PREFIX = "il_mcp_";`).

So: credential = one field, `apiKey`, sent as `Authorization: Bearer <apiKey>`
on every JSON-RPC POST to `https://api.industry-lens.com/mcp`.

## Rate limits (for node UX / error messages)

`docs/MCP.md:63-66`: public 30 calls/min per caller IP; account 120 calls/min
per credential (env overrides `MCP_PUBLIC_RATE_LIMIT_PER_MIN` /
`MCP_ACCOUNT_RATE_LIMIT_PER_MIN`).

## Tools available at the public tier (12 — matches "12 public tools" above)

Verified live against the running `industrylens` MCP server in this session
(tool list surfaced by the connected `mcp__industrylens__*` server) and
cross-checked against tool registrations in
`src/mcp/tools/public.ts`, `src/mcp/tools/market.ts`, `src/mcp/tools/pricing.ts`,
`src/mcp/tools/moves-diff.ts`:

1. `get_competitive_profile` — `src/mcp/tools/public.ts:185-214`. Input: `domain?`,
   `name?`, batch `names?` (up to `MAX_BATCH`). Returns profile + recent moves + linked reports.
2. `list_competitor_moves` — `src/mcp/tools/public.ts:254-273`. Input: `competitor`
   (name or domain), `limit?` (default 10, max 50).
3. `find_competitors` — `src/mcp/tools/public.ts:347-372`. Input: `domain?`, `name?`,
   `limit?` (default 10, max 50).
4. `list_reports` — `src/mcp/tools/public.ts:450-476`. Input: `industry?`,
   `target_role?`, `limit?` (default 10, max 50).
5. `get_report` — `src/mcp/tools/public.ts:498-519`. Input: `slug`.
6. `list_comparisons` — `src/mcp/tools/public.ts:556-574`. Input: `competitor?`
   (ILIKE filter, either side), `limit?` (default 10, max 50).
7. `get_comparison` — `src/mcp/tools/public.ts:613-624`. Input: `slug`.
8. `subscribe_to_newsletter` — `src/mcp/tools/public.ts:668-682`. Input: `email`
   (must be the address the user explicitly asked to subscribe), `consent?`.
9. `list_markets` — `src/mcp/tools/market.ts:46-87`. No required input; lists
   tracked market slugs.
10. `get_market_landscape` — `src/mcp/tools/market.ts:93-228`. Input: `slug`
    (from `list_markets`); without a key returns the public category map, with
    an account-scoped key also returns the account's own tracked view
    (`src/mcp/tools/market.ts:107-111`).
11. `get_pricing_changes` — `src/mcp/tools/pricing.ts:170-277`. Input:
    `competitor?`, `limit?`; `view: "events"` requires an account-scoped key
    (`src/mcp/tools/pricing.ts:234`: `"get_pricing_changes view='events' requires
    an account-scoped API key."`).
12. `get_competitor_moves_diff` — `src/mcp/tools/moves-diff.ts`. Input:
    `competitor`, plus a comparison window; referenced as a batchable call in
    `src/mcp/tools/batch.ts:2`.

Account-scoped tools (`annotate_battlecard`, `suggest_intel`, `get_evidence_pack`-style
writeback/role-gated tools under `src/mcp/tools/*.ts`, e.g. `writeback.ts`,
`annotate-battlecard.ts`) require role `owner`/`admin` on the customer
(`docs/MCP.md:58`, `src/mcp/auth/roles.ts`) and are **out of scope for v1** of
this node — v1 implements only the 12 public-tier read tools above, callable
with any valid API key (free or paid tier), which is the safe default for a
community node.

## v2 update (2026-12-18): account-tier surface discovered live

The v1 note above ("account-scoped tools... out of scope for v1") is superseded.
For v2, `tools/list` was called live against `https://api.industry-lens.com/mcp`
using the QA test key (`QA_BOT_MCP_API_KEY`, account 447, in `Projectfiles/.env`;
never create new keys/customer data for this). The account-tier endpoint returns
**55 tools total**: the 8 original public tools plus 3 more public-read tools
(`get_competitor_moves_diff`, `get_pricing_changes`, `get_market_landscape` moved
into the shared `public-*` modules per `src/mcp/registry.ts`) and **44 account-tier
tools** gated on `tenant:battlecards` (battlecards, recommendations, signals,
call prep, review/hiring/tech-stack, capability/customer-voice/coverage,
annotate-battlecard, on-chain vertical, customer-gaps, messaging-shifts,
product-stage-trail, switching-flows, evidence, relationships, market-delta, and
the Ultimo-era account/exec/social/campaign tools). Full tool list + input
schemas captured in the session's scratchpad (`tools_full.json` /
`tools_summary.txt`) and reflected in this package's node properties.

The v2 IndustryLens node builds an explicit resource/operation for the tools named
in the build spec (Competitor, Move, Pricing, Market, Report, Comparison,
Battlecard, Recommendation, Fact/Evidence, Call Prep, My Account, Ask,
Feedback/Newsletter — ~40 of the 55 tools) plus an **Advanced / Call Tool**
catch-all (dynamic `tools/list`-backed dropdown + raw JSON arguments) for the
remaining account-tier tools (hiring, tech stack, customer voice, exec brief,
weekly catchup, social posts, campaigns, win/loss, messaging shifts, product
stage trail, switching flows, self-position, adoption benchmarks, customer
reference watch, likely competitors, analyst placements are covered both ways
in places) so every tool the MCP exposes is reachable from the node, not only
the ones with bespoke UI.

## Why an MCP client, not declarative REST

No file under `src/routes/` exposes a GET/POST JSON REST route for competitor
data to customers — the only data-serving routes are `mcp.ts` (account) and
`mcp-public.ts` (public), both JSON-RPC 2.0 over Streamable HTTP. Other routes
(`battlecardRequest.ts`, `chat.ts`, `health.ts`, `hubspot*.ts`, `oauth.ts`,
`posthogCapture.ts`, `signupGuard.ts`, `website.ts`, `well-known.ts`) are
internal/auth/billing plumbing, not a customer data API. So the node issues
one HTTP POST per operation: JSON-RPC `tools/call` with
`{ name: "<tool>", arguments: {...} }` against `https://api.industry-lens.com/mcp`,
and parses the MCP `content[0].text` (JSON) result.
