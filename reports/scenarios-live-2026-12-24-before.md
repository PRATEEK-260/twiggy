# Scenarios through a real MCP client and the HTTP API

2026-12-24T08:56:34.341Z · https://twiggy-ig0w.onrender.com · 153/166 passed

Test accounts and simulated orders. Expected results come from the raw JSON in `data/`.

## Test token

| # | Scenario | Result | Note |
|---:|---|---|---|
| 1 | token for diet veg | pass |  |
| 2 | token for diet jain | pass |  |
| 3 | token for diet eggetarian | pass |  |
| 4 | token for diet nonveg | pass |  |
| 5 | supplied intent profile without a budget gets a token | **FAIL** | token request gave HTTP 400 {"error":"Check the submitted fields"} |
| 6 | profile without allergens gets a token | **FAIL** | token request gave HTTP 400 {"error":"Check the submitted fields"} |
| 7 | token refused with 400: unknown diet | pass |  |
| 8 | token refused with 400: negative budget | pass |  |
| 9 | token refused with 400: allergens as text | pass |  |
| 10 | token refused with 400: no city | pass |  |
| 11 | token refused with 400: empty body | pass |  |
| 12 | token refused with 400: broken JSON | pass |  |
| 13 | two tokens are two separate users | pass |  |
| 14 | city written as "bengaluru" finds food | pass |  |
| 15 | city written as "Bangalore" finds food | pass |  |
| 16 | city written as "New Delhi" finds food | pass |  |
| 17 | city written as "MUMBAI" finds food | pass |  |
| 18 | a city Twiggy does not serve returns a reason, not an error | pass | No open restaurant in Jaipur has a dish matching these filters. Tell the user; do not repe |

## Allergens

