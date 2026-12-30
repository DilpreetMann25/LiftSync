# LiftSync

[![CI](https://github.com/DilpreetMann25/LiftSync/actions/workflows/ci.yml/badge.svg)](https://github.com/DilpreetMann25/LiftSync/actions/workflows/ci.yml)

AI-driven strength and nutrition tracking. Logs training, correlates macronutrient intake with lifting performance, and uses an LLM agent that queries the database directly to diagnose plateaus and generate corrective programming blocks.

**Live demo: https://44-215-19-13.sslip.io** — click *Open the demo*, or sign in with `demo@liftsync.app` / `liftsync-demo-2026`. API docs at [`/docs`](https://44-215-19-13.sslip.io/docs).

Built as a portfolio project demonstrating relational schema design, REST API development, agentic AI integration, and cloud deployment.

---

## Stack

| Layer | Technology |
| --- | --- |
| Database | PostgreSQL 16, Alembic migrations |
| Backend | Python 3.12, FastAPI, SQLAlchemy Core, Pydantic v2 |
| Auth | JWT (PyJWT), bcrypt password hashing |
| Frontend | React 18, React Router 7, Tailwind CSS 4, hand-drawn SVG charts |
| AI | Gemini tool-calling agent behind a swappable provider |
| Infrastructure | Docker Compose locally; AWS EC2 (Graviton) + RDS PostgreSQL, Nginx, systemd, Let's Encrypt — see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) |
| CI/CD | GitHub Actions: tests on every push, `main` deploys itself to AWS |

---

## Running it locally

**Prerequisites:** Docker Desktop, Python 3.11+

```bash
git clone git@github.com:DilpreetMann25/LiftSync.git
cd LiftSync
cp .env.example .env
```

Generate a signing key and paste it into `.env` as `JWT_SECRET_KEY`:

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(48))"
```

Start the database:

```bash
docker compose up -d
until docker compose exec -T db pg_isready -U liftsync -q; do sleep 1; done
```

Set up the backend, apply migrations, and seed demo data:

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

alembic upgrade head
python scripts/seed_dev_data.py

uvicorn app.main:app --reload
```

Open **http://localhost:8000/docs**.

### Demo account

```
username: demo@liftsync.app
password: liftsync-demo-2026
```

Seeded with 8 weeks of training data containing a deliberate overhead press plateau — weight frozen at 60kg for the final three weeks while bench and squat continue progressing. This is the scenario the AI coach is built to diagnose.

Click **Authorize** in `/docs`, then try `GET /api/v1/analytics/plateaus` — the overhead press should be flagged.

To use the AI coach, add a free [Google AI Studio](https://aistudio.google.com) key to `.env` as `GEMINI_API_KEY`, then `POST /api/v1/coach/ask` with:

```json
{"question": "I'm plateauing on my overhead press at 60kg. What should I do?"}
```

Everything else works without a key.

### Frontend

In a second terminal, with the backend still running:

```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173** and click *Open the demo*. `npm test` runs the front-end rules (no extra install needed).

Vite proxies `/api` to `localhost:8000`, so the browser sees one origin in development and there is no CORS involved.

---

## The AI coach

`POST /api/v1/coach/ask` is the feature the rest of the project exists to support. It is a **tool-calling agent**, not a prompt with data pasted into it.

The model receives a set of function descriptions and decides for itself what to investigate. Asked *"I'm plateauing on my overhead press at 60kg"*, it ran seven tool calls unprompted:

```
detect_plateaus          → is the claim actually true?
exercise_progression     → how has it been trending?
muscle_group_volume ×2   → front delts, then triceps
bodyweight_trend         → gaining or cutting?
nutrition_summary        → eating enough to recover?
list_available_exercises → what can I prescribe?
```

It confirmed the plateau before accepting the premise, ruled out a caloric deficit, surfaced a weekend protein drop nobody asked about (184g weekdays vs 128g weekends), and produced a four-week block using only movements in the user's exercise library.

**Design decisions worth noting:**

**The model never executes anything.** It emits a request; `app/agent.py` decides whether to honour it. Every tool receives `conn` and `user_id` as its first arguments, supplied by application code — so no argument the model could produce would read another user's data.

**Tool errors are returned as data, not raised.** An unknown exercise yields `{"error": "No exercise named 'Military Press'. Call list_available_exercises."}`, letting the model correct itself. An exception would abandon the investigation over a recoverable mistake.

**Output is schema-enforced.** `CoachProgram.model_json_schema()` is sent as the required response shape and the reply is validated before storage. Malformed output is a 502, not a corrupt record.

**Every run is auditable.** `ai_programs` stores the prompt, the tools called, the exact data the model saw, the generated block, and token counts — so "why did it say that?" is always answerable.

**The provider is abstracted.** `app/llm.py` is the only file that knows the vendor. When Google replaced `generateContent` with the Interactions API mid-build, the rewrite touched that one file; the agent logic was untouched. The same seam lets the entire test suite run against a scripted `FakeProvider` with no API key and no cost.

---

## Front-end notes

**The day is the unit.** The app opens on one day, with training, food and the coach's line on one page, and a strip along the bottom to move between days. The day lives in the address (`/?day=2026-12-28`), so links and the back button work.

**A live workout is a set of rules, not a screen.** `lib/session.js` decides what Done does, which set comes next and how long to rest, as plain functions that take a workout and return a new one. That is why a whole workout can be tested without a browser. `pages/Live.jsx` only draws the result.

**It survives a bad gym connection.** The workout lives on the phone until it is finished, so a refresh or a dead signal loses nothing. Each one carries a key made up when it starts, and the database accepts each key once, so "Try again" can never save it twice.

**The coach's line is not the AI.** It has to appear instantly on every day, so it is a few plain rules in `lib/coachNote.js` that only state what the numbers show. The AI has its own screen.

**The bar at the bottom says what it will do first.** Type `200g chicken` and it logs food; type a question and it asks the coach. `lib/ask.js` decides with rules, and the result is shown before Enter does anything.

**A failure never looks like missing data.** "That didn't load" and "you haven't logged anything" are different messages everywhere.

**Weekly volume is added up from workouts, not muscles.** A bench press counts toward chest, shoulders and triceps, so summing the per-muscle numbers shows about double what was lifted.

---

## Schema design notes

The interesting decisions, and why:

**`workout_exercises` sits between workouts and sets.** Linking sets directly to `(workout_id, exercise_id)` loses information: bench pressed at the start of a session and again as a burnout at the end collapse into one indistinguishable block. The intermediate table carries `order_index` and `superset_group`, preserving session structure.

**There is no `workouts.focus_area` column.** Focus area is derivable from the muscle groups of the exercises performed. A stored copy can contradict the underlying sets; a derived value cannot.

**Muscle involvement is weighted, not boolean.** `exercise_muscle_groups.contribution` is a `NUMERIC(3,2)` from 0 to 1 — bench press contributes 1.00 to chest, 0.40 to front delts, 0.50 to triceps. A boolean `is_primary` would make bench count either fully or not at all toward shoulder volume; both answers are wrong.

**All weights stored in kilograms as `NUMERIC`.** Unit conversion is a presentation concern. `FLOAT` cannot represent 82.5 exactly and the error compounds under `SUM()`.

**`sets.volume_kg` is a generated column.** Postgres computes `weight_kg * reps` on write. Volume appears in nearly every analytics query; computing it once beats recomputing it on every read.

**Reference data lives in migrations; fake data does not.** Muscle groups, exercises, and food items ship to every environment because the app cannot function without them. The 8 weeks of demo training data is a standalone script that must never run in production.

### Known issues

- Bodyweight exercises log 0kg added load, so `weight × reps` yields zero volume. Pull-ups currently contribute nothing to lat volume. Needs resolving by incorporating logged bodyweight into the load calculation.

---

## Project status

| Phase | Status |
| --- | --- |
| 1 — Database design, migrations, seed data | Complete |
| 2 — Backend API, auth, CRUD | Complete |
| 3 — Analytics layer (e1RM, plateau detection) | Complete |
| 4 — React frontend | Complete |
| 5 — Autonomous AI coach | Complete |
| 6 — AWS deployment (EC2 + RDS) | Complete — HTTPS, auto-deploy via OIDC + SSM, no SSH |
| 7 — CI/CD and polish | CI/CD complete · polish ongoing |

126 backend tests, no network calls, running on every push. 27 front-end tests, run with `npm test`.

Detailed roadmap: [`docs/ROADMAP.md`](docs/ROADMAP.md)

---

## Repository layout

```
LiftSync/
├── docker-compose.yml          Local Postgres
├── docs/ROADMAP.md             Build plan
├── frontend/
│   └── src/
│       ├── lib/                Rules with no interface: units, dates, bests, the ask bar
│       │   ├── api.js          Single API client, token handling
│       │   └── useApi.js       Data-loading hook with race protection
│       ├── context/            Who is signed in, their units, the workout in progress
│       ├── components/         Day strip, training, fuel, charts, shared pieces
│       └── pages/              Today, Workout, Live, Progress, Coach, Hevy, sign-in
└── backend/
    ├── app/
    │   ├── main.py             FastAPI entry point
    │   ├── config.py           Environment configuration
    │   ├── db.py               Connection pooling
    │   ├── security.py         Password hashing, JWT
    │   ├── dependencies.py     get_current_user
    │   ├── schemas.py          Pydantic request/response models
    │   └── routers/            Endpoint groups
    ├── alembic/versions/       Versioned migrations
    └── scripts/                Development utilities
```
