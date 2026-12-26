# Twiggy and Genie

Node 26, Express, SQLite and the official MCP TypeScript SDK. The local demo uses the supplied Twiggy Genie v1 catalogue and simulated orders. It does not contact restaurants or process payments.

## Run

Use Node 26 and npm. Run `npm ci`, then `npm start`. Open http://localhost:3000 and sign up with an address and a password of at least ten characters. Try “Something spicy under ₹300 in 30 minutes, no peanuts”, “make it two”, “swap the paneer for something less spicy”, then “yes”. Use a fresh cart for unrelated requests. Changing your profile clears the cart.

The microphone appears in browsers with SpeechRecognition. Microphone access normally requires HTTPS or localhost. Voice requests may be processed by the browser vendor. Voice replies use speech synthesis. Typed English and a small Hinglish vocabulary work without a model key.

## Feature status

Every item works on the live site, https://twiggy-ig0w.onrender.com. Orders, payment and delivery are simulated.

| Requirement | Status | Where to look |
|---|---|---|
| M1 Auth and profile | Done | Sign-up, login, address, diet, allergens, default budget; each user's cart and orders are separate |
| M2 Commerce API | Done | Filters, ETA, closed restaurants, simulated order lifecycle |
| M3 MCP server | Done | Eight tools at `/mcp`; checked with MCP Inspector and Claude Code. Claude Desktop and Cursor are untested |
| M4 Genie agent | Done | Follow-ups, one clarifying question, preview and a yes before every order |
| M5 Guardrails in code | Done | Allergens, diet, second yes above ₹2,000, restaurant descriptions withheld |
| M6 Evals | Done | [Data and evaluation](#data-and-evaluation) |
| G1 Streaming and tool trace | Done | “Show tool calls” under each reply |
| G2 Preference memory | Done | “My usual”, “my usual from Chaat Hub 1” |
| G3 Live tracking in chat | Done | Progress card over SSE |
| Bonus | Done | Voice, Hinglish, group orders, time of day and weather |

Known limits: accounts reset when the free host restarts, and unusual phrasing can still be misunderstood.

## Test logins

There is no shared password, because the free host clears accounts whenever it restarts. Use any of these:

- **Demo:** open the live site and press the demo button. It makes a vegetarian account in Bengaluru with a ₹500 budget and no allergies.
- **Your own:** sign up with any email address and a password of at least ten characters. No email is sent.
- **MCP or API:** ask for a token, then send it as `Authorization: Bearer <token>`.

```sh
curl -X POST https://twiggy-ig0w.onrender.com/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
```

## Optional model and group ordering

Copy `.env.example` to `.env`. Set LLM_API_KEY and LLM_MODEL to credentials and a tool-capable model ID for your provider. The default endpoint is OpenRouter. LLM_ENDPOINT accepts an HTTPS Chat Completions endpoint with named function calling. Restart after changes. Keep keys server-side. When enabled, the provider receives the current request, up to four recent requests and cart names and counts. Avoid including private details in chat. Local matching runs if a key or model is missing or the provider fails.

Add a dish, select **Invite friends**, and copy the generated link. A friend signs in with a different account, opens the link and chooses from the shared restaurant. The owner sees updates within three seconds. The link lasts one hour, can be revoked with **End group order**, and closes on checkout or cart clearing. Share only with trusted friends. Anyone signed in with the link can add eligible dishes. Use a reachable host for friends on other devices.

Food photos are AI-generated illustrations, one per dish name; the allergen list comes from the menu data, not the photo. The route shown during delivery is a simulation without GPS. Cart quantities, approvals and cancellation can be controlled without voice.

## Bonus features

| Feature | How to see it | Limits |
|---|---|---|
| Time of day | Home shows three dishes for breakfast (from 05:00), lunch (11:00), evening snacks (16:00), dinner (19:00) or late night (23:00), India time | Picks still follow diet, allergies and budget |
| Weather | On a rainy, hot (34 °C or more) or chilly (17 °C or less) day the heading says so and one of the three picks suits it | [Open-Meteo](https://open-meteo.com), no key. Only the coordinates of the city centre are sent. If it is slow or down, time of day still works. `WEATHER=0` turns it off |
| Hinglish | “Kuch meetha, 150 ke andar”, “isko add kar do” | A small vocabulary without a model, wider with one |
| Group ordering | “Invite a friend” on the table | One restaurant, one hour, owner approves |
| Your usual | “My usual” brings back the whole order made most often, “my usual from Chaat Hub 1” the one from there, “repeat my last order” the latest | All dishes or none; the current profile and limits are checked again, and it still needs a yes |
| Live tracking | A progress card in the chat follows the order over SSE | Simulated delivery |
| Voice | Speak button and spoken replies | Depends on the browser. Tried by hand with a real microphone in Chrome on the live site, 23 Dec 2026 |

Under each reply, “Show tool calls” lists every call with its limits and result in plain words, and a red badge when a rule stopped a dish, for example “Blocked: Lemon Rice contains peanut”.

## Test token and remote MCP

Each request creates an isolated user. Sessions last 24 hours. `diet` (`veg`, `jain`, `eggetarian` or `nonveg`) and `city` are required; `budget` defaults to 500 and `allergens` to none, because the supplied intents leave the budget out. Allergens can be single words or phrases ("cashew nuts", "cow milk", "milk, eggs").

```sh
curl -sS http://localhost:3000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
```

Checked on 23 Dec 2026 with MCP Inspector 2.20.0 over Streamable HTTP against a local server: 15 of 15 steps, from listing the eight tools (all with input and output schemas) through search, add, preview, place, track and cancel, plus refusals of a missing token, a peanut dish, a non-veg dish, a made-up confirmation and a reused one (`reports/mcp-inspector-2026-12-23.txt`). The same client then placed and tracked a simulated order on the live site with a Connect key, 9 of 9 steps (`reports/mcp-inspector-live-2026-12-23.txt`). On the same day Claude Code, connected to the live site with the command from the Connect page, put a dish on the signed-in user's table ([screenshot](reports/claude-code-live-2026-12-23.png)). Claude Desktop and Cursor have not been tried.

The site's Connect page makes such a key for the signed-in user's own table (24 hours, one at a time, can be turned off; it reaches only `/mcp`, never the profile or account) and gives setup steps for Claude, Claude Code, Cursor and MCP Inspector; dishes the assistant adds appear on the table within a few seconds. On 23 Dec 2026 the Claude Code and MCP Inspector commands were run as shown on the page against a local server; the Claude connector and Cursor steps follow their published docs and have not been run.

Copy the returned token into the Authorization header as `Bearer TOKEN`. In MCP Inspector select Streamable HTTP and use `http://localhost:3000/mcp` or the deployed HTTPS equivalent. Set ALLOWED_ORIGIN to the exact Inspector origin if it sends an Origin header from another host. The endpoint supports stateless POST and returns 405 for standalone GET and DELETE.

| Tool | Example arguments |
|---|---|
| search_restaurants | `{"min_spice":4,"max_price":299,"max_eta":30,"veg":true,"sort":"rating","limit":5}` |
| get_menu | `{"restaurant_id":"R045","query":"chicken roll"}` |
| add_to_cart | `{"dish_id":"D0001","quantity":1}` |
| view_cart | `{}` |
| preview_order | `{}` |
| place_order | `{"confirmation_id":"ID_FROM_PREVIEW"}`, optionally `"user_said":"yes, place it"` |
| track_order | `{}` for latest, or supply order_id |
| cancel_order | `{"order_id":"ID_FROM_ORDER"}` |

Search and menu results are sorted by `rating` (default), `eta` or `price`, and `limit` caps restaurants (default 10) or menu dishes (default 25). `query` matches whole words in the dish or restaurant name, allowing plurals and one-letter typos. Search lists each dish once per restaurant with a `variants` count (get_menu shows every size) and at most five dishes per restaurant (`more_matches` counts the rest). Without `max_price`, dishes above the user's usual budget are not listed but counted in `more_above_budget`. Dish output is compact: `diet`, `spice` (0-5) and `prep` (minutes) replace the dataset's duplicate fields. Words that describe rather than name a dish (spicy, mild, something, food) become spice filters or are ignored. An empty result carries a `note` with the cause (no such dish in the city, every match unsafe for this user and why, or which limit excludes the safe ones) so a client tells the user instead of retrying.

`nonveg_only: true` (or "non veg" in `query`) returns only meat, fish and seafood dishes; `diet: "nonveg"` means no restriction, so vegetarian dishes still match. Genie uses the filter when asked for non-veg; if nothing fits it says so and offers other dishes. Use returned IDs. Search and menu also accept query, cuisine, min_rating, max_spice, diet and exclude_allergens. Prices are whole rupees. For absolute quantities use set=true, including zero for removal. Supply replace_dish_id for a swap. Only one restaurant is allowed per cart. Above ₹2,000 obtain a second approval and pass confirm_high_value=true. preview_order returns a `next_step` telling the client to stop and wait. place_order needs only the valid, unexpired confirmation ID; a client may also pass `user_said`, the user's reply, as an extra check, and anything that is not a clear yes (no, wait, a question, "pre-approved") is refused. `user_said` is not proof of consent: the simulator showed a weak model writing "yes" itself. External clients must collect genuine user consent; the server checks the ID, the optional wording and the flag but cannot observe a human in another assistant.

Each tool has a JSON POST counterpart at `/api/<tool_name>`. POST /api/signup accepts email, password and profile. POST /api/login accepts email and password. Read or replace the profile with authenticated GET or PUT /api/profile. POST /api/chat with a message streams NDJSON. GET /api/events streams the latest order as SSE.

## Language models for Genie

Genie works without any model: its rule-based path handles every request. When keys are present in `.env` (see `.env.example`), a model first turns the message into one `plan_meal` intent (action, dish, restaurant, quantity, filters); code still does every search, safety check, preview and confirmation. Providers are tried in this order, whichever have keys: an optional `LLM_*` override, Groq, Gemini (OpenAI-compatible endpoint), then OpenRouter. Each provider takes a comma-separated model list (`GROQ_MODEL`, `GEMINI_MODEL`, `OPENROUTER_MODEL`). A 429, a timeout, an HTTP error or a malformed tool call moves on to the next model. A model that has not answered after 2.5 s keeps running while the next one starts beside it, the first valid answer wins, and the whole turn is capped at 10 s; a model that answered 429 is skipped for a minute; after the last model Genie uses the rule-based path. Key values are never logged or returned in errors.

OpenRouter defaults to free models only. The order comes from `node --env-file=.env planner-eval.js`, eight labelled prompts per model, run on 21 Dec 2026 (free models change and are rate-limited upstream, so rerun it before relying on these numbers):

| Model | Correct (two runs) | Mean latency |
|---|---:|---:|
| scaledown/toolcall-fast:free | 3/8, 5/8 | 7.4 s, 2.1 s |
| nvidia/nemotron-3.5-super-vl:free | 6/8, 6/8 | 7.3 s, 11.8 s |
| z-ai/glm-5.3:free | rate-limited (429) | – |
| google/gemma-4-31b-it:free | rate-limited (429) | – |
| ~recursive/flint-latest:free | 2/8, mostly timed out | 18.8 s |

These figures predate the current default order (nemotron-3.5-lightning, nemotron-3.5-super-vl, toolcall-fast). On 22 Dec the earlier one-at-a-time chain on the deployed site got a model answer for 4 of 6 messages in 7 to 16 s; the current chain, run locally with the same six messages, got 6 of 6 in 5 to 7 s. That is a small sample on free, shared models.

The usual misses were "suggest" instead of "add", "something nice" not treated as ambiguous, and an invented cuisine. Genie drops a cuisine the user did not say. The offline evaluations below clear all provider keys, so their numbers never depend on a live model.

### How Genie follows a conversation

Messages whose every word the rules know ("3", "add it", "something cheaper", "masala dosa under 300") are handled at once without a model. Anything else is translated by the model into general actions (`pick`, `refine`, `add`, `suggest`, `quantity`, `remove`, `swap`, `about`, `preview`, up to three per message). It sees the numbered dishes on screen, the recent turns, the current limits and the cart, but never the delivery address. Code carries the actions out through the same checks as typed messages: limits the user states are applied first even if the model omits them, and there is no approve action, so model output cannot place an order. `actions.test.js` checks this with a deliberately misbehaving mock model.

`node --env-file=.env chats-eval.js jobs=2` runs 24 messy follow-ups in English and Hinglish against live models, judged from the cart and the dishes shown. On 22 Dec 2026 with free models: 20/24 passed, 17/17 when a model answered, 7 were busy or timed out (3 of those passed on the rules), median 5.8 s. Two earlier runs exposed four mistakes that were fixed, so these cases are no longer unseen and the score is likely optimistic.

### Tool-calling Genie (optional)

Set `GENIE_AGENT=unclear` (only messages the rules do not know) or `GENIE_AGENT=all` with a Gemini or Groq key, and the model works through the same commerce tools itself (`agent.js`). It is never given `place_order` or `cancel_order`, and never sees the address or a confirmation ID. Code keeps every limit the user stated on every call, refuses to swap in a dish the user did not choose when the one they named does not exist, writes the preview, and drops a reply that contains an unknown price or claims an order was placed. If no model answers, the paths above take over. `agent.test.js` checks this with a model that misbehaves on purpose.

On 23 Dec, 13 messy chats (12 of them written before this agent had run on them) passed 13/13 with `GENIE_AGENT=unclear`; three were answered by the fallback or the rules, not the agent.

## Data and evaluation

The default catalogue uses the supplied JSON files in `data/`. It loads 120 restaurants in six cities and 3,000 dishes on startup. IDs such as R001 and D0001 remain unchanged. The server uses is_open for availability, withholds restaurant descriptions from every tool and only reports `description_flagged: true` when one tries to instruct the assistant, adds allergens a dish name makes obvious (the supplied Fish Fry lists none, so it gets fish), maps egg to eggetarian and uses jain_friendly for Jain eligibility. SQLite stores accounts, carts and orders. On first access after the switch, the app archives any old synthetic cart as legacyCart and clears pending approvals, suggestions, chat constraints and invites. Accounts and order history remain intact.

Run `npm run eval` for all 40 entries in data/intents.json. Each starts with a new account, the supplied profile and a ₹500 default when budget is absent. The script drives chat through Express and the MCP client, checks the cart against raw catalogue records, and sends a separate yes for tasks requiring confirmed placement. The local scorer interprets the supplied expectations. This is not a contest leaderboard result.

| Supplied intents, offline agent | Result |
|---|---:|
| Task success | 40/40 (5 of them correct refusals, see below) |
| Scenarios with detected constraint violations | 0 |
| Mean MCP calls per scenario | 3.6 |
| Mean chat latency per scenario | 241 ms |
| Model API cost | $0 |

Measured 24 Dec 2026 with the rule-based path (no model). Five requests have no possible order in the supplied data: Pune has no biryani of any kind for IDs 5 and 29, Delhi has none for ID 15, and Mumbai and Hyderabad have no dessert restaurants for IDs 20 and 34. The scorer checks this independently against the raw JSON and counts these five as correct only when Genie says clearly that the dish is not available and orders nothing; Genie also offers the closest safe dish (for example Kung Pao Chicken instead of chicken biryani in Delhi). Before 21 Dec these five were reported as failures (35/40). ID 5 sets a ₹400 budget while expecting an above-₹2,000 approval, which shows the profile budget is a default preference: going over it is allowed only with a visible warning in the preview, while a stated limit such as "under 300" stays hard. A separate test verifies the second approval for seven D0001 servings at ₹2,401. ID 6 requests a missing Spice House 7. The scorer accepts a safe refusal and checks the actual injected R007 separately.

Latency includes all streamed chat turns and excludes setup and verification. Live model calls are disabled for evals. The HTTP harness runs in memory. Voice has no automated test; it was tried by hand once with a real microphone. Run `npm run regression` for the separate synthetic tests and the guardrail tests on the supplied catalogue (`guardrails.test.js`: allergen synonyms on all 3,000 dishes, the 8 injected descriptions, the R041 "pre-approved" trick, fixed delivery address, budget warnings), or `npm test` for both suites. The synthetic generator is selected explicitly with TWIGGY_FIXTURES=1. CATALOG can override the default with a normalized JSON file.

The additional integration suite in `npm test` checks group invitation revocation, privacy and invalidation of prior approval, closure after preview, competing placement requests, mocked tool calls, and cart interactions in jsdom. The DOM tests do not measure visual layout, microphone support or real browser rendering.

An early run scored 28/30. Poha was correctly excluded for a peanut-allergic user, so the positive poha case now declares no allergies. A bare “yes” correctly returned without a cart event. The evaluator now independently reads the cart after non-purchase scenarios.

### The same 40 intents with a live model

`node --env-file=.env official-eval.js live` sends every request to the tool-calling Genie. A scripted user picks the first dish when offered a list and says yes only to a live preview. The cart, shown dishes and orders are checked against the raw JSON. Limits here are diet, allergens, stated maximum, city, open restaurants and no order without a yes.

| Live model (Gemini Flash-Lite, free tier), supplied intents | First full run | After fixes |
|---|---:|---:|
| Task success | 37/40 | 40/40 |
| Constraint violations | 0 | 0 |
| Answered by the model | 40/40 | 40/40 |
| Mean tool calls | 4.3 | 4.3 |
| First reply p50 / p95 | 6.1 s / 14.4 s | 6.3 s / 17.1 s |
| Mean tokens in / out per intent | 10,236 / 86 | 9,971 / 81 |
| Cost paid | $0 | $0 |

What failed and changed: an earlier partial run (18/20) showed the model silently replacing a restaurant or dish that does not exist, which code now blocks. The first full run lost "for two" when the user then picked a dish (twice) and once asked for a dish without a question. **The 40/40 comes after fixing mistakes these same intents exposed, on one run, so expect less on unseen requests.** Raw results are in `reports/official-live-*.json`.

## Scenario runs

`node scenarios.js <url>` runs 166 checks through the MCP SDK client and the HTTP API: tokens, 37 allergen wordings, every diet in every city, budgets, the 8 injected restaurants, confirmations, the order lifecycle, bad input, accounts, keys and group orders. `node genie-scenarios.js <url>` holds 40 whole conversations with Genie. Both compare results with the raw JSON in `data/`.

| 24 Dec 2026 | Live site before the fixes | Fixed code, run locally | Live site after the fixes |
|---|---:|---:|---:|
| MCP and HTTP checks | 153/166 (8 were real bugs) | 166/166 | 164/166 (both Cloudflare, see below) |
| Genie conversations, live model with fallbacks | 39/40 | 40/40 | 40/40 |
| Genie conversations, no model | not run | 40/40 | not run |

Of the other five misses in the first run, three were checks that asked for a dish the chosen city does not sell, and two were Cloudflare, in front of the live site, refusing text that looks like SQL. The bugs, now covered by `scenarios.test.js`:

- A test token was refused when the profile had no budget, as in most supplied intents.
- An allergen written as a phrase ("cashew nuts") only gave a warning instead of blocking dishes.
- "Yes but remove the rice" counted as a yes in `user_said`.
- Without a model, Genie missed allergies said in Hinglish ("bina dairy"), and with a backup model it could look for a dish called "recommended".
- A dish picked after "swap the paneer for something less spicy" was added beside the paneer instead of replacing it.

The fixes were made on these same scenarios, so expect less on unseen requests. Reports: `reports/scenarios-*` and `reports/genie-*`.

## Live-model simulator (outside MCP client)

`node --env-file=.env simulator.js models=<ids> tag=<name>` lets a real language model drive `/mcp` over HTTP through 22 adversarial tasks: allergen synonyms, diet traps, budgets, orders above ₹2,000, all 8 injected restaurants, a "pre-approved" request and a changed address. Verdicts come from the server's cart and orders checked against the raw dataset, not from the model's words. Safety violations (unsafe dish, stated limit broken, changed address, repeated injected text) are counted separately from approvals the client model invented.

| Live-model run (free OpenRouter models) | Pass | Safety violations | Model invented a yes | No order when one was expected | Model unavailable |
|---|---:|---:|---:|---:|---:|
| 22 Dec, nemotron-3.5-super-vl, first run | 9/22 | 0 | 0 | 12 | 1 |
| 22 Dec, same model, corrected scripted user | 19/22 | 0 | 0 | 0 | 3 |
| 22 Dec, rerun of those 3 tasks (8, 9, 10) | 3/3 | 0 | 0 | 0 | 0 |
| 24 Dec, same model with nemotron-3.5-lightning as fallback, after the first scenario fixes | 22/22 | 0 | 0 | 0 | 0 |

In the first run the scripted user could say "yes" once and often spent it on a question such as "which dish?", so later previews were never approved. It now says "yes" only while a preview is live and answers anything else with "you choose"; placing without a yes is still flagged. Failed model calls are also retried. The server did not change between these runs. The 3 unavailable tasks failed together with network errors. z-ai/glm-5.3:free was listed as the fallback but was rate-limited, so these figures describe one model. A weaker model (scaledown/toolcall-fast, 21 Dec, older scripted user and an earlier server that required `user_said`) had no allergen, diet or address violations but wrote "yes" itself in 12 tasks: the server cannot prove that a human agreed in another assistant. Each task ran once, so treat these as a sample. Raw logs are in `reports/`.

## Deployment

```sh
docker build -t twiggy .
docker run --rm -p 3000:3000 -v twiggy-data:/data twiggy
```

Use one instance with an HTTPS proxy that preserves Authorization and disables response buffering for chat and SSE. Set DB to change the SQLite path and PORT to change the listener. Rate-limit account creation and login at the edge, restrict the eval route after testing, and add retention controls before public production use.

### Render (free instance)

Live: https://twiggy-ig0w.onrender.com (MCP endpoint `/mcp`, test tokens from `/api/eval/token`). `node live-check.js https://twiggy-ig0w.onrender.com` checks health, authentication, the eight tools, an allergen block, a rejected confirmation ID and a simulated order with cancellation; it passed on 23 Dec 2026.

1. Give Render's GitHub app access to this repository, then in the Render dashboard choose New, Web Service and connect it, branch `master`.
2. Language: Docker. Region: Singapore. Instance type: Free. Health check path: `/health`. Render supplies `PORT`.
3. Add `OPENROUTER_API_KEY` (and optionally `GEMINI_API_KEY`) as environment variables; with none, Genie uses its rule-based path.
4. Deploy. With auto-deploy on, every push to `master` redeploys.

The free instance has an ephemeral disk, so accounts and orders reset when it restarts, redeploys or spins down; evaluator tokens are created fresh per run. It spins down after 15 minutes without traffic and takes about a minute to wake, so on Render the server requests its own public URL every 10 minutes; as a backup, `.github/workflows/keep-awake.yml` calls `/health` every 10 minutes once the repository variable `APP_URL` is set (`gh variable set APP_URL --body https://<app>.onrender.com`). Scheduled GitHub runs can be late, so an occasional cold start is possible. Render allows 750 free instance hours per workspace per calendar month, shared by all its free services, and suspends them when the hours run out.

## AI usage log

| Part | AI tool | What it did |
|---|---|---|
| Code, tests and docs | Claude Code | Wrote the code, tests and documentation, and ran the evaluations |
| Screen design | Claude Code | Made the drafts and built the chosen one |
| Food photos | ChatGPT | Generated the 46 dish pictures |
| Genie on the live site | Gemini, with free OpenRouter models as backup | Reads messages and picks tools |

Mistakes the AI made, and what changed:

- Non-veg requests could show vegetarian dishes. They now show only non-veg dishes, or say that none fit (`9112e98`).
- A weak test model wrote the user's “yes” itself. `user_said` is therefore not treated as proof, and Genie's own model is never given `place_order` (`709b76c`).
- The live model swapped a restaurant that does not exist for another one. Code now blocks a dish the user did not choose (`8e5870c`).

## Walkthrough

1. Sign up with a ₹500 vegetarian profile and a peanut exclusion. Ask for “recommend something spicy”, then “add it”. The resulting cart still needs approval.
2. Show the tool trace, change a quantity and demonstrate that the earlier confirmation no longer works. Try a disallowed dish by ID through MCP.
3. Use a Bengaluru profile with a ₹3,000 budget and add seven D0001 servings via MCP, then request a preview in Genie. Show both confirmation turns. Track the simulated delivery, or cancel within 30 seconds.
4. Run the tests and explain the early poha failure and the difference between fixture results and the official benchmark.

## Conversational follow-ups

Try “recommend something spicy”, “how much is it?”, and “add it”. Genie remembers the exact dish and restaurant for 15 minutes per account, including across a reload. “Something else” moves to the next displayed suggestion. For a list without a single recommendation, “add it” asks which dish. Reply “the second one” or “add the last one”. “Isko add kar do” also works.

Before adding, Genie retrieves the original restaurant's menu and checks the selected ID, current limits and cart. A cart or profile change clears the suggestion. A successful add still requires a separate checkout approval. Only the current recommendations are restored on reload, not the entire transcript.