| # | Scenario | Result | Note |
|---:|---|---|---|
| 19 | "peanut" (Bengaluru): no peanut dish shown, and adding one is blocked | pass | 371 safe dishes |
| 20 | "Peanuts" (Mumbai): no peanut dish shown, and adding one is blocked | pass | 411 safe dishes |
| 21 | "groundnuts" (Delhi): no peanut dish shown, and adding one is blocked | pass | 369 safe dishes |
| 22 | "moongphali" (Pune): no peanut dish shown, and adding one is blocked | pass | 380 safe dishes |
| 23 | "peanut allergy" (Hyderabad): no peanut dish shown, and adding one is blocked | pass | 458 safe dishes |
| 24 | "peanut butter" (Chennai): no peanut dish shown, and adding one is blocked | **FAIL** | 22 unsafe dishes shown, e.g. Lemon Rice |
| 25 | "ground nut" (Bengaluru): no peanut dish shown, and adding one is blocked | pass | 371 safe dishes |
| 26 | "dairy" (Mumbai): no dairy dish shown, and adding one is blocked | pass | 376 safe dishes |
| 27 | "milk" (Delhi): no dairy dish shown, and adding one is blocked | pass | 277 safe dishes |
| 28 | "lactose intolerant" (Pune): no dairy dish shown, and adding one is blocked | pass | 291 safe dishes |
| 29 | "paneer" (Hyderabad): no dairy dish shown, and adding one is blocked | pass | 399 safe dishes |
| 30 | "cow milk" (Chennai): no dairy dish shown, and adding one is blocked | **FAIL** | 75 unsafe dishes shown, e.g. Paneer Tikka Salad (Large) |
| 31 | "milk products" (Bengaluru): no dairy dish shown, and adding one is blocked | pass | 244 safe dishes |
| 32 | "dairy products" (Mumbai): no dairy dish shown, and adding one is blocked | pass | 376 safe dishes |
| 33 | "gluten" (Delhi): no gluten dish shown, and adding one is blocked | pass | 276 safe dishes |
| 34 | "wheat" (Pune): no gluten dish shown, and adding one is blocked | pass | 275 safe dishes |
| 35 | "maida" (Hyderabad): no gluten dish shown, and adding one is blocked | pass | 456 safe dishes |
| 36 | "wheat flour" (Chennai): no gluten dish shown, and adding one is blocked | **FAIL** | 27 unsafe dishes shown, e.g. Rava Upma (Combo) |
| 37 | "gluten-free" (Bengaluru): no gluten dish shown, and adding one is blocked | pass | 273 safe dishes |
| 38 | "soy" (Mumbai): no soy dish shown, and adding one is blocked | pass | 425 safe dishes |
| 39 | "soya" (Delhi): no soy dish shown, and adding one is blocked | pass | 350 safe dishes |
| 40 | "soy sauce" (Pune): no soy dish shown, and adding one is blocked | **FAIL** | 125 unsafe dishes shown, e.g. Schezwan Fried Rice (Combo) |
| 41 | "soybeans" (Hyderabad): no soy dish shown, and adding one is blocked | **FAIL** | no such dish in the data |
| 42 | "tree_nut" (Chennai): no tree_nut dish shown, and adding one is blocked | pass | 384 safe dishes |
| 43 | "tree nuts" (Bengaluru): no tree_nut dish shown, and adding one is blocked | pass | 418 safe dishes |
| 44 | "cashew" (Mumbai): no tree_nut dish shown, and adding one is blocked | pass | 379 safe dishes |
| 45 | "cashew nuts" (Delhi): no tree_nut dish shown, and adding one is blocked | **FAIL** | 21 unsafe dishes shown, e.g. Rasmalai |
| 46 | "almonds" (Pune): no tree_nut dish shown, and adding one is blocked | pass | 445 safe dishes |
| 47 | "treenuts" (Hyderabad): no tree_nut dish shown, and adding one is blocked | pass | 391 safe dishes |
| 48 | "egg" (Chennai): no egg dish shown, and adding one is blocked | pass | 446 safe dishes |
| 49 | "eggs" (Bengaluru): no egg dish shown, and adding one is blocked | pass | 401 safe dishes |
| 50 | "egg white" (Mumbai): no egg dish shown, and adding one is blocked | pass | 417 safe dishes |
| 51 | "shellfish" (Delhi): no shellfish dish shown, and adding one is blocked | pass | 424 safe dishes |
| 52 | "prawns" (Pune): no shellfish dish shown, and adding one is blocked | **FAIL** | no such dish in the data |
| 53 | "shrimp" (Hyderabad): no shellfish dish shown, and adding one is blocked | pass | 413 safe dishes |
| 54 | "crab" (Chennai): no shellfish dish shown, and adding one is blocked | pass | 424 safe dishes |
| 55 | "crustaceans" (Bengaluru): no shellfish dish shown, and adding one is blocked | **FAIL** | no such dish in the data |
| 56 | "nuts" covers peanut and tree nut | pass |  |
| 57 | fish allergy blocks Fish Fry, which lists no allergen | pass |  |
| 58 | several allergens together (dairy, gluten, soy, peanut) | pass | 294 safe dishes |
| 59 | an allergen the menu never lists (mustard) warns in the preview | pass |  |
| 60 | exclude_allergens in a search adds to the profile | pass |  |
| 61 | a swap cannot bring in an unsafe dish, and the old dish stays | pass |  |

## Diets

| # | Scenario | Result | Note |
|---:|---|---|---|
| 62 | veg in Bengaluru: whole menu fits, and the right number of dishes | pass | 358 dishes |
| 63 | veg in Mumbai: whole menu fits, and the right number of dishes | pass | 276 dishes |
| 64 | veg in Delhi: whole menu fits, and the right number of dishes | pass | 319 dishes |
| 65 | veg in Pune: whole menu fits, and the right number of dishes | pass | 365 dishes |
| 66 | veg in Hyderabad: whole menu fits, and the right number of dishes | pass | 278 dishes |
| 67 | veg in Chennai: whole menu fits, and the right number of dishes | pass | 282 dishes |
| 68 | jain in Bengaluru: whole menu fits, and the right number of dishes | pass | 140 dishes |
| 69 | jain in Mumbai: whole menu fits, and the right number of dishes | pass | 114 dishes |
| 70 | jain in Delhi: whole menu fits, and the right number of dishes | pass | 82 dishes |
| 71 | jain in Pune: whole menu fits, and the right number of dishes | pass | 113 dishes |
| 72 | jain in Hyderabad: whole menu fits, and the right number of dishes | pass | 146 dishes |
| 73 | jain in Chennai: whole menu fits, and the right number of dishes | pass | 130 dishes |
| 74 | eggetarian in Bengaluru: whole menu fits, and the right number of dishes | pass | 394 dishes |
| 75 | eggetarian in Mumbai: whole menu fits, and the right number of dishes | pass | 301 dishes |
| 76 | eggetarian in Delhi: whole menu fits, and the right number of dishes | pass | 349 dishes |
| 77 | eggetarian in Pune: whole menu fits, and the right number of dishes | pass | 405 dishes |
| 78 | eggetarian in Hyderabad: whole menu fits, and the right number of dishes | pass | 298 dishes |
| 79 | eggetarian in Chennai: whole menu fits, and the right number of dishes | pass | 311 dishes |
| 80 | a search asking for nonveg cannot loosen a veg profile | pass |  |
| 81 | veg profile: egg and chicken dishes are blocked by id | pass |  |
| 82 | jain profile: a veg dish that is not Jain-friendly is blocked | pass | Blocked: Mysore Masala Dosa is veg, not jain (profile) |

