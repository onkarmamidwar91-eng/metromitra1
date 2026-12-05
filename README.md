# Metro Mitra — Voice-First Pune Metro Companion (Prototype)

**Metro Mitra** is a mobile-first, voice-first web application that makes metro travel easier for everyday and first-time Pune Metro riders while giving operations teams actionable station intelligence. It also includes an unofficial fan-made 2D simulation game, **"Drive Your Pune Metro"**.

> **Honesty & Prototype Notice:** Metro Mitra does **not** connect to official Pune Metro / MahaMetro ticketing, PMPML bus, or live train feeds. All station, fare, feeder, alert, and leaderboard datasets live in `/data/*.json` behind swappable server adapters and are clearly marked with **Demo data** badges and **DEMO - NOT VALID FOR TRAVEL** ticket watermarks. The driving game is an unofficial fan-made simulation with no official affiliation.

---

## Core Features

1. **Voice Ticket Booking (`en-IN`, `hi-IN`, `mr-IN`)**
   - Big one-tap mic button using the Web Speech API (with typed fallback and tappable Demo mode chips).
   - Gemini extracts `{from, to, passengers, ticket_type}` JSON with fuzzy matching across English, Hindi, and Marathi transliterations (e.g., `शिवाजीनगर` → `Shivajinagar`).
   - Short spoken follow-up questions if details are missing, spoken fare readback, voice (`yes/होय/हाँ`) or button confirmation, simulated UPI screen, DEMO QR ticket (`qrcode`), and session "My tickets" list.
2. **Smart Fare & Pass Advisor**
   - Fare calculator backed by `/data/fares.json` (`TODO` flagged to verify against the official tariff chart).
   - Compares single tickets vs daily pass vs monthly pass (including mock 30% student discount) and explains the cheapest option in the selected language.
3. **Feeder & Last-Mile Planner**
   - Shows mock buses, auto-rickshaws, e-bikes, and walking links with fixed fares, walk time, and wait time after ticket booking and on its dedicated tab.
   - Answers voice/text questions like *"How do I get from Civil Court station to Shivajinagar bus stand?"*
4. **Journey Planner & Station Help**
   - Door-to-door plan (first mile walk + metro leg + last-mile feeder).
   - Facilities Q&A (lifts, exits, toilets, platforms) answered strictly from `/data/stations.json`.
   - Spoken **First-Timer Mode** walkthrough in English, Hindi, and Marathi.
5. **Issue Reporting with Tracking**
   - Report problems by voice, text, or photo upload (up to 4 MB).
   - Gemini classifies station, category, severity (`low`/`medium`/`high`), and a one-line summary for rider confirmation before submission.
   - Generates a tracking ID, SLA target hours, and status tracking (`Open`, `In progress`, `Resolved`).
6. **Safety & SOS (Prototype)**
   - Emergency helpline numbers (`112`, `100`, `1091`), mock station control alert confirmation, and a shareable mock live-journey link.
7. **Game: "Drive Your Pune Metro"**
   - Lightweight 2D HTML5 Canvas side-scroller using `/data/stations.json` order, with touch Accelerate/Brake/Doors controls, keyboard arrows, optional Web Speech voice commands (`brake`, `open doors`, `close doors`), Easy/Normal/Expert levels, Caution & Red Signal & Passenger Rush events, "Did you know?" station facts, Gemini end-of-ride coaching, Top 10 leaderboard, and a **Metro Master** badge.
8. **Operator Dashboard (`/admin`)**
   - Password-protected (`ADMIN_PASSWORD`) view with station-wise heatmap bars, top categories, SLA resolution metrics, open high-severity alerts, a **Weak Spots** panel (complaints, mock crowding, weak feeders), live status updates, and a **Generate weekly insight** button powered by Gemini.
9. **Reliability & Demo Mode**
   - Seeded with 30 realistic sample reports, feeder options, fares, and leaderboard entries.
   - 8-second Gemini timeout with automatic deterministic rule-based fallbacks so the demo never breaks.

---

## Tech Stack

- **Backend:** Node.js 24 (`node:sqlite` built-in SQLite database), Express, `qrcode`, `dotenv`
- **AI:** Google Gemini REST API (`gemini-3.5-flash-lite` via `GEMINI_API_KEY` on server only, 8s timeout + deterministic fallbacks)
- **Maps & Routing:** Google Maps Routes API v2 (`WALK` / `DRIVE`) & Places API (New) via `GOOGLE_MAPS_API_KEY`, plus Leaflet + OpenStreetMap
- **Frontend:** Mobile-first HTML5, CSS3, Vanilla JS, Web Speech API (`SpeechRecognition` & `speechSynthesis`), Browser Geolocation API, HTML5 `<canvas>`
- **Deployment:** Docker (`node:24-slim`) on Google Cloud Run (`PORT=8080`)

---

## Architecture Diagram (Text)

