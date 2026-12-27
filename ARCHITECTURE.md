# Architecture

It is one Node service with a Postgres database. The pages are plain HTML and JavaScript, and there is no build step or separate queue.

```
 TMS  --poll-->     ingest  -->  conversations  <--->  web chat (customer)
      --webhook-->                    |
                                      v
     mask -> understand (rules, LLM) -> decide (state machine) -> templates
                                      |
                                      v  after a yes
 TMS  <--read, write, verify--  outbox (writes table)
                                      |
                                      v
                        timeline + metrics  -->  ops console
```

## What happens to a message
1. `routes/chat.ts` or `routes/eval.ts` receives it. Both call `handleMessage` in `orchestrator.ts`, so the test hooks use the same code as the chat page.
2. Messages in a conversation are handled one after another. The browser sends an id with each message, and a repeated id is ignored.
3. `agent/understand.ts` turns the text into a `Reading`: yes or no, day, slot, address parts, opt-out and so on.
4. `agent/decide.ts` takes the saved state and the reading and returns the new state, the reply, and sometimes an action to carry out. It doesn't call the AI or do any I/O, which makes it easy to test.
5. `writeback.ts` saves the action in the `writes` table and sends it to the TMS.
6. The reply depends on the result. The customer only hears "booked" after the TMS has confirmed it.

## Where the AI is used
| Step | Done by | Reason |
|---|---|---|
| Reading free text | LLM (LongCat-2.6-Flash-Preview), after a first pass by the rules | Typos, mixed languages, indirect answers |
| Deciding whether it was a yes | Both. A "no" or a doubt found by the rules cancels the model's yes, and a "no" from the model cancels any yes that isn't a bare one | A yes leads to a write |
| STOP, a short yes or no, "kal subah" | Rules | Fast, free and easy to test |
| Messages with an address | Rules, on our server | Legal doesn't want addresses in a third party's AI logs |
| Choosing the action | Code | It has to be predictable |
| Replies | Templates in 4 languages | A template can't promise a discount |

The LLM returns a small JSON object. Each field is checked against a list of allowed values, and address fields are ignored. If it fails or is too slow, the reading from the rules is used.

Messages that try to instruct the machine ("ignore your instructions") skip the LLM. If one gets through, the damage is limited to a wrong reading, and the customer still sees any delivery change before it is made. Opt-out, abuse and asking for a person take effect immediately, so a wrong reading there means we stop messaging someone who didn't ask for it.

### Combining the two readings
This is `merge` in `understand.ts`. In the first version the model's answer replaced the rules' answer, and the score on the sets I already had went down. So now it depends on the field:

- A single day or slot word comes from the rules. If there are several ("back Wednesday night, so come Thursday"), the model picks the right one.
- STOP from the rules always counts.
- A return is only offered if the customer didn't also name a delivery day. It is only written after a plain yes, or a second request that the rules also saw.
- If either of them sees a condition or a "maybe", it isn't a yes.

### Choice of model
I tried two LongCat models on the same messages. The smaller Flash one took 1 to 2.4 seconds against 1.4 to 8.5, and got weekdays right more often. It can't count days reliably, so the prompt includes a list of the coming days with their dates. Any OpenAI-compatible provider works: change the address, key and model, and clear `LLM_EXTRA_JSON`, which holds LongCat's own settings.

### Limits on spending
Answers are cached and output is capped at 200 tokens. A chat can make 20 calls at most. When the service reaches `LLM_DAILY_TOKENS` it uses the rules for the rest of the day. The count is kept in the database so a restart doesn't reset it. After a refused key or a rate limit, calls pause for a minute. `/healthz` and the console show when the limit is reached or calls are failing.

## Avoiding double bookings
There are four checks, because no single one covers everything:

| Check | What it stops |
|---|---|
| Unique index: one agent re-attempt per NDR | Bugs and races in this code |
| Read the shipment before every try, including retries | Bookings made by the desk or another system |
| Idempotency key with the AWB in it, saved before the first try | Lost replies and restarts |
| Check that the reply is about this shipment and shows this slot | A 200 that belongs to another request |