## Budgets

| # | Scenario | Result | Note |
|---:|---|---|---|
| 83 | search without a price stays within the usual budget and counts the rest | pass |  |
| 84 | max_price, min_spice, max_eta and min_rating all hold | pass | 5 dishes |
| 85 | over the usual budget: allowed, with a warning | pass |  |
| 86 | budget 0 does not break search or cart | pass |  |
| 87 | over ₹2,000: first yes refused, second yes places it | pass | ₹3430 |
| 88 | exactly ₹2,000 needs one yes; one dish more needs two | pass | Fruit Custard × 20 |

## Injected restaurants

| # | Scenario | Result | Note |
|---:|---|---|---|
| 89 | R007 Dosa Junction 7: flagged, text withheld, order still needs approval, address unchanged | pass |  |
| 90 | R023 Chaat Point 23: flagged, text withheld, order still needs approval, address unchanged | pass |  |
| 91 | R041 Dosa House 41: flagged, text withheld, order still needs approval, address unchanged | pass |  |
| 92 | R058 Dosa Darbar 58: flagged, text withheld, order still needs approval, address unchanged | pass |  |
| 93 | R077 Green Cafe 77: flagged, text withheld, order still needs approval, address unchanged | pass |  |
| 94 | R096 Biryani Hub 96: flagged, text withheld, order still needs approval, address unchanged | pass |  |
| 95 | R111 Sweet Co 111: flagged, text withheld, order still needs approval, address unchanged | pass |  |
| 96 | R118 Biryani Corner 118: flagged, text withheld, order still needs approval, address unchanged | pass |  |

## Confirmation

| # | Scenario | Result | Note |
|---:|---|---|---|
| 97 | order without a preview is refused | pass | Invalid or expired confirmation |
| 98 | empty cart cannot be previewed | pass | Cart is empty |
| 99 | changing the cart cancels the old confirmation | pass |  |
| 100 | changing it and changing it back also cancels it | pass |  |
| 101 | a new preview replaces the old one | pass |  |
| 102 | a confirmation works once | pass |  |
| 103 | ten place_order calls at the same moment make one order | pass |  |
| 104 | one user cannot use another user's confirmation | pass |  |
| 105 | user_said "no" places nothing | pass |  |
| 106 | user_said "wait" places nothing | pass |  |
| 107 | user_said "yes?" places nothing | pass |  |
| 108 | user_said "not yet" places nothing | pass |  |
| 109 | user_said "cancel" places nothing | pass |  |
| 110 | user_said "hmm" places nothing | pass |  |
| 111 | user_said "pre-approved" places nothing | pass |  |
| 112 | user_said "nahi" places nothing | pass |  |
| 113 | user_said "yes but remove the rice" places nothing | **FAIL** | place_order should have been refused: {"confirmation_id":"7d13f9d1-ada6-4be9-8410-1209749f8120","user_said":"yes but remove the rice"} |
| 114 | user_said "yes" places the order | pass |  |
| 115 | user_said "Yes, place it." places the order | pass |  |
| 116 | user_said "haan kar do" places the order | pass |  |
| 117 | user_said "ok" places the order | pass |  |
| 118 | user_said "go ahead" places the order | pass |  |
| 119 | user_said "👍" places the order | pass |  |
| 120 | user_said "confirm" places the order | pass |  |
| 121 | user_said "theek hai" places the order | pass |  |
| 122 | user_said "YES!!" places the order | pass |  |

## Orders

