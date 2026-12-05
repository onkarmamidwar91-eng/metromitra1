# Metro Mitra — 2-Minute Judge Walkthrough (`DEMO.md`)

**Goal:** Show end-to-end voice ticketing, multimodal AI issue reporting, operator intelligence, and the interactive driving game in under 2 minutes.

---

### 1. Open the Live App (0:00–0:10)
- Open the live Cloud Run URL (or `http://localhost:8080`) on a mobile screen or responsive mobile view.
- Point out the **Demo data** badge, language picker (`English` / `हिन्दी` / `मराठी`), **Demo mode** toggle, and large one-handed UI.

### 2. Voice Booking in Marathi (0:10–0:30)
- Select **मराठी** in the language picker.
- Tap the big **Mic** button and say **"Two tickets from Civil Court to Maan"** (or *"सिव्हिल कोर्ट ते माण दोन तिकीट"*, or tap the Marathi demo chip if in a noisy room).
- Show the recognized text on screen and the structured extraction (`Civil Court → Maan`, `2`, `single`).

### 3. Pricing Readback & Payment Step (0:30–0:50)
- Hear Metro Mitra read back the route, ticket count, and `₹70` fare (`₹35 × 2`) aloud (highlight the **Replay** and **Stop** buttons).
- Show that it proceeds automatically to **Payment Step (Checkout)** with exact pricing and stops there cleanly (**Payment will not happen** — no fake payment or turnstile ticket issued).

### 4. All-Mode Planner & Real PMPML GTFS Feeders (0:50–1:05)
- Open **Help** (`Station Help / Journey Planner`) and tap **Compare Metro, Bus, Auto & Cab**.
- Show all 4 modes side-by-side (**Pune Metro**, **PMPML Bus** with real `croyla/pmpml-gtfs` routes & departure times, **Auto-Rickshaw**, and **Cab**) ranked by availability at the selected time and Google Routes distance.
- Open **Last Mile** for `Civil Court` to show real nearby PMPML GTFS bus stops and Google Places transit stops.

### 5. Smart Pass Advisor (1:05–1:20)
- Open **Fares & Pass** and ask (by voice or chip): *"I travel Civil Court to Maan, 5 days a week"*.
- Show the comparison between single tickets, daily pass, and monthly pass, with Gemini's plain-language recommendation.

### 6. Photo Issue Reporting (1:20–1:35)
- Open **Report Issue**, attach a photo of a broken escalator (or tap **Sample: Broken Escalator**), and tap **Analyze & Review Issue**.
- Show Gemini's auto-classified Station, Category (`Escalator or lift out of order`), Severity (`high`, 4h SLA), and one-line summary, then tap **Submit Report** and note the new `MM-1031` tracking ID.

### 7. Operator Dashboard (`/admin`) (1:35–1:50)
- Open `/admin` and sign in with `ADMIN_PASSWORD`.
- Point out the newly submitted report reflected on the **Station Issue Heatmap**, the **Weak Spots** panel (most complaints, highest mock crowding, weakest feeders), and tap **Generate weekly insight** to show the AI summary of top 5 problems and fixes.

### 8. "Drive Your Pune Metro" Finale (1:50–2:00)
- Return to Home and tap **Drive Your Pune Metro**.
- Start **Normal** mode, accelerate to the next station, brake smoothly into the green **STOP ZONE**, tap **OPEN DOORS** to board passengers (noting the *"Did you know?"* station card), and show the live score + Top 10 Leaderboard.

### 9. Closing Line
> *"Easier for riders, smarter for Pune Metro, and fun to learn."*
