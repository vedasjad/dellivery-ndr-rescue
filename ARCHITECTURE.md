# Architecture

One Node process, one SQLite file, no queue service. The pilot is about 2,000 shipments and the TMS allows 30 calls a minute, so one process is enough. What matters is never losing or repeating a write, and SQLite handles that well.

```mermaid
flowchart LR
  TMS[(TMS)] -- "poll last page, webhook as a hint" --> P[Poller]
  P --> S[Service: one conversation at a time]
  C[Customer web chat] <--> S
  E[Evaluation hooks] <--> S
  O[Ops console] <--> S
  S --> U[Understand]
  U --> A[Address reader and masking]
  U --> R[Rules, 4 languages]
  U -. "masked text only" .-> L[Gemini, then backup model]
  S --> D[Policy: decides the next step]
  D --> T[Fixed replies, 4 languages]
  D --> W[Write-back: saved first, then sent]
  W -- "Idempotency-Key" --> K[TMS client: limits, retries] --> TMS
  S --> DB[(SQLite)]
  W --> DB
```

## The main idea

**The AI model reads. Code decides. Fixed sentences reply.**

1. `agent/address.ts` finds the address, pincode, phone and name in the message on our own server and replaces them with tokens such as `[ADDRESS]`.
2. A tapped button is not read at all. `agent/options.ts` offers the buttons that fit the current step, and each one carries its exact meaning (for example "Friday, evening").
3. `agent/understand.ts` turns a typed message into a small structured reading: intents, day, slot. If the rules can explain every word, no model is called. Otherwise the masked text goes to the model, which must answer in a strict JSON schema.
   Where a wrong reading would be costly, the rules overrule the model: a price condition is never a yes, a new slot without a day keeps the chosen day, and an insult is not an opt-out unless it also asks us to stop messaging.
4. `agent/policy.ts` takes the reading and the conversation state and decides what to ask, confirm or write. It is plain code with no network access apart from a pincode check, so it is easy to test.
5. `agent/replies.ts` holds every sentence a customer can receive. The model cannot promise a discount because nothing it writes is ever sent.

## When a person is needed

The desk is small, so the console answers three questions in this order: who is next, why did the agent stop, and what should I do.

- **Queues, not a feed.** Handoffs are sorted by how long the customer has waited. *Take next case* gives the longest wait to one person, so two people never pick the same chat.
- **A brief for every handoff** (`brief.ts`). The reason, one line of advice, what the customer wants, and what is already saved. It comes from the conversation state in code, not from an AI summary, so it cannot invent anything.
- **An unsolved case cannot get lost.** It stays in the queue while the customer keeps writing. Giving it back asks who continues: a colleague, with the old waiting time, or the agent. Signing out with open chats asks the same.
- **A question only where a mistake costs something.** Changing a booking or address shows old and new side by side. Returning an order, finishing a case and taking a chat from a colleague also ask. A first booking, a reply and a payment link do not.
- **Colour means something.** Green is the next step, amber and red are waiting time. Everything else is neutral.
- **English notes.** Agent messages are stored with their English version, and each customer message shows how the agent read it. Someone who does not read Tamil can still follow a Tamil chat. Customer messages are not translated word for word.
- **A clear end.** After a fix, the chat goes back to the agent. If nothing can be fixed, the person finishes the case with a reason, which stays in the timeline.

## Never booking twice

`tms/writeback.ts` is an outbox.

1. The write and its idempotency key are saved in the `writes` table **before** anything is sent.
2. The client sends it. Timeouts, dropped connections and 5xx errors are retried with the same key, so the TMS returns the first result instead of booking again.
3. If the TMS stays down, the row stays `pending`. The customer is told the change is being saved, not that it is done. A background job sends the same row with the same key later, and the customer then gets the confirmation.
4. The answer is compared with the request. The sandbox returns the first shipment's data if a key is reused for another AWB, so a mismatch is treated as a failure.

Other guards:

- **One at a time.** A lock per conversation, and one per shipment for writes, so two chats about one parcel cannot write together. A unique index allows one pending write per shipment and action.
- **The newest choice wins.** If the customer changes their mind while a write is still waiting, the waiting one is marked `replaced` and never sent again. A value that is already confirmed is not sent again either.
- **No old slots.** The slot is checked again when the customer says yes, and again before a waiting write is retried. If it is over, we first ask the TMS whether it was saved in time. If not, the customer picks a new one.
- **Changes from outside.** Before a late booking, the TMS status must be one that we caused. Otherwise the desk gets the case.

