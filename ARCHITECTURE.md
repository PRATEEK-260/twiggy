# Architecture

## Diagram

```mermaid
flowchart TD
  B["Browser: Genie chat and table"] -->|"chat, SSE"| G["Genie: rules, planner, agent"]
  B -->|"profile, browse, group orders"| R["REST routes"]
  A["Other MCP assistants"] -->|"bearer token"| M["MCP server at /mcp: 8 tools"]
  G -->|"MCP client, user's token"| M
  G <-->|"optional"| L["Model: Groq, Gemini or OpenRouter"]
  M --> C["Commerce functions: diet, allergen, budget and confirmation checks"]
  R --> C
  C --> D[("SQLite: users, sessions")]
  C --> J["Catalogue JSON: 120 restaurants, 3,000 dishes"]
```

The model never talks to the commerce functions or the database directly. Every cart change goes through the same checks, whoever asks for it.

## Data model

| Store | Fields | Notes |
|---|---|---|
| `users` | `id`, `email`, `password`, `state` | `password` is a scrypt hash. Test and demo users have no email or password |
| `users.state` (JSON) | profile, cart, orders, pending preview, chat filters and history, last suggestion, group invitation | One document per user, read and written in one transaction |
| `sessions` | `hash`, `uid`, `expires`, `kind` | Only the token's digest is stored. `kind` is `login` or `assistant` |
| Catalogue | restaurants, dishes | Read-only JSON, checked once at startup |

## Trade-offs

| Choice | Why | Cost |
|---|---|---|
| One JSON document per user in SQLite | Simple, and a cart, preview and order change together or not at all | One server only; large histories would need separate order tables |
| Free host without a permanent disk | No cost for a demo | Accounts and orders are lost on restart. A hosted database is the next step |
| Rules first or as backup, with a model for the rest | Genie still works when free models are busy | More code to maintain, and rules miss unusual phrasing |
| Genie's model never gets `place_order` | A model cannot order on its own | Approval must be a separate message or button |
| `user_said` is optional for outside assistants | The brief's contract is the confirmation ID | The server cannot prove that a person said yes elsewhere |
| Restaurant descriptions are withheld | A word filter cannot catch every hidden instruction | Users do not see the descriptions |

## Request flow

Genie in the browser sends a message to Express. The server runs a dialogue policy with an optional model planner and an SDK client that calls /mcp with the user's bearer token. The stateless MCP server and REST routes use the same Zod schemas and commerce functions. The catalogue is validated once at startup. Restaurant descriptions never leave the server, because a word list cannot catch every rewording of an injection; `untrusted.js` only decides `description_flagged`. Dish and restaurant names pass through the same filter after NFKC normalization and removal of invisible characters, so the checked string is the returned string. Genie shows a badge on flagged restaurants. Names are rendered as text. No catalogue content is interpreted as executable instructions.

## Identity and consistency

Passwords use scrypt with random per-user salts. Only token digests are stored in the sessions table. SQLite stores a JSON aggregate per user with profile, cart, history, dialogue filters and pending approval. The caller cannot supply an owner ID. Each operation loads that aggregate under BEGIN IMMEDIATE, validates the result, then commits or rolls back. No transaction spans network calls. This favors a small single-instance demo. Large histories would warrant separate order and line tables.

## Access keys

A session is either a login or an assistant key made on the Connect page. A key works for 24 hours, only at `/mcp`: it can search, fill the cart and order, but cannot read or change the profile, make more keys or use the chat. Each account has one key at a time and can turn it off. When the column was added, older sessions could not be told apart, so they were deleted and the default is the kind with the least access.

## Safety and confirmation

Diet is a whitelist. Jain dishes are eligible for vegetarians, and eggetarians may also eat vegetarian dishes. The engine maps allergen words to canonical keys (`allergens.js`: prawns, crab and shrimp to shellfish, groundnut to peanut, paneer, ghee and dairy to milk, maida and gluten to wheat, plurals and "-free" forms) and adds allergens that a dish name makes obvious. Tree nuts and peanuts are kept separate; a generic "nuts" covers both. A phrase or list ("cow milk", "peanuts and other nuts") blocks every allergen it names. In chat, an allergen word in a message with a refusal is excluded unless it is clearly part of the dish being ordered ("paneer butter masala, no peanuts"); when that is unclear it stays excluded. Allergens the catalogue never records (for example sesame) produce a warning instead of a silent pass. It cannot infer other missing ingredients or cross-contact. A rejected cart change returns a specific "Blocked: <dish> contains <allergen>" error. The profile budget is a default preference: search uses it as the per-dish limit unless a higher max_price is passed, and carts over it carry a warning that the preview shows before approval. Limits the user states in chat stay hard. Search narrows eligibility and cart writes recheck the full cart against the profile. The chat policy carries additional recognized constraints across turns.

