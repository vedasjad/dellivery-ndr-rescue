# Dellivery NDR Rescue

When a cash-on-delivery parcel is not delivered, this agent writes to the customer in their language, or talks to them on a call. It finds out what went wrong, books a new slot or fixes the address, and saves the result in the TMS. The operations desk watches every chat and can step in.

**Live:** https://ndr-rescue.fly.dev
**Discovery note:** [docs/discovery.md](docs/discovery.md) · **Design:** [ARCHITECTURE.md](ARCHITECTURE.md)

## Try it in two minutes

1. Open the live link, pick a problem and a language, and open the chat. You are now the customer. Tap the buttons, or type in English, Hindi, Hinglish or Tamil. On a wide screen, **Behind the scenes** shows what the agent does with each message.
2. Press **Get a call** instead, and the agent rings you in the browser. Allow the microphone and just talk. You can interrupt it, switch language or say "stop calling me". Without a microphone, tap the buttons and it still speaks.
3. Open `/console` and sign in with a test login:

| User | Password |
|---|---|
| `ritu` | `rescue-demo` |
| `ops` | `rescue-demo` |

4. In your chat, press **Talk to a person**. In the console, press **Take next case**. You see why the agent stopped, what is already saved, and what to do next. Reply, book a slot or finish the case.
5. Open **Results** to see the numbers against the pilot targets.

Most chats in the console are labelled **simulated**. They are played from the 300 sample conversations so that the console has something to show. Results can be filtered to leave them out.

## Run it on your machine

You need Node 20.19 or newer (CI and Docker use 22).

```bash
npm ci
cp .env.example .env
npm run build
npm start
```

Open http://localhost:8080. It works without any key: the agent then reads messages with its rules only, and it creates its own TMS sandbox account on first start.

| Setting | Meaning |
|---|---|
| `GEMINI_API_KEY` | Free key from Google AI Studio. Turns on the AI reader |
| `SPEECH_MODEL` | Turns speech into text on calls, with the same Gemini key. Leave it empty to switch calls off |
| `ANTHROPIC_API_KEY` | Optional backup model |
| `EVAL_HOOKS` | `on` opens the two evaluation endpoints |
| `POLL_TMS` | `on` reads new failures from the TMS |
| `SIMULATE_CUSTOMERS` | `on` lets sample customers answer |
| `CONSOLE_USERS` | Console logins, as `name:password,name:password` |
| `COOKIE_SECRET` | Any long random text. Signs the login cookie and encrypts the TMS keys in the database. Without it, a restart signs everyone out and the keys are saved as plain text |
| `TMS_API_KEY` | Optional. Leave empty to get a sandbox account |
| `QUIET_FROM_HOUR`, `QUIET_UNTIL_HOUR` | No first messages or reminders in these hours (IST) |

All settings are in [.env.example](.env.example). Settings per brand (tone, allowed actions, pilot on or off) are in [config/brands.json](config/brands.json).

## Evaluation endpoints

Open only when `EVAL_HOOKS=on`.

```bash
curl -X POST $URL/api/eval/conversations \
  -H 'content-type: application/json' \
  -d '{"awb":"DLV…","tms_api_key":"…"}'
# {"conversation_id":"…","messages":[{"text":"…"}]}

curl -X POST $URL/api/eval/conversations/$ID/messages \
  -H 'content-type: application/json' \
  -d '{"text":"kal shaam ko bhej do"}'
# {"messages":[{"text":"…"}]}
```

Each call answers after the agent has finished, including the save to the TMS. To resend a message safely, add an `Idempotency-Key` header: the same key gets the same answer and changes nothing twice. The header is optional.

## Feature status

| | Feature | Status |
|---|---|---|
| M1 | Discovery note | Done |
| M2 | TMS client: retries, rate limit, pages, idempotent writes | Done |
| M3 | Agent: a flow per failure reason, 4 languages, confirm before saving, one reminder, polite close | Done |
| M4 | Write-back and a timeline per shipment | Done |
| M5 | Console: queues by waiting time, filters, a brief for each handoff, take over, book and finish, a question before anything that changes a booking or ends a case, results against targets, keyboard shortcuts | Done |
| M6 | Safety: masking, no money promises (agent and desk), STOP | Done |
| G1 | Evaluation on the 300 samples, cost per rescued shipment | Done |
| G2 | Settings per brand | Done |
| Bonus | Pincode serviceability check, replies in Hindi and Tamil script | Done |
| Extra | Tap to answer: reply buttons, day and slot picker, address form, a button to hear any agent message | Done |
| Bonus | Voice call in English, Hindi and Tamil with Indian voices: interrupting, silence, noise, opt-out, saved to the TMS like a chat | Done, in the browser. No phone network |

Not real: WhatsApp (a web chat stands in for it), the phone line (the call runs in the browser), the payment link (a message only, no payment is taken), and the simulated customers.

## How well does it work?

All runs use a fake TMS that fails or loses the answer on 15% of calls. A conversation passes only if the TMS ends up with exactly the right change, once.

| Test set | Rules only | With Gemini Flash-Lite |
|---|---|---|
| 300 sample conversations from the client pack | 300/300 | 300/300, first try 289 |
| 62 harder conversations (changes of mind, mixed languages, tricks) | 62/62, first try 59 | 62/62, first try 61 |
| 80 single messages, set 1 | 80/80, first try 46 | 80/80, first try 68 |
| 40 single messages, set 2 | 19/40, first try 17 | 39/40, first try 37 |
| 65 single messages, set 3 | 63/65, first try 45 | 65/65, first try 65 |
| 32 full conversations, written last | 32/32, first try 22 | 32/32, first try 26 |

