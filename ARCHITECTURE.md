# Architecture

Genie in the browser sends a message to Express. The server runs a dialogue policy with an optional model planner and an SDK client that calls /mcp with the user's bearer token. The stateless MCP server and REST routes use the same Zod schemas and commerce functions. The catalogue is validated once at startup. Unknown fields including restaurant descriptions are stripped. Names are rendered as text. No catalogue content is interpreted as executable instructions.

## Identity and consistency

Passwords use scrypt with random per-user salts. Only token digests are stored in the sessions table. SQLite stores a JSON aggregate per user with profile, cart, history, dialogue filters and pending approval. The caller cannot supply an owner ID. Each operation loads that aggregate under BEGIN IMMEDIATE, validates the result, then commits or rolls back. No transaction spans network calls. This favors a small single-instance demo. Large histories would warrant separate order and line tables.

## Safety and confirmation

Diet is a whitelist. Jain dishes are eligible for vegetarians, and eggetarians may also eat vegetarian dishes. The engine normalizes common allergen aliases and checks declared labels. It cannot infer missing ingredients or cross-contact. Profile budget is a hard cap. Search narrows eligibility and cart writes recheck the full cart against the profile. The chat policy carries additional recognized constraints across turns.

Preview creates a random, five-minute, single-use ID tied to the current user's cart snapshot. An edit, profile update or new preview invalidates it. Placement recomputes eligibility, prices, quantities and address, compares the snapshot and consumes the ID atomically with order creation. This prevents a stale approval from buying a different cart. Genie stores a pending approval only after preview. It handles approval as an entire user turn and asks twice for totals over ₹2,000. A third-party caller is responsible for the truth of its consent assertion.

## Dialogue and fulfillment

When configured, the provider calls a single typed plan_meal function. The orchestrator validates the proposed action and translates it to MCP search, menu and cart operations. The provider never gets an MCP token, confirmation ID or a purchase function. Checkout requires a dedicated approval message. A “yes” to a cheaper alternative changes the cart and generates a new preview. An ambiguous edit yields one question. The offline policy recognizes dish names, a limited set of modifiers and follow-up commands. It asks for a dish or flavour when it cannot identify a request, and asks which line to change when an edit lacks a target. Otherwise it selects the first eligible catalogue match. “My usual” reuses the first item of the most recent uncancelled order. Complex phrasing and multiple simultaneous requests can be misinterpreted. Replies are streamed in chunks after tool execution. Tool traces stream as calls start.

Travel time is three minutes per kilometre using a local planar distance approximation. Coordinates default to the city centre. Address strings are not geocoded. Cart ETA uses the slowest line. The simulator derives status from elapsed time, advancing every 15 seconds through PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED. Cancellation is allowed only before PREPARING. SSE checks the latest order once per second and pushes changes.

## Shared orders and delivery

Each active invitation has a random secret in the URL fragment. Only its digest, restaurant and expiry are stored. The guest authenticates separately. The menu intersects the owner's and guest's profile constraints. A guest contribution rechecks the invite and the owner's cart inside the write transaction, invalidating checkout approval. The guest receives only an acknowledgement. Guests cannot read the owner's cart, place orders on the owner's account or bypass the owner's budget. The guest budget filters individual portions. It is not a payment split.

The timeline and route are simulated. The browser derives the moving marker from the order timestamp while the server drives lifecycle transitions. A real deployment would need external courier telemetry for geographic tracking.