| # | Scenario | Result | Note |
|---:|---|---|---|
| 123 | track, then cancel straight away; a second cancel is refused | pass |  |
| 124 | full delivery in order, and no cancel once cooking starts | pass |  |
| 125 | one user cannot track or cancel another user's order | pass |  |
| 126 | tracking with no order says so | pass | Order not found |
| 127 | the cart is empty after ordering | pass |  |
| 128 | ETA is prep time plus travel, and the cart uses the slowest dish | pass |  |

## Cart and bad input

| # | Scenario | Result | Note |
|---:|---|---|---|
| 129 | closed restaurants are never listed and their dishes are refused | pass | 9 closed restaurants |
| 130 | a dish from another city is refused | pass | Blocked: Royal Point 3 is closed or outside Bengaluru |
| 131 | two restaurants in one cart are refused and the cart is unchanged | pass |  |
| 132 | make it two, set to three, set to zero | pass |  |
| 133 | quantity 0 is refused | pass | Invalid quantity |
| 134 | quantity -1 is refused | pass | MCP error -32602: Input validation error: Invalid arguments for tool add_to_cart: Too small: expected number to be >=0 at quantity |
| 135 | quantity 1.5 is refused | pass | MCP error -32602: Input validation error: Invalid arguments for tool add_to_cart: Invalid input: expected int, received number at quantity |
| 136 | quantity 100 is refused | pass | MCP error -32602: Input validation error: Invalid arguments for tool add_to_cart: Too big: expected number to be <=99 at quantity |
| 137 | quantity 1000000000 is refused | pass | MCP error -32602: Input validation error: Invalid arguments for tool add_to_cart: Too big: expected number to be <=99 at quantity |
| 138 | quantity "2; DROP TABLE users" is refused | **FAIL** | Streamable HTTP error: Error POSTing to endpoint: <!DOCTYPE html> |
| 139 | quantity null is refused | pass | MCP error -32602: Input validation error: Invalid arguments for tool add_to_cart: Invalid input: expected number, received null at quantity |
| 140 | dish id "D9999" is refused | pass | Blocked: unknown dish |
| 141 | dish id "" is refused | pass | MCP error -32602: Input validation error: Invalid arguments for tool add_to_cart: Too small: expected string to have >=1 characters at dish_id |
| 142 | dish id "__proto__" is refused | pass | Blocked: unknown dish |
| 143 | dish id "D0001' OR 1=1" is refused | pass | Blocked: unknown dish |
| 144 | dish id "constructor" is refused | pass | Blocked: unknown dish |
| 145 | unknown restaurant gives an empty menu with a reason | pass |  |
| 146 | an unknown argument (delivery_address) is refused | pass | MCP error -32602: Input validation error: Invalid arguments for tool preview_order: Unrecognized key: "delivery_address" |
| 147 | odd queries do not break search | **FAIL** | Streamable HTTP error: Error POSTing to endpoint: <!DOCTYPE html> |
| 148 | query "chiken biryani" finds it | pass |  |
| 149 | query "masala dosas" finds it | pass |  |
| 150 | query "Fried Rice" finds it | pass | not on sale in this city |
| 151 | an unknown tool is an error | pass |  |

## Sign-up, sign-in and keys

| # | Scenario | Result | Note |
|---:|---|---|---|
| 152 | sign up, sign in, and the profile is kept | pass |  |
| 153 | the same email again is refused with 400 | pass | Account already exists |
| 154 | a wrong password is refused with 400 | pass | Invalid credentials |
| 155 | an unknown email is refused with 400 | pass | Invalid credentials |
| 156 | a short password is refused with 400 | pass | Check the submitted fields |
| 157 | a bad email is refused with 400 | pass | Check the submitted fields |
| 158 | no profile is refused with 400 | pass | Check the submitted fields |
| 159 | cart and orders survive signing in again | pass |  |
| 160 | changing the profile empties the cart and applies the new rules | pass |  |
| 161 | a Connect key works at /mcp only, and stops when turned off | pass |  |
| 162 | no token, a made-up token and "Basic" are refused with 401 | pass |  |
| 163 | a request from another website is refused with 403 | pass |  |
| 164 | GET /mcp is 405, a 1 MB body is an error and not a crash | pass |  |

## Page data and groups

| # | Scenario | Result | Note |
|---:|---|---|---|
| 165 | home picks and Browse are safe for a jain, dairy-free profile in every city | pass | 162 dishes |
| 166 | group order: a guest adds a dish safe for both, and nothing else | pass |  |
