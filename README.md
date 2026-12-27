# NDR Rescue

A chat agent for cash-on-delivery parcels that couldn't be delivered. It talks to the customer in English, Hindi, Hinglish or Tamil, works out what to do (new slot, corrected address, prepaid or return) and writes it to the courier's TMS. The ops desk can follow every chat in a console and take over.

Built for Dellivery, the made-up courier in India AI Open Round 2.

- Live: https://ndr-rescue-jlsg.onrender.com
- Desk console: https://ndr-rescue-jlsg.onrender.com/console (password `ndr-demo`)
- [ARCHITECTURE.md](ARCHITECTURE.md): how it works
- [docs/discovery.md](docs/discovery.md): the problem and the pilot data
- [docs/build-log.md](docs/build-log.md): what broke and how I fixed it

## Running it
You need Node 24. If `DATABASE_URL` isn't set, it runs Postgres inside the process (PGlite), so there is no database to install.

```sh
npm install
cp .env.example .env     # add a TMS key and a LongCat key, set DEMO_MODE=1 and a CONSOLE_PASSWORD
npm run dev              # http://localhost:3000
```

It also runs without a `LONGCAT_API_KEY`, using only the rules.

To get a TMS key:
```sh
curl -X POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants -H 'content-type: application/json' -d '{"name":"my-test"}'
```

## Trying it
1. Create a test NDR on the home page and chat as the customer. For example, `office se 6 ke baad milunga, Tuesday theek rahega`, then `haan`. Pick one of the days it offers (there are no deliveries on Sundays).
2. Open `/console` to see the chat, its timeline and what was written to the TMS. You can take the chat over and reply yourself.

## Test hooks
These are on when `EVAL_HOOKS=1`:
```
POST /api/eval/conversations                 {"awb","tms_api_key"}
POST /api/eval/conversations/{id}/messages   {"text"}
```

## Tests and evals
```sh
npm test
npm run fetch-pack && npm run eval           # the 300 sample conversations
npm run eval -- eval/heldout.jsonl           # 125 conversations written without seeing the code
npm run eval -- eval/heldout5.jsonl          # the latest unseen set (2 to 4 are the earlier ones)
npm run eval -- eval/heldout5.jsonl --rules  # same set without the LLM
npm run eval -- data/sample_conversations.jsonl --faults   # with random 500s and dropped replies
node scripts/live-check.ts http://localhost:3000           # every outcome against the real sandbox
```

## Results
All 300 sample conversations pass, also with 15% errors and 10% dropped replies switched on, and without a double booking. They are generated from templates though, so I don't read much into that.

To get a more useful number I had separate AI agents write new conversations without seeing the code or the word lists. This is how each set did the first time it was run:

| Set | Rules only | Rules + LLM |
|---|---|---|
| 1 (125 chats) | 79 (63%) | not connected yet |
| 2 (120 chats) | 94 (78%) | not connected yet |
| 3 (120 chats) | 80 (67%) | 96 (80%) |
| 4 (120 chats) | 84 (70%) | 109 (91%) |
| 5 (120 chats) | 85 (71%) | 104 (87%) |

After each run I fixed what the set had shown, so running it again now only tells you whether something broke. No case was edited after its first run. On the last two sets together it got 213 of 240 right, so I'd expect about 89% on new conversations. The difference between sets 4 and 5 is small enough to be chance.

Street addresses are the weakest part: 14 of 20 on set 4 and 12 of 20 on set 5. They are read by rules on our own server because addresses may not go to an outside AI. The customer sees each address before it is saved.

The AI costs Rs 0.06 to 0.07 per booked slot, against a limit of Rs 10. I used the list price of LongCat-2.5 for this, because there is no published price for the Flash preview it runs on. WhatsApp, hosting and desk time are not included.

## Deploying
`render.yaml` sets up one free web service. The database can be any Postgres, passed as `DATABASE_URL`. Tables are created at start-up.

1. Create a Postgres database (I used Neon), two TMS keys (one for the live feed, one for visitors' test shipments) and a LongCat API key.
2. In Render, choose New > Blueprint, connect this repo and fill in the values. Render only asks for them when it first creates the service. The app finds its own public address and registers the TMS webhook with it.
3. Free Render services go to sleep, so set up an uptime ping on `/healthz`. It doesn't query the database, which lets a free database sleep too.

## Voice
"Talk instead" on the chat page reads the agent's messages aloud and listens for the answer in Hindi, Tamil or English. It feeds the same chat, so a spoken yes goes through the same checks as a typed one. It works in browsers with speech recognition (Chrome and Edge). Chrome sends the audio to Google, so the page asks first and stops listening when the next answer could be an address. This is a call in the web page, there is no phone number to ring. I have tested it with a fake speech engine but not with real voices yet.

## Known limits
- If the day's `LLM_DAILY_TOKENS` run out or the key stops working, the agent continues on rules alone. `/healthz` and the console show this.
- In demo mode the console password is public, so visitors can see and change the sandbox shipments. Set `DEMO_MODE=0` for real use.
- "Contacted" in the metrics means a chat was opened. Nothing sends an SMS or WhatsApp yet, so someone has to share the link.
- "Contacted within 30 min" counts from the failed attempt. It looks low on demo data because many sandbox NDRs are already old when they arrive.
- "Rescued" means a slot was booked. The sandbox doesn't say whether the parcel was delivered afterwards.
- No native speaker has checked the Hindi and Tamil texts yet.
