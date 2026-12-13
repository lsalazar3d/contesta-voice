# Devpost submission package: Contesta

Hackathon: Twilio Voice AI Hackathon (https://twilio.devpost.com/)
Deadline: Jan 25, 2027, 5:00 PM PT / 8:00 PM ET
Entrant: AI Machine Solutions LLC (organization entry; Luis Salazar as Representative)
Track: **Track 1: The Voice AI Agent** (booking / dispatch hotline that does real work)
Live browser demo: https://contesta-voice-demo.lsalazar3d.workers.dev

---

## Official requirements (from the Overview, Rules and Resources pages, read Dec 12, 2026)

- **Tracks:** Track 1 "The Voice AI Agent" (1st $7,500, 2nd $3,000); Track 2 "The Voice-First NPC" (1st $7,500, 2nd $3,000); 6 Honorable Mentions at $1,500. $30,000 total in cash.
- **Build with:** Conversation Relay or Agent Connect (recommended), or Media Streams, or Elastic SIP Trunking. We use **Conversation Relay**.
- **Submit:**
  1. A working voice agent.
  2. A text description (what it does, who it's for, how it uses Twilio).
  3. A **public** GitHub/GitLab/Bitbucket repo with an **open-source license that shows at the top of the repo page** (About section). We use Apache-2.0.
  4. A **demo video under 3 minutes, public on YouTube**, showing the project working. Advice from the organizers: show a live call working in the first 10 to 15 seconds.
  5. **Testing access:** a phone number judges can dial, OR a hosted trigger to place an outbound call to a judge's number (plus login details if behind a login).
  6. Optional: an architecture write-up (included below).
- **Language:** submission materials in English (Spanish in the demo is fine; the description and video narration should be in English or translated).
- **New work:** must be newly created during the Submission Period (started Dec 1, 2026) or significantly updated. Contesta was built from scratch starting Dec 12, 2026.
- **Functionality:** must run consistently and work as shown in the video. The phone number needs to keep working through judging (Feb 4 to Feb 16, 2027). Winners are announced Feb 19, 2027.
- **Judging criteria:** Technological Implementation; Design (natural call feel, turn-taking, error handling); Potential Impact; Innovation/Idea; Presentation.
- **Eligibility:** individuals, teams, and organizations (including LLCs) that exist at the time of entry.

### Twilio account and the $25 promo code
- Sign up for a free trial at https://www.twilio.com/try-twilio (no credit card). Trials last 30 days and **do not include Conversation Relay or Agent Connect**.
- Registered entrants can request **one $25 promo code** with the credit request form linked on the Resources tab. Deadline: **Jan 22, 2027, 12:00 PM PT (3:00 PM ET)**. First come, first served while supplies last. Allow 3 business days. **Not fulfilled Dec 23 to Jan 4**, so request before Dec 20 to get it before the break.
- Redeem in the Twilio Console: Billing > Overview > Add more funds > **Redeem promo code** tab. This upgrades the account and unlocks Conversation Relay.
- Promo codes **expire Jan 25, 2027, 5 PM PT**. Charges beyond the code are the entrant's responsibility. Watch usage in the Console. A phone number has a monthly fee that also comes out of this balance.
- Still to confirm: whether redeeming the code on a trial account asks for a payment method. The Resources page doesn't say. **If Twilio asks for a card, stop and check with Luis first** (our rule is $0 spend).

---

## Devpost form fields

### Project name
Contesta

### Tagline
A bilingual AI receptionist that answers a contractor's phone in English or Spanish, triages emergencies, and books the job.

### Inspiration
Small plumbing, HVAC, electrical and landscaping businesses live on the phone, but the owner is usually under a sink or on a roof when it rings. Many of their customers, especially in places like Central Florida, are more comfortable in Spanish. A missed call is often a lost job, and a missed emergency call is worse. Phone trees make callers hang up. We wanted an agent that sounds like a good front-desk person: it picks up right away, speaks the caller's language, knows when something is an emergency, and leaves the owner with a booked job and a text they can act on from the truck.

### What it does
Contesta answers every call to a contractor's Twilio number and holds a natural conversation through **Twilio Conversation Relay**:

- **Speaks English and Spanish and follows the caller.** If someone starts in English and says "¿podemos hablar en español?", or just starts speaking Spanish, Contesta switches speech recognition and voice on the fly and keeps going. Callers can also press 1 for English or 2 for Spanish.
- **Triages emergencies.** Burst pipes and flooding, gas smells, sparks or smoke, sewage backups, and no AC or heat when someone vulnerable is home are flagged right away. The caller gets short, fixed safety guidance (for a gas smell: leave the building and call 911 or the gas company from outside), and the on-call tech gets an instant SMS alert while Contesta keeps collecting details.
- **Collects and books the job.** It gets the name, callback number (it can use caller ID), service address, job type and a time window, then reads everything back for confirmation. Callers can correct details ("actually it's 90 Lake Drive"). Bookings are checked against capacity per window. If the slot is taken or the business is closed, Contesta offers the next opening.
- **Texts the contractor** a summary through the Twilio Messaging API: job code, type, caller, address, window, issue and the caller's language.
- **Hands off to a human** when the caller asks for one, or on keypad 0. It transfers to the owner's number through the Connect action callback, or takes a callback message.
- **Handles interruptions.** When the caller barges in, Contesta records what they actually heard and drops any stale reply.
- **Dashboard and browser simulator.** Shows booked jobs, emergency alerts, SMS sent, and full bilingual transcripts. The simulator lets anyone try the agent by typing or talking in the browser.

### How we built it
- **Twilio Voice + Conversation Relay.** Our `/voice` webhook returns `<Connect><ConversationRelay>` TwiML with `<Language>` entries for en-US and es-US (Deepgram speech-to-text, ElevenLabs text-to-speech, interruptible). A Node.js WebSocket server handles `setup`, `prompt`, `interrupt` and `dtmf` messages. It replies with sentence-chunked `text` tokens, each tagged with a `lang`. It sends a `language` message when the caller switches and an `end` message (with `handoffData`) to finish or transfer. An optional `multi` mode uses Conversation Relay's automatic language detection instead.
- **Twilio Messaging API** for contractor alerts and summaries, called with plain `fetch`. Incoming webhooks are checked with `X-Twilio-Signature` validation.
- **Understanding with no required API key.** Hand-written English/Spanish extractors handle phone numbers (including spoken digits), US and Spanish-style addresses, relative dates ("mañana por la tarde", "next Wednesday"), yes/no, emergencies and handoff requests. A free-tier LLM (Google Gemini API or Groq) can be added as a second opinion. It only returns structured fields, which are validated and dropped after a 2.5-second timeout. The model never writes what the caller hears, so callers never get an invented price, appointment or safety instruction.
- **One engine everywhere.** The call engine is pure JavaScript shared by the phone server and the browser, so the public simulator behaves exactly like the phone line.
- **Tests:** 23 automated tests with `node:test`. They cover bilingual flows, mid-call switching, emergencies, conflicts, corrections, TwiML, signature validation, a real WebSocket session using the Conversation Relay message format, SMS (live request format and mock), LLM fallback, and a headless-Chrome end-to-end run of the dashboard.

### Challenges we ran into
- **Language detection on short answers.** "Sí", a name, or "1234 Oak Street" says almost nothing about the caller's language. Street names were flipping the language back. We made detection conservative while collecting names, numbers and addresses, and we always honor explicit requests ("in English, please").
- **Spanish dates.** "Mañana" means tomorrow, but "por la mañana" means in the morning, and both can appear in one sentence.
- **Keeping it safe on a live call.** We split the work: the model can help understand the caller, but safety guidance, bookings and confirmations come from fixed, reviewed text.
- **Ending a call cleanly.** We wait for the goodbye to finish playing before sending Conversation Relay's `end`, and route transfers through the Connect `action` callback.

### Accomplishments that we're proud of
- A caller can switch between English and Spanish mid-sentence and the agent keeps the booking going without restarting.
- Emergency detection and safety guidance work with zero API keys.
- The same engine powers the phone line and a public browser demo that anyone can try in seconds.
- 23 passing automated tests, including a protocol-level WebSocket test of the Conversation Relay session.

### What we learned
- Conversation Relay lets a small team focus on the conversation instead of the audio pipeline. Turn-taking and interruptions come built in.
- In bilingual voice UX, the details matter: what you say during a switch, reading phone numbers digit by digit, and confirming before you commit.
- For high-stakes moments like gas or flooding, deterministic responses beat generated ones.

### What's next
- Calendar sync (Google Calendar or Jobber/Housecall Pro style tools) instead of the built-in scheduler.
- Per-business setup: service area checks, pricing FAQs written by the owner, and more crews and skills.
- More languages (Portuguese and Haitian Creole are common in Florida).
- After-call follow-ups by SMS, and Conversation Intelligence for call summaries.

### Built with
twilio, twilio-voice, conversation-relay, twilio-messaging, websockets, node.js, javascript, deepgram, elevenlabs, gemini (optional), groq (optional), web-speech-api, cloudflare-workers, render

### Testing instructions for judges (fill in before submitting)
- **Call:** +1 (XXX) XXX-XXXX (the Twilio number). Try: "Hi, my water heater is leaking", then switch: "¿Podemos seguir en español?". Or: "Huele a gas en la cocina". Say "representative" or press 0 for a person.
- **Dashboard:** https://YOUR-RENDER-HOST/ (live jobs, alerts, SMS log, transcripts).
- **No phone handy:** https://contesta-voice-demo.lsalazar3d.workers.dev (browser simulator; type or use the mic).

---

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

**Call flow:** caller dials the number → Twilio POSTs `/voice` → TwiML connects the call to Conversation Relay → Twilio opens `wss://host/relay` and sends `setup` → Contesta greets in English with a Spanish line → each final `prompt` runs through the pipeline (optional LLM extraction → deterministic engine → store/SMS side effects) → reply tokens stream back with `lang` → on a switch, a `language` message updates STT/TTS → on booking, an SMS goes to the contractor → on goodbye or handoff, an `end` message triggers the `/voice/action` callback, which hangs up or `<Dial>`s the owner.

---

## Demo video script (about 2 minutes, under 3 required)

Setup: phone on speaker next to the laptop showing the dashboard (screen recording with the phone audio). Call the real Twilio number. Don't show setup screens.

| Time | On screen | Audio |
|---|---|---|
| 0:00-0:12 | Phone dialing, dashboard on the side | Contesta answers: "Thanks for calling Sunshine State Plumbing and Air. I'm Contesta..." / "Si prefiere español..." Caller: "Hola, se rompió una tubería y se está inundando la cocina." |
| 0:12-0:25 | Dashboard: red EMERGENCY alert + SMS row appears; "Language switched → Español" | Contesta, in Spanish: flags the emergency, tells the caller to shut the main water valve, and asks for their name |
| 0:25-0:45 | Slots filling in | Caller gives name, says "este número", gives address; Contesta confirms; caller: "sí" → reference code. Contractor's phone shows the SMS (if SMS is live) |
| 0:45-1:15 | Second call | English caller: "My AC stopped working". Mid-call: "¿Podemos hablar en español?" → Contesta switches. Asks for "mañana por la mañana", which is already booked → Contesta offers the next opening → booked |
| 1:15-1:30 | Same call or third call | Caller interrupts Contesta mid-sentence (barge-in works), then says "representative" → handoff/transfer |
| 1:30-1:50 | Architecture diagram | Narration: "Twilio Conversation Relay handles speech, voices and turn-taking. Our WebSocket server runs a bilingual engine. An optional free-tier model helps understand callers, but safety guidance and bookings are deterministic." |
| 1:50-2:00 | Dashboard overview + live demo URL | "Contesta: every call answered, in the caller's language. Built for the trades by AI Machine Solutions." |

Narration notes: English narration; Spanish call audio is the feature, and the dashboard shows the English-labeled transcript. Captions for the Spanish lines help judges.

---

## Checklist: what Luis needs to do (in order)

Everything else (code, tests, docs, the browser demo) is done.

1. **Devpost:** sign in at https://twilio.devpost.com/ and click **Join Hackathon** (accept the Official Rules). ~2 min.
2. **Twilio trial:** sign up at https://www.twilio.com/try-twilio (no card). Verify email and phone by SMS code. ~5 min.
3. **$25 promo code:** fill out the credit request form from the Resources tab **as soon as possible**. The hard deadline is Jan 22, 2027, 12 PM PT (3 PM ET), but codes aren't sent Dec 23 to Jan 4, so ideally request by Dec 20. ~3 min.
4. **Redeem the code** (Console > Billing > Add more funds > Redeem promo code), then buy one US voice-capable number from the promo balance. **If Twilio asks for a credit card at any point, stop and tell Mogul.**
5. **GitHub:** approve creating a public repo (suggested name `contesta-voice`) under your GitHub account and pushing this folder. Apache-2.0 is already in `LICENSE`.
6. **Hosting:** approve a free Render web service from that repo (`render.yaml` included). Then paste the Twilio SID, auth token, number, and your cell for `CONTRACTOR_PHONE` into Render's environment settings yourself. Don't paste secrets in chat. Point the number's "A call comes in" webhook to `https://<render-host>/voice`.
7. **Test call** from your phone (English, Spanish, switch, emergency). Then **record the demo video** with the script above and upload it to YouTube as **Public**.
8. **Submit on Devpost:** paste the fields above, the repo URL, the YouTube link, the phone number, and the dashboard URL. Choose Track 1. **Final submit before Jan 25, 2027, 8 PM ET.**

Optional: a free Google AI Studio (Gemini) API key or Groq key improves understanding. Paste it into Render's env as `GEMINI_API_KEY` or `GROQ_API_KEY`. No card is needed for either free tier, but check the current terms.

### Known risks and notes
- **SMS to US numbers:** after upgrading, texts from a regular US long-code number typically need A2P 10DLC registration (or a verified toll-free number), which can take time and may cost money. If that's not done, contractor texts may fail. The app logs the failure, and the dashboard still shows the summary and alerts. The video can show the dashboard SMS log instead of a phone.
- **Free hosting sleep:** Render's free web services spin down when idle, so the first call after a quiet period may connect slowly or fail. Before judging (Feb 4 to 16), consider a free host that doesn't sleep. The Cloudflare Workers account already has the static demo, and the backend could be ported there.
- **Promo balance:** $25 must cover the number, call minutes and Conversation Relay usage through judging. Keep test calls short and check usage in the Console.