The key is `AWB:action:conversation:number`. It includes the AWB because the TMS treats keys as global for the whole account.

## Messages that arrive at a bad moment

- A yes counts only if it was sent after the question was shown. Two quick messages, or the same message delivered twice, can never return an order.
- The web chat sends an id with each message, so a resend after a lost connection is handled once.
- STOP takes effect when it arrives, not when its turn comes. A reply that is still being prepared is dropped. It also ends every open chat of the same phone number.
- If a person takes over while the agent is reading a message, the agent stays quiet.
- If the server dies before it answers, the message is picked up again within about a minute. If that fails too, the desk gets the chat.
- On a deploy, the server finishes the messages it is working on before it stops.

## Working within 30 calls a minute

`tms/limiter.ts` is a sliding window of 28 calls. Chats and write-backs go first, and 10 calls are kept for them, so polling can never slow down a customer. `Retry-After` pauses everything.

Closed failures leave the feed and new ones join at the end, so pages shift while we read. The poller starts at the last page and walks back. After the first full read it stops at the first page with nothing new, which is usually one call. The time of the last complete read is saved, so a restart does not read all 40 pages again. If a later read breaks off between new pages, that mark is cleared and the next read starts over, so no page is skipped.

The webhook is only a hint to poll now. Its content is not trusted, because it is not signed and the TMS team says it drops events.

## Data model

| Table | Holds |
|---|---|
| `accounts` | TMS keys. Evaluation keys are separate from the live key |
| `shipments` | The latest failure per AWB, as the TMS sent it |
| `conversations` | Status, state, outcome, language, who is handling it, times for the metrics |
| `messages` | The chat |
| `events` | The timeline: one row for everything that happens to a shipment. Rows are only added |
| `writes` | The outbox: key, payload, attempts, TMS answer |
| `opt_outs` | Hashes of phone numbers that said STOP |
| `pincodes` | Serviceability answers, kept for 24 hours |
| `llm_calls` | Masked prompt, answer, tokens, cost, time |

## What happens when something fails

| Failure | Result |
|---|---|
| TMS returns 500 or loses the answer | Same key, up to 8 tries with growing random waits |
| TMS is down for minutes | Write stays pending and finishes later. Customer is told honestly. After 30 minutes the desk is told too |
| First AI model is slow | After 2.5 seconds the second model is asked too. The first good answer wins |
| No model answers within 9 seconds | Rules read the message |
| Nobody understands the customer 3 times | Handed to the desk |
| Server restarts or is killed | All state is in SQLite. Pending writes, unanswered messages and reminders continue, and the TMS is not read from the start again |
| Something unexpected breaks while answering | The customer is told that a person will reply, and the desk gets the chat |
| Console loses the server | A line says so, the last data stays on screen, and it recovers by itself |
| Message arrives while another is being handled | It waits for its turn |

## Trade-offs

| Choice | Gain | Cost |
|---|---|---|
| Fixed replies instead of AI-written text | No false promises, known wording, same behaviour every time | Less natural small talk |
| Always confirm before writing | A wrong reading is caught by the customer | One more message |
| Address found by rules, not AI | No address leaves our server | Unusual address formats can be missed; the agent then asks again |
| SQLite and one process | Simple, transactional, cheap | One machine. For many brands: Postgres, and a queue per TMS key |
| Polling as the main source | No lost events | Up to 30 seconds of delay |
| Reply buttons next to free text | Faster for people who do not like typing, and no reading mistakes | Real WhatsApp allows 3 buttons of 20 characters, so the day picker must become a list there |
| Free AI tier | No cost in the pilot | Low quota, and Google may use the text to improve its products. Masking makes this acceptable for test data. For real customers use a paid tier |

## Known limits

- The locks live in memory, so the app must run as one process. A second one would need locks in the database.
- If the TMS is so slow that it applies a write after we gave up on it and sent a newer one, the older one could win. The TMS has no version number to prevent that.
- STOP ends our chats for the customer's other parcels, but the opt-out itself is written to the TMS only for the parcel they answered about.
- The evaluation endpoints have no message id, so a resent message is read as a second message. A second yes changes nothing.

- An address with no digits and no street word, sent when the agent did not ask for one, can reach the model unmasked.
- The message texts were not reviewed by native Tamil or Hindi copywriters.
- "Rescued" means a new delivery is booked. The sandbox does not report whether it succeeded.
- STOP covers all parcels of the same phone number for live conversations. For evaluation and demo chats it covers only that shipment, because the sandbox gives every new test shipment the same phone number.
- TMS keys are stored unencrypted in the database file.