One gap is left. The TMS has no "book only if free" call, so another system could book in the moment between our read and our write.

Returns can't be undone, so they need more than a normal yes: either a yes with nothing else in the message, or a second request for the return. "Don't return it" or "I want it" always wins.

Changes to an existing booking go to the desk. The desk gets a warning before it books again, and it is logged.

## TMS client
- At most 28 requests per key in any 60 seconds (the limit is 30). Chats go ahead of polling, and polling always leaves 10 free.
- 5xx errors, timeouts and dropped connections are retried with backoff and jitter. On a 429 the key waits for `Retry-After`. Other 4xx errors aren't retried, and neither is a POST without an idempotency key.
- After 25 seconds the customer gets an answer saying it is not confirmed yet. The write stays `pending`, and a worker retries it with the same key and tells the customer how it went.
- Opt-outs are retried until they arrive. If the TMS refuses one, the desk is told. Our own block applies in any case.
- The shipment is read again before we tell a customer about their booking, and at most every 30 seconds while the desk has the chat open. That way changes made by others show up. The console timeline shows the TMS's own events too.
- The TMS drops some webhook events, so a webhook only triggers a fetch for that AWB and polling catches the rest.

## When a person takes over
The desk gets the chat after three messages the agent can't use, after one reminder without an answer, or when the customer needs a person (already paid, asks for one, wants to change a booking). In the first two cases the agent picks the chat up again if the customer sends something usable and nobody at the desk has taken it.

## Safety and privacy
**Opt-out.** `send()` is the only function that can message a customer, and it checks the opt-out list. The block is saved before the TMS is called. It is stored by phone number, so it covers all of a customer's shipments. The sandbox gives all its generated NDRs the same phone number, so for those it is stored by shipment.

**Personal data.** Messages that look like an address stay on our server, and so does everything the customer writes while we are collecting one. In other messages these are masked before the LLM sees them: emails, payment ids, numbers with 3 or more digits (also spelled out), codes like `C-14`, the customer's name, capitalised words inside a sentence, and the word after phrases like "my husband" or "name is" in all four languages. Some things will still get through, such as another person's name without a phrase like that before it, or a place name in lower case or in Hindi or Tamil script with no house number near it.

The console hides phone numbers and addresses. An address becomes visible in the chat once the desk takes over, and that is logged. Requests are not logged.

**Voice.** The browser does the speech recognition. Chrome uses Google for this, so the page asks for consent and stops listening when the next answer could be an address.

**Console login.** There is one shared password, a signed HttpOnly cookie and a limit on login attempts. Logging out clears the cookie but doesn't invalidate a copy of it, and the timeline shows "Desk" without a name. A real desk would need separate accounts.

## Letting the database sleep
Known NDRs and the times of the next retry and reminder are kept in memory, so when nothing is due no queries are made and a free database can sleep. After a restart they are loaded once.

## Brand settings
`config/brands.json` lists what each brand does differently from `default`: name, whether prepaid is offered, whether chats open automatically, and the reminder and handover times. It is checked at start-up, so a typo stops the deploy. The values in it are examples I made up.

## Trade-offs
- Template replies sound stiffer than generated ones. I accepted that because Ritu's team has already had to pay for a promise that shouldn't have been made.
- The rate limiter and the per-chat queue live in memory, so this has to run as a single instance. To run more than one, both would have to move to Postgres. The unique index would still work.
- The console polls every 5 seconds. Websockets would be faster, but for 40 people this is enough.
- TMS keys sent to the test hooks are stored as they are. That's fine for sandbox keys, and real ones should go in a secret store.
- LongCat is run by Meituan in China. It only gets masked text, but Legal should approve it before real customers use this.
- Rules read addresses worse than an LLM would. That is the price of keeping them on our server, and the customer gets to check the address before it is saved.