**Read the first-try numbers.** The code was improved after seeing the failures in every set, so the later numbers look better than new customers will. The hard conversations, the message sets and the last conversations were written for this project, with AI help. Sets 2 and 3 show it best: on wording they were not tuned for, the rules alone understood 62 of 105 messages and the model 102. That is why there is a model at all. The 12 misses of the model on set 1 were all messages it never saw, because the free quota had run out and the rules answered.

The last two rows ran on Gemini 3.1 Flash-Lite, the second model in the chain, because the first had used up its free requests for the day. The other rows ran on 3.5. The model read all 65 messages of set 3, yet 6 of the 32 conversations failed. All six were mistakes in the code around the model, and they are in the table further down.

**Cost:** on the 300 samples the AI cost ₹0.05 for each shipment fixed, at Google's list price and ₹90 to the dollar. That leaves out the WhatsApp fee and desk time, which the pilot must add to compare with the ₹10 target.

**Free quota:** the free Gemini tier allows 15 requests a minute and 500 a day per model. The agent skips the model when the rules explain every word, and has a second model to turn to. Past that it falls back to rules, and asks the customer again when it is not sure. The simulated customers never use the model. A real launch needs the paid tier.

## Tests

```bash
npm test            # 228 tests against a fake TMS that fails, times out and loses answers
npm run typecheck
npm run eval        # 300 sample conversations, rules only, 15% injected TMS faults
npm run eval -- eval/hard_conversations.jsonl
npm run eval -- --model=gemini-3.5-flash-lite   # same, with the AI reader (needs a key)
```

## How AI was used

**In the product:** Gemini 3.5 Flash-Lite reads messages that the rules cannot fully explain. It sees masked text only and returns a fixed set of fields. It never writes to customers and never calls the TMS. The console shows exactly what it saw, under *What the AI model saw*.

**In the building:** Claude Code (Claude Opus 5.6) wrote most of the code, the tests and the first drafts of the documents, starting from the client pack. Things that AI-written code got wrong, and what caught them:

| Problem | Found by | Fix |
|---|---|---|
| The model read "no wait, evening" as today instead of the day already chosen | Hard conversation set | If a customer names only a slot, "today" from the model is ignored |
| The model opted out 11 angry customers who had only insulted us | 300 samples with the model on | An insult counts as an opt-out only if the text also asks us to stop messaging |
| The model read "okay, but knock off ₹100" as a plain yes | Message set 1 | If the rules see a price condition, it is never a yes |
| "I cannot give a discount but I will give you 10% off" passed the check on desk replies | Trying it in the console | Each part of the sentence is checked on its own |
| The first full TMS read stopped at page 28 and never continued | Running against the real sandbox | Every page is read until one full read succeeds |
| Tapping a reply button sent its text to the model, and 21 of 28 test paths failed | New tests for every button in 4 languages | A button carries its exact meaning, so no reading is needed |
| Going back to an earlier slot after changing it was not saved | Reading the code again | The latest confirmed choice is compared, not any earlier one |
| "Yes, return it" was a yes and a cancel at once, so the agent asked the same question for ever | New conversations | Agreeing to the return that was just proposed counts as the yes |
| "No, plot 19 not 9" and "New place is 14, Lake View Apartments" were saved word for word as the address | New conversations | The number is replaced in the address already given, and the lead-in words are cut |
| "Stop sending the rider without calling first" opted the customer out | New conversations | The rules look at what should stop. "Stop sending order updates" still opts out |
| A message was lost if the server stopped before answering it, a yes could book a slot that was already over, and a change of mind was dropped while the TMS was down | Tests written to break it, and killing the server in the middle of a save | See "Never booking twice" and "Messages that arrive at a bad moment" in ARCHITECTURE.md |
| With two servers on a new database, one crashed at the first start because SQLite was still switching its mode | Running two real servers side by side | It waits and tries again |
| A customer who wrote "I have shifted to Koramangala, come Friday" was offered Friday at the old address. The model had read "address" correctly, but the code only looked at the day | Checking on the live site that place names are hidden | The agent keeps the day and asks for the new address first. If none comes, the desk gets the chat |
| "Stop calling me" on a call was not read as an opt-out, because the rules only knew "stop messaging" | Test calls with synthetic voices | Asking for no more calls opts out in all four languages. "Do not call, message me" does not |
| A caller who said "yes" before the question was read out could have booked a slot they never heard | Reading the call code again | A spoken yes counts only if the last question had been played to the caller |
| In a noisy room the call never noticed that the caller had stopped talking: 0 of 26 test recordings | Test speech mixed with fan and street noise | It compares speech with the noise level of the last 3 seconds. Now 26 of 26 |
| The voice model did not stick to the script while recording. In one Hindi batch it added "I hope you will place more good orders with us". It also read ₹199 as ₹179 and hummed between lines | Transcribing every finished clip and comparing it with its line | A clip keeps only the sound of its own words. It is dropped if they differ from the script, or if any amount, day or time is wrong. All 582 clips now match |
| The desk screen went blank when it opened a chat that had a call | Opening one in the console | Calls are stored in the same form as messages |
| The model was asked about every message and used up the free quota | Message set 1 | The model is skipped when the rules explain every word |
