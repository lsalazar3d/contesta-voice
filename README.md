# Contesta: bilingual AI phone receptionist for home-service contractors

Contesta answers a contractor's phone in **English or Spanish**, follows the caller if they switch languages mid-call, triages emergencies (burst pipe, gas smell, sparks, no AC with a newborn...), collects name, callback number, address, job type and a time window, **books the job with a conflict check**, and **texts the contractor** a summary. Built on **Twilio Conversation Relay** and the **Twilio Messaging API**.

- **Live browser demo (no phone needed):** https://contesta-voice-demo.lsalazar3d.workers.dev
  The engine runs in your browser there; try the "Switches mid-call" and "Spanish emergency" quick demos, or type/speak.
- **Phone path:** run the Node server below and point a Twilio number at it.

> Hackathon project by AI Machine Solutions LLC. The business in the demo ("Sunshine State Plumbing and Air") is fictional.

## Why

Small plumbing, HVAC, electrical and landscaping shops miss calls while they're on a job, and many of their customers prefer Spanish. A missed emergency call is usually a lost job. Contesta picks up every call, in the caller's language, and turns it into a booked job and a text the owner can act on from the truck.

## What it does

| Capability | How |
|---|---|
| Real-time phone conversation | Twilio Conversation Relay handles speech-to-text, text-to-speech, turn-taking and barge-in; our WebSocket server returns text |
| English/Spanish + mid-call switching | Per-utterance language scoring (plus Twilio's detected `lang` when present); sends a Conversation Relay `language` message and per-token `lang`; optional `multi` auto-detect mode |
| Emergency triage | Rule-based detection (never depends on a model); fixed, safe guidance (e.g., leave the building and call 911 for a gas smell; shut the main water valve for a burst pipe); instant SMS alert to the on-call tech |
| Booking with conflict checks | Morning / afternoon / evening windows, Monday-Saturday, N crews per window; busy or closed windows get the next opening offered; corrections at confirmation are handled |
| SMS summaries | Twilio Messaging REST API; recorded as "mock" until credentials are set |
| Human handoff | "representative" / "una persona" or keypad 0: transfer to `HANDOFF_NUMBER` via the Connect `action` callback, or take a callback message |
| Interruptions | `interrupt` messages mark what the caller actually heard; stale replies are dropped |
| Keypad shortcuts | 1 = English, 2 = Español, 0 = person |
| Works with zero API keys | Deterministic understanding for EN/ES; optional free-tier Gemini or Groq extraction adds robustness (validated, with a timeout fallback) |
| Dashboard + simulator | Jobs, emergency alerts, SMS log, transcripts with language tags; browser call simulator with text or Web Speech API voice |

## Architecture

```mermaid
flowchart LR
  caller((Caller's phone)) -->|PSTN call| num[Twilio Voice number]
  num -->|POST /voice| srv[Contesta Node.js server]
  srv -->|TwiML: Connect + ConversationRelay| num
  subgraph cr[Twilio Conversation Relay]
    stt[Speech-to-text EN/ES]
    tts[Text-to-speech EN/ES]
    turn[Turn-taking + interruptions]
  end
  num --- cr
  cr <-->|WebSocket /relay: setup, prompt, interrupt, dtmf / text, language, end| srv
  srv --> nlu[Understanding: EN/ES rules + optional free-tier Gemini or Groq extraction]
  nlu --> eng[Call engine: state machine]
  eng --> sch[Scheduler: service windows + conflict check]
  eng --> db[(JSON store: jobs, calls, alerts, SMS log)]
  eng -->|Twilio Messaging API| sms[SMS to contractor]
  db --> dash[Dashboard + browser call simulator]
```

The model never writes what the caller hears. It only extracts fields (name, address, date...) that are validated before use. Replies, safety guidance and bookings come from deterministic, bilingual templates, so a live caller never hears an invented price, appointment or instruction.

Code map:

```
shared/   engine.js (state machine), extract.js (EN/ES understanding), scheduler.js, i18n.js  <- runs in Node AND the browser
src/      server.js (HTTP + WebSocket), relay.js (Conversation Relay session), pipeline.js, twiml.js,
          sms.js, llm.js (optional Gemini/Groq), signature.js (X-Twilio-Signature), store.js, config.js
public/   dashboard + call simulator (vanilla JS, no build step)
test/     node:test suites: engine, server/WebSocket/TwiML/SMS/LLM, headless-Chrome UI
```

## Run locally

Requires Node.js 20+.

```bash
npm install
npm test          # 23 tests, including a headless Chrome end-to-end check (skipped if Chrome isn't installed)
npm start         # http://localhost:3000  (dashboard + simulator; SMS shown as "mock")
```

## Connect a real phone number

1. Create a Twilio account and upgrade it (Conversation Relay isn't available on trial accounts). Buy a voice-capable number.
2. Deploy this server somewhere with public HTTPS + WebSockets (for example Render: `render.yaml` is included), then set env vars from `.env.example`: at least `PUBLIC_BASE_URL`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `CONTRACTOR_PHONE`.
3. In the Twilio Console, set the number's **A call comes in** webhook to `POST https://YOUR-HOST/voice`.
4. Call the number. Watch the dashboard at `https://YOUR-HOST/`.

Notes:
- US SMS from a regular long-code number generally requires A2P 10DLC registration (or a verified toll-free number). Until that's done, failed sends are logged with Twilio's error and still shown in the dashboard.
- Free hosting tiers can sleep when idle; the first call after a long idle period may be slow to connect.

## Configuration

See `.env.example`. Everything is optional; without keys the app runs in demo mode.

| Variable | Purpose |
|---|---|
| `PUBLIC_BASE_URL` | Public HTTPS base URL (TwiML URLs + signature validation) |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_PHONE_NUMBER` | Live SMS, request signature validation, outbound demo calls |
| `CONTRACTOR_PHONE` | Where job and emergency texts go |
| `HANDOFF_NUMBER` | Transfer target for "talk to a person" |
| `CR_LANGUAGE_MODE` | `switch` (default) or `multi` (Deepgram auto-detect + ElevenLabs) |
| `GEMINI_API_KEY` or `GROQ_API_KEY` | Optional free-tier LLM extraction |
| `DEMO_CALL_KEY` | Enables `POST /api/call-me` to place an outbound demo call to a judge's number |

## Endpoints

| Method | Path | |
|---|---|---|
| POST | `/voice` | Inbound call webhook, returns `<Connect><ConversationRelay>` TwiML |
| WS | `/relay` | Conversation Relay WebSocket |
| POST | `/voice/action` | Called when the relay session ends: transfer, apology on error, or hang up |
| GET | `/api/state` | Dashboard data |
| POST | `/api/sim/start`, `/api/sim/turn` | Browser simulator (same pipeline as phone calls) |
| POST | `/api/call-me` | Optional outbound demo call (`{ "to": "+1...", "key": "..." }`) |

## Static demo build

`npm run build:worker` writes `static-demo/` and packs it into `deploy/worker-static.js` (a Cloudflare Worker that serves the browser-only demo). It does not handle phone calls.

## License

Apache License 2.0. See [LICENSE](LICENSE).
