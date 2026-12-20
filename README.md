# Twiggy and Genie

Node 26, Express, SQLite and the official MCP TypeScript SDK. The local demo uses synthetic data and simulated orders. It does not contact restaurants or process payments.

## Run

Use Node 26 and npm. Run `npm ci`, then `npm start`. Open http://localhost:3000 and sign up with an address and a password of at least ten characters. Try “Something spicy under ₹300 in 30 minutes, no peanuts”, “make it two”, “swap the paneer for something less spicy”, then “yes”. Use a fresh cart for unrelated requests. Changing your profile clears the cart.

The microphone appears in browsers with SpeechRecognition. Microphone access normally requires HTTPS or localhost. Voice requests may be processed by the browser vendor. Voice replies use speech synthesis. Typed English and a small Hinglish vocabulary work without a model key.

## Optional model and group ordering

Copy `.env.example` to `.env`. Set LLM_API_KEY and LLM_MODEL to credentials and a tool-capable model ID for your provider. The default endpoint is OpenRouter. LLM_ENDPOINT accepts an HTTPS Chat Completions endpoint with named function calling. Restart after changes. Keep keys server-side. When enabled, the provider receives the current request, up to four recent requests and cart names and counts. Avoid including private details in chat. Local matching runs if a key or model is missing or the provider fails. The model path was tested with mock responses only.

Add a dish, select **Invite friends**, and copy the generated link. A friend signs in with a different account, opens the link and chooses from the shared restaurant. The owner sees updates within three seconds. The link lasts one hour, can be revoked with **End group order**, and closes on checkout or cart clearing. Share only with trusted friends. Anyone signed in with the link can add eligible dishes. Use a reachable host for friends on other devices.

Breakfast suggestions use India time from 05:00 through 10:59. Three synthetic dishes have generated food illustrations. The route shown during delivery is a simulation without GPS. Cart quantities, approvals and cancellation can be controlled without voice.

## Test token and remote MCP

Each request creates an isolated user. Sessions last 24 hours.

```sh
curl -sS http://localhost:3000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
```

Copy the returned token into the Authorization header as `Bearer TOKEN`. In MCP Inspector select Streamable HTTP and use `http://localhost:3000/mcp` or the deployed HTTPS equivalent. Set ALLOWED_ORIGIN to the exact Inspector origin if it sends an Origin header from another host. The endpoint supports stateless POST and returns 405 for standalone GET and DELETE.

| Tool | Example arguments |
|---|---|
| search_restaurants | `{"min_spice":4,"max_price":299,"max_eta":30,"veg":true}` |
| get_menu | `{"restaurant_id":"r0"}` |
| add_to_cart | `{"dish_id":"d0","quantity":1}` |
| view_cart | `{}` |
| preview_order | `{}` |
| place_order | `{"confirmation_id":"ID_FROM_PREVIEW"}` |
| track_order | `{}` for latest, or supply order_id |
| cancel_order | `{"order_id":"ID_FROM_ORDER"}` |

Use returned IDs. Search and menu also accept query, cuisine, min_rating, max_spice, diet and exclude_allergens. Prices are whole rupees. For absolute quantities use set=true, including zero for removal. Supply replace_dish_id for a swap. Only one restaurant is allowed per cart. Above ₹2,000 obtain a second approval and pass confirm_high_value=true. External clients must collect genuine user consent. The server can verify the ID and flag but cannot observe a human click in another assistant.

Each tool has a JSON POST counterpart at `/api/<tool_name>`. POST /api/signup accepts email, password and profile. POST /api/login accepts email and password. Read or replace the profile with authenticated GET or PUT /api/profile. POST /api/chat with a message streams NDJSON. GET /api/events streams the latest order as SSE.

## Data and evaluation

The official files were unavailable. The built-in generator creates 120 restaurants across six cities with 3,000 dish records using 25 repeated dish templates. These are fictional ingredient labels. Do not use them for real allergy decisions. To load a normalized JSON array set CATALOG to its path. See catalog.js for exact schemas. Export the fixture shape with the following command.

```sh
node --input-type=module -e "import {catalog} from './catalog.js'; console.log(JSON.stringify(catalog,null,2))" > example.json
```

Run `npm test` or `npm run eval` with the default catalogue. The script provisions fresh users, drives chat through Express and the SDK client, and checks cart contents, quantities, order events and selected diet, allergy, price, ETA and approval constraints. Additional assertions cover authentication, cross-user access, replay, expiry, order stages, cancellation, high totals, closed restaurants and description stripping.

| Local synthetic run | Result |
|---|---:|
| Task success | 43/43 |
| Scenarios with detected violations | 0 |
| Mean MCP calls per scenario | 3.77 |
| Mean chat latency per scenario | 190 ms |
| Model API cost | $0 |

These are developer-written examples, not results on the supplied benchmark. Latency includes streamed text pacing and all chat turns, excluding provisioning and independent verification. The evaluator explicitly disables live model calls. Model usage in a configured app may incur provider charges. The default harness passes serialized HTTP through Node's parser in memory because this workspace denies socket binding. Run `NETWORK=1 npm test` on a host allowing loopback to exercise actual TCP. Live Inspector, browser voice, deployment and TCP remain unverified.

The additional integration suite in `npm test` checks group invitation revocation, privacy and invalidation of prior approval, closure after preview, competing placement requests, mocked tool calls, and cart interactions in jsdom. The DOM tests do not measure visual layout, microphone support or real browser rendering.

An early run scored 28/30. Poha was correctly excluded for a peanut-allergic user, so the positive poha case now declares no allergies. A bare “yes” correctly returned without a cart event. The evaluator now independently reads the cart after non-purchase scenarios.

## Deployment

```sh
docker build -t twiggy .
docker run --rm -p 3000:3000 -v twiggy-data:/data twiggy
```

Use one instance with persistent storage and an HTTPS proxy that preserves Authorization and disables response buffering for chat and SSE. Set DB to change the SQLite path and PORT to change the listener. Rate-limit account creation and login at the edge, restrict the eval route after testing, and add retention controls before public production use. The repository has no live deployment configured.


## Walkthrough

1. Sign up with a ₹500 vegetarian profile and a peanut exclusion. Ask for “veg biryani under ₹230”, then “make it two”. Accept the cheaper suggestion with “swap it”. The resulting cart still needs approval.
2. Show the tool trace, change a quantity and demonstrate that the earlier confirmation no longer works. Try a disallowed dish by ID through MCP.
3. Use a separate profile with a ₹3,000 budget for “family feast”. Show both confirmation turns. Track the simulated delivery, or cancel within 30 seconds.
4. Run the tests and explain the early poha failure and the difference between fixture results and the official benchmark.

## Conversational follow-ups

Try “recommend something spicy”, “how much is it?”, and “add it”. Genie remembers the exact dish and restaurant for 15 minutes per account, including across a reload. “Something else” moves to the next displayed suggestion. For a list without a single recommendation, “add it” asks which dish. Reply “the second one” or “add the last one”. “Isko add kar do” also works.

Before adding, Genie retrieves the original restaurant's menu and checks the selected ID, current limits and cart. A cart or profile change clears the suggestion. A successful add still requires a separate checkout approval. Only the current recommendations are restored on reload, not the entire transcript.
