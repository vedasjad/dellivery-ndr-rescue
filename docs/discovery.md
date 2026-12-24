# Discovery note: NDR rescue pilot

Client: Dellivery. Sponsor: Ritu Malhotra, Head of Last-Mile Operations. Sources: client brief, kick-off call, 2,000 NDR events, 300 sample conversations, and tests against the TMS sandbox.

## The problem

About 18% of cash-on-delivery (COD) shipments fail on the first attempt. Each one that turns into a return (RTO) costs the brand ₹150 to ₹200, and brands are leaving over it. The desk reaches about 35% of these customers, usually after the courier has already marked the parcel for return. The main cause is time: the fix is often simple, but it comes too late.

## Users

| User | Needs |
|---|---|
| Customer | A quick fix in their own language, no spam, and a real STOP |
| NDR desk (Fatima, 40 people) | See every chat, step into the hard ones, stop making routine calls |
| Ops head (Ritu) | Number rescued, cost per rescue, no double bookings, no promises brands must pay for |
| TMS team (Karan) | 30 calls a minute respected, every write sent with an idempotency key |

## Today's process

The courier marks a failed attempt with a reason code in the TMS. The desk works from a spreadsheet and calls customers one by one. If someone answers, the agent types the new slot or address into the TMS. If nobody does, the parcel usually goes back.

## What the data says

| Reason | Share of 2,000 | What usually fixes it |
|---|---|---|
| Not reachable | 38% | A new slot |
| Address problem | 23% | House number, landmark, correct pincode |
| Asked for later | 14% | The date they want |
| Refused | 13% | Often a real refusal. Confirm the return early; some still want the parcel |
| Cash not ready | 12% | A payment link, or a day when cash is ready |

- 31% of customers have no language on file, so the agent starts in the likely language for the city and follows the customer's replies.
- The TMS accepts a second booking with a new key, a slot that has already passed, and another city's pincode. The agent checks these itself.

## Success metrics

| Metric | Today | Target in 4 weeks | How it is measured |
|---|---|---|---|
| RTO rate, pilot brands | 31% | below 24% | TMS, by brand, by week |
| Re-attempt success | not known, measure in week 1 | above 70% | Booked re-attempts that end in "delivered" |
| Median time to resolve | not known | under 2 hours | First message to TMS confirmation |
| Customers contacted within 30 minutes | not known | 95% in working hours | Failed attempt to first message |
| Cost per rescued shipment | not known | under ₹10 | AI cost plus WhatsApp fee plus desk time |

**Guardrails (target zero):** double bookings, messages after STOP, promises of money, private data in AI prompts.

**Fair comparison:** keep 20% of failures on the old calling process. Without that group we cannot tell the agent's effect from a good week.

## Scope for the 5 days

**In:** one chat flow per failure reason in English, Hindi, Hinglish and Tamil; new slot, address, prepaid switch, early return, opt-out; one reminder, then the desk; write-back with a timeline; ops console with takeover and metrics; settings per brand.

**Out, and why:** real WhatsApp (Meta approval takes longer than 5 days; the web chat uses the same message flow), calls on the real phone network (cost, consent and calling hours; the demo has a call in the browser, and the pilot first shows how many people ignore chat), refunds and discounts (the brands do not allow them).

## Risks

| Risk | What we do |
|---|---|
| A retry books a parcel twice | Every write is saved with its key before it is sent, and retried with the same key |
| The agent books the wrong day | It repeats the choice and writes only after a clear yes. The timeline shows how each message was read |
| A promise the brand must pay for | Every reply is a fixed sentence. The AI model never writes to customers |
| Customer data reaches an AI company | Names, phones, addresses and pincodes are replaced before the call. An unusual address could still slip through, so check a sample weekly |
| Customers think it is a scam | The first message names the brand and item and never asks for an OTP or card details. Launch needs a verified WhatsApp sender |
| "Rescued" looks better than it is | We count a booking as rescued, because the sandbox does not report final delivery. The real test is re-attempt success |

## Questions for Ritu before launch

1. Which 2 or 3 brands go first, and who signs off the message texts for each?
2. May we message between 9 pm and 8 am? The pilot does not.
3. When a customer says they never ordered, is one confirmation enough to return the parcel? The pilot assumes yes.