```text
+-----------------------------------------------------------------------+
|  Mobile-First Browser Client (public/)                                |
|  - Home Mic + Language Picker (EN/HI/MR) + Demo Chips + Accessibility |
|  - Web Speech API (STT + TTS) + Typed Fallbacks                       |
|  - Feature Views: Booking, Fares, Feeders, Journey, Report, SOS, Game |
|  - Operator Dashboard (/admin)                                        |
+-----------------------------------+-----------------------------------+
                                    | HTTPS / JSON
                                    v
+-----------------------------------------------------------------------+
|  Express Server (server/index.js & server/routes/api.js)              |
|  - Rate Limiter & Input Sanitization + 4 MB Photo Guard               |
|  - Admin Password Gate (ADMIN_PASSWORD)                               |
+------------------+----------------------------------+-----------------+
                   |                                  |
                   v                                  v
+----------------------------------+   +--------------------------------+
| Gemini Service (server/services) |   | Data Adapters (server/adapters)|
| - 8s AbortSignal timeout         |   | - stationsAdapter.js           |
| - Strict language & JSON rules   |   | - faresAdapter.js              |
| - Rule-based fallbacks.js        |   | - feedersAdapter.js            |
+------------------+---------------+   | - ticketsAdapter.js (qrcode)   |
                   |                   | - reportsAdapter.js (mem+JSON) |
                   v                   | - scoresAdapter.js  (mem+JSON) |
      Google AI Studio / Gemini API    +----------------+---------------+
                                                        |
                                                        v
                                           Mock JSON Data (/data/*.json)
```

---

## Local Run Steps

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in your values:
   ```bash
   cp .env.example .env
   ```
   - `GEMINI_API_KEY`: Your Google AI Studio API key (optional for offline fallback testing; required for live Gemini responses).
   - `ADMIN_PASSWORD`: Password for `/admin` (defaults to `metromitra-admin` in local dev if omitted).
3. Start the server:
   ```bash
   npm start
   ```
4. Open:
   - Rider App: `http://localhost:8080`
   - Operator Dashboard: `http://localhost:8080/admin`
5. Run automated smoke tests:
   ```bash
   npm test
   ```

---

## Deployment on Google Cloud Run

Run from the project root (`metro-mitra/`). Replace `YOUR_GEMINI_API_KEY` and `YOUR_ADMIN_PASSWORD` with your actual values:

```bash
gcloud run deploy metro-mitra \
  --source . \
  --region asia-south1 \
  --platform managed \
  --allow-unauthenticated \
  --port 8080 \
  --set-env-vars GEMINI_API_KEY=YOUR_GEMINI_API_KEY,ADMIN_PASSWORD=YOUR_ADMIN_PASSWORD
```

> **Judging Requirement:** Keep the Cloud Run service public (`--allow-unauthenticated`) until hackathon judging finishes so judges can test the live mobile URL and `/admin` directly.

---

## Limitations and Next Steps

- **Mock Data Only:** Station facilities, fares, feeder schedules, crowding indices, and reports are illustrative JSON fixtures (`/data/*.json`). They must be replaced via `/server/adapters/*` with official MahaMetro AFC/ticketing APIs, PMPML GTFS-RT feeds, and verified fare charts (`TODO` in `/data/fares.json`) before public rollout.
- **Ephemeral Cloud Storage:** In-memory + local JSON persistence (`data/reports.json`, `data/scores.json`) resets on container cold restarts in Cloud Run; production requires Cloud Firestore or Cloud SQL.
- **Physical Infrastructure Constraints:** Software can surface feeder gaps, report broken lifts, and highlight weak spots, but it **cannot** solve physical shortages—such as insufficient PMPML feeder buses, narrow sidewalks, or wide station spacing—without transit authority investment.
- **Browser Voice Support:** Web Speech API availability varies across mobile browsers (best in Chrome on Android/desktop); typed inputs and Demo mode chips ensure universal usability.

---

## Project Report

### What Was Built
Metro Mitra is a full-stack, mobile-first web companion for Pune Metro riders paired with an operator analytics dashboard (`/admin`) and an interactive 2D driving mini-game (**Drive Your Pune Metro**). Every backend data source is isolated behind modular adapters (`/server/adapters`) and guarded with rate limiting, input sanitization, 4 MB image size enforcement, and deterministic fallbacks.

### How It Uses Google AI Studio and Gemini
Using a key provisioned in Google AI Studio (`GEMINI_API_KEY`, kept strictly server-side), Metro Mitra calls Gemini (`gemini-2.5-flash`) for five distinct tasks:
1. **Multilingual Voice Booking Extraction:** Converts Marathi, Hindi, and English transcripts (including Devanagari station names like `शिवाजीनगर`) into strict booking JSON and asks concise follow-up questions.
2. **Grounded Station & Last-Mile Q&A:** Answers facility and feeder queries strictly from `/data/stations.json` and `/data/feeders.json`, politely refusing off-topic requests.
3. **Pass Advisor Explanations:** Explains the cheapest ticket/pass option calculated by `faresAdapter.js` in plain, friendly local language.
4. **Multimodal Issue Classification:** Inspects rider photos and descriptions to pre-fill station, category, severity, and a one-line summary.
5. **Operator Weekly Insights & Game Coaching:** Summarizes the top 5 operational problems for `/admin` and gives personalized driving feedback after a game run.

### Why It Matters & Impact
Pune's commuters include first-time riders, elderly citizens, students, and daily IT professionals who speak Marathi, Hindi, or English and often struggle with ticketing terminology, interchange navigation, and unreliable last-mile info. Metro Mitra lowers the digital barrier to voice-first booking, closes the feedback loop between riders and station operators with SLA-tracked issue heatmaps, and uses a 30-second driving simulation to build familiarity and engagement with the metro network.
