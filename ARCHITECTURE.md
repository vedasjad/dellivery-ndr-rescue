# Architecture

One Node process, one SQLite file, no queue service. The pilot is about 2,000 shipments and the TMS allows 30 calls a minute, so one process is enough. What matters is never losing or repeating a write, and SQLite handles that well. A second process can share the same file safely, see "Two servers".

```mermaid
flowchart LR
  TMS[(TMS)] -- "poll last page, webhook as a hint" --> P[Poller]
  P --> S[Service: one conversation at a time]
  C[Customer web chat] <--> S
  V[Call in the browser] -- "speech" --> H[Speech to text] --> S
  S -- "recorded sentences" --> V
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

1. `agent/address.ts` finds the address, pincode, phone and name in the message on our own server and replaces them with tokens such as `[ADDRESS]`. `agent/places.ts` then hides what is left: words from the saved address, places after words such as "shifted to", and unknown names.
2. A tapped button is not read at all. `agent/options.ts` offers the buttons that fit the current step, and each one carries its exact meaning (for example "Friday, evening").
3. `agent/understand.ts` turns a typed message into a small structured reading: intents, day, slot. If the rules can explain every word, no model is called. Otherwise the masked text goes to the model, which must answer in a strict JSON schema.
   Where a wrong reading would be costly, the rules overrule the model: a price condition is never a yes, a new slot without a day keeps the chosen day, and an insult is not an opt-out unless it also asks us to stop messaging.
4. `agent/policy.ts` takes the reading and the conversation state and decides what to ask, confirm or write. It is plain code with no network access apart from a pincode check, so it is easy to test.
5. `agent/replies.ts` holds every sentence a customer can receive. The model cannot promise a discount because nothing it writes is ever sent.

## Voice calls

A call is the same conversation with ears and a mouth. Speech becomes text and enters the service exactly like a typed message, with the same rules, the same question before saving and the same write-back. The words appear in the chat while you talk, so a customer can tap instead of speaking at any moment, and the desk reads the call like any other chat.

- **The agent speaks recorded sentences.** Everything it can say is a fixed sentence (`voice/script.ts`): 194 lines, from "Is that right?" to every day, time, brand, item and amount, in English, Hindi and Tamil. They were recorded once with Indian voices (`scripts/record-voice.ts`) and are played one after another. The voice model sometimes adds or misreads words, so every finished clip is transcribed and compared with its line, and an amount, day or time must match exactly. So the voice starts at once, costs nothing per call, works when the AI is down and can never say something nobody approved. A speech-to-speech model would sound freer, but it chooses its own words. That breaks the one rule this design rests on.
- **The accent comes from the speaker, not from an instruction.** The voices come from Google's regional voice library: `en-in-csagent-7` for English and Hindi, `ta-in-csagent-2` for Tamil. The spoken lines are written for the ear, not copied from the chat: "உங்களுக்கு எது வேணும்?", not the written form.
- **Turn taking runs in the browser** (`web/src/speech.ts`). A turn ends after 0.85 seconds of silence. The customer can interrupt, and the agent stops talking. A yes counts only if the customer had already heard the day and time, so "tomorrow evening, yes yes" said in one go books nothing. A cough does not cost anything: the agent picks up its sentence again. If the microphone hears the agent itself, that is dropped.
- **Speech to text** is `gemini-transcribe-1`, limited to English, Hindi and Tamil, because without a limit it once wrote a short Tamil "yes" in Telugu script. The rules explain most spoken answers, so usually no other model is asked. On a call the agent waits at most 3.5 seconds for a model, then uses the rules.
- **An address is never spoken.** Sound cannot be masked, so at the address step the microphone closes, the server refuses sound too, and the customer fills in the form on the screen. The agent never says a name, a phone number or an address either.
- **Nobody is left hanging.** It asks "are you there?" after 9 seconds of silence and hangs up politely after 9 more. It says goodbye by itself when everything is done. If speech to text fails or is out of quota, it asks the customer to tap or type.

**For real phone calls**, a phone provider (such as Exotel) must stream the sound to the same two endpoints. That also needs a registered number, consent and the allowed calling hours. On a phone line there is no screen for the address, so that step would send the form as a message.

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

- **One at a time.** A lock per conversation, and one per shipment for writes, so two chats about one parcel cannot write together. The locks are rows in the database, so they also hold between two servers. A unique index allows one pending write per shipment and action.
- **The newest choice wins.** If the customer changes their mind while a write is still waiting, the waiting one is marked `replaced` and never sent again. A value that is already confirmed is not sent again either.
- **No old slots.** The slot is checked again when the customer says yes, and again before a waiting write is retried. If it is over, we first ask the TMS whether it was saved in time. If not, the customer picks a new one.
- **An old save that lands late.** If a newer choice was sent while an older one might still be on its way, the TMS is read again two minutes later. If the older value won, the newest is saved again with a new key. A value that is neither of ours was set by somebody else, so it stays.
- **Changes from outside.** Before a late booking, the TMS status must be one that we caused. Otherwise the desk gets the case.

The key is `AWB:action:conversation:number`. It includes the AWB because the TMS treats keys as global for the whole account.

## Messages that arrive at a bad moment

Every message is saved the moment it arrives, before anything reads it. The `messages` table is the inbox: a message without `handled_at` still needs an answer. The answer, the new state and `handled_at` are saved in one transaction.

- A yes counts only if it was sent after the question was shown. Two quick messages, or the same message delivered twice, can never return an order.
- The web chat sends an id with each message, so a resend after a lost connection is handled once and gets the same answer. The evaluation endpoint accepts the same thing as an optional `Idempotency-Key` header. Without one, a repeat that arrives while the first is still being answered counts as the same message.
- STOP takes effect when it arrives, not when its turn comes. A reply that is still being prepared is dropped. It also ends every open chat of the same phone number, and the opt-out is saved in the TMS for each of those parcels. If a booking is still being saved, the opt-out waits for it, because the TMS refuses changes after an opt-out.
- If a person takes over while the agent is reading a message, the agent stays quiet.
- If the server dies before it answers, the message is picked up again within about a minute. After two failed tries the desk gets the chat.
- On a deploy, the server finishes the messages it is working on before it stops.

## Two servers

The app runs as one process, but nothing important lives only in its memory. If a second process is added on the same database, these are shared:

- **Locks** (`locks.ts`) are rows with an owner and an end time. The owner extends them every 5 seconds. If a server dies, the other one can take over after 15 seconds.
- **The TMS call window** is counted in the database for each TMS key.
- **Background jobs** (polling, first messages, reminders, retries) run on one server at a time, the one that holds the `jobs` lock.

This was tested with two real processes: the same message sent to both at once gave one booking and the same answer, with TMS writes failing 40% of the time.

SQLite needs both processes on one machine. For several machines the same tables would move to Postgres.

## Working within 30 calls a minute

`tms/limiter.ts` is a sliding window of 28 calls. Chats and write-backs go first, and 10 calls are kept for them, so polling can never slow down a customer. `Retry-After` pauses everything.

Closed failures leave the feed and new ones join at the end, so pages shift while we read. The poller starts at the last page and walks back. After the first full read it stops at the first page with nothing new, which is usually one call. The time of the last complete read is saved, so a restart does not read all 40 pages again. If a later read breaks off between new pages, that mark is cleared and the next read starts over, so no page is skipped.

The webhook is only a hint to poll now. Its content is not trusted, because it is not signed and the TMS team says it drops events.

## Data model

| Table | Holds |
|---|---|
| `accounts` | TMS keys, encrypted with AES-256-GCM. The encryption key comes from `COOKIE_SECRET`, which is not in the database. Evaluation keys are separate from the live key |
| `shipments` | The latest failure per AWB, as the TMS sent it |
| `conversations` | Status, state, outcome, language, who is handling it, times for the metrics |
| `messages` | The chat, spoken or typed, and the inbox of messages that still need an answer. No sound is stored |
| `events` | The timeline: one row for everything that happens to a shipment. Rows are only added |
| `writes` | The outbox: key, payload, attempts, TMS answer |
| `opt_outs` | Hashes of phone numbers that said STOP |
| `pincodes` | Serviceability answers, kept for 24 hours |
| `locks`, `tms_calls` | Who is working on what, and the TMS calls of the last minutes |
| `llm_calls` | Masked prompt, answer, tokens, cost, time |

## What happens when something fails

| Failure | Result |
|---|---|
| TMS returns 500 or loses the answer | Same key, up to 8 tries with growing random waits |
| TMS is down for minutes | Write stays pending and finishes later. Customer is told honestly. After 30 minutes the desk is told too |
| First AI model is slow | After 2.5 seconds the second model is asked too. The first good answer wins |
| No model answers within 9 seconds | Rules read the message |
| Speech to text fails or is out of quota | The agent asks the customer to tap or type. The call goes on |
| No microphone, or not allowed | The agent speaks, the customer taps |
| Nobody understands the customer 3 times | Handed to the desk |
| Server restarts or is killed | All state is in SQLite. Pending writes, unanswered messages and reminders continue, and the TMS is not read from the start again |
| Something unexpected breaks while answering | The customer is told that a person will reply, and the desk gets the chat |
| Console loses the server | A line says so, the last data stays on screen, and it recovers by itself |
| Message arrives while another is being handled | It waits for its turn |

## Trade-offs

| Choice | Gain | Cost |
|---|---|---|
| Fixed replies instead of AI-written text | No false promises, known wording, same behaviour every time | Less natural small talk |
| Recorded sentences instead of a live voice model | Starts at once, no cost per call, only approved words | A new brand or item is called "your order" until its lines are recorded. Joins between sentences are not as smooth as one take |
| Always confirm before writing | A wrong reading is caught by the customer | One more message |
| Address found by rules, not AI | Addresses are replaced before a message leaves our server | Unusual address formats can be missed; the agent then asks again |
| SQLite and one process | Simple, transactional, cheap | One machine. For many brands: Postgres, and a queue per TMS key |
| Polling as the main source | No lost events | Up to 30 seconds of delay |
| Reply buttons next to free text | Faster for people who do not like typing, and no reading mistakes | Real WhatsApp allows 3 buttons of 20 characters, so the day picker must become a list there |
| Free AI tier | No cost in the pilot | Low quota, and Google may use the text to improve its products. Masking makes this acceptable for test data. For real customers use a paid tier |

## Known limits

- SQLite keeps the app on one machine. Two processes there are safe, two machines are not.
- The limits on chat messages and sign-in attempts are counted by each process on its own.
- The TMS has no version number, so a late old save is found by reading again after two minutes. If it lands even later, nobody notices until the next change.
- Names and places are hidden by rules: the saved name and address, new addresses, words such as "shifted to …", and unknown capitalised words. A place name sent alone, or written in an unusual way without such words, can still reach the model.
- The message texts and the spoken lines were not reviewed by native Tamil or Hindi speakers. The voices were picked with listening models and checked by turning them back into text, not by a panel of customers.
- On a call, what a customer says outside the address step goes to Google as sound. If someone says their address there without being asked, it is not masked. We do not store sound and ask Google not to, but the free tier may still use it. Real customers need a paid tier or speech to text on our own servers in India.
- The free tier allows 300 spoken answers a day and 30 a minute.
- "Rescued" means a new delivery is booked. The sandbox does not report whether it succeeded.
- For evaluation and demo chats, STOP covers only that shipment, because the sandbox gives every new test shipment the same phone number. For live chats it covers every parcel of the phone number.
- If `COOKIE_SECRET` changes, saved TMS keys cannot be read any more. The app then starts with the key from `TMS_API_KEY`, or with a new sandbox account.
