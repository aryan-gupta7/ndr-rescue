# Discovery notes: Dellivery failed deliveries

For Ritu Malhotra, Head of Last-Mile Operations. Based on the brief, the kick-off call, the 2,000 NDR events in the pilot pack and my own tests against the TMS sandbox.

## The problem
Around 18% of cash-on-delivery shipments fail on the first attempt. A desk of 40 people works through a spreadsheet and gets hold of about 35% of those customers, usually after the courier has already marked the parcel for return. I think the calls come too late and to people who don't pick up, and that most of these customers would still take the parcel if someone asked them in time. The pilot is there to test that.

## What is in the 2,000 events
| Reason | Share | What fixes it |
|---|---|---|
| Not reachable | 757 (38%) | A new slot |
| Address issue | 462 (23%) | House number, landmark or pincode, then a slot |
| Asked for a later date | 270 (14%) | A new slot |
| Refused | 266 (13%) | A quick return. 130 of these say they never ordered |
| Cash not ready | 245 (12%) | Prepaid or a new slot |

Everything except the refusals, about 87%, can be fixed in principle. Expect the real rescue rate to be well below that, since many customers won't reply.

"Address issue" covers three different problems: wrong pincode (176), no house number (151) and no landmark (135). The courier's remark says which one it is, so the agent asks only for that.

Half of the parcels (51%) are already on attempt 2 and may not get another.

31% of customers have no language on file. For them the agent opens in the language that everyone else in that city has on file: Tamil in Chennai and Coimbatore, English in Pune, Hyderabad and Bengaluru, and Hindi in the other five cities. After that it follows whatever the customer writes, including Hinglish.

At Rs 150 to 200 per return, all 2,000 coming back would cost Rs 3 to 4 lakh. In my tests the AI cost about 7 paise per booked slot, so most of the Rs 10 budget per rescue is free for WhatsApp and desk time.

## What the TMS does that you might not expect
| Behaviour | What I did about it |
|---|---|
| It accepts a second re-attempt if the request key is different | Double bookings are blocked on our side |
| If a key is reused on another shipment, it returns the first shipment's answer with a success code | Every reply is checked against the shipment it was for |
| After a new address or a payment link the shipment stays in `NDR` | Only a booked slot counts as a rescue |
| It books a re-attempt on a parcel that is already going back | The status is read before every write |

## Decisions
1. The agent reads the slot back with its date and waits for a clear yes before it writes anything. "Kal" can mean yesterday or tomorrow, so the date matters. "Not sure" doesn't count as a yes.
2. Once a slot is booked, changes go to the desk. Couriers penalise double bookings, and I didn't want the agent making them.
3. The AI only reads what the customer wrote. Replies come from fixed texts, so it has no way to offer a discount.
4. Anything that looks like an address is read on our own server and never sent to the AI provider. Names and numbers in other messages are masked. Masking will miss some cases, and the provider (LongCat, run by Meituan) is in China, so Legal has to approve this before real customers use it.
5. A customer who says "I never ordered this" is asked once whether someone at home did. If not, the parcel goes back.
6. STOP applies to the customer's phone number, so it covers all their shipments. We block it on our side first and then tell the TMS.
7. The agent sends one reminder. If there is still no answer, the desk gets the chat. An abusive customer gets one polite closing message.

## Questions for you
| Question | For | What the build does for now |
|---|---|---|
| The brief says 18% of first attempts fail, but the RTO rate to beat is 31%. What is the 31% measured on? | Ritu | Reports rescues and leaves the RTO rate out |
| Can the TMS tell us whether a re-attempt was delivered? Without that we can't measure the 70% target | Karan | Reports slots booked |
| Can we message late in the evening? "Within 30 minutes" could mean 11 pm | Ritu, Legal | No quiet hours |
| How many attempts does a parcel get before it is returned automatically? | Karan | Treats every chat as the last chance |
| Does STOP on one brand cover the others? | Legal | Yes |
| Is a payment link enough to send the courier again, or must the customer pay first? | Ritu | Books the slot once the customer confirms |

## Not in the pilot
Real WhatsApp (it needs approved templates), phone calls, refunds, complaints, and questions about the order that aren't about delivery.

## What to measure
In week 1: how many chats open within 30 minutes, reply rate, rescue rate by reason, handovers, failed writes, double bookings (should be 0) and cost per rescue against the Rs 10 limit.

By week 4: RTO rate from 31% to under 24%, re-attempt success above 70%, and a median time to resolve under 2 hours. I would keep a small share of NDRs on the old process so there is something to compare with.

What worries me most is a customer saying yes and the courier still not delivering. We would have booked more attempts without saving any parcels, and right now we couldn't even see it. So the first thing I'd ask for is the delivery result from the TMS.