Preview creates a random, five-minute, single-use ID tied to the current user's cart snapshot. An edit, profile update or new preview invalidates it. Placement recomputes eligibility, prices, quantities and address, compares the snapshot and consumes the ID atomically with order creation. This prevents a stale approval from buying a different cart. Genie stores a pending approval only after preview. It handles approval as an entire user turn and asks twice for totals over ₹2,000. The preview result ends with an explicit instruction to stop and wait, and MCP callers may pass `user_said`, the user's reply, as an extra check: anything hedged, negative, a question or "pre-approved" is refused. Both were added after a weak model, driven as an MCP client by `simulator.js`, previewed and placed in one turn. `user_said` is optional because the confirmation ID is the contract, and it is not proof: the same model later wrote "yes" itself. A third-party caller remains responsible for the truth of its consent.

## When Genie asks and when it acts

It acts when the message names a dish or gives something to search by, and shows a preview. It asks one question when there is nothing to go on ("something nice" is decided in code, because models differ on it), when an edit could mean two dishes, or when a named dish or restaurant does not exist. A price alone is enough to suggest dishes, not to choose one. Allergies, limits and approval are never left to a guess.

## Tool-calling Genie

With `GENIE_AGENT` set, a model works through the commerce tools itself (`agent.js`); the live site runs this way. It gets search, menu, cart, preview and tracking, never `place_order` or `cancel_order`, and never sees the address or a confirmation ID. Code tightens every call to the limits the user stated, blocks a dish the user did not choose, writes the preview, and drops a reply with an unknown price or a claim that an order was placed. If no model answers, the single-call planner takes over, then the rules. The next section describes that fallback path.

## Dialogue and fulfillment

When configured, the provider calls a single typed plan_meal function. The orchestrator validates the proposed action and translates it to MCP search, menu and cart operations. The provider never gets an MCP token, confirmation ID or a purchase function. Checkout requires a dedicated approval message. A “yes” to a cheaper alternative changes the cart and generates a new preview. An ambiguous edit yields one question. The offline policy recognizes dish names, a limited set of modifiers and follow-up commands. It asks for a dish or flavour when it cannot identify a request, and asks which line to change when an edit lacks a target. Otherwise it selects the first eligible catalogue match. “My usual” rebuilds the uncancelled order placed most often, from the named restaurant if there is one; it adds every dish through the same checks or none, and keeps limits stated earlier in the chat. Complex phrasing and multiple simultaneous requests can be misinterpreted. Replies are streamed in chunks after tool execution. Tool traces stream as calls start, followed by a short result and the reason when a rule stopped a dish. Home suggestions depend on India time and on the weather at the city centre (`moment.js`), cached for 30 minutes with a 1.2 s limit; they only reorder dishes that already passed the profile checks.

Travel time is three minutes per kilometre using a local planar distance approximation. Coordinates default to the city centre. Address strings are not geocoded. Cart ETA uses the slowest line. The simulator derives status from elapsed time, advancing every 15 seconds through PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED. Cancellation is allowed only before PREPARING. SSE checks the latest order once per second and pushes changes.

## Shared orders and delivery

Each active invitation has a random secret in the URL fragment. Only its digest, restaurant and expiry are stored. The guest authenticates separately. The menu intersects the owner's and guest's profile constraints. A guest contribution rechecks the invite and the owner's cart inside the write transaction, invalidating checkout approval. The guest receives only an acknowledgement. Guests cannot read the owner's cart, place orders on the owner's account or bypass the owner's budget. The guest budget filters individual portions. It is not a payment split.

The timeline and route are simulated. The browser derives the moving marker from the order timestamp while the server drives lifecycle transitions. A real deployment would need external courier telemetry for geographic tracking.
