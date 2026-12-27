# Build log

Notes on what went wrong and what I changed. The unseen test sets were written by AI agents that hadn't seen the code, and the reviews were done by separate AI agents.

## Wed 23 Dec

I tested the TMS before designing anything, and it was a good thing I did. When I reused a key on another AWB it returned the first shipment's result with a 200. It accepted a second re-attempt with a new key, and a re-attempt on a shipment that was already in RTO. Writing an address or a payment link left the shipment in `NDR`.

The first eval, with rules only, got 271 of the 300 sample conversations. Most of the misses came from one bug: a landmark wasn't found if there was a space before the comma, and then "yes, correct" got saved as the landmark. With that fixed it was 300/300.

That turned out not to mean much, since the samples come from templates. A separate set of 125 conversations got 79 (63%) on its first run. The two worst mistakes:

- "Not *sure* yet, let me check with my wife" was booked because the rules saw "sure". A maybe no longer counts as a yes.
- "not in the evening, come in the morning" was read as a cancellation and the parcel was returned. Now a day or slot in the message rules that out, unless the customer clearly says cancel or return.

My live check had a hole as well. It said "all passed" while the agent hadn't replied at all in two chats, because it only looked at the TMS. I had guessed the id prefix for sandbox NDRs from a single example, so a STOP on one test shipment silenced all the others on that key. I fixed the pattern, and the check now fails if the agent stays silent.

The browser sometimes sent a message twice when the connection dropped. Messages now have an id and are counted once.

Then a review came up with things I hadn't thought of:

- We ask "did someone at home order it? Shall I return it?" and the customer says "yes, my brother ordered it". We returned the parcel.
- "I can't say yes" booked a slot.
- "don't send it today" opted the customer out.
- After the desk took over, an "ok" meant for them booked the slot the agent had offered earlier.

Now a yes only counts if there is little else in the message, a return needs a yes on its own, and handing a chat back clears old questions. The tests for these are in `test/review.test.ts`.

The same review found that addresses could reach the LLM, because we sent our own last message along as context and that can be the address read-back. Now it only gets a label like `confirm_address`, and it isn't called at all while we collect an address. The review also timed our "about 40 seconds" limit at over 80, because it applied to each request separately. There is one deadline per message now.

A second unseen set of 120 got 94 (78%) on its first run. More from its reviewer:

- "please don't return it, I want it" became a return. We saw "return", asked "shall I return it?", and the customer's "yes" meant "yes, I want it". Wanting the parcel now wins over the word "return" in the same message.
- "I don't want these messages" was read as a return too. Opt-outs are now checked first and in more phrasings.
- After three unclear messages the chat went to the desk, and then a perfectly clear slot got no answer. The agent now takes the chat back if nobody has picked it up. "Hello" and "how much do I pay?" don't count as unclear any more.

One of my fixes broke something else. A pattern for a starred-out swear word also matched "full", so "your full refund is approved" was closed as abuse. The second set caught it.

A fault test with 1,240 requests to the real sandbox showed that every write by the agent took effect exactly once, even with errors, lost replies and killed processes. It also showed some gaps. We said "booked" when a read had answered about a different shipment. A refused opt-out was lost without telling the desk. A booking made elsewhere during our retries was doubled, and the desk could book without the customer being told. We now read the shipment before every try and check that each reply is about the right one.

Some smaller things from the same day:

- Polling read about 2 GB a day from the database and the timers kept it awake, which a free plan wouldn't have survived. A poll with nothing new now makes no queries.
- The console told the desk "Delivery booked" while the TMS was down. It now says "not confirmed yet" and updates later.
- I had 15 safeguards broken on purpose, such as the console login, and the tests missed 14 of them. After adding tests, all 15 were caught.
- Every customer with a language on file in Delhi, Mumbai, Patna, Lucknow and Jaipur is marked Hindi. We were opening in English there.

## Sat 26 Dec

I connected a real model (LongCat). I tried two of them with eight messages each, which is a small test. The smaller one was faster and got both weekday questions right. The larger one got both wrong and took "ok but what if I am late?" as a yes.

At first the model made things worse. I had let its reading replace the rules', and the two older sets went from 121 to 116 and from 118 to 111. It read the Tamil word for evening as afternoon and miscounted days. Now single day words come from the rules and the model handles meaning. On a third unseen set that gave 96 of 120, against 80 with rules only.

A filter for the Tamil word "illa" (not) also matched "Villa", so "Rose Villa" was dropped from an address and showed up unmasked in the console. A test caught it. It's the same mistake as "full" on Wednesday: short words need word boundaries.

The fourth set got 109 of 120 with the model and 84 without. What it and the next review showed:

- "Not me, must be the roommate, let him decide" was written as a return because the model said so, and "Works, provided my sister is home" was booked. A return now needs a plain yes or a second request that the rules also saw. A condition blocks a yes from either of them.
- "I didn't refuse, the guard sent it back, bring it Monday" was offered as a return. If someone names a day, they want the parcel.
- "No messages at night" opted the customer out for good. The agent now carries on and explains how to stop.
- The AI could stop working without anyone noticing, and its daily limit was forgotten on each restart. The limit is now in the database, each chat has its own limit, and the console shows when the AI is paused.
- Names in lower case or in Hindi and Tamil script were sent to the model. The word after "my husband", "name is" and similar is masked now. That won't catch everything, see ARCHITECTURE.md.

The fifth set got 104 of 120 with the model and 85 without, which is no better than the fourth. I don't think fixing single sentences helps much from here. Real customer messages would.

The last review found two bad ones. "No, cancel the return" returned the parcel: asking for a return twice counts as a yes, and I only looked for the word, not the "no" before it. Short answers skip the model, so nothing else caught it. A message that starts with "no" can't confirm a return any more. And correcting "lane 7" to "lane 4" changed the flat number, because we always replaced the first number we found.

Other fixes before deploying:

- If a customer said "yes" and then right away "no wait, Tuesday", the yes was booked. We now check for newer messages before acting.
- I had moved all NDR lookups behind polling, and that made the contest's test hook wait up to a minute. The answers were right but came 60 seconds late. My end-to-end check caught it.
- Render's random secret can contain a "/", which would have broken the webhook address on roughly half of all deployments. The address uses a hash now.
- Hundreds of silent chats pushed the one customer asking for a person down the desk's list. People who are waiting come first now.
- 13 of 24 deliberate breaks in the new model code got past the tests, including sending unmasked text and removing the daily limit. `test/llm.test.ts` covers those.
